import { describe, expect, it } from 'vitest'
import { DEMO_TRIPS } from './demo'
import { fromStored, makePerson, peopleFromTrip, planInput, toStored } from './people'
import type { Place } from './types'

const place = (name: string, lat: number, lng: number, placeId?: string): Place => ({
  name,
  address: `${name}, Somewhere, WA, USA`,
  location: { lat, lng },
  ...(placeId ? { placeId } : {}),
})

const home = place('3441 33rd Ave W', 47.65, -122.4)
const tacoma = place('Proctor District', 47.27, -122.49, 'ChIJaxejF-9UkFQRBgv-7T_oa3U')
const northgate = place('Northgate Station', 47.71, -122.33, 'ChIJn7o7cFYRkFQR2aZK1iTplW4')

describe('planInput', () => {
  const itay = makePerson('Itay', { start: home })
  const priya = makePerson('Priya', { start: tacoma, canDrive: false, seats: 0 })
  const noam = makePerson('Noam', { start: northgate, loadMin: 15, modes: { transit: true, taxi: false } })

  it('starts the car at the driver and makes everyone else a rider', () => {
    const { origin, friends } = planInput([itay, priya, noam], itay.id)
    expect(origin).toBe(home)
    expect(friends.map((f) => f.name)).toEqual(['Priya', 'Noam'])
    expect(friends[0].place).toBe(tacoma)
  })

  it('lets a rider drive only when they can', () => {
    const { friends } = planInput([itay, priya, noam], itay.id)
    expect(friends[0].modes).toEqual({ drive: false, transit: true, taxi: true })
    expect(friends[1].modes).toEqual({ drive: true, transit: true, taxi: false })
  })

  it("keeps a rider's loading time, and adds none where there wasn't one", () => {
    const { friends } = planInput([itay, priya, noam], itay.id)
    expect(friends[1].loadMin).toBe(15)
    expect('loadMin' in friends[0]).toBe(false)
  })

  it('puts whoever drives at the wheel, not whoever is listed first', () => {
    const { origin, friends } = planInput([itay, priya, noam], noam.id)
    expect(origin).toBe(northgate)
    expect(friends.map((f) => f.name)).toEqual(['Itay', 'Priya'])
  })
})

describe('peopleFromTrip', () => {
  it('turns the old start point into a driving "You", and every preset comes back as it was', () => {
    for (const trip of DEMO_TRIPS) {
      const { people, driverId } = peopleFromTrip(trip.origin, trip.friends)
      expect(people[0]).toMatchObject({ id: driverId, name: 'You', start: trip.origin, canDrive: true })
      const { origin, friends } = planInput(people, driverId)
      expect(origin).toBe(trip.origin)
      expect(friends.map(({ id: _, ...f }) => f)).toEqual(trip.friends)
    }
  })

  it('keeps the ids an old trip link already carries', () => {
    const { people } = peopleFromTrip(home, [
      { id: 'friend-1', name: 'Priya', place: tacoma, modes: { drive: false, transit: true, taxi: true } },
    ])
    expect(people[1]).toMatchObject({ id: 'friend-1', canDrive: false, seats: 0 })
  })
})

describe('the storage boundary', () => {
  it('keeps the place ID and coordinates, and never the name or address', () => {
    const priya = makePerson('Priya', { start: tacoma, startFetchedAt: 1_000 })
    const stored = toStored(priya)
    expect(stored.start).toEqual({
      placeId: 'ChIJaxejF-9UkFQRBgv-7T_oa3U',
      lat: 47.27,
      lng: -122.49,
      fetchedAt: 1_000,
    })
    const json = JSON.stringify(stored)
    expect(json).not.toContain('Proctor District')
    expect(json).not.toContain('Somewhere')
  })

  it('leaves out the parking details a drive-and-park spot carries', () => {
    const lot = { ...northgate, parking: { free: true, lot: true } } as unknown as Place
    const json = JSON.stringify(toStored(makePerson('Noam', { start: lot })))
    expect(json).not.toContain('parking')
  })

  it('stamps coordinates it has no date for with the time they were stored', () => {
    const stored = toStored(makePerson('Noam', { start: northgate }), 42)
    expect(stored.start?.fetchedAt).toBe(42)
  })

  it('comes back with the name this session looked up, or a placeholder until then', () => {
    const stored = toStored(makePerson('Priya', { start: tacoma, loadMin: 5 }), 7)
    const looked = fromStored(stored, 'Proctor District')
    expect(looked.start).toEqual({
      name: 'Proctor District',
      location: { lat: 47.27, lng: -122.49 },
      placeId: 'ChIJaxejF-9UkFQRBgv-7T_oa3U',
    })
    expect(looked).toMatchObject({ name: 'Priya', startFetchedAt: 7, loadMin: 5 })
    expect(fromStored(stored).start?.name).toBe("Priya's start")
  })
})
