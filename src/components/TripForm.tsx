import type { Friend, Place } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { DEMO_TRIPS, type DemoTrip } from '../demo'

/** Presets filed under their region, in the order they appear in demo.ts. */
const DEMO_GROUPS: [DemoTrip['group'], DemoTrip[]][] = [...new Set(DEMO_TRIPS.map((t) => t.group))].map(
  (g) => [g, DEMO_TRIPS.filter((t) => t.group === g)],
)
import { tzAbbrev } from '../engine/schedule'
import Icon from './Icons'
import PlaceInput from './PlaceInput'
import FriendEditor from './FriendEditor'

interface Props {
  dev: boolean
  provider: RoutingProvider
  origin: Place | null
  setOrigin: (p: Place | null) => void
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
  friends: Friend[]
  setFriends: (f: Friend[]) => void
  /** Destination timezone once resolved; null = falling back to the device zone. */
  tripTz: string | null
  deviceTz: string
  busy: boolean
  error: string | null
  onSubmit: () => void
  onDemo: (trip: DemoTrip) => void
}

export default function TripForm(p: Props) {
  return (
    <div>
      <section className="section">
        <div className="section-head">
          <h2>The run</h2>
          <span className="hint">where you start, where everyone's headed</span>
        </div>
        <div className="grid-2">
          <PlaceInput
            label="You start from"
            placeholder="Your driveway…"
            value={p.origin}
            onChange={p.setOrigin}
            provider={p.provider}
          />
          <PlaceInput
            label="Everyone's headed to"
            placeholder="The trailhead, the game, the airport…"
            value={p.destination}
            onChange={p.setDestination}
            provider={p.provider}
          />
        </div>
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
                ? ' — add the Time Zone API to your key for destination-local times'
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
          <h2>The crew</h2>
          <span className="hint">up to three riders</span>
        </div>
        <FriendEditor friends={p.friends} onChange={p.setFriends} provider={p.provider} />
      </section>

      <button type="button" className="btn-primary" disabled={p.busy} onClick={p.onSubmit}>
        {p.busy ? 'PLANNING…' : 'CALL SHOTGUN'}
      </button>
      {p.error && <div className="error-strip">{p.error}</div>}
      {p.dev && (
      <div className="form-foot">
        {DEMO_GROUPS.map(([group, trips]) => (
          <div className="demo-group" key={group}>
            <span className="demo-group-name">{group}</span>
            {trips.map((t) => (
              <button key={t.label} type="button" className="link-btn" onClick={() => p.onDemo(t)}>
                {t.label}
              </button>
            ))}
          </div>
        ))}
      </div>
      )}
    </div>
  )
}
