import { DurableObject } from 'cloudflare:workers'
import { addUnits, NO_UNITS, type Units } from '../src/engine/cost'
import { decide, pacificKeys, type BudgetLimits, type BudgetVerdict } from './budget'
import { addCount } from './stats'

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

  /**
   * One more of a usage count (worker/stats.ts) in its Pacific day's row, in the
   * instance named "stats". A day is one small row, kept for good: about 365 a
   * year, so unlike the Google counts there is nothing to sweep.
   */
  async bump(key: string, day: string): Promise<void> {
    const row = `stats:${day}`
    await this.ctx.storage.put(row, addCount(await this.ctx.storage.get<Record<string, number>>(row), key))
  }

  /** The last `days` days' counts, by day. */
  async read(days: number): Promise<Record<string, Record<string, number>>> {
    const rows = await this.ctx.storage.list<Record<string, number>>({ prefix: 'stats:', reverse: true, limit: days })
    return Object.fromEntries([...rows].map(([k, v]) => [k.slice('stats:'.length), v]))
  }

  /** Where the Google budget stands now; reads only, so asking costs no write. */
  async usage(): Promise<{ day: string; month: string; used: { day: Units; month: Units } }> {
    const { day, month } = pacificKeys(new Date())
    return {
      day,
      month,
      used: {
        day: (await this.ctx.storage.get<Units>(`units:day:${day}`)) ?? NO_UNITS,
        month: (await this.ctx.storage.get<Units>(`units:month:${month}`)) ?? NO_UNITS,
      },
    }
  }
}
