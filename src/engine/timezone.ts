import type { LatLng } from '../types'

type LookupFn = (lat: number, lng: number) => string

let lookupPromise: Promise<LookupFn | null> | null = null

/**
 * Loaded on demand, not at startup: it carries ~72 KB of boundary data that a
 * session which never picks a destination has no use for. Vite splits it into
 * its own chunk. CommonJS package, hence the interop dance.
 */
function loadLookup(): Promise<LookupFn | null> {
  lookupPromise ??= import('@photostructure/tz-lookup')
    .then((m) => {
      const fn = (m as unknown as { default?: unknown }).default ?? m
      return typeof fn === 'function' ? (fn as LookupFn) : null
    })
    .catch(() => null)
  return lookupPromise
}

/** IANA zone at a point, offline. null when the lookup is unavailable. */
export async function localZoneAt(p: LatLng): Promise<string | null> {
  const fn = await loadLookup()
  if (!fn) return null
  try {
    return fn(p.lat, p.lng)
  } catch {
    // Throws only on out-of-range coordinates.
    return null
  }
}

/**
 * The zone the trip's times should be read in.
 *
 * Google's Time Zone API is asked for exactly one thing — an IANA zone name.
 * Nothing else in its response is used: every clock calculation runs through
 * `Intl.DateTimeFormat`, so the browser's own tzdata does the DST arithmetic
 * and keeps itself current. That leaves a static boundary lookup, which can be
 * done offline.
 *
 * The offline data is approximate near borders, so it decides only whether to
 * ask, never what the answer is when it matters:
 *
 *   destination resolves to the device's own zone -> use the device zone. It is
 *     authoritative, it agrees, and this is the overwhelmingly common case of
 *     planning a trip near home. No call.
 *   anything else -> ask Google, which is authoritative for the case where
 *     being wrong actually breaks the plan.
 *
 * Errors are therefore fail-safe: a boundary mistake near your own zone costs
 * one unnecessary API call and still returns Google's correct answer. The only
 * way to get a wrong time is a destination genuinely in another zone that the
 * offline data places in yours — which needs it to sit essentially on the line.
 */
export async function resolveTripTimeZone(
  destination: LatLng,
  deviceZone: string,
  askProvider: () => Promise<string | null>,
): Promise<string | null> {
  const local = await localZoneAt(destination)
  if (local && local === deviceZone) return deviceZone
  const authoritative = await askProvider()
  // Provider unavailable (demo mode, Time Zone API not enabled, quota spent):
  // the offline answer beats falling back to the device's zone, which we have
  // just established is the wrong one.
  return authoritative ?? local
}
