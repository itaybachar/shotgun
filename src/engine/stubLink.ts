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
export function encodeStub(data: RiderStubData): string {
  return packJson(data)
}

export function decodeStub(raw: string): RiderStubData | null {
  try {
    const d = unpackJson<RiderStubData>(raw)
    // Enough shape-checking that a truncated or mangled link fails visibly
    // rather than rendering a half-empty ticket.
    if (
      typeof d?.riderName !== 'string' ||
      typeof d.to !== 'string' ||
      !Array.isArray(d.out)
    ) {
      return null
    }
    return d
  } catch {
    return null
  }
}

export function stubFromHash(): RiderStubData | null {
  const m = /[#&]stub=([A-Za-z0-9_-]+)/.exec(window.location.hash)
  return m ? decodeStub(m[1]) : null
}

export function stubLink(data: RiderStubData): string {
  return `${window.location.origin}${window.location.pathname}#stub=${encodeStub(data)}`
}
