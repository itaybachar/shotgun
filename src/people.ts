import type { Friend, Place } from './types'

/** How someone may travel when they aren't the one driving. Driving is `canDrive`. */
export interface PersonModes {
  transit: boolean
  taxi: boolean
}

/**
 * Everyone on a trip, the driver included. Who drives is a role the trip
 * assigns (`driverId`), not a different kind of input: the form, trip links
 * and carpools all hold one list of people, so nothing downstream bakes in a
 * single special person, and Phase C can pick the driver from this same list.
 */
export interface Person {
  id: string
  name: string
  start: Place | null
  /** When Google supplied `start`'s coordinates (epoch ms). They may be kept 30 days. */
  startFetchedAt?: number
  /** Has a car and can drive it — to meet the car, or as the driver. */
  canDrive: boolean
  /** Passenger seats in their car. Only meaningful when `canDrive`. */
  seats: number
  modes: PersonModes
  /** Minutes to load them and their gear; overrides the trip default. */
  loadMin?: number
}

/** A typical five-seat car, less the driver. */
export const DEFAULT_SEATS = 4

let personCounter = 0

export function makePerson(name: string, patch: Partial<Person> = {}): Person {
  return {
    id: `person-${Date.now()}-${personCounter++}`,
    name,
    start: null,
    canDrive: true,
    seats: DEFAULT_SEATS,
    modes: { transit: true, taxi: true },
    ...patch,
  }
}

/**
 * One plan's view of the people: the driver is where the car starts, and
 * everyone else is a rider. The engine plans exactly one car per call, so this
 * is the seam — Phase C chooses `driverId` and runs the same planner.
 */
export function planInput(
  people: Person[],
  driverId: string,
): { origin: Place | null; friends: Friend[]; seats: number } {
  const driver = people.find((p) => p.id === driverId)
  return {
    origin: driver?.start ?? null,
    friends: people.filter((p) => p.id !== driverId).map(asRider),
    seats: driver?.seats ?? DEFAULT_SEATS,
  }
}

function asRider(p: Person): Friend {
  const rider: Friend = {
    id: p.id,
    name: p.name,
    place: p.start,
    modes: { drive: p.canDrive, transit: p.modes.transit, taxi: p.modes.taxi },
  }
  if (p.loadMin != null) rider.loadMin = p.loadMin
  return rider
}

/**
 * People from the old shape: a start point that silently meant "you drive",
 * plus friends. For trip links made before people existed, and the presets.
 */
export function peopleFromTrip(
  origin: Place | null,
  friends: (Omit<Friend, 'id'> & { id?: string })[],
): { people: Person[]; driverId: string } {
  const you = makePerson('You', { start: origin })
  const riders = friends.map((f) => {
    const p = makePerson(f.name, {
      start: f.place,
      canDrive: f.modes.drive,
      seats: f.modes.drive ? DEFAULT_SEATS : 0,
      modes: { transit: f.modes.transit, taxi: f.modes.taxi },
    })
    if (f.id) p.id = f.id
    if (f.loadMin != null) p.loadMin = f.loadMin
    return p
  })
  return { people: [you, ...riders], driverId: you.id }
}

// ---------------------------------------------------------------------------
// The storage boundary.
//
// Google's terms let a place ID be kept indefinitely and coordinates for 30
// days, but persisting a place's name or address outside the user's session
// counts as scraping. So a stored place is its ID and coordinates, stamped
// with when they were fetched — and the name, address and parking details
// never cross this line. `label` is only ever text a person typed themselves.

export interface StoredPlace {
  placeId?: string
  lat: number
  lng: number
  /** Epoch ms when the coordinates came from Google. */
  fetchedAt: number
  label?: string
}

export interface StoredPerson {
  id: string
  name: string
  start: StoredPlace | null
  canDrive: boolean
  seats: number
  modes: PersonModes
  loadMin?: number
}

/** Field by field rather than a spread, so a field added to Place later can't slip through. */
export function toStoredPlace(place: Place, fetchedAt: number): StoredPlace {
  const s: StoredPlace = { lat: place.location.lat, lng: place.location.lng, fetchedAt }
  if (place.placeId) s.placeId = place.placeId
  return s
}

/**
 * A place back from storage. Its name is whatever this session looked up for
 * the place ID — never something stored — else the person's own label, else
 * `fallback` until the lookup lands.
 */
export function fromStoredPlace(s: StoredPlace, fallback: string, placeName?: string): Place {
  const place: Place = {
    name: placeName ?? s.label ?? fallback,
    location: { lat: s.lat, lng: s.lng },
  }
  if (s.placeId) place.placeId = s.placeId
  return place
}

export function toStored(p: Person, now = Date.now()): StoredPerson {
  const s: StoredPerson = {
    id: p.id,
    name: p.name,
    start: p.start ? toStoredPlace(p.start, p.startFetchedAt ?? now) : null,
    canDrive: p.canDrive,
    seats: p.seats,
    modes: { transit: p.modes.transit, taxi: p.modes.taxi },
  }
  if (p.loadMin != null) s.loadMin = p.loadMin
  return s
}

export function fromStored(s: StoredPerson, placeName?: string): Person {
  const p: Person = {
    id: s.id,
    name: s.name,
    start: s.start ? fromStoredPlace(s.start, `${s.name}'s start`, placeName) : null,
    canDrive: s.canDrive,
    seats: s.seats,
    modes: { transit: s.modes.transit, taxi: s.modes.taxi },
  }
  if (s.start) p.startFetchedAt = s.start.fetchedAt
  if (s.loadMin != null) p.loadMin = s.loadMin
  return p
}
