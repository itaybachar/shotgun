import type { Friend } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import PlaceInput from './PlaceInput'
import Icon, { type IconName } from './Icons'

export const FRIEND_COLORS = ['#6fb2ef', '#ff5c7a', '#35d0a5']

export function friendColor(index: number): string {
  return FRIEND_COLORS[index % FRIEND_COLORS.length]
}

let friendCounter = 0
export function makeFriend(name: string): Friend {
  return {
    id: `friend-${Date.now()}-${friendCounter++}`,
    name,
    place: null,
    modes: { drive: true, transit: true, taxi: true },
  }
}

const MODE_LABELS: { key: keyof Friend['modes']; label: string; icon: IconName }[] = [
  { key: 'drive', label: 'can drive', icon: 'car' },
  { key: 'transit', label: 'transit ok', icon: 'bus' },
  { key: 'taxi', label: 'taxi ok', icon: 'cab' },
]

interface Props {
  friends: Friend[]
  onChange: (friends: Friend[]) => void
  provider: RoutingProvider
}

export default function FriendEditor({ friends, onChange, provider }: Props) {
  const update = (id: string, patch: Partial<Friend>) =>
    onChange(friends.map((f) => (f.id === id ? { ...f, ...patch } : f)))

  return (
    <div>
      {friends.map((f, i) => (
        <div className="friend-block" key={f.id}>
          <div className="friend-head">
            <span className="friend-bar" style={{ background: friendColor(i) }} />
            <input
              type="text"
              value={f.name}
              placeholder="Name"
              onChange={(e) => update(f.id, { name: e.target.value })}
            />
            {friends.length > 1 && (
              <button
                type="button"
                className="friend-remove"
                aria-label={`Remove ${f.name}`}
                onClick={() => onChange(friends.filter((x) => x.id !== f.id))}
              >
                <Icon name="close" size={17} />
              </button>
            )}
          </div>

          <PlaceInput
            label="Starting from"
            placeholder="Where do they start?"
            value={f.place}
            onChange={(place) => update(f.id, { place })}
            provider={provider}
          />

          <div className="mode-pills">
            {MODE_LABELS.map(({ key, label, icon }) => (
              <span
                key={key}
                role="checkbox"
                aria-checked={f.modes[key]}
                aria-label={label}
                tabIndex={0}
                className={`mode-pill ${f.modes[key] ? 'on' : ''}`}
                onClick={() => update(f.id, { modes: { ...f.modes, [key]: !f.modes[key] } })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    update(f.id, { modes: { ...f.modes, [key]: !f.modes[key] } })
                  }
                }}
              >
                <Icon name={icon} size={15} />
                {label}
              </span>
            ))}
          </div>

          <div className="field load-field">
            <label htmlFor={`load-${f.id}`}>Loading time (min)</label>
            <input
              id={`load-${f.id}`}
              type="number"
              min="0"
              step="1"
              placeholder="trip default"
              value={f.loadMin ?? ''}
              onChange={(e) => {
                const v = e.target.value
                update(f.id, { loadMin: v === '' ? undefined : Math.max(0, parseInt(v, 10) || 0) })
              }}
            />
          </div>

          {f.relay ? (
            <div className="relay-box">
              <div className="friend-head">
                <Icon name="relay" size={17} />
                <input
                  type="text"
                  value={f.relay.name}
                  placeholder="Relay driver's name"
                  onChange={(e) =>
                    update(f.id, {
                      relay: { ...(f.relay as NonNullable<Friend['relay']>), name: e.target.value },
                    })
                  }
                />
                <button
                  type="button"
                  className="friend-remove"
                  aria-label="Remove relay driver"
                  onClick={() => update(f.id, { relay: undefined })}
                >
                  <Icon name="close" size={17} />
                </button>
              </div>
              <PlaceInput
                label="Relay driver starts from"
                placeholder="Their place, nearer the destination…"
                value={f.relay.place}
                onChange={(place) =>
                  update(f.id, {
                    relay: { ...(f.relay as NonNullable<Friend['relay']>), place },
                  })
                }
                provider={provider}
              />
            </div>
          ) : (
            <button
              type="button"
              className="link-btn"
              onClick={() => update(f.id, { relay: { name: 'Relay', place: null } })}
            >
              <Icon name="relay" size={15} />
              add a relay driver — someone who could grab {f.name || 'them'} near the destination
            </button>
          )}
        </div>
      ))}

      {friends.length < 3 && (
        <button
          type="button"
          className="add-friend"
          onClick={() => onChange([...friends, makeFriend(`Friend ${friends.length + 1}`)])}
        >
          <Icon name="plus" size={16} />
          call another rider
        </button>
      )}
    </div>
  )
}
