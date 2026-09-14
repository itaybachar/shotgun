import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CostSettings, LatLng } from '../types'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import { QuotaError, type MatrixRequest, type RoutingProvider } from '../providers/RoutingProvider'
import { failuresOf, runPlan, type PlanArgs } from '../planTrip'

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

const trip = DEMO_TRIPS.find((t) => t.label.startsWith('Seattle → Stevens Pass'))!
const args: PlanArgs = {
  origin: trip.origin,
  destination: trip.destination,
  riders: trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } })),
  arrive: new Date('2026-10-03T16:00:00Z'),
  returnDepart: new Date('2026-10-03T23:00:00Z'),
  settings: { ...SETTINGS, ...trip.settings },
  seats: 4,
}

/** The mock, except every matrix lookup fails the given way. */
function failingMatrix(error: () => Error): RoutingProvider {
  const mock = new MockProvider()
  return Object.assign(Object.create(mock) as MockProvider, {
    matrix: (_origins: LatLng[], _destinations: LatLng[], _req: MatrixRequest) => Promise.reject(error()),
  })
}

const bundleOf = (planned: Awaited<ReturnType<typeof runPlan>>) => ({
  out: planned.out,
  ret: planned.ret,
  friends: planned.outInput.friends,
})

describe('a lookup that fails mid-plan', () => {
  // Every failure is logged with Google's words; the tests don't need to read them.
  beforeAll(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
  afterAll(() => vi.restoreAllMocks())

  it('carries on past an ordinary failure, and names every rider missing options', async () => {
    const planned = await runPlan(failingMatrix(() => new Error('boom')), args)
    const failed = failuresOf(bundleOf(planned))
    expect(new Set(failed.map((f) => f.name))).toEqual(new Set(['Itay', 'Tyler', 'Theo']))
    // The way home follows the way there and looks nothing up per rider, so it has nothing to fail.
    expect(new Set(failed.map((f) => f.direction))).toEqual(new Set(['outbound']))
    expect(failed.flatMap((f) => f.failures).join(' ')).toMatch(/Drive times unavailable/)
  })

  it('stops at a spent quota instead of finishing without what it would have found', async () => {
    await expect(runPlan(failingMatrix(() => new QuotaError('spent')), args)).rejects.toBeInstanceOf(QuotaError)
  })

  it('has nothing to report when every lookup answered', async () => {
    expect(failuresOf(bundleOf(await runPlan(new MockProvider(), args)))).toEqual([])
  })
})
