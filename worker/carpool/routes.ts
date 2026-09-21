import type { StoredPerson } from '../../src/people'
import { crossSite, json } from '../http'
import type { CarpoolOps } from './ops'
import { expiresAt } from './expiry'
import { claimFromBudget, limit } from '../claim'
import { ALL_MODES, optionsCost, planCost, rebuildCost, riderCost } from '../../src/engine/cost'
import type { FriendModes } from '../../src/types'
import { isPerson } from '../turnstile'
import { pacificKeys } from '../budget'
import { sizeBucket, type Tally } from '../stats'
import {
  CARPOOL_ID,
  MAX_PEOPLE,
  PERSON_ID,
  createState,
  hashToken,
  newCarpoolId,
  newPersonId,
  newToken,
  readPerson,
  readPlan,
  readReplan,
  readTrip,
  readVote,
  view,
  type CarpoolView,
  type Result,
} from './model'

/** A carpool is a handful of short strings; anything bigger isn't one. */
const BODY_MAX = 16_384

/**
 * /api/carpools and everything under it:
 *
 *   POST   /api/carpools                     start one → id + admin token
 *   GET    /api/carpools/:id                 read it (anyone with the link)
 *   PUT    /api/carpools/:id                 trip details and driver (admin)
 *   POST   /api/carpools/:id/claim           a plan (admin), or a rebuild or options (member), within today's caps
 *   PUT    /api/carpools/:id/plan            the plan, as decisions (admin)
 *   PUT    /api/carpools/:id/replan          the organizer's edits and their plan, together (admin)
 *   POST   /api/carpools/:id/people          join → person id + edit token
 *   PUT    /api/carpools/:id/people/:pid     edit a card (its owner, or admin)
 *   DELETE /api/carpools/:id/people/:pid     remove one (its owner, or admin)
 *   PUT    /api/carpools/:id/people/:pid/vote    how they'd rather travel (its owner, or admin)
 *   DELETE /api/carpools/:id/people/:pid/vote    take the vote back
 *   GET    /api/carpools/:id/ws              live feed: the carpool, on every change
 */
export async function carpoolRoute(
  request: Request,
  env: Env,
  pathname: string,
  tally: Tally = () => {},
): Promise<Response> {
  // Dark until launch: as far as anyone can tell, these routes don't exist.
  if (env.CARPOOLS !== 'on') return json({ error: 'Not found' }, 404)
  if (crossSite(request)) return json({ error: 'Forbidden' }, 403)
  // A saved plan, counted by how many people it's for.
  const planned = (r: Result<CarpoolView>) => {
    if (r.ok) tally('carpool_planned', sizeBucket(r.value.people.filter((p) => p.start).length))
    return reply(r)
  }

  const [id, sub, pid, leaf, ...rest] = pathname.split('/').slice(3).filter(Boolean)
  const method = request.method
  try {
    if (!id) return method === 'POST' ? await create(request, env, tally) : notAllowed()
    if (!CARPOOL_ID.test(id) || rest.length || (leaf && (sub !== 'people' || leaf !== 'vote'))) return notFound()
    const carpool = env.CARPOOL.get(env.CARPOOL.idFromName(id)) as unknown as CarpoolOps

    if (!sub) {
      if (method === 'GET') {
        const found = await carpool.read()
        return found ? json(found) : notFound()
      }
      if (method === 'PUT') return await changeTrip(request, carpool)
      return notAllowed()
    }
    if (sub === 'claim') {
      if (pid) return notFound()
      if (method !== 'POST') return notAllowed()
      const b = (await body(request)) as Record<string, unknown> | undefined
      const kind = b?.kind
      if (kind !== 'plan' && kind !== 'rebuild' && kind !== 'options') return badRequest()
      const caps = {
        plans: limit(env.CARPOOL_PLANS_DAY, 5),
        rebuilds: limit(env.CARPOOL_REBUILDS_DAY, 40),
        options: limit(env.CARPOOL_OPTIONS_DAY, 12),
      }
      const r = await carpool.claim(kind, await bearer(request), pacificKeys(new Date()).day, caps)
      if (!r.ok) {
        if (r.status === 429) tally('plan_denied', 'cap')
        return reply(r)
      }
      // Everything a carpool page does with Google draws on the app's shared
      // budget, sized by the carpool itself: a plan by its riders (and the
      // who-drives screen when Shotgun picks), times worked out again by how
      // many legs are looked up, and one rider's options by one rider.
      const { going, crowd, me, roundTrip, autoDriver, organizer } = r.value
      const riders = autoDriver ? ridersOf(going) : going
      const cost =
        kind === 'plan'
          ? planCost(riders, { roundTrip, screen: autoDriver ? crowd : 0 })
          : kind === 'rebuild'
            ? rebuildCost(organizer ? riders.length : 1, roundTrip)
            : optionsCost(me ?? ALL_MODES)
      const verdict = await claimFromBudget(env, cost)
      if (!verdict.ok) tally('plan_denied', verdict.scope)
      return json(verdict)
    }
    if (sub === 'plan') {
      if (pid) return notFound()
      if (method !== 'PUT') return notAllowed()
      const b = (await body(request)) as Record<string, unknown> | undefined
      const plan = readPlan(b?.plan, Date.now())
      return plan ? planned(await carpool.savePlan(plan, await bearer(request))) : badRequest()
    }
    if (sub === 'replan') {
      if (pid) return notFound()
      if (method !== 'PUT') return notAllowed()
      const now = Date.now()
      const change = readReplan(await body(request), now)
      if (!change) return badRequest()
      if (change.trip && expiresAt(change.trip) <= now) {
        return json({ error: 'That trip is already over — check the date.' }, 400)
      }
      return planned(await carpool.replan(change, await bearer(request)))
    }
    if (sub === 'ws') {
      if (pid) return notFound()
      if (method !== 'GET') return notAllowed()
      if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket' }, 426)
      // A browser always says which page opened a socket, and only ours may.
      if (request.headers.get('Origin') !== new URL(request.url).origin) return json({ error: 'Forbidden' }, 403)
      return env.CARPOOL.get(env.CARPOOL.idFromName(id)).fetch(request)
    }
    if (sub !== 'people') return notFound()
    if (!pid) return method === 'POST' ? await joinCarpool(request, carpool, tally) : notAllowed()
    if (!PERSON_ID.test(pid)) return notFound()
    if (leaf === 'vote') {
      if (method === 'DELETE') return reply(await carpool.vote(pid, null, await bearer(request)))
      if (method !== 'PUT') return notAllowed()
      const vote = readVote(await body(request), Date.now())
      if (!vote) return badRequest()
      const voted = await carpool.vote(pid, vote, await bearer(request))
      if (voted.ok) tally('carpool_voted')
      return reply(voted)
    }
    if (method === 'PUT') {
      const person = readPerson(await body(request), pid, Date.now())
      return person ? reply(await carpool.updatePerson(person, await bearer(request))) : badRequest()
    }
    if (method === 'DELETE') return reply(await carpool.removePerson(pid, await bearer(request)))
    return notAllowed()
  } catch (e) {
    console.error('[carpool] storage unavailable:', (e as Error).message)
    return json({ error: 'Carpools are unavailable right now.' }, 503)
  }
}

