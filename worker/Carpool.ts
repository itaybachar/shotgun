import { DurableObject } from 'cloudflare:workers'
import type { StoredPerson } from '../src/people'
import { carpoolOps } from './carpool/ops'
import type { CarpoolState, CarpoolTrip } from './carpool/model'

/** One carpool: a thin shell over carpoolOps, with its state under one key. */
export class Carpool extends DurableObject<Env> {
  private ops = carpoolOps({
    get: () => this.ctx.storage.get<CarpoolState>('state'),
    put: (state) => this.ctx.storage.put('state', state),
  })

  create(state: CarpoolState) {
    return this.ops.create(state)
  }

  read() {
    return this.ops.read()
  }

  join(person: StoredPerson, tokenHash: string) {
    return this.ops.join(person, tokenHash)
  }

  updatePerson(person: StoredPerson, tokenHash: string | null) {
    return this.ops.updatePerson(person, tokenHash)
  }

  removePerson(personId: string, tokenHash: string | null) {
    return this.ops.removePerson(personId, tokenHash)
  }

  updateTrip(trip: CarpoolTrip, driverId: string | undefined, tokenHash: string | null) {
    return this.ops.updateTrip(trip, driverId, tokenHash)
  }
}
