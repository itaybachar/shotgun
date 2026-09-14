import { useEffect, useMemo, useState } from 'react'
import { GoogleProvider } from '../providers/google'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { resolveApiKey } from '../devMode'
import { loadSkin } from '../skin'
import { clockLabel, dayLabel, todayStr } from '../engine/schedule'
import {
  forgetTrip,
  getCarpool,
  keysFor,
  noteLastDay,
  placeKey,
  tripIds,
  tripsFrom,
  type CarpoolView,
  type TripRow,
} from '../carpool'
import Dot from './Dot'
import Icon, { IconSprite } from './Icons'
import SiteFooter from './SiteFooter'

const ROLE: Record<TripRow['role'], string> = {
  driving: "you're driving",
  started: 'you started it',
  riding: "you're riding",
}

function TripList({ rows, names }: { rows: TripRow[]; names: Record<string, string> }) {
  return (
    <ul className="trip-list">
      {rows.map((r) => {
        const t = r.carpool.trip
        const count = r.carpool.people.length
        return (
          <li key={r.id}>
            <a className={`trip-row ${r.past ? 'past' : ''}`} href={`/carpool/${r.id}`}>
              <span className="trip-name">
                <Icon name="flag" size={15} />
                {t.title || names[placeKey(t.destination)] || 'A trip'}
              </span>
              <span className="trip-when">
                {dayLabel(t.eventDate)}
                <Dot />
                arrive by {clockLabel(t.arriveBy)}
                {r.past && (
                  <>
                    <Dot />
                    over
                  </>
                )}
              </span>
              <span className="trip-meta">
                {count} {count === 1 ? 'person' : 'people'}
                <Dot />
                {ROLE[r.role]}
                {!r.carpool.plan && (
                  <>
                    <Dot />
                    not planned yet
                  </>
                )}
                {r.carpool.stale && (
                  <>
                    <Dot />
                    needs a new plan
                  </>
                )}
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Every trip this device planned or joined, so leaving the site never loses
 * one. The list is what the device already holds — the keys it keeps for each
 * trip — and each trip is read from the server, which costs no Google calls.
 * Trips that are over fold away under their own heading; one the server has
 * let go (three days after it happened) is forgotten here.
 */
export default function TripsPage() {
  const provider = useMemo<RoutingProvider>(() => {
    const key = resolveApiKey()
    return countingProvider(key ? new GoogleProvider(key) : new MockProvider())
  }, [])
  const [rows, setRows] = useState<TripRow[] | null>(null)
  const [unreachable, setUnreachable] = useState(0)
  const [names, setNames] = useState<Record<string, string>>({})
  const [showPast, setShowPast] = useState(false)

  useEffect(() => {
    document.documentElement.dataset.skin = loadSkin()
    const ids = tripIds()
    let cancelled = false
    void (async () => {
      const views: Record<string, CarpoolView | null> = {}
      let missed = 0
      await Promise.all(
        ids.map(async (id) => {
          const r = await getCarpool(id)
          if (r.ok) {
            views[id] = r.value
            noteLastDay(id, r.value.trip)
          } else if (r.status === 404) forgetTrip(id)
          else missed++
        }),
      )
      if (cancelled) return
      setUnreachable(missed)
      setRows(tripsFrom(Object.fromEntries(ids.map((id) => [id, keysFor(id)])), views, todayStr()))
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // A trip with a title is called by it; one without is called by where it goes,
  // looked up again each visit since place names are never kept.
  useEffect(() => {
    for (const r of rows ?? []) {
      if (r.carpool.trip.title) continue
      const place = r.carpool.trip.destination
      void provider.placeLabel(place, 'name').then((label) =>
        setNames((n) => (n[placeKey(place)] === label ? n : { ...n, [placeKey(place)]: label })),
      )
    }
  }, [rows, provider])

  return (
    <div className="shell">
      <IconSprite />
      <header className="masthead">
        <a href="/" className="wordmark-link" aria-label="Shotgun — plan a trip">
          <h1 className="wordmark">
            SHOT<span>GUN</span>
            <small>everyone rides smarter</small>
          </h1>
        </a>
      </header>

      <section className="section">
        <div className="section-head">
          <h2>Your trips</h2>
          <span className="hint">planned or joined on this device</span>
        </div>

        {rows === null && <p className="carpool-wait">Finding your trips…</p>}

        {rows?.length === 0 && (
          <p className="person-line">
            Trips you plan or join show up here. <a href="/">Plan one</a>
          </p>
        )}

        {rows && rows.some((r) => !r.past) && <TripList rows={rows.filter((r) => !r.past)} names={names} />}

        {rows && rows.length > 0 && !rows.some((r) => !r.past) && (
          <p className="person-line">
            Nothing coming up. <a href="/">Plan a trip</a>
          </p>
        )}

        {/* Over, and gone from the server three days after: out of the way until then. */}
        {rows && rows.some((r) => r.past) && (
          <div className="past-trips">
            <button
              type="button"
              className={`more-toggle ${showPast ? 'open' : ''}`}
              aria-expanded={showPast}
              onClick={() => setShowPast(!showPast)}
            >
              <Icon name="chevron" size={13} />
              {rows.filter((r) => r.past).length} past
            </button>
            {showPast && (
              <>
                <p className="person-line">Trips are deleted three days after they end.</p>
                <TripList rows={rows.filter((r) => r.past)} names={names} />
              </>
            )}
          </div>
        )}

        {unreachable > 0 && (
          <p className="person-line">
            {unreachable === 1 ? "One trip couldn't be reached" : `${unreachable} trips couldn't be reached`} just now —
            they'll be back next time.
          </p>
        )}
      </section>

      <SiteFooter credit={provider.id === 'google'} />
    </div>
  )
}
