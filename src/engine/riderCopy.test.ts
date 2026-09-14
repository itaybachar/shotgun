import { describe, expect, it } from 'vitest'
import type { CostSettings, TravelOption } from '../types'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import { runPlan } from '../planTrip'
import { decisionOf } from './rebuild'
import { riderCopy, votePhrase } from './riderCopy'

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

/** Every way the engine finds on a preset where every kind turns up, as Arjun's riders would be handed them. */
async function everyOption(): Promise<TravelOption[]> {
  const trip = DEMO_TRIPS.find((t) => t.label.startsWith('Magnolia → Bongos'))!
  const planned = await runPlan(new MockProvider(), {
    origin: trip.origin,
    destination: trip.destination,
    riders: trip.friends.map((f) => ({
      id: f.name,
      name: f.name,
      place: f.place,
      modes: { drive: true, transit: true, taxi: true },
    })),
    arrive: new Date('2026-10-03T16:00:00Z'),
    returnDepart: new Date('2026-10-03T23:00:00Z'),
    settings: { ...SETTINGS, ...trip.settings },
    seats: 4,
    driverName: 'Arjun',
  })
  return planned.out.friendPlans.flatMap((fp) => fp.options)
}

/** By kind, and for coming to the driver's place, how: "meet-driver:car", "meet-driver:transit". */
const byKey = (options: TravelOption[]) =>
  new Map(
    options.map((o) => [o.kind === 'meet-driver' ? `${o.kind}:${o.bringsOwnCar ? 'car' : o.riderMode}` : o.kind, o]),
  )

describe("an option in its rider's words", () => {
  it('talks to the rider, never about them, in one sentence and at most one note', async () => {
    const options = await everyOption()
    expect(new Set(options.map((o) => o.kind)).size).toBe(7)
    for (const o of options) {
      const copy = riderCopy(o, { driver: 'Arjun', roundTrip: true })
      const words = [copy.title, copy.reason, ...copy.warnings].join(' ')
      for (const name of ['Tyler', 'Jonah', 'They', 'their']) expect(words, o.id).not.toContain(name)
      expect(copy.reason, o.id).toMatch(/\byou\b/i)
      expect(copy.reason.split(/\.\s/).length, o.id).toBe(1)
      expect(copy.warnings.length, o.id).toBeLessThanOrEqual(1)
    }
  })

  it('says what each way asks of them', async () => {
    const options = byKey(await everyOption())
    const trip = { driver: 'Arjun', roundTrip: true }
    const get = (key: string) => {
      const o = options.get(key)
      if (!o) throw new Error(`The preset has no ${key} option`)
      return o
    }
    const say = (key: string) => riderCopy(get(key), trip)
    expect(say('direct').reason).toBe('Arjun picks you up at your door.')
    expect(say('meet-driver:car').title).toBe("Drive to Arjun's place")
    expect(say('meet-driver:car').warnings[0]).toMatch(/^Your car stays (at|on the street near) Arjun's place for the trip\.$/)
    const spot = get('meet-drive').meetingPoint!.name
    expect(say('meet-drive').reason).toContain(`You drive to ${spot}`)
    expect(say('meet-drive').warnings).toEqual([`Your car stays at ${spot} until the ride home.`])
    expect(riderCopy(get('meet-drive'), { ...trip, roundTrip: false }).warnings).toEqual([
      "You'll need to get back to your car afterwards.",
    ])
    expect(say('full-transit').title).toBe('Transit all the way')
    expect(say('own-car').warnings).toEqual(["You're not in the car, so you're not part of its cost split."])
  })
})

describe('a vote in a few words', () => {
  it('names every way from what a vote keeps', async () => {
    for (const o of await everyOption()) {
      const phrase = votePhrase(decisionOf(o), 'Arjun', o.meetingPoint?.name ?? 'the meeting spot')
      expect(phrase, o.id).toMatch(/^[a-z]/)
      expect(phrase, o.id).not.toMatch(/\bthey\b|\btheir\b/)
    }
    expect(votePhrase({ kind: 'meet-driver', bringsOwnCar: true }, 'Arjun', '')).toBe("drive to Arjun's place")
    expect(votePhrase({ kind: 'meet-driver', riderMode: 'transit' }, 'Arjun', '')).toBe("transit to Arjun's place")
    expect(votePhrase({ kind: 'meet-drive' }, 'Arjun', 'P+R Houghton')).toBe('drive & park at P+R Houghton')
    expect(votePhrase({ kind: 'direct' }, 'Arjun', '')).toBe('door pickup')
  })
})
