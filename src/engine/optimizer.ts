import type {
  CombinedPlan,
  CombinedStop,
  CostSettings,
  Direction,
  Friend,
  FriendPlan,
  LatLng,
  OptionKind,
  Place,
  RiderOutcome,
  RouteResult,
  TimelineEvent,
  TransitStep,
  TravelOption,
} from '../types'
import { QuotaError, type RoutingProvider } from '../providers/RoutingProvider'
import { dedupeSamples, haversineKm, mapLimit, nearestFraction, samplePath } from './geo'
import { addMinutes, fmtDur, minutesBetween } from './schedule'
import { gasCostUSD, splitEvenUSD } from './gas'
import { taxiFareUSD } from './taxi'
import { voice } from './voice'

export interface DirectionInput {
  direction: Direction
  driverFrom: Place
  driverTo: Place
  /** Outbound trips anchor on arriveBy; return trips on departAt. */
  arriveBy?: Date
  departAt?: Date
  friends: Friend[]
  settings: CostSettings
  roundTrip: boolean
  /**
   * Passenger seats in the driver's car. Absent means unlimited, which is what
   * a trip link made before seats were enforced is. Nothing in here reads it —
   * options are built per rider, and engine/seats.ts fits the picks to the car
   * afterwards.
   */
  seats?: number
  /**
   * Who drives, when it isn't whoever is reading the plan. Only the copy uses
   * it: absent, the plan talks to the driver as "you".
   */
  driverName?: string
  /**
   * Return direction only: every option the outbound leg offered each rider.
   * The ride home is generated for all of them, so switching the outbound pick
   * is pure client-side re-gating rather than a re-plan.
   */
  outboundOptions?: Record<string, TravelOption[]>
}

/**
 * What an option is called on its card. One place for the words, because a
 * trip's page rebuilds options from stored decisions (engine/rebuild.ts) and
 * must call them exactly what the planner did.
 */
export function optionTitle(
  kind: OptionKind,
  o: { isReturn: boolean; driverName?: string; drives?: boolean },
): string {
  const d = voice(o.driverName)
  switch (kind) {
    case 'direct':
      return o.isReturn ? 'Door drop-off' : 'Door pickup'
    case 'own-car':
      return o.isReturn ? 'Drive themselves home' : `Drive themselves, meet ${d.who} there`
    case 'meet-drive':
      return o.isReturn ? 'Drop at their car' : `Drive & park on ${d.whose} route`
    case 'meet-driver':
      return o.drives
        ? o.isReturn
          ? 'They drive their own car home from yours'
          : `They drive to ${d.who}, car stays`
        : o.isReturn
          ? 'They head home from yours'
          : `They come to ${d.who}`
    case 'meet-taxi':
      return o.isReturn ? 'Cab home from drop point' : `Cab to ${d.whose} route`
    case 'full-transit':
      return 'Full transit, no pickup'
    case 'meet-transit':
      return o.isReturn ? 'Drop at transit home' : `Transit to ${d.whose} route`
  }
}

/** The two fixed ends of the round trip, whichever leg you're looking at. */
export interface TripEnds {
  /** Where the driver's car starts and finishes. */
  driverHome: Place
  /** The event end of the trip. */
  destination: Place
  /** For the copy only — see DirectionInput.driverName. */
  driverName?: string
}

export function tripEnds(input: DirectionInput): TripEnds {
  const ends =
    input.direction === 'return'
      ? { driverHome: input.driverTo, destination: input.driverFrom }
      : { driverHome: input.driverFrom, destination: input.driverTo }
  return input.driverName ? { ...ends, driverName: input.driverName } : ends
}

/**
 * Travelling under their own steam: no seat in your car, so no share of its
 * running cost. The single source of truth for both the occupancy count and
 * every place a cost share is printed — they drifted apart once already, and
 * riders driving themselves ended up billed for a car they were never in.
 */
export function travelsSeparately(option: TravelOption): boolean {
  return (
    option.kind === 'full-transit' || option.kind === 'own-car'
  )
}

/** Where a rider and their vehicle stand at the end of the outbound leg. */
export function outcomeOf(option: TravelOption, trip: TripEnds): RiderOutcome {
  const base = { kind: option.kind, riderMode: option.riderMode }
  switch (option.kind) {
    case 'meet-drive':
      return { ...base, carAt: option.meetingPoint ?? null, inDriverCar: true }
    case 'meet-driver':
      // Only the variant where they actually drive over parks a car — a cab
      // shares the same riderMode but leaves nothing behind.
      return { ...base, carAt: option.bringsOwnCar ? trip.driverHome : null, inDriverCar: true }
    case 'own-car':
      return { ...base, carAt: trip.destination, inDriverCar: false }
    case 'full-transit':
      return { ...base, carAt: null, inDriverCar: false }
    // door pickup, transit meetup, cab meetup: they arrive with no vehicle
    default:
      return { ...base, carAt: null, inDriverCar: true }
  }
}

export interface DirectionResult {
  direction: Direction
  base: RouteResult
  departApprox: Date
  /** Tolls on the base route; null when the provider can't estimate. */
  baseTollsUSD: number | null
  friendPlans: FriendPlan[]
}

export type ProgressFn = (msg: string) => void

interface Candidate {
  point: LatLng
  fraction: number
  eta: Date
}

/**
 * Where along the driver's route we look for somewhere to meet.
 *
 * Every point costs a matrix element per rider per leg, and once the transit
 * scan moved onto a matrix those elements became the binding constraint on how
 * many plans a month fit inside Google's free tier — nine points capped it at
 * about 81, five lifts it to about 128.
 *
 * Five is not the quality loss it looks like. The scan this replaced probed
 * three points and then refined around the winner, so for transit meetups this
 * is equal or better coverage than every figure in the field-test record was
 * measured on. Only the drive-and-park search gets coarser, and it snaps to a
 * real parking facility afterwards anyway.
 */
const SAMPLE_FRACTIONS = [0.15, 0.3, 0.5, 0.7, 0.85]
const DEPART_SLACK_MIN = 10
const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Every lookup that fails is carried on past — one missing option shouldn't
 * sink a plan — except a spent quota, which would quietly take every later
 * lookup with it. That one goes up and stops the plan. Either way Google's own
 * words go to the console, since nothing on the page can show them.
 */
function lookupFailed(e: unknown, what: string): void {
  if (e instanceof QuotaError) throw e
  console.warn(`[shotgun] ${what} failed:`, e instanceof Error ? e.message : e)
}

