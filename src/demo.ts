import type { CostSettings, FriendModes, Place } from './types'

export interface DemoTrip {
  /** Heading the preset is filed under in the form — a flat list is unreadable. */
  group: 'Seattle' | 'North Jersey'
  label: string
  origin: Place
  destination: Place
  /** Set for scenarios tied to a day of the week (see `upcoming`); otherwise today. */
  eventDate?: string
  arriveBy: string
  returnAt: string
  /** Defaults to true. Set false for one-way scenarios. */
  roundTrip?: boolean
  /** Set only when the crew comes back on a different day. */
  returnDate?: string
  /** Scenario-specific cost/scoring overrides, merged over the user's settings. */
  settings?: Partial<CostSettings>
  friends: { name: string; place: Place; modes: FriendModes; loadMin?: number }[]
}

const ALL_MODES: FriendModes = { drive: true, transit: true, taxi: true }
const NO_TAXI: FriendModes = { drive: true, transit: true, taxi: false }
const TRANSIT_ONLY: FriendModes = { drive: false, transit: true, taxi: false }
const NO_MODES: FriendModes = { drive: false, transit: false, taxi: false }

const SUN = 0
const FRI = 5
const SAT = 6

/**
 * The next given weekday at least two days out, plus `thenDays`, as a date on
 * this device's calendar.
 *
 * Presets used to carry fixed dates, and each one went quietly stale the day it
 * passed: a departure in the past makes Google fall back to traffic-unaware
 * routing, and the numbers stop matching the record. Rolling forward keeps
 * what made each scenario what it is — a Saturday ski day, a Friday airport run
 * with the flight home on Sunday.
 */
function upcoming(weekday: number, thenDays = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + 2)
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7) + thenDays)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Built-in example runs — real scenarios that double as regression cases.
 * Places carry exact coordinates so they work in both live and demo mode.
 *
 * The eight entries added 2026-08-29 come from a live field-test session; each
 * one is the reproduction case for a specific finding, noted above it. The
 * dates in the notes are when each run happened; the presets themselves roll
 * forward (see `upcoming`).
 */
