import { describe, expect, it } from 'vitest'
import { previewOf } from './preview'
import type { CarpoolView } from './model'

const carpool = (title?: string, people = 1): CarpoolView => ({
  id: 'H7rW2P9l4fV',
  version: 1,
  trip: {
    organizerName: 'Itay',
    ...(title ? { title } : {}),
    destination: { placeId: 'ChIJDaQL2StdkFQRZ5c7p9U5LQ8', lat: 47.74, lng: -121.09, fetchedAt: 0 },
    eventDate: '2026-09-19',
    arriveBy: '11:30',
    roundTrip: true,
    returnDate: '',
    returnAt: '16:00',
  },
  people: Array.from({ length: people }, (_, i) => ({
    id: `p0000000${i}`,
    name: `P${i}`,
    start: null,
    canDrive: false,
    seats: 0,
    modes: { transit: true, taxi: true },
  })),
})

describe('carpool previews', () => {
  it("lead with the organizer's own words", () => {
    expect(previewOf(carpool('Ski day', 3))).toEqual({
      title: 'Itay started a carpool: Ski day',
      description: "Sat, Sep 19 · 3 people in so far — add where you're leaving from, and Shotgun works out who picks up whom.",
      pageTitle: 'Ski day · Shotgun',
    })
  })

  it('manage without a title', () => {
    const p = previewOf(carpool())
    expect(p.title).toBe('Itay started a carpool')
    expect(p.pageTitle).toBe("Itay's carpool · Shotgun")
    expect(p.description).toMatch(/^Sat, Sep 19 · 1 person in so far/)
  })

  it("never name the destination — that's Google's, and not ours to keep", () => {
    const text = JSON.stringify(previewOf(carpool('Ski day')))
    expect(text).not.toMatch(/Stevens|ChIJ|47\.74/)
  })
})