/**
 * Ranking rule: one driver-minute costs `driverWeight` rider-minutes, and the
 * rider is charged for their whole journey — door to destination, waiting
 * included at face value.
 *
 * The rider term used to be the leg up to the rendezvous only, which meant an
 * option that got them into the car early scored well however long and
 * roundabout the ride afterwards was. Field testing found the ranking coming
 * out as the exact inverse of the rider's real door-to-door time, and proved
 * driverWeight can't correct it: the options in question cost the driver
 * nothing, and the weight multiplies zero.
 */
function score(driverPartyMin: number, riderTotalMin: number, s: CostSettings): number {
  return driverPartyMin * s.driverWeight + riderTotalMin
}

/**
 * Score and order a rider's options from the figures printed on their own
 * cards. Deliberately a single pass after every option is built rather than a
 * number each builder computes for itself — that is how the ranking and the
 * displayed total drifted apart in the first place.
 *
 * Time only. A flat 25-minute penalty on arriving in your own car used to sit
 * here, standing in for "a second car at the destination is worth something".
 * Itay's call to remove it: whether a second car is worth avoiding is genuinely
 * subjective and situational — obvious on a long haul (gas, company), obvious
 * in a city with bad parking, and unreasonable over short distances unless the
 * rider is already on the way — and a single constant can't tell those apart.
 * Money can't stand in either: parking rates don't exist in any Google API, and
 * gas prices are car-dependent guesses. So every option is shown and ranked on
 * minutes alone, and the rider picks.
 */
export function rankOptions(options: TravelOption[], s: CostSettings): void {
  for (const o of options) {
    o.totalScoreMin = score(o.driverAddedMin, o.riderTotalMin, s)
  }
  options.sort((a, b) => a.totalScoreMin - b.totalScoreMin)
  preferSharingWhenItsClose(options)
}

/**
 * How much longer a rider's journey may take before sharing the car stops being
 * worth it. Proportional, because Itay's rule is proportional: a long haul is an
 * easy carpool for the fuel and the company, while over a short hop it only
 * makes sense if someone is genuinely on the way. Ten minutes is nothing across
 * the Cascades and most of the trip across town.
 */
export const SHARE_TOLERANCE_FRACTION = 0.15
export const SHARE_TOLERANCE_FLOOR_MIN = 5

/**
 * Ranking on pure minutes hands almost every rider with a car the same answer:
 * drive yourself. It is arithmetically right and it is not what anyone does —
 * on the Stevens Pass run it split a carload four ways to save each of them
 * five to ten minutes.
 *
 * So this is a tie-break, not a thumb on the scale. When driving themselves
 * wins by less than the tolerance above, and collecting them costs the driver
 * no more than that either, the shared option is promoted. Nothing is hidden:
 * every option keeps its honest score and its place in the list, and the winner
 * says what the trade was.
 */
function preferSharingWhenItsClose(options: TravelOption[]): void {
  const own = options.find((o) => o.kind === 'own-car')
  if (!own || options[0] !== own) return

  const tolerance = Math.max(SHARE_TOLERANCE_FLOOR_MIN, SHARE_TOLERANCE_FRACTION * own.riderTotalMin)
  // The driver never spends longer collecting someone than that person's whole
  // journey would have taken. Without this the five-minute floor turns absurd on
  // short trips: a rider three minutes from the arena was getting a door pickup
  // that cost the driver five, which is the same mistake the old second-car
  // penalty made from the other direction.
  const driverCeiling = Math.min(tolerance, own.riderTotalMin)
  const shared = options.filter(
    (o) =>
      o !== own &&
      !travelsSeparately(o) &&
      o.riderTotalMin - own.riderTotalMin <= tolerance &&
      o.driverAddedMin <= driverCeiling,
  )
  if (!shared.length) return

  const best = shared.reduce((a, b) => (a.totalScoreMin <= b.totalScoreMin ? a : b))
  options.splice(options.indexOf(best), 1)
  options.unshift(best)

  const costsRider = Math.max(0, best.riderTotalMin - own.riderTotalMin)
  best.reason +=
    costsRider >= 1
      ? ` Driving themselves would save about ${fmtDur(costsRider)} — close enough that riding together wins on one less car.`
      : ` No slower than driving themselves, and one less car.`
}

/** Same spot on the ground, allowing for geocoding jitter (~60m). */
function samePlace(a: Place | null | undefined, b: Place | null | undefined): boolean {
  if (!a || !b) return false
  return haversineKm(a.location, b.location) < 0.06
}

function makeCandidates(base: RouteResult, depart: Date, fractions: number[]): Candidate[] {
  return dedupeSamples(samplePath(base.path, fractions), 1.5).map((c) => ({
    ...c,
    eta: addMinutes(depart, c.fraction * base.durationMin),
  }))
}

/**
 * The driver's route with nobody in it, and roughly when the car leaves. Every
 * detour is measured against this, so planning and rebuilding a stored plan
 * (rebuild.ts) must ask for it the same way.
 */
export async function baseRoute(
  provider: RoutingProvider,
  input: DirectionInput,
): Promise<{ base: RouteResult; departApprox: Date }> {
  // On a return leg this is the only base call, so it carries the toll request.
  // Outbound re-asks with a departure time below, and the tolls ride on that
  // one instead — no point pricing a route we are about to throw away.
  let base = await provider.route({
    origin: input.driverFrom.location,
    destination: input.driverTo.location,
    mode: 'driving',
    departureTime: input.departAt,
    withTolls: !!input.departAt,
  })
  if (!base) throw new Error('No driving route found between start and destination.')

  let departApprox =
    input.departAt ?? addMinutes(input.arriveBy as Date, -(base.durationMin + DEPART_SLACK_MIN))

  // An outbound trip is anchored on "arrive by", so there's no departure time
  // to send on that first call — and without one Google returns a single
  // free-flow route. On the Stevens Pass run that route was 4 miles longer
  // than the one it offers when asked with a time. The first answer tells us
  // roughly when we'd leave, so ask again properly.
  if (!input.departAt && departApprox.getTime() > Date.now()) {
    const timed = await provider.route({
      origin: input.driverFrom.location,
      destination: input.driverTo.location,
      mode: 'driving',
      departureTime: departApprox,
      withTolls: true,
    })
    if (timed) {
      base = timed
      departApprox = addMinutes(input.arriveBy as Date, -(timed.durationMin + DEPART_SLACK_MIN))
    }
  }

  // Came back on the base route itself rather than as its own billed request.
  // The one gap is an outbound trip already in the past, which skips the timed
  // re-ask above and so never got a priced route; ask once rather than let the
  // whole trip silently lose its tolls.
  if (base.tollsUSD === undefined) {
    const priced = await provider.route({
      origin: input.driverFrom.location,
      destination: input.driverTo.location,
      mode: 'driving',
      departureTime: input.departAt,
      withTolls: true,
    })
    if (priced) base = priced
  }
  return { base, departApprox }
}

