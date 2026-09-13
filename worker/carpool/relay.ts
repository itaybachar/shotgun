import { PERSON_ID } from './model'

/*
 * Options, passed hand to hand. The organizer's browser holds every rider's
 * ways of travelling the moment it plans; a rider who wants to vote needs only
 * their own. They can't be stored — they're Google's route results — but they
 * can be handed over live, through the carpool's own sockets, which costs
 * nobody's quota. The Durable Object only forwards: nothing here is written.
 */

/** Larger than any real carpool's options (seven riders, both ways), smaller than a socket frame. */
export const RELAY_MAX = 512_000

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/**
 * What to forward to every other socket for a message a page sent, or null to
 * drop it. Anyone may ask for options; only the organizer may send them, and
 * their token never travels on.
 */
export async function relayMessage(
  raw: unknown,
  adminHash: string | undefined,
  hash: (token: string) => Promise<string>,
): Promise<string | null> {
  if (typeof raw !== 'string' || raw.length > RELAY_MAX) return null
  let msg: unknown
  try {
    msg = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObj(msg)) return null
  if (msg.type === 'want-options') return JSON.stringify({ type: 'want-options' })
  if (msg.type !== 'options' || !adminHash) return null
  if (typeof msg.token !== 'string' || (await hash(msg.token)) !== adminHash) return null
  if (typeof msg.basedOn !== 'number' || !isObj(msg.riders)) return null
  if (!Object.keys(msg.riders).every((pid) => PERSON_ID.test(pid))) return null
  return JSON.stringify({ type: 'options', basedOn: msg.basedOn, riders: msg.riders })
}
