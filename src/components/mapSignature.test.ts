import { describe, expect, it } from 'vitest'
import { overlaySignature, type OverlayInputs } from './mapSignature'
import type { Friend, Place, TravelOption } from '../types'

const place = (name: string, lat: number, lng: number): Place => ({ name, location: { lat, lng } })

const friend = (id: string, name: string, lat: number, lng: number): Friend => ({
  id,
  name,
  place: place(`${name}'s`, lat, lng),
  modes: { drive: true, transit: true, taxi: true },
})

const option = (friendId: string, kind: TravelOption['kind'], spot: Place | undefined): TravelOption => ({
  id: `${friendId}-${kind}`,
  kind,
  friendId,
  title: 'a way',
  ...(spot ? { meetingPoint: spot } : {}),
  driverAddedMin: 4,
  friendMin: 12,
  riderTotalMin: 12,
  waitMin: 0,
  totalScoreMin: 16,
  reason: 'because',
  warnings: [],
})

/** Rebuilt from scratch every call, the way both callers build theirs. */
const inputs = (): OverlayInputs => ({
  route: {
    durationMin: 27,
    distanceKm: 9.1,
    path: [
      { lat: 40.73, lng: -74.03 },
      { lat: 40.74, lng: -74.17 },
    ],
  },
  driverFrom: place('Hoboken Terminal', 40.735, -74.027),
  driverTo: place('Newark Penn Station', 40.734, -74.164),
  friends: [friend('f1', 'Maya', 40.72, -74.05), friend('f2', 'Sam', 40.69, -74.18)],
  selectedOptions: [
    option('f1', 'meet-drive', place('Grove St', 40.719, -74.043)),
    option('f2', 'direct', place("Sam's", 40.69, -74.18)),
  ],
})

describe('what the map is drawn from', () => {
  it('is the same across re-renders, though the arrays are new each time', () => {
    // The bug: MapView depended on the arrays, so identical content with a new
    // identity tore every overlay off the map — GO and END blinked on any
    // re-render, including opening and closing the options block.
    expect(overlaySignature(inputs())).toBe(overlaySignature(inputs()))
  })

  it('changes when a meeting point moves', () => {
    const moved = inputs()
    moved.selectedOptions[0] = option('f1', 'meet-drive', place('Newport', 40.727, -74.034))
    expect(overlaySignature(moved)).not.toBe(overlaySignature(inputs()))
  })

  it("changes when an option's kind does, since that decides the feeder leg", () => {
    const direct = inputs()
    direct.selectedOptions[0] = option('f1', 'direct', place('Grove St', 40.719, -74.043))
    expect(overlaySignature(direct)).not.toBe(overlaySignature(inputs()))
  })

  it('changes when a rider joins, leaves, or is reordered into another colour', () => {
    const base = overlaySignature(inputs())

    const joined = inputs()
    joined.friends = [...joined.friends, friend('f3', 'Nina', 40.7, -74.2)]
    expect(overlaySignature(joined)).not.toBe(base)

    const left = inputs()
    left.friends = left.friends.slice(0, 1)
    left.selectedOptions = left.selectedOptions.slice(0, 1)
    expect(overlaySignature(left)).not.toBe(base)

    // Colour comes from the position in `friends`, so the order is drawn too.
    const swapped = inputs()
    swapped.friends = [swapped.friends[1], swapped.friends[0]]
    expect(overlaySignature(swapped)).not.toBe(base)
  })

  it('changes when the route does, and when a marker label would', () => {
    const rerouted = inputs()
    rerouted.route = { ...rerouted.route, durationMin: 31 }
    expect(overlaySignature(rerouted)).not.toBe(overlaySignature(inputs()))

    const renamed = inputs()
    renamed.friends[0] = friend('f1', 'Priya', 40.72, -74.05)
    expect(overlaySignature(renamed)).not.toBe(overlaySignature(inputs()))
  })

  it('ignores a rename the map never shows', () => {
    // Only the initial reaches a marker, so "Maya" → "Maya K." draws the same.
    const renamed = inputs()
    renamed.friends[0] = friend('f1', 'Maya K.', 40.72, -74.05)
    expect(overlaySignature(renamed)).toBe(overlaySignature(inputs()))
  })
})
