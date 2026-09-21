import { tripIds, type KeyValue } from './carpool'

const SEEN = 'shotgun.seen'

/** Remember that this browser has been shown the introduction. */
export function markSeen(store: KeyValue | null = local()): void {
  try {
    store?.setItem(SEEN, '1')
  } catch {
    // private mode etc. — the introduction just opens again on the next visit,
    // which is one dialog with a close button, not a problem worth solving.
  }
}

function seen(store: KeyValue | null): boolean {
  try {
    return store?.getItem(SEEN) === '1'
  } catch {
    return false
  }
}

/**
 * Whether to show the introduction on the planner.
 *
 * Deliberately more than the flag. Someone who has ever started or joined a
 * trip is not a newcomer however their storage got cleared, and `tripIds` is
 * the signal the header already trusts for that (carpool.ts). And anyone who
 * arrived on a shared trip is mid-task, not browsing: /carpool/ and #stub=
 * never reach the planner at all (App.tsx), but #trip= does — it loads into
 * this very form — so that one has to be checked here.
 *
 * The address is passed in rather than read, the way analytics.ts does it:
 * these decisions are the testable part and the window is not.
 */
export function offerIntro(hash: string, store: KeyValue | null = local()): boolean {
  if (seen(store)) return false
  if (tripIds(store).length > 0) return false
  return !/[#&]trip=/.test(hash)
}

function local(): KeyValue | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
