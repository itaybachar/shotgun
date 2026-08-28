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

/** Unicode-safe base64url of the trip JSON — the whole trip lives in the URL hash. */
export function encodeTrip(s: TripSnapshot): string {
  const bytes = new TextEncoder().encode(JSON.stringify(s))
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeTrip(raw: string): TripSnapshot | null {
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const s = JSON.parse(new TextDecoder().decode(bytes)) as TripSnapshot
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

export function tripFromHash(): TripSnapshot | null {
  const m = /[#&]trip=([A-Za-z0-9_-]+)/.exec(window.location.hash)
  return m ? decodeTrip(m[1]) : null
}

export function tripLink(s: TripSnapshot): string {
  return `${window.location.origin}${window.location.pathname}#trip=${encodeTrip(s)}`
}
