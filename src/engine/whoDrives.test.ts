import { describe, expect, it } from 'vitest'
import type { CostSettings } from '../types'
import { DEMO_TRIPS, type DemoTrip } from '../demo'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import { makePerson, peopleFromTrip, planInput, type Person } from '../people'
import { groupScore, picked, planBestDriver, runPlan } from '../planTrip'
import { screenDrivers, worthPlanning } from './whoDrives'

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

const ARRIVE = new Date('2026-10-03T16:00:00Z')
const HOME = new Date('2026-10-03T23:00:00Z')

function preset(label: string): { trip: DemoTrip; people: Person[]; settings: CostSettings } {
  const trip = DEMO_TRIPS.find((t) => t.label.startsWith(label))!
  return {
    trip,
    people: peopleFromTrip(trip.origin, trip.friends).people,
    settings: { ...SETTINGS, ...trip.settings },
  }
}

describe('screening every candidate off one matrix', () => {
  it('ranks everyone who can drive, and asks Google once', async () => {
    const { trip, people, settings } = preset('Seattle → Stevens Pass')
    const provider = countingProvider(new MockProvider())
    const screened = await screenDrivers(provider, people, trip.destination, settings, true)

    expect(screened).toHaveLength(4)
    expect(screened.every((s) => s.fits)).toBe(true)
    expect([...screened].sort((a, b) => a.score - b.score)).toEqual(screened)
    // Four starts against those same four plus the destination: one call and 20
    // elements, against roughly forty calls to plan even one of them properly.
    expect(provider.tally()).toMatchObject({ matrix: 1, matrixElements: 20, routeDriving: 0 })
  })

  it('needs no matrix at all when only one person can drive', async () => {
    const { trip, people, settings } = preset('Seattle → Stevens Pass')
    const soloDriver = people.map((p, i) => (i === 0 ? p : { ...p, canDrive: false, seats: 0 }))
    const provider = countingProvider(new MockProvider())
    const screened = await screenDrivers(provider, soloDriver, trip.destination, settings, true)
    expect(screened.map((s) => s.id)).toEqual([people[0].id])
    expect(provider.tally().matrix).toBe(0)
  })

  it('ranks last whoever cannot take the people with no other way', async () => {
    const { trip, people, settings } = preset('Seattle → Stevens Pass')
    // A one-seater against two riders who can only ride: it doesn't matter how
    // short their own drive is, they can't take everyone.
    const stuck = { canDrive: false, seats: 0, modes: { transit: false, taxi: false } }
    const crew: Person[] = [
      { ...people[0], seats: 1 },
      { ...people[1], ...stuck },
      { ...people[2], ...stuck },
      { ...people[3], seats: 4 },
    ]
    const screened = await screenDrivers(new MockProvider(), crew, trip.destination, settings, true)
    expect(screened.map((s) => [s.id, s.fits])).toEqual([
      [crew[3].id, true],
      [crew[0].id, false],
    ])
  })

  it('agrees with the planner about the top two, in a group where everyone owns a car', async () => {
    // The case that used to collapse the screen. A door pickup always costs the
    // driver a detour while a car owner's own drive is the same whoever drives,
    // so nobody was ever collected, the rider term was a constant, and the
    // ranking came down to the candidate's own drive — while the planner was
    // filling one car at whoever's place the others converge on.
    const { trip, people, settings } = preset('Seattle → Stevens Pass')
    const screened = await screenDrivers(new MockProvider(), people, trip.destination, settings, true)

    const planned: { name: string; score: number }[] = []
    for (const who of people.filter((p) => p.canDrive && p.start)) {
      const { origin, friends, seats } = planInput(people, who.id)
      const trip2 = await runPlan(new MockProvider(), {
        origin: origin!,
        destination: trip.destination,
        riders: friends.filter((f) => f.place),
        arrive: ARRIVE,
        returnDepart: HOME,
        settings,
        seats,
      })
      planned.push({ name: who.name, score: groupScore(trip2, settings).score })
    }
    planned.sort((a, b) => a.score - b.score)

    expect(new Set(screened.slice(0, 2).map((s) => s.name))).toEqual(
      new Set(planned.slice(0, 2).map((p) => p.name)),
    )
    // And its figures for the leader are the leader's own, not a different trip.
    expect(screened[0].score).toBeCloseTo(planned[0].score, 0)
  })

  it('says nothing when nobody can drive', async () => {
    const { trip, settings } = preset('Seattle → Stevens Pass')
    const nobody = [makePerson('Ana', { start: trip.origin, canDrive: false, seats: 0 })]
    expect(await screenDrivers(new MockProvider(), nobody, trip.destination, settings, true)).toEqual([])
  })
})

