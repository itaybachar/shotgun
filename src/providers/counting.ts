import type { LatLng, Place, RouteResult } from '../types'
import type {
  MatrixEntry,
  MatrixRequest,
  PlaceRef,
  PlaceSuggestion,
  RouteRequest,
  RoutingProvider,
} from './RoutingProvider'

/**
 * What one plan actually spends, split the way Google bills rather than the way
 * the code is organised.
 *
 * Google's free allowance is per SKU per month — Essentials 10,000, Pro 5,000,
 * Enterprise 1,000 — not per API per day, so a call's tier matters more than
 * its count. These buckets are named after the thing that gets charged: matrix
 * work bills per element, everything else per request, and the fields a request
 * asks for decide which tier it lands in.
 */
export interface CallTally {
  /** Directions/computeRoutes, driving. Traffic-aware ones bill at Pro. */
  routeDriving: number
  /** Directions/computeRoutes, transit. */
  routeTransit: number
  /** Matrix requests issued. */
  matrix: number
  /** Origins × destinations — the unit matrix work is actually billed in. */
  matrixElements: number
  /** Routes that also priced tolls. Enterprise tier: the tightest allowance. */
  tolls: number
  /** Nearby Search for meetup spots. */
  places: number
  /** Of those, the ones asking for parkingOptions — Enterprise + Atmosphere. */
  placesAtmosphere: number
  /** Autocomplete requests. Session-tokened ones collapse into one billed session. */
  autocomplete: number
  /** Place Details resolves that end an autocomplete session. */
  placeDetails: number
  geocode: number
  /** Geocoding v4 navigation-point lookups. Cached per place. */
  navPoints: number
  timeZone: number
}

/** Wall-clock spent inside one method, so a slow plan can be blamed accurately. */
export interface CallTiming {
  calls: number
  totalMs: number
  maxMs: number
}

const zero = (): CallTally => ({
  routeDriving: 0,
  routeTransit: 0,
  matrix: 0,
  matrixElements: 0,
  tolls: 0,
  places: 0,
  placesAtmosphere: 0,
  autocomplete: 0,
  placeDetails: 0,
  geocode: 0,
  navPoints: 0,
  timeZone: 0,
})

export interface CountingProvider extends RoutingProvider {
  /** Everything spent since the last reset. */
  tally(): CallTally
  /** Where the wall clock went, keyed by method. */
  timings(): Record<string, CallTiming>
  reset(): void
  /** One line, in the order the SKUs bite. */
  summary(): string
  /** Slowest methods first — what to blame when a plan drags. */
  timingSummary(): string
}

/**
 * Wraps a provider and counts what it spends. Deliberately a decorator rather
 * than counters sprinkled through GoogleProvider: the mock is counted the same
 * way, so a change's effect on the call profile can be measured across all
 * eleven presets without a key and without spending anything.
 *
 * Cache hits are counted, because they are calls the engine made — the point is
 * to measure the engine's appetite, not the cache's hit rate. A separate pass
 * can subtract those if the cache ever needs its own numbers.
 */
export function countingProvider(inner: RoutingProvider): CountingProvider {
  let t = zero()
  let timing: Record<string, CallTiming> = {}

  // Latency is measured per method rather than per plan because the interesting
  // question is never "was it slow" but "which call is the slow one" — the
  // answer decides whether to parallelise, cache, or ask Google differently.
  async function timed<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const started = performance.now()
    try {
      return await fn()
    } finally {
      const ms = performance.now() - started
      const e = (timing[key] ??= { calls: 0, totalMs: 0, maxMs: 0 })
      e.calls++
      e.totalMs += ms
      e.maxMs = Math.max(e.maxMs, ms)
    }
  }

  return {
    id: inner.id,
    label: inner.label,
    ready: () => inner.ready(),

    async suggest(query: string, sessionKey?: string): Promise<PlaceSuggestion[]> {
      t.autocomplete++
      return timed('suggest', () => inner.suggest(query, sessionKey))
    },

    async resolve(suggestionId: string, sessionKey?: string): Promise<Place> {
      t.placeDetails++
      return timed('resolve', () => inner.resolve(suggestionId, sessionKey))
    },

    async route(req: RouteRequest): Promise<RouteResult | null> {
      if (req.mode === 'transit') t.routeTransit++
      else t.routeDriving++
      // Asking for tolls escalates that route to the Enterprise tier, so it is
      // worth counting separately from the request itself.
      if (req.withTolls) t.tolls++
      return timed(req.mode === 'transit' ? 'route:transit' : 'route:drive', () => inner.route(req))
    },

    async matrix(
      origins: LatLng[],
      destinations: LatLng[],
      req: MatrixRequest,
    ): Promise<MatrixEntry[][]> {
      t.matrix++
      t.matrixElements += origins.length * destinations.length
      return timed(`matrix:${req.mode}`, () => inner.matrix(origins, destinations, req))
    },

    async describePoint(p: LatLng): Promise<string> {
      t.geocode++
      return timed('describePoint', () => inner.describePoint(p))
    },

    async placeLabel(p: PlaceRef, detail: 'name' | 'address'): Promise<string> {
      t.placeDetails++
      return timed('placeLabel', () => inner.placeLabel(p, detail))
    },

    async findMeetupSpot(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null> {
      t.places++
      // Only the park purpose asks for parkingOptions, which is what pushes a
      // request onto the Enterprise + Atmosphere SKU.
      if (purpose === 'park') t.placesAtmosphere++
      return timed('findMeetupSpot', () => inner.findMeetupSpot(p, purpose))
    },


    async arrivalPoint(place: Place, purpose: 'pickup' | 'dropoff' | 'parking'): Promise<Place> {
      t.navPoints++
      return timed('arrivalPoint', () => inner.arrivalPoint(place, purpose))
    },

    async timeZoneAt(p: LatLng, when: Date): Promise<string | null> {
      t.timeZone++
      return timed('timeZone', () => inner.timeZoneAt(p, when))
    },

    tally: () => ({ ...t }),
    timings: () => JSON.parse(JSON.stringify(timing)),
    reset: () => {
      t = zero()
      timing = {}
    },
    summary: () =>
      [
        `route(drive) ${t.routeDriving}`,
        `route(transit) ${t.routeTransit}`,
        `matrix ${t.matrix} (${t.matrixElements} elem)`,
        `tolls ${t.tolls}`,
        `places ${t.places} (${t.placesAtmosphere} atmos)`,
        `autocomplete ${t.autocomplete}`,
        `details ${t.placeDetails}`,
        `geocode ${t.geocode}`,
        `navPoints ${t.navPoints}`,
        `tz ${t.timeZone}`,
      ].join(' · '),
    timingSummary: () =>
      Object.entries(timing)
        .sort((a, b) => b[1].totalMs - a[1].totalMs)
        .map(([k, v]) => `${k} ${(v.totalMs / 1000).toFixed(1)}s over ${v.calls} (worst ${Math.round(v.maxMs)}ms)`)
        .join(' · '),
  }
}
