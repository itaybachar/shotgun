import { lazy, Suspense, useEffect, useState } from 'react'
import type { Place } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import type { DemoTrip } from '../demo'
import type { Person } from '../people'
import { tzAbbrev } from '../engine/schedule'
import Icon from './Icons'
import PlaceInput from './PlaceInput'
import PeopleEditor from './PeopleEditor'
import PersonCard from './PersonCard'
import Turnstile from './Turnstile'

// The presets carry real addresses from field tests, so they live in a chunk
// only a dev build ever creates; production drops the import entirely.
const DemoPresets = import.meta.env.DEV ? lazy(() => import('./DemoPresets')) : null

interface Props {
  dev: boolean
  provider: RoutingProvider
  destination: Place | null
  setDestination: (p: Place | null) => void
  eventDate: string
  setEventDate: (v: string) => void
  arriveBy: string
  setArriveBy: (v: string) => void
  roundTrip: boolean
  setRoundTrip: (v: boolean) => void
  /** Empty string = same day as the event. */
  returnDate: string
  setReturnDate: (v: string) => void
  returnAt: string
  setReturnAt: (v: string) => void
  people: Person[]
  setPeople: (people: Person[]) => void
  driverId: string
  setDriverId: (id: string) => void
  /** "Figure it out for us": the plan names the driver. */
  autoDriver: boolean
  setAutoDriver: (on: boolean) => void
  /** Destination timezone once resolved; null = falling back to the device zone. */
  tripTz: string | null
  deviceTz: string
  busy: boolean
  error: string | null
  onSubmit: () => void
  onDemo: (trip: DemoTrip) => void
  /** Present only where carpools are on: turns the trip into a shared carpool. */
  onStartCarpool?: (title: string, turnstile: string) => void
  starting?: boolean
  /** Bumped after a refused start: a Turnstile token is good for one try. */
  startAttempt?: number
}

export default function TripForm(p: Props) {
  // Two ways to gather the crew: add everyone here, or start a carpool and let
  // them add themselves from a link.
  const [crew, setCrew] = useState<'self' | 'invite'>('self')
  const [title, setTitle] = useState('')
  const [person, setPerson] = useState<string | null>(null)
  // A refused start used up the token; the remounted check gives a new one.
  useEffect(() => setPerson(null), [p.startAttempt])
  const inviting = crew === 'invite' && !!p.onStartCarpool
  return (
    <div>
      <section className="section">
        <div className="section-head">
          <h2>Where &amp; when</h2>
          <span className="hint">where everyone's headed, and when to be there</span>
        </div>
        <PlaceInput
          label="Everyone's headed to"
          placeholder="The trailhead, the game, the airport…"
          value={p.destination}
          onChange={p.setDestination}
          provider={p.provider}
        />
        <div className="grid-3" style={{ marginTop: 16 }}>
          <div className="field">
            <label>Date</label>
            <input type="date" value={p.eventDate} onChange={(e) => p.setEventDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Arrive by</label>
            <input type="time" value={p.arriveBy} onChange={(e) => p.setArriveBy(e.target.value)} />
          </div>
          <div className="field">
            <label>Round trip</label>
            <div className="toggle-row" style={{ paddingTop: 6 }}>
              <span
                role="switch"
                aria-checked={p.roundTrip}
                tabIndex={0}
                className={`toggle ${p.roundTrip ? 'on' : ''}`}
                onClick={() => p.setRoundTrip(!p.roundTrip)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    p.setRoundTrip(!p.roundTrip)
                  }
                }}
              />
              <span className="toggle-label" onClick={() => p.setRoundTrip(!p.roundTrip)}>
                {p.roundTrip ? 'and back again' : 'one way'}
              </span>
            </div>
          </div>
        </div>
        <p className={`tz-note ${p.tripTz ? '' : 'warn'}`}>
          <Icon name={p.tripTz || !p.destination ? 'clock' : 'warn'} size={14} />
          {p.tripTz ? (
            <span>
              times in <b>{p.tripTz.replace('_', ' ')}</b> ({tzAbbrev(p.tripTz, new Date())}) —
              local time at the destination
            </span>
          ) : p.destination ? (
            <span>
              times in your device zone (<b>{p.deviceTz.replace('_', ' ')}</b>)
              {p.provider.id === 'google'
                ? ' — the destination’s clock couldn’t be looked up'
                : ' — demo mode can’t look up the destination’s clock'}
            </span>
          ) : (
            <span>pick a destination and times will follow its local clock</span>
          )}
        </p>
        {p.roundTrip && (
          <div className="grid-3" style={{ marginTop: 16 }}>
            <div className="field">
              <label>Return date</label>
              <input
                type="date"
                value={p.returnDate || p.eventDate}
                min={p.eventDate}
                onChange={(e) => p.setReturnDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Heading home at</label>
              <input type="time" value={p.returnAt} onChange={(e) => p.setReturnAt(e.target.value)} />
            </div>
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Who's coming</h2>
          <span className="hint">you, and up to three more</span>
        </div>
        {p.onStartCarpool && (
          <div className="seg crew-mode" role="radiogroup" aria-label="How the crew comes together">
            {(
              [
                ['self', 'Add people myself'],
                ['invite', 'Invite the crew'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={crew === mode}
                className={crew === mode ? 'on' : ''}
                onClick={() => setCrew(mode)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {inviting ? (
          <div className="invite-box">
            <p className="invite-lead">
              You get a link for the group chat. Everyone adds where they're leaving from, and you
              plan once they're in.
            </p>
            <PersonCard
              person={p.people[0]}
              you
              driving={p.people[0].canDrive}
              color={p.people[0].canDrive ? 'var(--amber)' : 'var(--muted)'}
              onChange={(patch) => p.setPeople(p.people.map((x, i) => (i === 0 ? { ...x, ...patch } : x)))}
              provider={p.provider}
            />
            <div className="field title-field">
              <label htmlFor="carpool-title">What's it for? (optional)</label>
              <input
                id="carpool-title"
                type="text"
                maxLength={60}
                placeholder="Ski day, the Seahawks game…"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <Turnstile key={p.startAttempt ?? 0} onToken={setPerson} />
          </div>
        ) : (
          <PeopleEditor
            people={p.people}
            driverId={p.driverId}
            onChange={p.setPeople}
            onDriver={(id) => {
              p.setAutoDriver(false)
              p.setDriverId(id)
            }}
            provider={p.provider}
            auto={p.autoDriver}
            onAuto={() => p.setAutoDriver(true)}
          />
        )}
      </section>

      {inviting ? (
        <button
          type="button"
          className="btn-primary"
          disabled={p.starting || !person}
          onClick={() => person && p.onStartCarpool?.(title, person)}
        >
          {p.starting ? 'STARTING…' : 'START THE CARPOOL'}
        </button>
      ) : (
        <button type="button" className="btn-primary" disabled={p.busy} onClick={p.onSubmit}>
          {p.busy ? 'PLANNING…' : 'CALL SHOTGUN'}
        </button>
      )}
      {p.error && <div className="error-strip">{p.error}</div>}
      {DemoPresets && p.dev && (
        <Suspense fallback={null}>
          <DemoPresets onDemo={p.onDemo} />
        </Suspense>
      )}
    </div>
  )
}
