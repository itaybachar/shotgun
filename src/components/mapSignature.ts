import type { Friend, LatLng, Place, RouteResult, TravelOption } from '../types'

/**
 * What the map's overlays are drawn from, as one string.
 *
 * MapView's effect used to depend on the arrays themselves, and both callers
 * build those inline — `riders.filter(…)`, `chosen.filter(…)` — so every render
 * handed it new identities for identical content and every overlay was torn
 * off the map and redrawn. GO and END blinked each time the options block
 * opened or closed. Comparing the content instead means a redraw happens when
 * the drawing would actually differ.
 *
 * The route is reduced to its two figures and its length rather than its whole
 * path: a few hundred points stringified on every render is the cost this is
 * meant to avoid, and no two routes between the same ends share all three.
 */
export interface OverlayInputs {
  route: Pick<RouteResult, 'durationMin' | 'distanceKm' | 'path'>
  driverFrom: Place
  driverTo: Place
  friends: Friend[]
  selectedOptions: TravelOption[]
}

const at = (l: LatLng | undefined): string => (l ? `${l.lat},${l.lng}` : '')

export function overlaySignature(i: OverlayInputs): string {
  return [
    i.route.durationMin,
    i.route.distanceKm,
    i.route.path.length,
    at(i.driverFrom.location),
    at(i.driverTo.location),
    // The initial is what a meetup marker prints, so a rename that changes it
    // has to redraw; the rest of the name never reaches the map.
    i.friends.map((f) => `${f.id}:${f.name.charAt(0).toUpperCase()}:${at(f.place?.location)}`).join('|'),
    i.selectedOptions.map((o) => `${o.friendId}:${o.kind}:${at(o.meetingPoint?.location)}`).join('|'),
  ].join(';')
}
