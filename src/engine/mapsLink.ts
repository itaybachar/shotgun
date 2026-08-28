import type { CombinedPlan, Friend, Place, TravelOption } from '../types'
import type { DirectionInput } from './optimizer'

// Google Maps URLs API — a plain URL scheme, no API key and no quota. Opens the
// native app on phones, the web app on desktop.
// https://developers.google.com/maps/documentation/urls/get-started

export type MapsMode = 'driving' | 'transit' | 'walking'

/** Coordinates address the point exactly; the place id makes Maps label it by name. */
function pointParams(place: Place, role: 'origin' | 'destination'): string[] {
  const coord = `${place.location.lat},${place.location.lng}`
  const parts = [`${role}=${encodeURIComponent(coord)}`]
  if (place.placeId) parts.push(`${role}_place_id=${encodeURIComponent(place.placeId)}`)
  return parts
}

export function directionsUrl(opts: {
  origin: Place
  destination: Place
  waypoints?: Place[]
  mode: MapsMode
}): string {
  const params = [
    'api=1',
    ...pointParams(opts.origin, 'origin'),
    ...pointParams(opts.destination, 'destination'),
  ]
  if (opts.waypoints?.length) {
    const wp = opts.waypoints
      .map((w) => `${w.location.lat},${w.location.lng}`)
      .join('|')
    params.push(`waypoints=${encodeURIComponent(wp)}`)
    // place ids must line up 1:1 with waypoints, so only send them if we have them all
    const ids = opts.waypoints.map((w) => w.placeId)
    if (ids.every(Boolean)) {
      params.push(`waypoint_place_ids=${encodeURIComponent(ids.join('|'))}`)
    }
  }
  params.push(`travelmode=${opts.mode}`)
  return `https://www.google.com/maps/dir/?${params.join('&')}`
}

/** The driver's whole run: start → every pickup/drop-off in visit order → destination. */
export function driverRouteUrl(input: DirectionInput, plan: CombinedPlan): string {
  return directionsUrl({
    origin: input.driverFrom,
    destination: input.driverTo,
    waypoints: plan.stops.map((s) => s.place),
    mode: 'driving',
  })
}

/**
 * The rider's own leg — how they get to the meetup. null when there's nothing
 * to navigate (door pickup: they wait at home).
 */
export function riderRouteUrl(
  friend: Friend,
  option: TravelOption,
  input: DirectionInput,
): string | null {
  if (!friend.place || option.kind === 'direct') return null

  const mode: MapsMode =
    option.riderMode ??
    (option.kind === 'meet-transit' || option.kind === 'relay' || option.kind === 'full-transit'
      ? 'transit'
      : 'driving')

  // Full transit never meets the car — the rider goes all the way to the venue.
  const destination =
    option.kind === 'full-transit' ? input.driverTo : (option.meetingPoint ?? input.driverTo)

  return directionsUrl({ origin: friend.place, destination, mode })
}
