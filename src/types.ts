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
  /** Another attendee (near the venue) willing to grab this friend from a transit hub. */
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
  | 'relay'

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
  /** Rider's full door-to-venue (or venue-to-door) time estimate — display only, not scored. */
  doorToShowMin?: number
  /** How the rider reaches the meetup — drives the travel mode of their Maps link. */
  riderMode?: 'transit' | 'driving'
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
