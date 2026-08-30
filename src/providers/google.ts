import type { LatLng, ParkingInfo, Place, RouteResult, TransitStep } from '../types'
import type {
  MatrixEntry,
  MatrixRequest,
  PlaceSuggestion,
  RouteRequest,
  RoutingProvider,
} from './RoutingProvider'

let loadPromise: Promise<void> | null = null
let authFailed = false
let tollsUnavailable = false
let tollsError: string | null = null
let timeZoneUnavailable = false
let quotaExhausted = false

/** True while Time Zone API lookups are failing (usually: API not enabled on the key). */
export function googleTimeZoneUnavailable(): boolean {
  return timeZoneUnavailable
}

/**
 * True once Google refuses a call for quota reasons. Note OVER_QUERY_LIMIT
 * covers both the per-minute rate limit and the daily cap and the client can't
 * tell them apart — so the UI offers a retry rather than asserting "tomorrow".
 */
export function googleQuotaExhausted(): boolean {
  return quotaExhausted
}

export function resetGoogleQuotaFlag(): void {
  quotaExhausted = false
}

/**
 * Once the budget is definitively spent, stop backing off.
 *
 * Each throttled call retries twice at 1.2s and 2.4s. That is right for a
 * transient per-minute clip, and badly wrong for a spent daily cap: sixty
 * sequential calls each burning 3.6s turns an immediate "you're out" into
 * several minutes of the app apparently hanging. The first definitive quota
 * signal latches, and everything after it fails fast so the closed sign shows
 * up while the user is still looking at the screen.
 */
function shouldRetryQuota(): boolean {
  return !quotaExhausted
}

/** Does this failure look like a spent budget rather than a broken key? */
function isQuotaSignal(text: string, status?: number): boolean {
  const t = text.toUpperCase()
  return (
    status === 429 ||
    t.includes('OVER_QUERY_LIMIT') ||
    t.includes('RESOURCE_EXHAUSTED') ||
    t.includes('QUOTA') ||
    t.includes('RATE_LIMIT')
  )
}

/** True once Google rejects the key (billing off, key restricted, etc.). */
export function googleAuthFailed(): boolean {
  return authFailed
}

/** True while the last Routes API toll lookup failed (usually: key restrictions). */
export function googleTollsUnavailable(): boolean {
  return tollsUnavailable
}

/** Google's own words for why tolls failed — surfaced in the UI for diagnosis. */
export function googleTollsError(): string | null {
  return tollsError
}

