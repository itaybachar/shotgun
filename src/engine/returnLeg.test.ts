import { describe, expect, it } from 'vitest'
import type { CostSettings, Friend, OptionKind, Place, TravelOption } from '../types'
import { outcomeOf, type DirectionInput, type DirectionResult } from './optimizer'
import { blockedBy, mirrorOf, reconcileReturn, strandedBy } from './returnLeg'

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

const home: Place = { name: '3441 33rd Ave W', location: { lat: 47.6516751, lng: -122.3998326 } }
const venue: Place = { name: 'Climate Pledge Arena', location: { lat: 47.622094, lng: -122.353984 } }
const lot: Place = { name: 'Tukwila park & ride', location: { lat: 47.4636, lng: -122.2623 } }
const otherLot: Place = { name: 'Northgate garage', location: { lat: 47.7062, lng: -122.3259 } }
const trip = { driverHome: home, destination: venue }

function opt(kind: OptionKind, id: string, extra: Partial<TravelOption> = {}): TravelOption {
  return {
    id,
    kind,
    friendId: 'rider',
    title: kind,
    driverAddedMin: 0,
    friendMin: 0,
    waitMin: 0,
    totalScoreMin: 0,
    reason: '',
    warnings: [],
    riderTotalMin: 0,
    ...extra,
  }
}

/** Where the rider's car ends up after the given ride out. */
const after = (o: TravelOption) => outcomeOf(o, trip)

describe('blockedBy', () => {
  it('will not send a rider home in a car they left at the driver’s place', () => {
    const oc = after(opt('meet-driver', 'out', { bringsOwnCar: true }))
    expect(blockedBy(opt('own-car', 'ret'), oc, 'Tyler', trip)).toBe(
      "Tyler's car is at your place, not at Climate Pledge Arena.",
    )
  })

  it('only drops a rider at their car where the car actually is', () => {
    const oc = after(opt('own-car', 'out'))
    expect(blockedBy(opt('meet-drive', 'ret', { meetingPoint: lot }), oc, 'Jonah', trip)).toBe(
      "Jonah's car is at Climate Pledge Arena, not here.",
    )
  })

  it('knows a rider who came without a car has none to collect', () => {
    const oc = after(opt('direct', 'out'))
    expect(blockedBy(opt('meet-drive', 'ret', { meetingPoint: lot }), oc, 'Jonah', trip)).toBe(
      'Jonah has no car parked out here.',
    )
    expect(blockedBy(opt('own-car', 'ret'), oc, 'Jonah', trip)).toBe(
      "Jonah didn't drive here, so there's no car to drive home.",
    )
  })

  it('needs the car at the driver’s place to drive off from there', () => {
    const oc = after(opt('own-car', 'out'))
    expect(blockedBy(opt('meet-driver', 'ret', { bringsOwnCar: true }), oc, 'Jonah', trip)).toBe(
      "Jonah's car isn't at your place — there'd be nothing to drive off in.",
    )
  })

  it('lets the matching ride home through', () => {
    const oc = after(opt('meet-drive', 'out', { meetingPoint: lot }))
    expect(blockedBy(opt('meet-drive', 'ret', { meetingPoint: lot }), oc, 'Priya', trip)).toBeUndefined()
  })
})

describe('strandedBy', () => {
  it('flags transit home while the car waits at the driver’s place', () => {
    const oc = after(opt('meet-driver', 'out', { bringsOwnCar: true }))
    expect(strandedBy(opt('full-transit', 'ret'), oc, 'Tyler', trip)).toBe(
      "Tyler's car stays at your place — someone has to go back for it.",
    )
  })

  it('is satisfied by anything that recovers the car', () => {
    const atHome = after(opt('meet-driver', 'out', { bringsOwnCar: true }))
    expect(strandedBy(opt('meet-driver', 'ret', { bringsOwnCar: true }), atHome, 'Tyler', trip)).toBeUndefined()
    const atLot = after(opt('meet-drive', 'out', { meetingPoint: lot }))
    expect(strandedBy(opt('meet-drive', 'ret', { meetingPoint: lot }), atLot, 'Priya', trip)).toBeUndefined()
    const atVenue = after(opt('own-car', 'out'))
    expect(strandedBy(opt('own-car', 'ret'), atVenue, 'Jonah', trip)).toBeUndefined()
  })

  it('never fires for a rider with no car out here', () => {
    const oc = after(opt('meet-transit', 'out'))
    expect(strandedBy(opt('full-transit', 'ret'), oc, 'Moose', trip)).toBeUndefined()
  })
})

