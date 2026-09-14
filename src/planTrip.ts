import type { CombinedPlan, CostSettings, Direction, Friend, Place, TravelOption } from './types'
import { planInput, type Person } from './people'
import type { PlanBundle, Selections } from './planBundle'
import type { RoutingProvider } from './providers/RoutingProvider'
import { buildCombined, planDirection, type DirectionInput, type DirectionResult } from './engine/optimizer'
import { fitSeats, type SeatFit } from './engine/seats'
import { matchesDecision, mirrorAll, planHome, withHomeTotals, type VoteChoice } from './engine/rebuild'
import { screenDrivers, worthPlanning, type Screened } from './engine/whoDrives'
import { addMinutes, minutesBetween, zonedDateTime } from './engine/schedule'

/**
 * The trip's two anchors as instants. Times are the destination's wall clock,
 * so `tz` is the destination's zone (null falls back to this device's).
 */
export function tripTimes(
  t: { eventDate: string; arriveBy: string; roundTrip: boolean; returnDate: string; returnAt: string },
  tz: string | null,
): { ok: true; arrive: Date; returnDepart: Date | null } | { ok: false; error: string } {
  const arrive = zonedDateTime(t.eventDate, t.arriveBy, tz)
  if (Number.isNaN(arrive.getTime())) return { ok: false, error: 'Pick a date and an arrival time.' }
  if (!t.roundTrip) return { ok: true, arrive, returnDepart: null }
  let returnDepart = zonedDateTime(t.returnDate || t.eventDate, t.returnAt, tz)
  // same-day "heading home at 1 AM" means the morning after the show
  if (returnDepart <= arrive && !t.returnDate) returnDepart = addMinutes(returnDepart, 24 * 60)
  if (returnDepart <= arrive) {
    return { ok: false, error: 'The return trip has to leave after you arrive — check the return date.' }
  }
  return { ok: true, arrive, returnDepart }
}

export interface PlanArgs {
  origin: Place
  destination: Place
  /** Riders with a starting point; anyone without one isn't planned for. */
  riders: Friend[]
  arrive: Date
  returnDepart: Date | null
  settings: CostSettings
  /** Who drives, when it isn't whoever is reading — see voice.ts. */
  driverName?: string
  /** Passenger seats in the driver's car; absent means unlimited. */
  seats?: number
  /**
   * Riders' votes, by id: each one that can happen becomes that rider's pick
   * instead of the engine's. Only meaningful for the driver they were cast
   * around — the carpool clears them when the driver changes.
   */
  votes?: Record<string, VoteChoice>
  /**
   * The saved plan's own picks, when the organizer plans again only to see every
   * option: each one that can still happen stays the pick. They win over votes,
   * since the organizer already had the last word on those.
   */
  picks?: Record<string, VoteChoice>
}

export interface PlannedTrip {
  venue: Place
  out: DirectionResult
  ret?: DirectionResult
  outInput: DirectionInput
  retInput?: DirectionInput
  selOut: Record<string, string>
  selRet: Record<string, string>
  outCombined: CombinedPlan
  retCombined?: CombinedPlan
  /** Who the car couldn't take — see engine/seats.ts. The way home carries the same people. */
  fitOut: SeatFit
}

/**
 * A rider's vote becomes their pick when the option exists. Only the way there
 * is voted on — the way home follows it. A full car is left to fitSeats, which
 * runs after this and weighs everyone the same way it always does — the
 * organizer still has the last word.
 */
function chooseVoted(
  dir: DirectionResult,
  sel: Record<string, string>,
  votes: Record<string, VoteChoice> | undefined,
): void {
  if (!votes) return
  for (const fp of dir.friendPlans) {
    const d = votes[fp.friendId]?.out
    const o = d && fp.options.find((x) => matchesDecision(x, d))
    if (o) sel[fp.friendId] = o.id
  }
}

function chosen(dirRes: DirectionResult, picks: Record<string, string>): TravelOption[] {
  return dirRes.friendPlans
    .map((fp) => fp.options.find((o) => o.id === picks[fp.friendId]))
    .filter((o): o is TravelOption => !!o)
}

/**
 * The whole planning sequence: every way there, each rider's best one, the car's
 * route through the picks, and the way home following them. Shared by the
 * planner and a carpool's organizer; the budget claim and everything on screen
 * stay with the caller.
 */
