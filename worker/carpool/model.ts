import type { StoredPerson, StoredPlace } from '../../src/people'
import type { FriendModes, OptionKind } from '../../src/types'

/**
 * A carpool as its Durable Object keeps it, and every change that can be made
 * to one. Pure: no storage, no clock beyond what's passed in, so all of it is
 * tested without a Durable Object in sight.
 *
 * Nothing here is Google-authored. Places arrive as place IDs and coordinates
 * only (see the storage boundary in src/people.ts) and anything else is
 * refused; names, titles and labels are what people typed.
 */

/**
 * The driver plus seven — the most any car's seat count allows. Who actually
 * rides is the driver's seats, worked out when the plan runs; this only bounds
 * how big a carpool's stored state can get.
 */
export const MAX_PEOPLE = 8

const NAME_MAX = 40
const TITLE_MAX = 60
const LABEL_MAX = 40
const PLACE_ID = /^[A-Za-z0-9_-]{1,512}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
export const CARPOOL_ID = /^[0-9A-Za-z]{11}$/
export const PERSON_ID = /^p[0-9A-Za-z]{8}$/

export interface CarpoolTrip {
  organizerName: string
  /** "What's it for?" — the organizer's own words, and what a chat preview shows. */
  title?: string
  destination: StoredPlace
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  /** Empty = the same day as the event. */
  returnDate: string
  returnAt: string
  /**
   * The organizer left who drives to Shotgun. Only ever true — planning names
   * a driver, and the answer's own figures are never stored (see the storage
   * boundary above): a plan's durations belong to whoever's browser worked
   * them out.
   */
  autoDriver?: boolean
}

interface Member {
  person: StoredPerson
  /** Absent for cards the organizer added: only the admin token edits those. */
  tokenHash?: string
}

/** One rider's part of the plan: how they link up with the car, and where. */
export interface StoredDecision {
  kind: OptionKind
  spot?: StoredPlace
  riderMode?: 'transit' | 'driving'
  bringsOwnCar?: boolean
}

/**
 * The plan, as decisions only. Google's terms don't allow durations, times or
 * route lines to be stored, so whoever opens the carpool works those out again
 * from these (src/engine/rebuild.ts).
 */
export interface CarpoolPlan {
  /** The carpool's version when this plan was saved; any later change overtakes it. */
  basedOn: number
  plannedAt: number
  driverId: string
  /** The drop-off point the car was aimed at, snapped from the destination. */
  venue: StoredPlace
  out: Record<string, StoredDecision>
  ret?: Record<string, StoredDecision>
}

/**
 * A rider's own say in how they travel, in the same storage-safe shape a plan
 * keeps: how they link up and where, never how long it takes. It's advice to
 * the organizer, who still decides.
 */
export interface StoredVote {
  out: StoredDecision
  ret?: StoredDecision
  at: number
}

export interface CarpoolState {
  id: string
  createdAt: number
  /** Bumped on every change, so a plan can tell it's been overtaken. */
  version: number
  adminHash: string
  trip: CarpoolTrip
  driverId?: string
  members: Member[]
  plan?: CarpoolPlan
  /** What changed since the plan was made, in words, for the "plan again" note. */
  staleBecause?: string
  /**
   * Votes by person id. Never part of `version`: a vote doesn't change the trip,
   * so it mustn't tell the organizer to plan again. Cleared with the driver —
   * every option was measured against that driver's route.
   */
  votes?: Record<string, StoredVote>
}

/** What anyone holding the link may read: everything but the token hashes. */
export interface CarpoolView {
  id: string
  version: number
  trip: CarpoolTrip
  driverId?: string
  people: StoredPerson[]
  votes?: Record<string, StoredVote>
  plan?: CarpoolPlan
  /** True once anything has changed since the plan was made. */
  stale?: boolean
  staleBecause?: string
}

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string }

const fail = (status: number, error: string): Result<never> => ({ ok: false, status, error })

