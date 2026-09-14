import type { LatLng, Place } from './types'

/*
 * The app's own backend: the Worker's /api routes, on the same origin. Every
 * call here fails soft — a missing Worker (a dev server without one, a network
 * blip) may cost a plan a refinement, never the plan itself.
 */

async function post<T>(path: string, body: unknown): Promise<T | null> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

const isPoint = (p: unknown): p is LatLng =>
  typeof (p as LatLng | null)?.lat === 'number' && typeof (p as LatLng | null)?.lng === 'number'

/** A point beside the road where a car can stop for this place; null when none is known. */
export async function fetchArrivalPoint(
  place: Place,
  purpose: 'pickup' | 'dropoff' | 'parking',
): Promise<LatLng | null> {
  const res = await post<{ location?: unknown }>('/api/arrival', {
    placeId: place.placeId,
    lat: place.location.lat,
    lng: place.location.lng,
    purpose,
  })
  const location = res?.location
  return isPoint(location) ? location : null
}

export type PlanClaim = { ok: true } | { ok: false; scope: 'day' | 'month'; resetAt: Date }

/**
 * One plan's worth of the site-wide Google budget, asked for before any Google
 * call. null means the budget couldn't be reached, and the caller plans anyway:
 * Google's own quotas remain the hard brake.
 *
 * `riders` is how many people the plan is for, and `screen` how many people
 * Shotgun weighs up when it picks the driver — the server turns both into the
 * matrix elements and routes the plan will spend.
 */
export async function claimPlan(riders: number, screen = 0): Promise<PlanClaim | null> {
  const res = await post<{ ok?: unknown; scope?: unknown; resetAt?: unknown }>('/api/plan', { riders, screen })
  if (res?.ok === true) return { ok: true }
  const resetAt = typeof res?.resetAt === 'string' ? new Date(res.resetAt) : null
  if (res?.ok === false && (res.scope === 'day' || res.scope === 'month') && resetAt && !Number.isNaN(resetAt.getTime())) {
    return { ok: false, scope: res.scope, resetAt }
  }
  return null
}

/** The IANA zone at a point; null when the lookup is unavailable. */
export async function fetchTimeZone(p: LatLng, when: Date): Promise<string | null> {
  const res = await post<{ timeZoneId?: unknown }>('/api/tz', {
    lat: p.lat,
    lng: p.lng,
    at: Math.floor(when.getTime() / 1000),
  })
  return typeof res?.timeZoneId === 'string' ? res.timeZoneId : null
}