describe('mirrorOf', () => {
  it('drops a rider back at the same lot, not just any lot', () => {
    const out = opt('meet-drive', 'out', { meetingPoint: lot })
    const legal = [opt('meet-drive', 'other', { meetingPoint: otherLot }), opt('meet-drive', 'same', { meetingPoint: lot })]
    expect(mirrorOf(out, legal, after(out))?.id).toBe('same')
  })

  it('keeps the drive-over variant with its car, falling back to any come-to-you', () => {
    const out = opt('meet-driver', 'out', { bringsOwnCar: true })
    const withCar = [opt('meet-driver', 'transit'), opt('meet-driver', 'car', { bringsOwnCar: true })]
    expect(mirrorOf(out, withCar, after(out))?.id).toBe('car')
    expect(mirrorOf(out, [opt('meet-driver', 'transit')], after(out))?.id).toBe('transit')
  })

  it('otherwise mirrors the same kind of trip', () => {
    const out = opt('meet-transit', 'out')
    const legal = [opt('direct', 'door'), opt('meet-transit', 'station')]
    expect(mirrorOf(out, legal, after(out))?.id).toBe('station')
  })
})

describe('reconcileReturn', () => {
  const base = { durationMin: 12, distanceKm: 8, path: [home.location, venue.location], legDurationsMin: [12] }
  const result = (direction: 'outbound' | 'return', options: TravelOption[]): DirectionResult => ({
    direction,
    base,
    departApprox: new Date('2026-09-06T01:38:00Z'),
    baseTollsUSD: 0,
    friendPlans: [{ friendId: 'rider', options }],
  })
  const outInput = (name: string): DirectionInput => {
    const friend: Friend = {
      id: 'rider',
      name,
      place: null,
      modes: { drive: true, transit: true, taxi: false },
    }
    return {
      direction: 'outbound',
      driverFrom: home,
      driverTo: venue,
      arriveBy: new Date('2026-09-06T02:00:00Z'),
      friends: [friend],
      settings: SETTINGS,
      roundTrip: true,
    }
  }
  const scored = (kind: OptionKind, id: string, score: number, extra: Partial<TravelOption> = {}) =>
    opt(kind, id, { totalScoreMin: score, ...extra })

  // Tyler drove to the driver's place and left his car there. The ride home has
  // to put him back in it, however good the alternatives score.
  it('defaults the ride home to the mirror of the ride out, and blocks what cannot happen', () => {
    const out = result('outbound', [scored('meet-driver', 'out:car', 25, { bringsOwnCar: true })])
    const ret = result('return', [
      scored('own-car', 'own', 3),
      scored('meet-driver', 'car', 24, { bringsOwnCar: true }),
      scored('meet-drive', 'lot', 30, { meetingPoint: lot }),
      scored('full-transit', 'transit', 36),
      scored('meet-driver', 'bus-from-yours', 45),
      scored('direct', 'door', 61),
    ])
    const selRet: Record<string, string> = { rider: 'own' }
    reconcileReturn(out, ret, { rider: 'out:car' }, selRet, outInput('Tyler'))

    const byId = Object.fromEntries(ret.friendPlans[0].options.map((o) => [o.id, o]))
    expect(selRet.rider).toBe('car')
    expect(byId.own.blockedReason).toBe("Tyler's car is at your place, not at Climate Pledge Arena.")
    expect(byId.lot.blockedReason).toBe("Tyler's car is at your place, not here.")
    expect(byId.transit.strandsReason).toMatch(/stays at your place/)
    expect(byId['bus-from-yours'].strandsReason).toMatch(/stays at your place/)
    expect(byId.door.strandsReason).toMatch(/stays at your place/)
    expect(byId.car.blockedReason).toBeUndefined()
    expect(byId.car.strandsReason).toBeUndefined()
  })

  it('falls back to the best legal option when nothing mirrors the ride out', () => {
    const out = result('outbound', [scored('direct', 'out:door', 20)])
    const ret = result('return', [scored('full-transit', 'transit', 30), scored('meet-transit', 'station', 20)])
    const selRet: Record<string, string> = {}
    reconcileReturn(out, ret, { rider: 'out:door' }, selRet, outInput('Moose'))
    expect(selRet.rider).toBe('station')
  })

  it('still picks the best of them when every legal ride home strands the car', () => {
    const out = result('outbound', [scored('meet-drive', 'out:lot', 40, { meetingPoint: lot })])
    const ret = result('return', [
      scored('meet-drive', 'wrong-lot', 10, { meetingPoint: otherLot }),
      scored('direct', 'door', 50),
      scored('full-transit', 'transit', 40),
    ])
    const selRet: Record<string, string> = {}
    reconcileReturn(out, ret, { rider: 'out:lot' }, selRet, outInput('Priya'))
    expect(selRet.rider).toBe('transit')
  })
})