export function view(s: CarpoolState): CarpoolView {
  const v: CarpoolView = { id: s.id, version: s.version, trip: s.trip, people: s.members.map((m) => m.person) }
  if (s.driverId) v.driverId = s.driverId
  if (s.votes && Object.keys(s.votes).length) v.votes = s.votes
  if (s.plan) {
    v.plan = s.plan
    if (s.plan.basedOn < s.version) {
      v.stale = true
      if (s.staleBecause) v.staleBecause = s.staleBecause
    }
  }
  return v
}

// --------------------------------------------------------------- validation

type Obj = Record<string, unknown>

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Extra keys are refused, not dropped: that's what keeps a place name from riding along. */
const onlyKeys = (o: Obj, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k))

function text(x: unknown, max: number): string | null {
  if (typeof x !== 'string') return null
  const t = x.trim()
  return t.length > 0 && t.length <= max ? t : null
}

export function readPlace(x: unknown, now: number): StoredPlace | null {
  if (!isObj(x) || !onlyKeys(x, ['placeId', 'lat', 'lng', 'fetchedAt', 'label'])) return null
  const { placeId, lat, lng, fetchedAt, label } = x
  if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90) return null
  if (typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180) return null
  // Coordinates may be kept 30 days from when Google supplied them, so the
  // date has to be believable — not in the future, not from before this app.
  if (typeof fetchedAt !== 'number' || fetchedAt > now + 60_000 || fetchedAt < Date.UTC(2026, 0, 1)) return null
  const place: StoredPlace = { lat, lng, fetchedAt }
  if (placeId !== undefined) {
    if (typeof placeId !== 'string' || !PLACE_ID.test(placeId)) return null
    place.placeId = placeId
  }
  if (label !== undefined) {
    const l = text(label, LABEL_MAX)
    if (!l) return null
    place.label = l
  }
  return place
}

/** A card as sent by a browser; the id is the server's, never the sender's. */
export function readPerson(x: unknown, id: string, now: number): StoredPerson | null {
  if (!isObj(x) || !onlyKeys(x, ['id', 'name', 'start', 'canDrive', 'seats', 'modes', 'loadMin'])) return null
  const name = text(x.name, NAME_MAX)
  const start = x.start === null ? null : readPlace(x.start, now)
  const { canDrive, seats, modes, loadMin } = x
  if (!name || (x.start !== null && !start)) return null
  if (typeof canDrive !== 'boolean') return null
  if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 0 || seats > 8) return null
  if (!isObj(modes) || !onlyKeys(modes, ['transit', 'taxi'])) return null
  if (typeof modes.transit !== 'boolean' || typeof modes.taxi !== 'boolean') return null
  const person: StoredPerson = { id, name, start, canDrive, seats, modes: { transit: modes.transit, taxi: modes.taxi } }
  if (loadMin !== undefined) {
    if (typeof loadMin !== 'number' || !Number.isInteger(loadMin) || loadMin < 0 || loadMin > 120) return null
    person.loadMin = loadMin
  }
  return person
}

export function readTrip(x: unknown, now: number): CarpoolTrip | null {
  const keys = [
    'organizerName',
    'title',
    'destination',
    'eventDate',
    'arriveBy',
    'roundTrip',
    'returnDate',
    'returnAt',
    'autoDriver',
  ]
  if (!isObj(x) || !onlyKeys(x, keys)) return null
  const organizerName = text(x.organizerName, NAME_MAX)
  const destination = readPlace(x.destination, now)
  const { eventDate, arriveBy, roundTrip, returnDate, returnAt } = x
  if (!organizerName || !destination) return null
  if (typeof eventDate !== 'string' || !DATE.test(eventDate)) return null
  if (typeof arriveBy !== 'string' || !TIME.test(arriveBy)) return null
  if (typeof roundTrip !== 'boolean') return null
  if (typeof returnDate !== 'string' || (returnDate !== '' && !DATE.test(returnDate))) return null
  if (typeof returnAt !== 'string' || !TIME.test(returnAt)) return null
  const trip: CarpoolTrip = { organizerName, destination, eventDate, arriveBy, roundTrip, returnDate, returnAt }
  if (x.title !== undefined && x.title !== '') {
    const title = text(x.title, TITLE_MAX)
    if (!title) return null
    trip.title = title
  }
  if (x.autoDriver !== undefined) {
    if (typeof x.autoDriver !== 'boolean') return null
    if (x.autoDriver) trip.autoDriver = true
  }
  return trip
}

