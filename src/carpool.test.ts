import { describe, expect, it } from 'vitest'
import {
  carpoolFromForm,
  tripHasGone,
  carpoolIdFromPath,
  keysFor,
  lastDayOf,
  loadMe,
  noteLastDay,
  upcomingTripCount,
  markPlanOnArrival,
  planOnArrivalPending,
  saveKeys,
  saveMe,
  takePlanOnArrival,
  tokenFor,
  forgetTrip,
  tripIds,
  tripsFrom,
  withDraft,
  draftIsEmpty,
  emptyDraft,
  type CarpoolView,
  type FormTrip,
  type KeyValue,
} from './carpool'
import { makePerson } from './people'

function memory(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  }
}

const DAY = 24 * 60 * 60 * 1000

describe('carpool links', () => {
  it('know a carpool path when they see one', () => {
    expect(carpoolIdFromPath('/carpool/H7rW2P9l4fV')).toBe('H7rW2P9l4fV')
    expect(carpoolIdFromPath('/carpool/H7rW2P9l4fV/')).toBe('H7rW2P9l4fV')
    expect(carpoolIdFromPath('/carpool/short')).toBeNull()
    expect(carpoolIdFromPath('/')).toBeNull()
  })
})

describe('the keys a device holds', () => {
  it('keep each carpool apart', () => {
    const store = memory()
    saveKeys('AAAAAAAAAAA', { admin: 'a', me: 'p1', tokens: {} }, store)
    saveKeys('BBBBBBBBBBB', { me: 'p2', tokens: { p2: 'b' } }, store)
    expect(keysFor('AAAAAAAAAAA', store).admin).toBe('a')
    expect(keysFor('BBBBBBBBBBB', store).tokens.p2).toBe('b')
    expect(keysFor('CCCCCCCCCCC', store)).toEqual({ tokens: {} })
  })

  it("edit a card with its own token, or else the organizer's", () => {
    expect(tokenFor({ admin: 'a', tokens: { p1: 't1' } }, 'p1')).toBe('t1')
    expect(tokenFor({ admin: 'a', tokens: {} }, 'p9')).toBe('a')
    expect(tokenFor({ tokens: {} }, 'p9')).toBeUndefined()
  })

  it('survive storage that throws', () => {
    const broken: KeyValue = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {},
    }
    expect(keysFor('AAAAAAAAAAA', broken)).toEqual({ tokens: {} })
    expect(() => saveKeys('AAAAAAAAAAA', { tokens: {} }, broken)).not.toThrow()
  })
})

describe('remember me', () => {
  const me = {
    name: 'Priya',
    start: { placeId: 'ChIJabc', lat: 47.27, lng: -122.49, fetchedAt: 0 },
    canDrive: false,
    seats: 0,
    modes: { transit: true, taxi: true },
  }

  it('comes back as it was saved', () => {
    const store = memory()
    const now = Date.UTC(2026, 8, 11)
    saveMe({ ...me, start: { ...me.start, fetchedAt: now - DAY } }, store)
    expect(loadMe(now, store)?.start?.placeId).toBe('ChIJabc')
  })

  it('forgets a start older than 30 days, and keeps the rest', () => {
    const store = memory()
    const now = Date.UTC(2026, 8, 11)
    saveMe({ ...me, start: { ...me.start, fetchedAt: now - 31 * DAY } }, store)
    expect(loadMe(now, store)).toMatchObject({ name: 'Priya', start: null, canDrive: false })
  })

  it('can be forgotten', () => {
    const store = memory()
    saveMe(me, store)
    saveMe(null, store)
    expect(loadMe(Date.now(), store)).toBeNull()
  })
})

