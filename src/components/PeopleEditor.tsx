import { useState } from 'react'
import type { RoutingProvider } from '../providers/RoutingProvider'
import { DEFAULT_SEATS, makePerson, type Person } from '../people'
import PlaceInput from './PlaceInput'
import Icon, { type IconName } from './Icons'

export const FRIEND_COLORS = ['#6fb2ef', '#ff5c7a', '#35d0a5']

/** A rider's colour, by their place among the riders — the same order the results use. */
export function friendColor(index: number): string {
  return FRIEND_COLORS[index % FRIEND_COLORS.length]
}

/** The driver plus the rider cap, which stays at three until seats are enforced. */
export const MAX_PEOPLE = 4

interface Props {
  people: Person[]
  driverId: string
  onChange: (people: Person[]) => void
  onDriver: (id: string) => void
  provider: RoutingProvider
}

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

/**
 * Everyone coming, you first, and an explicit answer to who drives. The old
 * form had a single "You start from" field that silently meant "you're
 * driving", and the first friends to use it couldn't tell who the driver was.
 */
export default function PeopleEditor({ people, driverId, onChange, onDriver, provider }: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const update = (id: string, patch: Partial<Person>) =>
    onChange(people.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const drivers = people.filter((p) => p.canDrive)
  const riderIndex = (id: string) => people.filter((p) => p.id !== driverId).findIndex((p) => p.id === id)

  return (
    <div>
      {people.map((p, i) => {
        const you = i === 0
        const driving = p.id === driverId
        // Anything switched off stays in view; the defaults fold away.
        const open = expanded[p.id] ?? (!p.modes.transit || !p.modes.taxi || p.loadMin != null)
        return (
          <div className="friend-block" key={p.id}>
            <div className="friend-head">
              <span
                className="friend-bar"
                style={{ background: driving ? 'var(--amber)' : friendColor(riderIndex(p.id)) }}
              />
              <input
                type="text"
                value={p.name}
                placeholder={you ? 'Your name' : 'Name'}
                aria-label={you ? 'Your name' : 'Their name'}
                onChange={(e) => update(p.id, { name: e.target.value })}
              />
              {driving && <span className="driving-tag">DRIVING</span>}
              {!you && (
                <button
                  type="button"
                  className="friend-remove"
                  aria-label={`Remove ${p.name || 'this person'}`}
                  onClick={() => onChange(people.filter((x) => x.id !== p.id))}
                >
                  <Icon name="close" size={17} />
                </button>
              )}
            </div>

            <PlaceInput
              label={you ? "You're leaving from" : 'Leaving from'}
              placeholder={you ? 'Your driveway…' : 'Where do they start?'}
              value={p.start}
              onChange={(start) => update(p.id, { start, startFetchedAt: start ? Date.now() : undefined })}
              provider={provider}
            />

            <div className="mode-pills">
              <Pill
                on={p.canDrive}
                icon="car"
                label={you ? 'I can drive' : 'can drive'}
                onToggle={() =>
                  update(p.id, { canDrive: !p.canDrive, seats: p.canDrive ? 0 : p.seats || DEFAULT_SEATS })
                }
              />
              {p.canDrive && (
                <label className="seats-field">
                  <input
                    type="number"
                    min="1"
                    max="8"
                    value={p.seats}
                    aria-label={`Passenger seats in ${you ? 'your' : 'their'} car`}
                    onChange={(e) => update(p.id, { seats: Math.min(8, Math.max(1, parseInt(e.target.value, 10) || 1)) })}
                  />
                  <span>seats</span>
                </label>
              )}
              <button
                type="button"
                className={`more-toggle ${open ? 'open' : ''}`}
                aria-expanded={open}
                onClick={() => setExpanded((x) => ({ ...x, [p.id]: !open }))}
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
                    onToggle={() => update(p.id, { modes: { ...p.modes, transit: !p.modes.transit } })}
                  />
                  <Pill
                    on={p.modes.taxi}
                    icon="cab"
                    label="cab ok"
                    onToggle={() => update(p.id, { modes: { ...p.modes, taxi: !p.modes.taxi } })}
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
                      update(p.id, { loadMin: v === '' ? undefined : Math.max(0, parseInt(v, 10) || 0) })
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )
      })}

      {people.length < MAX_PEOPLE && (
        <button
          type="button"
          className="add-friend"
          onClick={() => onChange([...people, makePerson(`Friend ${people.length}`)])}
        >
          <Icon name="plus" size={16} />
          add someone
        </button>
      )}

      <div className="driver-pick">
        <span className="driver-pick-lab">Who's driving?</span>
        {drivers.length ? (
          <div className="seg" role="radiogroup" aria-label="Who's driving?">
            {drivers.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === driverId}
                className={p.id === driverId ? 'on' : ''}
                onClick={() => onDriver(p.id)}
              >
                {p.id === people[0].id ? 'Me' : p.name || 'them'}
              </button>
            ))}
          </div>
        ) : (
          <span className="driver-pick-none">nobody yet — tick “can drive” on whoever has a car</span>
        )}
      </div>
    </div>
  )
}
