import { zonedDateTime } from '../src/engine/schedule'

/*
 * The app's own plan budget. Google's free allowance is monthly and per SKU,
 * and Google bills past it rather than failing, so the app keeps its own count
 * and stops first. A daily cap keeps one busy day from spending the month.
 * Days and months follow the Pacific clock, which is when Google's own daily
 * quotas roll over.
 */

const PACIFIC = 'America/Los_Angeles'

export interface BudgetLimits {
  day: number
  month: number
}

export type BudgetVerdict =
  | { ok: true; leftToday: number; leftThisMonth: number }
  | { ok: false; scope: 'day' | 'month'; resetAt: string }

function pacificDate(now: Date): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PACIFIC,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { y: get('year'), m: get('month'), d: get('day') }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The Pacific calendar day and month a claim is counted against. */
export function pacificKeys(now: Date): { day: string; month: string } {
  const { y, m, d } = pacificDate(now)
  return { day: `${y}-${pad(m)}-${pad(d)}`, month: `${y}-${pad(m)}` }
}

/** Pacific midnight at the start of the calendar date `y-m-d` (overflow allowed). */
function pacificMidnight(y: number, m: number, d: number): Date {
  // Date.UTC folds overflow — day 32, month 13 — into the next month or year.
  const date = new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
  return zonedDateTime(date, '00:00', PACIFIC)
}

export function nextDayReset(now: Date): Date {
  const { y, m, d } = pacificDate(now)
  return pacificMidnight(y, m, d + 1)
}

export function nextMonthReset(now: Date): Date {
  const { y, m } = pacificDate(now)
  return pacificMidnight(y, m + 1, 1)
}

/**
 * What one plan costs the budget. A plan's Google calls scale with the riders —
 * a matrix per rider per leg, plus their own routes — so a full car is worth
 * about three of the small trips the cap was set against, and is counted as
 * three. One is the floor: even a single rider is a plan.
 */
export function claimsFor(riders: number): number {
  const n = Math.ceil((Number.isFinite(riders) ? Math.max(0, riders) : 0) / 3)
  return Math.max(1, n)
}

/**
 * Grant `count` more plans' worth, or say which cap is spent and when it
 * reopens. The month is checked first: when both are spent, it is the longer
 * wait and the one worth telling.
 *
 * A claim that doesn't fit whole is refused rather than trimmed — the plan is
 * about to make all of those calls, so letting it through on a part-payment
 * would spend past the cap, which is the one thing this counter exists to stop.
 */
export function decide(
  used: BudgetLimits,
  limits: BudgetLimits,
  now: Date,
  count = 1,
): BudgetVerdict {
  if (used.month + count > limits.month) {
    return { ok: false, scope: 'month', resetAt: nextMonthReset(now).toISOString() }
  }
  if (used.day + count > limits.day) {
    return { ok: false, scope: 'day', resetAt: nextDayReset(now).toISOString() }
  }
  return {
    ok: true,
    leftToday: limits.day - used.day - count,
    leftThisMonth: limits.month - used.month - count,
  }
}