export async function planDirection(
  provider: RoutingProvider,
  input: DirectionInput,
  onProgress?: ProgressFn,
): Promise<DirectionResult> {
  onProgress?.(
    input.direction === 'outbound'
      ? `Computing ${voice(input.driverName).whose} route out…`
      : 'Computing the route home…',
  )
  const { base, departApprox } = await baseRoute(provider, input)
  // Dense sampling is fine here: these feed one Distance Matrix call, not Directions.
  const candidates = makeCandidates(base, departApprox, SAMPLE_FRACTIONS)
  const baseTollsUSD: number | null = base.tollsUSD ?? null

  // Riders are planned concurrently. Each one's options depend only on the
  // shared base route, never on another rider — so running them in sequence was
  // costing roughly the number of riders in wall-clock time for nothing. Bounded
  // at three, which is low enough not to trip the per-minute limit that the
  // retry path exists to absorb; a seven-seat car just takes three passes.
  onProgress?.(
    input.friends.length > 1
      ? `Working out options for ${input.friends.length} riders…`
      : `Working out options for ${input.friends[0]?.name ?? 'your rider'}…`,
  )
  const friendPlans = await mapLimit(input.friends, 3, (friend) =>
    planFriend(provider, input, base, departApprox, candidates, friend),
  )

  return { direction: input.direction, base, departApprox, baseTollsUSD, friendPlans }
}

interface TransitMeetup {
  meetingPoint: Place
  friendMin: number
  waitMin: number
  steps: TransitStep[]
  hostAddedMin: number
  fraction: number
}

/**
 * Best station for the rider to reach a host driver's route by transit.
 * The host is whoever's route is being met — today always the main driver.
 * Throws only if every candidate lookup errored (bad key etc.).
 */
async function bestTransitMeetup(
  provider: RoutingProvider,
  host: { from: Place; to: Place; base: RouteResult; depart: Date },
  riderLoc: LatLng,
  isReturn: boolean,
  loadMin: number,
  candidates: Candidate[],
): Promise<TransitMeetup | null> {
  if (!candidates.length) return null

  // One matrix over every candidate at once, then a single real lookup for the
  // winner. This replaces a three-point coarse scan plus a two-point refinement
  // — five route calls to compare three or four places. Measured, transit was
  // two thirds of all routing a plan did.
  //
  // The trade: a matrix takes one time for every pair, while each candidate is
  // really passed at its own moment. So the ranking is done against the middle
  // of the drive and the winner is then priced at its true eta. Transit
  // *duration* from a rider to a point moves far less over an hour than the
  // choice of point does, and the old coarse pass was a rougher approximation
  // in space than this is in time.
  const anchor = candidates[Math.floor(candidates.length / 2)]?.eta ?? host.depart
  const points = candidates.map((c) => c.point)
  const rows = isReturn
    ? await provider.matrix(points, [riderLoc], { mode: 'transit', departureTime: anchor })
    : await provider.matrix([riderLoc], points, { mode: 'transit', arrivalTime: anchor })

  const durations = isReturn
    ? points.map((_, i) => rows[i]?.[0]?.durationMin ?? Infinity)
    : points.map((_, i) => rows[0]?.[i]?.durationMin ?? Infinity)

  let bi = -1
  let bestMin = Infinity
  durations.forEach((d, i) => {
    if (Number.isFinite(d) && d < bestMin) {
      bestMin = d
      bi = i
    }
  })
  // Every candidate unreachable by transit — a real answer, not a failure.
  if (bi < 0) return null

  const winner = candidates[bi]
  const r = await provider.route(
    isReturn
      ? { origin: winner.point, destination: riderLoc, mode: 'transit', departureTime: winner.eta }
      : { origin: riderLoc, destination: winner.point, mode: 'transit', arrivalTime: winner.eta },
  )
  if (!r) return null
  const best = { c: winner, r }

  const steps = best.r.transitSteps ?? []
  const transitLegs = steps.filter((st) => st.kind === 'transit')
  const edgeLeg = isReturn ? transitLegs[0] : transitLegs[transitLegs.length - 1]
  const stopLoc = isReturn ? edgeLeg?.departStopLocation : edgeLeg?.arriveStopLocation
  const stopName = isReturn ? edgeLeg?.departStop : edgeLeg?.arriveStop

  let meetingPoint: Place
  let friendMin = best.r.durationMin
  // Snap the meetup to the actual station so nobody stands at a raw coordinate.
  if (stopLoc && stopName && haversineKm(stopLoc, best.c.point) < 6) {
    meetingPoint = { name: stopName, location: stopLoc }
    friendMin -= trimWalk(steps, isReturn ? 'lead' : 'trail')
  } else {
    meetingPoint = { name: await provider.describePoint(best.c.point), location: best.c.point }
  }

  let hostAddedMin = loadMin
  try {
    const dr = await provider.route({
      origin: host.from.location,
      destination: host.to.location,
      waypoints: [meetingPoint.location],
      mode: 'driving',
      departureTime: host.depart,
    })
    if (dr) hostAddedMin = Math.max(0, dr.durationMin - host.base.durationMin) + loadMin
  } catch (e) {
    lookupFailed(e, 'Detour to the transit meetup')
    // keep the buffer-only estimate
  }

  const waitMin =
    !isReturn && best.r.arrivalTime
      ? Math.max(0, minutesBetween(best.r.arrivalTime, best.c.eta))
      : 0

  return {
    meetingPoint,
    friendMin,
    waitMin,
    steps,
    hostAddedMin,
    fraction: nearestFraction(host.base.path, meetingPoint.location),
  }
}

