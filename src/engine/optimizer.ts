import type {
  CombinedPlan,
  CombinedStop,
  CostSettings,
  Direction,
  Friend,
  FriendPlan,
  LatLng,
  Place,
  RiderOutcome,
  RouteResult,
  TimelineEvent,
  TransitStep,
  TravelOption,
} from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { dedupeSamples, haversineKm, mapLimit, nearestFraction, samplePath } from './geo'
import { addMinutes, fmtDur, minutesBetween } from './schedule'
import { gasCostUSD, splitEvenUSD } from './gas'
import { taxiFareUSD } from './taxi'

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
   * Return direction only: every option the outbound leg offered each rider.
   * The ride home is generated for all of them, so switching the outbound pick
   * is pure client-side re-gating rather than a re-plan.
   */
  outboundOptions?: Record<string, TravelOption[]>
}

/** The two fixed ends of the round trip, whichever leg you're looking at. */
export interface TripEnds {
  /** Where the driver's car starts and finishes. */
  driverHome: Place
  /** The event end of the trip. */
  destination: Place
}

export function tripEnds(input: DirectionInput): TripEnds {
  return input.direction === 'return'
    ? { driverHome: input.driverTo, destination: input.driverFrom }
    : { driverHome: input.driverFrom, destination: input.driverTo }
}

/**
 * Travelling under their own steam: no seat in your car, so no share of its
 * running cost. The single source of truth for both the occupancy count and
 * every place a cost share is printed — they drifted apart once already, and
 * riders driving themselves ended up billed for a car they were never in.
 */
