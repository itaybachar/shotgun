import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_MODES, planCost, type Units } from '../src/engine/cost'
import { handle } from './api'

const env = { GMAPS_SERVER_KEY: 'server-key' } as Env

function post(path: string, body: unknown, site: string | null = 'same-origin'): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (site) headers['Sec-Fetch-Site'] = site
  return new Request(`https://shotgunride.app${path}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// Stands in for Google: every call the Worker makes goes through it.
let google: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  google = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', google)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('routing', () => {
  it('answers the health check, uncached', async () => {
    const res = await handle(new Request('https://shotgunride.app/api/health'), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ ok: true })
  })

  it('404s any other /api path', async () => {
    const res = await handle(new Request('https://shotgunride.app/api/nope'), env)
    expect(res.status).toBe(404)
  })

  it('only accepts POST on the lookups', async () => {
    const res = await handle(new Request('https://shotgunride.app/api/tz'), env)
    expect(res.status).toBe(405)
  })
})

describe('the cross-site guard', () => {
  it('refuses a browser request from another site before spending anything', async () => {
    const res = await handle(post('/api/tz', { lat: 47.62, lng: -122.35, at: 1789000000 }, 'cross-site'), env)
    expect(res.status).toBe(403)
    expect(google).not.toHaveBeenCalled()
  })

  it('lets a caller without the header through, leaving the quotas as the brake', async () => {
    google.mockResolvedValue(reply({ status: 'OK', timeZoneId: 'America/Los_Angeles' }))
    const res = await handle(post('/api/tz', { lat: 47.62, lng: -122.35, at: 1789000000 }, null), env)
    expect(res.status).toBe(200)
  })
})

describe('/api/tz', () => {
  const body = { lat: 32.0853, lng: 34.7818, at: 1789000000 }

  it('asks Google with the server key and returns only the zone name', async () => {
    google.mockResolvedValue(
      reply({ status: 'OK', timeZoneId: 'Asia/Jerusalem', rawOffset: 7200, dstOffset: 3600 }),
    )
    const res = await handle(post('/api/tz', body), env)
    expect(await res.json()).toEqual({ timeZoneId: 'Asia/Jerusalem' })

    const url = new URL(String(google.mock.calls[0][0]))
    expect(url.origin + url.pathname).toBe('https://maps.googleapis.com/maps/api/timezone/json')
    expect(url.searchParams.get('location')).toBe('32.0853,34.7818')
    expect(url.searchParams.get('timestamp')).toBe('1789000000')
    expect(url.searchParams.get('key')).toBe('server-key')
  })

  it('treats open ocean as no zone, not a failure', async () => {
    google.mockResolvedValue(reply({ status: 'ZERO_RESULTS' }))
    expect(await (await handle(post('/api/tz', body), env)).json()).toEqual({ timeZoneId: null })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('fails soft and logs Google’s reason when the key is refused', async () => {
    google.mockResolvedValue(reply({ status: 'REQUEST_DENIED', errorMessage: 'The provided API key is invalid.' }))
    const res = await handle(post('/api/tz', body), env)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ timeZoneId: null })
    expect(console.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('REQUEST_DENIED: The provided API key is invalid.'),
    )
  })

  it('fails soft when Google is unreachable', async () => {
    google.mockRejectedValue(new TypeError('network down'))
    expect(await (await handle(post('/api/tz', body), env)).json()).toEqual({ timeZoneId: null })
  })

  it.each([
    ['a latitude off the globe', { ...body, lat: 91 }],
    ['no timestamp', { lat: 32.08, lng: 34.78 }],
    ['a string for a number', { ...body, lng: '34.78' }],
    ['a body that is not JSON', 'not json'],
  ])('rejects %s without calling Google', async (_, bad) => {
    const res = await handle(post('/api/tz', bad), env)
    expect(res.status).toBe(400)
    expect(google).not.toHaveBeenCalled()
  })

  it('trims stray whitespace a pasted secret can carry', async () => {
    google.mockResolvedValue(reply({ status: 'OK', timeZoneId: 'Asia/Jerusalem' }))
    await handle(post('/api/tz', body), { GMAPS_SERVER_KEY: ' server-key\r\n' } as Env)
    expect(new URL(String(google.mock.calls[0][0])).searchParams.get('key')).toBe('server-key')
  })

  it('answers null without calling Google when the key is missing', async () => {
    const res = await handle(post('/api/tz', body), {} as Env)
    expect(await res.json()).toEqual({ timeZoneId: null })
    expect(google).not.toHaveBeenCalled()
  })
})

describe('/api/plan', () => {
  /** A stand-in for the Durable Object namespace that records what it was asked. */
  function budgetEnv(vars: Record<string, string>, claim: (limits: unknown) => Promise<unknown>) {
    const asked: unknown[] = []
    const counts: Units[] = []
    const namespace = {
      idFromName: (name: string) => name,
      get: () => ({
        claim: (limits: unknown, cost: Units) => {
          asked.push(limits)
          counts.push(cost)
          return claim(limits)
        },
      }),
    }
    return { env: { ...vars, PLAN_BUDGET: namespace } as unknown as Env, asked, counts }
  }

  it('passes the configured caps to the counter and relays its verdict', async () => {
    const verdict = { ok: false, scope: 'day', unit: 'elements', resetAt: '2026-09-11T07:00:00.000Z' }
    const { env: e, asked } = budgetEnv(
      { GOOGLE_ELEMENTS_DAY: '100', GOOGLE_ROUTES_DAY: '50', GOOGLE_NEARBY_DAY: '5', GOOGLE_ELEMENTS_MONTH: '900' },
      async () => verdict,
    )
    const res = await handle(post('/api/plan', {}), e)
    expect(await res.json()).toEqual(verdict)
    expect(asked).toEqual([
      { day: { elements: 100, routes: 50, nearby: 5 }, month: { elements: 900, routes: 5_000, nearby: 1_000 } },
    ])
  })

  it('falls back to the default caps when the vars are missing or nonsense', async () => {
    const { env: e, asked } = budgetEnv({ GOOGLE_ELEMENTS_DAY: 'lots' }, async () => ({ ok: true }))
    await handle(post('/api/plan', {}), e)
    expect(asked).toEqual([
      { day: { elements: 320, routes: 300, nearby: 30 }, month: { elements: 10_000, routes: 5_000, nearby: 1_000 } },
    ])
  })

  it('says the budget is unavailable, rather than full, when the counter fails', async () => {
    const { env: e } = budgetEnv({}, async () => {
      throw new Error('storage offline')
    })
    const res = await handle(post('/api/plan', {}), e)
    expect(res.status).toBe(503)
  })

  it('charges a plan by its riders, every mode assumed, and the screen when Shotgun picks', async () => {
    const { env: e, counts } = budgetEnv({}, async () => ({ ok: true }))
    await handle(post('/api/plan', { riders: 2 }), e)
    await handle(post('/api/plan', { riders: 2, screen: 3 }), e)
    expect(counts).toEqual([
      planCost([ALL_MODES, ALL_MODES], { roundTrip: true }),
      planCost([ALL_MODES, ALL_MODES], { roundTrip: true, screen: 3 }),
    ])
    expect(counts[1].elements - counts[0].elements).toBe(12)
  })

  it("charges just the car's routes when the page says nothing about the group", async () => {
    const { env: e, counts } = budgetEnv({}, async () => ({ ok: true }))
    await handle(post('/api/plan', {}), e)
    expect(counts).toEqual([planCost([], { roundTrip: true })])
  })

  it('refuses cross-site claims like the other lookups', async () => {
    const { env: e, asked } = budgetEnv({}, async () => ({ ok: true }))
    const res = await handle(post('/api/plan', {}, 'cross-site'), e)
    expect(res.status).toBe(403)
    expect(asked).toEqual([])
  })
})

describe('/api/arrival', () => {
  const arena = { lat: 47.622094, lng: -122.353984, purpose: 'dropoff' }
  const destinations = {
    destinations: [
      {
        navigationPoints: [
          { location: { latitude: 47.6212, longitude: -122.3551 }, travelModes: ['WALK'] },
          { location: { latitude: 47.6228, longitude: -122.3536 }, travelModes: ['DRIVE'] },
        ],
      },
    ],
  }

  it('looks a place up by id, with the server key and a tight field mask', async () => {
    google.mockResolvedValue(reply(destinations))
    const res = await handle(post('/api/arrival', { ...arena, placeId: 'ChIJ046-cUQVkFQRJy7KU2evBN4' }), env)
    expect(await res.json()).toEqual({ location: { lat: 47.6228, lng: -122.3536 } })

    const [url, init] = google.mock.calls[0]
    expect(url).toBe('https://geocode.googleapis.com/v4/geocode/destinations')
    const headers = init?.headers as Record<string, string>
    expect(headers['X-Goog-Api-Key']).toBe('server-key')
    expect(headers['X-Goog-FieldMask']).toBe('destinations.navigationPoints')
    expect(JSON.parse(String(init?.body))).toEqual({ place: 'places/ChIJ046-cUQVkFQRJy7KU2evBN4' })
  })

  it('falls back to the coordinates without an id, or with one in a shape it does not expect', async () => {
    google.mockResolvedValue(reply(destinations))
    await handle(post('/api/arrival', arena), env)
    await handle(post('/api/arrival', { ...arena, placeId: 'not an id' }), env)
    for (const [, init] of google.mock.calls) {
      expect(JSON.parse(String(init?.body))).toEqual({
        locationQuery: { location: { latitude: 47.622094, longitude: -122.353984 } },
      })
    }
  })

  it('fails soft when Google refuses, and logs Google’s reason', async () => {
    google.mockResolvedValue(
      reply({ error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } }, 400),
    )
    const res = await handle(post('/api/arrival', arena), env)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ location: null })
    expect(console.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('API key not valid'))
  })

  it('rejects an unknown purpose without calling Google', async () => {
    const res = await handle(post('/api/arrival', { ...arena, purpose: 'teleport' }), env)
    expect(res.status).toBe(400)
    expect(google).not.toHaveBeenCalled()
  })
})
