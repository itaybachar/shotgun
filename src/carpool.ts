import { toStored, toStoredPlace, type Person, type PersonModes, type StoredPerson, type StoredPlace } from './people'
import type { OptionKind, Place, TravelOption } from './types'
import { zonedDateTime } from './engine/schedule'
import { tripTimes } from './planTrip'

/**
 * Carpools, from the browser's side: the calls to /api/carpools, the tokens
 * this device holds, and "remember me". The shapes mirror worker/carpool.
 */

/** Dark in production until launch; always on in a dev build. */
export const carpoolsEnabled = import.meta.env.DEV || import.meta.env.VITE_CARPOOLS === '1'

export interface CarpoolTrip {
  organizerName: string
  title?: string
  destination: StoredPlace
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
  /** The organizer left who drives to Shotgun; planning names one. */
  autoDriver?: boolean
}

/** One rider's part of a stored plan: how they link up, and where. */
export interface StoredDecision {
  kind: OptionKind
  spot?: StoredPlace
  riderMode?: 'transit' | 'driving'
  bringsOwnCar?: boolean
}

export interface CarpoolPlan {
  basedOn: number
  plannedAt: number
  driverId: string
  venue: StoredPlace
  out: Record<string, StoredDecision>
  ret?: Record<string, StoredDecision>
}

export type NewPlan = Omit<CarpoolPlan, 'basedOn' | 'plannedAt'>

/** How a rider would rather travel, as decisions — see worker/carpool/model.ts. */
export interface StoredVote {
  out: StoredDecision
  ret?: StoredDecision
  at: number
}

export interface CarpoolView {
  id: string
  version: number
  trip: CarpoolTrip
  driverId?: string
  people: StoredPerson[]
  plan?: CarpoolPlan
  /** By person id. Advice to the organizer; never makes the plan stale. */
  votes?: Record<string, StoredVote>
  /** Something has changed since the plan was made. */
  stale?: boolean
  staleBecause?: string
}

/** One rider's ways there, as a plan found them. Never stored. */
export interface RelayedOptions {
  out: TravelOption[]
  /** Some of their lookups failed, so ways that exist may be missing. */
  incomplete?: boolean
}

/** What pages pass each other through the carpool's socket — see worker/carpool/relay.ts. */
export type RelayMessage =
  | { type: 'want-options' }
  | { type: 'options'; basedOn: number; riders: Record<string, RelayedOptions> }

/** The organizer's page proves it's the organizer's; the server strips the token before passing it on. */
export type OutgoingRelay = RelayMessage | (Extract<RelayMessage, { type: 'options' }> & { token: string })

export interface Relay {
  /** False when there's no open socket to send it on. */
  send: (msg: OutgoingRelay) => boolean
  /** Returns the unsubscribe. */
  listen: (fn: (msg: RelayMessage) => void) => () => void
}

export type Answer<T> = { ok: true; value: T } | { ok: false; status: number; error: string }

async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<Answer<T>> {
  try {
    const res = await fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    return res.ok
      ? { ok: true, value: data as T }
      : { ok: false, status: res.status, error: data.error ?? 'Something went wrong.' }
  } catch {
    return { ok: false, status: 0, error: "Couldn't reach Shotgun — check your connection and try again." }
  }
}

/** `turnstile`: the token from the check that a person, not a script, is starting it. */
export const createCarpool = (trip: CarpoolTrip, people: StoredPerson[], driver: number | undefined, turnstile: string) =>
  call<{ id: string; adminToken: string; carpool: CarpoolView }>('POST', '/api/carpools', {
    trip,
    people,
    driver,
    turnstile,
  })

export const getCarpool = (id: string) => call<CarpoolView>('GET', `/api/carpools/${id}`)

export const joinCarpool = (id: string, person: StoredPerson) =>
  call<{ personId: string; editToken: string; carpool: CarpoolView }>('POST', `/api/carpools/${id}/people`, person)

export const savePerson = (id: string, person: StoredPerson, token: string) =>
  call<CarpoolView>('PUT', `/api/carpools/${id}/people/${person.id}`, person, token)

export const removePerson = (id: string, personId: string, token: string) =>
  call<CarpoolView>('DELETE', `/api/carpools/${id}/people/${personId}`, undefined, token)

export const saveTrip = (id: string, trip: CarpoolTrip, driverId: string | undefined, token: string) =>
  call<CarpoolView>('PUT', `/api/carpools/${id}`, { trip, driverId }, token)

export const savePlan = (id: string, plan: NewPlan, token: string) =>
  call<CarpoolView>('PUT', `/api/carpools/${id}/plan`, { plan }, token)

