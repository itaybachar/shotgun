import type { LatLng, ParkingInfo, Place, RouteResult, TransitStep } from '../types'
import {
  QuotaError,
  type MatrixEntry,
  type MatrixRequest,
  type PlaceRef,
  type PlaceSuggestion,
  type RouteRequest,
  type RoutingProvider,
} from './RoutingProvider'
import { haversineKm } from '../engine/geo'
import { addMinutes, minutesBetween } from '../engine/schedule'

/**
 * A dev build's way to see what Google's failures do to the pages without
 * spending anything: set localStorage `shotgun.mockFail` to `matrix` to fail
 * every matrix lookup, or `quota` to refuse them as a spent quota.
 */
function mockFailure(): string | null {
  if (!import.meta.env.DEV) return null
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem('shotgun.mockFail')
  } catch {
    return null
  }
}

/** Free / paid / unknown, in the proportions Google actually returns them. */
const DEMO_PARKING: (ParkingInfo | undefined)[] = [
  { freeLot: true, freeStreet: true },
  { paidLot: true, paidStreet: true },
  undefined,
]

interface GazEntry {
  name: string
  lat: number
  lng: number
}

// Enough of the NY/NJ/Philly corridor to demo the app with zero API keys.
const GAZETTEER: GazEntry[] = [
  { name: 'Tenafly, NJ', lat: 40.9254, lng: -73.9629 },
  { name: 'Englewood, NJ', lat: 40.8929, lng: -73.9726 },
  { name: 'Fort Lee, NJ', lat: 40.8509, lng: -73.9701 },
  { name: 'Hackensack, NJ', lat: 40.8859, lng: -74.0435 },
  { name: 'Paramus, NJ', lat: 40.9445, lng: -74.0754 },
  { name: 'Ridgefield Park, NJ', lat: 40.857, lng: -74.0207 },
  { name: 'Secaucus Junction, NJ', lat: 40.7615, lng: -74.0757 },
  { name: 'MetLife Stadium, East Rutherford, NJ', lat: 40.8135, lng: -74.0745 },
  { name: 'Hoboken Terminal, NJ', lat: 40.7351, lng: -74.0278 },
  { name: 'Jersey City, NJ', lat: 40.7178, lng: -74.0431 },
  { name: 'Newark Penn Station, NJ', lat: 40.7346, lng: -74.1645 },
  { name: 'Newark Airport (EWR), NJ', lat: 40.6895, lng: -74.1745 },
  { name: 'Elizabeth, NJ', lat: 40.6639, lng: -74.2107 },
  { name: 'Rahway, NJ', lat: 40.6082, lng: -74.2776 },
  { name: 'Metropark Station, Iselin, NJ', lat: 40.5687, lng: -74.3296 },
  { name: 'New Brunswick, NJ', lat: 40.4862, lng: -74.4518 },
  { name: 'Princeton Junction, NJ', lat: 40.316, lng: -74.6237 },
  { name: 'Hamilton Station, NJ', lat: 40.2258, lng: -74.7048 },
  { name: 'Trenton Transit Center, NJ', lat: 40.2181, lng: -74.7546 },
  { name: 'Cherry Hill, NJ', lat: 39.9348, lng: -75.0307 },
  { name: 'Camden, NJ', lat: 39.9259, lng: -75.1196 },
  { name: 'Philadelphia 30th St Station, PA', lat: 39.9557, lng: -75.182 },
  { name: 'Midtown Manhattan, NYC', lat: 40.7549, lng: -73.984 },
  { name: 'Port Authority Bus Terminal, NYC', lat: 40.757, lng: -73.9903 },
  { name: 'Penn Station, NYC', lat: 40.7506, lng: -73.9935 },
  { name: 'Union Square, NYC', lat: 40.7359, lng: -73.9911 },
  { name: 'Lower Manhattan (FiDi), NYC', lat: 40.7075, lng: -74.0113 },
  { name: 'Harlem, NYC', lat: 40.8116, lng: -73.9465 },
  { name: 'George Washington Bridge Plaza, NYC', lat: 40.8517, lng: -73.9527 },
  { name: 'Downtown Brooklyn, NYC', lat: 40.6928, lng: -73.9903 },
  { name: 'Williamsburg, Brooklyn, NYC', lat: 40.7081, lng: -73.9571 },
  { name: 'Long Island City, Queens, NYC', lat: 40.7447, lng: -73.9485 },
  { name: 'Riverdale, Bronx, NYC', lat: 40.89, lng: -73.912 },
  { name: 'Fordham, Bronx, NYC', lat: 40.862, lng: -73.89 },
  { name: 'Yonkers, NY', lat: 40.9312, lng: -73.8988 },
  { name: 'Tarrytown, NY', lat: 41.0762, lng: -73.8587 },
  { name: 'White Plains, NY', lat: 41.034, lng: -73.7629 },
  { name: 'Stamford, CT', lat: 41.0534, lng: -73.5387 },
  // Seattle cluster — keeps the "Bongos run" example working keyless.
  { name: 'Ballard, Seattle', lat: 47.6687, lng: -122.3846 },
  { name: 'Fremont, Seattle', lat: 47.6505, lng: -122.3505 },
  { name: 'Green Lake, Seattle', lat: 47.6805, lng: -122.3405 },
  { name: 'Capitol Hill, Seattle', lat: 47.623, lng: -122.319 },
  { name: 'Westlake Center, Seattle', lat: 47.6116, lng: -122.3372 },
  { name: 'Queen Anne, Seattle', lat: 47.637, lng: -122.357 },
  { name: 'Magnolia Village, Seattle', lat: 47.64, lng: -122.399 },
  { name: 'University District, Seattle', lat: 47.6605, lng: -122.313 },
  { name: 'Northgate Station, Seattle', lat: 47.7062, lng: -122.3271 },
  { name: 'SODO Station, Seattle', lat: 47.5811, lng: -122.3272 },
]