describe('a trip whose time has gone', () => {
  // 12:00 UTC on Sep 13 is 5 am that morning in the Pacific zone, named so the
  // answer never depends on the machine running the tests.
  const NOW = Date.UTC(2026, 8, 13, 12)
  const TZ = 'America/Los_Angeles'
  const trip = (patch: Partial<Parameters<typeof tripHasGone>[0]> = {}) => ({
    eventDate: '2026-09-13',
    arriveBy: '11:30',
    roundTrip: false,
    returnDate: '',
    returnAt: '16:00',
    ...patch,
  })
  const why = (patch?: Partial<Parameters<typeof tripHasGone>[0]>) => tripHasGone(trip(patch), NOW, TZ)

  it('lets a trip still ahead of its arrival through', () => {
    expect(why()).toBeNull()
  })

  it('sends a day that has gone back to the date', () => {
    expect(why({ eventDate: '2026-09-12' })).toMatch(/already over — check the date/)
  })

  it('sends a time that has gone back to the time, not the date', () => {
    // 4 am has gone by 5 am, and the day has not.
    expect(why({ arriveBy: '04:00' })).toMatch(/arrival time has already gone — check the time/)
  })

  it('reads the arrival in the destination’s clock, not the device’s', () => {
    // 7 am is past in the Pacific zone at 5 am? No — but it is in Jerusalem,
    // where NOW is 3 pm. The same trip, two zones, two answers.
    expect(tripHasGone(trip({ arriveBy: '07:00' }), NOW, TZ)).toBeNull()
    expect(tripHasGone(trip({ arriveBy: '07:00' }), NOW, 'Asia/Jerusalem')).toMatch(/already gone/)
  })

  it('refuses a return that leaves before the trip arrives', () => {
    expect(why({ roundTrip: true, returnDate: '2026-09-13', returnAt: '09:00' })).toMatch(/after you arrive/)
  })

  it('refuses a date or time it cannot read at all', () => {
    expect(why({ eventDate: '' })).toMatch(/Pick a date and an arrival time/)
  })
})

describe('a trip from the form', () => {
  const NOW = Date.UTC(2026, 8, 13, 12)
  const at = (lat: number, lng: number, name = 'somewhere') => ({ name, location: { lat, lng } })
  const form = (patch: Partial<FormTrip> = {}): FormTrip => {
    const me = makePerson('Itay', { start: at(47.65, -122.4) })
    return {
      people: [me, makePerson('Priya', { start: at(47.27, -122.49), canDrive: false, seats: 0 }), makePerson('')],
      driverId: me.id,
      autoDriver: false,
      destination: at(47.74, -121.09, 'Stevens Pass'),
      eventDate: '2026-09-19',
      arriveBy: '11:30',
      roundTrip: true,
      returnDate: '',
      returnAt: '16:00',
      title: '  Ski day ',
      ...patch,
    }
  }
  // Stevens Pass's own zone, named so "has the trip gone" never depends on the
  // machine running the tests: NOW is 5 am on Sep 13 there.
  const TZ = 'America/Los_Angeles'
  const shape = (f: FormTrip) => carpoolFromForm(f, NOW, TZ)
  const ok = (r: ReturnType<typeof carpoolFromForm>) => {
    if (!r.ok) throw new Error(r.error)
    return r
  }

  it('saves everyone who is coming, and drops the blank card the form offered', () => {
    const r = ok(shape(form()))
    expect(r.people.map((p) => p.name)).toEqual(['Itay', 'Priya'])
    expect(r.driver).toBe(0)
    expect(r.plannable).toBe(true)
    expect(r.trip).toMatchObject({ organizerName: 'Itay', title: 'Ski day' })
  })

  it('refuses a trip whose time has gone, through the shared rule', () => {
    const gone = shape(form({ eventDate: '2026-09-12' }))
    expect(gone.ok).toBe(false)
    expect(gone.ok || gone.error).toMatch(/already over/)
    expect(shape(form({ eventDate: '2026-09-13', arriveBy: '11:30' })).ok).toBe(true)
  })

  it("keeps names out of the stored places, the way every carpool does", () => {
    const r = ok(shape(form()))
    expect(JSON.stringify(r.trip.destination)).not.toContain('Stevens Pass')
    expect(JSON.stringify(r.people)).not.toContain('somewhere')
  })

  it("refuses a start with nobody's name on it, and a trip with no organizer name", () => {
    const f = form()
    expect(shape({ ...f, people: [f.people[0], makePerson('', { start: at(47.6, -122.3) })] })).toMatchObject({
      ok: false,
    })
    expect(shape({ ...f, people: [makePerson(''), ...f.people.slice(1)] })).toMatchObject({ ok: false })
  })

  it('saves just you as a link to share, with nothing to plan yet', () => {
    const f = form()
    const r = ok(shape({ ...f, people: [f.people[0]] }))
    expect(r.plannable).toBe(false)
    expect(r.people).toHaveLength(1)
  })

  it('leaves the driver to Shotgun only when more than one person could drive', () => {
    const f = form()
    const tyler = makePerson('Tyler', { start: at(47.67, -122.39) })
    const auto = ok(shape({ ...f, people: [...f.people, tyler], autoDriver: true }))
    expect(auto.driver).toBeUndefined()
    expect(auto.trip.autoDriver).toBe(true)
    // Priya can't drive, so "figure it out" has only one answer: Itay, named.
    const one = ok(shape({ ...f, autoDriver: true }))
    expect(one.driver).toBe(0)
    expect(one.trip).not.toHaveProperty('autoDriver')
  })
})

