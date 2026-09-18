import type { StoredPerson } from '../../src/people'
import {
  applyReplan,
  castVote,
  claimUsage,
  join,
  modesOf,
  removePerson,
  savePlan,
  updatePerson,
  updateTrip,
  view,
  type Caps,
  type CarpoolPlan,
  type CarpoolState,
  type CarpoolTrip,
  type CarpoolView,
  type ClaimFacts,
  type ClaimKind,
  type Replan,
  type Result,
  type StoredVote,
  type Usage,
} from './model'

export interface StateStore {
  get(): Promise<CarpoolState | undefined>
  put(state: CarpoolState): Promise<void>
  getUsage(): Promise<Usage | undefined>
  putUsage(usage: Usage): Promise<void>
}

/**
 * What a carpool's Durable Object does, over whatever holds its state. The
 * whole carpool is one small value, so every change is read, apply, write —
 * and the Durable Object holds other requests back while the write is in
 * flight. The tests run these same operations over a Map.
 */
export function carpoolOps(store: StateStore) {
  async function apply(change: (s: CarpoolState) => Result<CarpoolState>): Promise<Result<CarpoolView>> {
    const s = await store.get()
    if (!s) return { ok: false, status: 404, error: 'No such carpool.' }
    const r = change(s)
    if (!r.ok) return r
    await store.put(r.value)
    return { ok: true, value: view(r.value) }
  }

  return {
    /** False if the id is taken — at 65 bits, a collision means something else is wrong. */
    async create(state: CarpoolState): Promise<boolean> {
      if (await store.get()) return false
      await store.put(state)
      return true
    },
    async read(): Promise<CarpoolView | null> {
      const s = await store.get()
      return s ? view(s) : null
    },
    join: (person: StoredPerson, tokenHash: string) => apply((s) => join(s, person, tokenHash)),
    updatePerson: (person: StoredPerson, tokenHash: string | null) =>
      apply((s) => updatePerson(s, person, tokenHash)),
    removePerson: (personId: string, tokenHash: string | null) =>
      apply((s) => removePerson(s, personId, tokenHash)),
    updateTrip: (trip: CarpoolTrip, driverId: string | undefined, tokenHash: string | null) =>
      apply((s) => updateTrip(s, trip, driverId, tokenHash)),
    savePlan: (plan: Omit<CarpoolPlan, 'basedOn' | 'plannedAt'>, tokenHash: string | null) =>
      apply((s) => savePlan(s, plan, tokenHash, Date.now())),
    replan: (change: Replan, tokenHash: string | null) =>
      apply((s) => applyReplan(s, change, tokenHash, Date.now())),
    vote: (personId: string, vote: Omit<StoredVote, 'at'> | null, tokenHash: string | null) =>
      apply((s) => castVote(s, personId, vote, tokenHash, Date.now())),
    /**
     * A share of this carpool's day, and the facts that size its share of the
     * app's Google budget — what the work is about to cost is a fact about the
     * carpool, not something a browser should be trusted to say.
     */
    async claim(
      kind: ClaimKind,
      tokenHash: string | null,
      day: string,
      caps: Caps,
    ): Promise<Result<ClaimFacts>> {
      const s = await store.get()
      if (!s) return { ok: false, status: 404, error: 'No such carpool.' }
      const r = claimUsage(s, await store.getUsage(), kind, tokenHash, day, caps)
      if (!r.ok) return r
      await store.putUsage(r.value)
      // Everyone with a starting point, and how each of them may travel: a
      // rider who only takes transit looks nothing up that a parking search
      // would answer, and assuming otherwise spent the day's nearby searches
      // three times over.
      const going = s.members.filter((m) => m.person.start)
      const mine = tokenHash ? going.find((m) => m.tokenHash === tokenHash) : undefined
      // The driver's own ways there are never looked up. Left to Shotgun,
      // nobody knows yet who that is, so everyone counts and the caller drops
      // the cheapest — the estimate has to stay an upper bound.
      const riders = s.trip.autoDriver ? going : going.filter((m) => m.person.id !== s.driverId)
      return {
        ok: true,
        value: {
          going: riders.map((m) => modesOf(m.person)),
          crowd: going.length,
          me: mine ? modesOf(mine.person) : undefined,
          roundTrip: s.trip.roundTrip,
          autoDriver: !!s.trip.autoDriver,
          organizer: !!tokenHash && tokenHash === s.adminHash,
        },
      }
    },
  }
}

export type CarpoolOps = ReturnType<typeof carpoolOps>
