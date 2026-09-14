import type { LatLng, ParkingInfo, TransitStep } from '../types'

/*
 * Pure readers for what the Routes and Places libraries hand back. Kept apart
 * from GoogleProvider so they can be tested without the Maps SDK loaded: every
 * rule here was learned from a live response, and each is easy to undo by
 * accident.
 */

/** Routes returns LatLngAltitude-ish objects; accept every shape they come in. */
export function toPoint(p: any): LatLng | undefined {
  if (!p) return undefined
  const v = typeof p.toJSON === 'function' ? p.toJSON() : p
  const lat = typeof v.lat === 'function' ? v.lat() : v.lat
  const lng = typeof v.lng === 'function' ? v.lng() : v.lng
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : undefined
}

export function toDate(d: any): Date | undefined {
  if (!d) return undefined
  if (d instanceof Date) return d
  const parsed = new Date(d)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

export const msToMin = (ms: number | null | undefined) => (ms ?? 0) / 60_000

/**
 * Three states, and they must stay three. Captured against live responses:
 *
 *   no tollInfo          this route is toll-free    -> 0
 *   tollInfo, no prices  tolled, price unknown      -> null
 *   tollInfo with prices sum them                   -> number
 *
 * Collapsing the middle into 0 is what once reported a whole trip's tolls as
 * one rider's detour. Note the JS library spells it `estimatedPrices`, plural,
 * with numeric `units`, where REST says `estimatedPrice` with a string.
 */
export function readTolls(advisory: any): number | null {
  const tollInfo = advisory?.tollInfo
  if (!tollInfo) return 0
  const prices: any[] = tollInfo.estimatedPrices ?? tollInfo.estimatedPrice ?? []
  if (!prices.length) return null
  let usd = 0
  for (const p of prices) {
    if (p.currencyCode && p.currencyCode !== 'USD') continue
    usd += Number(p.units ?? 0) + Number(p.nanos ?? 0) / 1e9
  }
  return usd
}

/**
 * Google's parkingOptions, narrowed to the flags a rider actually needs before
 * leaving a car somewhere unfamiliar. Returns undefined when nothing is known,
 * which is the common case — the field is absent on most results, so the card
 * has to render happily without it.
 */
export function toParkingInfo(o: Record<string, unknown> | null | undefined): ParkingInfo | undefined {
  if (!o) return undefined
  const info: ParkingInfo = {}
  if (o.hasPaidParkingLot === true) info.paidLot = true
  if (o.hasFreeParkingLot === true) info.freeLot = true
  if (o.hasPaidGarageParking === true) info.paidGarage = true
  if (o.hasFreeGarageParking === true) info.freeGarage = true
  if (o.hasPaidStreetParking === true) info.paidStreet = true
  if (o.hasFreeStreetParking === true) info.freeStreet = true
  return Object.keys(info).length ? info : undefined
}

/**
 * A Routes leg step. Note `staticDurationMillis`: steps carry no
 * `durationMillis` at all, which is easy to miss and silently renders every
 * walk leg as 0 min.
 */
export function parseStep(step: any): TransitStep {
  const durationMin = msToMin(step.staticDurationMillis)
  const td = step.transitDetails
  if (td) {
    const line = td.transitLine
    const lineName = line?.shortName ?? line?.name ?? 'Transit'
    return {
      kind: 'transit',
      label: `${lineName} → ${td.arrivalStop?.name ?? ''}`,
      vehicle: line?.vehicle?.vehicleType ? String(line.vehicle.vehicleType) : undefined,
      lineName,
      departStop: td.departureStop?.name,
      departStopLocation: toPoint(td.departureStop?.location),
      arriveStop: td.arrivalStop?.name,
      arriveStopLocation: toPoint(td.arrivalStop?.location),
      departTime: toDate(td.departureTime),
      arriveTime: toDate(td.arrivalTime),
      durationMin,
    }
  }
  return { kind: 'walk', label: 'Walk', durationMin }
}

/**
 * Fold runs of walking into one leg each.
 *
 * The legacy service returned a walk to the stop, the ride, and a walk at the
 * far end. Routes breaks the same walking into a step per turn — a Bainbridge
 * itinerary came back as ten steps, seven of them walks under a minute, so the
 * card rendered a row of "0m" chips. Same journey either way; this is the shape
 * the UI was written for and the one a rider can read.
 */
export function coalesceWalks(steps: TransitStep[]): TransitStep[] {
  const out: TransitStep[] = []
  for (const s of steps) {
    const prev = out[out.length - 1]
    if (s.kind === 'walk' && prev?.kind === 'walk') prev.durationMin += s.durationMin
    else out.push({ ...s })
  }
  // A walk Google measures in seconds is still a walk; don't let rounding to
  // zero make the itinerary look like it skips a step.
  return out.filter((s) => s.kind !== 'walk' || s.durationMin >= 0.5)
}

/**
 * When the rider leaves home and when they get where they're going.
 *
 * The legacy DirectionsLeg carried `departure_time` / `arrival_time`; a Routes
 * leg carries neither, and only the transit steps are on a schedule. So anchor
 * on the first and last boarding and stretch out over the walks at each end.
 * Without this `waitMin` silently becomes zero everywhere, which is the whole
 * reason a 30-minute ferry wait or a 7-hour dawn wait is visible at all.
 */
export function transitWindow(steps: TransitStep[]): { departureTime?: Date; arrivalTime?: Date } {
  const first = steps.findIndex((s) => s.kind === 'transit')
  if (first < 0) return {}
  let last = first
  for (let i = steps.length - 1; i > first; i--) {
    if (steps[i].kind === 'transit') {
      last = i
      break
    }
  }
  const leadMin = steps.slice(0, first).reduce((a, s) => a + s.durationMin, 0)
  const trailMin = steps.slice(last + 1).reduce((a, s) => a + s.durationMin, 0)
  const dep = steps[first].departTime
  const arr = steps[last].arriveTime
  return {
    departureTime: dep ? new Date(dep.getTime() - leadMin * 60_000) : undefined,
    arrivalTime: arr ? new Date(arr.getTime() + trailMin * 60_000) : undefined,
  }
}

/** One part of a geocoded address, as Google's Geocoder returns it. */
export interface AddressPart {
  long_name: string
  short_name: string
  types: string[]
}

/**
 * Words for a point nobody named: the neighborhood with its city — "Adams,
 * Seattle" — since a neighborhood with only its state could be anywhere in it.
 * A city on its own takes its state instead. Without either, the address's
 * first two parts. Empty when there's nothing to go on.
 */
export function pointLabel(parts: AddressPart[], formatted: string): string {
  const pick = (type: string) => parts.find((c) => c.types.includes(type))
  const area = pick('neighborhood') ?? pick('sublocality')
  const city = pick('locality') ?? pick('postal_town')
  const state = pick('administrative_area_level_1')
  if (area && city && area.long_name !== city.long_name) return `${area.long_name}, ${city.long_name}`
  const place = area ?? city
  if (place) return state ? `${place.long_name}, ${state.short_name}` : place.long_name
  return formatted.split(',').slice(0, 2).join(',').trim()
}
