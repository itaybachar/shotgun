import type { Friend, Place } from '../types'

export interface TripSnapshot {
  v: 1
  origin: Place
  destination: Place
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
  friends: Friend[]
}

/** Unicode-safe base64url. Shared with the rider-stub link. */
export function packJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function unpackJson<T>(raw: string): T {
  const b64 = raw.replace(/-/g, '+').replace(/_/g, '/')
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as T
}

/** The whole trip setup lives in the URL hash. */
export function encodeTrip(s: TripSnapshot): string {
  return packJson(s)
}

export function decodeTrip(raw: string): TripSnapshot | null {
  try {
    const s = unpackJson<TripSnapshot>(raw)
    if (
      s?.v !== 1 ||
      !s.origin?.location ||
      !s.destination?.location ||
      typeof s.eventDate !== 'string' ||
      !Array.isArray(s.friends)
    ) {
      return null
    }
    return s
  } catch {
    return null
  }
}

export type TripHash =
  | { kind: 'none' }
  | { kind: 'ok'; trip: TripSnapshot }
  | { kind: 'damaged' }

/** What the URL's #trip= holds, keeping "no trip" apart from "a trip link that didn't survive". */
export function readTripHash(): TripHash {
  const m = /[#&]trip=([A-Za-z0-9_-]*)/.exec(window.location.hash)
  if (!m) return { kind: 'none' }
  const trip = decodeTrip(m[1])
  return trip ? { kind: 'ok', trip } : { kind: 'damaged' }
}

export function tripLink(s: TripSnapshot): string {
  return `${window.location.origin}${window.location.pathname}#trip=${encodeTrip(s)}`
}