/**
 * One plan (the organizer's) or one working-out of your own times, within the
 * carpool's daily caps. A plan also draws on the app's shared budget, which
 * may say it's spent until `resetAt`.
 */
/**
 * The organizer's edits and the plan made from them, saved as one change so
 * members see the new plan rather than every tap before it.
 */
export const replanCarpool = (
  id: string,
  change: { trip?: CarpoolTrip; driverId?: string | null; people?: StoredPerson[]; removed?: string[]; plan: NewPlan },
  token: string,
) => call<CarpoolView>('PUT', `/api/carpools/${id}/replan`, change, token)

/** A rider's vote for their own way there (and home), or null to take it back. */
export const castVote = (id: string, personId: string, vote: Omit<StoredVote, 'at'> | null, token: string) =>
  vote
    ? call<CarpoolView>('PUT', `/api/carpools/${id}/people/${personId}/vote`, vote, token)
    : call<CarpoolView>('DELETE', `/api/carpools/${id}/people/${personId}/vote`, undefined, token)

export const claimCarpool = (id: string, kind: 'plan' | 'rebuild' | 'options', token: string) =>
  call<{ ok: boolean; scope?: 'day' | 'month'; resetAt?: string }>('POST', `/api/carpools/${id}/claim`, { kind }, token)

/** One key per stored place, for the labels looked up for it this session. */
export const placeKey = (p: { placeId?: string; lat: number; lng: number }) => p.placeId ?? `${p.lat},${p.lng}`

export function carpoolUrl(id: string): string {
  return `${window.location.origin}/carpool/${id}`
}

/** The shape of every carpool id: eleven of [0-9A-Za-z], nothing else. */
export const isCarpoolId = (s: string): boolean => /^[0-9A-Za-z]{11}$/.test(s)

export function carpoolIdFromPath(pathname: string): string | null {
  return /^\/carpool\/([0-9A-Za-z]{11})\/?$/.exec(pathname)?.[1] ?? null
}

// --------------------------------------------------- what this device holds

/** Storage that may be missing or throw (private windows, blocked site data). */
export interface KeyValue {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function local(): KeyValue | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function readJson<T>(store: KeyValue | null, key: string): T | null {
  try {
    const raw = store?.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJson(store: KeyValue | null, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value))
  } catch {
    // the carpool still works this visit; only the memory of it is lost
  }
}

/**
 * The tokens this device holds for one carpool. Losing them costs little: a
 * person can join again, and the organizer's link still shows the carpool.
 */
export interface CarpoolKeys {
  /** Whoever started it: changes the trip and any card. */
  admin?: string
  /** This device's own card. */
  me?: string
  /** Edit tokens for cards this device made by joining. */
  tokens: Record<string, string>
  /**
   * The trip's last day, YYYY-MM-DD, as of the last time this device opened
   * it — so the header can count trips still to come without asking the server.
   */
  lastDay?: string
}

const KEYS = 'shotgun.carpools'

export function keysFor(id: string, store = local()): CarpoolKeys {
  return readJson<Record<string, CarpoolKeys>>(store, KEYS)?.[id] ?? { tokens: {} }
}

/** Every trip this device started or joined, by id — what Your trips lists. */
export function tripIds(store = local()): string[] {
  return Object.keys(readJson<Record<string, CarpoolKeys>>(store, KEYS) ?? {})
}

/** A trip that's gone — expired and deleted by the server — is forgotten here too. */
export function forgetTrip(id: string, store = local()): void {
  const all = readJson<Record<string, CarpoolKeys>>(store, KEYS)
  if (!all?.[id]) return
  const { [id]: _, ...rest } = all
  try {
    store?.setItem(KEYS, JSON.stringify(rest))
  } catch {
    // storage full or blocked: it just stays listed until it can be removed
  }
}

export function saveKeys(id: string, keys: CarpoolKeys, store = local()): void {
  const all = readJson<Record<string, CarpoolKeys>>(store, KEYS) ?? {}
  // A page saving its tokens doesn't know the day; keep the one noted.
  const lastDay = keys.lastDay ?? all[id]?.lastDay
  writeJson(store, KEYS, { ...all, [id]: lastDay ? { ...keys, lastDay } : keys })
}

/** The day a trip ends: its return date on a round trip that has one, else the day itself. */
export const lastDayOf = (t: Pick<CarpoolTrip, 'eventDate' | 'roundTrip' | 'returnDate'>): string =>
  t.roundTrip && t.returnDate ? t.returnDate : t.eventDate

/** Notes when a trip this device holds ends, whenever it's opened. A trip it doesn't hold is left alone. */
export function noteLastDay(id: string, trip: CarpoolTrip, store = local()): void {
  const all = readJson<Record<string, CarpoolKeys>>(store, KEYS)
  const held = all?.[id]
  if (!held || held.lastDay === lastDayOf(trip)) return
  writeJson(store, KEYS, { ...all, [id]: { ...held, lastDay: lastDayOf(trip) } })
}