export function travelsSeparately(option: TravelOption): boolean {
  return (
    option.kind === 'full-transit' || option.kind === 'relay' || option.kind === 'own-car'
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
    case 'relay':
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

const SAMPLE_FRACTIONS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
const DEPART_SLACK_MIN = 10
const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

/** Ranking rule: one driver-minute costs `driverWeight` rider-minutes; waiting is half effort. */
function score(driverPartyMin: number, riderMin: number, waitMin: number, s: CostSettings): number {
  return driverPartyMin * s.driverWeight + riderMin + waitMin * 0.5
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

export async function planDirection(
  provider: RoutingProvider,
  input: DirectionInput,
  onProgress?: ProgressFn,
): Promise<DirectionResult> {
  onProgress?.(
    input.direction === 'outbound' ? 'Computing your route out…' : 'Computing the route home…',
  )
  let base = await provider.route({
    origin: input.driverFrom.location,
    destination: input.driverTo.location,
    mode: 'driving',
    departureTime: input.departAt,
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
    })
    if (timed) {
      base = timed
      departApprox = addMinutes(input.arriveBy as Date, -(timed.durationMin + DEPART_SLACK_MIN))
    }
  }
  // Dense sampling is fine here: these feed one Distance Matrix call, not Directions.
  const candidates = makeCandidates(base, departApprox, SAMPLE_FRACTIONS)

  let baseTollsUSD: number | null = null
  try {
    baseTollsUSD = await provider.estimateTollsUSD(
      input.driverFrom.location,
      input.driverTo.location,
      [],
      departApprox,
    )
  } catch {
    baseTollsUSD = null
  }

  const friendPlans: FriendPlan[] = []
  for (const friend of input.friends) {
    onProgress?.(`Working out options for ${friend.name}…`)
    friendPlans.push(
      await planFriend(provider, input, base, departApprox, candidates, baseTollsUSD, friend),
    )
  }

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
 * The host is the main driver normally, or a relay driver for relay options.
 * Throws only if every candidate lookup errored (bad key etc.).
 */
async function bestTransitMeetup(
  provider: RoutingProvider,
  host: { from: Place; to: Place; base: RouteResult; depart: Date },
  riderLoc: LatLng,
  isReturn: boolean,
  loadMin: number,
): Promise<TransitMeetup | null> {
  const probe = async (c: Candidate, errors: Error[]) => {
    try {
      const r = await provider.route(
        isReturn
          ? { origin: c.point, destination: riderLoc, mode: 'transit', departureTime: c.eta }
          : { origin: riderLoc, destination: c.point, mode: 'transit', arrivalTime: c.eta },
      )
      return r ? { c, r } : null
    } catch (e) {
      errors.push(e as Error)
      return null
    }
  }
  const isHit = (h: { c: Candidate; r: RouteResult } | null): h is { c: Candidate; r: RouteResult } =>
    h !== null

  // Coarse pass, then refine around the winner — lands on (nearly) the same
  // meetup as a dense 9-point scan for about half the Directions calls.
  const coarseErrors: Error[] = []
  const coarse = makeCandidates(host.base, host.depart, [0.2, 0.5, 0.8])
  const coarseHits = (await mapLimit(coarse, 3, (c) => probe(c, coarseErrors))).filter(isHit)
  if (!coarseHits.length) {
    if (coarse.length > 0 && coarseErrors.length === coarse.length) throw coarseErrors[0]
    return null
  }
  let best = coarseHits[0]
  for (const h of coarseHits) if (h.r.durationMin < best.r.durationMin) best = h

  const probedPoints = coarse.map((c) => c.point)
  const fine: Candidate[] = []
  for (const f of [best.c.fraction - 0.12, best.c.fraction + 0.12]) {
    if (f < 0.05 || f > 0.95) continue
    for (const c of makeCandidates(host.base, host.depart, [f])) {
      if (probedPoints.every((p) => haversineKm(p, c.point) >= 1.5)) {
        fine.push(c)
        probedPoints.push(c.point)
      }
    }
  }
  const fineErrors: Error[] = []
  const fineHits = (await mapLimit(fine, 2, (c) => probe(c, fineErrors))).filter(isHit)
  for (const h of fineHits) if (h.r.durationMin < best.r.durationMin) best = h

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
  } catch {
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
  baseTollsUSD: number | null,
  friend: Friend,
): Promise<FriendPlan> {
  const s = input.settings
  const isReturn = input.direction === 'return'
  const loc = (friend.place as Place).location
  const options: TravelOption[] = []
  const planWarnings: string[] = []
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
  const driverRouteVia = (point: LatLng) =>
    provider.route({
      origin: input.driverFrom.location,
      destination: input.driverTo.location,
      waypoints: [point],
      mode: 'driving',
      departureTime: departApprox,
    })
  // Rider time once they're in a car headed to the venue is deliberately free:
  // that travel is already costed once through the (relay) driver's minutes.
  const riderTotalVia = (fraction: number, friendMin: number, waitMin: number) =>
    isReturn
      ? fraction * base.durationMin + friendMin + waitMin
      : friendMin + waitMin + (1 - fraction) * base.durationMin

  // A. Door pickup / drop-off
  try {
    const r = await driverRouteVia(loc)
    if (r) {
      const driverAdded = Math.max(0, r.durationMin - base.durationMin) + loadMin
      let tollDeltaUSD: number | undefined
      if (baseTollsUSD != null) {
        try {
          const t = await provider.estimateTollsUSD(
            input.driverFrom.location,
            input.driverTo.location,
            [loc],
            departApprox,
          )
          if (t != null) tollDeltaUSD = round2(Math.max(0, t - baseTollsUSD))
        } catch {
          // no toll delta shown
        }
      }
      options.push({
        id: `${friend.id}:direct`,
        kind: 'direct',
        friendId: friend.id,
        title: isReturn ? 'Door drop-off' : 'Door pickup',
        meetingPoint: friend.place as Place,
        driverAddedMin: round1(driverAdded),
        friendMin: 0,
        waitMin: 0,
        costUSD: tollDeltaUSD && tollDeltaUSD > 0.5 ? tollDeltaUSD : undefined,
        tollDeltaUSD,
        totalScoreMin: score(driverAdded, 0, 0, s),
        reason: isReturn
          ? `You take ${friend.name} all the way home — zero effort for them.`
          : `Zero effort for ${friend.name} — you handle the full detour.`,
        warnings: [],
        meetFraction: nearestFraction(base.path, loc),
        riderTotalMin: round1(r.legDurationsMin[isReturn ? 0 : 1] ?? 0),
      })
    }
  } catch (e) {
    planWarnings.push(`Door ${isReturn ? 'drop-off' : 'pickup'} failed: ${(e as Error).message}`)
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
      const rows = await provider.driveMatrix(loc, [
        ...candidates.map((c) => c.point),
        driverEndPoint,
        tripFarEnd.location,
      ])
      matrix = rows.slice(0, candidates.length)
      const finite = (m?: { durationMin: number; distanceKm: number }) =>
        m && Number.isFinite(m.durationMin) ? m : null
      toDriverDrive = finite(rows[candidates.length])
      selfDrive = finite(rows[candidates.length + 1])
    } catch (e) {
      planWarnings.push(`Drive-time lookup failed: ${(e as Error).message}`)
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
      title: isReturn ? 'Drive themselves home' : 'Drive themselves, meet you there',
      driverAddedMin: 0,
      friendMin: round1(selfDrive.durationMin),
      waitMin: 0,
      costUSD: round2(gasCostUSD(selfDrive.distanceKm, s)),
      totalScoreMin: score(0, selfDrive.durationMin, 0, s),
      reason: isReturn
        ? `${friend.name} drives their own car home — nothing for you to do.`
        : `${friend.name} takes their own car door to door — you don't detour, but it's a second vehicle.`,
      warnings: [
        `${friend.name} isn't in your car, so they're not part of the cost split.`,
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
        planWarnings.push(
          'No parking facility found along your route for a drive-and-park meetup.',
        )
      } else {
        let driverAdded = loadMin
        try {
          const dr = await driverRouteVia(spot.location)
          if (dr) driverAdded = Math.max(0, dr.durationMin - base.durationMin) + loadMin
        } catch {
          // keep the buffer-only estimate
        }
        const fraction = nearestFraction(base.path, spot.location)
        options.push({
          id: `${friend.id}:meet-drive`,
          kind: 'meet-drive',
          friendId: friend.id,
          title: 'Drive & park on your route',
          meetingPoint: spot,
          driverAddedMin: round1(driverAdded),
          friendMin: round1(best),
          waitMin: 0,
          costUSD: round2(gasCostUSD(matrix[bi].distanceKm, s)),
          totalScoreMin: score(driverAdded, best, 0, s),
          reason: `${friend.name} drives ${fmtDur(best)} to ${spot.name}, parks, and rides with you from there.`,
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
      const home = await provider.driveMatrix(park.location, [loc])
      const driverAdded = dr
        ? Math.max(0, dr.durationMin - base.durationMin) + loadMin
        : loadMin
      const friendMin = Number.isFinite(home[0]?.durationMin) ? home[0].durationMin : 0
      const fraction = nearestFraction(base.path, park.location)
      options.push({
        id: `${friend.id}:meet-drive:${i}`,
        kind: 'meet-drive',
        friendId: friend.id,
        title: 'Drop at their car',
        meetingPoint: park,
        driverAddedMin: round1(driverAdded),
        friendMin: round1(friendMin),
        waitMin: 0,
        totalScoreMin: score(driverAdded, friendMin, 0, s),
        reason: `${friend.name}'s car is waiting ${park.name.startsWith('near ') ? park.name : `at ${park.name}`} from the ride out — you swing back past it.`,
        warnings: [],
        meetFraction: fraction,
        riderTotalMin: round1(riderTotalVia(fraction, friendMin, 0)),
      })
    } catch (e) {
      planWarnings.push(`Car drop-off check failed: ${(e as Error).message}`)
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
      } catch {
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
        if (!spot) warnings.push(`${friend.name} will need street parking near your place.`)
        warnings.push(`${friend.name}'s car stays at your place for the whole trip.`)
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
    const bestOf = (wantsCar: boolean): Sub | null => {
      let best: Sub | null = null
      for (const sub of subs) {
        if (!!sub.bringsCar !== wantsCar) continue
        if (!best || score(0, sub.riderMin, sub.waitMin, s) < score(0, best.riderMin, best.waitMin, s)) {
          best = sub
        }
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
        title: drives
          ? isReturn
            ? 'They drive their own car home from yours'
            : 'They drive to you, car stays'
          : isReturn
            ? 'They head home from yours'
            : 'They come to you',
        meetingPoint: driverPlace,
        driverAddedMin: 0,
        friendMin: round1(sub.riderMin),
        waitMin: round1(sub.waitMin),
        costUSD: sub.costUSD,
        bringsOwnCar: drives || undefined,
        totalScoreMin: score(0, sub.riderMin, sub.waitMin, s),
        reason: isReturn
          ? drives
            ? `You drive straight home; ${friend.name}'s car is waiting at ${driverPlace.name} and they drive off from there — no detour for you at all.`
            : `You drive straight home; ${friend.name} ${sub.label} from your place — no detour for you at all.`
          : `${friend.name} ${sub.label} to ${driverPlace.name} and you leave together — you don't move an inch off your route.`,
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
        planWarnings.push('No safe cab meetup spot found along the route.')
      } else {
        let driverAdded = loadMin
        try {
          const dr = await driverRouteVia(spot.location)
          if (dr) driverAdded = Math.max(0, dr.durationMin - base.durationMin) + loadMin
        } catch {
          // keep the buffer-only estimate
        }
        const fraction = nearestFraction(base.path, spot.location)
        options.push({
          id: `${friend.id}:meet-taxi`,
          kind: 'meet-taxi',
          friendId: friend.id,
          title: isReturn ? 'Cab home from drop point' : 'Cab to your route',
          meetingPoint: spot,
          driverAddedMin: round1(driverAdded),
          friendMin: round1(m.durationMin),
          waitMin: 0,
          costUSD: round2(bestFare),
          totalScoreMin: score(driverAdded, m.durationMin, 0, s),
          reason: isReturn
            ? `You drop ${friend.name} at ${spot.name}; a cab covers the last stretch home.`
            : `A cab drops ${friend.name} at ${spot.name}, right on your way — quick for everyone, for a price.`,
          warnings: ['Fare is a rough estimate — rideshare surge not included.'],
          meetFraction: fraction,
          riderTotalMin: round1(riderTotalVia(fraction, m.durationMin, 0)),
        })
      }
    }
  }

  // D. Baseline: friend takes transit the whole way, no pickup. Computed before
  // the meetup scan (no service to the venue ⇒ don't burn probes) and before
  // the relay option, which intercepts stations along this very journey.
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
          title: 'Full transit, no pickup',
          driverAddedMin: 0,
          friendMin: round1(r.durationMin),
          waitMin: 0,
          totalScoreMin: score(0, r.durationMin, 0, s),
          reason: `${friend.name} makes their own way${lineSummary ? ` (${lineSummary})` : ''} — nothing changes for you.`,
          warnings: [`${friend.name} isn't in the car, so they're not part of the cost split.`],
          transitSteps: r.transitSteps,
          riderTotalMin: round1(r.durationMin),
        })
      }
    } catch {
      planWarnings.push('Full-transit baseline unavailable.')
    }
  }

  // E. Transit meetup on the main driver's route. Gated on the baseline: if
  // transit can't reach the venue at all, probing mid-route points is (almost
  // always) doomed too, so skip the scan and save the calls.
  if (friend.modes.transit && fullTransitRoute) {
    const meetup = await bestTransitMeetup(
      provider,
      { from: input.driverFrom, to: input.driverTo, base, depart: departApprox },
      loc,
      isReturn,
      loadMin,
    )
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
        title: isReturn ? 'Drop at transit home' : 'Transit to your route',
        meetingPoint: meetup.meetingPoint,
        driverAddedMin: round1(meetup.hostAddedMin),
        friendMin: round1(meetup.friendMin),
        waitMin: round1(meetup.waitMin),
        totalScoreMin: score(meetup.hostAddedMin, meetup.friendMin, meetup.waitMin, s),
        reason: isReturn
          ? `You drop ${friend.name} at ${meetup.meetingPoint.name}; ${lineSummary || 'transit'} takes them home.`
          : `${friend.name} rides ${lineSummary || 'transit'} to ${meetup.meetingPoint.name}; you swing ${fmtDur(meetup.hostAddedMin)} off your path.`,
        warnings: [],
        transitSteps: meetup.steps,
        meetFraction: meetup.fraction,
        riderTotalMin: round1(riderTotalVia(meetup.fraction, meetup.friendMin, meetup.waitMin)),
      })
    } else {
      planWarnings.push('No transit link-up found for this window.')
    }
  } else if (friend.modes.transit && !fullTransitRoute) {
    planWarnings.push('No transit service found for this window.')
  }

  // F. Relay pickup: rider takes long-haul transit toward the venue; another
  // attendee collects them at a station along the RIDER's journey (out-and-back
  // detours included — crucial when the relay driver lives near the venue).
  // Outbound only.
  if (!isReturn && friend.modes.transit && friend.relay?.place && input.arriveBy) {
    const relay = friend.relay as { name: string; place: Place }
    try {
      const relayBase = await provider.route({
        origin: relay.place.location,
        destination: input.driverTo.location,
        mode: 'driving',
      })
      if (relayBase) {
        let built = false

        // Intercept hubs = transit-leg arrival stops of the rider's own journey.
        const ftSteps = fullTransitRoute?.transitSteps ?? []
        interface Hub {
          name: string
          location: LatLng
          riderMin: number
          stepIdx: number
        }
        const hubs: Hub[] = []
        let cum = 0
        ftSteps.forEach((st, i) => {
          cum += st.durationMin
          if (st.kind !== 'transit' || !st.arriveStop || !st.arriveStopLocation) return
          if (haversineKm(st.arriveStopLocation, loc) < 2) return
          if (hubs.some((hb) => haversineKm(hb.location, st.arriveStopLocation as LatLng) < 0.3))
            return
          const riderMin =
            fullTransitRoute?.departureTime && st.arriveTime
              ? minutesBetween(fullTransitRoute.departureTime, st.arriveTime)
              : cum
          hubs.push({ name: st.arriveStop, location: st.arriveStopLocation, riderMin, stepIdx: i })
        })

        let bestHub: { hub: Hub; dr: RouteResult; relayAdded: number; sc: number } | null = null
        // Venue-end stops are the plausible intercepts; cap refinement calls.
        for (const hub of hubs.slice(-4)) {
          try {
            const dr = await provider.route({
              origin: relay.place.location,
              destination: input.driverTo.location,
              waypoints: [hub.location],
              mode: 'driving',
            })
            if (!dr) continue
            const relayAdded =
              Math.max(0, dr.durationMin - relayBase.durationMin) + loadMin
            const sc = score(relayAdded, hub.riderMin, 0, s)
            if (!bestHub || sc < bestHub.sc) bestHub = { hub, dr, relayAdded, sc }
          } catch {
            // skip this hub
          }
        }

        if (bestHub) {
          const steps = ftSteps.slice(0, bestHub.hub.stepIdx + 1)
          const lineSummary = steps
            .filter((st) => st.kind === 'transit')
            .map((l) => l.lineName)
            .filter(Boolean)
            .join(' → ')
          const remainderMin = (bestHub.dr.legDurationsMin[1] ?? 0) + loadMin
          options.push({
            id: `${friend.id}:relay`,
            kind: 'relay',
            friendId: friend.id,
            title: `Relay — ${relay.name} grabs them`,
            meetingPoint: { name: bestHub.hub.name, location: bestHub.hub.location },
            driverAddedMin: 0,
            relayName: relay.name,
            relayAddedMin: round1(bestHub.relayAdded),
            relayPickupMin: round1(remainderMin),
            friendMin: round1(bestHub.hub.riderMin),
            waitMin: 0,
            totalScoreMin: bestHub.sc,
            reason: `${friend.name} rides ${lineSummary || 'transit'} to ${bestHub.hub.name}; ${relay.name} runs ${fmtDur(bestHub.relayAdded)} out from ${relay.place.name} to grab them — costs you nothing.`,
            warnings: [
              `${friend.name} rides in ${relay.name}'s car — they split gas with ${relay.name}, not you.`,
            ],
            transitSteps: steps,
            riderTotalMin: round1(bestHub.hub.riderMin + remainderMin),
          })
          built = true
        }

        // Fallback: no usable hubs on the rider's journey — scan the relay
        // driver's own route the way v1.1 did.
        if (!built) {
          const relayDepart = addMinutes(
            input.arriveBy,
            -(relayBase.durationMin + DEPART_SLACK_MIN),
          )
          const meetup = await bestTransitMeetup(
            provider,
            { from: relay.place, to: input.driverTo, base: relayBase, depart: relayDepart },
            loc,
            false,
            loadMin,
          )
          if (meetup) {
            const lineSummary = meetup.steps
              .filter((st) => st.kind === 'transit')
              .map((l) => l.lineName)
              .filter(Boolean)
              .join(' → ')
            const relayPickupMin = (1 - meetup.fraction) * relayBase.durationMin
            options.push({
              id: `${friend.id}:relay`,
              kind: 'relay',
              friendId: friend.id,
              title: `Relay — ${relay.name} grabs them`,
              meetingPoint: meetup.meetingPoint,
              driverAddedMin: 0,
              relayName: relay.name,
              relayAddedMin: round1(meetup.hostAddedMin),
              relayPickupMin: round1(relayPickupMin),
              friendMin: round1(meetup.friendMin),
              waitMin: round1(meetup.waitMin),
              totalScoreMin: score(meetup.hostAddedMin, meetup.friendMin, meetup.waitMin, s),
              reason: `${friend.name} rides ${lineSummary || 'transit'} toward the venue; ${relay.name} collects them at ${meetup.meetingPoint.name} on their own way in — costs you nothing.`,
              warnings: [
                `${friend.name} rides in ${relay.name}'s car — they split gas with ${relay.name}, not you.`,
              ],
              transitSteps: meetup.steps,
              riderTotalMin: round1(meetup.friendMin + meetup.waitMin + relayPickupMin),
            })
          } else {
            planWarnings.push(`No transit link-up onto ${relay.name}'s route.`)
          }
        }
      }
    } catch (e) {
      planWarnings.push(`Relay option unavailable: ${(e as Error).message}`)
    }
  }

  options.sort((a, b) => a.totalScoreMin - b.totalScoreMin)

  // Spell out the trade the winner is making.
  const best = options[0]
  if (best) {
    const direct = options.find((o) => o.kind === 'direct')
    const fullTransit = options.find((o) => o.kind === 'full-transit')
    if (best.kind !== 'direct' && direct) {
      const youSave = direct.driverAddedMin - best.driverAddedMin
      if (youSave >= 3) {
        best.reason += ` Trade: ${friend.name} puts in ${fmtDur(best.friendMin + best.waitMin)} and you save ${fmtDur(youSave)} vs the door ${isReturn ? 'drop-off' : 'pickup'}.`
      }
    }
    if (fullTransit && best !== fullTransit && fullTransit.friendMin - best.friendMin >= 3) {
      best.reason += ` Saves ${friend.name} ${fmtDur(fullTransit.friendMin - best.friendMin)} vs full transit.`
    }
    best.warnings.push(...planWarnings)
  }

  return {
    friendId: friend.id,
    options,
    error: options.length ? undefined : planWarnings.join(' ') || 'No feasible options found.',
  }
}

