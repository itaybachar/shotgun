import type { CombinedPlan, Friend, OptionKind, Place, RouteResult, TravelOption } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import {
  baseRoute,
  buildCombined,
  optionTitle,
  travelsSeparately,
  trimWalk,
  type DirectionInput,
  type DirectionResult,
} from './optimizer'
import { minutesBetween } from './schedule'
import { gasCostUSD } from './gas'
import { taxiFareUSD } from './taxi'
import { haversineKm, nearestFraction } from './geo'
import { voice } from './voice'

/*
 * A carpool keeps its plan as decisions only: who drives, and for each rider
 * how they link up with the car and where. Google's terms don't let durations,
 * times or route lines be stored, so whoever opens the carpool works those out
 * again — the car's route through the chosen stops, and their own leg — for a
 * handful of calls instead of the whole search that found the plan.
 */

/** One rider's part of a plan: how they link up, and where. Nothing Google timed. */
export interface Decision {
  kind: OptionKind
  /** Where the car meets them, when that's neither their own door nor the driver's place. */
  spot?: Place
  riderMode?: 'transit' | 'driving'
  bringsOwnCar?: boolean
}

const SPOT_KINDS: readonly OptionKind[] = ['meet-transit', 'meet-drive', 'meet-taxi']

export function decisionOf(o: TravelOption): Decision {
  const d: Decision = { kind: o.kind }
  if (SPOT_KINDS.includes(o.kind) && o.meetingPoint) d.spot = o.meetingPoint
  if (o.riderMode) d.riderMode = o.riderMode
  if (o.bringsOwnCar) d.bringsOwnCar = true
  return d
}

/** A rider's vote, both ways — the client's side of a stored vote. */
export interface VoteChoice {
  out?: Decision
  ret?: Decision
}

/**
 * Whether two decisions are the same way: same kind, the same way of getting
 * there, and — where it has one — the same spot, allowing the ~60 m a geocode
 * wanders.
 */
export function sameDecision(a: Decision, b: Decision): boolean {
  if (a.kind !== b.kind) return false
  if ((a.riderMode ?? null) !== (b.riderMode ?? null)) return false
  if (!!a.bringsOwnCar !== !!b.bringsOwnCar) return false
  if (!SPOT_KINDS.includes(a.kind)) return true
  return !!a.spot && !!b.spot && haversineKm(a.spot.location, b.spot.location) < 0.06
}

/**
 * Whether an option is the one a decision describes. A vote is cast from one
 * computation of the options and applied to another, so exact ids would never
 * match.
 */
export function matchesDecision(o: TravelOption, d: Decision): boolean {
  return sameDecision(decisionOf(o), d)
}

/** Whether two plans' decisions, by rider, send everyone the same way. */
export function sameDecisions(a: Record<string, Decision>, b: Record<string, Decision>): boolean {
  const ids = Object.keys(a)
  return ids.length === Object.keys(b).length && ids.every((id) => !!b[id] && sameDecision(a[id], b[id]))
}