/**
 * How many of this device's trips are still to come, by what it last saw of
 * them. One it has never opened since saving counts: it was upcoming then.
 */
export function upcomingTripCount(today: string, store = local()): number {
  const all = readJson<Record<string, CarpoolKeys>>(store, KEYS) ?? {}
  return Object.values(all).filter((k) => !k.lastDay || k.lastDay >= today).length
}

/** The token that edits a card: its own, or the organizer's, which edits them all. */
export function tokenFor(keys: CarpoolKeys, personId: string): string | undefined {
  return keys.tokens[personId] ?? keys.admin
}

// -------------------------------------------------------------- remember me

/**
 * "Remember me on this device": fills in the join card next time. Stored the
 * same way a carpool stores a place — ID and coordinates, never Google's name
 * for it — and a start older than 30 days is forgotten, since coordinates may
 * only be kept that long. Explicitly not saved contacts: it's only you.
 */
export interface RememberedMe {
  name: string
  start: StoredPlace | null
  canDrive: boolean
  seats: number
  modes: PersonModes
  loadMin?: number
}

const ME = 'shotgun.me'
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000

export function loadMe(now = Date.now(), store = local()): RememberedMe | null {
  const me = readJson<RememberedMe>(store, ME)
  if (!me || typeof me.name !== 'string') return null
  if (me.start && now - me.start.fetchedAt > THIRTY_DAYS) return { ...me, start: null }
  return me
}

export function saveMe(me: RememberedMe | null, store = local()): void {
  if (me) writeJson(store, ME, me)
  else {
    try {
      store?.removeItem(ME)
    } catch {
      // nothing to forget
    }
  }
}

// ------------------------------------------------------ a trip from the form

export interface FormTrip {
  people: Person[]
  driverId: string
  /** "Figure it out for us": Shotgun names the driver when the plan runs. */
  autoDriver: boolean
  destination: Place
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
  title: string
}

/**
 * Why this trip can't be saved because its time has passed, in words for the
 * person, or null when it still can.
 *
 * An arrival that's gone can't be planned, and the carpool would be deleted
 * from under them within days. `tripTimes` reads both anchors the way the
 * planner will — the destination's clock, DST-safe, the overnight return
 * rolled — so a trip saved with nothing to plan yet is checked as closely as
 * one that plans on arrival. Both the planner's form and a trip's own edit go
 * through here, so they refuse in the same words.
 */
export function tripHasGone(
  t: { eventDate: string; arriveBy: string; roundTrip: boolean; returnDate: string; returnAt: string },
  now: number,
  tz: string | null,
): string | null {
  const times = tripTimes(t, tz)
  if (!times.ok) return times.error
  if (times.arrive.getTime() > now) return null
  const dayGone = zonedDateTime(t.eventDate, '23:59', tz).getTime() <= now
  return dayGone
    ? 'That trip is already over — check the date.'
    : 'That arrival time has already gone — check the time.'
}

export type ShapedTrip =
  | {
      ok: true
      trip: CarpoolTrip
      people: StoredPerson[]
      /** Index into `people`, or undefined when Shotgun picks or nobody can drive yet. */
      driver: number | undefined
      /** Two or more people with a start: there's something to plan straight away. */
      plannable: boolean
    }
  | { ok: false; error: string }

/**
 * The planner's form as a carpool to save. The first card is whoever's filling
 * it in and always goes, named, as the organizer. Any other card left with no
 * name and no start is a blank the form offered, and is dropped; one with a
 * start but no name is refused, because every sentence a plan writes names
 * who it's about.
 *
 * `tz` is the destination's zone — every time on the form is its wall clock,
 * so whether the trip has gone can only be answered there.
 */
export function carpoolFromForm(f: FormTrip, now: number, tz: string | null): ShapedTrip {
  const [me, ...rest] = f.people
  const organizerName = me?.name.trim()
  if (!me || !organizerName) return { ok: false, error: 'Add your name — the crew should know whose trip it is.' }
  const kept = [me, ...rest.filter((p) => p.name.trim() || p.start)]
  if (kept.some((p) => p.start && !p.name.trim())) {
    return { ok: false, error: "Someone has a starting point but no name — add who they are." }
  }
  const gone = tripHasGone(f, now, tz)
  if (gone) return { ok: false, error: gone }
  const people = kept.map((p) => toStored({ ...p, name: p.name.trim() }, now))
  const going = kept.filter((p) => p.start)
  const auto = f.autoDriver && going.filter((p) => p.canDrive).length > 1
  const index = kept.findIndex((p) => p.id === f.driverId && p.canDrive)
  const trip: CarpoolTrip = {
    organizerName,
    destination: toStoredPlace(f.destination, now),
    eventDate: f.eventDate,
    arriveBy: f.arriveBy,
    roundTrip: f.roundTrip,
    returnDate: f.returnDate,
    returnAt: f.returnAt,
    ...(f.title.trim() ? { title: f.title.trim() } : {}),
    ...(auto ? { autoDriver: true } : {}),
  }
  return {
    ok: true,
    trip,
    people,
    driver: auto || index < 0 ? undefined : index,
    plannable: going.length >= 2,
  }
}

