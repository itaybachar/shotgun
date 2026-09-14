import { describe, expect, it } from 'vitest'
import type { CostSettings } from '../types'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import { nextSelections, picked, runPlan, type PlanArgs, type PlannedTrip } from '../planTrip'
import type { PlanBundle } from '../planBundle'
import { travelsSeparately } from './optimizer'
import { planHome } from './rebuild'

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

function args(label: string): PlanArgs {
  const trip = DEMO_TRIPS.find((t) => t.label.startsWith(label))!
  return {
    origin: trip.origin,
    destination: trip.destination,
    riders: trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } })),
    arrive: new Date('2026-10-03T16:00:00Z'),
    returnDepart: new Date('2026-10-03T23:00:00Z'),
    settings: { ...SETTINGS, ...trip.settings },
  }
}

const bundleOf = (p: PlannedTrip): PlanBundle => ({
  out: p.out,
  ret: p.ret,
  outInput: p.outInput,
  retInput: p.retInput,
  friends: p.outInput.friends,
})

// Presets chosen for spread: cars left at the driver's, park-and-rides, door
// pickups, transit meetups, own cars and full transit.
const SPREAD = ['Seattle → Stevens Pass', 'Tenafly → Xfinity', 'Magnolia → Lumen Field', 'Tenafly → Mountain Creek']

describe('the way home', () => {
  it('follows each way there: same kind, same spot, same mode and car, the leg home taking its minutes', async () => {
    for (const label of SPREAD) {
      const planned = await runPlan(new MockProvider(), args(label))
      for (const out of picked(planned.out, planned.selOut)) {
        const home = picked(planned.ret!, planned.selRet).find((o) => o.friendId === out.friendId)
        expect(home, `${label}: ${out.friendId}`).toBeDefined()
        expect(home!.mirrored).toBe(true)
        expect(home!.kind).toBe(out.kind)
        expect(!!home!.bringsOwnCar).toBe(!!out.bringsOwnCar)
        expect(home!.riderMode).toBe(out.riderMode)
        expect(home!.friendMin).toBe(out.friendMin)
        if (out.kind === 'meet-drive' || out.kind === 'meet-transit' || out.kind === 'meet-taxi') {
          expect(home!.meetingPoint?.location).toEqual(out.meetingPoint?.location)
        }
      }
    }
  })

  it('stops the car wherever it drops someone off, and never elsewhere', async () => {
    for (const label of SPREAD) {
      const planned = await runPlan(new MockProvider(), args(label))
      const dropped = picked(planned.out, planned.selOut)
        .filter((o) => !travelsSeparately(o) && o.kind !== 'meet-driver')
        .map((o) => o.friendId)
        .sort()
      expect(planned.retCombined!.stops.map((st) => st.friendId).sort(), label).toEqual(dropped)
    }
  })

  it('looks up nothing but the car\'s run home', async () => {
    const planned = await runPlan(new MockProvider(), args('Seattle → Stevens Pass'))
    const provider = countingProvider(new MockProvider())
    await planHome(provider, planned.retInput!, picked(planned.out, planned.selOut))
    const spent = provider.tally()
    expect(spent.matrixElements).toBe(0)
    expect(spent.routeTransit).toBe(0)
    expect(spent.places).toBe(0)
    // The base route home (priced once more if it came back without tolls) and the route through the stops.
    expect(spent.routeDriving).toBeLessThanOrEqual(3)
  })
})

describe('changing a way there', () => {
  it("changes that rider's way home with it", async () => {
    const planned = await runPlan(new MockProvider(), args('Seattle → Stevens Pass'))
    const was = picked(planned.out, planned.selOut).find((o) => o.friendId === 'Itay')!
    const other = planned.out.friendPlans
      .find((fp) => fp.friendId === 'Itay')!
      .options.find((o) => o.kind !== was.kind && !o.noSeatReason)!

    const next = nextSelections(bundleOf(planned), { out: planned.selOut, ret: planned.selRet }, 'outbound', 'Itay', other.id)
    const home = picked(next.bundle.ret!, next.sel.ret).find((o) => o.friendId === 'Itay')!
    expect(home.kind).toBe(other.kind)
    expect([...next.dirty].sort()).toEqual(['outbound', 'return'])
  })

  it('has nothing to pick on the way home', async () => {
    const planned = await runPlan(new MockProvider(), args('Seattle → Stevens Pass'))
    const sel = { out: planned.selOut, ret: planned.selRet }
    const next = nextSelections(bundleOf(planned), sel, 'return', 'Itay', 'anything')
    expect(next.dirty.size).toBe(0)
    expect(next.sel).toBe(sel)
  })
})