export async function runPlan(
  provider: RoutingProvider,
  a: PlanArgs,
  onProgress?: (msg: string) => void,
): Promise<PlannedTrip> {
  await provider.ready()
  // A venue geocodes to the middle of its footprint, which for a stadium or
  // an airport can be somewhere no car can stop. Snap it to a real drop-off
  // point once, and plan both legs against that. Cached per place, so
  // re-planning the same trip costs nothing.
  const venue = await provider.arrivalPoint(a.destination, 'dropoff')
  const voice = a.driverName ? { driverName: a.driverName } : {}
  const car = a.seats != null ? { seats: a.seats } : {}
  const outInput: DirectionInput = {
    direction: 'outbound',
    driverFrom: a.origin,
    driverTo: venue,
    arriveBy: a.arrive,
    friends: a.riders,
    settings: a.settings,
    roundTrip: !!a.returnDepart,
    ...voice,
    ...car,
  }
  const out = await planDirection(provider, outInput, onProgress)

  const selOut: Record<string, string> = {}
  out.friendPlans.forEach((fp) => {
    if (fp.options[0]) selOut[fp.friendId] = fp.options[0].id
  })
  // The riders' own votes come first; then the car decides who fits, since
  // the ranking recommended each way in without knowing who else wants a seat.
  chooseVoted(out, selOut, a.votes)
  chooseVoted(out, selOut, a.picks)
  const fitOut = fitSeats(out.friendPlans, selOut, outInput.seats, a.driverName)

  onProgress?.('Assembling the master plan…')
  const outCombined = await buildCombined(provider, outInput, out.base, chosen(out, selOut), a.riders, out.departApprox)

  // Everyone goes home the way they came; the car's run through the drop-offs
  // is the only thing the way home looks up.
  let home: Awaited<ReturnType<typeof planHome>> | undefined
  let retInput: DirectionInput | undefined
  if (a.returnDepart) {
    retInput = {
      direction: 'return',
      driverFrom: venue,
      driverTo: a.origin,
      departAt: a.returnDepart,
      friends: a.riders,
      settings: a.settings,
      roundTrip: true,
      ...voice,
      ...car,
    }
    home = await planHome(provider, retInput, chosen(out, selOut))
  }

  return {
    venue,
    out,
    ret: home?.result,
    outInput,
    retInput,
    selOut,
    selRet: home?.sel ?? {},
    outCombined,
    retCombined: home?.plan,
    fitOut,
  }
}

/** The picks, taken from a planned trip, in the order the engine offered them. */
export const picked = chosen

/** One rider's lookups that failed in one direction. */
export interface RiderFailure {
  friendId: string
  name: string
  direction: Direction
  failures: string[]
}

/**
 * Every lookup that didn't come back, rider by rider, both ways. A plan with
 * any of these is missing options it should have had — and the picks may have
 * fallen back to something no one would choose — so it isn't handed to the
 * group without someone saying so.
 */
export function failuresOf(p: { out: DirectionResult; ret?: DirectionResult; friends: Friend[] }): RiderFailure[] {
  const name = (id: string) => p.friends.find((f) => f.id === id)?.name ?? 'Someone'
  const of = (dir: DirectionResult | undefined, direction: Direction): RiderFailure[] =>
    (dir?.friendPlans ?? [])
      .filter((fp) => fp.failures?.length)
      .map((fp) => ({ friendId: fp.friendId, name: name(fp.friendId), direction, failures: fp.failures ?? [] }))
  return [...of(p.out, 'outbound'), ...of(p.ret, 'return')]
}

/**
 * A rider's way there changed. The new selections — seats re-fitted, since
 * leaving the car frees a seat for someone else and taking one closes the rest
 * off — the way home following the new picks, and which directions' car plans
 * that touched. Synchronous, so the pick shows before the car's route comes
 * back. The way home has nothing to pick: it only ever follows.
 */
export function nextSelections(
  bundle: PlanBundle,
  sel: Selections,
  dir: Direction,
  friendId: string,
  optionId: string,
): { bundle: PlanBundle; sel: Selections; dirty: Set<Direction> } {
  if (dir === 'return') return { bundle, sel, dirty: new Set() }
  const out = { ...sel.out, [friendId]: optionId }
  fitSeats(bundle.out.friendPlans, out, bundle.outInput.seats, bundle.outInput.driverName)
  if (!bundle.ret || !bundle.retInput) return { bundle, sel: { out, ret: sel.ret }, dirty: new Set(['outbound']) }
  const home = mirrorAll(bundle.retInput, bundle.ret.base, bundle.ret.departApprox, chosen(bundle.out, out))
  return {
    bundle: { ...bundle, ret: home.result },
    sel: { out, ret: home.sel },
    dirty: new Set(['outbound', 'return']),
  }
}

/** The car's plan again for the directions a pick touched. */
export async function combinedFor(
  provider: RoutingProvider,
  bundle: PlanBundle,
  sel: Selections,
  dirty: Set<Direction>,
): Promise<{ out?: CombinedPlan; ret?: CombinedPlan }> {
  const patch: { out?: CombinedPlan; ret?: CombinedPlan } = {}
  if (dirty.has('outbound')) {
    patch.out = await buildCombined(provider, bundle.outInput, bundle.out.base, chosen(bundle.out, sel.out), bundle.friends, bundle.out.departApprox)
  }
  if (dirty.has('return') && bundle.ret && bundle.retInput) {
    patch.ret = await buildCombined(provider, bundle.retInput, bundle.ret.base, chosen(bundle.ret, sel.ret), bundle.friends, bundle.ret.departApprox)
  }
  return patch
}

/** A bundle whose riders' totals home match a new run home. */
export function withHomeFrom(bundle: PlanBundle, patch: { ret?: CombinedPlan }): PlanBundle {
  return patch.ret && bundle.ret ? { ...bundle, ret: withHomeTotals(bundle.ret, patch.ret) } : bundle
}

