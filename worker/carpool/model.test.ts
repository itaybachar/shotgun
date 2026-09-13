import { describe, expect, it } from 'vitest'
import type { StoredPerson } from '../../src/people'
import {
  MAX_PEOPLE,
  createState,
  hashToken,
  join,
  newCarpoolId,
  randomId,
  readPerson,
  readPlace,
  readPlan,
  readTrip,
  readVote,
  castVote,
  applyReplan,
  readReplan,
  removePerson,
  savePlan,
  updatePerson,
  updateTrip,
  view,
  type CarpoolState,
} from './model'

const NOW = Date.UTC(2026, 8, 11, 12)
const place = { placeId: 'ChIJaxejF-9UkFQRBgv-7T_oa3U', lat: 47.27, lng: -122.49, fetchedAt: NOW - 60_000 }
const card = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  start: place,
  canDrive: true,
  seats: 4,
  modes: { transit: true, taxi: false },
  ...extra,
})
const tripIn = {
  organizerName: 'Itay',
  title: 'Ski day',
  destination: place,
  eventDate: '2026-09-19',
  arriveBy: '11:30',
  roundTrip: true,
  returnDate: '',
  returnAt: '16:00',
}

describe('readPlace', () => {
  it('takes a place ID, coordinates and when they were fetched', () => {
    expect(readPlace(place, NOW)).toEqual(place)
    expect(readPlace({ lat: 1, lng: 2, fetchedAt: NOW, label: '  home ' }, NOW)).toEqual({
      lat: 1,
      lng: 2,
      fetchedAt: NOW,
      label: 'home',
    })
  })

  it("refuses a place that carries Google's name or address", () => {
    expect(readPlace({ ...place, name: 'Proctor District' }, NOW)).toBeNull()
    expect(readPlace({ ...place, address: 'Tacoma, WA, USA' }, NOW)).toBeNull()
  })

  it('refuses impossible coordinates, dates and ids', () => {
    expect(readPlace({ ...place, lat: 91 }, NOW)).toBeNull()
    expect(readPlace({ ...place, fetchedAt: NOW + 3_600_000 }, NOW)).toBeNull()
    expect(readPlace({ ...place, fetchedAt: Date.UTC(2020, 0, 1) }, NOW)).toBeNull()
    expect(readPlace({ ...place, placeId: 'not an id' }, NOW)).toBeNull()
  })
})

describe('readPerson', () => {
  it("gives the card the server's id, whatever the browser sent", () => {
    expect(readPerson({ ...card('  Priya '), id: 'p00000000' }, 'pAbCdEfGh', NOW)).toEqual({
      id: 'pAbCdEfGh',
      name: 'Priya',
      start: place,
      canDrive: true,
      seats: 4,
      modes: { transit: true, taxi: false },
    })
  })

  it('takes someone who has no start yet', () => {
    expect(readPerson(card('Noam', { start: null }), 'pAbCdEfGh', NOW)?.start).toBeNull()
  })

  it('refuses a card without a name, with impossible seats, or with extra fields', () => {
    expect(readPerson(card('   '), 'pAbCdEfGh', NOW)).toBeNull()
    expect(readPerson(card('Noam', { seats: 12 }), 'pAbCdEfGh', NOW)).toBeNull()
    expect(readPerson(card('Noam', { modes: { transit: true } }), 'pAbCdEfGh', NOW)).toBeNull()
    expect(readPerson(card('Noam', { phone: '555' }), 'pAbCdEfGh', NOW)).toBeNull()
  })
})

describe('readTrip', () => {
  it('takes the trip as the form sends it, and drops an empty title', () => {
    expect(readTrip(tripIn, NOW)).toEqual(tripIn)
    expect(readTrip({ ...tripIn, title: '' }, NOW)).not.toHaveProperty('title')
  })

  it('refuses times and dates it could not plan', () => {
    expect(readTrip({ ...tripIn, arriveBy: '25:00' }, NOW)).toBeNull()
    expect(readTrip({ ...tripIn, eventDate: 'Saturday' }, NOW)).toBeNull()
    expect(readTrip({ ...tripIn, title: 'x'.repeat(61) }, NOW)).toBeNull()
  })

  it('keeps "Shotgun picks the driver" as a flag, and only when it is one', () => {
    expect(readTrip({ ...tripIn, autoDriver: true }, NOW)).toMatchObject({ autoDriver: true })
    // Off is the absence of it: nothing stored says nothing about who drives.
    expect(readTrip({ ...tripIn, autoDriver: false }, NOW)).not.toHaveProperty('autoDriver')
    expect(readTrip({ ...tripIn, autoDriver: 'yes' }, NOW)).toBeNull()
  })
})

