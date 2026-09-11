import { useState } from 'react'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { DEFAULT_SEATS, type Person } from '../people'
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
 * One person: name, where they leave from, whether they have a car and how
 * many seats. Transit, cab and loading time fold away under "more" unless one
 * of them is switched off — something turned off shouldn't be hidden.
 */
export default function PersonCard({ person: p, you, driving, color, onChange, onRemove, provider }: Props) {
  const [expanded, setExpanded] = useState<boolean | null>(null)
  const open = expanded ?? (!p.modes.transit || !p.modes.taxi || p.loadMin != null)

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
        {p.canDrive && (
          <label className="seats-field">
            <input
              type="number"
              min="1"
              max="8"
              value={p.seats}
              aria-label={`Passenger seats in ${you ? 'your' : 'their'} car`}
              onChange={(e) => onChange({ seats: Math.min(8, Math.max(1, parseInt(e.target.value, 10) || 1)) })}
            />
            <span>seats</span>
          </label>
        )}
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

      {open && (
        <div className="person-more">
          <div className="mode-pills">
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
          </div>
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
