import { describe, expect, it } from 'vitest'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import type { RouteRequest, RoutingProvider } from '../providers/RoutingProvider'
import type { CombinedPlan, CostSettings, Friend, TravelOption } from '../types'
import { buildCombined, optionTitle, planDirection, type DirectionInput, type DirectionResult } from './optimizer'
import { decisionOf, planHome, rebuildDirection, rebuildEveryone, rebuildHome, type Decision } from './rebuild'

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

/** The whole plan the organizer's browser makes, on the mock. */
async function organizerPlan(label: string) {
  const trip = DEMO_TRIPS.find((t) => t.label.startsWith(label))!
  const provider: RoutingProvider = new MockProvider()
  const friends: Friend[] = trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } }))
  const venue = await provider.arrivalPoint(trip.destination, 'dropoff')
  const common = { friends, settings: { ...SETTINGS, ...trip.settings }, roundTrip: true }
  const outInput: DirectionInput = {
    ...common,
    direction: 'outbound',
    driverFrom: trip.origin,
    driverTo: venue,
    arriveBy: new Date('2026-10-03T16:00:00Z'),
  }
  const out = await planDirection(provider, outInput)
  const retInput: DirectionInput = {
    ...common,
    direction: 'return',
    driverFrom: venue,
    driverTo: trip.origin,
    departAt: new Date('2026-10-03T23:00:00Z'),
  }
  const top = (r: DirectionResult) => Object.fromEntries(r.friendPlans.map((fp) => [fp.friendId, fp.options[0]?.id ?? '']))
  const selOut = top(out)
  const pick = (r: DirectionResult, sel: Record<string, string>) =>
    r.friendPlans.map((fp) => fp.options.find((o) => o.id === sel[fp.friendId])).filter((o): o is TravelOption => !!o)
  const decide = (chosen: TravelOption[]) =>
    Object.fromEntries(chosen.map((o) => [o.friendId, decisionOf(o)])) as Record<string, Decision>
  const chosenOut = pick(out, selOut)
  const home = await planHome(provider, retInput, chosenOut)
  const chosenRet = home.result.friendPlans.flatMap((fp) => fp.options.slice(0, 1))
  return {
    friends,
    outInput,
    retInput,
    chosenOut,
    chosenRet,
    outPlan: await buildCombined(provider, outInput, out.base, chosenOut, friends, out.departApprox),
    retPlan: home.plan,
    outDecisions: decide(chosenOut),
    retDecisions: decide(chosenRet),
  }
}

const stopsOf = (p: CombinedPlan) =>
  p.stops.map((st) => [st.friendId, st.place.location, st.time.toISOString()])

const calls = (tally: { routeDriving: number; routeTransit: number; matrix: number }) =>
  tally.routeDriving + tally.routeTransit + tally.matrix

describe('rebuilding a stored plan', () => {
  it('puts the car through the same stops at the same times, from decisions alone', async () => {
    const p = await organizerPlan('Tenafly → Mountain Creek')
    const provider = countingProvider(new MockProvider())
    const out = await rebuildDirection(provider, p.outInput, p.outDecisions, null)
    const ret = await rebuildDirection(provider, p.retInput, p.retDecisions, null)
    expect(stopsOf(out.plan)).toEqual(stopsOf(p.outPlan))
    expect(stopsOf(ret.plan)).toEqual(stopsOf(p.retPlan))
    expect(out.plan.depart.toISOString()).toBe(p.outPlan.depart.toISOString())
    expect(ret.plan.arrive.toISOString()).toBe(p.retPlan.arrive.toISOString())
  })

  it('costs a handful of calls — a fraction of what finding the plan did', async () => {
    const p = await organizerPlan('Tenafly → Mountain Creek')
    const planning = countingProvider(new MockProvider())
    await organizerPlanOn(planning, p)
    const rebuilding = countingProvider(new MockProvider())
    // Gil has every mode off, so the car collects them at the door: nothing of
    // their own to look up.
    expect(p.outDecisions.Gil.kind).toBe('direct')
    const out = await rebuildDirection(rebuilding, p.outInput, p.outDecisions, 'Gil')
    await rebuildHome(rebuilding, p.retInput, p.outDecisions, 'Gil', out.own)
    // Out: the base route, its timed re-ask, and the route through Gil's door.
    // Home: the base route and the route through the stops.
    expect(calls(rebuilding.tally())).toBe(5)
    expect(calls(rebuilding.tally())).toBeLessThanOrEqual(calls(planning.tally()))
  })

  it("fills in the reader's own leg with one more call, and leaves everyone else's side out", async () => {
    const p = await organizerPlan('Seattle → Stevens Pass')
    // On the mock, Itay and Tyler drive to the driver's place and leave their
    // cars; Theo takes his own. Nobody is a stop, so the car's route is its base.
    expect(p.outDecisions).toMatchObject({
      Itay: { kind: 'meet-driver', bringsOwnCar: true },
      Tyler: { kind: 'meet-driver', bringsOwnCar: true },
      Theo: { kind: 'own-car' },
    })
    const reader = 'Theo'
    const others = ['Itay', 'Tyler']

    const provider = countingProvider(new MockProvider())
    const car = await rebuildDirection(countingProvider(new MockProvider()), p.outInput, p.outDecisions, null)
    const mine = await rebuildDirection(provider, p.outInput, p.outDecisions, reader)

    // The base route and its timed re-ask, then Theo's own drive.
    expect(calls(provider.tally())).toBe(3)
    expect(mine.own?.kind).toBe('own-car')
    expect(mine.plan.timeline.some((ev) => ev.who === 'Theo' && /sets off in their own car/.test(ev.text))).toBe(true)
    expect(stopsOf(mine.plan)).toEqual(stopsOf(car.plan))
    // Other riders appear only where the car meets them, never with times of their own.
    for (const name of others) {
      const theirs = mine.plan.timeline.filter((ev) => ev.who === name)
      expect(theirs.every((ev) => !/sets off|heads out|gets home|drives out|grabs a cab/.test(ev.text))).toBe(true)
    }
  })
})