async function planFriend(
  provider: RoutingProvider,
  input: DirectionInput,
  base: RouteResult,
  departApprox: Date,
  candidates: Candidate[],
  friend: Friend,
): Promise<FriendPlan> {
  const s = input.settings
  const isReturn = input.direction === 'return'
  const d = voice(input.driverName)
  const loc = (friend.place as Place).location
  const options: TravelOption[] = []
  // Two buckets, deliberately. "No transit service here" is an answer; "the
  // drive-time lookup threw" means the list below is incomplete and the user
  // is about to read a subset as though it were everything.
  const failures: string[] = []
  const notes: string[] = []
  // Gear-heavy riders slow the stop down; skis aren't a backpack.
  const loadMin = friend.loadMin ?? s.pickupBufferMin

  // Return leg: every distinct place the outbound leg could have parked this
  // rider's car. Building a drop-off for all of them up front is what lets the
  // client re-gate on a different outbound pick without a single API call.
  const carSpots: Place[] = []
  if (isReturn) {
    const trip = tripEnds(input)
    for (const o of input.outboundOptions?.[friend.id] ?? []) {
      const spot = outcomeOf(o, trip).carAt
      if (!spot) continue
      // A car at either end of the trip is recovered by "drive home from
      // yours" or "drive themselves home", not by a drop-off detour.
      if (samePlace(spot, trip.driverHome) || samePlace(spot, trip.destination)) continue
      if (carSpots.some((p) => samePlace(p, spot))) continue
      carSpots.push(spot)
    }
  }
  const driverRouteVia = (point: LatLng, withTolls = false) =>
    provider.route({
      origin: input.driverFrom.location,
      destination: input.driverTo.location,
      waypoints: [point],
      mode: 'driving',
      departureTime: departApprox,
      withTolls,
    })
  // Rider time once they're in a car headed to the venue is deliberately free:
  // that travel is already costed once through the driver's minutes.
  const riderTotalVia = (fraction: number, friendMin: number, waitMin: number) =>
    isReturn
      ? fraction * base.durationMin + friendMin + waitMin
      : friendMin + waitMin + (1 - fraction) * base.durationMin

  // A. Door pickup / drop-off
  try {
    // Deliberately not priced for tolls. Asking would cost no extra request but
    // would escalate this route to the Enterprise tier, and the answer was only
    // ever informational: score() ignores cost entirely, so the figure never
    // moved a recommendation. Six of these per plan were two thirds of the
    // tightest allowance Google gives. The combined route reports tolls per leg
    // instead, which attributes them to the pickup that actually incurred them
    // rather than differencing two hypothetical routes.
    const r = await driverRouteVia(loc)
    if (r) {
      const driverAdded = Math.max(0, r.durationMin - base.durationMin) + loadMin
      options.push({
        id: `${friend.id}:direct`,
        kind: 'direct',
        friendId: friend.id,
        title: optionTitle('direct', { isReturn, driverName: input.driverName }),
        meetingPoint: friend.place as Place,
        driverAddedMin: round1(driverAdded),
        friendMin: 0,
        waitMin: 0,
        totalScoreMin: 0, // rankOptions() sets this
        reason: isReturn
          ? `${d.Who} ${d.v('take', 'takes')} ${friend.name} all the way home — zero effort for them.`
          : `Zero effort for ${friend.name} — ${d.who} ${d.v('handle', 'handles')} the full detour.`,
        warnings: [],
        meetFraction: nearestFraction(base.path, loc),
        riderTotalMin: round1(r.legDurationsMin[isReturn ? 0 : 1] ?? 0),
      })
    }
  } catch (e) {
    lookupFailed(e, `${friend.name}'s door ${isReturn ? 'drop-off' : 'pickup'}`)
    failures.push(`Door ${isReturn ? 'drop-off' : 'pickup'} lookup failed`)
  }

  // Driving matrix feeds both the drive-and-park and taxi options. Treated as
  // direction-symmetric on the return leg (close enough for estimates).
  // The driver's own start and the far end of the trip ride along as extra
  // destinations, so "come to the driver" and "drive yourself" cost no extra
  // Matrix calls.
  const driverEndPoint = isReturn ? input.driverTo.location : input.driverFrom.location
  const tripFarEnd = isReturn ? input.driverFrom : input.driverTo
  let matrix: { durationMin: number; distanceKm: number }[] | null = null
  let toDriverDrive: { durationMin: number; distanceKm: number } | null = null
  let selfDrive: { durationMin: number; distanceKm: number } | null = null
  if (friend.modes.drive || friend.modes.taxi) {
    try {
      // No departureTime: this stays traffic-unaware, as it has always been.
      // Adding one would move every figure on every card at once, which is a
      // change to make deliberately and verify, not a side effect of reshaping
      // the call.
      const [row] = await provider.matrix(
        [loc],
        [...candidates.map((c) => c.point), driverEndPoint, tripFarEnd.location],
        { mode: 'driving' },
      )
      const rows = row ?? []
      matrix = rows.slice(0, candidates.length)
      const finite = (m?: { durationMin: number; distanceKm: number }) =>
        m && Number.isFinite(m.durationMin) ? m : null
      toDriverDrive = finite(rows[candidates.length])
      selfDrive = finite(rows[candidates.length + 1])
    } catch (e) {
      lookupFailed(e, `${friend.name}'s drive times`)
      failures.push('Drive times unavailable, so driving and cab options are missing')
    }
  }

  // B0. Drive yourself the whole way. Costs the driver nothing and needs no
  // extra API call — the far end rode along on the matrix request above. On the
  // return it's only legal if their car is actually at the venue; the client
  // decides that against the outbound pick.
  if (friend.modes.drive && selfDrive) {
    options.push({
      id: `${friend.id}:own-car`,
      kind: 'own-car',
      friendId: friend.id,
      title: optionTitle('own-car', { isReturn, driverName: input.driverName }),
      driverAddedMin: 0,
      friendMin: round1(selfDrive.durationMin),
      waitMin: 0,
      costUSD: round2(gasCostUSD(selfDrive.distanceKm, s)),
      totalScoreMin: 0,
      reason: isReturn
        ? `${friend.name} drives their own car home — nothing for ${d.who} to do.`
        : `${friend.name} takes their own car door to door — ${d.who} ${d.v("don't", "doesn't")} detour, but it's a second vehicle.`,
      warnings: [
        `${friend.name} isn't in ${d.whose} car, so they're not part of the cost split.`,
      ],
      riderMode: 'driving',
      riderTotalMin: round1(selfDrive.durationMin),
    })
  }

  // B. Friend drives to the route and parks (outbound only — the return
  // version exists solely as "drop them back at their car", handled below).
  if (!isReturn && friend.modes.drive && matrix) {
    let bi = -1
    let best = Infinity
    matrix.forEach((m, i) => {
      if (m.durationMin < best) {
        best = m.durationMin
        bi = i
      }
    })
    if (bi >= 0 && Number.isFinite(best)) {
      // Snap to a real parking facility — no parking, no option.
      const spot = await provider.findMeetupSpot(candidates[bi].point, 'park')
      if (!spot) {
        notes.push(
          `No parking facility found along ${d.whose} route for a drive-and-park meetup.`,
        )
      } else {
        let driverAdded = loadMin
        try {
          const dr = await driverRouteVia(spot.location)
          if (dr) driverAdded = Math.max(0, dr.durationMin - base.durationMin) + loadMin
        } catch (e) {
          lookupFailed(e, `Detour to ${friend.name}'s parking spot`)
          // keep the buffer-only estimate
        }
        const fraction = nearestFraction(base.path, spot.location)
        options.push({
          id: `${friend.id}:meet-drive`,
          kind: 'meet-drive',
          friendId: friend.id,
          title: optionTitle('meet-drive', { isReturn: false, driverName: input.driverName }),
          meetingPoint: spot,
          driverAddedMin: round1(driverAdded),
          friendMin: round1(best),
          waitMin: 0,
          costUSD: round2(gasCostUSD(matrix[bi].distanceKm, s)),
          totalScoreMin: 0,
          reason: `${friend.name} drives ${fmtDur(best)} to ${spot.name}, parks, and rides with ${d.who} from there.`,
          warnings: input.roundTrip
            ? [`${friend.name}'s car stays parked at ${spot.name} — the ride home drops them back there.`]
            : [`${friend.name} will need to get back to their car afterwards.`],
          meetFraction: fraction,
          riderTotalMin: round1(riderTotalVia(fraction, best, 0)),
        })
      }
    }
  }

  // Return leg: drop them back at a car the way out could have parked. One per
  // candidate spot — the client keeps whichever matches the outbound choice
  // actually selected and blocks the rest.
  for (let i = 0; i < carSpots.length; i++) {
    const park = carSpots[i]
    try {
      const dr = await driverRouteVia(park.location)
      const home = await provider.matrix([park.location], [loc], { mode: 'driving' })
      const driverAdded = dr
        ? Math.max(0, dr.durationMin - base.durationMin) + loadMin
        : loadMin
      const homeEntry = home[0]?.[0]
      const friendMin = Number.isFinite(homeEntry?.durationMin) ? homeEntry.durationMin : 0
      const fraction = nearestFraction(base.path, park.location)
      options.push({
        id: `${friend.id}:meet-drive:${i}`,
        kind: 'meet-drive',
        friendId: friend.id,
        title: optionTitle('meet-drive', { isReturn: true, driverName: input.driverName }),
        meetingPoint: park,
        driverAddedMin: round1(driverAdded),
        friendMin: round1(friendMin),
        waitMin: 0,
        totalScoreMin: 0,
        reason: `${friend.name}'s car is waiting ${park.name.startsWith('near ') ? park.name : `at ${park.name}`} from the ride out — ${d.who} ${d.v('swing', 'swings')} back past it.`,
        warnings: [],
        meetFraction: fraction,
        riderTotalMin: round1(riderTotalVia(fraction, friendMin, 0)),
      })
    } catch (e) {
      lookupFailed(e, `Dropping ${friend.name} back at their car`)
      failures.push('Could not check dropping them back at their car')
    }
  }

  // B2. They come to you: the rider travels to the driver's start (outbound) or
  // is dropped at the trip's end point and continues from there (return). The
  // driver never detours — no waypoint, not even a pickup stop.
  {
    const driverPlace = isReturn ? input.driverTo : input.driverFrom
    interface Sub {
      label: string
      mode: 'transit' | 'driving'
      riderMin: number
      waitMin: number
      costUSD?: number
      steps?: TransitStep[]
      warnings: string[]
      /** They arrive in their own car and it sits there for the whole trip. */
      bringsCar?: boolean
    }
    const subs: Sub[] = []

    if (friend.modes.transit) {
      try {
        const r = await provider.route(
          isReturn
            ? {
                origin: driverPlace.location,
                destination: loc,
                mode: 'transit',
                departureTime: addMinutes(departApprox, base.durationMin),
              }
            : {
                origin: loc,
                destination: driverPlace.location,
                mode: 'transit',
                arrivalTime: departApprox,
              },
        )
        if (r) {
          const lines = (r.transitSteps ?? [])
            .filter((st) => st.kind === 'transit')
            .map((l) => l.lineName)
            .filter(Boolean)
            .join(' → ')
          subs.push({
            label: lines ? `rides ${lines}` : 'takes transit',
            mode: 'transit',
            riderMin: r.durationMin,
            // Arriving early is the rider's slack, not the driver's.
            waitMin:
              !isReturn && r.arrivalTime
                ? Math.max(0, minutesBetween(r.arrivalTime, departApprox))
                : 0,
            steps: r.transitSteps,
            warnings: [],
          })
        }
      } catch (e) {
        lookupFailed(e, `${friend.name}'s transit to the driver`)
        // transit sub-mode simply unavailable
      }
    }

    // On the way home this is "drive off from my place", which only works if
    // their car is sitting there — the client checks that against the outbound
    // pick. The parking question was already settled on the way out.
    if (friend.modes.drive && toDriverDrive) {
      const warnings: string[] = []
      if (!isReturn) {
        // Narrow exception to the parking rule: this is the driver's own block,
        // which they can vouch for — but say so out loud.
        const spot = await provider.findMeetupSpot(driverPlace.location, 'park')
        if (!spot) warnings.push(`${friend.name} will need street parking near ${d.whose} place.`)
        warnings.push(`${friend.name}'s car stays at ${d.whose} place for the whole trip.`)
      }
      subs.push({
        label: 'drives over',
        mode: 'driving',
        bringsCar: true,
        riderMin: toDriverDrive.durationMin,
        waitMin: 0,
        costUSD: round2(gasCostUSD(toDriverDrive.distanceKm, s)),
        warnings,
      })
    }

    if (friend.modes.taxi && toDriverDrive) {
      subs.push({
        label: 'cabs over',
        mode: 'driving',
        riderMin: toDriverDrive.durationMin,
        waitMin: 0,
        costUSD: round2(taxiFareUSD(toDriverDrive.distanceKm, toDriverDrive.durationMin, s)),
        warnings: ['Fare is a rough estimate — rideshare surge not included.'],
      })
    }

    // Emit the best car-free way and the best drive-over as separate options
    // rather than collapsing to one winner: which of the two you take decides
    // where their car spends the trip, and the ride home has to mirror it.
    // Picking a representative within one family, not ranking against other
    // options: every sub-mode shares the same onward leg, so their own travel
    // plus waiting is the whole difference between them.
    const cost = (sub: Sub) => sub.riderMin + sub.waitMin
    const bestOf = (wantsCar: boolean): Sub | null => {
      let best: Sub | null = null
      for (const sub of subs) {
        if (!!sub.bringsCar !== wantsCar) continue
        if (!best || cost(sub) < cost(best)) best = sub
      }
      return best
    }

    for (const sub of [bestOf(false), bestOf(true)]) {
      if (!sub) continue
      const drives = !!sub.bringsCar
      options.push({
        id: `${friend.id}:meet-driver${drives ? ':car' : ''}`,
        kind: 'meet-driver',
        friendId: friend.id,
        title: optionTitle('meet-driver', { isReturn, driverName: input.driverName, drives }),
        meetingPoint: driverPlace,
        driverAddedMin: 0,
        friendMin: round1(sub.riderMin),
        waitMin: round1(sub.waitMin),
        costUSD: sub.costUSD,
        bringsOwnCar: drives || undefined,
        totalScoreMin: 0,
        reason: isReturn
          ? drives
            ? `${d.Who} ${d.v('drive', 'drives')} straight home; ${friend.name}'s car is waiting at ${driverPlace.name} and they drive off from there — no detour for ${d.who} at all.`
            : `${d.Who} ${d.v('drive', 'drives')} straight home; ${friend.name} ${sub.label} from ${d.whose} place — no detour for ${d.who} at all.`
          : `${friend.name} ${sub.label} to ${driverPlace.name} and ${d.self ? 'you leave together' : `they leave with ${d.who}`} — ${d.who} ${d.v("don't", "doesn't")} move an inch off ${d.self ? 'your' : 'their'} route.`,
        warnings: sub.warnings,
        transitSteps: sub.steps,
        riderMode: sub.mode,
        meetFraction: isReturn ? 1 : 0,
        riderTotalMin: round1(sub.riderMin + sub.waitMin + base.durationMin),
      })
    }
  }

  // C. Taxi to/from the route.
  if (friend.modes.taxi && matrix) {
    let bi = -1
    let bestFare = Infinity
    matrix.forEach((m, i) => {
      if (!Number.isFinite(m.durationMin)) return
      const fare = taxiFareUSD(m.distanceKm, m.durationMin, s)
      if (fare < bestFare) {
        bestFare = fare
        bi = i
      }
    })
    if (bi >= 0) {
      const m = matrix[bi]
      // Cabs meet at real places (stores, stations, lots) — never a roadside point.
      const spot = await provider.findMeetupSpot(candidates[bi].point, 'dropoff')
      if (!spot) {
        notes.push('No safe cab meetup spot found along the route.')
      } else {
        let driverAdded = loadMin
        try {
          const dr = await driverRouteVia(spot.location)
          if (dr) driverAdded = Math.max(0, dr.durationMin - base.durationMin) + loadMin
        } catch (e) {
          lookupFailed(e, `Detour to ${friend.name}'s cab meetup`)
          // keep the buffer-only estimate
        }
        const fraction = nearestFraction(base.path, spot.location)
        options.push({
          id: `${friend.id}:meet-taxi`,
          kind: 'meet-taxi',
          friendId: friend.id,
          title: optionTitle('meet-taxi', { isReturn, driverName: input.driverName }),
          meetingPoint: spot,
          driverAddedMin: round1(driverAdded),
          friendMin: round1(m.durationMin),
          waitMin: 0,
          costUSD: round2(bestFare),
          totalScoreMin: 0,
          reason: isReturn
            ? `${d.Who} ${d.v('drop', 'drops')} ${friend.name} at ${spot.name}; a cab covers the last stretch home.`
            : `A cab drops ${friend.name} at ${spot.name}, right on ${d.whose} way — quick for everyone, for a price.`,
          warnings: ['Fare is a rough estimate — rideshare surge not included.'],
          meetFraction: fraction,
          riderTotalMin: round1(riderTotalVia(fraction, m.durationMin, 0)),
        })
      }
    }
  }

  // D. Baseline: friend takes transit the whole way, no pickup. Computed before
  // the meetup scan so that no service to the venue means we don't burn probes.
  let fullTransitRoute: RouteResult | null = null
  if (friend.modes.transit) {
    try {
      fullTransitRoute = await provider.route(
        isReturn
          ? {
              origin: input.driverFrom.location,
              destination: loc,
              mode: 'transit',
              departureTime: input.departAt,
            }
          : {
              origin: loc,
              destination: input.driverTo.location,
              mode: 'transit',
              arrivalTime: input.arriveBy,
            },
      )
      if (fullTransitRoute) {
        const r = fullTransitRoute
        const transitLegs = (r.transitSteps ?? []).filter((st) => st.kind === 'transit')
        const lineSummary = transitLegs.map((l) => l.lineName).filter(Boolean).join(' → ')
        options.push({
          id: `${friend.id}:full-transit`,
          kind: 'full-transit',
          friendId: friend.id,
          title: optionTitle('full-transit', { isReturn, driverName: input.driverName }),
          driverAddedMin: 0,
          friendMin: round1(r.durationMin),
          waitMin: 0,
          totalScoreMin: 0,
          reason: `${friend.name} makes their own way${lineSummary ? ` (${lineSummary})` : ''} — nothing changes for ${d.who}.`,
          warnings: [`${friend.name} isn't in the car, so they're not part of the cost split.`],
          transitSteps: r.transitSteps,
          riderTotalMin: round1(r.durationMin),
        })
      }
    } catch (e) {
      lookupFailed(e, `${friend.name}'s transit`)
      failures.push('Transit lookup failed, so transit options are missing')
    }
  }

  // E. Transit meetup on the main driver's route. Gated on the baseline: if
  // transit can't reach the venue at all, probing mid-route points is (almost
  // always) doomed too, so skip the scan and save the calls.
  if (friend.modes.transit && fullTransitRoute) {
    // The scan this replaced probed each candidate separately and shrugged off
    // individual failures. One matrix has no such granularity: if it throws,
    // it takes every candidate with it — and unhandled, it took the entire
    // plan down with it too, for every rider, because planFriend runs under
    // mapLimit. Degrade to "no meetup found" and say so instead.
    let meetup: TransitMeetup | null = null
    try {
      meetup = await bestTransitMeetup(
        provider,
        { from: input.driverFrom, to: input.driverTo, base, depart: departApprox },
        loc,
        isReturn,
        loadMin,
        candidates,
      )
    } catch (e) {
      lookupFailed(e, `${friend.name}'s transit meetup scan`)
      failures.push('Transit meetup scan failed, so a mid-route rendezvous is missing')
    }
    if (meetup) {
      const lineSummary = meetup.steps
        .filter((st) => st.kind === 'transit')
        .map((l) => l.lineName)
        .filter(Boolean)
        .join(' → ')
      options.push({
        id: `${friend.id}:meet-transit`,
        kind: 'meet-transit',
        friendId: friend.id,
        title: optionTitle('meet-transit', { isReturn, driverName: input.driverName }),
        meetingPoint: meetup.meetingPoint,
        driverAddedMin: round1(meetup.hostAddedMin),
        friendMin: round1(meetup.friendMin),
        waitMin: round1(meetup.waitMin),
        totalScoreMin: 0,
        reason: isReturn
          ? `${d.Who} ${d.v('drop', 'drops')} ${friend.name} at ${meetup.meetingPoint.name}; ${lineSummary || 'transit'} takes them home.`
          : `${friend.name} rides ${lineSummary || 'transit'} to ${meetup.meetingPoint.name}; ${d.who} ${d.v('swing', 'swings')} ${fmtDur(meetup.hostAddedMin)} off ${d.self ? 'your' : 'their'} path.`,
        warnings: [],
        transitSteps: meetup.steps,
        meetFraction: meetup.fraction,
        riderTotalMin: round1(riderTotalVia(meetup.fraction, meetup.friendMin, meetup.waitMin)),
      })
    } else if (!failures.length) {
      notes.push('No transit link-up found for this window.')
    }
  } else if (friend.modes.transit && !fullTransitRoute) {
    notes.push('No transit service found for this window.')
  }

  rankOptions(options, s)

  // Spell out the trade the winner is making, in the same terms it was ranked
  // on — door to door, not the leg up to the rendezvous.
  const best = options[0]
  if (best) {
    const direct = options.find((o) => o.kind === 'direct')
    const fullTransit = options.find((o) => o.kind === 'full-transit')
    if (best.kind !== 'direct' && direct) {
      const youSave = direct.driverAddedMin - best.driverAddedMin
      if (youSave >= 3) {
        best.reason += ` Trade: ${friend.name}'s trip runs ${fmtDur(best.riderTotalMin)} door to door and ${d.who} ${d.v('save', 'saves')} ${fmtDur(youSave)} vs the door ${isReturn ? 'drop-off' : 'pickup'}.`
      }
    }
    const vsTransit = fullTransit ? fullTransit.riderTotalMin - best.riderTotalMin : 0
    if (fullTransit && best !== fullTransit && vsTransit >= 3) {
      best.reason += ` Saves ${friend.name} ${fmtDur(vsTransit)} vs full transit.`
    }
    // The "you could shave N min driving yourself" line lived here to explain
    // the second-car penalty. With ranking on minutes alone it can never fire:
    // own-car costs the driver nothing, so any option that outranks it is
    // already the shorter journey for the rider.
    best.warnings.push(...notes)
  }

  return {
    friendId: friend.id,
    options,
    error: options.length
      ? undefined
      : [...failures, ...notes].join(' ') || 'No feasible options found.',
    failures: failures.length ? failures : undefined,
    notes: notes.length ? notes : undefined,
  }
}