const KINDS: readonly OptionKind[] = [
  'direct',
  'meet-driver',
  'meet-drive',
  'meet-transit',
  'meet-taxi',
  'full-transit',
  'own-car',
]

function readDecision(x: unknown, now: number): StoredDecision | null {
  if (!isObj(x) || !onlyKeys(x, ['kind', 'spot', 'riderMode', 'bringsOwnCar'])) return null
  if (!KINDS.includes(x.kind as OptionKind)) return null
  const d: StoredDecision = { kind: x.kind as OptionKind }
  if (x.spot !== undefined) {
    const spot = readPlace(x.spot, now)
    if (!spot) return null
    d.spot = spot
  }
  if (x.riderMode !== undefined) {
    if (x.riderMode !== 'transit' && x.riderMode !== 'driving') return null
    d.riderMode = x.riderMode
  }
  if (x.bringsOwnCar !== undefined) {
    if (typeof x.bringsOwnCar !== 'boolean') return null
    if (x.bringsOwnCar) d.bringsOwnCar = true
  }
  return d
}

function readDecisions(x: unknown, now: number): Record<string, StoredDecision> | null {
  if (!isObj(x)) return null
  const entries = Object.entries(x)
  if (entries.length > MAX_PEOPLE) return null
  const out: Record<string, StoredDecision> = {}
  for (const [pid, raw] of entries) {
    const d = PERSON_ID.test(pid) ? readDecision(raw, now) : null
    if (!d) return null
    out[pid] = d
  }
  return out
}

/** A vote as a rider's browser sends it. The time is the server's, not theirs. */
export function readVote(x: unknown, now: number): Omit<StoredVote, 'at'> | null {
  if (!isObj(x) || !onlyKeys(x, ['out', 'ret'])) return null
  const out = readDecision(x.out, now)
  if (!out) return null
  const vote: Omit<StoredVote, 'at'> = { out }
  if (x.ret !== undefined) {
    const ret = readDecision(x.ret, now)
    if (!ret) return null
    vote.ret = ret
  }
  return vote
}

/** A replan as the organizer's browser sends it: every part read as strictly as on its own. */
export function readReplan(x: unknown, now: number): Replan | null {
  if (!isObj(x) || !onlyKeys(x, ['trip', 'driverId', 'people', 'removed', 'plan'])) return null
  const plan = readPlan(x.plan, now)
  if (!plan) return null
  const change: Replan = { plan }
  if (x.trip !== undefined) {
    const trip = readTrip(x.trip, now)
    if (!trip) return null
    change.trip = trip
  }
  if (x.driverId !== undefined) {
    if (x.driverId !== null && (typeof x.driverId !== 'string' || !PERSON_ID.test(x.driverId))) return null
    change.driverId = x.driverId
  }
  if (x.people !== undefined) {
    if (!Array.isArray(x.people) || x.people.length > MAX_PEOPLE) return null
    const people: StoredPerson[] = []
    for (const raw of x.people) {
      const id = isObj(raw) && typeof raw.id === 'string' && PERSON_ID.test(raw.id) ? raw.id : null
      const person = id ? readPerson(raw, id, now) : null
      if (!person) return null
      people.push(person)
    }
    change.people = people
  }
  if (x.removed !== undefined) {
    const removed = x.removed
    if (!Array.isArray(removed) || removed.length > MAX_PEOPLE) return null
    if (!removed.every((id): id is string => typeof id === 'string' && PERSON_ID.test(id))) return null
    change.removed = removed
  }
  return change
}

/** A plan as the organizer's browser sends it: decisions only, in the storage-safe shape. */
export function readPlan(x: unknown, now: number): Omit<CarpoolPlan, 'basedOn' | 'plannedAt'> | null {
  if (!isObj(x) || !onlyKeys(x, ['driverId', 'venue', 'out', 'ret'])) return null
  if (typeof x.driverId !== 'string' || !PERSON_ID.test(x.driverId)) return null
  const venue = readPlace(x.venue, now)
  const out = readDecisions(x.out, now)
  if (!venue || !out) return null
  const plan: Omit<CarpoolPlan, 'basedOn' | 'plannedAt'> = { driverId: x.driverId, venue, out }
  if (x.ret !== undefined) {
    const ret = readDecisions(x.ret, now)
    if (!ret) return null
    plan.ret = ret
  }
  return plan
}

