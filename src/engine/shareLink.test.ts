import { describe, expect, it } from 'vitest'
import { makePerson } from '../people'
import type { Place } from '../types'
import { decodeTrip, encodeTrip, packJson, type TripSnapshot } from './shareLink'

const home: Place = { name: '3441 33rd Ave W', location: { lat: 47.65, lng: -122.4 } }
const pass: Place = { name: 'Stevens Pass', location: { lat: 47.74, lng: -121.09 } }
const sloop: Place = { name: 'Sloop Tavern', location: { lat: 47.67, lng: -122.39 } }

const when = { eventDate: '2026-09-19', arriveBy: '11:30', roundTrip: true, returnDate: '', returnAt: '16:00' }

describe('trip links', () => {
  it('round-trips everyone and who drives', () => {
    const me = makePerson('Itay', { start: home })
    const tyler = makePerson('Tyler', { start: sloop, canDrive: false, seats: 0 })
    const snap: TripSnapshot = { v: 2, people: [me, tyler], driverId: tyler.id, destination: pass, ...when }
    // Tyler can't drive, but a link records a choice rather than judging it.
    expect(decodeTrip(encodeTrip(snap))).toEqual(snap)
  })

  it('still opens a link made before people existed, with its start point as a driving "You"', () => {
    const v1 = packJson({
      v: 1,
      origin: home,
      destination: pass,
      ...when,
      friends: [{ id: 'friend-1', name: 'Tyler', place: sloop, modes: { drive: true, transit: true, taxi: false } }],
    })
    const snap = decodeTrip(v1)
    expect(snap?.v).toBe(2)
    expect(snap?.people.map((p) => [p.name, p.start?.name, p.canDrive])).toEqual([
      ['You', '3441 33rd Ave W', true],
      ['Tyler', 'Sloop Tavern', true],
    ])
    expect(snap?.driverId).toBe(snap?.people[0].id)
    expect(snap?.people[1]).toMatchObject({ id: 'friend-1', modes: { transit: true, taxi: false } })
  })

  it('refuses a link whose driver is missing or whose people are malformed', () => {
    const me = makePerson('Itay', { start: home })
    expect(decodeTrip(packJson({ v: 2, people: [me], driverId: 'nobody', destination: pass, ...when }))).toBeNull()
    expect(decodeTrip(packJson({ v: 2, people: [{ id: 'x' }], driverId: 'x', destination: pass, ...when }))).toBeNull()
    expect(decodeTrip(packJson({ v: 3, people: [me], driverId: me.id, destination: pass, ...when }))).toBeNull()
  })
})
