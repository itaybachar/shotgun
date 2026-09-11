import { describe, expect, it } from 'vitest'
import type { Friend, Place } from '../types'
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