function loadScript(apiKey: string): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = new Promise((resolve, reject) => {
    ;(window as unknown as Record<string, unknown>).gm_authFailure = () => {
      authFailed = true
    }
    const cb = '__shotgunMapsReady'
    ;(window as unknown as Record<string, unknown>)[cb] = () => resolve()
    const s = document.createElement('script')
    const params = new URLSearchParams({
      key: apiKey,
      v: 'weekly',
      loading: 'async',
      libraries: 'places,geometry',
      callback: cb,
    })
    s.src = `https://maps.googleapis.com/maps/api/js?${params}`
    s.async = true
    s.onerror = () => reject(new Error('Could not load Google Maps — check your network and API key.'))
    document.head.appendChild(s)
  })
  return loadPromise
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const cacheKeyPoint = (p: LatLng) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`
const cacheKeyTime = (d?: Date) => (d ? String(Math.round(d.getTime() / 60_000)) : '')

/**
 * Maps JS services can hang forever after an auth failure instead of rejecting.
 * Race them against the gm_authFailure flag so a bad key fails fast and loud.
 */
function rejectOnAuthFailure<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const iv = setInterval(() => {
      if (authFailed) {
        clearInterval(iv)
        reject(
          new Error('Google rejected this API key — open the glovebox and re-paste it.'),
        )
      }
    }, 400)
    p.then(
      (v) => {
        clearInterval(iv)
        resolve(v)
      },
      (e) => {
        clearInterval(iv)
        reject(e)
      },
    )
  })
}

/**
 * The Routes library, loaded once. Not in the `libraries` URL parameter because
 * importLibrary is the documented route in and a failure here stays local
 * instead of taking the whole Maps bootstrap down with it.
 *
 * Typed as `any`: `google.maps.routes` is newer than the @types package, the
 * same reason the Places calls above are cast. Every field name below was read
 * off live responses rather than inferred, because the JS library and the REST
 * API disagree in ways that fail silently: steps carry `staticDurationMillis`
 * and no `durationMillis`, legs carry no departure or arrival time at all, and
 * toll prices arrive under `estimatedPrices` with numeric `units` where REST
 * says `estimatedPrice` with a string.
 */
let routesLibPromise: Promise<Record<string, any>> | null = null

function routesLib(): Promise<Record<string, any>> {
  routesLibPromise ??= (
    google.maps as unknown as { importLibrary: (n: string) => Promise<Record<string, any>> }
  ).importLibrary('routes')
  return routesLibPromise
}

/** Routes returns LatLngAltitude-ish objects; accept every shape they come in. */
function toPoint(p: any): LatLng | undefined {
  if (!p) return undefined
  const v = typeof p.toJSON === 'function' ? p.toJSON() : p
  const lat = typeof v.lat === 'function' ? v.lat() : v.lat
  const lng = typeof v.lng === 'function' ? v.lng() : v.lng
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : undefined
}

function toDate(d: any): Date | undefined {
  if (!d) return undefined
  if (d instanceof Date) return d
  const parsed = new Date(d)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

const msToMin = (ms: number | null | undefined) => (ms ?? 0) / 60_000

/**
 * Three states, and they must stay three. Captured against live responses:
 *
 *   no tollInfo          this route is toll-free    -> 0
 *   tollInfo, no prices  tolled, price unknown      -> null
 *   tollInfo with prices sum them                   -> number
 *
 * Collapsing the middle into 0 is what once reported a whole trip's tolls as
 * one rider's detour. Note the JS library spells it `estimatedPrices`, plural,
 * with numeric `units`, where REST says `estimatedPrice` with a string.
 */
function readTolls(advisory: any): number | null {
  const tollInfo = advisory?.tollInfo
  if (!tollInfo) return 0
  const prices: any[] = tollInfo.estimatedPrices ?? tollInfo.estimatedPrice ?? []
  if (!prices.length) return null
  let usd = 0
  for (const p of prices) {
    if (p.currencyCode && p.currencyCode !== 'USD') continue
    usd += Number(p.units ?? 0) + Number(p.nanos ?? 0) / 1e9
  }
  return usd
}

/**
 * Google's parkingOptions, narrowed to the flags a rider actually needs before
 * leaving a car somewhere unfamiliar. Returns undefined when nothing is known,
 * which is the common case — the field is absent on most results, so the card
 * has to render happily without it.
 */
function toParkingInfo(o: Record<string, unknown> | null | undefined): ParkingInfo | undefined {
  if (!o) return undefined
  const info: ParkingInfo = {}
  if (o.hasPaidParkingLot === true) info.paidLot = true
  if (o.hasFreeParkingLot === true) info.freeLot = true
  if (o.hasPaidGarageParking === true) info.paidGarage = true
  if (o.hasFreeGarageParking === true) info.freeGarage = true
  if (o.hasPaidStreetParking === true) info.paidStreet = true
  if (o.hasFreeStreetParking === true) info.freeStreet = true
  return Object.keys(info).length ? info : undefined
}

/**
 * A Routes leg step. Note `staticDurationMillis`: steps carry no
 * `durationMillis` at all, which is easy to miss and silently renders every
 * walk leg as 0 min.
 */
function parseStep(step: any): TransitStep {
  const durationMin = msToMin(step.staticDurationMillis)
  const td = step.transitDetails
  if (td) {
    const line = td.transitLine
    const lineName = line?.shortName ?? line?.name ?? 'Transit'
    return {
      kind: 'transit',
      label: `${lineName} → ${td.arrivalStop?.name ?? ''}`,
      vehicle: line?.vehicle?.vehicleType ? String(line.vehicle.vehicleType) : undefined,
      lineName,
      departStop: td.departureStop?.name,
      departStopLocation: toPoint(td.departureStop?.location),
      arriveStop: td.arrivalStop?.name,
      arriveStopLocation: toPoint(td.arrivalStop?.location),
      departTime: toDate(td.departureTime),
      arriveTime: toDate(td.arrivalTime),
      durationMin,
    }
  }
  return { kind: 'walk', label: 'Walk', durationMin }
}

/**
 * Fold runs of walking into one leg each.
 *
 * The legacy service returned a walk to the stop, the ride, and a walk at the
 * far end. Routes breaks the same walking into a step per turn — a Bainbridge
 * itinerary came back as ten steps, seven of them walks under a minute, so the
 * card rendered a row of "0m" chips. Same journey either way; this is the shape
 * the UI was written for and the one a rider can read.
 */
function coalesceWalks(steps: TransitStep[]): TransitStep[] {
  const out: TransitStep[] = []
  for (const s of steps) {
    const prev = out[out.length - 1]
    if (s.kind === 'walk' && prev?.kind === 'walk') prev.durationMin += s.durationMin
    else out.push({ ...s })
  }
  // A walk Google measures in seconds is still a walk; don't let rounding to
  // zero make the itinerary look like it skips a step.
  return out.filter((s) => s.kind !== 'walk' || s.durationMin >= 0.5)
}

/**
 * When the rider leaves home and when they get where they're going.
 *
 * The legacy DirectionsLeg carried `departure_time` / `arrival_time`; a Routes
 * leg carries neither, and only the transit steps are on a schedule. So anchor
 * on the first and last boarding and stretch out over the walks at each end.
 * Without this `waitMin` silently becomes zero everywhere, which is the whole
 * reason a 30-minute ferry wait or a 7-hour dawn wait is visible at all.
 */
function transitWindow(steps: TransitStep[]): { departureTime?: Date; arrivalTime?: Date } {
  const first = steps.findIndex((s) => s.kind === 'transit')
  if (first < 0) return {}
  let last = first
  for (let i = steps.length - 1; i > first; i--) {
    if (steps[i].kind === 'transit') {
      last = i
      break
    }
  }
  const leadMin = steps.slice(0, first).reduce((a, s) => a + s.durationMin, 0)
  const trailMin = steps.slice(last + 1).reduce((a, s) => a + s.durationMin, 0)
  const dep = steps[first].departTime
  const arr = steps[last].arriveTime
  return {
    departureTime: dep ? new Date(dep.getTime() - leadMin * 60_000) : undefined,
    arrivalTime: arr ? new Date(arr.getTime() + trailMin * 60_000) : undefined,
  }
}

export class GoogleProvider implements RoutingProvider {
  readonly id = 'google' as const
  readonly label = 'Google Maps'
  private apiKey: string
  private geocoder?: google.maps.Geocoder
  private suggestionResolvers = new Map<string, () => Promise<Place>>()
  private describeCache = new Map<string, string>()

  constructor(apiKey: string) {
    this.apiKey = apiKey
  }

  async ready(): Promise<void> {
    await loadScript(this.apiKey)
    if (authFailed) {
      throw new Error('Google rejected this API key — open the glovebox and re-paste it.')
    }
  }

  /**
   * One live autocomplete session per input field. Without a token every
   * debounced keystroke bills as its own Autocomplete request and the details
   * lookup bills again at full rate; with one, the whole search bills as a
   * single session. Keyed by field because several inputs share this provider
   * and interleaved sessions invalidate each other's tokens.
   */
  private sessionTokens = new Map<string, unknown>()

  private sessionToken(places: Record<string, any>, key: string): unknown {
    let t = this.sessionTokens.get(key)
    if (!t) {
      t = new places.AutocompleteSessionToken()
      this.sessionTokens.set(key, t)
    }
    return t
  }

  async suggest(query: string, sessionKey = 'default'): Promise<PlaceSuggestion[]> {
    await this.ready()
    const places = (google.maps as unknown as { places?: Record<string, any> }).places
    this.suggestionResolvers.clear()

    // New Places API — the only one available to Google projects created after March 2025.
    if (places?.AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
      const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: query,
        sessionToken: this.sessionToken(places, sessionKey),
      })
      const out: PlaceSuggestion[] = []
      for (const s of suggestions ?? []) {
        const p = s.placePrediction
        if (!p) continue
        const id: string = p.placeId
        this.suggestionResolvers.set(id, async () => {
          const place = p.toPlace()
          await place.fetchFields({ fields: ['location', 'displayName', 'formattedAddress'] })
          return {
            name: place.displayName ?? p.mainText?.text ?? query,
            address: place.formattedAddress ?? undefined,
            location: { lat: place.location.lat(), lng: place.location.lng() },
            placeId: id,
          }
        })
        out.push({
          id,
          primary: p.mainText?.text ?? p.text?.text ?? '',
          secondary: p.secondaryText?.text ?? undefined,
        })
      }
      return out
    }

    // Legacy fallback for older keys/projects.
    const svc = new google.maps.places.AutocompleteService()
    const res = await svc.getPlacePredictions({ input: query })
    return res.predictions.map((pred) => {
      this.suggestionResolvers.set(pred.place_id, async () => {
        const geo = await this.geo().geocode({ placeId: pred.place_id })
        const g = geo.results[0]
        return {
          name: pred.structured_formatting.main_text,
          address: g?.formatted_address,
          location: {
            lat: g?.geometry.location.lat() ?? 0,
            lng: g?.geometry.location.lng() ?? 0,
          },
          placeId: pred.place_id,
        }
      })
      return {
        id: pred.place_id,
        primary: pred.structured_formatting.main_text,
        secondary: pred.structured_formatting.secondary_text,
      }
    })
  }

  async resolve(suggestionId: string, sessionKey = 'default'): Promise<Place> {
    const fn = this.suggestionResolvers.get(suggestionId)
    if (!fn) throw new Error('Suggestion expired — type the place again.')
    try {
      return await fn()
    } finally {
      // The details call the SDK makes inside fn() closes the session. Reusing a
      // spent token makes Google bill every request in the next search
      // individually, so retire it whether or not the lookup succeeded.
      this.sessionTokens.delete(sessionKey)
    }
  }

  private routeCache = new Map<string, Promise<RouteResult | null>>()
  private matrixCache = new Map<string, Promise<MatrixEntry[][]>>()

  // Session memo: re-plans and selection-click rebuilds ask for routes the plan
  // already fetched; identical requests within a session cost zero quota.
  async route(req: RouteRequest): Promise<RouteResult | null> {
    const key = [
      req.mode,
      cacheKeyPoint(req.origin),
      cacheKeyPoint(req.destination),
      (req.waypoints ?? []).map(cacheKeyPoint).join(';'),
      req.optimizeWaypoints ? 1 : 0,
      cacheKeyTime(req.departureTime),
      cacheKeyTime(req.arrivalTime),
      req.withTolls ? 'tolls' : '',
    ].join('|')
    const hit = this.routeCache.get(key)
    if (hit) return hit
    const p = this.routeImpl(req)
    this.routeCache.set(key, p)
    if (this.routeCache.size > 150) {
      this.routeCache.delete(this.routeCache.keys().next().value as string)
    }
    p.catch(() => this.routeCache.delete(key))
    return p
  }

  private async routeImpl(req: RouteRequest): Promise<RouteResult | null> {
    await this.ready()
    const isTransit = req.mode === 'transit'
    const fields = ['path', 'legs', 'distanceMeters', 'durationMillis']
    if (req.optimizeWaypoints) fields.push('optimizedIntermediateWaypointIndices')
    if (req.withTolls) fields.push('travelAdvisory')

    const request: Record<string, unknown> = {
      origin: req.origin,
      destination: req.destination,
      travelMode: isTransit ? 'TRANSIT' : 'DRIVING',
      fields,
    }
    if (req.withTolls) {
      request.extraComputations = ['TOLLS']
      request.routeModifiers = { vehicleInfo: { emissionType: 'GASOLINE' } }
    }
    if (req.waypoints?.length) {
      request.intermediates = req.waypoints.map((l) => ({ location: l }))
      if (req.optimizeWaypoints) request.optimizeWaypointOrder = true
    }
    if (isTransit) {
      // arrive-by wins when both are set; Routes rejects the pair.
      if (req.arrivalTime) request.arrivalTime = req.arrivalTime
      else if (req.departureTime) request.departureTime = req.departureTime
    } else if (req.departureTime && req.departureTime.getTime() > Date.now()) {
      request.departureTime = req.departureTime
      // TRAFFIC_AWARE_OPTIMAL is what the legacy service applied whenever
      // departure_time was set, so it is the like-for-like choice everywhere it
      // is allowed.
      //
      // It is not allowed alongside waypoint optimisation: Routes rejects the
      // pair outright with "optimizeWaypointOrder is not supported for
      // RoutingPreference TRAFFIC_AWARE_OPTIMAL", where the legacy service
      // accepted both happily. Every multi-rider plan asks for exactly that
      // combination, so without this the whole app 400s the moment a second
      // rider is added. TRAFFIC_AWARE is still traffic-aware and still the same
      // billing tier — it trades a little ETA quality for latency.
      request.routingPreference = req.optimizeWaypoints ? 'TRAFFIC_AWARE' : 'TRAFFIC_AWARE_OPTIMAL'
    }

    const route = await this.routeWithRetry(request)
    if (!route) return null

    const legs: any[] = route.legs ?? []
    const legDurationsMin = legs.map((l) => msToMin(l.durationMillis))
    const path = (route.path ?? [])
      .map(toPoint)
      .filter((p: LatLng | undefined): p is LatLng => !!p)
    const order: number[] = route.optimizedIntermediateWaypointIndices ?? []
    const result: RouteResult = {
      durationMin: msToMin(route.durationMillis),
      distanceKm: (route.distanceMeters ?? 0) / 1000,
      path,
      legDurationsMin,
      waypointOrder: order.length ? order : undefined,
    }
    if (req.withTolls) {
      result.tollsUSD = readTolls(route.travelAdvisory)
      result.legTollsUSD = legs.map((l) => readTolls(l.travelAdvisory))
    }
    if (isTransit) {
      const steps = coalesceWalks((legs[0]?.steps ?? []).map(parseStep))
      result.transitSteps = steps
      Object.assign(result, transitWindow(steps))
    }
    return result
  }

  private async routeWithRetry(
    request: Record<string, unknown>,
    attempt = 0,
  ): Promise<any | null> {
    try {
      const { Route } = await routesLib()
      const { routes } = await rejectOnAuthFailure<any>(Route.computeRoutes(request))
      // No route at all — no transit service in this window, typically. A real
      // answer, not a failure: the transit gate is built on it.
      return routes?.[0] ?? null
    } catch (e) {
      const err = e as { code?: string; message?: string }
      const tag = `${err.code ?? ''} ${err.message ?? e}`
      if (tag.includes('ZERO_RESULTS') || tag.includes('NOT_FOUND')) return null
      if (
        (tag.includes('OVER_QUERY_LIMIT') || tag.includes('RESOURCE_EXHAUSTED')) &&
        attempt < 2 &&
        shouldRetryQuota()
      ) {
        await sleep(1200 * (attempt + 1))
        return this.routeWithRetry(request, attempt + 1)
      }
      // Retries are spent, or another call already latched: the day's budget.
      if (isQuotaSignal(tag)) quotaExhausted = true
      throw new Error(`Route request failed: ${tag.trim()}`)
    }
  }

  async matrix(
    origins: LatLng[],
    destinations: LatLng[],
    req: MatrixRequest,
  ): Promise<MatrixEntry[][]> {
    const key = [
      req.mode,
      origins.map(cacheKeyPoint).join(';'),
      destinations.map(cacheKeyPoint).join(';'),
      cacheKeyTime(req.departureTime),
      cacheKeyTime(req.arrivalTime),
    ].join('|')
    const hit = this.matrixCache.get(key)
    if (hit) return hit
    const p = this.matrixImpl(origins, destinations, req)
    this.matrixCache.set(key, p)
    if (this.matrixCache.size > 50) {
      this.matrixCache.delete(this.matrixCache.keys().next().value as string)
    }
    p.catch(() => this.matrixCache.delete(key))
    return p
  }

  private async matrixImpl(
    origins: LatLng[],
    destinations: LatLng[],
    req: MatrixRequest,
    attempt = 0,
  ): Promise<MatrixEntry[][]> {
    await this.ready()
    const isTransit = req.mode === 'transit'
    const request: Record<string, unknown> = {
      origins,
      destinations,
      travelMode: isTransit ? 'TRANSIT' : 'DRIVING',
      fields: ['durationMillis', 'distanceMeters', 'condition'],
    }
    if (isTransit) {
      // routingPreference is rejected outside DRIVING, which is also why the
      // transit matrix never escalates past the Essentials tier.
      if (req.arrivalTime) request.arrivalTime = req.arrivalTime
      else if (req.departureTime) request.departureTime = req.departureTime
    }
    // Driving stays deliberately untimed and therefore traffic-unaware, exactly
    // as the legacy Distance Matrix call was. Adding a time here would move
    // every drive figure at once and push the matrix onto the Pro tier.

    let matrix: any
    try {
      const { RouteMatrix } = await routesLib()
      const res = await rejectOnAuthFailure<any>(RouteMatrix.computeRouteMatrix(request))
      matrix = res.matrix
    } catch (e) {
      const err = e as { code?: string; message?: string }
      const tag = `${err.code ?? ''} ${err.message ?? e}`
      // Matrix elements are spent in bursts — one plan fires a row per rider
      // per leg — so the per-minute limit is easy to clip. Back off like
      // routes do; failing here silently drops a rider's driving options.
      if (
        (tag.includes('OVER_QUERY_LIMIT') || tag.includes('RESOURCE_EXHAUSTED')) &&
        attempt < 2 &&
        shouldRetryQuota()
      ) {
        await sleep(1200 * (attempt + 1))
        return this.matrixImpl(origins, destinations, req, attempt + 1)
      }
      if (isQuotaSignal(tag)) quotaExhausted = true
      throw e
    }
    return (matrix.rows ?? []).map((row: any) =>
      (row.items ?? []).map((item: any) =>
        String(item.condition) === 'ROUTE_EXISTS'
          ? {
              durationMin: msToMin(item.durationMillis),
              distanceKm: (item.distanceMeters ?? 0) / 1000,
            }
          : { durationMin: Infinity, distanceKm: Infinity },
      ),
    )
  }

  async describePoint(p: LatLng): Promise<string> {
    const key = `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`
    const cached = this.describeCache.get(key)
    if (cached) return cached
    await this.ready()
    try {
      const res = await this.geo().geocode({ location: p })
      const first = res.results[0]
      let name = ''
      if (first) {
        const comps = first.address_components
        const pick = (type: string) => comps.find((c) => c.types.includes(type))
        const locality =
          pick('neighborhood') ?? pick('sublocality') ?? pick('locality') ?? pick('postal_town')
        const state = pick('administrative_area_level_1')
        name = locality
          ? `${locality.long_name}${state ? ', ' + state.short_name : ''}`
          : first.formatted_address.split(',').slice(0, 2).join(',')
      }
      const label = name ? `near ${name}` : key
      this.describeCache.set(key, label)
      return label
    } catch {
      return key
    }
  }


  private navPointCache = new Map<string, Promise<Place>>()

  /**
   * Where a car can actually stop for this place.
   *
   * Geocoding v4 (GA since March 2026) publishes navigation points tagged
   * PICKUP, DROPOFF and PARKING. A stadium or a campus geocodes to the middle
   * of its footprint, which can be somewhere no vehicle reaches; these are
   * points beside a road, offset to mark the correct side.
   *
   * Google's rule, followed here: prefer a DRIVE point whose usage matches what
   * you're doing, then any DRIVE point, then leave the place alone.
   *
   * Caveat worth carrying: this is a web-service endpoint called from the
   * browser, which is the pattern the Routes migration removed. It works and
   * the key is referrer-restricted, but it is the one call that would want the
   * Pages function if this ever ships publicly.
   */
  async arrivalPoint(place: Place, purpose: 'pickup' | 'dropoff' | 'parking'): Promise<Place> {
    const key = `${purpose}:${place.placeId ?? cacheKeyPoint(place.location)}`
    const hit = this.navPointCache.get(key)
    if (hit) return hit
    const p = this.arrivalPointImpl(place, purpose)
    this.navPointCache.set(key, p)
    p.catch(() => this.navPointCache.delete(key))
    return p
  }

  private async arrivalPointImpl(
    place: Place,
    purpose: 'pickup' | 'dropoff' | 'parking',
  ): Promise<Place> {
    const body = place.placeId
      ? { place: `places/${place.placeId}` }
      : {
          locationQuery: {
            location: { latitude: place.location.lat, longitude: place.location.lng },
          },
        }
    try {
      const res = await fetch('https://geocode.googleapis.com/v4/geocode/destinations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': 'destinations.navigationPoints',
        },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        if (isQuotaSignal(await res.text().catch(() => ''), res.status)) quotaExhausted = true
        return place
      }
      const data = (await res.json()) as {
        destinations?: {
          navigationPoints?: {
            location?: { latitude?: number; longitude?: number }
            travelModes?: string[]
            usages?: string[]
          }[]
        }[]
      }
      const points = data.destinations?.[0]?.navigationPoints ?? []
      const wanted = purpose === 'parking' ? 'PARKING' : purpose === 'pickup' ? 'PICKUP' : 'DROPOFF'
      const drivable = points.filter((n) => n.travelModes?.includes('DRIVE'))
      const chosen = drivable.find((n) => n.usages?.includes(wanted)) ?? drivable[0]
      const lat = chosen?.location?.latitude
      const lng = chosen?.location?.longitude
      if (typeof lat !== 'number' || typeof lng !== 'number') return place
      // Name and place id are kept: only where the car stops changes, never
      // what the plan calls the place.
      return { ...place, location: { lat, lng } }
    } catch {
      return place
    }
  }

  private tzCache = new Map<string, Promise<string | null>>()

  async timeZoneAt(p: LatLng, when: Date): Promise<string | null> {
    const key = `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`
    const hit = this.tzCache.get(key)
    if (hit) return hit
    const promise = (async () => {
      try {
        const params = new URLSearchParams({
          location: `${p.lat},${p.lng}`,
          timestamp: String(Math.floor(when.getTime() / 1000)),
          key: this.apiKey,
        })
        const res = await fetch(`https://maps.googleapis.com/maps/api/timezone/json?${params}`)
        const data = (await res.json()) as { status?: string; timeZoneId?: string }
        if (data.status !== 'OK' || !data.timeZoneId) {
          if (isQuotaSignal(data.status ?? '', res.status)) quotaExhausted = true
          timeZoneUnavailable = true
          return null
        }
        timeZoneUnavailable = false
        return data.timeZoneId
      } catch {
        timeZoneUnavailable = true
        return null
      }
    })()
    this.tzCache.set(key, promise)
    return promise
  }

  private spotCache = new Map<string, Promise<Place | null>>()

  async findMeetupSpot(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null> {
    const key = `${purpose}:${p.lat.toFixed(3)},${p.lng.toFixed(3)}`
    const hit = this.spotCache.get(key)
    if (hit) return hit
    const promise = this.findMeetupSpotImpl(p, purpose)
    this.spotCache.set(key, promise)
    promise.catch(() => this.spotCache.delete(key))
    return promise
  }

  private async findMeetupSpotImpl(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null> {
    await this.ready()
    const places = (google.maps as unknown as { places?: Record<string, any> }).places
    if (!places?.Place?.searchNearby) return null
    // Conservative, known-valid type set (an unknown type fails the whole call).
    // 'transit_station' is deliberately absent for 'park': it matches every bus
    // stop, and in a dense corridor those fill all the nearest-first result
    // slots before any real lot appears — which is how riders were sent to
    // park at bare street intersections. Park-and-rides carry 'parking' anyway.
    // 'rest_stop' is dropped from both: probing it downtown returned a chimney
    // cleaning company, so it is mis-tagged often enough to be a liability.
    // There is no public-vs-private type — 'public_parking' is rejected as
    // unsupported — so 'park_and_ride' is the strongest signal Google offers
    // that somewhere is meant for leaving a car all day.
    const includedTypes =
      purpose === 'park'
        ? ['park_and_ride', 'parking', 'shopping_mall', 'supermarket']
        : [
            'parking',
            'shopping_mall',
            'supermarket',
            'transit_station',
            'gas_station',
            'convenience_store',
          ]
    // parkingOptions is an Atmosphere field: asking for it moves the whole
    // request from Nearby Search Pro (5,000 free/month) to Enterprise +
    // Atmosphere (1,000). Worth it where a rider is leaving a car somewhere
    // they don't know and the free/paid answer goes on their card — not worth
    // it for a cab drop-off, where nobody parks.
    const fields = ['displayName', 'location', 'formattedAddress', 'types']
    if (purpose === 'park') fields.push('parkingOptions')
    try {
      const { places: results } = await places.Place.searchNearby({
        fields,
        locationRestriction: { center: p, radius: 3000 },
        includedTypes,
        // Headroom for the filters below to have something left to choose from.
        maxResultCount: 8,
        rankPreference: places.SearchNearbyRankPreference?.DISTANCE ?? 'DISTANCE',
      })
      type Candidate = {
        location?: { lat: () => number; lng: () => number }
        displayName?: string
        formattedAddress?: string
        id?: string
        types?: string[]
        parkingOptions?: Record<string, unknown> | null
      }
      let usable = ((results ?? []) as Candidate[]).filter((r) => r.location)

      if (purpose === 'park') {
        // A bus stop is not somewhere to leave a car for six hours. They come
        // back because transit_station is in the search set (which earns its
        // place for the drop-off purpose), so filter them out here instead.
        const isStop = (r: Candidate) =>
          !!r.types?.some((t) => t === 'bus_stop' || t === 'transit_stop')
        // Google's `parking` type covers residential garages, and gives nothing
        // to tell them from a commercial lot — around the Beacon Hill sample
        // both the condo garage and a real lot came back with no types or flags
        // to separate them. The name is the only signal there is.
        const isResidential = (r: Candidate) =>
          /\b(condo|condominium|apartment|residen)/i.test(r.displayName ?? '')
        const filtered = usable.filter((r) => !isStop(r) && !isResidential(r))
        if (filtered.length) usable = filtered
      }
      if (!usable.length) return null

      // Positive evidence of a public facility, where Google offers any. Both
      // signals are absent far more often than not, so they rank rather than
      // gate: three of four lots around Lumen Field carry no parkingOptions.
      const isParkingTyped = (r: Candidate) =>
        !!r.types?.some((t) => t === 'parking' || t === 'parking_lot' || t === 'parking_garage')
      const isPublicFacility = (r: Candidate) => {
        const o = r.parkingOptions
        return (
          !!o &&
          (o.hasPaidParkingLot === true ||
            o.hasFreeParkingLot === true ||
            o.hasPaidGarageParking === true ||
            o.hasFreeGarageParking === true)
        )
      }
      // A park-and-ride is purpose-built for exactly this, so it outranks a
      // merely-parking-typed result even if that one is nearer.
      const isParkAndRide = (r: Candidate) => !!r.types?.includes('park_and_ride')
      const chosen =
        purpose === 'park'
          ? usable.find(isParkAndRide) ??
            usable.find((r) => isPublicFacility(r) && isParkingTyped(r)) ??
            usable.find(isParkingTyped) ??
            usable[0]
          : usable[0]
      const loc = chosen.location
      if (!loc) return null
      return {
        name: chosen.displayName ?? 'Meetup spot',
        address: chosen.formattedAddress ?? undefined,
        location: { lat: loc.lat(), lng: loc.lng() },
        placeId: chosen.id ?? undefined,
        parking: purpose === 'park' ? toParkingInfo(chosen.parkingOptions) : undefined,
      }
    } catch {
      return null
    }
  }


  private geo(): google.maps.Geocoder {
    this.geocoder ??= new google.maps.Geocoder()
    return this.geocoder
  }
}
