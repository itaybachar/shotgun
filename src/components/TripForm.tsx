import { lazy, Suspense, useEffect, useState } from 'react'
import type { Place } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import type { DemoTrip } from '../demo'
import type { Person } from '../people'
import WhereWhen from './WhereWhen'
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
        <WhereWhen
          provider={p.provider}
          destination={p.destination}
          setDestination={p.setDestination}
          eventDate={p.eventDate}
          setEventDate={p.setEventDate}
          arriveBy={p.arriveBy}
          setArriveBy={p.setArriveBy}
          roundTrip={p.roundTrip}
          setRoundTrip={p.setRoundTrip}
          returnDate={p.returnDate}
          setReturnDate={p.setReturnDate}
          returnAt={p.returnAt}
          setReturnAt={p.setReturnAt}
          tripTz={p.tripTz}
          deviceTz={p.deviceTz}
        />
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