// ------------------------------------------------------------ daily caps

/** What a carpool has spent today, kept apart from its state so it never bumps a version. */
export interface Usage {
  day: string
  plans: number
  rebuilds: number
  /** Added with votes; a day counted before then reads as none. */
  options?: number
}

/** How someone may travel, in the shape the cost model counts. */
export function modesOf(p: StoredPerson): FriendModes {
  return { drive: p.canDrive, transit: p.modes.transit, taxi: p.modes.taxi }
}

/**
 * What sizes a carpool's share of the app's Google budget. Facts about the
 * carpool, read from what it holds — a browser doesn't get to say what its own
 * work will cost.
 */
export interface ClaimFacts {
  /**
   * Whose ways there a plan looks up: everyone with a starting point but the
   * driver — or, when Shotgun picks, all of them, since nobody knows yet.
   */
  going: FriendModes[]
  /** Everyone with a starting point, for the who-drives screen. */
  crowd: number
  /** Whoever is claiming, when they're one of them. */
  me?: FriendModes
  roundTrip: boolean
  autoDriver: boolean
  organizer: boolean
}

export interface Caps {
  plans: number
  rebuilds: number
  options: number
}

/**
 * `options` is a rider working out every way they could travel, to vote on —
 * only when the organizer isn't online to hand them over for nothing.
 */
export type ClaimKind = 'plan' | 'rebuild' | 'options'

/**
 * One plan or one rebuild of this carpool's times, if today's cap allows. A
 * plan is the organizer's alone; working out your own times takes being in
 * the carpool. The caps keep one carpool — a leaked link, a stuck page — from
 * eating the whole app's Google budget.
 */
export function claimUsage(
  s: CarpoolState,
  usage: Usage | undefined,
  kind: ClaimKind,
  tokenHash: string | null,
  day: string,
  caps: Caps,
): Result<Usage> {
  const admin = !!tokenHash && tokenHash === s.adminHash
  const member = admin || (!!tokenHash && s.members.some((m) => m.tokenHash === tokenHash))
  if (kind === 'plan' ? !admin : !member) {
    return fail(403, kind === 'plan' ? 'Only whoever started the carpool can plan it.' : 'Join the carpool to see your own times.')
  }
  const today: Usage = usage?.day === day ? { options: 0, ...usage } : { day, plans: 0, rebuilds: 0, options: 0 }
  const field = kind === 'plan' ? 'plans' : kind === 'rebuild' ? 'rebuilds' : 'options'
  const used = today[field] ?? 0
  if (used >= caps[field]) {
    return fail(
      429,
      kind === 'plan'
        ? `This carpool has been planned ${caps.plans} times today — that's the most it can be. Try again tomorrow.`
        : kind === 'rebuild'
          ? "This carpool's times have been worked out a lot today. Try again tomorrow."
          : "Everyone's options have been worked out a lot today. Try again tomorrow — or vote when the organizer has it open.",
    )
  }
  return { ok: true, value: { ...today, [field]: used + 1 } }
}

// ---------------------------------------------------------- ids and tokens

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/**
 * Uniform base62. A byte picks a character only when it's below 248 (62 × 4);
 * taking every byte mod 62 would make the first eight characters likelier.
 */
export function randomId(length: number, fill: (b: Uint8Array) => void = (b) => crypto.getRandomValues(b)): string {
  let out = ''
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2)
    fill(bytes)
    for (const b of bytes) {
      if (b < 248 && out.length < length) out += BASE62[b % 62]
    }
  }
  return out
}

/** 11 characters is 65 bits: the link is the key, so it can't be guessable. */
export const newCarpoolId = () => randomId(11)
export const newPersonId = () => `p${randomId(8)}`

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Tokens are kept only as hashes, so a leaked copy of storage edits nothing. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------- changes

