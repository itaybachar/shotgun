import { zonedDateTime } from './engine/schedule'

/**
 * The "closed" latch, set two ways: when a Google call actually fails with a
 * quota error (Google gives no client-side way to read remaining quota), and
 * when the app's own plan budget says the day or the month is spent. Latching
 * also stops the app re-attempting, and re-failing, on every interaction.
 */

const KEY = 'shotgun.exhausted'

export type ClosedScope = 'day' | 'month'

export interface Closure {
  until: Date
  scope: ClosedScope
}

/** Google Cloud daily quotas roll over at midnight US Pacific, not local midnight. */
export function nextQuotaReset(from: Date = new Date()): Date {
  const pacific = 'America/Los_Angeles'
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: pacific,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(from)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '01'
  const todayPacific = `${get('year')}-${get('month')}-${get('day')}`

  let reset = zonedDateTime(todayPacific, '00:00', pacific)
  if (reset <= from) {
    // roll to tomorrow's Pacific date, then re-solve the offset (handles DST)
    const tomorrow = new Date(reset.getTime() + 36 * 3600_000)
    const p2 = new Intl.DateTimeFormat('en-CA', {
      timeZone: pacific,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(tomorrow)
    const g2 = (t: string) => p2.find((p) => p.type === t)?.value ?? '01'
    reset = zonedDateTime(`${g2('year')}-${g2('month')}-${g2('day')}`, '00:00', pacific)
  }
  return reset
}

export function markExhausted(until: Date = nextQuotaReset(), scope: ClosedScope = 'day'): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ until: until.getTime(), scope }))
  } catch {
    // private mode — the latch just won't survive a reload
  }
}

/** While closed: when it reopens and why. Self-clears once that moment passes. */
export function currentClosure(): Closure | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    // Builds before the monthly budget stored the bare reset time.
    const stored = raw.startsWith('{')
      ? (JSON.parse(raw) as { until?: unknown; scope?: unknown })
      : { until: Number(raw) }
    const until = Number(stored.until)
    if (!Number.isFinite(until) || until <= Date.now()) {
      localStorage.removeItem(KEY)
      return null
    }
    return { until: new Date(until), scope: stored.scope === 'month' ? 'month' : 'day' }
  } catch {
    return null
  }
}

export function clearExhausted(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // nothing to clear
  }
}
