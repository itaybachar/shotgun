import { lazy, Suspense, useEffect, useState } from 'react'
import type { Place } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import type { DemoTrip } from '../demo'
import type { Person } from '../people'
import WhereWhen from './WhereWhen'
import PeopleEditor, { MAX_PEOPLE } from './PeopleEditor'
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
  /** The optional title, and the Turnstile token when the trip is saved. */
  onSubmit: (title: string, turnstile: string | null) => void
  onDemo: (trip: DemoTrip) => void
  /** Carpools are on: pressing the button saves the trip as its own link. */
  saves: boolean
  starting?: boolean
  /** Bumped after a refused start: a Turnstile token is good for one try. */
  startAttempt?: number
}

export default function TripForm(p: Props) {
  const [title, setTitle] = useState('')
  const [person, setPerson] = useState<string | null>(null)
  // A refused start used up the token; the remounted check gives a new one.
  useEffect(() => setPerson(null), [p.startAttempt])
  // Two people with a start is a plan; just you is a link to send the crew.
  const plannable = p.people.filter((x) => x.start).length >= 2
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
          <span className="hint">you, and up to {MAX_PEOPLE - 1} more</span>
        </div>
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
        {p.saves && (
          <>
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
            <p className="invite-lead">
              Your trip gets its own link for the group chat. Anyone you haven't added can add
              themselves from it, and you plan again once they're in.
            </p>
            <Turnstile key={p.startAttempt ?? 0} onToken={setPerson} />
          </>
        )}
      </section>

      {p.saves ? (
        <button
          type="button"
          className="btn-primary"
          disabled={p.starting || !person}
          onClick={() => p.onSubmit(title, person)}
        >
          {p.starting ? 'SAVING…' : plannable ? 'CALL SHOTGUN' : 'GET THE LINK'}
        </button>
      ) : (
        <button type="button" className="btn-primary" disabled={p.busy} onClick={() => p.onSubmit(title, null)}>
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