/**
 * The next version. Any change after a plan overtakes it, and `because` says
 * how, in words the "plan again" note can use as they are.
 */
function bumped(s: CarpoolState, patch: Partial<CarpoolState>, because: string): CarpoolState {
  const next = { ...s, ...patch, version: s.version + 1 }
  if (next.plan) next.staleBecause = because
  return next
}

/** The admin can change anything; a person's own token changes their own card. */
function mayEdit(s: CarpoolState, tokenHash: string | null, personId: string): boolean {
  if (!tokenHash) return false
  if (tokenHash === s.adminHash) return true
  return s.members.some((m) => m.person.id === personId && m.tokenHash === tokenHash)
}

export function join(s: CarpoolState, person: StoredPerson, tokenHash: string): Result<CarpoolState> {
  if (s.members.length >= MAX_PEOPLE) return fail(409, 'This carpool is full.')
  return { ok: true, value: bumped(s, { members: [...s.members, { person, tokenHash }] }, `${person.name} joined`) }
}

export function updatePerson(s: CarpoolState, person: StoredPerson, tokenHash: string | null): Result<CarpoolState> {
  const at = s.members.findIndex((m) => m.person.id === person.id)
  if (at < 0) return fail(404, 'No such person in this carpool.')
  if (!mayEdit(s, tokenHash, person.id)) return fail(403, "That card isn't yours to change.")
  const members = s.members.map((m, i) => (i === at ? { ...m, person } : m))
  return { ok: true, value: bumped(s, { members }, `${person.name}'s card changed`) }
}

export function removePerson(s: CarpoolState, personId: string, tokenHash: string | null): Result<CarpoolState> {
  const leaving = s.members.find((m) => m.person.id === personId)
  if (!leaving) return fail(404, 'No such person in this carpool.')
  if (!mayEdit(s, tokenHash, personId)) return fail(403, "That card isn't yours to remove.")
  const next = bumped(
    s,
    { members: s.members.filter((m) => m.person.id !== personId) },
    `${leaving.person.name} left`,
  )
  if (next.driverId === personId) {
    delete next.driverId
    delete next.votes
  } else if (next.votes?.[personId]) {
    const { [personId]: _, ...rest } = next.votes
    next.votes = rest
  }
  return { ok: true, value: next }
}

export function updateTrip(
  s: CarpoolState,
  trip: CarpoolTrip,
  driverId: string | undefined,
  tokenHash: string | null,
): Result<CarpoolState> {
  if (tokenHash !== s.adminHash) return fail(403, 'Only whoever started the carpool can change the trip.')
  if (driverId !== undefined && !s.members.some((m) => m.person.id === driverId)) {
    return fail(400, "The driver has to be one of the carpool's people.")
  }
  // A new name isn't a new route: same version, and the plan stays current.
  if (driverId === s.driverId && sameButTitle(s.trip, trip)) return { ok: true, value: { ...s, trip } }
  const next = bumped(s, { trip }, driverId === s.driverId ? 'The trip changed' : 'The driver changed')
  if (driverId === undefined) delete next.driverId
  else next.driverId = driverId
  // Every vote was for a way of meeting that driver's car.
  if (driverId !== s.driverId) delete next.votes
  return { ok: true, value: next }
}

/** Whether two trips differ in nothing but their title. Both come through readTrip, so keys line up. */
function sameButTitle(a: CarpoolTrip, b: CarpoolTrip): boolean {
  const { title: _a, ...restA } = a
  const { title: _b, ...restB } = b
  return JSON.stringify(restA) === JSON.stringify(restB)
}

/**
 * The organizer's edits and the plan made from them, saved together. Changes
 * the organizer made on the trip page stay in their browser until they replan,
 * so members see one update — the new plan — rather than every tap along the
 * way, each marking the plan out of date. Applied through the same functions
 * as one edit at a time, with their checks, so nothing is possible here that
 * isn't possible there.
 */