describe('whether the screen can separate the top two', () => {
  it('asks for a second plan when it cannot', async () => {
    const { trip, people, settings } = preset('Seattle → Stevens Pass')
    const screened = await screenDrivers(new MockProvider(), people, trip.destination, settings, true)
    // Four people spread across one city: the screen puts them within 2%.
    expect(worthPlanning(screened[0], screened[1])).toBe(true)
  })

  it('trusts itself when one candidate is plainly better', async () => {
    const { trip, people, settings } = preset('West Seattle → Chateau Ste. Michelle, rider in Tacoma')
    const screened = await screenDrivers(new MockProvider(), people, trip.destination, settings, true)
    // Tacoma to Woodinville and back is a different trip altogether.
    expect(worthPlanning(screened[0], screened[1])).toBe(false)
  })
})

describe('what a plan costs the group', () => {
  it('weighs the driver by driverWeight and counts each rider once, both ways', async () => {
    const { trip, people, settings } = preset('Seattle → Stevens Pass')
    const planned = await runPlan(new MockProvider(), {
      origin: trip.origin,
      destination: trip.destination,
      riders: people.slice(1).map((p) => ({
        id: p.id,
        name: p.name,
        place: p.start,
        modes: { drive: p.canDrive, transit: p.modes.transit, taxi: p.modes.taxi },
      })),
      arrive: ARRIVE,
      returnDepart: HOME,
      settings,
      seats: 4,
    })
    const g = groupScore(planned, settings)
    const riders =
      picked(planned.out, planned.selOut).reduce((n, o) => n + o.riderTotalMin, 0) +
      picked(planned.ret!, planned.selRet).reduce((n, o) => n + o.riderTotalMin, 0)
    expect(g.riderMin).toBeCloseTo(riders, 5)
    expect(g.groupMin).toBeCloseTo(g.driverMin + g.riderMin, 5)
    expect(g.score).toBeCloseTo(g.driverMin * settings.driverWeight + g.riderMin, 5)
    // Both legs of the day, not one.
    expect(g.driverMin).toBeGreaterThan(60)
  })
})

describe('picking the driver and planning their trip', () => {
  const args = (label: string) => {
    const { trip, people, settings } = preset(label)
    return { people, destination: trip.destination, arrive: ARRIVE, returnDepart: HOME, settings }
  }

  it('plans the leader alone when the screen is sure', async () => {
    const said: string[] = []
    const { answer } = await planBestDriver(
      new MockProvider(),
      args('West Seattle → Chateau Ste. Michelle, rider in Tacoma'),
      (m) => said.push(m),
    )
    expect(answer.exact).toBe(false)
    expect(answer.runnerUp?.name).toBe('Priya')
    expect(said.filter((m) => m.includes('Close call'))).toEqual([])
  })

  it('plans both and compares them for real when the call is close', async () => {
    const said: string[] = []
    const { answer, planned } = await planBestDriver(new MockProvider(), args('Seattle → Stevens Pass'), (m) =>
      said.push(m),
    )
    expect(said.filter((m) => m.includes('Close call'))).toHaveLength(1)
    expect(answer.exact).toBe(true)
    // The figures on the answer are the winning plan's own, not the estimate.
    const { settings } = preset('Seattle → Stevens Pass')
    const g = groupScore(planned, settings)
    expect(answer.driverMin).toBeCloseTo(g.driverMin, 5)
    expect(answer.groupMin).toBeCloseTo(g.groupMin, 5)
    expect(answer.runnerUp?.name).not.toBe(answer.driverName)
  })

  it('leaves the runner-up as an estimate when there is no budget for a second plan', async () => {
    const said: string[] = []
    const { answer } = await planBestDriver(
      new MockProvider(),
      args('Seattle → Stevens Pass'),
      (m) => said.push(m),
      async () => false,
    )
    expect(answer.exact).toBe(false)
    expect(said.filter((m) => m.includes('Close call'))).toEqual([])
    expect(answer.runnerUp).toBeTruthy()
  })

  it('says so plainly when nobody can drive', async () => {
    const { trip, settings } = preset('Seattle → Stevens Pass')
    await expect(
      planBestDriver(new MockProvider(), {
        people: [makePerson('Ana', { start: trip.origin, canDrive: false, seats: 0 })],
        destination: trip.destination,
        arrive: ARRIVE,
        returnDepart: HOME,
        settings,
      }),
    ).rejects.toThrow(/can drive/)
  })
})
