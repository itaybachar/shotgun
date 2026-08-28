import type { FriendModes, Place } from './types'

export interface DemoTrip {
  label: string
  origin: Place
  destination: Place
  /** Fixed date for scenarios tied to a specific day; otherwise today. */
  eventDate?: string
  arriveBy: string
  returnAt: string
  friends: { name: string; place: Place; modes: FriendModes }[]
}

const ALL_MODES: FriendModes = { drive: true, transit: true, taxi: true }
const NO_TAXI: FriendModes = { drive: true, transit: true, taxi: false }

/**
 * Built-in example runs — real scenarios that double as regression cases.
 * Places carry exact coordinates so they work in both live and demo mode.
 */
export const DEMO_TRIPS: DemoTrip[] = [
  // The founding scenario: long-haul corridor, transit meetups, NYC tolls.
  {
    label: 'Demo run — Tenafly → Cherry Hill, friend in Manhattan',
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
  // True story (2026-08-27): short urban hop, 3-min detours, intersection-named
  // meetup spots — the opposite geometry of the NJ run.
  {
    label: 'True story, Seattle — Magnolia → Bongos, crew in Ballard & Capitol Hill',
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
    label: 'True story — Seattle → Stevens Pass, three riders, three ways in',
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
    eventDate: '2026-09-05',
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
]
