import { describe, expect, it } from 'vitest'
import type {
  CostSettings,
  Friend,
  OptionKind,
  Place,
  RouteResult,
  TravelOption,
} from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import {
  buildCombined,
  outcomeOf,
  rankOptions,
  tripEnds,
  type DirectionInput,
} from './optimizer'

const SETTINGS: CostSettings = {
  mpg: 25,
  gasPricePerGallon: 3.2,
  taxiBase: 3,
  taxiPerMile: 2.5,
  taxiPerMinute: 0.6,
  pickupBufferMin: 3,
  driverWeight: 2.5,
  manualTollsUSD: 0,
}

function opt(
  kind: OptionKind,
  driverAddedMin: number,
  riderTotalMin: number,
  extra: Partial<TravelOption> = {},
): TravelOption {
  return {
    id: `${kind}:${extra.bringsOwnCar ? 'car' : ''}${driverAddedMin}/${riderTotalMin}`,
    kind,
    friendId: 'rider',
    title: kind,
    driverAddedMin,
    friendMin: 0,
    waitMin: 0,
    totalScoreMin: 0,
    reason: `${kind}.`,
    warnings: [],
    riderTotalMin,
    ...extra,
  }
}

const kinds = (options: TravelOption[]) => options.map((o) => o.kind)

describe('rankOptions', () => {
  it('orders by driver minutes times the weight, plus the rider door to door', () => {
    const options = [
      opt('full-transit', 0, 60),
      opt('meet-transit', 3, 50),
      opt('direct', 10, 30),
    ]
    rankOptions(options, SETTINGS)
    expect(kinds(options)).toEqual(['direct', 'meet-transit', 'full-transit'])
    expect(options.map((o) => o.totalScoreMin)).toEqual([55, 57.5, 60])
  })

  describe('preferring a shared car when driving yourself barely wins', () => {
    // Climate Pledge: Jonah lives three minutes from the arena. The five-minute
    // floor on the tolerance alone gave him a door pickup that cost the driver
    // five minutes to save him nothing, until the driver's detour was capped at
    // the rider's own journey.
    it('keeps a three-minute rider in their own car rather than send the driver five minutes out', () => {
      const own = opt('own-car', 0, 3)
      const options = [opt('direct', 5, 3), opt('full-transit', 0, 4), own]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(own)
      expect(own.reason).toBe('own-car.')
    })

    it('promotes that same pickup once the rider has enough journey to justify it', () => {
      const pickup = opt('direct', 5, 6)
      const options = [opt('own-car', 0, 6), pickup]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(pickup)
      expect(pickup.reason).toContain('No slower than driving themselves, and one less car.')
    })

    // Stevens Pass: before the tie-break, all three riders were told to drive
    // separately across the Cascades to save five to ten minutes each.
    it('gives Theo his +6 door pickup on a 93-minute journey', () => {
      const pickup = opt('direct', 6, 96)
      const options = [opt('own-car', 0, 93), pickup]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(pickup)
      expect(pickup.reason).toContain('Driving themselves would save about 3 min')
    })

    it('lets a rider drive over and leave the car at +13 on a two-hour journey', () => {
      const driveOver = opt('meet-driver', 0, 123, { bringsOwnCar: true })
      const options = [opt('own-car', 0, 110), opt('direct', 19, 115), driveOver]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(driveOver)
    })

    // Chateau Ste. Michelle: riding along costs Priya 21 minutes on a 65-minute
    // drive, well outside the tolerance, so the tie-break must stay out of it.
    it('leaves Priya in her own car when sharing costs her 21 minutes', () => {
      const own = opt('own-car', 0, 65)
      const options = [opt('meet-drive', 12, 86), own]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(own)
    })

    it('never promotes an option where the rider still travels on their own', () => {
      const own = opt('own-car', 0, 30)
      const options = [opt('full-transit', 0, 31), own]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(own)
    })

    it('does nothing when driving yourself is not the winner', () => {
      const pickup = opt('direct', 2, 10)
      const options = [opt('own-car', 0, 20), pickup]
      rankOptions(options, SETTINGS)
      expect(options[0]).toBe(pickup)
      expect(pickup.reason).toBe('direct.')
    })
  })
})

describe('outcomeOf', () => {
  const home: Place = { name: 'Home', location: { lat: 47.6516, lng: -122.3998 } }
  const venue: Place = { name: 'Climate Pledge Arena', location: { lat: 47.6221, lng: -122.354 } }
  const lot: Place = { name: 'Interbay lot', location: { lat: 47.645, lng: -122.377 } }
  const trip = { driverHome: home, destination: venue }

  it.each([
    ['meet-drive', { meetingPoint: lot }, lot, true],
    ['meet-driver', { bringsOwnCar: true }, home, true],
    ['meet-driver', {}, null, true],
    ['own-car', {}, venue, false],
    ['full-transit', {}, null, false],
    ['direct', {}, null, true],
    ['meet-transit', {}, null, true],
    ['meet-taxi', {}, null, true],
  ] as const)('%s %o leaves the car at %o', (kind, extra, carAt, inDriverCar) => {
    const o = opt(kind, 0, 0, { riderMode: 'driving', ...extra })
    expect(outcomeOf(o, trip)).toEqual({ kind, riderMode: 'driving', carAt, inDriverCar })
  })

  it('reads both ends of the trip the right way round on the ride home', () => {
    const settings = SETTINGS
    const ret = tripEnds({
      direction: 'return',
      driverFrom: venue,
      driverTo: home,
      friends: [],
      settings,
      roundTrip: true,
    })
    expect(ret).toEqual(trip)
  })
})

