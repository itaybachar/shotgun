import type { FriendModes } from '../types'

/*
 * What Shotgun asks Google for, counted the way Google caps it per day:
 * matrix elements, route requests (driving and transit count alike) and
 * Nearby Search requests. Those three are what a plan spends by the dozen.
 * Autocomplete, place details, map loads and time zones follow page views and
 * sit far under their caps, so nothing here counts them.
 *
 * Every figure is an upper bound read off the engine's own calls, so the
 * site-wide counter (worker/PlanBudget.ts) says "full" before Google does —
 * a plan refused up front beats one whose lookups start failing halfway.
 * spend.test.ts holds these to the calls every preset really makes.
 */

export interface Units {
  elements: number
  routes: number
  nearby: number
}

export const UNIT_NAMES: readonly (keyof Units)[] = ['elements', 'routes', 'nearby']

export const NO_UNITS: Units = { elements: 0, routes: 0, nearby: 0 }

export function addUnits(a: Units, b: Units): Units {
  return { elements: a.elements + b.elements, routes: a.routes + b.routes, nearby: a.nearby + b.nearby }
}

/** Where along the driver's route meetups are looked for (optimizer.ts `SAMPLE_FRACTIONS`). */
const SAMPLES = 5

/** What the counter assumes when it can't trust what a page says about someone. */
export const ALL_MODES: FriendModes = { drive: true, transit: true, taxi: true }

/**
 * One rider's ways there, at most (optimizer.ts `planFriend`): a route for the
 * door pickup; a drive matrix to every sample point plus the driver's place and
 * the far end, a parking search and detour, the driver's own block checked for
 * parking, and a cab meetup search and detour; the transit baseline, a transit
 * matrix over the samples, the meetup's own route and the driver's detour to
 * it, and transit to the driver's place.
 */
export function riderCost(modes: FriendModes = ALL_MODES): Units {
  const driveMatrix = modes.drive || modes.taxi
  return {
    elements: (driveMatrix ? SAMPLES + 2 : 0) + (modes.transit ? SAMPLES : 0),
    routes: 1 + (modes.drive ? 1 : 0) + (modes.taxi ? 1 : 0) + (modes.transit ? 4 : 0),
    nearby: (modes.drive ? 2 : 0) + (modes.taxi ? 1 : 0),
  }
}

/** The car's own routes: its base route with the timed re-ask, and its run through the stops — each way. */
function carRoutes(roundTrip: boolean): number {
  return roundTrip ? 6 : 3
}

/**
 * A whole plan: every rider's ways there, the car out and home (the way home
 * follows the way there, so it looks nothing up per rider), and — when Shotgun
 * picks the driver — its screen of everyone's starts against everyone's starts
 * and the destination.
 */
export function planCost(riders: FriendModes[], opts: { roundTrip: boolean; screen?: number }): Units {
  let total: Units = { elements: 0, routes: carRoutes(opts.roundTrip), nearby: 0 }
  for (const modes of riders) total = addUnits(total, riderCost(modes))
  const screen = opts.screen ?? 0
  if (screen > 1) total = addUnits(total, { elements: screen * (screen + 1), routes: 0, nearby: 0 })
  return total
}

/** One rider working out their own ways there: the car's base route, and theirs. */
export function optionsCost(modes: FriendModes = ALL_MODES): Units {
  return addUnits({ elements: 0, routes: 3, nearby: 0 }, riderCost(modes))
}

/**
 * A saved plan's times worked out again (engine/rebuild.ts): the car's routes
 * each way, and one route per rider whose own leg there is looked up —
 * everyone's for the organizer's page, just their own for a member's.
 */
export function rebuildCost(legs: number, roundTrip: boolean): Units {
  return { elements: 0, routes: carRoutes(roundTrip) + Math.max(0, legs), nearby: 0 }
}
