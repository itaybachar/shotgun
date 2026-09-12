import type { CombinedPlan, CostSettings, Direction, Friend, Place, TravelOption } from './types'
import type { PlanBundle, Selections } from './planBundle'
import type { RoutingProvider } from './providers/RoutingProvider'
import { buildCombined, planDirection, type DirectionInput, type DirectionResult } from './engine/optimizer'
import { reconcileReturn } from './engine/returnLeg'
import { fitSeats, type SeatFit } from './engine/seats'
import { addMinutes, zonedDateTime } from './engine/schedule'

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
  /** Who the car couldn't take, per direction — see engine/seats.ts. */
  fitOut: SeatFit
  fitRet?: SeatFit
}

function chosen(dirRes: DirectionResult, picks: Record<string, string>): TravelOption[] {
  return dirRes.friendPlans
    .map((fp) => fp.options.find((o) => o.id === picks[fp.friendId]))
    .filter((o): o is TravelOption => !!o)
}

/**
 * The whole planning sequence: both directions, each rider's best option, the
 * ride home re-gated against the ride out, and the car's route through the
 * picks. Shared by the planner and a carpool's organizer; the budget claim and
 * everything on screen stay with the caller.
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

  // The ride home is built for every outbound option, not just the
  // recommended one, so switching the pick is pure client-side re-gating.
  const outboundOptions: Record<string, TravelOption[]> = {}
  for (const fp of out.friendPlans) outboundOptions[fp.friendId] = fp.options

  let ret: DirectionResult | undefined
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
      outboundOptions,
      ...voice,
      ...car,
    }
    ret = await planDirection(provider, retInput, onProgress)
  }

  const selOut: Record<string, string> = {}
  out.friendPlans.forEach((fp) => {
    if (fp.options[0]) selOut[fp.friendId] = fp.options[0].id
  })
  // The ranking recommends each rider's best way in without knowing who else
  // wants a seat; the car decides that.
  const fitOut = fitSeats(out.friendPlans, selOut, outInput.seats, a.driverName)

  const selRet: Record<string, string> = {}
  ret?.friendPlans.forEach((fp) => {
    if (fp.options[0]) selRet[fp.friendId] = fp.options[0].id
  })
  let fitRet: SeatFit | undefined
  if (ret && retInput) {
    reconcileReturn(out, ret, selOut, selRet, outInput)
    fitRet = fitSeats(ret.friendPlans, selRet, retInput.seats, a.driverName)
  }

  onProgress?.('Assembling the master plan…')
  const outCombined = await buildCombined(provider, outInput, out.base, chosen(out, selOut), a.riders, out.departApprox)
  const retCombined =
    ret && retInput
      ? await buildCombined(provider, retInput, ret.base, chosen(ret, selRet), a.riders, ret.departApprox)
      : undefined

  return { venue, out, ret, outInput, retInput, selOut, selRet, outCombined, retCombined, fitOut, fitRet }
}

/** The picks, taken from a planned trip, in the order the engine offered them. */
export const picked = chosen

/**
 * A rider's pick changed. The new selections, with the ride home re-gated
 * against a new ride out, and which directions' car plans that touched.
 * Synchronous, so the pick can show before the car's route comes back.
 */
export function nextSelections(
  bundle: PlanBundle,
  sel: Selections,
  dir: Direction,
  friendId: string,
  optionId: string,
): { sel: Selections; dirty: Set<Direction> } {
  const next: Selections = { out: { ...sel.out }, ret: { ...sel.ret } }
  next[dir === 'outbound' ? 'out' : 'ret'][friendId] = optionId
  const dirty = new Set<Direction>([dir])
  const before = JSON.stringify(next.ret)
  const driverName = bundle.outInput.driverName
  // Seats are re-fitted both ways on every pick: leaving the car frees a seat
  // for someone else, and taking one closes the rest off.
  fitSeats(bundle.out.friendPlans, next.out, bundle.outInput.seats, driverName)
  if (dir === 'outbound' && bundle.ret && bundle.retInput) {
    reconcileReturn(bundle.out, bundle.ret, next.out, next.ret, bundle.outInput)
  }
  if (bundle.ret && bundle.retInput) {
    fitSeats(bundle.ret.friendPlans, next.ret, bundle.retInput.seats, driverName)
  }
  if (before !== JSON.stringify(next.ret)) dirty.add('return')
  return { sel: next, dirty }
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