async function create(request: Request, env: Env, tally: Tally): Promise<Response> {
  const b = (await body(request)) as Record<string, unknown> | undefined
  const now = Date.now()
  const trip = readTrip(b?.trip, now)
  const raw = b?.people ?? []
  if (!trip || !Array.isArray(raw) || raw.length > MAX_PEOPLE) return badRequest()
  // It would be deleted the moment it was made.
  if (expiresAt(trip) <= now) return json({ error: 'That trip is already over — check the date.' }, 400)
  if (!(await isPerson(env, b?.turnstile, request.headers.get('CF-Connecting-IP')))) {
    return json({ error: "Couldn't confirm you're a person — try the check again." }, 403)
  }
  const people = raw.map((p) => readPerson(p, newPersonId(), now))
  if (people.some((p) => !p)) return badRequest()
  const driver = b?.driver
  if (driver !== undefined && !(Number.isInteger(driver) && (driver as number) >= 0)) return badRequest()

  const id = newCarpoolId()
  const adminToken = newToken()
  const state = createState(id, trip, people as StoredPerson[], driver as number | undefined, await hashToken(adminToken), now)
  if (!state.ok) return json({ error: state.error }, state.status)
  const carpool = env.CARPOOL.get(env.CARPOOL.idFromName(id)) as unknown as CarpoolOps
  if (!(await carpool.create(state.value))) return json({ error: 'Try that again.' }, 503)
  tally('carpool_created')
  return json({ id, adminToken, carpool: view(state.value) }, 201)
}

async function joinCarpool(request: Request, carpool: CarpoolOps, tally: Tally): Promise<Response> {
  const person = readPerson(await body(request), newPersonId(), Date.now())
  if (!person) return badRequest()
  const editToken = newToken()
  const r = await carpool.join(person, await hashToken(editToken))
  if (!r.ok) return reply(r)
  tally('carpool_joined')
  return json({ personId: person.id, editToken, carpool: r.value }, 201)
}

async function changeTrip(request: Request, carpool: CarpoolOps): Promise<Response> {
  const b = (await body(request)) as Record<string, unknown> | undefined
  const now = Date.now()
  const trip = readTrip(b?.trip, now)
  const driverId = b?.driverId
  if (!trip || (driverId !== undefined && (typeof driverId !== 'string' || !PERSON_ID.test(driverId)))) {
    return badRequest()
  }
  // The same check a new carpool gets: moved into the past, the expiry alarm
  // would delete it the next time it ran.
  if (expiresAt(trip) <= now) return json({ error: 'That trip is already over — check the date.' }, 400)
  return reply(await carpool.updateTrip(trip, driverId as string | undefined, await bearer(request)))
}

async function body(request: Request): Promise<unknown> {
  const raw = await request.text()
  if (raw.length > BODY_MAX) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** The hash of the caller's token, which is all a carpool ever compares. */
async function bearer(request: Request): Promise<string | null> {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get('Authorization') ?? '')
  return m ? hashToken(m[1]) : null
}

const reply = (r: Result<unknown>) => (r.ok ? json(r.value) : json({ error: r.error }, r.status))
const badRequest = () => json({ error: "That isn't a carpool the app would send." }, 400)
const notFound = () => json({ error: 'Not found' }, 404)
const notAllowed = () => json({ error: 'Method not allowed' }, 405)

/**
 * Left to Shotgun, who drives isn't settled, so the carpool hands over
 * everyone: drop the cheapest to plan, since any one of them may turn out to
 * be the driver and the estimate has to stay an upper bound.
 */
function ridersOf(going: FriendModes[]): FriendModes[] {
  if (going.length <= 1) return []
  const weight = (m: FriendModes) => {
    const u = riderCost(m)
    return u.elements + u.routes + u.nearby
  }
  let cheapest = 0
  going.forEach((m, i) => {
    if (weight(m) < weight(going[cheapest])) cheapest = i
  })
  return going.filter((_, i) => i !== cheapest)
}
