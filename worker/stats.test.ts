import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handle } from './api'
import { addCount, sizeBucket, tallyFor } from './stats'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** A stand-in for the PlanBudget namespace, recording the instance asked for and what it was told. */
function statsEnv(vars: Record<string, string> = {}, bump?: (key: string, day: string) => Promise<void>) {
  const bumped: { instance: string; key: string; day: string }[] = []
  const PLAN_BUDGET = {
    idFromName: (name: string) => name,
    get: (instance: string) => {
      return {
        bump: async (key: string, day: string) => {
          bumped.push({ instance, key, day })
          await bump?.(key, day)
        },
        read: async (days: number) => ({ '2026-09-20': { carpool_created: days } }),
        usage: async () => ({ day: '2026-09-20', month: '2026-09', used: { day: {}, month: {} } }),
      }
    },
  }
  return { env: { ...vars, PLAN_BUDGET } as unknown as Env, bumped }
}

describe('counting', () => {
  it('adds one to a key in a day’s row without touching the rest', () => {
    expect(addCount(undefined, 'a')).toEqual({ a: 1 })
    expect(addCount({ a: 1, b: 4 }, 'a')).toEqual({ a: 2, b: 4 })
  })

  it('lumps five or more people together', () => {
    expect([0, 1, 4, 5, 8].map(sizeBucket)).toEqual(['0', '1', '4', '5+', '5+'])
  })

  it('counts under the stats instance, by Pacific day, with the detail on the key', async () => {
    const { env, bumped } = statsEnv()
    const waits: Promise<unknown>[] = []
    const tally = tallyFor(env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext)
    tally('carpool_created')
    tally('carpool_planned', '3')
    await Promise.all(waits)
    expect(bumped.map((b) => [b.instance, b.key])).toEqual([
      ['stats', 'carpool_created'],
      ['stats', 'carpool_planned:3'],
    ])
    expect(bumped[0].day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('never lets a failed count reach the caller, and does nothing without the binding', async () => {
    const { env } = statsEnv({}, async () => {
      throw new Error('storage offline')
    })
    const waits: Promise<unknown>[] = []
    tallyFor(env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext)('carpool_joined')
    await expect(Promise.all(waits)).resolves.toBeDefined()
    expect(console.error).toHaveBeenCalledWith('[stats] not counted:', 'storage offline')
    expect(() => tallyFor({} as Env)('carpool_joined')).not.toThrow()
  })
})

describe('/api/stats', () => {
  const get = (token?: string, query = '', method = 'GET') =>
    new Request(`https://shotgunride.app/api/stats${query}`, {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })

  it('answers 404, like any other path, to a missing, wrong or empty token and to other methods', async () => {
    const { env } = statsEnv({ STATS_TOKEN: 'sesame' })
    expect((await handle(get(), env)).status).toBe(404)
    expect((await handle(get('nope'), env)).status).toBe(404)
    expect((await handle(get('sesame', '', 'POST'), env)).status).toBe(404)
    // No secret set: there is no token that gets in, not even an empty one.
    const { env: unset } = statsEnv({ STATS_TOKEN: '' })
    expect((await handle(get(''), unset)).status).toBe(404)
    expect((await handle(get('anything'), unset)).status).toBe(404)
  })

  it('hands the counts and the Google budget to the token’s holder, for a clamped number of days', async () => {
    const { env } = statsEnv({ STATS_TOKEN: 'sesame' })
    const res = await handle(get('sesame'), env)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      days: { '2026-09-20': { carpool_created: 14 } },
      google: { day: '2026-09-20', month: '2026-09', limits: { day: { elements: 320 } } },
    })
    const days = async (q: string) =>
      ((await (await handle(get('sesame', q), env)).json()) as { days: Record<string, Record<string, number>> }).days['2026-09-20']
        .carpool_created
    expect(await days('?days=30')).toBe(30)
    expect(await days('?days=5000')).toBe(90)
    expect(await days('?days=lots')).toBe(14)
  })
})