/** A provider that only knows how to answer the one route call buildCombined makes. */
function routeOnly(result: RouteResult): RoutingProvider {
  const unused = (): never => {
    throw new Error('not used by buildCombined')
  }
  return {
    id: 'mock',
    label: 'route only',
    ready: async () => {},
    suggest: unused,
    resolve: unused,
    route: async () => result,
    matrix: unused,
    describePoint: unused,
    placeLabel: unused,
    findMeetupSpot: unused,
    arrivalPoint: unused,
    timeZoneAt: unused,
  }
}

describe('buildCombined', () => {
  const home: Place = { name: 'Tenafly', location: { lat: 40.9262, lng: -73.9742 } }
  const venue: Place = { name: 'Xfinity Mobile Arena', location: { lat: 39.9012, lng: -75.172 } }
  const eitan: Friend = {
    id: 'eitan',
    name: 'Eitan',
    place: { name: 'Fort Lee', location: { lat: 40.8521, lng: -73.9723 } },
    modes: { drive: false, transit: true, taxi: false },
  }
  const esha: Friend = {
    id: 'esha',
    name: 'Esha',
    place: { name: 'Newark', location: { lat: 40.7315, lng: -74.1745 } },
    modes: { drive: false, transit: true, taxi: false },
  }
  const base: RouteResult = {
    durationMin: 100,
    distanceKm: 160,
    path: [home.location, venue.location],
    legDurationsMin: [100],
  }
  const input = (friends: Friend[]): DirectionInput => ({
    direction: 'outbound',
    driverFrom: home,
    driverTo: venue,
    arriveBy: new Date('2026-10-03T23:00:00Z'),
    friends,
    settings: { ...SETTINGS, manualTollsUSD: 6 },
    roundTrip: false,
  })
  const doorPickup = (f: Friend, added: number) =>
    opt('direct', added, 90, { id: `${f.id}:direct`, friendId: f.id, meetingPoint: f.place as Place })
  const viaEitan = (tollsUSD: number | null, legTollsUSD: (number | null)[]): RouteResult => ({
    durationMin: 107,
    distanceKm: 165,
    path: [home.location, eitan.place!.location, venue.location],
    legDurationsMin: [12, 95],
    tollsUSD,
    legTollsUSD,
  })

  it('prices the tolls on the combined route and pins each leg on the stop it reached', async () => {
    const plan = await buildCombined(
      routeOnly(viaEitan(20.5, [4, 16.5])),
      input([eitan]),
      base,
      [doorPickup(eitan, 8)],
      [eitan],
    )
    expect(plan.tollsKnown).toBe(true)
    expect(plan.tollsUSD).toBe(20.5)
    expect(plan.stops[0].tollsUSD).toBe(4)
  })

  it('marks known-but-unpriced tolls as not priced and falls back to the manual figure', async () => {
    const plan = await buildCombined(
      routeOnly(viaEitan(null, [null, null])),
      input([eitan]),
      base,
      [doorPickup(eitan, 8)],
      [eitan],
    )
    expect(plan.tollsKnown).toBe(false)
    expect(plan.tollsUSD).toBe(6)
  })

  it('keeps a toll-free route a known zero', async () => {
    const plan = await buildCombined(
      routeOnly(viaEitan(0, [0, 0])),
      input([eitan]),
      base,
      [doorPickup(eitan, 8)],
      [eitan],
    )
    expect(plan.tollsKnown).toBe(true)
    expect(plan.tollsUSD).toBe(0)
  })

  it('measures the driver detour once on the joint route, not as the sum of the cards', async () => {
    // Each card says +11, as if that rider were the only stop. Together the
    // route is 12 minutes longer, plus three minutes loading each.
    const plan = await buildCombined(
      routeOnly({
        durationMin: 112,
        distanceKm: 170,
        path: [home.location, eitan.place!.location, esha.place!.location, venue.location],
        legDurationsMin: [10, 5, 97],
        tollsUSD: 0,
        legTollsUSD: [0, 0, 0],
      }),
      input([eitan, esha]),
      base,
      [doorPickup(eitan, 11), doorPickup(esha, 11)],
      [eitan, esha],
    )
    expect(plan.driverDetourMin).toBe(18)
    expect(plan.occupants).toBe(3)
    expect(plan.stops.map((s) => s.friendId)).toEqual(['eitan', 'esha'])
  })
})
