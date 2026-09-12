import { describe, expect, it } from 'vitest'
import type { CostSettings, FriendPlan, OptionKind, TravelOption } from '../types'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import { travelsSeparately } from './optimizer'
import { fitSeats } from './seats'
import { picked, runPlan } from '../planTrip'

/**
 * Options built by hand rather than planned: fitSeats reads a pick's score, its
 * kind and whether the ride home blocked it, and nothing else. Hand-built
 * numbers say what each case is testing.
 */
function opt(friendId: string, kind: OptionKind, score: number, patch: Partial<TravelOption> = {}): TravelOption {
  return {
    id: `${friendId}:${kind}`,
    kind,
    friendId,
    title: `${friendId} ${kind}`,
    driverAddedMin: 0,
    friendMin: 0,
    waitMin: 0,
    totalScoreMin: score,
    riderTotalMin: score,
    reason: '',
    warnings: [],
    ...patch,
  }
}

/** A rider whose best way in is a seat, with the cost of going their own way. */
function rider(id: string, seatScore: number, ownScore?: number, patch: Partial<TravelOption> = {}): FriendPlan {
  const options = [opt(id, 'direct', seatScore), opt(id, 'meet-transit', seatScore + 1)]
  if (ownScore != null) options.push(opt(id, 'own-car', ownScore, patch))
  return { friendId: id, options }
}

/** What the ranking recommends before the car is taken into account. */
const topPicks = (plans: FriendPlan[]) =>
  Object.fromEntries(plans.map((p) => [p.friendId, p.options[0].id]))

const inCar = (plans: FriendPlan[], sel: Record<string, string>) =>
  plans.filter((p) => {
    const o = p.options.find((x) => x.id === sel[p.friendId])
    return !!o && !travelsSeparately(o)
  }).length

describe('fitting the picks to the car', () => {
  it('leaves everyone alone when the car is big enough', () => {
    const plans = [rider('ana', 10, 14), rider('ben', 10, 19), rider('cai', 10, 30)]
    const sel = topPicks(plans)
    expect(fitSeats(plans, sel, 4)).toEqual({ moved: [], unseated: [] })
    expect(inCar(plans, sel)).toBe(3)
    expect(plans.flatMap((p) => p.options).every((o) => !o.noSeatReason)).toBe(true)
  })

  it('moves whoever loses least, and only as many as the seats require', () => {
    const plans = [
      rider('ana', 10, 14), // loses 4 by driving themselves
      rider('ben', 10, 19), // loses 9
      rider('cai', 10, 30), // loses 20
      rider('dee', 10, 12), // loses 2
    ]
    const sel = topPicks(plans)
    // Two seats, four riders: the two smallest losses move, cheapest first.
    expect(fitSeats(plans, sel, 2)).toEqual({ moved: ['dee', 'ana'], unseated: [] })
    expect(sel).toMatchObject({ ana: 'ana:own-car', dee: 'dee:own-car', ben: 'ben:direct', cai: 'cai:direct' })
    expect(inCar(plans, sel)).toBe(2)
  })

  it('keeps the seat for a rider with no way of their own', () => {
    const plans = [
      rider('ana', 10, 12), // loses 2 — the cheapest move
      rider('ben', 10), // no transit, no car: can't be moved at any price
      rider('cai', 10, 30),
    ]
    const sel = topPicks(plans)
    expect(fitSeats(plans, sel, 2).moved).toEqual(['ana'])
    expect(sel.ben).toBe('ben:direct')
  })

  it("won't push a rider onto a ride home that can't happen", () => {
    // Their own car is at the driver's place, so driving themselves home is out
    // — which leaves them nothing of their own, and the seat stays theirs.
    const plans = [
      rider('ana', 10, 11, { blockedReason: "Ana's car is at your place, not here." }),
      rider('ben', 10, 25),
    ]
    const sel = topPicks(plans)
    expect(fitSeats(plans, sel, 1).moved).toEqual(['ben'])
    expect(sel.ana).toBe('ana:direct')
  })

  it('names whoever the car cannot take, keeping the ones it collects most cheaply', () => {
    const plans = [rider('ana', 8), rider('ben', 20), rider('cai', 14)]
    const sel = topPicks(plans)
    // One seat, and nobody has another way: two of them simply don't fit.
    expect(fitSeats(plans, sel, 1)).toEqual({ moved: [], unseated: ['ben', 'cai'] })
    expect(sel).toEqual({ ana: 'ana:direct' })
  })

  it('closes the seat off while the car is full, and opens it again when one frees up', () => {
    const plans = [rider('ana', 10, 14), rider('ben', 10, 19), rider('cai', 10, 30), rider('dee', 10, 12)]
    const sel = topPicks(plans)
    fitSeats(plans, sel, 2, 'Tyler')
    const seatOptions = (id: string) =>
      plans.find((p) => p.friendId === id)!.options.filter((o) => !travelsSeparately(o))
    // Out of the car: every way in says why it isn't on offer.
    expect(seatOptions('ana').map((o) => o.noSeatReason)).toEqual([
      "No seat in the car — Tyler's car takes 2.",
      "No seat in the car — Tyler's car takes 2.",
    ])
    // Still in it: they may change how they get in, or give the seat up.
    expect(seatOptions('ben').every((o) => !o.noSeatReason)).toBe(true)

    sel.cai = 'cai:own-car'
    fitSeats(plans, sel, 2, 'Tyler')
    expect(seatOptions('ana').every((o) => !o.noSeatReason)).toBe(true)
  })

  it('plans an unlimited car when a trip predates seats', () => {
    const plans = [rider('ana', 10, 14), rider('ben', 10, 19), rider('cai', 10, 30)]
    const sel = topPicks(plans)
    expect(fitSeats(plans, sel, undefined)).toEqual({ moved: [], unseated: [] })
    expect(inCar(plans, sel)).toBe(3)
  })
})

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

describe('a planned trip respects the car', () => {
  it('seats one rider of three, both ways', async () => {
    const trip = DEMO_TRIPS.find((t) => t.label.startsWith('Seattle → Stevens Pass'))!
    const provider = new MockProvider()
    const planned = await runPlan(provider, {
      origin: trip.origin,
      destination: trip.destination,
      riders: trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } })),
      arrive: new Date('2026-10-03T16:00:00Z'),
      returnDepart: new Date('2026-10-03T23:00:00Z'),
      settings: { ...SETTINGS, ...trip.settings },
      seats: 1,
    })
    const riding = (dir: 'out' | 'ret') =>
      picked(dir === 'out' ? planned.out : planned.ret!, dir === 'out' ? planned.selOut : planned.selRet).filter(
        (o) => !travelsSeparately(o),
      )
    expect(riding('out').length).toBe(1)
    expect(riding('ret').length).toBe(1)
    // Everyone still gets there: nobody on this trip is stuck without a way.
    expect(planned.fitOut).toMatchObject({ unseated: [] })
    expect(planned.outCombined.occupants).toBe(2)
  })
})
