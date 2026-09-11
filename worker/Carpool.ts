import { DurableObject } from 'cloudflare:workers'
import type { StoredPerson } from '../src/people'
import { carpoolOps } from './carpool/ops'
import type { CarpoolPlan, CarpoolState, CarpoolTrip, CarpoolView, Result } from './carpool/model'

/**
 * One carpool: a thin shell over carpoolOps, with its state under one key,
 * plus a live feed. Every page showing the carpool holds a WebSocket here and
 * gets the whole carpool back each time anything changes.
 *
 * The sockets use the Hibernation API: the object can leave memory between
 * changes while they stay connected, so an open page costs almost nothing.
 */
export class Carpool extends DurableObject<Env> {
  private ops = carpoolOps({
    get: () => this.ctx.storage.get<CarpoolState>('state'),
    put: (state) => this.ctx.storage.put('state', state),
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

  // Pages only listen. Anything they send besides the auto-answered ping is
  // ignored, and close frames are answered by the runtime.
  async webSocketMessage() {}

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

  create(state: CarpoolState) {
    return this.ops.create(state)
  }

  read() {
    return this.ops.read()
  }

  async join(person: StoredPerson, tokenHash: string) {
    return this.broadcast(await this.ops.join(person, tokenHash))
  }

  async updatePerson(person: StoredPerson, tokenHash: string | null) {
    return this.broadcast(await this.ops.updatePerson(person, tokenHash))
  }

  async removePerson(personId: string, tokenHash: string | null) {
    return this.broadcast(await this.ops.removePerson(personId, tokenHash))
  }

  async updateTrip(trip: CarpoolTrip, driverId: string | undefined, tokenHash: string | null) {
    return this.broadcast(await this.ops.updateTrip(trip, driverId, tokenHash))
  }

  async savePlan(plan: Omit<CarpoolPlan, 'basedOn' | 'plannedAt'>, tokenHash: string | null) {
    return this.broadcast(await this.ops.savePlan(plan, tokenHash))
  }
}
