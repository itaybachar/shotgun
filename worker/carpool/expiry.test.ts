import { describe, expect, it } from 'vitest'
import type { StoredPlace } from '../../src/people'
import { applyRefresh, dueForRefresh, expiresAt, nextAlarmOf } from './expiry'
import type { CarpoolState } from './model'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 8, 11, 12)

const place = (fetchedAt: number, placeId?: string): StoredPlace => ({
  ...(placeId ? { placeId } : {}),
  lat: 47.6,
  lng: -122.3,
  fetchedAt,
})

function carpool(over: Partial<CarpoolState> = {}): CarpoolState {
  return {
    id: 'H7rW2P9l4fV',
    createdAt: NOW,
    version: 5,
    adminHash: 'admin',
    trip: {
      organizerName: 'Itay',
      destination: place(NOW, 'ChIJdest'),
      eventDate: '2026-10-17',
      arriveBy: '11:30',
      roundTrip: true,
      returnDate: '2026-10-18',
      returnAt: '16:00',
    },
    driverId: 'pItay0000',
    members: [
      { person: { id: 'pItay0000', name: 'Itay', start: place(NOW, 'ChIJitay'), canDrive: true, seats: 4, modes: { transit: true, taxi: true } } },
      { person: { id: 'pPriya000', name: 'Priya', start: place(NOW), canDrive: false, seats: 0, modes: { transit: true, taxi: true } }, tokenHash: 'p' },
    ],
    ...over,
  }
}

describe('when a carpool ends', () => {
  it('is a few days after its last day, wherever that day ends last', () => {
    expect(expiresAt(carpool().trip)).toBe(Date.UTC(2026, 9, 18) + DAY + 12 * 3_600_000 + 3 * DAY)
    const oneWay = { ...carpool().trip, roundTrip: false }
    expect(expiresAt(oneWay)).toBe(Date.UTC(2026, 9, 17) + DAY + 12 * 3_600_000 + 3 * DAY)
  })

  it("wakes to refresh coordinates before they're 30 days old, if the trip is further off than that", () => {
    expect(nextAlarmOf(carpool())).toBe(NOW + 29 * DAY)
    const soon = carpool({ trip: { ...carpool().trip, eventDate: '2026-09-19', returnDate: '' } })
    expect(nextAlarmOf(soon)).toBe(expiresAt(soon.trip))
  })
})

describe('refreshing coordinates', () => {
  const later = NOW + 29 * DAY

  it('finds every coordinate that is due', () => {
    expect(dueForRefresh(carpool(), later)).toHaveLength(3)
    expect(dueForRefresh(carpool(), NOW + DAY)).toHaveLength(0)
  })

  it('takes fresh coordinates without calling it a change', () => {
    const s = carpool()
    const next = applyRefresh(s, (p) => ({ ...p, lat: 47.61, fetchedAt: later }))
    expect(next?.version).toBe(5)
    expect(next?.trip.destination).toMatchObject({ lat: 47.61, fetchedAt: later, placeId: 'ChIJdest' })
  })

  it("lets go of a start it can't refresh, and says so to a plan that relied on it", () => {
    const planned = carpool({ plan: { basedOn: 5, plannedAt: NOW, driverId: 'pItay0000', venue: place(later, 'ChIJdest'), out: { pPriya000: { kind: 'direct' } } } })
    const next = applyRefresh(planned, (p) => (p.placeId ? { ...p, fetchedAt: later } : null))
    expect(next?.members[1].person.start).toBeNull()
    expect(next?.version).toBe(6)
    expect(next?.staleBecause).toBe("Priya needs to add where they're leaving from again")
  })

  it('withdraws a plan whose meeting spot can no longer be kept', () => {
    const spot = place(NOW)
    const planned = carpool({ plan: { basedOn: 5, plannedAt: NOW, driverId: 'pItay0000', venue: place(NOW, 'ChIJdest'), out: { pPriya000: { kind: 'meet-transit', spot } } } })
    const next = applyRefresh(planned, (p) => (p === spot ? null : undefined))
    expect(next?.plan).toBeUndefined()
    expect(next?.version).toBe(6)
  })

  it('gives up the carpool when the destination itself is gone', () => {
    const s = carpool()
    expect(applyRefresh(s, (p) => (p === s.trip.destination ? null : undefined))).toBeNull()
  })
})