/** A rider as the car sees them: where it meets them is exact, their own times aren't known. */
export function sketchOf(friend: Friend, d: Decision, input: DirectionInput): TravelOption {
  const driverHome = input.direction === 'return' ? input.driverTo : input.driverFrom
  const meetingPoint =
    d.kind === 'direct' ? (friend.place ?? undefined) : d.kind === 'meet-driver' ? driverHome : d.spot
  const o: TravelOption = {
    id: `${friend.id}:${d.kind}${d.bringsOwnCar ? ':car' : ''}`,
    kind: d.kind,
    friendId: friend.id,
    title: '',
    driverAddedMin: 0,
    friendMin: 0,
    waitMin: 0,
    totalScoreMin: 0,
    reason: '',
    warnings: [],
    riderTotalMin: 0,
    sketch: true,
  }
  if (meetingPoint) o.meetingPoint = meetingPoint
  if (d.riderMode) o.riderMode = d.riderMode
  if (d.bringsOwnCar) o.bringsOwnCar = true
  return o
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * A rider's door-to-door minutes once the car's route is known: their own leg
 * and any wait, plus their time in the car — from where it collects them to the
 * end of the run (or from the start to where it drops them), or the whole run
 * when they meet it at the driver's place.
 */
function journeyTotal(o: TravelOption, car: CombinedPlan, isReturn: boolean): number {
  const own = o.friendMin + o.waitMin
  if (travelsSeparately(o)) return round1(own)
  const stop = car.stops.find((st) => st.friendId === o.friendId)
  const inCar = stop
    ? isReturn
      ? minutesBetween(car.depart, stop.time)
      : minutesBetween(stop.time, car.arrive)
    : minutesBetween(car.depart, car.arrive)
  return round1(own + Math.max(0, inCar))
}

/**
 * The reader's own leg, worked out again from their start: one route at most,
 * anchored on when the car reaches them — which the rebuilt car route has just
 * said. Rider drives stay untimed, as they are when planning. Falls back to
 * the sketch when there's no route, so the car's side still shows.
 */
async function ownLeg(
  provider: RoutingProvider,
  friend: Friend,
  d: Decision,
  input: DirectionInput,
  car: CombinedPlan,
): Promise<TravelOption> {
  const sketch = sketchOf(friend, d, input)
  const from = friend.place?.location
  if (!from) return sketch
  const s = input.settings
  const isReturn = input.direction === 'return'
  const driverHome = isReturn ? input.driverTo : input.driverFrom
  const event = isReturn ? input.driverFrom : input.driverTo
  const stop = car.stops.find((st) => st.friendId === friend.id)
  const { sketch: _, ...own } = sketch as TravelOption & { sketch?: boolean }

  const drive = (a: Place['location'], b: Place['location']) =>
    provider.route({ origin: a, destination: b, mode: 'driving' })

  switch (d.kind) {
    case 'direct':
      break
    case 'meet-transit': {
      if (!d.spot || !stop) return sketch
      const r = await provider.route(
        isReturn
          ? { origin: d.spot.location, destination: from, mode: 'transit', departureTime: stop.time }
          : { origin: from, destination: d.spot.location, mode: 'transit', arrivalTime: stop.time },
      )
      if (!r) return sketch
      const steps = r.transitSteps ?? []
      own.transitSteps = steps
      own.riderMode = 'transit'
      own.friendMin = round1(r.durationMin - trimWalk(steps, isReturn ? 'lead' : 'trail'))
      own.waitMin = !isReturn && r.arrivalTime ? round1(Math.max(0, minutesBetween(r.arrivalTime, stop.time))) : 0
      // The station's real name, off the route that reaches it — the carpool
      // only kept its coordinates.
      const legs = steps.filter((st) => st.kind === 'transit')
      const edge = isReturn ? legs[0] : legs[legs.length - 1]
      const stopName = isReturn ? edge?.departStop : edge?.arriveStop
      const stopAt = isReturn ? edge?.departStopLocation : edge?.arriveStopLocation
      if (stopName && stopAt && haversineKm(stopAt, d.spot.location) < 0.5) {
        own.meetingPoint = { ...d.spot, name: stopName }
      }
      break
    }
    case 'meet-drive':
    case 'meet-taxi': {
      if (!d.spot) return sketch
      const r = isReturn ? await drive(d.spot.location, from) : await drive(from, d.spot.location)
      if (!r) return sketch
      own.riderMode = 'driving'
      own.friendMin = round1(r.durationMin)
      own.costUSD = round2(
        d.kind === 'meet-drive' ? gasCostUSD(r.distanceKm, s) : taxiFareUSD(r.distanceKm, r.durationMin, s),
      )
      break
    }
    case 'meet-driver': {
      if (d.riderMode === 'transit') {
        const r = await provider.route(
          isReturn
            ? { origin: driverHome.location, destination: from, mode: 'transit', departureTime: car.arrive }
            : { origin: from, destination: driverHome.location, mode: 'transit', arrivalTime: car.depart },
        )
        if (!r) return sketch
        own.transitSteps = r.transitSteps
        own.friendMin = round1(r.durationMin)
        own.waitMin =
          !isReturn && r.arrivalTime ? round1(Math.max(0, minutesBetween(r.arrivalTime, car.depart))) : 0
      } else {
        const r = isReturn ? await drive(driverHome.location, from) : await drive(from, driverHome.location)
        if (!r) return sketch
        own.friendMin = round1(r.durationMin)
        own.costUSD = round2(
          d.bringsOwnCar ? gasCostUSD(r.distanceKm, s) : taxiFareUSD(r.distanceKm, r.durationMin, s),
        )
      }
      break
    }
    case 'full-transit': {
      const r = await provider.route(
        isReturn
          ? { origin: event.location, destination: from, mode: 'transit', departureTime: input.departAt }
          : { origin: from, destination: event.location, mode: 'transit', arrivalTime: input.arriveBy },
      )
      if (!r) return sketch
      own.transitSteps = r.transitSteps
      own.riderMode = 'transit'
      own.friendMin = round1(r.durationMin)
      break
    }
    case 'own-car': {
      const r = isReturn ? await drive(event.location, from) : await drive(from, event.location)
      if (!r) return sketch
      own.riderMode = 'driving'
      own.friendMin = round1(r.durationMin)
      own.costUSD = round2(gasCostUSD(r.distanceKm, s))
      break
    }
  }
  own.riderTotalMin = round1(own.friendMin + own.waitMin)
  return own
}

export interface Rebuilt {
  /** The car's plan: every stop exact, and the reader's own side filled in. */
  plan: CombinedPlan
  /** Every rider's option as rebuilt — sketches, and the reader's own in full. For the map. */
  chosen: TravelOption[]
  /** The reader's own option, when they ride in this direction and their leg was found. */
  own?: TravelOption
}

/**
 * One direction of a stored plan, for one reader. The driver's base route is
 * asked for exactly as planning asks for it, so the car goes through the same
 * stops at the same times; `readerId` is whoever is looking, whose own leg is
 * the only one worth a call. Pass null to rebuild the car alone.
 */
export async function rebuildDirection(
  provider: RoutingProvider,
  input: DirectionInput,
  decisions: Record<string, Decision>,
  readerId: string | null,
): Promise<Rebuilt> {
  const { base, departApprox } = await baseRoute(provider, input)
  const riders = input.friends.filter((f) => decisions[f.id])
  const sketches = riders.map((f) => sketchOf(f, decisions[f.id], input))
  const car = await buildCombined(provider, input, base, sketches, input.friends, departApprox)

  const reader = riders.find((f) => f.id === readerId)
  if (!reader) return { plan: car, chosen: sketches }
  const own = await ownLeg(provider, reader, decisions[reader.id], input, car)
  if (own.sketch) return { plan: car, chosen: sketches }
  const chosen = sketches.map((o) => (o.friendId === reader.id ? own : o))
  // Same stops, so the car's route is the one just fetched.
  const plan = await buildCombined(provider, input, base, chosen, input.friends, departApprox, car.driverRoute)
  return { plan, chosen, own }
}

/**
 * One direction of a stored plan with every rider's side filled in: the
 * organizer's page after a refresh, looking the way it did straight after
 * planning. Each rider's one option is ready for a card — titled as the planner
 * titles it, with their journey door to door (their own leg, plus their time
 * in the car) — and marked `rebuilt`, since the detour it adds to the car alone
 * was never measured. The other options aren't here: they were Google's answers
 * and weren't kept. Everyone the plan was made for gets a place, in the
 * planner's order; someone it left out (no seat, no way at all) has no options.
 * Costs the base route, the car's plan, and one lookup per rider who travels to
 * meet the car.
 */
export async function rebuildEveryone(
  provider: RoutingProvider,
  input: DirectionInput,
  decisions: Record<string, Decision>,
): Promise<{ result: DirectionResult; plan: CombinedPlan }> {
  const { base, departApprox } = await baseRoute(provider, input)
  const isReturn = input.direction === 'return'
  const riders = input.friends.filter((f) => decisions[f.id])
  const sketches = riders.map((f) => sketchOf(f, decisions[f.id], input))
  const car = await buildCombined(provider, input, base, sketches, input.friends, departApprox)

  const options = await Promise.all(
    riders.map(async (f): Promise<TravelOption> => {
      const d = decisions[f.id]
      const own = await ownLeg(provider, f, d, input, car)
      const title = optionTitle(d.kind, {
        isReturn,
        driverName: input.driverName,
        drives: !!d.bringsOwnCar,
        riderMode: d.riderMode,
      })
      // No route for their side just now: the car's side still shows, and the
      // card says what's missing rather than showing a journey of nothing.
      if (own.sketch) {
        return {
          ...own,
          title,
          rebuilt: true,
          warnings: [`Their own way ${isReturn ? 'home' : 'there'} couldn't be worked out just now.`],
        }
      }
      return { ...own, title, riderTotalMin: journeyTotal(own, car, isReturn), rebuilt: true }
    }),
  )
  // Same stops as the sketch run, so the car's route is the one already fetched.
  const plan = await buildCombined(provider, input, base, options, input.friends, departApprox, car.driverRoute)
  const byRider = new Map(options.map((o) => [o.friendId, o]))
  return {
    result: {
      direction: input.direction,
      base,
      departApprox,
      baseTollsUSD: base.tollsUSD ?? null,
      friendPlans: input.friends.map((f) => {
        const o = byRider.get(f.id)
        return { friendId: f.id, options: o ? [o] : [] }
      }),
    },
    plan,
  }
}

/*
 * The way home follows the way there. It used to be a second full search —
 * about half of every plan's Google calls — for an answer the way there had
 * already given: whoever parked at P+R Houghton gets dropped back at P+R
 * Houghton, whoever came to the driver's place goes home from it. It was also
 * where a failed lookup once sent three people home by bus without their cars.
 * Now each rider's way home is their way there, reversed, and the only thing
 * looked up is the car's own run through the drop-offs.
 */

/** One sentence for a way home, from the kind of way there it mirrors. */
function homeReason(o: TravelOption, input: DirectionInput): string {
  const d = voice(input.driverName)
  const at = o.meetingPoint?.name ?? 'the drop point'
  switch (o.kind) {
    case 'direct':
      return 'Dropped at their door.'
    case 'meet-drive':
      return `Dropped back at their car at ${at}.`
    case 'meet-transit':
      return `Dropped at ${at}, then transit home.`
    case 'meet-taxi':
      return `Dropped at ${at}, then a cab home.`
    case 'meet-driver':
      return o.bringsOwnCar
        ? `Back to ${d.whose} place, then they drive home.`
        : `Back to ${d.whose} place, then ${o.riderMode === 'transit' ? 'transit' : 'a cab'} home.`
    case 'own-car':
      return 'Drives their own car home.'
    case 'full-transit':
      return 'Transit home on their own.'
  }
}

/**
 * A way home whose own leg is an estimate from the way there: transit and cab
 * times move with the hour, so these are shown as roughly that long. Drive
 * times ignore traffic both ways, so they carry over as they are.
 */
export function roughHome(o: TravelOption): boolean {
  if (!o.mirrored) return false
  return (
    o.kind === 'meet-transit' ||
    o.kind === 'full-transit' ||
    o.kind === 'meet-taxi' ||
    (o.kind === 'meet-driver' && !o.bringsOwnCar)
  )
}

/**
 * A rider's way home, built from the way they came without a single lookup:
 * same kind, same spot, same mode, same car — so a car parked on the way there
 * is always the car they go home to. Their own leg takes the way there's
 * minutes (see `roughHome`), and their door-to-door total is filled in once the
 * car's run home is known.
 */
export function mirrorHome(pick: TravelOption, friend: Friend, input: DirectionInput, base: RouteResult): TravelOption {
  const d = decisionOf(pick)
  const { sketch: _, ...home } = sketchOf(friend, d, input)
  const o: TravelOption = {
    ...home,
    title: optionTitle(d.kind, {
      isReturn: true,
      driverName: input.driverName,
      drives: !!d.bringsOwnCar,
      riderMode: d.riderMode,
    }),
    friendMin: pick.friendMin,
    waitMin: 0,
    reason: '',
    warnings: [],
    riderTotalMin: pick.friendMin,
    mirrored: true,
  }
  if (pick.costUSD != null) o.costUSD = pick.costUSD
  if (o.meetingPoint && !travelsSeparately(o)) o.meetFraction = nearestFraction(base.path, o.meetingPoint.location)
  o.reason = homeReason(o, input)
  return o
}

/** Everyone's way home from their way there, and the picks that name them. */
export function mirrorAll(
  input: DirectionInput,
  base: RouteResult,
  departApprox: Date,
  picks: TravelOption[],
): { result: DirectionResult; sel: Record<string, string> } {
  const byRider = new Map<string, TravelOption>()
  for (const pick of picks) {
    const friend = input.friends.find((f) => f.id === pick.friendId)
    if (friend) byRider.set(friend.id, mirrorHome(pick, friend, input, base))
  }
  return {
    result: {
      direction: 'return',
      base,
      departApprox,
      baseTollsUSD: base.tollsUSD ?? null,
      // Everyone the plan is for keeps a place, in the planner's order; someone
      // with no way there (no seat, no way at all) has no way home either.
      friendPlans: input.friends.map((f) => {
        const o = byRider.get(f.id)
        return { friendId: f.id, options: o ? [o] : [] }
      }),
    },
    sel: Object.fromEntries([...byRider].map(([id, o]) => [id, o.id])),
  }
}

/** Each rider's door-to-door total home, now that the car's run home is known. */
export function withHomeTotals(ret: DirectionResult, car: CombinedPlan): DirectionResult {
  return {
    ...ret,
    friendPlans: ret.friendPlans.map((fp) => ({
      ...fp,
      options: fp.options.map((o) => ({ ...o, riderTotalMin: journeyTotal(o, car, true) })),
    })),
  }
}

/**
 * The way home for the whole car: everyone's way there, reversed, and the
 * car's route through their drop-offs. Costs the car's base route home and
 * one route through the stops.
 */
export async function planHome(
  provider: RoutingProvider,
  input: DirectionInput,
  picks: TravelOption[],
): Promise<{ result: DirectionResult; sel: Record<string, string>; plan: CombinedPlan }> {
  const { base, departApprox } = await baseRoute(provider, input)
  const { result, sel } = mirrorAll(input, base, departApprox, picks)
  const home = result.friendPlans.flatMap((fp) => fp.options.slice(0, 1))
  const plan = await buildCombined(provider, input, base, home, input.friends, departApprox)
  return { result: withHomeTotals(result, plan), sel, plan }
}

/**
 * A stored plan's way home, for one reader: the car's run through everyone's
 * drop-offs, with the reader's own way home mirrored from their rebuilt way
 * there — no lookup of its own. `decisions` are the way there's.
 */
export async function rebuildHome(
  provider: RoutingProvider,
  input: DirectionInput,
  decisions: Record<string, Decision>,
  readerId: string | null,
  readerOut?: TravelOption,
): Promise<Rebuilt> {
  const { base, departApprox } = await baseRoute(provider, input)
  const riders = input.friends.filter((f) => decisions[f.id])
  const chosen = riders.map((f) =>
    f.id === readerId && readerOut ? mirrorHome(readerOut, f, input, base) : sketchOf(f, decisions[f.id], input),
  )
  const plan = await buildCombined(provider, input, base, chosen, input.friends, departApprox)
  const mine = chosen.find((o) => o.friendId === readerId && o.mirrored)
  if (!mine) return { plan, chosen }
  const own = { ...mine, riderTotalMin: journeyTotal(mine, plan, true) }
  return { plan, chosen: chosen.map((o) => (o === mine ? own : o)), own }
}
