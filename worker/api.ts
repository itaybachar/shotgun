import { navigationPoint, timeZoneId, type ArrivalPurpose, type LatLng } from './google'

/**
 * The Worker's whole surface. It only ever sees /api/* — everything else is
 * served straight from static assets (run_worker_first in wrangler.jsonc), so
 * the app itself costs no Worker invocations at all.
 */
export async function handle(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url)
  if (pathname === '/api/health') return json({ ok: true })

  if (pathname === '/api/tz' || pathname === '/api/arrival' || pathname === '/api/plan') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    if (crossSite(request)) return json({ error: 'Forbidden' }, 403)
    if (pathname === '/api/plan') return planBudget(env)
    const body = await request.json().catch(() => null)
    return pathname === '/api/tz' ? timeZone(body, env) : arrival(body, env)
  }

  return json({ error: 'Not found' }, 404)
}

/** One plan's worth of the shared budget, from the single counter that holds it. */
async function planBudget(env: Env): Promise<Response> {
  const limits = {
    day: limit(env.PLAN_BUDGET_DAY, 12),
    month: limit(env.PLAN_BUDGET_MONTH, 120),
  }
  try {
    const budget = env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('global'))
    return json(await budget.claim(limits))
  } catch (e) {
    // The page plans anyway; Google's own quotas remain the brake.
    console.error('[api] plan budget unavailable:', (e as Error).message)
    return json({ error: 'Budget unavailable' }, 503)
  }
}

function limit(raw: unknown, fallback: number): number {
  const n = Number(raw)
  return raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 0 ? n : fallback
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/**
 * These routes spend a key only this Worker holds, so another site must not be
 * able to spend it through its own visitors' browsers — and browsers say where
 * a request came from. A caller without the header (a script) gets through:
 * it could forge the header anyway, and the daily quotas on the server key are
 * the real brake.
 */
function crossSite(request: Request): boolean {
  const site = request.headers.get('Sec-Fetch-Site')
  return site !== null && site !== 'same-origin'
}

const PURPOSES: readonly ArrivalPurpose[] = ['pickup', 'dropoff', 'parking']
const PLACE_ID = /^[A-Za-z0-9_-]{1,512}$/

function isPoint(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  )
}

/** The server key, trimmed: a secret pasted into a prompt can carry whitespace Google rejects. */
function serverKey(env: Env): string | null {
  const key = env.GMAPS_SERVER_KEY?.trim()
  if (!key) console.error('[api] GMAPS_SERVER_KEY is not set')
  return key || null
}

async function timeZone(body: unknown, env: Env): Promise<Response> {
  const { lat, lng, at } = (body ?? {}) as Record<string, unknown>
  if (!isPoint(lat, lng) || typeof at !== 'number' || !Number.isFinite(at)) {
    return json({ error: 'Bad request' }, 400)
  }
  const key = serverKey(env)
  if (!key) return json({ timeZoneId: null })
  try {
    return json({ timeZoneId: await timeZoneId(key, { lat, lng } as LatLng, at) })
  } catch (e) {
    // The page falls back to its offline lookup; the log keeps Google's reason.
    console.error('[api] time zone lookup failed:', (e as Error).message)
    return json({ timeZoneId: null })
  }
}

async function arrival(body: unknown, env: Env): Promise<Response> {
  const { placeId, lat, lng, purpose } = (body ?? {}) as Record<string, unknown>
  if (!isPoint(lat, lng) || !PURPOSES.includes(purpose as ArrivalPurpose)) {
    return json({ error: 'Bad request' }, 400)
  }
  const key = serverKey(env)
  if (!key) return json({ location: null })
  try {
    // An id in a shape we don't expect is dropped rather than refused: the
    // coordinates answer the same question, just less precisely.
    const id = typeof placeId === 'string' && PLACE_ID.test(placeId) ? placeId : undefined
    const target = { placeId: id, lat: lat as number, lng: lng as number }
    return json({ location: await navigationPoint(key, target, purpose as ArrivalPurpose) })
  } catch (e) {
    // The page keeps the place as geocoded; the log keeps Google's reason.
    console.error('[api] navigation point lookup failed:', (e as Error).message)
    return json({ location: null })
  }
}
