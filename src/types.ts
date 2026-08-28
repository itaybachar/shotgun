export interface LatLng {
  lat: number
  lng: number
}

export interface Place {
  name: string
  address?: string
  location: LatLng
  /** Google place id, when known — lets Maps links show a real name, not coordinates. */
  placeId?: string
}

export type TravelMode = 'driving' | 'transit'

export interface TransitStep {
  kind: 'walk' | 'transit'
  label: string
  vehicle?: string // BUS, SUBWAY, COMMUTER_TRAIN, ...
  lineName?: string
  departStop?: string
  departStopLocation?: LatLng
  arriveStop?: string
  arriveStopLocation?: LatLng
  departTime?: Date
  arriveTime?: Date
  durationMin: number
}

export interface RouteResult {
  durationMin: number
  distanceKm: number
  path: LatLng[]
  /** One entry per leg: origin→wp1, wp1→wp2, ..., →destination. */
  legDurationsMin: number[]
  /** Present when optimizeWaypoints was requested: visit order as indexes into the request waypoints. */
  waypointOrder?: number[]
  transitSteps?: TransitStep[]
  departureTime?: Date
  arrivalTime?: Date
}

export interface FriendModes {
  drive: boolean
  transit: boolean
  taxi: boolean
}

export interface Friend {
  id: string
  name: string
  place: Place | null
  modes: FriendModes
  /** Minutes to load this rider and their gear; overrides the trip default. */
  loadMin?: number
  /** Another attendee (near the destination) willing to grab this friend from a transit hub. */
  relay?: { name: string; place: Place | null }
}

export interface CostSettings {
  mpg: number
  gasPricePerGallon: number
  taxiBase: number
  taxiPerMile: number
  taxiPerMinute: number
  /** Minutes added to the driver's trip for each pickup/drop-off stop. */
  pickupBufferMin: number
  /** How many rider-minutes one driver-minute is worth in the ranking (1 = everyone equal). */
  driverWeight: number
  /** Per-direction toll estimate used when the provider can't supply one. */
  manualTollsUSD: number
}

export type OptionKind =
  | 'direct'
  | 'meet-driver'
  | 'meet-drive'
  | 'meet-transit'
  | 'meet-taxi'
  | 'full-transit'
  | 'own-car'
  | 'relay'

/**
 * Where a rider and their car end up after a leg. The return leg is planned
 * against this, so it can never propose collecting a car that isn't there.
 */
export interface RiderOutcome {
  kind: OptionKind
  riderMode?: 'transit' | 'driving'
  /** Where their own vehicle sits on arrival, if they brought one. */
  carAt: Place | null
  /** Did they travel in the main driver's car? */
  inDriverCar: boolean
}

export interface TravelOption {
  id: string
  kind: OptionKind
  friendId: string
  title: string
  /** Where driver and friend link up. For 'direct' it's the friend's own place; absent for 'full-transit'. */
  meetingPoint?: Place
  driverAddedMin: number
  friendMin: number
  waitMin: number
  /** Out-of-pocket estimate (taxi fare, friend's own gas). Transit fares aren't available client-side. */
  costUSD?: number
  totalScoreMin: number
  reason: string
  warnings: string[]
  transitSteps?: TransitStep[]
  /** 0..1 position along the driver's base route, for the schematic view. */
  meetFraction?: number
  /** Rider's full door-to-destination (or back) time estimate — display only, not scored. */
  riderTotalMin?: number
  /**
   * Set when the current outbound choice makes this return option impossible
   * (e.g. dropping someone at a car they never drove). Shown, but not
   * selectable, and never recommended.
   */
  blockedReason?: string
  /**
   * Set when this return option is perfectly possible but walks away from a
   * vehicle the outbound leg parked somewhere. Selectable — just never the
   * default.
   */
  strandsReason?: string
  /** How the rider reaches the meetup — drives the travel mode of their Maps link. */
  riderMode?: 'transit' | 'driving'
  /**
   * meet-driver: they arrive in their own car and it sits at the driver's place
   * for the trip. Distinct from riderMode 'driving', which a cab shares.
   */
  bringsOwnCar?: boolean
  /** Direct options: extra tolls this detour adds vs the base route. */
  tollDeltaUSD?: number
  /** Relay options: who does the local pickup and what it costs them. */
  relayName?: string
  relayAddedMin?: number
  /** Relay options: minutes before venue arrival when the relay pickup happens. */
  relayPickupMin?: number
}

export interface FriendPlan {
  friendId: string
  options: TravelOption[]
  error?: string
}

export interface TimelineEvent {
  time: Date
  who: 'driver' | string
  icon: 'depart' | 'pickup' | 'dropoff' | 'transit' | 'arrive' | 'drive' | 'taxi'
  text: string
}

export interface CombinedStop {
  friendId: string
  place: Place
  time: Date
  kind: 'pickup' | 'dropoff'
}

export interface CombinedPlan {
  driverRoute: RouteResult
  depart: Date
  arrive: Date
  stops: CombinedStop[]
  timeline: TimelineEvent[]
  gasTotalUSD: number
  tollsUSD: number
  /** (gas + tolls) / occupants. */
  costPerPersonUSD: number
  occupants: number
}

export type Direction = 'outbound' | 'return'
