import { DurableObject } from 'cloudflare:workers'
import { addUnits, NO_UNITS, type Units } from '../src/engine/cost'
import { decide, pacificKeys, type BudgetLimits, type BudgetVerdict } from './budget'

/**
 * The app-wide Google counter. One instance, so every claim is counted in one
 * place: a Durable Object holds other requests back while its storage calls
 * are in flight, which is what makes read-then-increment safe here without a
 * transaction.
 */
export class PlanBudget extends DurableObject<Env> {
  async claim(limits: BudgetLimits, cost: Units): Promise<BudgetVerdict> {
    const now = new Date()
    const { day, month } = pacificKeys(now)
    const dayKey = `units:day:${day}`
    const monthKey = `units:month:${month}`
    const today = await this.ctx.storage.get<Units>(dayKey)
    const used = {
      day: today ?? NO_UNITS,
      month: (await this.ctx.storage.get<Units>(monthKey)) ?? NO_UNITS,
    }
    const verdict = decide(used, limits, now, cost)
    if (!verdict.ok) return verdict

    // Past days and months are never read again, and neither are the plan
    // counts these replaced; the first claim of each day sweeps them out.
    if (!today) {
      const stale = [...(await this.ctx.storage.list()).keys()].filter((k) => k !== dayKey && k !== monthKey)
      if (stale.length) await this.ctx.storage.delete(stale)
    }
    await this.ctx.storage.put({ [dayKey]: addUnits(used.day, cost), [monthKey]: addUnits(used.month, cost) })
    return verdict
  }

  /**
   * One more of something capped per Pacific day, if it fits. Kept in an
   * instance of its own (feedback asks for one named "feedback"), so its keys
   * never meet the Google counts or their sweep.
   */
  async countToday(max: number): Promise<boolean> {
    const key = `count:${pacificKeys(new Date()).day}`
    const done = (await this.ctx.storage.get<number>(key)) ?? 0
    if (done >= max) return false
    if (done === 0) {
      const stale = [...(await this.ctx.storage.list()).keys()].filter((k) => k !== key)
      if (stale.length) await this.ctx.storage.delete(stale)
    }
    await this.ctx.storage.put(key, done + 1)
    return true
  }
}