describe('ids and tokens', () => {
  it('draws only base62, skipping bytes that would bias it', () => {
    const bytes = [255, 248, 0, 61, 62, 247, 1, 1]
    expect(randomId(4, (b) => b.set(bytes.slice(0, b.length)))).toBe('0z0z')
  })

  it('gives a carpool 11 characters — 65 bits', () => {
    expect(newCarpoolId()).toMatch(/^[0-9A-Za-z]{11}$/)
  })

  it('keeps tokens as SHA-256', async () => {
    expect(await hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

describe('changes', () => {
  const person = (id: string, name: string) => readPerson(card(name), id, NOW) as StoredPerson
  const itay = person('pItay0000', 'Itay')
  const fresh = (): CarpoolState => {
    const r = createState('Ab3dEf6hIjK', readTrip(tripIn, NOW)!, [itay], 0, 'admin', NOW)
    if (!r.ok) throw new Error(r.error)
    return r.value
  }
  const ok = <T>(r: { ok: true; value: T } | { ok: false }) => {
    if (!r.ok) throw new Error('expected ok')
    return r.value
  }

  it("starts with the organizer's own cards, which only the admin token edits", () => {
    const s = fresh()
    expect(s.driverId).toBe('pItay0000')
    expect(updatePerson(s, { ...itay, seats: 3 }, 'someone')).toMatchObject({ ok: false, status: 403 })
    expect(ok(updatePerson(s, { ...itay, seats: 3 }, 'admin')).members[0].person.seats).toBe(3)
  })

  it(`holds ${MAX_PEOPLE} people and refuses the next`, () => {
    let s = fresh()
    for (let i = 1; i < MAX_PEOPLE; i++) s = ok(join(s, person(`pJoin000${i}`, `Rider ${i}`), `hash${i}`))
    expect(s.version).toBe(MAX_PEOPLE)
    expect(join(s, person('pLate0000', 'Late'), 'late')).toMatchObject({ ok: false, status: 409 })
  })

  it('lets a person change and remove their own card, and nobody else’s', () => {
    let s = ok(join(fresh(), person('pPriya000', 'Priya'), 'priya'))
    s = ok(join(s, person('pNoam0000', 'Noam'), 'noam'))
    expect(updatePerson(s, { ...person('pPriya000', 'Priya'), seats: 2 }, 'noam')).toMatchObject({ status: 403 })
    s = ok(updatePerson(s, { ...person('pPriya000', 'Priya'), seats: 2 }, 'priya'))
    expect(s.members[1].person.seats).toBe(2)
    expect(removePerson(s, 'pPriya000', 'noam')).toMatchObject({ status: 403 })
    expect(ok(removePerson(s, 'pNoam0000', 'noam')).members.map((m) => m.person.name)).toEqual(['Itay', 'Priya'])
  })

  it('forgets the driver when the driver leaves', () => {
    expect(ok(removePerson(fresh(), 'pItay0000', 'admin')).driverId).toBeUndefined()
  })

  it('lets only the organizer change the trip, and only to a driver who is in it', () => {
    const s = fresh()
    const trip = { ...s.trip, arriveBy: '10:00' }
    expect(updateTrip(s, trip, 'pItay0000', 'priya')).toMatchObject({ status: 403 })
    expect(updateTrip(s, trip, 'pNobody00', 'admin')).toMatchObject({ status: 400 })
    expect(ok(updateTrip(s, trip, undefined, 'admin'))).not.toHaveProperty('driverId')
  })

  describe('the plan', () => {
    const withPriya = () => ok(join(fresh(), person('pPriya000', 'Priya'), 'priya'))
    const plan = {
      driverId: 'pItay0000',
      venue: place,
      out: { pPriya000: { kind: 'meet-transit' as const, spot: place, riderMode: 'transit' as const } },
    }

    it('is saved by the organizer only, and only naming riders who are in it', () => {
      const s = withPriya()
      expect(savePlan(s, plan, 'priya', NOW)).toMatchObject({ status: 403 })
      expect(savePlan(s, { ...plan, out: { pNobody00: { kind: 'direct' } } }, 'admin', NOW)).toMatchObject({
        status: 400,
      })
      expect(savePlan(s, { ...plan, out: { pItay0000: { kind: 'direct' } } }, 'admin', NOW)).toMatchObject({
        status: 400,
      })
      const saved = ok(savePlan(s, plan, 'admin', NOW))
      expect(saved.plan).toMatchObject({ basedOn: saved.version, plannedAt: NOW, driverId: 'pItay0000' })
      expect(view(saved).stale).toBeUndefined()
    })

    it('goes stale when anything changes afterwards, and says what', () => {
      const planned = ok(savePlan(withPriya(), plan, 'admin', NOW))
      const joined = ok(join(planned, person('pNoam0000', 'Noam'), 'noam'))
      expect(view(joined)).toMatchObject({ stale: true, staleBecause: 'Noam joined' })
      const edited = ok(updatePerson(joined, { ...person('pPriya000', 'Priya'), seats: 1 }, 'priya'))
      expect(view(edited).staleBecause).toBe("Priya's card changed")
      expect(view(ok(savePlan(edited, plan, 'admin', NOW)))).not.toHaveProperty('stale')
    })

    it('arrives as decisions only: a spot carrying a name, or an unknown kind, is refused', () => {
      expect(readPlan(plan, NOW)).toEqual(plan)
      const named = { ...plan, out: { pPriya000: { kind: 'meet-transit', spot: { ...place, name: 'Northgate Station' } } } }
      expect(readPlan(named, NOW)).toBeNull()
      expect(readPlan({ ...plan, out: { pPriya000: { kind: 'teleport' } } }, NOW)).toBeNull()
      // As a request body parses it: a real "__proto__" key, not a prototype.
      expect(readPlan({ ...plan, out: JSON.parse('{"__proto__":{"kind":"direct"}}') }, NOW)).toBeNull()
    })
  })

  describe('replanning with the organizer\'s edits', () => {
    const crew = () => {
      let s = ok(join(fresh(), person('pPriya000', 'Priya'), 'priya'))
      s = ok(join(s, person('pNoam0000', 'Noam'), 'noam'))
      return ok(
        savePlan(
          s,
          { driverId: 'pItay0000', venue: place, out: { pPriya000: { kind: 'direct' }, pNoam0000: { kind: 'direct' } } },
          'admin',
          NOW,
        ),
      )
    }

    it('renames the trip without making the plan out of date', () => {
      const s = crew()
      const renamed = ok(updateTrip(s, { ...s.trip, title: 'Powder day' }, s.driverId, 'admin'))
      expect(renamed.version).toBe(s.version)
      expect(renamed.trip.title).toBe('Powder day')
      expect(view(renamed)).not.toHaveProperty('stale')
      // Anything more than a name is a new route, as before.
      expect(view(ok(updateTrip(s, { ...s.trip, arriveBy: '10:00' }, s.driverId, 'admin'))).stale).toBe(true)
    })

    it('lands the trip, the cards, a removal and the new plan as one current state', () => {
      const s = crew()
      const next = ok(
        applyReplan(
          s,
          {
            trip: { ...s.trip, arriveBy: '10:00' },
            driverId: 'pPriya000',
            people: [{ ...person('pPriya000', 'Priya'), seats: 3 }],
            removed: ['pNoam0000'],
            plan: { driverId: 'pPriya000', venue: place, out: { pItay0000: { kind: 'direct' } } },
          },
          'admin',
          NOW,
        ),
      )
      expect(next.trip.arriveBy).toBe('10:00')
      expect(next.driverId).toBe('pPriya000')
      expect(next.members.map((m) => [m.person.name, m.person.seats])).toEqual([
        ['Itay', 4],
        ['Priya', 3],
      ])
      expect(view(next)).not.toHaveProperty('stale')
      expect(next.plan?.basedOn).toBe(next.version)
    })

    it("clears votes cast around the old driver, and is the organizer's alone", () => {
      const s = ok(castVote(crew(), 'pNoam0000', { out: { kind: 'direct' } }, 'noam', NOW))
      const plan = { driverId: 'pPriya000', venue: place, out: { pNoam0000: { kind: 'direct' as const } } }
      expect(applyReplan(s, { driverId: 'pPriya000', plan }, 'priya', NOW)).toMatchObject({ ok: false, status: 403 })
      expect(ok(applyReplan(s, { driverId: 'pPriya000', plan }, 'admin', NOW))).not.toHaveProperty('votes')
    })

    it('refuses a plan that still names someone the same change removed', () => {
      const s = crew()
      const plan = { driverId: 'pItay0000', venue: place, out: { pNoam0000: { kind: 'direct' as const } } }
      expect(applyReplan(s, { removed: ['pNoam0000'], plan }, 'admin', NOW)).toMatchObject({ ok: false, status: 400 })
    })

    it('arrives read as strictly as each part on its own', () => {
      const plan = { driverId: 'pItay0000', venue: place, out: { pPriya000: { kind: 'direct' } } }
      expect(readReplan({ plan, driverId: null }, NOW)).toMatchObject({ driverId: null })
      expect(readReplan({ plan, extra: true }, NOW)).toBeNull()
      expect(readReplan({ plan, driverId: 'Itay' }, NOW)).toBeNull()
      const named = { ...card('Priya'), id: 'pPriya000', start: { ...place, name: 'Proctor District' } }
      expect(readReplan({ plan, people: [named] }, NOW)).toBeNull()
      expect(readReplan({ plan, removed: ['../../x'] }, NOW)).toBeNull()
    })
  })

  describe('votes', () => {
    const planned = () => {
      const withRiders = ok(join(ok(join(fresh(), person('pPriya000', 'Priya'), 'priya')), person('pNoam0000', 'Noam'), 'noam'))
      return ok(
        savePlan(
          withRiders,
          { driverId: 'pItay0000', venue: place, out: { pPriya000: { kind: 'direct' }, pNoam0000: { kind: 'direct' } } },
          'admin',
          NOW,
        ),
      )
    }
    const bus = { out: { kind: 'meet-transit' as const, spot: place, riderMode: 'transit' as const } }

    it('are kept as decisions, and never tell the organizer to plan again', () => {
      const s = planned()
      const voted = ok(castVote(s, 'pPriya000', bus, 'priya', NOW))
      expect(view(voted).votes).toEqual({ pPriya000: { ...bus, at: NOW } })
      expect(voted.version).toBe(s.version)
      expect(view(voted)).not.toHaveProperty('stale')
    })

    it('arrive in the storage-safe shape: a spot carrying a name is refused at the door', () => {
      expect(readVote(bus, NOW)).toEqual(bus)
      expect(readVote({ out: { kind: 'meet-transit', spot: { ...place, name: 'Northgate Station' } } }, NOW)).toBeNull()
      expect(readVote({ out: { kind: 'direct' }, how: 'long it takes' }, NOW)).toBeNull()
    })

    it("are each person's own to cast or take back — and the driver has none", () => {
      const s = planned()
      expect(castVote(s, 'pPriya000', bus, 'noam', NOW)).toMatchObject({ ok: false, status: 403 })
      expect(castVote(s, 'pItay0000', bus, 'admin', NOW)).toMatchObject({ ok: false, status: 400 })
      const voted = ok(castVote(s, 'pPriya000', bus, 'admin', NOW))
      expect(ok(castVote(voted, 'pPriya000', null, 'priya', NOW))).not.toHaveProperty('votes')
    })

    it('go with the driver they were cast around, and with the person who cast them', () => {
      const voted = ok(castVote(ok(castVote(planned(), 'pPriya000', bus, 'priya', NOW)), 'pNoam0000', bus, 'noam', NOW))
      // Same driver: the trip changed, the votes still mean something.
      expect(ok(updateTrip(voted, { ...voted.trip, arriveBy: '10:00' }, 'pItay0000', 'admin')).votes).toBeDefined()
      expect(ok(updateTrip(voted, voted.trip, 'pPriya000', 'admin'))).not.toHaveProperty('votes')
      expect(ok(removePerson(voted, 'pNoam0000', 'noam')).votes).toEqual({ pPriya000: { ...bus, at: NOW } })
      const replanned = ok(
        savePlan(voted, { driverId: 'pNoam0000', venue: place, out: { pPriya000: { kind: 'direct' } } }, 'admin', NOW),
      )
      expect(replanned).not.toHaveProperty('votes')
    })
  })

  it('shows anyone with the link everything but the token hashes', () => {
    const s = ok(join(fresh(), person('pPriya000', 'Priya'), 'priya'))
    const json = JSON.stringify(view(s))
    expect(json).not.toContain('admin')
    expect(json).not.toContain('"priya"')
    expect(view(s).people.map((p) => p.name)).toEqual(['Itay', 'Priya'])
  })
})
