import { DurableObject } from 'cloudflare:workers'
import { decide, pacificKeys, type BudgetLimits, type BudgetVerdict } from './budget'

/**
 * The app-wide plan counter. One instance, so every claim is counted in one
 * place: a Durable Object holds other requests back while its storage calls
 * are in flight, which is what makes read-then-increment safe here without a
 * transaction.
 */
export class PlanBudget extends DurableObject<Env> {
  async claim(limits: BudgetLimits, count = 1): Promise<BudgetVerdict> {
    const now = new Date()
    const { day, month } = pacificKeys(now)
    const dayKey = `day:${day}`
    const monthKey = `month:${month}`
    const used = {
      day: (await this.ctx.storage.get<number>(dayKey)) ?? 0,
      month: (await this.ctx.storage.get<number>(monthKey)) ?? 0,
    }
    const verdict = decide(used, limits, now, count)
    if (!verdict.ok) return verdict

    // Past days and months are never read again; the first claim of each day
    // sweeps them out.
    if (used.day === 0) {
      const stale = [...(await this.ctx.storage.list()).keys()].filter(
        (k) => k !== dayKey && k !== monthKey,
      )
      if (stale.length) await this.ctx.storage.delete(stale)
    }
    await this.ctx.storage.put({ [dayKey]: used.day + count, [monthKey]: used.month + count })
    return verdict
  }
}
