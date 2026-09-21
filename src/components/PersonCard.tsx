import { useState } from 'react'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { DEFAULT_SEATS, type Person } from '../people'

const MIN_SEATS = 1
const MAX_SEATS = 8
import PlaceInput from './PlaceInput'
import Icon, { type IconName } from './Icons'

function Pill(p: { on: boolean; icon: IconName; label: string; onToggle: () => void }) {
  return (
    <span
      role="checkbox"
      aria-checked={p.on}
      tabIndex={0}
      className={`mode-pill ${p.on ? 'on' : ''}`}
      onClick={p.onToggle}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          p.onToggle()
        }
      }}
    >
      <Icon name={p.icon} size={15} />
      {p.label}
    </span>
  )
}

interface Props {
  person: Person
  /** Written to "you": the organizer's own card, or the one you're joining with. */
  you: boolean
  driving?: boolean
  color: string
  onChange: (patch: Partial<Person>) => void
  /** Absent when the card can't be removed from here. */
  onRemove?: () => void
  provider: RoutingProvider
}

/**
 * One person: name, where they leave from, and all three ways they'll travel,
 * on the card itself — what it says about someone shouldn't need opening.
 * Only loading time folds away under "more", and only until it's set.
 */
export default function PersonCard({ person: p, you, driving, color, onChange, onRemove, provider }: Props) {
  const [expanded, setExpanded] = useState<boolean | null>(null)
  const open = expanded ?? p.loadMin != null

  // Seats is held as text while it has focus, so typing "12" shows 12 rather
  // than snapping to 8 on the first keystroke and leaving no way back but
  // selecting the field. It settles into range on blur, and the steppers can
  // only ever produce a number that is already in range.
  const [typing, setTyping] = useState<string | null>(null)
  const seatsText = typing ?? String(p.seats)
  const setSeatsText = (v: string) => setTyping(v)
  const clamp = (n: number) => Math.min(MAX_SEATS, Math.max(MIN_SEATS, n))
  const commitSeats = () => {
    const n = parseInt(seatsText, 10)
    onChange({ seats: clamp(Number.isNaN(n) ? p.seats : n) })
    setTyping(null)
  }
  const stepSeats = (by: number) => {
    setTyping(null)
    onChange({ seats: clamp(p.seats + by) })
  }

  return (
    <div className="friend-block">
      <div className="friend-head">
        <span className="friend-bar" style={{ background: color }} />
        <input
          type="text"
          value={p.name}
          maxLength={40}
          placeholder={you ? 'Your name' : 'Name'}
          aria-label={you ? 'Your name' : 'Their name'}
          onChange={(e) => onChange({ name: e.target.value })}
        />
        {driving && <span className="driving-tag">DRIVING</span>}
        {onRemove && (
          <button
            type="button"
            className="friend-remove"
            aria-label={`Remove ${p.name || 'this person'}`}
            onClick={onRemove}
          >
            <Icon name="close" size={17} />
          </button>
        )}
      </div>

      <PlaceInput
        label={you ? "You're leaving from" : 'Leaving from'}
        placeholder={you ? 'Your driveway…' : 'Where do they start?'}
        value={p.start}
        onChange={(start) => onChange({ start, startFetchedAt: start ? Date.now() : undefined })}
        provider={provider}
      />

      <div className="mode-pills">
        <Pill
          on={p.canDrive}
          icon="car"
          label={you ? 'I can drive' : 'can drive'}
          onToggle={() => onChange({ canDrive: !p.canDrive, seats: p.canDrive ? 0 : p.seats || DEFAULT_SEATS })}
        />
        <Pill
          on={p.modes.transit}
          icon="bus"
          label="transit ok"
          onToggle={() => onChange({ modes: { ...p.modes, transit: !p.modes.transit } })}
        />
        <Pill
          on={p.modes.taxi}
          icon="cab"
          label="cab ok"
          onToggle={() => onChange({ modes: { ...p.modes, taxi: !p.modes.taxi } })}
        />
        <button
          type="button"
          className={`more-toggle ${open ? 'open' : ''}`}
          aria-expanded={open}
          onClick={() => setExpanded(!open)}
        >
          <Icon name="chevron" size={13} />
          more
        </button>
      </div>

      {/* Its own line under the pill that turns it on: inline it crowded the
          row and wrapped badly on a phone. */}
      {p.canDrive && (
        <div className="seats-row">
          <span className="seats-box">
            <input
              type="number"
              inputMode="numeric"
              min={MIN_SEATS}
              max={MAX_SEATS}
              value={seatsText}
              aria-label={`Passenger seats in ${you ? 'your' : 'their'} car`}
              onChange={(e) => setSeatsText(e.target.value)}
              onBlur={commitSeats}
            />
            {/* Inside the field, where the browser's own spinner sits. */}
            <span className="seats-step">
              <button
                type="button"
                tabIndex={-1}
                aria-label="One more seat"
                disabled={p.seats >= MAX_SEATS}
                onClick={() => stepSeats(1)}
              >
                <Icon name="chevron" size={10} />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="One fewer seat"
                disabled={p.seats <= MIN_SEATS}
                onClick={() => stepSeats(-1)}
              >
                <Icon name="chevron" size={10} />
              </button>
            </span>
          </span>
          <span className="seats-word">seats</span>
        </div>
      )}

      {open && (
        <div className="person-more">
          <div className="field load-field">
            <label htmlFor={`load-${p.id}`}>Loading time (min)</label>
            <input
              id={`load-${p.id}`}
                type="number"
              min="0"
              step="1"
              placeholder="trip default"
              value={p.loadMin ?? ''}
              onChange={(e) => {
                const v = e.target.value
                onChange({ loadMin: v === '' ? undefined : Math.min(120, Math.max(0, parseInt(v, 10) || 0)) })
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
