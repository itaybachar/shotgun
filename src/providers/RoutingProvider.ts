import type { LatLng, Place, RouteResult, TravelMode } from '../types'

export interface RouteRequest {
  origin: LatLng
  destination: LatLng
  mode: TravelMode
  waypoints?: LatLng[]
  optimizeWaypoints?: boolean
  /** Driving: traffic model anchor. Transit: leave-at time. */
  departureTime?: Date
  /** Transit only: arrive-by time. */
  arrivalTime?: Date
  /**
   * Also price the tolls on this route. Costs no extra request — it rides along
   * on one already being made — but it escalates that request to the Enterprise
   * tier, so ask only where the answer is used.
   */
  withTolls?: boolean
}

export interface MatrixEntry {
  durationMin: number
  distanceKm: number
}

export interface MatrixRequest {
  mode: TravelMode
  /** Driving: traffic model anchor. Transit: leave-at time. */
  departureTime?: Date
  /** Transit only: arrive-by time. */
  arrivalTime?: Date
}

/** A place as a carpool stores it: an ID when Google gave one, and coordinates. */
export interface PlaceRef {
  placeId?: string
  lat: number
  lng: number
}

export interface PlaceSuggestion {
  id: string
  primary: string
  secondary?: string
}

/**
 * Google refused a call for quota. Not a missing option: the engine lets it
 * through its catch-and-carry-on blocks, so a plan stops where it is instead
 * of finishing without everything that lookup would have found — the way a
 * spent cap once sent three riders home by bus without their cars.
 */
export class QuotaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QuotaError'
  }
}

export interface RoutingProvider {
  readonly id: 'google' | 'mock'
  readonly label: string
  /** Resolves once the provider is usable (e.g. Maps script loaded). Safe to call repeatedly. */
  ready(): Promise<void>
  /**
   * `sessionKey` ties the keystrokes of one search to the resolve that ends it,
   * so Places bills the lot as a single Autocomplete session instead of one
   * request per keystroke plus a full-rate details lookup. Each input field
   * passes its own stable key, since several are on screen at once.
   */
  suggest(query: string, sessionKey?: string): Promise<PlaceSuggestion[]>
  /** Resolve a suggestion from the most recent suggest() call into a concrete Place. */
  resolve(suggestionId: string, sessionKey?: string): Promise<Place>
  /** null means no route exists (e.g. no transit service for that window). */
  route(req: RouteRequest): Promise<RouteResult | null>
  /**
   * Durations/distances for every origin×destination pair, one call. Rows follow
   * `origins`, columns follow `destinations`.
   *
   * Many-to-many rather than the one-to-many shape the legacy Distance Matrix
   * imposed: the questions worth asking here — "how far is each candidate from
   * both ends of the trip" and "which of these points can the rider reach by
   * transit" — are matrices, and asking them one row at a time is what makes
   * them expensive.
   */
  matrix(
    origins: LatLng[],
    destinations: LatLng[],
    req: MatrixRequest,
  ): Promise<MatrixEntry[][]>
  /** Short human name for an arbitrary coordinate ("Ridgefield Park, NJ"). */
  describePoint(p: LatLng): Promise<string>
  /**
   * A label for a place a carpool stored. It may keep a place's ID and
   * coordinates but never its name, so the name is looked up again each
   * session. 'name' is the place's own name (Place Details Pro); 'address' its
   * short address (Essentials) — cheaper, and enough for where someone lives.
   */
  placeLabel(p: PlaceRef, detail: 'name' | 'address'): Promise<string>
  /**
   * Nearest real facility to a route point — somewhere a person can actually
   * park ('park') or be dropped off ('dropoff'): lots, malls, stations, rest
   * stops. null when nothing suitable is nearby (the option should not exist).
   */
  findMeetupSpot(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null>
  /**
   * Snap a place to a point a car can actually stop at for it.
   *
   * A venue geocodes to the middle of its footprint, which for a stadium or a
   * campus can be somewhere no vehicle can reach. Google publishes navigation
   * points tagged PICKUP, DROPOFF and PARKING for exactly this. Returns the
   * place unchanged when nothing better is known, so callers can use the result
   * unconditionally.
   */
  arrivalPoint(place: Place, purpose: 'pickup' | 'dropoff' | 'parking'): Promise<Place>
  /**
   * IANA timezone at a location ("Asia/Jerusalem"), so trip times mean local
   * time at the destination rather than on the planner's device. null when
   * unavailable — caller falls back to the device zone.
   */
  timeZoneAt(p: LatLng, when: Date): Promise<string | null>
}