export function trimWalk(steps: TransitStep[], side: 'lead' | 'trail'): number {
  const arr = side === 'lead' ? steps : [...steps].reverse()
  let sum = 0
  for (const st of arr) {
    if (st.kind === 'walk') sum += st.durationMin
    else break
  }
  return sum
}

export function transitSummary(steps: TransitStep[] | undefined): string {
  if (!steps) return ''
  const legs = steps.filter((s) => s.kind === 'transit')
  if (!legs.length) return ''
  const last = legs[legs.length - 1]
  return `${legs.map((l) => l.lineName).filter(Boolean).join(' → ')} to ${last.arriveStop ?? ''}`
}

export async function buildCombined(
  provider: RoutingProvider,
  input: DirectionInput,
  base: RouteResult,
  chosen: TravelOption[],
  friends: Friend[],
  /** Outbound legs have no departAt; pass DirectionResult.departApprox so the
   *  final route is asked for with a time like every other route in the plan. */
  departApprox?: Date,
  /** The route through these same stops, when it's already been fetched. */
  known?: RouteResult,
): Promise<CombinedPlan> {
  const s = input.settings
  const isReturn = input.direction === 'return'
  const d = voice(input.driverName)
  // Riders your car actually stops for. Anyone making their own way isn't a
  // waypoint, and neither is someone who meets the car where it already starts.
  const riders = chosen.filter(
    (o) => !travelsSeparately(o) && o.kind !== 'meet-driver' && o.meetingPoint,
  )
  // In the car for the whole trip, but never a waypoint — they meet the car
  // where it already starts (or leave it where it already ends).
  const atDriver = chosen.filter((o) => o.kind === 'meet-driver')
  // Travelling under their own steam: no waypoint, no seat, no cost split.
  const solo = chosen.filter(travelsSeparately)
  const friendOf = (id: string) => friends.find((f) => f.id === id) as Friend

  let route = base
  if (riders.length && known) route = known
  else if (riders.length) {
    const r = await provider.route({
      origin: input.driverFrom.location,
      destination: input.driverTo.location,
      waypoints: riders.map((o) => (o.meetingPoint as Place).location),
      optimizeWaypoints: riders.length > 1,
      mode: 'driving',
      departureTime: input.departAt ?? departApprox,
      withTolls: true,
    })
    if (r) route = r
  }

  // Each rider carries their own loading time — skis take longer than a bag.
  const loadFor = (friendId: string) => friendOf(friendId)?.loadMin ?? s.pickupBufferMin
  const order = route.waypointOrder ?? riders.map((_, i) => i)
  const loadTotalMin = riders.reduce((sum, o) => sum + loadFor(o.friendId), 0)
  const totalMin = route.durationMin + loadTotalMin
  // What collecting everybody actually costs, measured once against the route
  // with nobody in it. Each option card shows what that rider alone would cost,
  // which is the right basis for comparing their own options and is emphatically
  // not additive: three riders roughly on the way can each read "+11" and
  // together add twelve minutes, because their detours overlap.
  const driverDetourMin = round1(Math.max(0, totalMin - base.durationMin))
  const depart = input.departAt ?? addMinutes(input.arriveBy as Date, -totalMin)
  const arrive = addMinutes(depart, totalMin)

  // Priced on the combined route itself — the same call that draws the map.
  const tolls: number | null = route.tollsUSD ?? null
  // "This route is toll-free" and "Google has no price for this route's tolls"
  // must not both render as $0.00 — the second is a number nobody should trust.
  const tollsKnown = tolls != null
  const tollsUSD = round2(tolls ?? s.manualTollsUSD)

  const stops: CombinedStop[] = []
  let t = depart
  order.forEach((riderIdx, legIdx) => {
    const o = riders[riderIdx]
    if (!o) return
    t = addMinutes(t, route.legDurationsMin[legIdx] ?? 0)
    stops.push({
      friendId: o.friendId,
      place: o.meetingPoint as Place,
      time: t,
      kind: isReturn ? 'dropoff' : 'pickup',
      // Tolls on the leg that ends at this stop, straight from the route --
      // real attribution, where the old per-option delta was a counterfactual.
      tollsUSD: route.legTollsUSD?.[legIdx] ?? undefined,
    })
    t = addMinutes(t, loadFor(o.friendId))
  })

  const ev: TimelineEvent[] = []
  ev.push({
    time: depart,
    who: 'driver',
    icon: 'depart',
    text: isReturn
      ? `Roll out of ${input.driverFrom.name}`
      : `${d.Who} ${d.v('pull', 'pulls')} out of ${input.driverFrom.name}`,
  })

  for (const stop of stops) {
    const opt = riders.find((o) => o.friendId === stop.friendId) as TravelOption
    const f = friendOf(stop.friendId)
    if (!isReturn) {
      const setOff = addMinutes(stop.time, -(opt.friendMin + opt.waitMin + 5))
      // A sketched rider's own times aren't known; only the car's side is.
      if (opt.sketch) {
        // nothing on their side
      } else if (opt.kind === 'meet-drive') {
        ev.push({ time: setOff, who: f.name, icon: 'drive', text: `${f.name} drives out to ${stop.place.name}` })
      } else if (opt.kind === 'meet-taxi') {
        ev.push({ time: setOff, who: f.name, icon: 'taxi', text: `${f.name} grabs a cab to ${stop.place.name}` })
      } else if (opt.kind === 'meet-transit') {
        const line = transitSummary(opt.transitSteps)
        ev.push({
          time: setOff,
          who: f.name,
          icon: 'transit',
          text: `${f.name} sets off — ${line || 'transit'}`,
        })
      }
      ev.push({
        time: stop.time,
        who: 'driver',
        icon: 'pickup',
        text:
          opt.kind === 'direct'
            ? `Swing by ${f.name}'s place`
            : `Pick up ${f.name} — ${stop.place.name}`,
      })
    } else {
      ev.push({
        time: stop.time,
        who: 'driver',
        icon: 'dropoff',
        text:
          opt.kind === 'direct'
            ? `Drop ${f.name} at their door`
            : `Drop ${f.name} — ${stop.place.name}`,
      })
      if (opt.sketch) {
        // their way home from the drop isn't known
      } else if (opt.kind === 'meet-transit') {
        ev.push({
          time: addMinutes(stop.time, opt.friendMin + opt.waitMin),
          who: f.name,
          icon: 'arrive',
          text: `${f.name} gets home by transit`,
        })
      } else if (opt.kind === 'meet-drive') {
        ev.push({
          time: addMinutes(stop.time, opt.friendMin),
          who: f.name,
          icon: 'arrive',
          text: `${f.name} drives their car home`,
        })
      } else if (opt.kind === 'meet-taxi') {
        ev.push({
          time: addMinutes(stop.time, opt.friendMin),
          who: f.name,
          icon: 'arrive',
          text: `${f.name} cabs the rest of the way home`,
        })
      }
    }
  }

  for (const o of atDriver) {
    const f = friendOf(o.friendId)
    if (!isReturn) {
      if (!o.sketch) {
        ev.push({
          time: addMinutes(depart, -(o.friendMin + o.waitMin)),
          who: f.name,
          icon: o.transitSteps ? 'transit' : 'drive',
          text: `${f.name} sets off for ${d.whose} place — ${
            transitSummary(o.transitSteps) || (o.bringsOwnCar ? 'driving over' : 'on their way over')
          }`,
        })
      }
      ev.push({
        time: addMinutes(depart, -1),
        who: f.name,
        icon: 'pickup',
        text: `${f.name} meets ${d.who} at ${input.driverFrom.name}`,
      })
    } else {
      ev.push({
        time: arrive,
        who: f.name,
        icon: 'dropoff',
        text: o.bringsOwnCar
          ? `${f.name} gets in their own car at ${d.whose} place`
          : `${f.name} carries on from ${d.whose} place — ${transitSummary(o.transitSteps) || 'their own way home'}`,
      })
      if (!o.sketch) {
        ev.push({
          time: addMinutes(arrive, o.friendMin + o.waitMin),
          who: f.name,
          icon: 'arrive',
          text: `${f.name} gets home`,
        })
      }
    }
  }

  for (const o of solo) {
    const f = friendOf(o.friendId)
    // Travelling on their own: without their leg there's nothing to place in time.
    if (o.sketch) continue
    if (o.kind === 'own-car') {
      const setOff = isReturn ? arrive : addMinutes(arrive, -o.friendMin)
      ev.push({
        time: isReturn ? depart : setOff,
        who: f.name,
        icon: 'drive',
        text: isReturn
          ? `${f.name} drives their own car home`
          : `${f.name} sets off in their own car`,
      })
      ev.push({
        time: isReturn ? addMinutes(depart, o.friendMin) : arrive,
        who: f.name,
        icon: 'arrive',
        text: isReturn ? `${f.name} gets home` : `${f.name} meets ${d.who} there`,
      })
    } else if (!isReturn) {
      ev.push({
        time: addMinutes(arrive, -o.friendMin),
        who: f.name,
        icon: 'transit',
        text: `${f.name} heads out solo — ${transitSummary(o.transitSteps) || 'transit'}`,
      })
      ev.push({ time: arrive, who: f.name, icon: 'arrive', text: `${f.name} arrives on their own` })
    } else {
      ev.push({
        time: depart,
        who: f.name,
        icon: 'transit',
        text: `${f.name} transits home solo — ${transitSummary(o.transitSteps) || 'transit'}`,
      })
      ev.push({
        time: addMinutes(depart, o.friendMin),
        who: f.name,
        icon: 'arrive',
        text: `${f.name} gets home`,
      })
    }
  }

  ev.push({
    time: arrive,
    who: 'driver',
    icon: 'arrive',
    text: isReturn ? `Home — ${input.driverTo.name}` : `Roll into ${input.driverTo.name}`,
  })
  ev.sort((a, b) => a.time.getTime() - b.time.getTime())

  const occupants = 1 + riders.length + atDriver.length
  const gasTotalUSD = gasCostUSD(route.distanceKm, s)

  return {
    driverRoute: route,
    depart,
    arrive,
    stops,
    timeline: ev,
    gasTotalUSD: round2(gasTotalUSD),
    tollsUSD,
    tollsKnown,
    costPerPersonUSD: round2(splitEvenUSD(gasTotalUSD + tollsUSD, occupants)),
    occupants,
    driverDetourMin,
  }
}