export const DEMO_TRIPS: DemoTrip[] = [
  // ---------------------------------------------------------------- Seattle
  // True story (2026-08-27): short urban hop, 3-min detours, intersection-named
  // meetup spots — the opposite geometry of the NJ run.
  {
    group: 'Seattle',
    label: 'Magnolia → Bongos, crew in Ballard & Capitol Hill',
    origin: {
      name: '3441 33rd Ave W',
      address: '3441 33rd Ave W, Seattle, WA 98199, USA',
      location: { lat: 47.6516751, lng: -122.3998326 },
    },
    destination: {
      name: 'Bongos',
      address: '6501 Aurora Ave N, Seattle, WA 98103, USA',
      location: { lat: 47.6767501, lng: -122.3469011 },
    },
    arriveBy: '17:00',
    returnAt: '18:45',
    friends: [
      {
        name: 'Tyler',
        place: {
          name: 'Sloop Tavern',
          address: '2830 NW Market St, Seattle, WA 98107, USA',
          location: { lat: 47.6688714, lng: -122.3943177 },
        },
        modes: NO_TAXI,
      },
      {
        name: 'Jonah',
        place: {
          name: 'Hot Cakes Capitol Hill',
          address: '1650 E Olive Wy, Seattle, WA 98102, USA',
          location: { lat: 47.6199044, lng: -122.3238326 },
        },
        modes: NO_TAXI,
      },
    ],
  },
  // True story (2026-09-05): three riders arriving three different ways, and a
  // destination with two genuinely different routes — east over the toll
  // bridge, or north through Theo's neighbourhood. The regression case for
  // return-leg consistency.
  {
    group: 'Seattle',
    label: 'Seattle → Stevens Pass, three riders, three ways in',
    origin: {
      name: '1523 3rd Ave W',
      address: '1523 3rd Ave W, Seattle, WA 98119, USA',
      location: { lat: 47.6330511, lng: -122.3613425 },
      placeId: 'ChIJCYVEZGwVkFQRG6AbX-jaNSY',
    },
    destination: {
      name: 'Stevens Pass',
      address: 'Stevens Pass, US-2, Skykomish, WA 98288, USA',
      location: { lat: 47.7446937, lng: -121.0894306 },
      placeId: 'ChIJDaQL2StdkFQRZ5c7p9U5LQ8',
    },
    eventDate: upcoming(SAT),
    arriveBy: '11:30',
    returnAt: '16:00',
    friends: [
      {
        name: 'Itay',
        place: {
          name: '3441 33rd Ave W',
          address: '3441 33rd Ave W, Seattle, WA 98199, USA',
          location: { lat: 47.6516751, lng: -122.3998326 },
        },
        modes: NO_TAXI,
      },
      {
        name: 'Tyler',
        place: {
          name: 'Sloop Tavern',
          address: '2830 NW Market St, Seattle, WA 98107, USA',
          location: { lat: 47.6688714, lng: -122.3943177 },
        },
        modes: NO_TAXI,
      },
      {
        name: 'Theo',
        place: {
          name: "Theo's place",
          address: 'Green Lake, Seattle, WA, USA',
          location: { lat: 47.7061227, lng: -122.3258649 },
          placeId: 'ChIJn7o7cFYRkFQR2aZK1iTplW4',
        },
        modes: NO_TAXI,
      },
    ],
  },
  // S1 — the ranking inversion at small scale. Tyler is told to drive to the
  // driver and ride along (25 min door-to-door) when driving himself is 15 and
  // costs the driver nothing either way. Jonah lives 3 minutes from the arena
  // and is told to drive rather than walk.
  {
    group: 'Seattle',
    label: 'Magnolia → Climate Pledge Arena — ranking inversion, walk-vs-drive',
    origin: {
      name: '3441 33rd Ave W',
      address: '3441 33rd Ave W, Seattle, WA 98199, USA',
      location: { lat: 47.6516751, lng: -122.3998326 },
    },
    destination: {
      name: 'Climate Pledge Arena',
      address: '334 1st Ave N, Seattle, WA 98109, USA',
      location: { lat: 47.622094, lng: -122.353984 },
      placeId: 'ChIJ046-cUQVkFQRJy7KU2evBN4',
    },
    eventDate: upcoming(SAT),
    arriveBy: '19:00',
    returnAt: '22:00',
    friends: [
      {
        name: 'Tyler',
        place: {
          name: 'Sloop Tavern',
          address: '2830 NW Market St, Seattle, WA 98107, USA',
          location: { lat: 47.6688714, lng: -122.3943177 },
        },
        modes: NO_TAXI,
      },
      {
        name: 'Jonah',
        place: {
          name: "Dick's Drive-In",
          address: '500 Queen Anne Ave N, Seattle, WA 98109, USA',
          location: { lat: 47.623445, lng: -122.3564491 },
          placeId: 'ChIJJxszkEMVkFQRir4VQRt8zwc',
        },
        modes: NO_TAXI,
      },
    ],
  },
  // S2 — a rider across water. Every car option is priced on road miles, so a
  // Washington State Ferry crossing costs $1.53 of petrol and nothing else;
  // cabs are quoted straight across the sound; the drive-and-park meetup lands
  // in a paid garage 400 m from the stadium.
  {
    group: 'Seattle',
    label: 'Magnolia → Lumen Field, rider on Bainbridge Island — ferry fares',
    origin: {
      name: '3441 33rd Ave W',
      address: '3441 33rd Ave W, Seattle, WA 98199, USA',
      location: { lat: 47.6516751, lng: -122.3998326 },
    },
    destination: {
      name: 'Lumen Field',
      address: '800 Occidental Ave S, Seattle, WA 98134, USA',
      location: { lat: 47.5951518, lng: -122.3316394 },
      placeId: 'ChIJKxjxuaNqkFQR3CK6O1HNNqY',
    },
    eventDate: upcoming(SUN),
    arriveBy: '12:00',
    returnAt: '16:30',
    friends: [
      {
        name: 'Marcus',
        place: {
          name: 'Bainbridge Island Ferry Passenger Terminal',
          address: 'Ferry Dock, Bainbridge Island, WA 98110, USA',
          location: { lat: 47.6233613, lng: -122.5108684 },
          placeId: 'ChIJjf0ZwgM_kFQREY9dHU-dtB8',
        },
        modes: ALL_MODES,
      },
    ],
  },
  // S3 — the same ranking inversion at scale: 22 minutes and $1.32 against
  // Priya, for no gain to the driver. Also the run where drive-and-park snapped
  // to a private residential condo garage.
  {
    group: 'Seattle',
    label: 'West Seattle → Chateau Ste. Michelle, rider in Tacoma — inversion at scale',
    origin: {
      name: 'Easy Street Records & Cafe',
      address: '4559 California Ave SW, Seattle, WA 98116, USA',
      location: { lat: 47.5612549, lng: -122.3870152 },
      placeId: 'ChIJEw2sg_lAkFQR25Oh_sq8qRY',
    },
    destination: {
      name: 'Chateau Ste. Michelle Winery',
      address: '14111 NE 145th St, Woodinville, WA 98072, USA',
      location: { lat: 47.7310438, lng: -122.1510228 },
      placeId: 'ChIJeSBs_7ANkFQRtUTMZjKQB9c',
    },
    eventDate: upcoming(SAT),
    arriveBy: '14:00',
    returnAt: '18:00',
    friends: [
      {
        name: 'Priya',
        place: {
          name: 'Proctor District',
          address: 'Proctor District, Tacoma, WA, USA',
          location: { lat: 47.2710908, lng: -122.4888864 },
          placeId: 'ChIJaxejF-9UkFQRBgv-7T_oa3U',
        },
        modes: NO_TAXI,
      },
    ],
  },
  // S3-B — the control that proved the inversion is not tunable. Same trip at
  // driverWeight 1.0 and one-way; halving the weight left the recommendation
  // untouched, because the winning option costs the driver zero. Noam's 15-min
  // loading time is the loadMin regression case.
  {
    group: 'Seattle',
    label: 'West Seattle → Chateau Ste. Michelle — one-way, driver weight 1.0',
    origin: {
      name: 'Easy Street Records & Cafe',
      address: '4559 California Ave SW, Seattle, WA 98116, USA',
      location: { lat: 47.5612549, lng: -122.3870152 },
      placeId: 'ChIJEw2sg_lAkFQR25Oh_sq8qRY',
    },
    destination: {
      name: 'Chateau Ste. Michelle Winery',
      address: '14111 NE 145th St, Woodinville, WA 98072, USA',
      location: { lat: 47.7310438, lng: -122.1510228 },
      placeId: 'ChIJeSBs_7ANkFQRtUTMZjKQB9c',
    },
    eventDate: upcoming(SAT),
    arriveBy: '14:00',
    returnAt: '18:00',
    roundTrip: false,
    settings: { driverWeight: 1.0 },
    friends: [
      {
        name: 'Priya',
        place: {
          name: 'Proctor District',
          address: 'Proctor District, Tacoma, WA, USA',
          location: { lat: 47.2710908, lng: -122.4888864 },
          placeId: 'ChIJaxejF-9UkFQRBgv-7T_oa3U',
        },
        modes: NO_TAXI,
      },
      {
        name: 'Noam',
        place: {
          name: 'Northgate Station',
          address: '401 NE Northgate Way, Seattle, WA 98125, USA',
          location: { lat: 47.7061227, lng: -122.3258649 },
          placeId: 'ChIJn7o7cFYRkFQR2aZK1iTplW4',
        },
        modes: NO_TAXI,
        loadMin: 15,
      },
    ],
  },
  // S4 — the multi-day airport run. Two and a half days in the SeaTac garage
  // reported as $4.19 total, because parking does not exist in the model; the
  // stubs are headed with one date for a trip that spans three; Harel drives
  // himself and is still billed a share.
  {
    group: 'Seattle',
    label: 'Magnolia → SeaTac, back Sunday night — parking, multi-day stubs',
    origin: {
      name: '3441 33rd Ave W',
      address: '3441 33rd Ave W, Seattle, WA 98199, USA',
      location: { lat: 47.6516751, lng: -122.3998326 },
    },
    destination: {
      name: 'Seattle-Tacoma International Airport',
      address: '17801 International Blvd, SeaTac, WA 98158, USA',
      location: { lat: 47.4483652, lng: -122.3085927 },
      placeId: 'ChIJ_f7qQlVDkFQRtzfcx8TZ05k',
    },
    eventDate: upcoming(FRI),
    arriveBy: '05:30',
    returnDate: upcoming(FRI, 2),
    returnAt: '23:40',
    friends: [
      {
        name: 'Moose',
        place: {
          name: 'Columbia City',
          address: 'Columbia City, Seattle, WA, USA',
          location: { lat: 47.5607405, lng: -122.2870297 },
          placeId: 'ChIJsYumWgxqkFQR-IwG8kgrYPo',
        },
        modes: TRANSIT_ONLY,
      },
      {
        name: 'Harel',
        place: {
          name: 'Beacon Hill',
          address: 'Beacon Hill, Seattle, WA, USA',
          location: { lat: 47.552585, lng: -122.3009371 },
          placeId: 'ChIJITtolOBBkFQRFow-baAPCWE',
        },
        modes: ALL_MODES,
      },
    ],
  },

  // ----------------------------------------------------------- North Jersey
  // The founding scenario: long-haul corridor, transit meetups, NYC tolls.
  {
    group: 'North Jersey',
    label: 'Tenafly → Cherry Hill, friend in Manhattan',
    origin: { name: 'Tenafly, NJ', location: { lat: 40.9254, lng: -73.9629 } },
    destination: { name: 'Cherry Hill, NJ', location: { lat: 39.9348, lng: -75.0307 } },
    arriveBy: '19:00',
    returnAt: '23:00',
    friends: [
      {
        name: 'Alex',
        place: { name: 'Midtown Manhattan, NYC', location: { lat: 40.7549, lng: -73.984 } },
        modes: ALL_MODES,
      },
    ],
  },
  // N4 — large, correct NYC toll deltas: a Brooklyn door pickup priced at
  // $41.09 out and $46.99 back, which is what properly buries it. The original
  // run also carried a relay driver in New Brunswick; relay is being removed as
  // a concept, so this entry keeps only the toll case. The interception it was
  // meant to test belongs to the pod model.
  {
    group: 'North Jersey',
    label: 'Tenafly → Princeton, rider in Williamsburg — NYC toll deltas',
    origin: {
      name: '40 Mellon Ln',
      address: '40 Mellon Ln, Tenafly, NJ 07670, USA',
      location: { lat: 40.926153, lng: -73.9741838 },
      placeId: 'ChIJYzHjKbHxwokRUTUHokylqmQ',
    },
    destination: {
      name: 'Princeton University',
      address: 'Princeton, NJ 08544, USA',
      location: { lat: 40.3430942, lng: -74.6550739 },
      placeId: 'ChIJ6baYzdjmw4kRTwKQ-tZ-ugI',
    },
    eventDate: upcoming(SAT),
    arriveBy: '15:00',
    returnAt: '20:00',
    friends: [
      {
        name: 'Matan',
        place: {
          name: 'Williamsburg',
          address: 'Williamsburg, Brooklyn, NY, USA',
          location: { lat: 40.7081156, lng: -73.9570696 },
          placeId: 'ChIJQSrBBv1bwokRbNfFHCnyeYI',
        },
        modes: TRANSIT_ONLY,
      },
    ],
  },
  // N5 — the degradation cases. No transit service to the mountain, so the
  // gate fires and says so; Gil has every mode switched off and gets exactly
  // one option; Itamar is offered a 7½-hour wait as a peer, because nothing
  // caps it. Also the clearest instance of "free" and "unknown" tolls being
  // the same number on one screen.
  {
    group: 'North Jersey',
    label: 'Tenafly → Mountain Creek — no transit, all modes off, unbounded wait',
    origin: {
      name: '40 Mellon Ln',
      address: '40 Mellon Ln, Tenafly, NJ 07670, USA',
      location: { lat: 40.926153, lng: -73.9741838 },
      placeId: 'ChIJYzHjKbHxwokRUTUHokylqmQ',
    },
    destination: {
      name: 'Mountain Creek Resort',
      address: '200 NJ-94, Vernon Township, NJ 07462, USA',
      location: { lat: 41.1921333, lng: -74.5023023 },
      placeId: 'ChIJkfn6mQU-w4kRlUetCw30Lh4',
    },
    eventDate: upcoming(SAT),
    arriveBy: '09:00',
    returnAt: '16:00',
    friends: [
      {
        name: 'Itamar',
        place: {
          name: 'Wayne',
          address: 'Wayne, NJ, USA',
          location: { lat: 40.948903, lng: -74.273578 },
          placeId: 'ChIJ04Q8EWACw4kRRAOyHJpTVOY',
        },
        modes: TRANSIT_ONLY,
      },
      {
        name: 'Gil',
        place: {
          name: 'Ridgewood',
          address: 'Ridgewood, NJ 07450, USA',
          location: { lat: 40.9786143, lng: -74.1132115 },
          placeId: 'ChIJOYyoQ6XkwokRsJcmXQpaGAc',
        },
        modes: NO_MODES,
      },
    ],
  },
  // N6 — the waypoint-reorder regression. Riders are listed deliberately out
  // of geographic sequence (Cherry Hill is 92% of the way there, Fort Lee 5%,
  // Newark 15%); a correct plan collects them Fort Lee → Newark → Cherry Hill.
  // Do not tidy this order. Also the run where a door-pickup card reported the
  // entire trip's tolls as though the detour caused them.
  {
    group: 'North Jersey',
    label: 'Tenafly → Xfinity Mobile Arena, three riders entered scrambled',
    origin: {
      name: '40 Mellon Ln',
      address: '40 Mellon Ln, Tenafly, NJ 07670, USA',
      location: { lat: 40.926153, lng: -73.9741838 },
      placeId: 'ChIJYzHjKbHxwokRUTUHokylqmQ',
    },
    destination: {
      name: 'Xfinity Mobile Arena',
      address: '3601 S Broad St, Philadelphia, PA 19148, USA',
      location: { lat: 39.9012015, lng: -75.1719795 },
      placeId: 'ChIJR7HjD-zFxokRLbpFP7Ixn1I',
    },
    eventDate: upcoming(SAT),
    arriveBy: '19:00',
    returnAt: '23:00',
    friends: [
      {
        name: 'Mitch',
        place: {
          name: 'Cherry Hill Township',
          address: 'Cherry Hill Township, NJ, USA',
          location: { lat: 39.9139124, lng: -75.0102047 },
          placeId: 'ChIJlT7iC2bLxokRwL2t2OwJ2zU',
        },
        modes: TRANSIT_ONLY,
      },
      {
        name: 'Eitan',
        place: {
          name: 'Fort Lee',
          address: 'Fort Lee, NJ 07024, USA',
          location: { lat: 40.8521052, lng: -73.9723174 },
          placeId: 'ChIJUelm2Of2wokRRCV4_VtJdYU',
        },
        modes: TRANSIT_ONLY,
      },
      {
        name: 'Esha',
        place: {
          name: 'Newark',
          address: 'Newark, NJ, USA',
          location: { lat: 40.7315293, lng: -74.1744671 },
          placeId: 'ChIJHQ6aMnBTwokRc-T-3CrcvOE',
        },
        modes: TRANSIT_ONLY,
      },
    ],
  },
]
