import type { CostSettings, Place } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { SHARE_TOLERANCE_FLOOR_MIN, SHARE_TOLERANCE_FRACTION } from './optimizer'

/*
 * Who should drive.
 *
 * Planning once per candidate answers it exactly and multiplies the Google
 * bill by the size of the group, so this screens everyone first and the full
 * planner runs on the one or two that survive.
 *
 * The screen is one untimed driving matrix over everyone's starts and the
 * destination — five people is 30 elements on the Essentials tier, against
 * roughly forty calls for a single full plan. From it every candidate gets an
 * estimated group score in the app's own terms: their own driving weighted by
 * `driverWeight`, plus what each rider spends getting there by the best of the
 * three ways in — their own way, coming to the driver, or a door pickup.
 *
 * All three have to be here, and so does the ranking's preference for sharing.
 * Without them the screen quietly collapses: where everyone owns a car, a door
 * pickup always costs the driver a detour while the rider's own drive is the
 * same whoever drives, so nobody is ever collected, the rider term is a
 * constant, and the ranking reduces to "whose own drive is shortest". That is
 * not what the planner then decides — it fills a car at whoever's place the
 * others converge on — and a screen that disagrees with the planner is worth
 * less than no screen at all.
 */

/** Everyone the screen considers — `Person` fits this shape. */
export interface Traveller {
  id: string
  name: string
  start: Place | null
  canDrive: boolean
  /** Passenger seats in their car. Only meaningful when `canDrive`. */
  seats: number
  modes: { transit: boolean; taxi: boolean }
}

export interface Screened {
  id: string
  name: string
  /** The ranking's score if they drive — weighted driver minutes plus rider minutes. */
  score: number
  /** Their own time behind the wheel, the whole trip. */
  driverMin: number
  /** Everyone's minutes on the road, theirs included. */
  groupMin: number
  /** False when the riders who have no way of their own wouldn't fit in their car. */
  fits: boolean
}

/**
 * How much longer a rider's own way takes than the same trip by car. Transit
 * is the app's own rule of thumb rather than a lookup: a transit matrix is a
 * second call on a second SKU, and the figure barely moves the ranking — a
 * rider's own way costs the same whoever drives, so it only decides *whether*
 * collecting them is worth it, never *who* should. The full plan, which runs
 * next, uses real transit times.
 */
const TRANSIT_FACTOR = 2
/** A cab drives the same roads; the extra is waiting for it to turn up. */
const CAB_FACTOR = 1.15

/** One way a rider gets there: what it adds to the driver, and their own minutes. */
interface Way {
  driver: number
  rider: number
}

/** A rider who can't drive, bus or cab has to be collected by somebody. */
function mustRide(p: Traveller): boolean {
  return !p.canDrive && !p.modes.transit && !p.modes.taxi
}

function ownWayFactor(p: Traveller): number {
  if (p.canDrive) return 1
  if (p.modes.taxi) return CAB_FACTOR
  if (p.modes.transit) return TRANSIT_FACTOR
  return Infinity
}

/**
 * Every candidate driver, best first. Candidates are whoever can drive and has
 * said where they're starting; a group with one of those needs no matrix and
 * gets none.
 */
export async function screenDrivers(
  provider: RoutingProvider,
  people: Traveller[],
  destination: Place,
  settings: CostSettings,
  roundTrip: boolean,
): Promise<Screened[]> {
  const going = people.filter((p) => p.start)
  const candidates = going.filter((p) => p.canDrive)
  if (candidates.length === 0) return []
  const legs = roundTrip ? 2 : 1
  if (candidates.length === 1) {
    // Nothing to choose between, so nothing to ask Google about. Whether their
    // car holds everyone is still worth knowing, and costs nothing to answer.
    const only = candidates[0]
    const riders = going.filter((p) => p.id !== only.id)
    return [
      {
        id: only.id,
        name: only.name,
        // Nothing was measured, and nothing needed to be: the figures on the
        // answer come from the plan that follows.
        score: 0,
        driverMin: 0,
        groupMin: 0,
        fits: riders.filter(mustRide).length <= only.seats,
      },
    ]
  }

  // Rows are everyone's starts — a rider's own drive is as much a part of the
  // estimate as a candidate's — and the last column is the destination.
  const starts = going.map((p) => p.start!.location)
  const m = await provider.matrix(starts, [...starts, destination.location], { mode: 'driving' })
  const at = (from: number, to: number) => m[from]?.[to]?.durationMin ?? 0
  const dest = going.length
  const owned = going.map((p, i) => at(i, dest) * ownWayFactor(p))

  const screened = going.map((c, ci) => {
    if (!c.canDrive) return null
    const alone = at(ci, dest)
    let driverMin = alone
    let riderMin = 0
    for (let ri = 0; ri < going.length; ri++) {
      if (ri === ci) continue
      const toDest = at(ri, dest)
      // What the driver adds by collecting them at the door, if they were the
      // only stop. Several riders' detours overlap, so this overstates a full
      // car — equally for every candidate, which is what matters here.
      const detour = Math.max(0, at(ci, ri) + toDest - alone)
      const own = owned[ri]
      const ways: Way[] = [
        { driver: 0, rider: own },
        // They come to the driver and ride from there: the driver doesn't move
        // for it, and this is the shape a carload of car owners actually takes.
        { driver: 0, rider: at(ri, ci) * ownWayFactor(going[ri]) + alone },
        { driver: detour, rider: toDest },
      ]
      const cost = (w: Way) => w.driver * settings.driverWeight + w.rider
      let best = ways.reduce((a, b) => (cost(a) <= cost(b) ? a : b))
      // The ranking promotes sharing when going alone wins by little
      // (preferSharingWhenItsClose), on the same tolerance. The screen has to
      // agree with it, or it ranks a group of car owners on nothing at all.
      if (best === ways[0] && Number.isFinite(own)) {
        const tolerance = Math.max(SHARE_TOLERANCE_FLOOR_MIN, SHARE_TOLERANCE_FRACTION * own)
        const ceiling = Math.min(tolerance, own)
        const shared = ways.slice(1).filter((w) => w.rider - own <= tolerance && w.driver <= ceiling)
        if (shared.length) best = shared.reduce((a, b) => (cost(a) <= cost(b) ? a : b))
      }
      driverMin += best.driver
      riderMin += best.rider
    }
    const riders = going.filter((p) => p.id !== c.id)
    return {
      id: c.id,
      name: c.name,
      score: (driverMin * settings.driverWeight + riderMin) * legs,
      driverMin: driverMin * legs,
      groupMin: (driverMin + riderMin) * legs,
      fits: riders.filter(mustRide).length <= c.seats,
    }
  })

  // Whoever can't take the people who have no other way isn't an answer at all,
  // however short their own drive is.
  return screened
    .filter((s): s is Screened => !!s)
    .sort((a, b) => (a.fits === b.fits ? a.score - b.score : a.fits ? -1 : 1))
}

/**
 * How close two candidates have to be before the screen stops being able to
 * tell them apart — and the full planner is asked about both. The screen's
 * detours are per-rider and its transit times are a rule of thumb, so ten
 * percent is inside its own error.
 */
export const CLOSE_ENOUGH = 0.1

/** Is the runner-up close enough to the leader to be worth planning properly? */
export function worthPlanning(leader: Screened, runnerUp: Screened | undefined): boolean {
  if (!runnerUp || !runnerUp.fits || !leader.fits) return false
  if (leader.score <= 0) return false
  return (runnerUp.score - leader.score) / leader.score <= CLOSE_ENOUGH
}
