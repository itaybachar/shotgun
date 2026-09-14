import { describe, expect, it } from 'vitest'
import type { TransitStep } from '../types'
import { coalesceWalks, pointLabel, readTolls, transitWindow, type AddressPart } from './googleParse'

describe('readTolls', () => {
  it('reads a route without tollInfo as toll-free', () => {
    expect(readTolls(undefined)).toBe(0)
    expect(readTolls({})).toBe(0)
  })

  it('reads tollInfo without a price as tolled but unpriced, never as zero', () => {
    expect(readTolls({ tollInfo: {} })).toBeNull()
    expect(readTolls({ tollInfo: { estimatedPrices: [] } })).toBeNull()
  })

  it('sums every USD price, units plus nanos', () => {
    const advisory = {
      tollInfo: {
        estimatedPrices: [
          { currencyCode: 'USD', units: 4, nanos: 500_000_000 },
          { currencyCode: 'USD', units: 16 },
        ],
      },
    }
    expect(readTolls(advisory)).toBeCloseTo(20.5)
  })

  it('accepts the REST spelling, with string units', () => {
    const advisory = { tollInfo: { estimatedPrice: [{ currencyCode: 'USD', units: '1', nanos: 500_000_000 }] } }
    expect(readTolls(advisory)).toBeCloseTo(1.5)
  })

  it('skips prices in other currencies', () => {
    const advisory = {
      tollInfo: {
        estimatedPrices: [
          { currencyCode: 'CAD', units: 9 },
          { currencyCode: 'USD', units: 3 },
        ],
      },
    }
    expect(readTolls(advisory)).toBe(3)
  })
})

const walk = (durationMin: number): TransitStep => ({ kind: 'walk', label: 'Walk', durationMin })
const ride = (lineName: string, durationMin: number, depart?: string, arrive?: string): TransitStep => ({
  kind: 'transit',
  label: lineName,
  lineName,
  durationMin,
  departTime: depart ? new Date(depart) : undefined,
  arriveTime: arrive ? new Date(arrive) : undefined,
})

describe('coalesceWalks', () => {
  // The Bainbridge itinerary came back as ten steps, seven of them walks under
  // a minute. It should read "1m · ferry · 2m · H Line · 15m".
  it('folds each run of walking into one leg', () => {
    const steps = [walk(0.4), walk(0.3), walk(0.5), ride('Ferry', 35), walk(0.2), walk(1.5), ride('H Line', 20), walk(15)]
    const out = coalesceWalks(steps)
    expect(out.map((s) => s.kind)).toEqual(['walk', 'transit', 'walk', 'transit', 'walk'])
    expect(out[0].durationMin).toBeCloseTo(1.2)
    expect(out[2].durationMin).toBeCloseTo(1.7)
    expect(out[4].durationMin).toBe(15)
  })

  it('drops a walk too short to show, but never a ride', () => {
    const out = coalesceWalks([walk(0.2), ride('Bus 12', 10), walk(0.1)])
    expect(out).toHaveLength(1)
    expect(out[0].lineName).toBe('Bus 12')
  })

  it('leaves the steps it was given untouched', () => {
    const steps = [walk(0.4), walk(0.3), ride('Ferry', 35)]
    coalesceWalks(steps)
    expect(steps.map((s) => s.durationMin)).toEqual([0.4, 0.3, 35])
  })
})

describe('transitWindow', () => {
  it('stretches the first boarding and the last arrival over the walks at each end', () => {
    const steps = [
      walk(6),
      ride('Rail 140', 40, '2026-10-03T16:00:00Z', '2026-10-03T16:40:00Z'),
      walk(8),
      ride('Bus 12', 15, '2026-10-03T16:55:00Z', '2026-10-03T17:10:00Z'),
      walk(5),
    ]
    const w = transitWindow(steps)
    expect(w.departureTime?.toISOString()).toBe('2026-10-03T15:54:00.000Z')
    expect(w.arrivalTime?.toISOString()).toBe('2026-10-03T17:15:00.000Z')
  })

  it('has no window when nothing is on a schedule', () => {
    expect(transitWindow([walk(12)])).toEqual({})
  })

  it('leaves an end open when its ride has no time', () => {
    const w = transitWindow([walk(3), ride('Ferry', 35), walk(2)])
    expect(w.departureTime).toBeUndefined()
    expect(w.arrivalTime).toBeUndefined()
  })
})

const part = (name: string, ...types: string[]): AddressPart => ({ long_name: name, short_name: name, types })
const wa: AddressPart = { long_name: 'Washington', short_name: 'WA', types: ['administrative_area_level_1'] }

describe('naming a point nobody named', () => {
  it('puts a neighborhood with its city, not its state', () => {
    expect(pointLabel([part('Adams', 'neighborhood'), part('Seattle', 'locality'), wa], '')).toBe('Adams, Seattle')
  })

  it('takes a sublocality the same way', () => {
    expect(pointLabel([part('Williamsburg', 'sublocality'), part('Brooklyn', 'locality')], '')).toBe('Williamsburg, Brooklyn')
  })

  it('gives a city on its own its state', () => {
    expect(pointLabel([part('Skykomish', 'locality'), wa], '')).toBe('Skykomish, WA')
    expect(pointLabel([part('Seattle', 'neighborhood'), part('Seattle', 'locality'), wa], '')).toBe('Seattle, WA')
  })

  it('falls back to the start of the address', () => {
    expect(pointLabel([], 'US-2, Skykomish, WA 98288, USA')).toBe('US-2, Skykomish')
  })
})
