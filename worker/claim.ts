import type { Units } from '../src/engine/cost'
import type { BudgetLimits } from './budget'

/** A whole-number cap from a Worker var, or the fallback when it's missing or nonsense. */
export function limit(raw: unknown, fallback: number): number {
  const n = Number(raw)
  return raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 0 ? n : fallback
}

/**
 * The caps, from Worker vars that mirror the Google Cloud console: its daily
 * quotas, and the free tier for the month (Route Matrix Essentials 10,000
 * elements, Compute Routes Pro 5,000 requests, Nearby Search with parking data
 * 1,000).
 */
export function budgetLimits(env: Env): BudgetLimits {
  return {
    day: {
      elements: limit(env.GOOGLE_ELEMENTS_DAY, 320),
      routes: limit(env.GOOGLE_ROUTES_DAY, 300),
      nearby: limit(env.GOOGLE_NEARBY_DAY, 30),
    },
    month: {
      elements: limit(env.GOOGLE_ELEMENTS_MONTH, 10_000),
      routes: limit(env.GOOGLE_ROUTES_MONTH, 5_000),
      nearby: limit(env.GOOGLE_NEARBY_MONTH, 1_000),
    },
  }
}

/** `cost` from the single site-wide counter, or where it ran out. */
export async function claimFromBudget(env: Env, cost: Units) {
  return env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('global')).claim(budgetLimits(env), cost)
}