const ROAD_FACTOR = 1.27
const TRANSIT_FACTOR = 1.35

function driveMinutes(km: number): number {
  const avgKmh = km < 4 ? 26 : km < 15 ? 42 : km < 60 ? 68 : 82
  return 3 + (km / avgKmh) * 60
}

function hashStr(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

function nearestEntry(p: LatLng): { entry: GazEntry; km: number } {
  let best = GAZETTEER[0]
  let bestKm = Infinity
  for (const g of GAZETTEER) {
    const km = haversineKm(p, { lat: g.lat, lng: g.lng })
    if (km < bestKm) {
      bestKm = km
      best = g
    }
  }
  return { entry: best, km: bestKm }
}

/** Interpolate extra points into each segment so path sampling has something to chew on. */
function densify(pts: LatLng[]): LatLng[] {
  const out: LatLng[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    for (let s = 1; s <= 12; s++) {
      const t = s / 12
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t })
    }
  }
  return out
}

function permutations(idx: number[]): number[][] {
  if (idx.length <= 1) return [idx]
  const out: number[][] = []
  idx.forEach((v, i) => {
    const rest = [...idx.slice(0, i), ...idx.slice(i + 1)]
    for (const p of permutations(rest)) out.push([v, ...p])
  })
  return out
}

function bestOrder(origin: LatLng, waypoints: LatLng[], dest: LatLng): number[] {
  let best: number[] = waypoints.map((_, i) => i)
  let bestKm = Infinity
  for (const perm of permutations(best)) {
    const pts = [origin, ...perm.map((i) => waypoints[i]), dest]
    let km = 0
    for (let i = 1; i < pts.length; i++) km += haversineKm(pts[i - 1], pts[i])
    if (km < bestKm) {
      bestKm = km
      best = perm
    }
  }
  return best
}

const floorTo15 = (d: Date) =>
  new Date(Math.floor(d.getTime() / (15 * 60_000)) * 15 * 60_000)
const ceilTo15 = (d: Date) =>
  new Date(Math.ceil(d.getTime() / (15 * 60_000)) * 15 * 60_000)

export class MockProvider implements RoutingProvider {
  readonly id = 'mock' as const
  readonly label = 'Demo estimates'

  async ready(): Promise<void> {}

  async suggest(query: string): Promise<PlaceSuggestion[]> {
    const q = query.trim().toLowerCase()
    if (q.length < 2) return []
    return GAZETTEER.map((g, i) => ({ g, i }))
      .filter(({ g }) => g.name.toLowerCase().includes(q))
      .slice(0, 6)
      .map(({ g, i }) => ({ id: String(i), primary: g.name, secondary: 'demo location' }))
  }

  async resolve(suggestionId: string): Promise<Place> {
    const g = GAZETTEER[Number(suggestionId)]
    if (!g) throw new Error('Unknown demo place')
    return { name: g.name, location: { lat: g.lat, lng: g.lng } }
  }

  async route(req: RouteRequest): Promise<RouteResult | null> {
    const r = req.mode === 'driving' ? this.driveRoute(req) : this.transitRoute(req)
    // Demo tolls: flat $16 whenever the trip crosses the Hudson, priced per leg
    // so the attribution path has something to chew on.
    if (r && req.withTolls) {
      const pts = [req.origin, ...(req.waypoints ?? []), req.destination]
      const legTolls = pts.slice(1).map((to, i) => {
        const a = eastOfHudson(pts[i])
        const b = eastOfHudson(to)
        return a !== null && b !== null && a !== b ? 16 : (0 as number)
      })
      r.legTollsUSD = legTolls
      r.tollsUSD = legTolls.reduce((x, y) => x + y, 0)
    }
    return r
  }

