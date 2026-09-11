/** A whole-number cap from a Worker var, or the fallback when it's missing or nonsense. */
export function limit(raw: unknown, fallback: number): number {
  const n = Number(raw)
  return raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 0 ? n : fallback
}

/** One plan's worth of the shared budget, from the single counter that holds it. */
export async function claimFromBudget(env: Env) {
  const limits = {
    day: limit(env.PLAN_BUDGET_DAY, 12),
    month: limit(env.PLAN_BUDGET_MONTH, 120),
  }
  return env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('global')).claim(limits)
}