export interface Replan {
  trip?: CarpoolTrip
  /** null leaves the driver to Shotgun; absent leaves the driver as it is. */
  driverId?: string | null
  people?: StoredPerson[]
  removed?: string[]
  plan: Omit<CarpoolPlan, 'basedOn' | 'plannedAt'>
}

export function applyReplan(s: CarpoolState, change: Replan, tokenHash: string | null, now: number): Result<CarpoolState> {
  if (tokenHash !== s.adminHash) return fail(403, 'Only whoever started the carpool can plan it.')
  let next = s
  if (change.trip || change.driverId !== undefined) {
    const driverId = change.driverId === undefined ? next.driverId : (change.driverId ?? undefined)
    const r = updateTrip(next, change.trip ?? next.trip, driverId, tokenHash)
    if (!r.ok) return r
    next = r.value
  }
  for (const person of change.people ?? []) {
    const r = updatePerson(next, person, tokenHash)
    if (!r.ok) return r
    next = r.value
  }
  for (const id of change.removed ?? []) {
    const r = removePerson(next, id, tokenHash)
    if (!r.ok) return r
    next = r.value
  }
  return savePlan(next, change.plan, tokenHash, now)
}

/**
 * The organizer's plan, as decisions. Saving it makes its driver the
 * carpool's driver and marks the version it was made against.
 */
export function savePlan(
  s: CarpoolState,
  plan: Omit<CarpoolPlan, 'basedOn' | 'plannedAt'>,
  tokenHash: string | null,
  now: number,
): Result<CarpoolState> {
  if (tokenHash !== s.adminHash) return fail(403, 'Only whoever started the carpool can plan it.')
  const ids = new Set(s.members.map((m) => m.person.id))
  if (!ids.has(plan.driverId)) return fail(400, "The driver has to be one of the carpool's people.")
  const riders = [...Object.keys(plan.out), ...Object.keys(plan.ret ?? {})]
  if (riders.some((id) => !ids.has(id) || id === plan.driverId)) {
    return fail(400, "The plan names someone who isn't riding in this carpool.")
  }
  const version = s.version + 1
  const next: CarpoolState = { ...s, version, driverId: plan.driverId, plan: { ...plan, basedOn: version, plannedAt: now } }
  delete next.staleBecause
  // Shotgun can pick a different driver than the one people voted around.
  if (plan.driverId !== s.driverId) delete next.votes
  return { ok: true, value: next }
}

/**
 * A rider's vote, or `null` to take it back. A person votes for themselves
 * (the admin may act for anyone, as with cards). Doesn't bump the version: the
 * trip hasn't changed, only someone's preference within it.
 */
export function castVote(
  s: CarpoolState,
  personId: string,
  vote: Omit<StoredVote, 'at'> | null,
  tokenHash: string | null,
  now: number,
): Result<CarpoolState> {
  if (!s.members.some((m) => m.person.id === personId)) return fail(404, 'No such person in this carpool.')
  if (!mayEdit(s, tokenHash, personId)) return fail(403, "That vote isn't yours to cast.")
  if (personId === s.driverId) return fail(400, 'Whoever drives has no way in to vote on.')
  const votes = { ...s.votes }
  if (vote) votes[personId] = { ...vote, at: now }
  else delete votes[personId]
  const next: CarpoolState = { ...s, votes }
  if (!Object.keys(votes).length) delete next.votes
  return { ok: true, value: next }
}

/**
 * A new carpool. The organizer's own cards (themselves, and anyone they add by
 * hand) carry no token of their own: the admin token edits them.
 */
export function createState(
  id: string,
  trip: CarpoolTrip,
  people: StoredPerson[],
  driver: number | undefined,
  adminHash: string,
  now: number,
): Result<CarpoolState> {
  if (people.length > MAX_PEOPLE) return fail(400, `A carpool holds at most ${MAX_PEOPLE} people.`)
  if (driver !== undefined && !people[driver]) return fail(400, "The driver has to be one of the carpool's people.")
  const state: CarpoolState = {
    id,
    createdAt: now,
    version: 1,
    adminHash,
    trip,
    members: people.map((person) => ({ person })),
  }
  if (driver !== undefined) state.driverId = people[driver].id
  return { ok: true, value: state }
}