/**
 * What a whole plan costs the group, in the terms the ranking already uses:
 * the driver's own time weighted by `driverWeight`, plus every rider's journey
 * door to door. Taken from the finished plan — the car's real departure and
 * arrival, and the riders' own totals — never from summed per-card detours,
 * which overlap and don't add up.
 */
export function groupScore(
  p: PlannedTrip,
  s: CostSettings,
): { driverMin: number; riderMin: number; groupMin: number; score: number } {
  const leg = (c?: CombinedPlan) => (c ? minutesBetween(c.depart, c.arrive) : 0)
  const driverMin = leg(p.outCombined) + leg(p.retCombined)
  const ride = (dir: DirectionResult | undefined, sel: Record<string, string>) =>
    dir ? picked(dir, sel).reduce((sum, o) => sum + o.riderTotalMin, 0) : 0
  const riderMin = ride(p.out, p.selOut) + ride(p.ret, p.selRet)
  return {
    driverMin,
    riderMin,
    groupMin: driverMin + riderMin,
    score: driverMin * s.driverWeight + riderMin,
  }
}

export interface BestDriverArgs {
  /** Everyone coming, driver included — whoever can drive is a candidate. */
  people: Person[]
  destination: Place
  arrive: Date
  returnDepart: Date | null
  settings: CostSettings
  /** Whose browser this is: the plan says "you" only when they end up driving. */
  meId?: string
  /** Riders' votes, and the driver they were cast around; applied only to that driver's plan. */
  votes?: Record<string, VoteChoice>
  votesDriverId?: string
}

export interface DriverAnswer {
  driverId: string
  driverName: string
  /** The winner's own time behind the wheel, and everyone's on the road. */
  driverMin: number
  groupMin: number
  runnerUp?: { id: string; name: string; driverMin: number; groupMin: number }
  /** True when the runner-up's figures come from a full plan rather than the screen. */
  exact: boolean
  /** Every candidate the screen weighed, best first. */
  screened: Screened[]
}

/**
 * Work out who should drive, then plan their trip. The screen ranks every
 * candidate off one matrix; the leader is planned in full, and the runner-up
 * too when the screen can't separate them — then the two are compared on their
 * real joint figures rather than the estimate.
 *
 * `canSpendMore` gates that second plan, since it costs as much as the first.
 * Absent, or answering true, plans it; answering false leaves the runner-up as
 * the estimate it already is.
 */
export async function planBestDriver(
  provider: RoutingProvider,
  a: BestDriverArgs,
  onProgress?: (msg: string) => void,
  canSpendMore?: () => Promise<boolean>,
): Promise<{ planned: PlannedTrip; answer: DriverAnswer }> {
  await provider.ready()
  onProgress?.('Working out who should drive…')
  const screened = await screenDrivers(provider, a.people, a.destination, a.settings, !!a.returnDepart)
  const leader = screened[0]
  if (!leader) throw new Error('Nobody here can drive — tick "can drive" on whoever has a car.')

  const runFor = async (id: string) => {
    const { origin, friends, seats } = planInput(a.people, id)
    if (!origin) throw new Error('Whoever drives has to say where they start.')
    const name = a.people.find((p) => p.id === id)?.name.trim()
    const driverName = id === a.meId || !name ? undefined : name
    return runPlan(
      provider,
      {
        origin,
        destination: a.destination,
        riders: friends.filter((f) => f.place),
        arrive: a.arrive,
        returnDepart: a.returnDepart,
        settings: a.settings,
        seats,
        ...(driverName ? { driverName } : {}),
        ...(a.votes && id === a.votesDriverId ? { votes: a.votes } : {}),
      },
      onProgress,
    )
  }
  const nameOf = (id: string) => a.people.find((p) => p.id === id)?.name.trim() || 'They'

  let planned = await runFor(leader.id)
  let best = { id: leader.id, ...groupScore(planned, a.settings) }
  const next = screened[1]
  let other: { id: string; driverMin: number; groupMin: number } | undefined = next
    ? { id: next.id, driverMin: next.driverMin, groupMin: next.groupMin }
    : undefined
  let exact = false

  if (worthPlanning(leader, next) && (!canSpendMore || (await canSpendMore()))) {
    onProgress?.(`Close call — planning ${nameOf(next!.id)}'s trip too…`)
    const alt = await runFor(next!.id)
    const altScore = { id: next!.id, ...groupScore(alt, a.settings) }
    exact = true
    if (altScore.score < best.score) {
      other = { id: best.id, driverMin: best.driverMin, groupMin: best.groupMin }
      planned = alt
      best = altScore
    } else {
      other = { id: altScore.id, driverMin: altScore.driverMin, groupMin: altScore.groupMin }
    }
  }

  return {
    planned,
    answer: {
      driverId: best.id,
      driverName: nameOf(best.id),
      driverMin: best.driverMin,
      groupMin: best.groupMin,
      ...(other ? { runnerUp: { ...other, name: nameOf(other.id) } } : {}),
      exact,
      screened,
    },
  }
}
