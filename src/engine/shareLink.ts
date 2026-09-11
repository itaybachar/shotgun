import type { Friend, Place } from '../types'
import { peopleFromTrip, type Person } from '../people'

/** A trip's inputs: everyone coming, who drives, where and when. */
export interface TripSnapshot {
  v: 2
  people: Person[]
  driverId: string
  destination: Place
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
}

/** Links made before people existed: a start point that meant "you drive", plus friends. */
interface TripSnapshotV1 {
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

const isPerson = (p: unknown): p is Person => {
  const q = p as Person
  return (
    typeof q?.id === 'string' &&
    typeof q.name === 'string' &&
    typeof q.canDrive === 'boolean' &&
    typeof q.seats === 'number' &&
    typeof q.modes?.transit === 'boolean' &&
    typeof q.modes?.taxi === 'boolean' &&
    (q.start === null || !!q.start?.location)
  )
}

/** Old links still open: links already sitting in group chats can't be re-sent. */
export function decodeTrip(raw: string): TripSnapshot | null {
  try {
    const s = unpackJson<TripSnapshot | TripSnapshotV1>(raw)
    if (!s?.destination?.location || typeof s.eventDate !== 'string') return null
    if (s.v === 1) {
      if (!s.origin?.location || !Array.isArray(s.friends)) return null
      const { origin, friends, ...rest } = s
      return { ...rest, v: 2, ...peopleFromTrip(origin, friends) }
    }
    if (s.v !== 2 || !Array.isArray(s.people) || !s.people.length || !s.people.every(isPerson)) {
      return null
    }
    return s.people.some((p) => p.id === s.driverId) ? s : null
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