function trimWalk(steps: TransitStep[], side: 'lead' | 'trail'): number {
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
): Promise<CombinedPlan> {
  const s = input.settings
  const isReturn = input.direction === 'return'
  // Relay riders travel in the other attendee's car — like full-transit friends,
  // they're not a waypoint for your car and not part of your cost split.
  const riders = chosen.filter(
    (o) =>
      o.kind !== 'full-transit' &&
      o.kind !== 'relay' &&
      o.kind !== 'meet-driver' &&
      o.meetingPoint,
  )
  // In the car for the whole trip, but never a waypoint — they meet the car
  // where it already starts (or leave it where it already ends).
  const atDriver = chosen.filter((o) => o.kind === 'meet-driver')
  // Travelling under their own steam: no waypoint, no seat, no cost split.
  const solo = chosen.filter(travelsSeparately)
  const friendOf = (id: string) => friends.find((f) => f.id === id) as Friend

  let route = base
  if (riders.length) {
    const r = await provider.route({
      origin: input.driverFrom.location,
      destination: input.driverTo.location,
      waypoints: riders.map((o) => (o.meetingPoint as Place).location),
      optimizeWaypoints: riders.length > 1,
      mode: 'driving',
      departureTime: input.departAt ?? departApprox,
    })
    if (r) route = r
  }

  // Each rider carries their own loading time — skis take longer than a bag.
  const loadFor = (friendId: string) => friendOf(friendId)?.loadMin ?? s.pickupBufferMin
  const order = route.waypointOrder ?? riders.map((_, i) => i)
  const totalMin =
    route.durationMin + riders.reduce((sum, o) => sum + loadFor(o.friendId), 0)
  const depart = input.departAt ?? addMinutes(input.arriveBy as Date, -totalMin)
  const arrive = addMinutes(depart, totalMin)

  let tolls: number | null = null
  try {
    tolls = await provider.estimateTollsUSD(
      input.driverFrom.location,
      input.driverTo.location,
      riders.map((o) => (o.meetingPoint as Place).location),
      depart,
    )
  } catch {
    tolls = null
  }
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
    })
    t = addMinutes(t, loadFor(o.friendId))
  })

  const ev: TimelineEvent[] = []
  ev.push({
    time: depart,
    who: 'driver',
    icon: 'depart',
    text: isReturn ? `Roll out of ${input.driverFrom.name}` : `You pull out of ${input.driverFrom.name}`,
  })

  for (const stop of stops) {
    const opt = riders.find((o) => o.friendId === stop.friendId) as TravelOption
    const f = friendOf(stop.friendId)
    if (!isReturn) {
      const setOff = addMinutes(stop.time, -(opt.friendMin + opt.waitMin + 5))
      if (opt.kind === 'meet-drive') {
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
      if (opt.kind === 'meet-transit') {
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
      ev.push({
        time: addMinutes(depart, -(o.friendMin + o.waitMin)),
        who: f.name,
        icon: o.transitSteps ? 'transit' : 'drive',
        text: `${f.name} sets off for your place — ${
          transitSummary(o.transitSteps) || (o.bringsOwnCar ? 'driving over' : 'on their way over')
        }`,
      })
      ev.push({
        time: addMinutes(depart, -1),
        who: f.name,
        icon: 'pickup',
        text: `${f.name} meets you at ${input.driverFrom.name}`,
      })
    } else {
      ev.push({
        time: arrive,
        who: f.name,
        icon: 'dropoff',
        text: o.bringsOwnCar
          ? `${f.name} gets in their own car at your place`
          : `${f.name} carries on from your place — ${transitSummary(o.transitSteps) || 'their own way home'}`,
      })
      ev.push({
        time: addMinutes(arrive, o.friendMin + o.waitMin),
        who: f.name,
        icon: 'arrive',
        text: `${f.name} gets home`,
      })
    }
  }

  for (const o of solo) {
    const f = friendOf(o.friendId)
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
        text: isReturn ? `${f.name} gets home` : `${f.name} meets you there`,
      })
    } else if (o.kind === 'relay' && !isReturn) {
      const setOff = addMinutes(arrive, -(o.riderTotalMin ?? o.friendMin))
      ev.push({
        time: setOff,
        who: f.name,
        icon: 'transit',
        text: `${f.name} heads for ${o.meetingPoint?.name ?? 'the hub'} — ${transitSummary(o.transitSteps) || 'transit'}`,
      })
      if (o.relayPickupMin != null && o.relayName) {
        ev.push({
          time: addMinutes(arrive, -o.relayPickupMin),
          who: o.relayName,
          icon: 'pickup',
          text: `${o.relayName} grabs ${f.name} — ${o.meetingPoint?.name ?? 'the hub'}`,
        })
      }
      ev.push({
        time: arrive,
        who: f.name,
        icon: 'arrive',
        text: `${f.name} rolls in with ${o.relayName ?? 'the relay'}`,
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
    costPerPersonUSD: round2(splitEvenUSD(gasTotalUSD + tollsUSD, occupants)),
    occupants,
  }
}
