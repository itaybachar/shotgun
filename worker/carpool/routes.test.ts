import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_MODES, optionsCost, planCost, rebuildCost, type Units } from '../../src/engine/cost'
import { handle } from '../api'

// Cloudflare's siteverify, stubbed: any token but "bad" is a person's.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const { response } = JSON.parse(String(init.body)) as { response: string }
      return Response.json({ success: response !== 'bad' })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())
import { MAX_PEOPLE, type CarpoolState, type Usage } from './model'
import { carpoolOps } from './ops'

/** The real carpool operations over a Map, standing in for the Durable Objects. */
function carpoolEnv(flag = 'on', vars: Record<string, string> = {}) {
  const stores = new Map<string, CarpoolState>()
  const usage = new Map<string, Usage>()
  const CARPOOL = {
    idFromName: (name: string) => name,
    get: (id: string) =>
      carpoolOps({
        get: async () => stores.get(id),
        put: async (s) => void stores.set(id, s),
        getUsage: async () => usage.get(id),
        putUsage: async (u) => void usage.set(id, u),
      }),
  }
  const budgetClaims: unknown[] = []
  const budgetCounts: Units[] = []
  const counted: string[] = []
  const PLAN_BUDGET = {
    idFromName: (name: string) => name,
    get: () => ({
      claim: async (limits: unknown, cost: Units) => (budgetClaims.push(limits), budgetCounts.push(cost), { ok: true }),
      bump: async (key: string) => void counted.push(key),
    }),
  }
  return {
    env: { CARPOOLS: flag, CARPOOL, PLAN_BUDGET, TURNSTILE_SECRET: 'secret', ...vars } as unknown as Env,
    stores,
    budgetClaims,
    budgetCounts,
    counted,
  }
}

