import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CostSettings, Friend, TravelOption } from '../types'
import { DEMO_TRIPS, type DemoTrip } from '../demo'
import { countingProvider } from '../providers/counting'
import { MockProvider } from '../providers/mock'
import {
  buildCombined,
  planDirection,
  type DirectionInput,
  type DirectionResult,
} from './optimizer'
import { planHome } from './rebuild'
import { planCost } from './cost'

/*
 * What a whole plan asks the provider for, measured on the mock.
 *
 * Google's free allowance is per SKU per month, and a change that quietly adds
 * calls is how that ceiling drops without anyone noticing. The counter tallies
 * the calls the engine makes, not cache misses, so these figures are the
 * engine's appetite for a given trip. When one moves, the change that moved it
 * should say why, and the snapshot gets re-baselined on purpose.
 */

const SETTINGS: CostSettings = {
  mpg: 25,
  gasPricePerGallon: 3.2,
  taxiBase: 3,
  taxiPerMile: 2.5,
  taxiPerMinute: 0.6,
  pickupBufferMin: 3,
  driverWeight: 2.5,
  manualTollsUSD: 0,
}

function preset(label: string): DemoTrip {
  const trip = DEMO_TRIPS.find((t) => t.label.startsWith(label))
  if (!trip) throw new Error(`No preset starting "${label}"`)
  return trip
}

type Picks = Record<string, string>

const topPicks = (res: DirectionResult): Picks =>
  Object.fromEntries(
    res.friendPlans.filter((fp) => fp.options[0]).map((fp) => [fp.friendId, fp.options[0].id]),
  )

const chosen = (res: DirectionResult, picks: Picks) =>
  res.friendPlans
    .map((fp) => fp.options.find((o) => o.id === picks[fp.friendId]))
    .filter((o): o is TravelOption => !!o)

/** The sequence App.plan() runs, without the UI around it. */
async function planTrip(
  trip: DemoTrip,
  arriveBy: Date,
  returnDepart: Date | null,
  pickOut: (res: DirectionResult) => Picks = topPicks,
) {
  const provider = countingProvider(new MockProvider())
  const settings = { ...SETTINGS, ...trip.settings }
  const friends: Friend[] = trip.friends.map((f) => ({
    id: f.name.toLowerCase(),
    name: f.name,
    place: f.place,
    modes: { ...f.modes },
    loadMin: f.loadMin,
  }))
  const venue = await provider.arrivalPoint(trip.destination, 'dropoff')
  const outInput: DirectionInput = {
    direction: 'outbound',
    driverFrom: trip.origin,
    driverTo: venue,
    arriveBy,
    friends,
    settings,
    roundTrip: !!returnDepart,
  }
  const out = await planDirection(provider, outInput)
  const selOut = pickOut(out)

  const outPlan = await buildCombined(provider, outInput, out.base, chosen(out, selOut), friends, out.departApprox)
  // The way home follows the way there: the car's run home is all it looks up.
  if (returnDepart) {
    const retInput: DirectionInput = {
      direction: 'return',
      driverFrom: venue,
      driverTo: trip.origin,
      departAt: returnDepart,
      friends,
      settings,
      roundTrip: true,
    }
    await planHome(provider, retInput, chosen(out, selOut))
  }
  return { tally: provider.tally(), outPlan }
}

// Every trip below is in the future of this instant, so the engine takes the
// same traffic-aware branches it takes for a real upcoming trip.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-01T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