describe('planning on arrival', () => {
  it('is asked for once, and a reload does not ask again', () => {
    const store = memory()
    markPlanOnArrival('H7rW2P9l4fV', store)
    expect(planOnArrivalPending('H7rW2P9l4fV', store)).toBe(true)
    expect(planOnArrivalPending('XXXXXXXXXXX', store)).toBe(false)
    expect(takePlanOnArrival('H7rW2P9l4fV', store)).toBe(true)
    expect(takePlanOnArrival('H7rW2P9l4fV', store)).toBe(false)
  })
})

describe('your trips', () => {
  const view = (id: string, eventDate: string, arriveBy: string, driverId?: string): CarpoolView => ({
    id,
    version: 1,
    trip: {
      organizerName: 'Itay',
      destination: { lat: 47.74, lng: -121.09, fetchedAt: 0 },
      eventDate,
      arriveBy,
      roundTrip: false,
      returnDate: '',
      returnAt: '16:00',
    },
    people: [],
    ...(driverId ? { driverId } : {}),
  })

  it('come soonest first, then the ones already over, and never a trip the server let go', () => {
    const keys = {
      soon: { admin: 'a', me: 'pMe', tokens: {} },
      later: { me: 'pMe', tokens: { pMe: 't' } },
      earlierToday: { me: 'pMe', tokens: { pMe: 't' } },
      over: { admin: 'a', tokens: {} },
      gone: { admin: 'a', tokens: {} },
    }
    const rows = tripsFrom(
      keys,
      {
        soon: view('soon', '2026-09-19', '11:30', 'pMe'),
        later: view('later', '2026-10-03', '09:00', 'pSomeoneElse'),
        earlierToday: view('earlierToday', '2026-09-13', '08:00'),
        over: view('over', '2026-09-01', '18:00'),
        gone: null,
      },
      '2026-09-13',
    )
    expect(rows.map((r) => [r.id, r.role, r.past])).toEqual([
      ['earlierToday', 'riding', false],
      ['soon', 'driving', false],
      ['later', 'riding', false],
      ['over', 'started', true],
    ])
  })

  it("remember when each trip ends, as its page last saw it, and count the ones still to come", () => {
    const store = memory()
    const trip = (eventDate: string, returnDate = '') => ({
      organizerName: 'Itay',
      destination: { lat: 47.74, lng: -121.09, fetchedAt: 0 },
      eventDate,
      arriveBy: '11:30',
      roundTrip: true,
      returnDate,
      returnAt: '16:00',
    })
    saveKeys('AAAAAAAAAAA', { admin: 'a', tokens: {} }, store)
    saveKeys('BBBBBBBBBBB', { me: 'p2', tokens: { p2: 'b' } }, store)
    saveKeys('CCCCCCCCCCC', { me: 'p3', tokens: { p3: 'c' } }, store)
    noteLastDay('AAAAAAAAAAA', trip('2026-09-10'), store)
    noteLastDay('BBBBBBBBBBB', trip('2026-09-12', '2026-09-14'), store)
    // Never opened since it was saved: it was still to come then.
    expect(upcomingTripCount('2026-09-14', store)).toBe(2)
    expect(upcomingTripCount('2026-09-15', store)).toBe(1)
    // A page saving its tokens again keeps the day; a trip not held isn't added.
    saveKeys('BBBBBBBBBBB', { me: 'p2', tokens: { p2: 'b2' } }, store)
    expect(keysFor('BBBBBBBBBBB', store).lastDay).toBe('2026-09-14')
    noteLastDay('DDDDDDDDDDD', trip('2026-12-01'), store)
    expect(tripIds(store)).not.toContain('DDDDDDDDDDD')
    expect(lastDayOf({ eventDate: '2026-09-12', roundTrip: false, returnDate: '2026-09-14' })).toBe('2026-09-12')
  })

  it('are the carpools this device holds keys for, and forget one on request', () => {
    const store = memory()
    saveKeys('AAAAAAAAAAA', { admin: 'a', tokens: {} }, store)
    saveKeys('BBBBBBBBBBB', { me: 'p2', tokens: { p2: 'b' } }, store)
    expect(tripIds(store).sort()).toEqual(['AAAAAAAAAAA', 'BBBBBBBBBBB'])
    forgetTrip('AAAAAAAAAAA', store)
    expect(tripIds(store)).toEqual(['BBBBBBBBBBB'])
    expect(keysFor('BBBBBBBBBBB', store).me).toBe('p2')
  })
})

