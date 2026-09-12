import type { FriendPlan, TravelOption } from '../types'
import { travelsSeparately } from './optimizer'
import { voice } from './voice'

/**
 * Seats are the one hard limit in a plan. Everything else the ranking weighs —
 * a longer detour, a slower ride — is a trade someone might accept; a fourth
 * rider in a three-seat car simply isn't happening.
 *
 * So this runs over the picks after the ranking rather than inside the option
 * builders: the engine still works out each rider's best way in, and this
 * decides who actually gets a seat. Whoever loses least by going their own way
 * is the one who moves — each move frees exactly one seat, and the loss is
 * measured in the same score the ranking already minimises.
 */
export interface SeatFit {
  /** Riders moved out of the car so the rest fit, smallest loss first. */
  moved: string[]
  /**
   * Riders left with no seat and no way of their own. One car can do nothing
   * more for them — this is the list a second car would take.
   */
  unseated: string[]
}

interface Seated {
  id: string
  /** The seat they currently hold. */
  pick: TravelOption
  /** Their cheapest way there without one, when they have any. */
  own?: TravelOption
  /** What giving the seat up costs them, in the ranking's own units. */
  cost: number
}

const byScore = (a: TravelOption, b: TravelOption) => a.totalScoreMin - b.totalScoreMin

/**
 * Fit the picks to the car. Mutates `sel` — a moved rider is switched to their
 * own way, and a rider who doesn't fit at all is left with nothing picked — and
 * marks the options a full car puts out of reach. Pure otherwise: no API calls,
 * so it can run on every change of pick.
 *
 * `seats` absent means the car is unlimited, which is what trips planned before
 * seats existed are.
 */
export function fitSeats(
  plans: FriendPlan[],
  sel: Record<string, string>,
  seats: number | undefined,
  driverName?: string,
): SeatFit {
  const fit: SeatFit = { moved: [], unseated: [] }
  // Cleared every pass: a seat that somebody else's change frees has to put the
  // options it locked out back within reach.
  for (const p of plans) for (const o of p.options) o.noSeatReason = undefined
  if (seats == null || !Number.isFinite(seats)) return fit

  const pickOf = (p: FriendPlan) => p.options.find((o) => o.id === sel[p.friendId])
  const seated: Seated[] = []
  for (const p of plans) {
    const pick = pickOf(p)
    if (!pick || travelsSeparately(pick)) continue
    const own = p.options.filter((o) => travelsSeparately(o) && !o.blockedReason).sort(byScore)[0]
    seated.push({
      id: p.friendId,
      pick,
      own,
      cost: own ? own.totalScoreMin - pick.totalScoreMin : Infinity,
    })
  }

  let over = seated.length - seats
  if (over > 0) {
    const order = [...seated].sort((a, b) => (a.cost === b.cost ? 0 : a.cost - b.cost))
    for (const r of order) {
      if (over <= 0) break
      if (!r.own) continue
      sel[r.id] = r.own.id
      fit.moved.push(r.id)
      over--
    }
    // Still over capacity: everyone left has no way of their own, so the seats
    // go to whoever the car collects most cheaply and the rest are named. That
    // is the best one car can do — a second one does better, which is the pod
    // model this list is built for.
    if (over > 0) {
      const stuck = order.filter((r) => !r.own).sort((a, b) => b.pick.totalScoreMin - a.pick.totalScoreMin)
      for (const r of stuck) {
        if (over <= 0) break
        delete sel[r.id]
        fit.unseated.push(r.id)
        over--
      }
    }
  }

  // With the car full the seat is gone for everyone outside it. Say so on the
  // options they can no longer take, the way the ride home says a car isn't
  // where it would need to be.
  const taken = seated.length - fit.moved.length - fit.unseated.length
  if (taken < seats) return fit
  const reason = `No seat in the car — ${voice(driverName).whose} car takes ${seats}.`
  for (const p of plans) {
    const pick = pickOf(p)
    if (pick && !travelsSeparately(pick)) continue
    for (const o of p.options) if (!travelsSeparately(o)) o.noSeatReason = reason
  }
  return fit
}
