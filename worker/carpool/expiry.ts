import type { StoredPlace } from '../../src/people'
import type { CarpoolPlan, CarpoolState, CarpoolTrip } from './model'

const DAY = 24 * 60 * 60 * 1000

/** How long a carpool outlives its trip: long enough to settle up, short enough not to linger. */
export const GRACE_DAYS = 3

/** Google lets coordinates be kept 30 days from when it gave them; refresh a day early. */
const REFRESH_AFTER = 29 * DAY

/**
 * When the carpool is deleted: the end of its last day wherever on Earth that
 * day ends last (UTC−12), plus the grace. The trip's own zone isn't stored,
 * so this errs late rather than early.
 */
export function expiresAt(trip: CarpoolTrip): number {
  const last = trip.roundTrip && trip.returnDate ? trip.returnDate : trip.eventDate
  const [y, m, d] = last.split('-').map(Number)
  return Date.UTC(y, m - 1, d) + DAY + 12 * 60 * 60 * 1000 + GRACE_DAYS * DAY
}

interface Holds {
  trip: CarpoolTrip
  starts: (StoredPlace | null)[]
  plan?: CarpoolPlan
}

/** Every coordinate a carpool holds, as the objects it holds them in. */
function places({ trip, starts, plan }: Holds): StoredPlace[] {
  const out: StoredPlace[] = [trip.destination]
  for (const s of starts) if (s) out.push(s)
  if (plan) {
    out.push(plan.venue)
    for (const d of [...Object.values(plan.out), ...Object.values(plan.ret ?? {})]) if (d.spot) out.push(d.spot)
  }
  return out
}

const holdsOf = (s: CarpoolState): Holds => ({ trip: s.trip, starts: s.members.map((m) => m.person.start), plan: s.plan })

/** When the carpool next needs its alarm: to refresh coordinates, or to go. */
export function nextAlarm(h: Holds): number {
  const oldest = Math.min(...places(h).map((p) => p.fetchedAt))
  return Math.min(expiresAt(h.trip), oldest + REFRESH_AFTER)
}

export const nextAlarmOf = (s: CarpoolState) => nextAlarm(holdsOf(s))

export function dueForRefresh(s: CarpoolState, now: number): StoredPlace[] {
  return places(holdsOf(s)).filter((p) => p.fetchedAt + REFRESH_AFTER <= now)
}

/**
 * Refreshed coordinates, applied. `fresh` answers for each place that was due:
 * its new coordinates, or null when it has no place ID or Google no longer
 * knows it. What can't be refreshed is let go — a start is cleared, a plan
 * withdrawn. Null when the destination itself can't be kept: a carpool is no
 * use without it.
 */
export function applyRefresh(
  s: CarpoolState,
  fresh: (p: StoredPlace) => StoredPlace | null | undefined,
): CarpoolState | null {
  const pick = (p: StoredPlace): StoredPlace | null => {
    const f = fresh(p)
    return f === undefined ? p : f
  }
  const destination = pick(s.trip.destination)
  if (!destination) return null

  const lost: string[] = []
  const members = s.members.map((m) => {
    if (!m.person.start) return m
    const start = pick(m.person.start)
    if (!start) lost.push(m.person.name)
    return { ...m, person: { ...m.person, start } }
  })

  let plan = s.plan
  if (plan) {
    const venue = pick(plan.venue)
    const keep = (rec: CarpoolPlan['out']) => {
      const out: CarpoolPlan['out'] = {}
      for (const [pid, d] of Object.entries(rec)) {
        const spot = d.spot ? pick(d.spot) : undefined
        if (spot === null) return null
        out[pid] = spot ? { ...d, spot } : d
      }
      return out
    }
    const out = keep(plan.out)
    const ret = plan.ret ? keep(plan.ret) : undefined
    plan = venue && out && ret !== null ? { ...plan, venue, out, ...(ret ? { ret } : {}) } : undefined
  }

  const next: CarpoolState = { ...s, trip: { ...s.trip, destination }, members }
  if (plan) next.plan = plan
  else delete next.plan
  // Coordinates moving by a few metres changes nothing anyone decided; losing
  // one does, so that's a new version — and says what happened.
  if (lost.length || (s.plan && !plan)) {
    next.version = s.version + 1
    if (next.plan) next.staleBecause = `${lost.join(' and ')} need${lost.length === 1 ? 's' : ''} to add where they're leaving from again`
  }
  return next
}
