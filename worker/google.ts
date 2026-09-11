/*
 * The two Google web-service calls, made here with a key the browser never
 * sees. Google documents against calling web services from a page: referrer
 * restrictions can be forged, so the key has to stay a shared secret between
 * this Worker and Google. Nothing is stored; each answer goes straight back to
 * the page that asked.
 */

const TIMEOUT_MS = 5000

export type ArrivalPurpose = 'pickup' | 'dropoff' | 'parking'

export interface LatLng {
  lat: number
  lng: number
}

export interface NavigationPoint {
  location?: { latitude?: number; longitude?: number }
  travelModes?: string[]
  usages?: string[]
}

/**
 * A failed call to Google, carrying Google's own reason ("API key not valid",
 * "not authorized to use this API") so the log says what to fix — and nothing
 * about the request, which holds the key and the place.
 */
export class UpstreamError extends Error {
  constructor(api: string, httpStatus: number, reason?: string) {
    super(`${api} ${httpStatus}${reason ? ` ${reason}` : ''}`)
  }
}

type ErrorBody = { error?: { status?: string; message?: string } }

/** The reason in a Google API error body: `{ error: { status, message } }`, sometimes inside an array. */
async function refusal(res: Response): Promise<string | undefined> {
  try {
    const raw = (await res.json()) as ErrorBody | ErrorBody[]
    const body = Array.isArray(raw) ? raw[0] : raw
    return [body?.error?.status, body?.error?.message].filter(Boolean).join(': ') || undefined
  } catch {
    return undefined
  }
}

/**
 * Google's rule, followed here: prefer a DRIVE point whose usage matches what
 * you're doing, then any DRIVE point, then nothing. Usage tags are absent more
 * often than not, so the fallback does most of the work.
 */
export function pickNavigationPoint(points: NavigationPoint[], purpose: ArrivalPurpose): LatLng | null {
  const wanted = purpose === 'parking' ? 'PARKING' : purpose === 'pickup' ? 'PICKUP' : 'DROPOFF'
  const drivable = points.filter((n) => n.travelModes?.includes('DRIVE'))
  const chosen = drivable.find((n) => n.usages?.includes(wanted)) ?? drivable[0]
  const lat = chosen?.location?.latitude
  const lng = chosen?.location?.longitude
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null
}

/**
 * Where a car can actually stop for a place: Geocoding v4 navigation points,
 * which sit beside a road, offset to the correct side. One Essentials call per
 * place, and the page caches it for the session.
 */
export async function navigationPoint(
  key: string,
  target: { placeId?: string } & LatLng,
  purpose: ArrivalPurpose,
): Promise<LatLng | null> {
  const body = target.placeId
    ? { place: `places/${target.placeId}` }
    : { locationQuery: { location: { latitude: target.lat, longitude: target.lng } } }
  const res = await fetch('https://geocode.googleapis.com/v4/geocode/destinations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'destinations.navigationPoints',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new UpstreamError('geocode', res.status, await refusal(res))
  const data = (await res.json()) as { destinations?: { navigationPoints?: NavigationPoint[] }[] }
  return pickNavigationPoint(data.destinations?.[0]?.navigationPoints ?? [], purpose)
}

/**
 * The IANA zone name at a point. Only the name is used: every clock
 * calculation runs through the browser's own tzdata. The page asks only when
 * its offline lookup puts the destination outside the planner's own zone.
 */
export async function timeZoneId(key: string, p: LatLng, atSeconds: number): Promise<string | null> {
  const params = new URLSearchParams({
    location: `${p.lat},${p.lng}`,
    timestamp: String(Math.floor(atSeconds)),
    key,
  })
  const res = await fetch(`https://maps.googleapis.com/maps/api/timezone/json?${params}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new UpstreamError('timezone', res.status)
  const data = (await res.json()) as {
    status?: string
    timeZoneId?: string
    // Time Zone spells it errorMessage; the older web services error_message.
    errorMessage?: string
    error_message?: string
  }
  // Open ocean has no zone: a real answer, not a failure.
  if (data.status === 'ZERO_RESULTS') return null
  if (data.status !== 'OK' || !data.timeZoneId) {
    const reason = [data.status, data.errorMessage ?? data.error_message].filter(Boolean).join(': ')
    throw new UpstreamError('timezone', res.status, reason)
  }
  return data.timeZoneId
}

/**
 * A place's coordinates, asked for again by its ID. A carpool may keep
 * coordinates only 30 days, so its alarm refreshes them this way (Geocoding,
 * billed as Essentials). Null when Google no longer knows the place.
 */
export async function placeLocation(key: string, placeId: string): Promise<LatLng | null> {
  const params = new URLSearchParams({ place_id: placeId, key })
  const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new UpstreamError('geocode', res.status)
  const data = (await res.json()) as {
    status?: string
    results?: { geometry?: { location?: { lat?: number; lng?: number } } }[]
    error_message?: string
  }
  if (data.status === 'ZERO_RESULTS' || data.status === 'NOT_FOUND') return null
  const at = data.results?.[0]?.geometry?.location
  if (data.status !== 'OK' || typeof at?.lat !== 'number' || typeof at.lng !== 'number') {
    throw new UpstreamError('geocode', res.status, [data.status, data.error_message].filter(Boolean).join(': '))
  }
  return { lat: at.lat, lng: at.lng }
}
