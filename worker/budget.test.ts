import { describe, expect, it } from 'vitest'
import { claimsFor, decide, nextDayReset, nextMonthReset, pacificKeys } from './budget'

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

describe('decide', () => {
  const limits = { day: 12, month: 120 }
  const now = new Date('2026-09-10T20:00:00Z')

  it('grants a plan and says what is left after it', () => {
    expect(decide({ day: 3, month: 40 }, limits, now)).toEqual({ ok: true, leftToday: 8, leftThisMonth: 79 })
  })

  it('closes for the day at the daily cap', () => {
    expect(decide({ day: 12, month: 40 }, limits, now)).toEqual({
      ok: false,
      scope: 'day',
      resetAt: '2026-09-11T07:00:00.000Z',
    })
  })

  it('closes for the month at the monthly cap, however quiet the day', () => {
    expect(decide({ day: 0, month: 120 }, limits, now)).toEqual({
      ok: false,
      scope: 'month',
      resetAt: '2026-10-01T07:00:00.000Z',
    })
  })

  it('names the month when both caps are spent, since that is the longer wait', () => {
    expect(decide({ day: 12, month: 120 }, limits, now)).toMatchObject({ ok: false, scope: 'month' })
  })

  it('lets a zero cap close planning outright', () => {
    expect(decide({ day: 0, month: 0 }, { day: 0, month: 120 }, now)).toMatchObject({ ok: false, scope: 'day' })
  })
})

describe('what a plan costs the budget', () => {
  const limits = { day: 12, month: 120 }
  const now = new Date('2026-09-10T20:00:00Z')

  it('charges a plan by the size of the group, one claim per three riders', () => {
    expect([0, 1, 2, 3, 4, 6, 7].map(claimsFor)).toEqual([1, 1, 1, 1, 2, 2, 3])
  })

  it('takes the whole claim out of both counters', () => {
    expect(decide({ day: 3, month: 40 }, limits, now, 3)).toEqual({
      ok: true,
      leftToday: 6,
      leftThisMonth: 77,
    })
  })

  it("refuses a claim the day can't cover whole, rather than overspending on part of it", () => {
    expect(decide({ day: 10, month: 40 }, limits, now, 3)).toMatchObject({ ok: false, scope: 'day' })
    // The same day still has room for a plan that costs less.
    expect(decide({ day: 10, month: 40 }, limits, now, 2)).toMatchObject({ ok: true, leftToday: 0 })
  })
})
