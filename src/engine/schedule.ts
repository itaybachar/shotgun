export const KM_PER_MILE = 1.60934

export function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60_000)
}

export function minutesBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / 60_000
}

/** Offset (minutes east of UTC) that `tz` was at the given instant. */
export function tzOffsetMin(instant: number, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(instant))
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value)
  // Hour 24 shows up at midnight in some locales/zones.
  const asUTC = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'))
  return (asUTC - instant) / 60_000
}

/**
 * The instant at which the wall clock in `tz` reads `dateStr` `timeStr`.
 * Two passes so DST transitions resolve correctly. Without `tz` this is the
 * browser's own zone (old behavior).
 */
export function zonedDateTime(dateStr: string, timeStr: string, tz?: string | null): Date {
  if (!tz) return new Date(`${dateStr}T${timeStr}`)
  const naive = Date.parse(`${dateStr}T${timeStr}:00Z`)
  if (Number.isNaN(naive)) return new Date(NaN)
  let instant = naive - tzOffsetMin(naive, tz) * 60_000
  instant = naive - tzOffsetMin(instant, tz) * 60_000
  return new Date(instant)
}

/** Local-time Date from 'yyyy-mm-dd' + 'HH:mm' (in `tz` when given). */
export function combineDateTime(dateStr: string, timeStr: string, tz?: string | null): Date {
  return zonedDateTime(dateStr, timeStr, tz)
}

/** Short zone label for badges: "IDT", "EDT". */
export function tzAbbrev(tz: string | null | undefined, when: Date): string {
  if (!tz) return ''
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'short',
    }).formatToParts(when)
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
  } catch {
    return ''
  }
}

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** A trip's YYYY-MM-DD as people say it: "Sat, Sep 19". */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

/** A trip's HH:MM on a twelve-hour clock: "11:30 AM". */
export function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** Today's date where `tz` is; without one, on this device. */
export function todayStr(now: Date = new Date(), tz?: string | null): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  if (!tz) return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  try {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now)
    const part = (t: string) => p.find((x) => x.type === t)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  } catch {
    return todayStr(now)
  }
}

/**
 * The next given weekday at least two days out, plus `thenDays`, as a date on
 * this device's calendar.
 *
 * Example trips used to carry fixed dates, and each one went quietly stale the
 * day it passed: a departure in the past makes Google fall back to
 * traffic-unaware routing, and the numbers stop matching the record. Rolling
 * forward keeps what made each scenario what it is — a Saturday ski day, a
 * Friday airport run with the flight home on Sunday.
 */
export function upcoming(weekday: number, thenDays = 0, now: Date = new Date()): string {
  const d = new Date(now)
  d.setDate(d.getDate() + 2)
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7) + thenDays)
  return todayStr(d)
}

export function fmtTime(d: Date, tz?: string | null): string {
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...(tz ? { timeZone: tz } : {}),
  })
}

export function fmtDayTime(d: Date, tz?: string | null): string {
  const day = d
    .toLocaleDateString('en-US', { weekday: 'short', ...(tz ? { timeZone: tz } : {}) })
    .toUpperCase()
  return `${day} ${fmtTime(d, tz)}`
}

export function fmtDur(min: number): string {
  const m = Math.round(min)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest === 0 ? `${h} hr` : `${h} hr ${String(rest).padStart(2, '0')} min`
}

export function fmtMiles(km: number): string {
  return `${(km / KM_PER_MILE).toFixed(1)} mi`
}

export function fmtUSD(v: number): string {
  return `$${v.toFixed(2)}`
}
