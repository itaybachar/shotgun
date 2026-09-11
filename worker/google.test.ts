import { describe, expect, it } from 'vitest'
import { pickNavigationPoint, type NavigationPoint } from './google'

const point = (lat: number, lng: number, travelModes: string[], usages?: string[]): NavigationPoint => ({
  location: { latitude: lat, longitude: lng },
  travelModes,
  usages,
})

describe('pickNavigationPoint', () => {
  it('prefers a drivable point tagged for what the car is doing', () => {
    const points = [point(1, 1, ['DRIVE'], ['PICKUP']), point(2, 2, ['DRIVE', 'WALK'], ['DROPOFF'])]
    expect(pickNavigationPoint(points, 'dropoff')).toEqual({ lat: 2, lng: 2 })
    expect(pickNavigationPoint(points, 'pickup')).toEqual({ lat: 1, lng: 1 })
  })

  // Usage tags came back on only one of four venues probed live, so the
  // fallback is the common path, not the exception.
  it('falls back to the first drivable point when nothing carries the tag', () => {
    const points = [point(1, 1, ['WALK']), point(2, 2, ['DRIVE']), point(3, 3, ['DRIVE'])]
    expect(pickNavigationPoint(points, 'parking')).toEqual({ lat: 2, lng: 2 })
  })

  it('never picks a point a car cannot use', () => {
    expect(pickNavigationPoint([point(1, 1, ['WALK'], ['DROPOFF'])], 'dropoff')).toBeNull()
    expect(pickNavigationPoint([], 'dropoff')).toBeNull()
  })

  it('ignores a point without coordinates', () => {
    expect(pickNavigationPoint([{ travelModes: ['DRIVE'], usages: ['DROPOFF'] }], 'dropoff')).toBeNull()
  })
})
