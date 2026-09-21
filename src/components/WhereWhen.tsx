import { useEffect, useState } from 'react'
import type { Place } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { deviceTimeZone, todayStr, tzAbbrev } from '../engine/schedule'
import { resolveTripTimeZone } from '../engine/timezone'
import Icon from './Icons'
import PlaceInput from './PlaceInput'

/**
 * The destination's own clock, which every trip time is written in. Null until
 * it's known, and when it can't be — callers fall back to this device's zone.
 */
export function useTripTimeZone(destination: Place | null, provider: RoutingProvider): string | null {
  const [tz, setTz] = useState<string | null>(null)
  useEffect(() => {
    if (!destination) {
      setTz(null)
      return
    }
    let cancelled = false
    void resolveTripTimeZone(destination.location, deviceTimeZone(), () =>
      provider.timeZoneAt(destination.location, new Date()),
    )
      .then((zone) => !cancelled && setTz(zone))
      .catch(() => !cancelled && setTz(null))
    return () => {
      cancelled = true
    }
  }, [destination, provider])
  return tz
}

export interface WhereWhenProps {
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
  /** Destination timezone once resolved; null = falling back to the device zone. */
  tripTz: string | null
  deviceTz: string
}

/**
 * Where everyone's headed and when to be there. The planner's form fills these
 * in for a new trip, and a trip's own page edits them in place — the same
 * fields either way, so a trip reads the same wherever it's changed.
 */
export default function WhereWhen(p: WhereWhenProps) {
  return (
    <>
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
          {/* A trip that's already over can't be planned and is deleted within
              days. Today is the destination's today, the same one the refusal
              on submit reads. */}
          <input
            type="date"
            value={p.eventDate}
            min={todayStr(new Date(), p.tripTz)}
            onChange={(e) => p.setEventDate(e.target.value)}
          />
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
            times in <b>{p.tripTz.replace('_', ' ')}</b> ({tzAbbrev(p.tripTz, new Date())}) — local time at
            the destination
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
    </>
  )
}
