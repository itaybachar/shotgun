import { makePerson, type Person } from './people'
import { upcoming } from './engine/schedule'
import type { Place } from './types'

const SAT = 6

/**
 * The trip on /demo — the one a stranger meets before they've typed anything.
 *
 * Every place is a coordinate the mock gazetteer already knows
 * (providers/mock.ts), so this plans offline, costs nothing, and never reaches
 * Google. Unlike the dev presets in demo.ts, none of it is a real person or a
 * real address: that file carries field-test homes and is compiled out of
 * production, this one ships.
 *
 * The cast is chosen so one plan shows the app making a judgement rather than
 * applying a rule: two riders the car picks up at the door, and one it is
 * honestly not worth the detour for. A crew who all live next door to each
 * other would demo nothing.
 *
 * The geography is doing real work there, and it was measured rather than
 * guessed. Everyone but Sam sits on the road Maya is already driving, so
 * collecting them costs her almost nothing and the ranking says so. Move the
 * same cast across the Hudson and the answers inverting is not a bug: with the
 * driver's minutes worth 2.5 of a rider's (driverWeight, settings.ts), a
 * detour has to earn itself, and off the driver's line it stops being able to.
 * Worth knowing before anyone "tidies" these coordinates.
 */

const TARRYTOWN: Place = { name: 'Tarrytown, NY', location: { lat: 41.0762, lng: -73.8587 } }
const YONKERS: Place = { name: 'Yonkers, NY', location: { lat: 40.9312, lng: -73.8988 } }
const FORDHAM: Place = { name: 'Fordham, Bronx, NYC', location: { lat: 40.862, lng: -73.89 } }
const WILLIAMSBURG: Place = { name: 'Williamsburg, Brooklyn, NYC', location: { lat: 40.7081, lng: -73.9571 } }
const MIDTOWN: Place = { name: 'Midtown Manhattan, NYC', location: { lat: 40.7549, lng: -73.984 } }

/**
 * The destination's clock, stated rather than looked up: the mock provider has
 * no timezone service, and a demo set in Midtown should read as 7 PM in
 * Midtown whether it is opened in New Jersey or in London.
 */
export const DEMO_TZ = 'America/New_York'

export interface DemoTripSetup {
  people: Person[]
  driverId: string
  destination: Place
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
  /** What the page calls the trip, in one line. */
  title: string
}

/**
 * Built fresh on each call rather than held as a module constant: `makePerson`
 * stamps ids from a counter, and the date rolls forward, so a value frozen at
 * import time would go stale in a tab left open overnight.
 */
export function demoTrip(): DemoTripSetup {
  // Maya drives, and she is not "you" — the page says plainly that this is
  // someone else's trip, and the plan's voice should agree with the page
  // rather than tell a stranger they're the one at the wheel (engine/voice.ts).
  const maya = makePerson('Maya', { start: TARRYTOWN, canDrive: true, seats: 4 })
  // Straight down Maya's road to the city: the car is passing his door anyway,
  // so it stops for him. The clearest thing the app does.
  const dev = makePerson('Dev', {
    start: YONKERS,
    canDrive: false,
    seats: 0,
    modes: { transit: true, taxi: true },
  })
  // Further down the same road, and the same answer — which is the point: the
  // ranking is reading the geometry, not alternating for variety's sake.
  const ruth = makePerson('Ruth', {
    start: FORDHAM,
    canDrive: false,
    seats: 0,
    modes: { transit: true, taxi: true },
  })
  // Across the East River, nowhere near the road: fetching him would cost the
  // car far more than his own way in, and the plan says so plainly. A demo
  // where everybody gets a lift would be hiding the judgement being made.
  const sam = makePerson('Sam', {
    start: WILLIAMSBURG,
    canDrive: false,
    seats: 0,
    modes: { transit: true, taxi: true },
  })

  return {
    people: [maya, dev, ruth, sam],
    driverId: maya.id,
    destination: MIDTOWN,
    eventDate: upcoming(SAT),
    arriveBy: '19:00',
    roundTrip: true,
    returnDate: '',
    returnAt: '23:00',
    title: 'Four friends to a show in Midtown, home the same night.',
  }
}
