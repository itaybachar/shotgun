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
}

export interface MatrixEntry {
  durationMin: number
  distanceKm: number
}

export interface PlaceSuggestion {
  id: string
  primary: string
  secondary?: string
}

export interface RoutingProvider {
  readonly id: 'google' | 'mock'
  readonly label: string
  /** Resolves once the provider is usable (e.g. Maps script loaded). Safe to call repeatedly. */
  ready(): Promise<void>
  suggest(query: string): Promise<PlaceSuggestion[]>
  /** Resolve a suggestion from the most recent suggest() call into a concrete Place. */
  resolve(suggestionId: string): Promise<Place>
  /** null means no route exists (e.g. no transit service for that window). */
  route(req: RouteRequest): Promise<RouteResult | null>
  /** Driving durations/distances from one origin to many destinations, one call. */
  driveMatrix(origin: LatLng, destinations: LatLng[]): Promise<MatrixEntry[]>
  /** Short human name for an arbitrary coordinate ("Ridgefield Park, NJ"). */
  describePoint(p: LatLng): Promise<string>
  /**
   * Nearest real facility to a route point — somewhere a person can actually
   * park ('park') or be dropped off ('dropoff'): lots, malls, stations, rest
   * stops. null when nothing suitable is nearby (the option should not exist).
   */
  findMeetupSpot(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null>
  /**
   * Estimated toll cost for driving origin→(waypoints)→destination.
   * null means "can't estimate" (e.g. Routes API not enabled) — caller falls back to
   * the user's manual toll setting.
   */
  estimateTollsUSD(
    origin: LatLng,
    destination: LatLng,
    waypoints: LatLng[],
    departureTime?: Date,
  ): Promise<number | null>
  /**
   * IANA timezone at a location ("Asia/Jerusalem"), so trip times mean local
   * time at the destination rather than on the planner's device. null when
   * unavailable — caller falls back to the device zone.
   */
  timeZoneAt(p: LatLng, when: Date): Promise<string | null>
}