// ------------------------------------------------ planning on arrival

const PLAN_ON_ARRIVAL = 'shotgun.planOnArrival'

function session(): KeyValue | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** The form saved a trip with people in it: its page should plan as soon as it opens. */
export function markPlanOnArrival(id: string, store = session()): void {
  try {
    store?.setItem(PLAN_ON_ARRIVAL, id)
  } catch {
    // no session storage: the organizer presses plan themselves
  }
}

/** Whether this trip's page was asked to plan on arrival, without using the ask up. */
export function planOnArrivalPending(id: string, store = session()): boolean {
  try {
    return store?.getItem(PLAN_ON_ARRIVAL) === id
  } catch {
    return false
  }
}

/** Use the ask up, once, so a reload doesn't plan (and spend) all over again. */
export function takePlanOnArrival(id: string, store = session()): boolean {
  const pending = planOnArrivalPending(id, store)
  if (pending) {
    try {
      store?.removeItem(PLAN_ON_ARRIVAL)
    } catch {
      // nothing to clear
    }
  }
  return pending
}

// ------------------------------------------------------------- Your trips

export interface TripRow {
  id: string
  carpool: CarpoolView
  /** What this device is to the trip: at the wheel, the one who started it, or along for the ride. */
  role: 'driving' | 'started' | 'riding'
  /** Its last day is behind us, though the server hasn't deleted it yet. */
  past: boolean
}

/**
 * The device's trips, as Your trips shows them: upcoming soonest first, then
 * the ones already over, most recent first. A trip the server no longer has
 * (null) isn't listed. `today` is this device's own date, YYYY-MM-DD.
 */
export function tripsFrom(
  keys: Record<string, CarpoolKeys>,
  views: Record<string, CarpoolView | null>,
  today: string,
): TripRow[] {
  const rows: TripRow[] = []
  for (const [id, k] of Object.entries(keys)) {
    const carpool = views[id]
    if (!carpool) continue
    const t = carpool.trip
    const role = k.me && k.me === carpool.driverId ? 'driving' : k.admin ? 'started' : 'riding'
    rows.push({ id, carpool, role, past: lastDayOf(t) < today })
  }
  const when = (r: TripRow) => `${r.carpool.trip.eventDate}T${r.carpool.trip.arriveBy}`
  return rows.sort((a, b) =>
    a.past !== b.past ? (a.past ? 1 : -1) : a.past ? when(b).localeCompare(when(a)) : when(a).localeCompare(when(b)),
  )
}

// --------------------------------------------------- the organizer's draft

/**
 * What the organizer has changed on the trip page and not yet replanned. It
 * lives in their browser only: nobody else sees a tap on a driver, a card
 * edit or a new time until the replan saves it all with the plan it made.
 */
export interface Draft {
  trip?: CarpoolTrip
  /** null leaves the driver to Shotgun; absent leaves the driver as it is. */
  driverId?: string | null
  /** Cards the organizer changed, by person id. */
  people: Record<string, StoredPerson>
  removed: string[]
}

export const emptyDraft = (): Draft => ({ people: {}, removed: [] })

export function draftIsEmpty(d: Draft | null): boolean {
  return !d || (d.trip === undefined && d.driverId === undefined && !Object.keys(d.people).length && !d.removed.length)
}

/**
 * The carpool as the organizer is about to make it: their draft laid over the
 * latest version from the server, so anything a member changes meanwhile still
 * shows underneath. A card someone has since left drops out with them.
 */
export function withDraft(view: CarpoolView, draft: Draft | null): CarpoolView {
  if (draftIsEmpty(draft) || !draft) return view
  const removed = new Set(draft.removed)
  const people = view.people.filter((p) => !removed.has(p.id)).map((p) => draft.people[p.id] ?? p)
  const next: CarpoolView = { ...view, people, trip: draft.trip ?? view.trip }
  const driverId = draft.driverId === undefined ? view.driverId : (draft.driverId ?? undefined)
  if (driverId && !removed.has(driverId)) next.driverId = driverId
  else delete next.driverId
  return next
}