  private driveRoute(req: RouteRequest): RouteResult {
    let wps = req.waypoints ?? []
    let order: number[] | undefined
    if (req.optimizeWaypoints && wps.length > 1) {
      order = bestOrder(req.origin, wps, req.destination)
      wps = order.map((i) => (req.waypoints as LatLng[])[i])
    }
    const pts = [req.origin, ...wps, req.destination]
    const legDurationsMin: number[] = []
    let distanceKm = 0
    for (let i = 1; i < pts.length; i++) {
      const legKm = haversineKm(pts[i - 1], pts[i]) * ROAD_FACTOR
      distanceKm += legKm
      legDurationsMin.push(driveMinutes(legKm))
    }
    return {
      durationMin: legDurationsMin.reduce((a, b) => a + b, 0),
      distanceKm,
      path: densify(pts),
      legDurationsMin,
      waypointOrder: order,
    }
  }

  private transitRoute(req: RouteRequest): RouteResult | null {
    const km = haversineKm(req.origin, req.destination) * TRANSIT_FACTOR
    if (km > 220 || km < 0.5) return null
    const rail = km > 28
    const rideMin = (km / (rail ? 55 : 24)) * 60
    const walkA = 6
    const walkB = 5
    const connectMin = 8 // transfer wait between legs

    const from = nearestEntry(req.origin)
    const to = nearestEntry(req.destination)
    const departStop = from.km < 5 ? from.entry.name : 'Local stop'
    const departStopLocation =
      from.km < 5 ? { lat: from.entry.lat, lng: from.entry.lng } : req.origin
    const arriveStop = to.km < 5 ? to.entry.name : 'Roadside stop'
    const arriveStopLocation =
      to.km < 5 ? { lat: to.entry.lat, lng: to.entry.lng } : req.destination

    const h = hashStr(departStop + arriveStop)

    // Long hauls get a real transfer at the gazetteer entry nearest the route
    // midpoint (e.g. Princeton Junction on NYC→Cherry Hill) so hub-interception
    // features have something to find in demo mode.
    interface Leg {
      lineName: string
      vehicle: string
      departStop: string
      departStopLocation: { lat: number; lng: number }
      arriveStop: string
      arriveStopLocation: { lat: number; lng: number }
      rideMin: number
    }
    const legs: Leg[] = []
    const midpoint = {
      lat: (req.origin.lat + req.destination.lat) / 2,
      lng: (req.origin.lng + req.destination.lng) / 2,
    }
    const mid = nearestEntry(midpoint)
    const midDistinct =
      mid.km < 30 &&
      haversineKm({ lat: mid.entry.lat, lng: mid.entry.lng }, departStopLocation) > 5 &&
      haversineKm({ lat: mid.entry.lat, lng: mid.entry.lng }, arriveStopLocation) > 5
    if (km > 80 && midDistinct) {
      const midLoc = { lat: mid.entry.lat, lng: mid.entry.lng }
      const d1 = haversineKm(req.origin, midLoc)
      const d2 = haversineKm(midLoc, req.destination)
      const ride1 = rideMin * (d1 / (d1 + d2))
      const leg2Rail = d2 * TRANSIT_FACTOR > 28
      legs.push({
        lineName: `Rail ${140 + (h % 9)}`,
        vehicle: 'COMMUTER_TRAIN',
        departStop,
        departStopLocation,
        arriveStop: mid.entry.name,
        arriveStopLocation: midLoc,
        rideMin: ride1,
      })
      legs.push({
        lineName: leg2Rail ? `Rail ${150 + (h % 7)}` : `Bus ${100 + (h % 80)}`,
        vehicle: leg2Rail ? 'COMMUTER_TRAIN' : 'BUS',
        departStop: mid.entry.name,
        departStopLocation: midLoc,
        arriveStop,
        arriveStopLocation,
        rideMin: rideMin - ride1,
      })
    } else {
      legs.push({
        lineName: rail ? `Rail ${140 + (h % 9)}` : `Bus ${100 + (h % 80)}`,
        vehicle: rail ? 'COMMUTER_TRAIN' : 'BUS',
        departStop,
        departStopLocation,
        arriveStop,
        arriveStopLocation,
        rideMin,
      })
    }

    const connects = (legs.length - 1) * connectMin
    const totalRide = legs.reduce((a, l) => a + l.rideMin, 0)
    let durationMin = walkA + totalRide + connects + walkB

    // Fictional 15-minute headway so timelines look like real schedules.
    let firstBoard: Date | undefined
    let departureTime: Date | undefined
    let arrivalTime: Date | undefined
    if (req.arrivalTime) {
      firstBoard = floorTo15(addMinutes(req.arrivalTime, -(walkB + totalRide + connects)))
    } else if (req.departureTime) {
      firstBoard = ceilTo15(addMinutes(req.departureTime, walkA))
    }

    const steps: TransitStep[] = [{ kind: 'walk', label: 'Walk to stop', durationMin: walkA }]
    let t = firstBoard
    for (const leg of legs) {
      const board = t
      const alight = t ? addMinutes(t, leg.rideMin) : undefined
      steps.push({
        kind: 'transit',
        label: `${leg.lineName} → ${leg.arriveStop}`,
        vehicle: leg.vehicle,
        lineName: leg.lineName,
        departStop: leg.departStop,
        departStopLocation: leg.departStopLocation,
        arriveStop: leg.arriveStop,
        arriveStopLocation: leg.arriveStopLocation,
        departTime: board,
        arriveTime: alight,
        durationMin: leg.rideMin,
      })
      t = alight ? addMinutes(alight, connectMin) : undefined
    }
    steps.push({ kind: 'walk', label: 'Walk from stop', durationMin: walkB })

    if (firstBoard) {
      departureTime = req.departureTime ?? addMinutes(firstBoard, -walkA)
      const lastAlight = addMinutes(firstBoard, totalRide + connects)
      arrivalTime = addMinutes(lastAlight, walkB)
      durationMin = minutesBetween(departureTime, arrivalTime)
    }

    return {
      durationMin,
      distanceKm: km,
      path: densify([req.origin, req.destination]),
      legDurationsMin: [durationMin],
      transitSteps: steps,
      departureTime,
      arrivalTime,
    }
  }