describe("the organizer's draft", () => {
  const card = (id: string, name: string, seats = 4) => ({
    id,
    name,
    start: { lat: 47.6, lng: -122.3, fetchedAt: 0 },
    canDrive: true,
    seats,
    modes: { transit: true, taxi: true },
  })
  const view = (): CarpoolView => ({
    id: 'AAAAAAAAAAA',
    version: 3,
    trip: {
      organizerName: 'Itay',
      destination: { lat: 47.74, lng: -121.09, fetchedAt: 0 },
      eventDate: '2026-09-19',
      arriveBy: '11:30',
      roundTrip: true,
      returnDate: '',
      returnAt: '16:00',
    },
    driverId: 'pItay0000',
    people: [card('pItay0000', 'Itay'), card('pPriya000', 'Priya'), card('pNoam0000', 'Noam')],
  })

  it('changes nothing while it holds nothing', () => {
    expect(draftIsEmpty(emptyDraft())).toBe(true)
    expect(withDraft(view(), emptyDraft())).toEqual(view())
  })

  it('lays its trip, driver and cards over the latest carpool, and drops who it removed', () => {
    const v = view()
    const shown = withDraft(v, {
      trip: { ...v.trip, arriveBy: '10:00' },
      driverId: 'pPriya000',
      people: { pPriya000: card('pPriya000', 'Priya', 2) },
      removed: ['pNoam0000'],
    })
    expect(shown.trip.arriveBy).toBe('10:00')
    expect(shown.driverId).toBe('pPriya000')
    expect(shown.people.map((p) => [p.name, p.seats])).toEqual([
      ['Itay', 4],
      ['Priya', 2],
    ])
  })

  it('un-names a driver it removed, and leaves the driver to Shotgun when told to', () => {
    expect(withDraft(view(), { people: {}, removed: ['pItay0000'] })).not.toHaveProperty('driverId')
    expect(withDraft(view(), { driverId: null, people: {}, removed: [] })).not.toHaveProperty('driverId')
  })

  it("keeps what members changed underneath, and forgets a card for someone who has since left", () => {
    const v = view()
    const later = { ...v, version: 4, people: [...v.people.slice(0, 2), card('pTheo0000', 'Theo')] }
    const shown = withDraft(later, { people: { pNoam0000: card('pNoam0000', 'Noam', 1) }, removed: [] })
    expect(shown.people.map((p) => p.name)).toEqual(['Itay', 'Priya', 'Theo'])
  })
})
