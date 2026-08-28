import { zonedDateTime } from './engine/schedule'

/**
 * Google gives no client-side way to read remaining quota, so we latch the
 * state when a call actually fails with a quota error. Latching also stops the
 * app re-attempting (and re-failing) on every interaction.
 */

const KEY = 'shotgun.exhausted'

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

export function markExhausted(): void {
  try {
    localStorage.setItem(KEY, String(nextQuotaReset().getTime()))
  } catch {
    // private mode — the latch just won't survive a reload
  }
}

/** The reset instant while exhausted, or null. Self-clears once it passes. */
export function exhaustedUntil(): Date | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const until = Number(raw)
    if (!Number.isFinite(until) || until <= Date.now()) {
      localStorage.removeItem(KEY)
      return null
    }
    return new Date(until)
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
