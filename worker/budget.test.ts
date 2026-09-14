import { describe, expect, it } from 'vitest'
import { decide, nextDayReset, nextMonthReset, pacificKeys } from './budget'
import type { Units } from '../src/engine/cost'

describe('the Pacific calendar', () => {
  it('counts a plan against the Pacific date, not the UTC one', () => {
    // 05:00 UTC on the 11th is still the evening of the 10th in Seattle.
    expect(pacificKeys(new Date('2026-09-11T05:00:00Z'))).toEqual({ day: '2026-09-10', month: '2026-09' })
  })

  it('reopens at Pacific midnight', () => {
    expect(nextDayReset(new Date('2026-09-10T20:00:00Z')).toISOString()).toBe('2026-09-11T07:00:00.000Z')
  })

  // Sunday 1 November 2026 is 25 hours long in Seattle: midnight going in is
  // daylight time, midnight coming out is standard time.
  it('keeps to midnight across the night the clocks go back', () => {
    expect(nextDayReset(new Date('2026-10-31T20:00:00Z')).toISOString()).toBe('2026-11-01T07:00:00.000Z')
    expect(nextDayReset(new Date('2026-11-01T12:00:00Z')).toISOString()).toBe('2026-11-02T08:00:00.000Z')
  })

  it('rolls the month over, and the year', () => {
    expect(nextMonthReset(new Date('2026-09-10T20:00:00Z')).toISOString()).toBe('2026-10-01T07:00:00.000Z')
    expect(nextMonthReset(new Date('2026-12-15T20:00:00Z')).toISOString()).toBe('2027-01-01T08:00:00.000Z')
  })
})

const units = (elements: number, routes: number, nearby: number): Units => ({ elements, routes, nearby })

describe('decide', () => {
  const limits = { day: units(320, 300, 30), month: units(10_000, 5_000, 1_000) }
  const now = new Date('2026-09-10T20:00:00Z')
  const plan = units(36, 24, 6)
  const quiet = { day: units(0, 0, 0), month: units(0, 0, 0) }

  it('grants a claim that fits every cap', () => {
    expect(decide(quiet, limits, now, plan)).toEqual({ ok: true })
  })

  it('closes for the day at whichever daily cap the claim would pass, and names it', () => {
    expect(decide({ day: units(300, 10, 0), month: units(300, 10, 0) }, limits, now, plan)).toEqual({
      ok: false,
      scope: 'day',
      unit: 'elements',
      resetAt: '2026-09-11T07:00:00.000Z',
    })
    expect(decide({ day: units(0, 290, 0), month: units(0, 290, 0) }, limits, now, plan)).toMatchObject({
      ok: false,
      unit: 'routes',
    })
  })

  it("refuses a claim the day can't cover whole, rather than overspending on part of it", () => {
    const used = { day: units(290, 0, 0), month: units(290, 0, 0) }
    expect(decide(used, limits, now, plan)).toMatchObject({ ok: false, scope: 'day' })
    // The same day still has room for work that costs less.
    expect(decide(used, limits, now, units(30, 5, 0))).toEqual({ ok: true })
  })

  it("lets through work that doesn't spend what's run out", () => {
    // Every matrix element is gone, but working out times needs only routes.
    const used = { day: units(320, 100, 0), month: units(320, 100, 0) }
    expect(decide(used, limits, now, units(0, 7, 0))).toEqual({ ok: true })
  })

  it('closes for the month at a monthly cap, however quiet the day', () => {
    expect(decide({ day: units(0, 0, 0), month: units(10_000, 0, 0) }, limits, now, plan)).toEqual({
      ok: false,
      scope: 'month',
      unit: 'elements',
      resetAt: '2026-10-01T07:00:00.000Z',
    })
  })

  it('names the month when both are spent, since that is the longer wait', () => {
    expect(decide({ day: units(320, 0, 0), month: units(10_000, 0, 0) }, limits, now, plan)).toMatchObject({
      ok: false,
      scope: 'month',
    })
  })

  it('lets a zero cap close that kind of work outright', () => {
    expect(decide(quiet, { ...limits, day: units(0, 300, 30) }, now, plan)).toMatchObject({ ok: false, unit: 'elements' })
  })
})
