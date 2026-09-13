import { DurableObject } from 'cloudflare:workers'
import type { StoredPerson, StoredPlace } from '../src/people'
import { carpoolOps } from './carpool/ops'
import {
  hashToken,
  view,
  type Caps,
  type CarpoolPlan,
  type CarpoolState,
  type CarpoolTrip,
  type CarpoolView,
  type ClaimKind,
  type Replan,
  type Result,
  type StoredVote,
  type Usage,
} from './carpool/model'
import { applyRefresh, dueForRefresh, expiresAt, nextAlarmOf } from './carpool/expiry'
import { relayMessage } from './carpool/relay'
import { placeLocation } from './google'

const HOUR = 60 * 60 * 1000

/**
 * One carpool: a thin shell over carpoolOps, with its state under one key,
 * plus a live feed and an alarm.
 *
 * Every page showing the carpool holds a WebSocket here and gets the whole
 * carpool back each time anything changes. The sockets use the Hibernation
 * API: the object can leave memory between changes while they stay connected.
 *
 * The alarm keeps the carpool honest about time: coordinates are refreshed
 * before they're 30 days old, and a few days after the trip the carpool
 * deletes itself.
 */
export class Carpool extends DurableObject<Env> {
  private ops = carpoolOps({
    get: () => this.ctx.storage.get<CarpoolState>('state'),
    put: (state) => this.ctx.storage.put('state', state),
    getUsage: () => this.ctx.storage.get<Usage>('usage'),
    putUsage: (usage) => this.ctx.storage.put('usage', usage),
  })

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Pages ping to keep their connection alive; the runtime answers without
    // waking the object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    if (!(await this.ops.read())) return new Response('No such carpool', { status: 404 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  /**
   * Pages mostly listen. The one thing they say is about options to vote on:
   * a rider asking for theirs, and the organizer's page handing everyone's over.
   * Forwarded to every other page and written nowhere — they're Google's route
   * results, fine to show, not ours to keep. See carpool/relay.ts.
   */
  async webSocketMessage(from: WebSocket, message: string | ArrayBuffer) {
    const s = await this.ctx.storage.get<CarpoolState>('state')
    const forward = await relayMessage(message, s?.adminHash, hashToken)
    if (!forward) return
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === from) continue
      try {
        ws.send(forward)
      } catch {
        // a socket that's closing
      }
    }
  }

  async alarm() {
    const s = await this.ctx.storage.get<CarpoolState>('state')
    if (!s) return
    const now = Date.now()
    if (now >= expiresAt(s.trip)) return this.end()

    const key = this.env.GMAPS_SERVER_KEY?.trim()
    const fresh = new Map<StoredPlace, StoredPlace | null>()
    for (const p of dueForRefresh(s, now)) {
      let next: StoredPlace | null = null
      if (p.placeId && key) {
        try {
          const at = await placeLocation(key, p.placeId)
          if (at) next = { ...p, lat: at.lat, lng: at.lng, fetchedAt: now }
        } catch (e) {
          // Google unreachable: try again in an hour rather than let it go.
          console.error('[carpool] coordinate refresh failed:', (e as Error).message)
          await this.ctx.storage.setAlarm(now + HOUR)
          return
        }
      }
      fresh.set(p, next)
    }
    const next = applyRefresh(s, (p) => (fresh.has(p) ? fresh.get(p) : undefined))
    if (!next) return this.end()
    await this.ctx.storage.put('state', next)
    this.broadcast({ ok: true, value: view(next) })
    await this.ctx.storage.setAlarm(nextAlarmOf(next))
  }

  private async end() {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, 'This carpool has ended')
      } catch {
        // already going
      }
    }
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  private broadcast(r: Result<CarpoolView>): Result<CarpoolView> {
    if (!r.ok) return r
    const message = JSON.stringify({ type: 'carpool', carpool: r.value })
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message)
      } catch {
        // a socket that's closing; its page reconnects and fetches afresh
      }
    }
    return r
  }

  /** Tell everyone, and move the alarm to whatever this change makes due next. */
  private async changed(r: Result<CarpoolView>): Promise<Result<CarpoolView>> {
    if (!r.ok) return r
    this.broadcast(r)
    const s = await this.ctx.storage.get<CarpoolState>('state')
    if (s) await this.ctx.storage.setAlarm(nextAlarmOf(s))
    return r
  }

  async create(state: CarpoolState) {
    const made = await this.ops.create(state)
    if (made) await this.ctx.storage.setAlarm(nextAlarmOf(state))
    return made
  }

  read() {
    return this.ops.read()
  }

  async join(person: StoredPerson, tokenHash: string) {
    return this.changed(await this.ops.join(person, tokenHash))
  }

  async updatePerson(person: StoredPerson, tokenHash: string | null) {
    return this.changed(await this.ops.updatePerson(person, tokenHash))
  }

  async removePerson(personId: string, tokenHash: string | null) {
    return this.changed(await this.ops.removePerson(personId, tokenHash))
  }

  async updateTrip(trip: CarpoolTrip, driverId: string | undefined, tokenHash: string | null) {
    return this.changed(await this.ops.updateTrip(trip, driverId, tokenHash))
  }

  async savePlan(plan: Omit<CarpoolPlan, 'basedOn' | 'plannedAt'>, tokenHash: string | null) {
    return this.changed(await this.ops.savePlan(plan, tokenHash))
  }

  /** The organizer's edits and their plan, as one change and one broadcast. */
  async replan(change: Replan, tokenHash: string | null) {
    return this.changed(await this.ops.replan(change, tokenHash))
  }

  /** Broadcast like any change — the organizer watches votes arrive — though it bumps nothing. */
  async vote(personId: string, vote: Omit<StoredVote, 'at'> | null, tokenHash: string | null) {
    return this.changed(await this.ops.vote(personId, vote, tokenHash))
  }

  claim(kind: ClaimKind, tokenHash: string | null, day: string, caps: Caps) {
    return this.ops.claim(kind, tokenHash, day, caps)
  }
}
