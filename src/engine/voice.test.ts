import { describe, expect, it } from 'vitest'
import { DEMO_TRIPS } from '../demo'
import { MockProvider } from '../providers/mock'
import type { RoutingProvider } from '../providers/RoutingProvider'
import type { CostSettings, Friend, TravelOption } from '../types'
import { buildCombined, planDirection, type DirectionInput, type DirectionResult } from './optimizer'
import { reconcileReturn } from './returnLeg'
import { friendShareText } from './shareText'
import { speaker, voice } from './voice'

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

describe('voice', () => {
  it('talks to the driver as "you" by default', () => {
    const d = voice()
    expect([d.who, d.Who, d.whose, d.Whose, d.v('handle', 'handles')]).toEqual([
      'you', 'You', 'your', 'Your', 'handle',
    ])
  })

  it('names the driver when the reader is someone else', () => {
    const d = voice('Priya')
    expect([d.who, d.Who, d.whose, d.Whose, d.v('handle', 'handles')]).toEqual([
      'Priya', 'Priya', "Priya's", "Priya's", 'handles',
    ])
    expect(voice('  ').self).toBe(true)
  })

  it('has a first-person twin for the texts a driver sends', () => {
    expect(speaker()).toMatchObject({ I: 'I', me: 'me', my: 'my', mine: 'mine' })
    expect(speaker('Priya')).toMatchObject({ I: 'Priya', me: 'Priya', my: "Priya's", mine: "Priya's" })
  })
})

/** Every sentence a whole plan puts on screen, planned on the mock. */
async function planCopy(label: string, driverName?: string): Promise<string[]> {
  const trip = DEMO_TRIPS.find((t) => t.label.startsWith(label))!
  const provider: RoutingProvider = new MockProvider()
  const friends: Friend[] = trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } }))
  const settings = { ...SETTINGS, ...trip.settings }
  const venue = await provider.arrivalPoint(trip.destination, 'dropoff')
  const common = { friends, settings, roundTrip: true, ...(driverName ? { driverName } : {}) }
  const outInput: DirectionInput = {
    ...common,
    direction: 'outbound',
    driverFrom: trip.origin,
    driverTo: venue,
    arriveBy: new Date('2026-10-03T23:00:00Z'),
  }
  const out = await planDirection(provider, outInput)
  const retInput: DirectionInput = {
    ...common,
    direction: 'return',
    driverFrom: venue,
    driverTo: trip.origin,
    departAt: new Date('2026-10-04T04:00:00Z'),
    outboundOptions: Object.fromEntries(out.friendPlans.map((fp) => [fp.friendId, fp.options])),
  }
  const ret = await planDirection(provider, retInput)
  const top = (r: DirectionResult) => Object.fromEntries(r.friendPlans.map((fp) => [fp.friendId, fp.options[0]?.id ?? '']))
  const selOut = top(out)
  const selRet = top(ret)
  reconcileReturn(out, ret, selOut, selRet, outInput)
  const pick = (r: DirectionResult, sel: Record<string, string>) =>
    r.friendPlans.map((fp) => fp.options.find((o) => o.id === sel[fp.friendId])).filter((o): o is TravelOption => !!o)
  const plans = [
    await buildCombined(provider, outInput, out.base, pick(out, selOut), friends, out.departApprox),
    await buildCombined(provider, retInput, ret.base, pick(ret, selRet), friends, ret.departApprox),
  ]

  const copy: string[] = []
  for (const r of [out, ret]) {
    for (const fp of r.friendPlans) {
      if (fp.error) copy.push(fp.error)
      copy.push(...(fp.failures ?? []))
      for (const o of fp.options) {
        copy.push(o.title, o.reason, ...o.warnings)
        if (o.blockedReason) copy.push(o.blockedReason)
        if (o.strandsReason) copy.push(o.strandsReason)
      }
    }
  }
  for (const p of plans) copy.push(...p.timeline.map((ev) => ev.text))
  return copy
}

// Presets chosen for spread: door pickups and no transit, riders who come to the
// driver and leave cars there, transit meetups, and a cab across the water.
const SPREAD = ['Tenafly → Mountain Creek', 'Seattle → Stevens Pass', 'Tenafly → Xfinity', 'Magnolia → Lumen Field']

describe('plan copy when someone else drives', () => {
  it('still says "you" when the reader is the driver', async () => {
    const copy = (await Promise.all(SPREAD.map((p) => planCopy(p)))).flat()
    expect(copy.some((s) => /\byou\b/i.test(s))).toBe(true)
  })

  it('never tells the reader they are the one driving', async () => {
    for (const label of SPREAD) {
      const copy = await planCopy(label, 'Priya')
      expect(copy.filter((s) => /\byou(r)?\b/i.test(s)), label).toEqual([])
      expect(copy.some((s) => s.includes('Priya')), label).toBe(true)
    }
  })
})

describe('share text when someone else drives', () => {
  it('names the driver instead of speaking as them', async () => {
    const trip = DEMO_TRIPS.find((t) => t.label.startsWith('Tenafly → Mountain Creek'))!
    const provider = new MockProvider()
    const friends: Friend[] = trip.friends.map((f) => ({ id: f.name, name: f.name, place: f.place, modes: { ...f.modes } }))
    const input: DirectionInput = {
      direction: 'outbound',
      driverFrom: trip.origin,
      driverTo: trip.destination,
      arriveBy: new Date('2026-10-03T13:00:00Z'),
      friends,
      settings: SETTINGS,
      roundTrip: false,
    }
    const out = await planDirection(provider, input)
    const chosen = out.friendPlans.map((fp) => fp.options[0])
    const plan = await buildCombined(provider, input, out.base, chosen, friends, out.departApprox)
    // Gil has every mode switched off, so the only way in is the driver's door pickup.
    const args = { friend: friends[1], destination: trip.destination, outOption: chosen[1], outPlan: plan }

    expect(friendShareText(args)).toMatch(/\bI('ll)?\b/)
    const theirs = friendShareText({ ...args, driverName: 'Priya' })
    expect(theirs).toContain('Priya')
    expect(theirs).not.toMatch(/\bI('ll)?\b|\bme\b|\bmy\b|\bmine\b/)
  })
})
