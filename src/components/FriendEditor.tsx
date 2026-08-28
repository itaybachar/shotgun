import type { Friend } from '../types'
import type { RoutingProvider } from '../providers/RoutingProvider'
import PlaceInput from './PlaceInput'

export const FRIEND_COLORS = ['#7fb3e3', '#e39ec1', '#58b183']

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

const MODE_LABELS: { key: keyof Friend['modes']; label: string }[] = [
  { key: 'drive', label: '🚙 can drive' },
  { key: 'transit', label: '🚌 transit ok' },
  { key: 'taxi', label: '🚕 taxi ok' },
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
        <div className="friend-card" key={f.id}>
          <div className="friend-head">
            <span className="friend-dot" style={{ background: friendColor(i) }} />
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
                ✕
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
            {MODE_LABELS.map(({ key, label }) => (
              <span
                key={key}
                role="checkbox"
                aria-checked={f.modes[key]}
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
                {label}
              </span>
            ))}
          </div>
          {f.relay ? (
            <div className="relay-box">
              <div className="friend-head" style={{ marginBottom: 8 }}>
                <span>🤝</span>
                <input
                  type="text"
                  value={f.relay.name}
                  placeholder="Relay driver's name"
                  onChange={(e) =>
                    update(f.id, { relay: { ...(f.relay as NonNullable<Friend['relay']>), name: e.target.value } })
                  }
                />
                <button
                  type="button"
                  className="friend-remove"
                  aria-label="Remove relay driver"
                  onClick={() => update(f.id, { relay: undefined })}
                >
                  ✕
                </button>
              </div>
              <PlaceInput
                label="Relay driver starts from"
                placeholder="Their place, nearer the venue…"
                value={f.relay.place}
                onChange={(place) =>
                  update(f.id, { relay: { ...(f.relay as NonNullable<Friend['relay']>), place } })
                }
                provider={provider}
              />
            </div>
          ) : (
            <button
              type="button"
              className="link-btn"
              style={{ marginTop: 10, padding: 0 }}
              onClick={() => update(f.id, { relay: { name: 'Relay', place: null } })}
            >
              🤝 add a relay driver — another attendee who could grab {f.name || 'them'} near the
              venue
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
          + call another rider
        </button>
      )}
    </div>
  )
}