// Re-baselined 2026-09-14 when the way home stopped being a search of its own
// and began following the way there: every matrix element and rider route the
// ride home used to spend is gone, leaving the car's run home.
describe('what a plan spends', () => {
  it('Stevens Pass: three riders, three ways in, round trip', async () => {
    const { tally } = await planTrip(
      preset('Seattle → Stevens Pass'),
      new Date('2026-09-19T18:30:00Z'),
      new Date('2026-09-19T23:00:00Z'),
    )
    expect(tally).toMatchInlineSnapshot(`
      {
        "autocomplete": 0,
        "geocode": 0,
        "matrix": 6,
        "matrixElements": 36,
        "navPoints": 1,
        "placeDetails": 0,
        "places": 6,
        "placesAtmosphere": 6,
        "routeDriving": 9,
        "routeTransit": 9,
        "timeZone": 0,
        "tolls": 2,
      }
    `)
  })

  it('Xfinity Mobile Arena: three transit riders, round trip', async () => {
    const { tally } = await planTrip(
      preset('Tenafly → Xfinity'),
      new Date('2026-10-03T23:00:00Z'),
      new Date('2026-10-04T03:00:00Z'),
    )
    expect(tally).toMatchInlineSnapshot(`
      {
        "autocomplete": 0,
        "geocode": 0,
        "matrix": 3,
        "matrixElements": 15,
        "navPoints": 1,
        "placeDetails": 0,
        "places": 0,
        "placesAtmosphere": 0,
        "routeDriving": 11,
        "routeTransit": 9,
        "timeZone": 0,
        "tolls": 4,
      }
    `)
  })

  it('Mountain Creek: one rider with every mode off, round trip', async () => {
    const { tally } = await planTrip(
      preset('Tenafly → Mountain Creek'),
      new Date('2026-09-26T13:00:00Z'),
      new Date('2026-09-26T20:00:00Z'),
    )
    expect(tally).toMatchInlineSnapshot(`
      {
        "autocomplete": 0,
        "geocode": 0,
        "matrix": 1,
        "matrixElements": 5,
        "navPoints": 1,
        "placeDetails": 0,
        "places": 0,
        "placesAtmosphere": 0,
        "routeDriving": 8,
        "routeTransit": 3,
        "timeZone": 0,
        "tolls": 4,
      }
    `)
  })
})

// The site-wide budget refuses work up front from these estimates, so they
// must never come in under what the engine really asks Google for.
describe('what the budget expects a plan to spend', () => {
  it('never counts less than any preset really spends', async () => {
    for (const trip of DEMO_TRIPS) {
      const back = trip.roundTrip === false ? null : new Date('2026-10-04T02:00:00Z')
      const { tally } = await planTrip(trip, new Date('2026-10-03T18:00:00Z'), back)
      const estimate = planCost(trip.friends.map((f) => ({ ...f.modes })), { roundTrip: !!back })
      expect(estimate.elements, trip.label).toBeGreaterThanOrEqual(tally.matrixElements)
      expect(estimate.routes, trip.label).toBeGreaterThanOrEqual(tally.routeDriving + tally.routeTransit)
      expect(estimate.nearby, trip.label).toBeGreaterThanOrEqual(tally.places)
    }
  })

  it('counts matrix elements exactly when every lookup has something to find', async () => {
    const trip = preset('Seattle → Stevens Pass')
    const { tally } = await planTrip(trip, new Date('2026-09-19T18:30:00Z'), new Date('2026-09-19T23:00:00Z'))
    expect(planCost(trip.friends.map((f) => ({ ...f.modes })), { roundTrip: true }).elements).toBe(tally.matrixElements)
  })
})

describe('waypoint order', () => {
  // N6: the riders are listed out of geographic sequence on purpose. A correct
  // plan still collects them in the order the road meets them.
  it('collects scrambled riders Fort Lee, Newark, Cherry Hill', async () => {
    const doorPickups = (res: DirectionResult): Picks =>
      Object.fromEntries(res.friendPlans.map((fp) => [fp.friendId, `${fp.friendId}:direct`]))
    const { outPlan } = await planTrip(
      preset('Tenafly → Xfinity'),
      new Date('2026-10-03T23:00:00Z'),
      null,
      doorPickups,
    )
    expect(outPlan.stops.map((s) => s.friendId)).toEqual(['eitan', 'esha', 'mitch'])
  })
})
