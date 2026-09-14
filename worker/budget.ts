import { zonedDateTime } from '../src/engine/schedule'
import { UNIT_NAMES, type Units } from '../src/engine/cost'

/*
 * The app's own Google budget, counted in what Google caps: matrix elements,
 * route requests and Nearby Search requests (src/engine/cost.ts). Google's free
 * allowance is monthly and per SKU, and its daily quotas refuse calls mid-plan
 * rather than before it, so the app keeps its own count and stops first — a
 * plan refused up front, never one that runs out halfway. A daily cap keeps one
 * busy day from spending the month. Days and months follow the Pacific clock,
 * which is when Google's own daily quotas roll over.
 */

const PACIFIC = 'America/Los_Angeles'

export interface BudgetLimits {
  day: Units
  month: Units
}

export interface BudgetUse {
  day: Units
  month: Units
}

export type BudgetVerdict =
  | { ok: true }
  | { ok: false; scope: 'day' | 'month'; unit: keyof Units; resetAt: string }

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
 * Grant `cost`, or say which cap it would pass and when that reopens. The month
 * is checked first: when both are spent, it is the longer wait and the one
 * worth telling. A unit the claim doesn't spend can't refuse it — a page
 * working out times needs routes, not matrix elements.
 *
 * A claim that doesn't fit whole is refused rather than trimmed — the work is
 * about to make all of those calls, so letting it through on a part-payment
 * would spend past the cap, which is the one thing this counter exists to stop.
 */
export function decide(used: BudgetUse, limits: BudgetLimits, now: Date, cost: Units): BudgetVerdict {
  const past = (use: Units, cap: Units) => UNIT_NAMES.find((u) => cost[u] > 0 && use[u] + cost[u] > cap[u])
  const month = past(used.month, limits.month)
  if (month) return { ok: false, scope: 'month', unit: month, resetAt: nextMonthReset(now).toISOString() }
  const day = past(used.day, limits.day)
  if (day) return { ok: false, scope: 'day', unit: day, resetAt: nextDayReset(now).toISOString() }
  return { ok: true }
}