function req(method: string, path: string, body?: unknown, token?: string, site: string | null = 'same-origin') {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (site) headers['Sec-Fetch-Site'] = site
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request(`https://shotgunride.app${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

const place = (lat: number, lng: number) => ({ lat, lng, fetchedAt: Date.now() - 60_000 })
const card = (name: string) => ({
  name,
  start: place(47.6, -122.3),
  canDrive: true,
  seats: 4,
  modes: { transit: true, taxi: true },
})
// A month out from whenever the tests run: starting a carpool refuses a trip
// that's already over, so a fixed date would fail the whole file once it passed.
const DAY = 24 * 60 * 60 * 1000
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10)
const trip = {
  organizerName: 'Itay',
  destination: { placeId: 'ChIJDaQL2StdkFQRZ5c7p9U5LQ8', ...place(47.74, -121.09) },
  eventDate: inDays(30),
  arriveBy: '11:30',
  roundTrip: true,
  returnDate: '',
  returnAt: '16:00',
}

async function start(env: Env, turnstile = 'a-person') {
  const res = await handle(req('POST', '/api/carpools', { trip, people: [card('Itay')], driver: 0, turnstile }), env)
  return { res, body: (await res.json()) as { id: string; adminToken: string; carpool: { driverId: string } } }
}

describe('carpool routes', () => {
  it("don't exist until carpools launch", async () => {
    const { env } = carpoolEnv('off')
    expect((await start(env)).res.status).toBe(404)
  })

  it('start a carpool only for someone Turnstile says is a person', async () => {
    const { env } = carpoolEnv()
    expect((await start(env, 'bad')).res.status).toBe(403)
    expect((await handle(req('POST', '/api/carpools', { trip }), env)).status).toBe(403)
    // No secret, no carpools: it fails closed rather than open.
    const { env: unset } = carpoolEnv('on', { TURNSTILE_SECRET: '' })
    expect((await start(unset)).res.status).toBe(403)
  })

  it('start a carpool and keep only a hash of its admin token', async () => {
    const { env, stores } = carpoolEnv()
    const { res, body } = await start(env)
    expect(res.status).toBe(201)
    expect(body.id).toMatch(/^[0-9A-Za-z]{11}$/)
    expect(body.carpool.driverId).toMatch(/^p/)
    expect(JSON.stringify([...stores.values()])).not.toContain(body.adminToken)
    expect(JSON.stringify(body.carpool)).not.toContain('adminHash')
  })

  it('show it to anyone with the link, and nothing to a wrong or malformed one', async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const res = await handle(req('GET', `/api/carpools/${body.id}`), env)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { trip: { organizerName: string } }).trip.organizerName).toBe('Itay')
    expect((await handle(req('GET', '/api/carpools/Zz9Zz9Zz9Zz'), env)).status).toBe(404)
    expect((await handle(req('GET', '/api/carpools/short'), env)).status).toBe(404)
  })

  it('let people join, edit their own card, and nobody else’s', async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const people = `/api/carpools/${body.id}/people`
    const priya = (await (await handle(req('POST', people, card('Priya')), env)).json()) as {
      personId: string
      editToken: string
    }
    const noam = (await (await handle(req('POST', people, card('Noam')), env)).json()) as { editToken: string }
    const edit = (token?: string) =>
      handle(req('PUT', `${people}/${priya.personId}`, { ...card('Priya'), seats: 2 }, token), env)

    expect((await edit(priya.editToken)).status).toBe(200)
    expect((await edit(noam.editToken)).status).toBe(403)
    expect((await edit()).status).toBe(403)
    expect((await edit(body.adminToken)).status).toBe(200)
    expect((await handle(req('DELETE', `${people}/${priya.personId}`, undefined, priya.editToken), env)).status).toBe(200)
  })

  it(`turn away person ${MAX_PEOPLE + 1}`, async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const join = (name: string) => handle(req('POST', `/api/carpools/${body.id}/people`, card(name)), env)
    // The organizer is already in it, so it takes one fewer than the cap.
    for (let i = 1; i < MAX_PEOPLE; i++) expect((await join(`Rider ${i}`)).status).toBe(201)
    expect((await join('One too many')).status).toBe(409)
  })

  it("refuse a card that carries a place's name — the storage boundary holds at the door too", async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const named = { ...card('Priya'), start: { ...place(47.27, -122.49), name: 'Proctor District' } }
    expect((await handle(req('POST', `/api/carpools/${body.id}/people`, named), env)).status).toBe(400)
  })

  it('let only the organizer change the trip', async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const change = (token?: string) =>
      handle(req('PUT', `/api/carpools/${body.id}`, { trip: { ...trip, arriveBy: '10:00' } }, token), env)
    expect((await change('not-the-admin-token-at-all')).status).toBe(403)
    const res = await change(body.adminToken)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ version: 2, trip: { arriveBy: '10:00' } })
  })

  it('refuse to move a trip into the past, where the expiry alarm would delete it', async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const moved = (eventDate: string) =>
      handle(req('PUT', `/api/carpools/${body.id}`, { trip: { ...trip, eventDate } }, body.adminToken), env)
    expect((await moved(inDays(-10))).status).toBe(400)
    expect((await moved(inDays(45))).status).toBe(200)
  })

  it("keep the organizer's plan, and say when a change has overtaken it", async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const people = `/api/carpools/${body.id}/people`
    const priya = (await (await handle(req('POST', people, card('Priya')), env)).json()) as { personId: string; editToken: string }
    const plan = {
      driverId: body.carpool.driverId,
      venue: trip.destination,
      out: { [priya.personId]: { kind: 'direct' } },
    }
    const save = (token?: string) => handle(req('PUT', `/api/carpools/${body.id}/plan`, { plan }, token), env)
    expect((await save(priya.editToken)).status).toBe(403)
    expect(await (await save(body.adminToken)).json()).toMatchObject({ plan: { driverId: plan.driverId } })

    await handle(req('POST', people, card('Noam')), env)
    const now = await (await handle(req('GET', `/api/carpools/${body.id}`), env)).json()
    expect(now).toMatchObject({ stale: true, staleBecause: 'Noam joined' })
  })

  it("cap a carpool's plans and rebuilds per day, and draw its plans from the shared budget", async () => {
    const { env, budgetClaims } = carpoolEnv('on', { CARPOOL_PLANS_DAY: '2', CARPOOL_REBUILDS_DAY: '1' })
    const { body } = await start(env)
    const priya = (await (await handle(req('POST', `/api/carpools/${body.id}/people`, card('Priya')), env)).json()) as {
      editToken: string
    }
    const claim = (kind: string, token?: string) =>
      handle(req('POST', `/api/carpools/${body.id}/claim`, { kind }, token), env)

    // Planning is the organizer's; working out your own times takes being in it.
    expect((await claim('plan', priya.editToken)).status).toBe(403)
    expect((await claim('rebuild')).status).toBe(403)

    expect(await (await claim('plan', body.adminToken)).json()).toEqual({ ok: true })
    expect((await claim('plan', body.adminToken)).status).toBe(200)
    expect((await claim('plan', body.adminToken)).status).toBe(429)
    expect(budgetClaims).toHaveLength(2)

    expect((await claim('rebuild', priya.editToken)).status).toBe(200)
    expect((await claim('rebuild', body.adminToken)).status).toBe(429)
    // Working out times draws on the shared budget too.
    expect(budgetClaims).toHaveLength(3)
  })

  it("sizes the shared claim by the carpool's own roll, not by what the page says", async () => {
    const { env, budgetCounts } = carpoolEnv()
    const { body } = await start(env)
    const joined: { editToken: string }[] = []
    for (const name of ['Priya', 'Noam', 'Theo', 'Tyler']) {
      joined.push(await (await handle(req('POST', `/api/carpools/${body.id}/people`, card(name)), env)).json())
    }
    const claim = (kind: string, token: string) =>
      handle(req('POST', `/api/carpools/${body.id}/claim`, { kind, riders: 1 }, token), env)
    // Five people with a start, so four riders, whatever the body says.
    expect((await claim('plan', body.adminToken)).status).toBe(200)
    // The organizer's page works out everyone's leg; a member's, just their own.
    expect((await claim('rebuild', body.adminToken)).status).toBe(200)
    expect((await claim('rebuild', joined[0].editToken)).status).toBe(200)
    expect((await claim('options', joined[0].editToken)).status).toBe(200)
    const roundTrip = trip.roundTrip
    expect(budgetCounts).toEqual([
      planCost(new Array(4).fill(ALL_MODES), { roundTrip }),
      rebuildCost(4, roundTrip),
      rebuildCost(1, roundTrip),
      optionsCost(),
    ])
  })

  it('sizes a claim by how each person travels, so a transit-only crowd costs no parking searches', async () => {
    const { env, budgetCounts } = carpoolEnv()
    const { body } = await start(env)
    const bus = { ...card('Priya'), canDrive: false, seats: 0, modes: { transit: true, taxi: false } }
    const rider: { editToken: string } = await (
      await handle(req('POST', `/api/carpools/${body.id}/people`, bus), env)
    ).json()
    const claim = (kind: string, token: string) =>
      handle(req('POST', `/api/carpools/${body.id}/claim`, { kind }, token), env)
    expect((await claim('plan', body.adminToken)).status).toBe(200)
    expect((await claim('options', rider.editToken)).status).toBe(200)
    const onTransit = { drive: false, transit: true, taxi: false }
    // The organizer drives; the one rider takes the bus, so nothing looks for
    // parking or a cab — assuming every mode charged the day three of its
    // thirty nearby searches for a rider who'd never use one.
    expect(budgetCounts).toEqual([
      planCost([onTransit], { roundTrip: trip.roundTrip }),
      optionsCost(onTransit),
    ])
    expect(budgetCounts.every((u) => u.nearby === 0)).toBe(true)
  })

  it("save the organizer's edits and their plan in one go, landing current for everyone", async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const priya = (await (await handle(req('POST', `/api/carpools/${body.id}/people`, card('Priya')), env)).json()) as {
      personId: string
      editToken: string
    }
    const change = {
      trip: { ...trip, arriveBy: '10:00' },
      people: [{ ...card('Priya'), id: priya.personId, seats: 2 }],
      plan: { driverId: body.carpool.driverId, venue: trip.destination, out: { [priya.personId]: { kind: 'direct' } } },
    }
    const replan = (token?: string) => handle(req('PUT', `/api/carpools/${body.id}/replan`, change, token), env)
    expect((await replan(priya.editToken)).status).toBe(403)
    const res = await replan(body.adminToken)
    expect(res.status).toBe(200)
    const view = (await res.json()) as { stale?: boolean; trip: { arriveBy: string }; people: { seats: number }[] }
    expect(view.stale).toBeUndefined()
    expect(view.trip.arriveBy).toBe('10:00')
    expect(view.people[1].seats).toBe(2)
    expect((await handle(req('PUT', `/api/carpools/${body.id}/replan`, { plan: 'no' }, body.adminToken), env)).status).toBe(400)
  })

  it("let a member vote for how they'd rather travel, and take it back", async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const priya = (await (await handle(req('POST', `/api/carpools/${body.id}/people`, card('Priya')), env)).json()) as {
      personId: string
      editToken: string
    }
    const url = `/api/carpools/${body.id}/people/${priya.personId}/vote`
    const bus = { out: { kind: 'meet-transit', spot: place(47.7, -122.3), riderMode: 'transit' } }

    expect((await handle(req('PUT', url, bus), env)).status).toBe(403)
    const voted = await handle(req('PUT', url, bus, priya.editToken), env)
    expect(voted.status).toBe(200)
    expect(((await voted.json()) as { votes: Record<string, unknown> }).votes).toHaveProperty(priya.personId)
    expect((await handle(req('PUT', url, { out: { kind: 'teleport' } }, priya.editToken), env)).status).toBe(400)
    expect((await handle(req('POST', url, bus, priya.editToken), env)).status).toBe(405)
    const taken = await handle(req('DELETE', url, undefined, priya.editToken), env)
    expect(await taken.json()).not.toHaveProperty('votes')
    // Only people have votes.
    expect((await handle(req('PUT', `/api/carpools/${body.id}/plan/vote`, bus, body.adminToken), env)).status).toBe(404)
  })

  it('count each step of the funnel once, only when it worked, and only by name', async () => {
    const { env, counted } = carpoolEnv('on', { CARPOOL_PLANS_DAY: '0' })
    const { body } = await start(env)
    const people = `/api/carpools/${body.id}/people`
    const priya = (await (await handle(req('POST', people, card('Priya')), env)).json()) as {
      personId: string
      editToken: string
    }
    await handle(req('POST', people, { name: '' }), env) // refused: not counted
    const plan = { driverId: body.carpool.driverId, venue: trip.destination, out: { [priya.personId]: { kind: 'direct' } } }
    await handle(req('PUT', `/api/carpools/${body.id}/plan`, { plan }, priya.editToken), env) // not the organizer: not counted
    await handle(req('PUT', `/api/carpools/${body.id}/plan`, { plan }, body.adminToken), env)
    const vote = { out: { kind: 'meet-transit', spot: place(47.7, -122.3), riderMode: 'transit' } }
    await handle(req('PUT', `${people}/${priya.personId}/vote`, vote, priya.editToken), env)
    await handle(req('DELETE', `${people}/${priya.personId}/vote`, undefined, priya.editToken), env) // taking it back isn't a vote
    await handle(req('POST', `/api/carpools/${body.id}/claim`, { kind: 'plan' }, body.adminToken), env) // over the carpool's cap

    expect(counted).toEqual(['carpool_created', 'carpool_joined', 'carpool_planned:2', 'carpool_voted', 'plan_denied:cap'])
    // Event names and small enums, never anything from the carpool.
    expect(counted.join(' ')).not.toMatch(new RegExp(`${body.id}|${priya.personId}|Priya|Itay`))
  })

  it("let any member work out their options within the day's cap, as one rider's worth of the budget", async () => {
    const { env, budgetCounts } = carpoolEnv('on', { CARPOOL_OPTIONS_DAY: '1' })
    const { body } = await start(env)
    const priya = (await (await handle(req('POST', `/api/carpools/${body.id}/people`, card('Priya')), env)).json()) as {
      editToken: string
    }
    const claim = (token?: string) =>
      handle(req('POST', `/api/carpools/${body.id}/claim`, { kind: 'options' }, token), env)
    expect((await claim()).status).toBe(403)
    expect((await claim(priya.editToken)).status).toBe(200)
    expect((await claim(priya.editToken)).status).toBe(429)
    expect(budgetCounts).toEqual([optionsCost()])
  })

  it('open a live feed only as a WebSocket, and only for our own pages', async () => {
    const { env } = carpoolEnv()
    const { body } = await start(env)
    const ws = (headers: Record<string, string>) =>
      handle(
        new Request(`https://shotgunride.app/api/carpools/${body.id}/ws`, {
          headers: { 'Sec-Fetch-Site': 'same-origin', ...headers },
        }),
        env,
      )
    expect((await ws({})).status).toBe(426)
    expect((await ws({ Upgrade: 'websocket', Origin: 'https://elsewhere.example' })).status).toBe(403)
  })

  it('refuse other sites', async () => {
    const { env } = carpoolEnv()
    const res = await handle(req('POST', '/api/carpools', { trip }, undefined, 'cross-site'), env)
    expect(res.status).toBe(403)
  })
})
