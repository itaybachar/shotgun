import { navigationPoint, timeZoneId, type ArrivalPurpose, type LatLng } from './google'
import { crossSite, json } from './http'
import { claimFromBudget } from './claim'
import { ALL_MODES, planCost } from '../src/engine/cost'
import { carpoolRoute } from './carpool/routes'
import { carpoolPage } from './carpool/preview'
import { feedbackRoute } from './feedback'
import { statsRoute, tallyFor, type Tally } from './stats'
import { dashboardRoute } from './dashboard'

/**
 * The Worker's whole surface. It only ever sees /api/* and /carpool/* —
 * everything else is served straight from static assets (run_worker_first in
 * wrangler.jsonc), so the app itself costs no Worker invocations at all.
 */
export async function handle(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(request.url)
  const tally = tallyFor(env, ctx)
  if (pathname.startsWith('/carpool/')) return carpoolPage(request, env, tally)
  if (pathname === '/api/health') return json({ ok: true })
  if (pathname === '/api/carpools' || pathname.startsWith('/api/carpools/')) {
    return carpoolRoute(request, env, pathname, tally)
  }
  if (pathname === '/api/feedback') return feedbackRoute(request, env)
  if (pathname === '/api/stats') return statsRoute(request, env)
  if (pathname === '/api/dashboard') return dashboardRoute(request)

  if (pathname === '/api/tz' || pathname === '/api/arrival' || pathname === '/api/plan') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    if (crossSite(request)) return json({ error: 'Forbidden' }, 403)
    const body = await request.json().catch(() => null)
    if (pathname === '/api/plan') return planBudget(env, body, tally)
    return pathname === '/api/tz' ? timeZone(body, env) : arrival(body, env)
  }

  return json({ error: 'Not found' }, 404)
}

async function planBudget(env: Env, body: unknown, tally: Tally): Promise<Response> {
  // How many riders the plan is for and, when Shotgun picks the driver, how
  // many people it screens — which is what the plan costs. Every rider is
  // assumed to allow every mode, and the trip to go both ways. Nonsense counts
  // as none, and the page it comes from is same-origin, so there is nothing
  // here to defend against but a typo.
  const b = body as { riders?: unknown; screen?: unknown } | null
  const count = (x: unknown, max: number) => {
    const n = Number(x)
    return Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : 0
  }
  const cost = planCost(new Array(count(b?.riders, 7)).fill(ALL_MODES), { roundTrip: true, screen: count(b?.screen, 8) })
  try {
    const verdict = await claimFromBudget(env, cost)
    if (verdict.ok) tally('solo_plan_started')
    else tally('plan_denied', verdict.scope)
    return json(verdict)
  } catch (e) {
    // The page plans anyway; Google's own quotas remain the brake.
    console.error('[api] plan budget unavailable:', (e as Error).message)
    return json({ error: 'Budget unavailable' }, 503)
  }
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
