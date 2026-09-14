import { describe, expect, it } from 'vitest'
import type { CombinedPlan, Friend, Place, TravelOption } from '../types'
import { friendShareText, stubFromPlan } from './shareText'

const theo: Friend = {
  id: 'theo',
  name: 'Theo',
  place: { name: 'Green Lake', location: { lat: 47.68, lng: -122.33 } },
  modes: { drive: true, transit: true, taxi: false },
}
const pass: Place = { name: 'Stevens Pass', location: { lat: 47.74, lng: -121.09 } }

describe('crediting Google Maps', () => {
  it('signs off live plans with the credit Google requires off its map', () => {
    expect(friendShareText({ friend: theo, destination: pass })).toMatch(/via Google Maps$/)
  })

  it('never credits Google for a plan made from demo data', () => {
    expect(friendShareText({ friend: theo, destination: pass, demo: true })).not.toContain('Google')
  })

  it('marks demo tickets so the stub leaves the credit off, and leaves live ones unmarked', () => {
    expect(stubFromPlan({ friend: theo, destination: pass, demo: true }).demo).toBe(true)
    expect(stubFromPlan({ friend: theo, destination: pass }).demo).toBeUndefined()
  })
})

describe("the ticket's ride home", () => {
  const arjuns: Place = { name: "Arjun's place", location: { lat: 47.63, lng: -122.36 } }
  // Only what the home lines read: when the car gets back, and where it stops.
  const home = {
    depart: new Date('2026-09-19T23:00:00Z'),
    arrive: new Date('2026-09-20T00:40:00Z'),
    stops: [],
  } as unknown as CombinedPlan
  const cameOver = (patch: Partial<TravelOption>): TravelOption => ({
    id: 'theo:meet-driver',
    kind: 'meet-driver',
    friendId: 'theo',
    title: '',
    meetingPoint: arjuns,
    driverAddedMin: 0,
    friendMin: 16,
    waitMin: 0,
    totalScoreMin: 0,
    reason: '',
    warnings: [],
    riderTotalMin: 16,
    ...patch,
  })
  const lines = (o: TravelOption) =>
    stubFromPlan({ friend: theo, destination: pass, retOption: o, retPlan: home, driverName: 'Arjun' }).home!.map((l) => l.text)

  it("finds a rider's car where they left it, then gets them home", () => {
    expect(lines(cameOver({ bringsOwnCar: true, riderMode: 'driving' }))).toEqual([
      "you and Arjun get back to Arjun's place — your car is right there",
      "you're home",
    ])
  })

  it('says how a rider without a car gets home from there', () => {
    expect(lines(cameOver({ riderMode: 'driving' }))[1]).toBe("you're home (your own way from Arjun's)")
  })
})
