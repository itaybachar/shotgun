import type { Place, RiderOutcome, TravelOption } from '../types'
import {
  outcomeOf,
  tripEnds,
  type DirectionInput,
  type DirectionResult,
  type TripEnds,
} from './optimizer'
import { voice } from './voice'

/** Same spot on the ground, allowing for geocoding jitter. */
function sameSpot(a?: Place | null, b?: Place | null): boolean {
  if (!a || !b) return false
  return (
    Math.abs(a.location.lat - b.location.lat) < 0.0006 &&
    Math.abs(a.location.lng - b.location.lng) < 0.0006
  )
}

/** Where their car is, phrased to drop into a sentence. */
function carWhere(p: Place, trip: TripEnds): string {
  if (sameSpot(p, trip.driverHome)) return `at ${voice(trip.driverName).whose} place`
  return p.name.startsWith('near ') ? p.name : `at ${p.name}`
}

/** Tier 1 — this ride home simply cannot happen after that ride out. */
export function blockedBy(
  o: TravelOption,
  oc: RiderOutcome,
  name: string,
  trip: TripEnds,
): string | undefined {
  if (o.kind === 'meet-drive') {
    if (!oc.carAt) return `${name} has no car parked out here.`
    if (!sameSpot(oc.carAt, o.meetingPoint)) {
      return `${name}'s car is ${carWhere(oc.carAt, trip)}, not here.`
    }
    return undefined
  }
  if (o.kind === 'meet-driver' && o.bringsOwnCar && !sameSpot(oc.carAt, trip.driverHome)) {
    return `${name}'s car isn't ${carWhere(trip.driverHome, trip)} — there'd be nothing to drive off in.`
  }
  if (o.kind === 'own-car' && !sameSpot(oc.carAt, trip.destination)) {
    // "didn't bring their own car" reads as false when it's parked at the
    // driver's house — which the card directly above often says. Name where it is.
    return oc.carAt
      ? `${name}'s car is ${carWhere(oc.carAt, trip)}, not at ${trip.destination.name}.`
      : `${name} didn't drive here, so there's no car to drive home.`
  }
  return undefined
}

/**
 * Tier 2 — perfectly possible, but it walks away from a vehicle. Itay's rule:
 * taking transit home while your car sits with the driver isn't impossible,
 * it's just daft. Selectable, never the default.
 */
export function strandedBy(
  o: TravelOption,
  oc: RiderOutcome,
  name: string,
  trip: TripEnds,
): string | undefined {
  if (!oc.carAt) return undefined
  const recovers =
    (o.kind === 'meet-drive' && sameSpot(o.meetingPoint, oc.carAt)) ||
    (o.kind === 'meet-driver' && !!o.bringsOwnCar) ||
    o.kind === 'own-car'
  if (recovers) return undefined
  return `${name}'s car stays ${carWhere(oc.carAt, trip)} — someone has to go back for it.`
}

/** Tier 3 — the ride home that undoes the ride out. */
export function mirrorOf(
  outOpt: TravelOption,
  legal: TravelOption[],
  oc: RiderOutcome,
): TravelOption | undefined {
  switch (outOpt.kind) {
    case 'meet-drive':
      return legal.find((o) => o.kind === 'meet-drive' && sameSpot(o.meetingPoint, oc.carAt))
    case 'meet-driver':
      return (
        legal.find((o) => o.kind === 'meet-driver' && !!o.bringsOwnCar === !!outOpt.bringsOwnCar) ??
        legal.find((o) => o.kind === 'meet-driver')
      )
    default:
      return legal.find((o) => o.kind === outOpt.kind)
  }
}

/**
 * Re-gate the ride home against the outbound choice actually selected, and
 * default it to whatever mirrors that choice. Impossible options keep their
 * place in the list but are disabled with the reason in plain words, and they
 * unblock the moment the outbound pick changes. Pure client-side: every
 * variant was already generated, so this costs no API calls.
 */
export function reconcileReturn(
  out: Pick<DirectionResult, 'friendPlans'>,
  ret: Pick<DirectionResult, 'friendPlans'>,
  selOut: Record<string, string>,
  selRet: Record<string, string>,
  outInput: DirectionInput,
) {
  const trip = tripEnds(outInput)
  const byScore = (a: TravelOption, b: TravelOption) => a.totalScoreMin - b.totalScoreMin

  for (const fp of out.friendPlans) {
    const outOpt = fp.options.find((o) => o.id === selOut[fp.friendId])
    const retPlan = ret.friendPlans.find((r) => r.friendId === fp.friendId)
    if (!retPlan || !outOpt) continue
    const oc = outcomeOf(outOpt, trip)
    const name = outInput.friends.find((f) => f.id === fp.friendId)?.name ?? 'They'

    for (const o of retPlan.options) {
      o.blockedReason = blockedBy(o, oc, name, trip)
      o.strandsReason = o.blockedReason ? undefined : strandedBy(o, oc, name, trip)
    }

    const legal = retPlan.options.filter((o) => !o.blockedReason)
    const pick =
      mirrorOf(outOpt, legal, oc) ??
      legal.filter((o) => !o.strandsReason).sort(byScore)[0] ??
      [...legal].sort(byScore)[0]
    if (pick) selRet[fp.friendId] = pick.id
  }
}
