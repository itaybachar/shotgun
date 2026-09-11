import type { RiderStubData } from '../components/RiderStub'
import { packJson, unpackJson } from './shareLink'

/**
 * A rider's finished instructions, in a link.
 *
 * The `#trip=` link carries the trip's *inputs*, so whoever opens it has to
 * plan it again — send one trip to three friends and the same plan is computed
 * four times, against a shared key with a monthly ceiling in the low hundreds.
 *
 * This carries the *answer* instead. Everything a rider needs is already in
 * RiderStubData, which is deliberately free of engine and provider types, so
 * the page that renders it needs no Google key, makes no API calls, and works
 * offline. The driver plans once; everyone else just reads.
 *
 * What it cannot do is let the recipient change anything — that is what the
 * trip link is for. Two links, two jobs.
 */

/**
 * Bumped whenever the payload changes shape. Tickets sit in group chats for
 * months, so decoding has to keep accepting every version ever sent.
 */
const STUB_VERSION = 1

export function encodeStub(data: RiderStubData): string {
  return packJson({ v: STUB_VERSION, ...data })
}

export function decodeStub(raw: string): RiderStubData | null {
  try {
    const { v, ...d } = unpackJson<RiderStubData & { v?: unknown }>(raw)
    // Tickets sent before the field existed carry no version: they are v1.
    if (v !== undefined && v !== STUB_VERSION) return null
    // Enough shape-checking that a truncated or mangled link fails visibly
    // rather than rendering a half-empty ticket.
    if (typeof d.riderName !== 'string' || typeof d.to !== 'string' || !Array.isArray(d.out)) {
      return null
    }
    return d
  } catch {
    return null
  }
}

export type StubHash =
  | { kind: 'none' }
  | { kind: 'ok'; data: RiderStubData }
  | { kind: 'damaged' }

/**
 * What the URL's #stub= holds. "No ticket" and "a ticket that didn't survive
 * the trip through a chat app" need different pages: the second one is a rider
 * who was sent something and deserves to be told it broke.
 */
export function readStubHash(): StubHash {
  const m = /[#&]stub=([A-Za-z0-9_-]*)/.exec(window.location.hash)
  if (!m) return { kind: 'none' }
  const data = decodeStub(m[1])
  return data ? { kind: 'ok', data } : { kind: 'damaged' }
}

export function stubLink(data: RiderStubData): string {
  return `${window.location.origin}${window.location.pathname}#stub=${encodeStub(data)}`
}
