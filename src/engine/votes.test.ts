import { describe, expect, it } from 'vitest'
import type { CostSettings, TravelOption } from '../types'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import { picked, runPlan, type PlanArgs, type PlannedTrip } from '../planTrip'
import { travelsSeparately } from './optimizer'
import { decisionOf, matchesDecision, sameDecisions, type VoteChoice } from './rebuild'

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

const trip = DEMO_TRIPS.find((t) => t.label.startsWith('Seattle → Stevens Pass'))!
const args = (patch: Partial<PlanArgs> = {}): PlanArgs => ({
  origin: trip.origin,
  destination: trip.destination,
  riders: trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } })),
  arrive: new Date('2026-10-03T16:00:00Z'),
  returnDepart: new Date('2026-10-03T23:00:00Z'),
  settings: { ...SETTINGS, ...trip.settings },
  seats: 4,
  ...patch,
})

describe('matching a vote to an option', () => {
  it('finds every option from its own decision', async () => {
    const planned = await runPlan(new MockProvider(), args())
    const all = [...planned.out.friendPlans, ...planned.ret!.friendPlans].flatMap((fp) => fp.options)
    expect(all.every((o) => matchesDecision(o, decisionOf(o)))).toBe(true)
  })

  it('refuses another kind, another way of getting there, or a spot down the road', async () => {
    const planned = await runPlan(new MockProvider(), args())
    const spotted = planned.out.friendPlans
      .flatMap((fp) => fp.options)
      .find((o): o is TravelOption & { meetingPoint: NonNullable<TravelOption['meetingPoint']> } =>
        o.kind === 'meet-transit' && !!o.meetingPoint,
      )!
    const d = decisionOf(spotted)
    expect(matchesDecision(spotted, { ...d, kind: 'meet-taxi' })).toBe(false)
    expect(matchesDecision(spotted, { ...d, riderMode: 'driving' })).toBe(false)
    // Half a kilometre north is a different station, not the same one geocoded twice.
    const moved = { ...d.spot!, location: { lat: d.spot!.location.lat + 0.0045, lng: d.spot!.location.lng } }
    expect(matchesDecision(spotted, { ...d, spot: moved })).toBe(false)
    const jitter = { ...d.spot!, location: { lat: d.spot!.location.lat + 0.0002, lng: d.spot!.location.lng } }
    expect(matchesDecision(spotted, { ...d, spot: jitter })).toBe(true)
  })
})

describe('a plan with votes in it', () => {
  it("makes a rider's vote their pick, and leaves the ranking's own order alone", async () => {
    const before = await runPlan(new MockProvider(), args())
    const itay = before.out.friendPlans.find((fp) => fp.friendId === 'Itay')!
    const best = itay.options[0]
    const other = itay.options.find((o) => o.id !== before.selOut.Itay)!
    const votes: Record<string, VoteChoice> = { Itay: { out: decisionOf(other) } }

    const after = await runPlan(new MockProvider(), args({ votes }))
    const pick = picked(after.out, after.selOut).find((o) => o.friendId === 'Itay')!
    expect(matchesDecision(pick, decisionOf(other))).toBe(true)
    // BEST is still the engine's answer; only the pick moved.
    expect(after.out.friendPlans.find((fp) => fp.friendId === 'Itay')!.options[0].id).toBe(best.id)
  })

  it('sends a rider home the way they voted to come — an old vote for another way home counts for nothing', async () => {
    // Collected at the door, Itay has no car at the pass to drive home in.
    const votes: Record<string, VoteChoice> = { Itay: { out: { kind: 'direct' }, ret: { kind: 'own-car' } } }
    const planned = await runPlan(new MockProvider(), args({ votes }))
    expect(picked(planned.out, planned.selOut).find((o) => o.friendId === 'Itay')?.kind).toBe('direct')
    expect(picked(planned.ret!, planned.selRet).find((o) => o.friendId === 'Itay')?.kind).toBe('direct')
  })

  it('still fits the car when everyone votes for a seat in it', async () => {
    const votes: Record<string, VoteChoice> = Object.fromEntries(
      ['Itay', 'Tyler', 'Theo'].map((id) => [id, { out: { kind: 'direct' } }]),
    )
    const planned = await runPlan(new MockProvider(), args({ votes, seats: 1 }))
    expect(picked(planned.out, planned.selOut).filter((o) => !travelsSeparately(o))).toHaveLength(1)
  })
})

describe('planning again to see every option', () => {
  const decided = (p: PlannedTrip) =>
    Object.fromEntries(picked(p.out, p.selOut).map((o) => [o.friendId, decisionOf(o)]))

  it("keeps the saved plan's picks, over anyone's vote", async () => {
    const before = await runPlan(new MockProvider(), args())
    const [saved, voted] = before.out.friendPlans
      .find((fp) => fp.friendId === 'Itay')!
      .options.filter((o) => o.id !== before.selOut.Itay)
    const after = await runPlan(
      new MockProvider(),
      args({ votes: { Itay: { out: decisionOf(voted) } }, picks: { Itay: { out: decisionOf(saved) } } }),
    )
    const pick = picked(after.out, after.selOut).find((o) => o.friendId === 'Itay')!
    expect(matchesDecision(pick, decisionOf(saved))).toBe(true)
  })

  it('tells a plan that sends everyone the same way from one that moves someone', async () => {
    const a = await runPlan(new MockProvider(), args())
    const b = await runPlan(new MockProvider(), args())
    expect(sameDecisions(decided(a), decided(b))).toBe(true)

    const itay = decided(a).Itay
    const other = a.out.friendPlans.find((fp) => fp.friendId === 'Itay')!.options.find((o) => o.kind !== itay.kind)!
    expect(sameDecisions(decided(a), { ...decided(a), Itay: decisionOf(other) })).toBe(false)
    const { Itay: _, ...withoutItay } = decided(a)
    expect(sameDecisions(decided(a), withoutItay)).toBe(false)
  })
})