/** The organizer's full plan again, on a provider whose calls are being counted. */
async function organizerPlanOn(provider: RoutingProvider, p: Awaited<ReturnType<typeof organizerPlan>>) {
  const out = await planDirection(provider, p.outInput)
  await buildCombined(provider, p.outInput, out.base, p.chosenOut, p.friends, out.departApprox)
  await planHome(provider, p.retInput, p.chosenOut)
}

describe('the organizer\'s page after a refresh', () => {
  it("rebuilds every rider as a card: the planner's title, and their journey door to door", async () => {
    const p = await organizerPlan('Seattle → Stevens Pass')
    const provider = countingProvider(new MockProvider())
    const { result, plan } = await rebuildEveryone(provider, p.outInput, p.outDecisions)

    expect(result.friendPlans.map((fp) => fp.friendId).sort()).toEqual(Object.keys(p.outDecisions).sort())
    expect(stopsOf(plan)).toEqual(stopsOf(p.outPlan))
    for (const fp of result.friendPlans) {
      const [o] = fp.options
      const planned = p.chosenOut.find((c) => c.friendId === fp.friendId)!
      expect(fp.options).toHaveLength(1)
      expect(o.rebuilt).toBe(true)
      expect(o.title).toBe(planned.title)
      // Their own leg and the wait, plus the ride — never less than the leg alone.
      expect(o.riderTotalMin).toBeGreaterThanOrEqual(o.friendMin + o.waitMin)
    }
    // Riding with the driver from the driver's place is the whole run in the car.
    const itay = result.friendPlans.find((fp) => fp.friendId === 'Itay')!.options[0]
    expect(itay.riderTotalMin).toBeGreaterThan(itay.friendMin)
    // The base route and its timed re-ask, the car, then Itay's and Tyler's drives
    // over and Theo's own — the stops are the same, so the final car plan reuses
    // its route.
    expect(calls(provider.tally())).toBeLessThanOrEqual(6)
  })

  it('keeps a place for someone the saved plan left out, with nothing to show', async () => {
    const p = await organizerPlan('Seattle → Stevens Pass')
    const { Tyler: _, ...withoutTyler } = p.outDecisions
    const { result } = await rebuildEveryone(new MockProvider(), p.outInput, withoutTyler)
    expect(result.friendPlans.map((fp) => fp.friendId)).toEqual(p.friends.map((f) => f.id))
    expect(result.friendPlans.find((fp) => fp.friendId === 'Tyler')!.options).toEqual([])
  })

  it("says so when a rider's own way can't be found, rather than timing it at nothing", async () => {
    const p = await organizerPlan('Seattle → Stevens Pass')
    const mock = new MockProvider()
    const theo = p.friends.find((f) => f.id === 'Theo')!.place!.location
    // Every route from Theo's door fails; the car's own routes don't start there.
    const flaky: RoutingProvider = Object.assign(Object.create(mock) as MockProvider, {
      route: (req: RouteRequest) =>
        req.origin.lat === theo.lat && req.origin.lng === theo.lng ? Promise.resolve(null) : mock.route(req),
    })
    const { result } = await rebuildEveryone(flaky, p.outInput, p.outDecisions)
    const o = result.friendPlans.find((fp) => fp.friendId === 'Theo')!.options[0]
    expect(o.sketch).toBe(true)
    expect(o.rebuilt).toBe(true)
    expect(o.title).toBe(p.chosenOut.find((c) => c.friendId === 'Theo')!.title)
    expect(o.riderTotalMin).toBe(0)
    expect(o.warnings).toEqual([expect.stringMatching(/couldn't be worked out/)])
  })

  it('names every kind of option exactly as the planner does', async () => {
    const p = await organizerPlan('Tenafly → Mountain Creek')
    for (const o of p.chosenOut) {
      expect(
        optionTitle(o.kind, {
          isReturn: false,
          driverName: p.outInput.driverName,
          drives: o.bringsOwnCar,
          riderMode: o.riderMode,
        }),
      ).toBe(o.title)
    }
  })
})

describe("a member's way home after a refresh", () => {
  it("is their rebuilt way there, reversed — the car's run home is the only lookup", async () => {
    const p = await organizerPlan('Seattle → Stevens Pass')
    const out = await rebuildDirection(new MockProvider(), p.outInput, p.outDecisions, 'Theo')
    const provider = countingProvider(new MockProvider())
    const home = await rebuildHome(provider, p.retInput, p.outDecisions, 'Theo', out.own)
    expect(home.own?.kind).toBe('own-car')
    expect(home.own?.mirrored).toBe(true)
    expect(home.own?.friendMin).toBe(out.own?.friendMin)
    expect(provider.tally().matrixElements).toBe(0)
    expect(provider.tally().routeTransit).toBe(0)
  })
})
