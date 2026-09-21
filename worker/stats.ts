import { pacificKeys } from './budget'
import { budgetLimits } from './claim'
import { json } from './http'

/*
 * Usage counters: how many times each step of the funnel happened per Pacific
 * day, and nothing else. A count is a fixed event name from this file, a day and
 * an integer — never a name, place, carpool or person id, token, address,
 * user agent or referrer, so there is nothing here that could be joined back to
 * a trip. They live in a PlanBudget instance of their own ('stats'), and
 * /api/stats reads them back for whoever holds STATS_TOKEN.
 */

export const EVENTS = [
  'solo_plan_started', // the planner's budget claim was admitted (before Google runs, so a plan that then fails still counts)
  'carpool_created',
  'carpool_page_loaded', // a browser opened a carpool link: the organizer's own reloads count too
  'carpool_link_previewed', // something that isn't a browser navigation fetched it: a chat building its preview
  'carpool_joined',
  'carpool_planned', // detail: how many people were going
  'carpool_voted',
  'plan_denied', // detail: 'day' | 'month' (the shared Google budget) or 'cap' (one carpool's day)
] as const
export type StatEvent = (typeof EVENTS)[number]

export type Tally = (event: StatEvent, detail?: string) => void

/** A headcount as a label: five or more are lumped together. */
export const sizeBucket = (n: number): string => (n >= 5 ? '5+' : String(Math.max(0, n)))

/** One more of `key` in a day's counts. */
export function addCount(row: Record<string, number> | undefined, key: string): Record<string, number> {
  return { ...row, [key]: (row?.[key] ?? 0) + 1 }
}

/**
 * Count one thing, out of the request's way: it runs in waitUntil so it never
 * slows an answer, and whatever goes wrong here is logged and dropped rather
 * than reaching the person who did the thing being counted.
 */
export function tallyFor(env: Env, ctx?: ExecutionContext): Tally {
  return (event, detail) => {
    if (!env.PLAN_BUDGET) return
    const key = detail ? `${event}:${detail}` : event
    const job = (async () => {
      try {
        await env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('stats')).bump(key, pacificKeys(new Date()).day)
      } catch (e) {
        console.error('[stats] not counted:', (e as Error).message)
      }
    })()
    ctx?.waitUntil(job)
  }
}

/** Equal without stopping at the first difference: the token is compared as SHA-256 digests. */
async function sameSecret(given: string, secret: string): Promise<boolean> {
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([given, secret].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))))
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/**
 * GET /api/stats?days=14 — the counts per Pacific day, and where the Google
 * budget stands. Anyone without the token gets the same 404 as any other path,
 * and with no STATS_TOKEN set there is no way in at all.
 */
export async function statsRoute(request: Request, env: Env): Promise<Response> {
  const secret = env.STATS_TOKEN?.trim()
  const given = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? ''
  if (request.method !== 'GET' || !secret || !(await sameSecret(given, secret))) return json({ error: 'Not found' }, 404)

  const asked = Number(new URL(request.url).searchParams.get('days'))
  const days = Number.isInteger(asked) && asked >= 1 ? Math.min(asked, 90) : 14
  try {
    const stats = env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('stats'))
    const budget = env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('global'))
    const [counts, google] = await Promise.all([stats.read(days), budget.usage()])
    return json({ days: counts, google: { ...google, limits: budgetLimits(env) } })
  } catch (e) {
    console.error('[stats] read failed:', (e as Error).message)
    return json({ error: 'Unavailable' }, 503)
  }
}
