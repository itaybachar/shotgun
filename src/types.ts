export interface LatLng {
  lat: number
  lng: number
}

/**
 * What Google will say about leaving a car somewhere. Every field is optional
 * and the whole object is absent more often than not — three of the four lots
 * around Lumen Field carry nothing. Treat "unknown" as the normal case.
 */
export interface ParkingInfo {
  paidLot?: boolean
  freeLot?: boolean
  paidGarage?: boolean
  freeGarage?: boolean
  paidStreet?: boolean
  freeStreet?: boolean
}

export interface Place {
  name: string
  address?: string
  location: LatLng
  /** Google place id, when known — lets Maps links show a real name, not coordinates. */
  placeId?: string
  /**
   * Only populated for drive-and-park meetups. A rider parking mid-route is
   * usually somewhere they don't know, so free-vs-paid and lot-vs-street is
   * shown on the card rather than used as a silent tiebreaker — it is billed
   * at the Places Enterprise rate and has to earn that.
   */
  parking?: ParkingInfo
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
  /**
   * Tolls on this route, when they were asked for. `undefined` means nobody
   * asked; `null` means Google knows the road is tolled but has no price for
   * it. "Free" and "unknown" must never render as the same $0.00.
   */
  tollsUSD?: number | null
  /** Same, per leg — origin→wp1, wp1→wp2, … Lets a detour be attributed. */
  legTollsUSD?: (number | null)[]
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
  /**
   * The rider's whole journey, door to destination (or back). This is what the
   * ranking scores them on, and what the card shows — required so the two
   * can't disagree.
   */
  riderTotalMin: number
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
  /**
   * Set when the car is full and this rider isn't in it. Shown and not
   * selectable, like `blockedReason` — and it clears the moment a seat frees
   * up. See engine/seats.ts.
   */
  noSeatReason?: string
  /** How the rider reaches the meetup — drives the travel mode of their Maps link. */
  riderMode?: 'transit' | 'driving'
  /**
   * meet-driver: they arrive in their own car and it sits at the driver's place
   * for the trip. Distinct from riderMode 'driving', which a cab shares.
   */
  bringsOwnCar?: boolean
  /**
   * Rebuilt from a stored carpool plan without this rider's own leg (see
   * rebuild.ts): where and when the car meets them is exact, but their own
   * travel times aren't known, so the timeline leaves their side out.
   */
  sketch?: boolean
  /**
   * Rebuilt from a stored plan with this rider's own side in full — a trip's
   * page after a refresh. Everything on the card is real except the detour it
   * adds to the car, which was never measured on its own; the plan's total is.
   */
  rebuilt?: boolean
}

export interface FriendPlan {
  friendId: string
  options: TravelOption[]
  error?: string
  /**
   * A lookup failed, so this rider's list is missing options it should have had.
   * Kept apart from `notes` because the two need opposite treatment: a plan
   * built on a subset must say so loudly, or it gets read with the same
   * confidence as a complete one.
   */
  failures?: string[]
  /** Legitimate absences — no transit here, no parking there. Not a fault. */
  notes?: string[]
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
  /** Tolls on the leg ending here, when the route priced them. */
  tollsUSD?: number
}

export interface CombinedPlan {
  driverRoute: RouteResult
  depart: Date
  arrive: Date
  stops: CombinedStop[]
  timeline: TimelineEvent[]
  gasTotalUSD: number
  tollsUSD: number
  /**
   * False when the provider knows this route has tolls but has no price for
   * them, so `tollsUSD` is the manual fallback rather than a real figure.
   * A toll-free route is `true` with a genuine 0.
   */
  tollsKnown: boolean
  /** (gas + tolls) / occupants. */
  costPerPersonUSD: number
  occupants: number
  /**
   * Minutes this whole plan adds to the driver's trip versus driving alone,
   * loading time included. The per-option `driverAddedMin` figures are each
   * measured as if that rider were the only stop, so they do not sum to this
   * and are usually far larger in total — overlapping detours are counted once
   * here and once per rider there.
   */
  driverDetourMin: number
}

export type Direction = 'outbound' | 'return'