  async matrix(
    origins: LatLng[],
    destinations: LatLng[],
    req: MatrixRequest,
  ): Promise<MatrixEntry[][]> {
    const failure = mockFailure()
    if (failure === 'quota') throw new QuotaError('Demo: quota refused (shotgun.mockFail)')
    if (failure === 'matrix') throw new Error('Demo: matrix lookup failed (shotgun.mockFail)')
    // Transit is answered by running the mock's own itinerary model per pair.
    // Free here, and it means the transit-matrix path can be exercised offline
    // rather than only against the live provider.
    if (req.mode === 'transit') {
      const rows: MatrixEntry[][] = []
      for (const o of origins) {
        const row: MatrixEntry[] = []
        for (const d of destinations) {
          const r = await this.route({
            origin: o,
            destination: d,
            mode: 'transit',
            departureTime: req.departureTime,
            arrivalTime: req.arrivalTime,
          })
          row.push(
            r
              ? { durationMin: r.durationMin, distanceKm: r.distanceKm }
              : { durationMin: Infinity, distanceKm: Infinity },
          )
        }
        rows.push(row)
      }
      return rows
    }
    return origins.map((o) =>
      destinations.map((d) => {
        const km = haversineKm(o, d) * ROAD_FACTOR
        return { durationMin: driveMinutes(km), distanceKm: km }
      }),
    )
  }

  // Demo mode has no navigation points; the place is already the best guess.
  async arrivalPoint(place: Place): Promise<Place> {
    return place
  }

  async describePoint(p: LatLng): Promise<string> {
    const { entry, km } = nearestEntry(p)
    return km < 12 ? `near ${entry.name}` : `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`
  }

  /** Demo places carry no IDs, so the gazetteer entry under the point names it. */
  async placeLabel(p: PlaceRef): Promise<string> {
    const { entry, km } = nearestEntry(p)
    return km < 1 ? entry.name : this.describePoint(p)
  }

  // Demo mode has no timezone service; times stay in the device zone.
  async timeZoneAt(): Promise<string | null> {
    return null
  }

  async findMeetupSpot(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null> {
    const { entry, km } = nearestEntry(p)
    if (km > 10) return null
    return {
      name: purpose === 'park' ? `${entry.name} park & ride` : `${entry.name} main stop`,
      address: `${entry.name} (demo)`,
      location: { lat: entry.lat, lng: entry.lng },
      // Cycle free / paid / nothing-known across the gazetteer so demo mode
      // exercises all three renderings — the third is what Google actually
      // returns most of the time, so it has to look deliberate rather than broken.
      parking: purpose !== 'park' ? undefined : DEMO_PARKING[entry.name.charCodeAt(0) % 3],
    }
  }

}

/** Rough Hudson-river line by latitude; null when outside the NYC corridor. */
function eastOfHudson(p: LatLng): boolean | null {
  if (p.lat < 40.55 || p.lat > 41.1) return null
  const hudsonLng = -74.02 + (p.lat - 40.7) * 0.4
  return p.lng > hudsonLng
}
