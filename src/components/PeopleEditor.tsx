import type { RoutingProvider } from '../providers/RoutingProvider'
import { makePerson, type Person } from '../people'
import PersonCard from './PersonCard'
import Icon from './Icons'

export const FRIEND_COLORS = ['#6fb2ef', '#ff5c7a', '#35d0a5']

/** A rider's colour, by their place among the riders — the same order the results use. */
export function friendColor(index: number): string {
  return FRIEND_COLORS[index % FRIEND_COLORS.length]
}

/** The driver plus the rider cap, which stays at three until seats are enforced. */
export const MAX_PEOPLE = 4

/** The driver's card wears the route's colour; riders keep theirs from the results. */
export function cardColor(people: { id: string }[], id: string, driverId: string | undefined): string {
  if (id === driverId) return 'var(--amber)'
  return friendColor(people.filter((p) => p.id !== driverId).findIndex((p) => p.id === id))
}

interface DriverPickProps {
  people: Person[]
  driverId: string | undefined
  /** Whose card reads "Me" in the choice. */
  meId?: string
  onDriver: (id: string) => void
}

/** "Who's driving?" — asked outright, among whoever can drive. */
export function DriverPick({ people, driverId, meId, onDriver }: DriverPickProps) {
  const drivers = people.filter((p) => p.canDrive)
  return (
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
              {p.id === meId ? 'Me' : p.name || 'them'}
            </button>
          ))}
        </div>
      ) : (
        <span className="driver-pick-none">nobody yet — tick “can drive” on whoever has a car</span>
      )}
    </div>
  )
}

interface Props {
  people: Person[]
  driverId: string
  onChange: (people: Person[]) => void
  onDriver: (id: string) => void
  provider: RoutingProvider
}

/**
 * Everyone coming, you first, and an explicit answer to who drives. The old
 * form had a single "You start from" field that silently meant "you're
 * driving", and the first friends to use it couldn't tell who the driver was.
 */
export default function PeopleEditor({ people, driverId, onChange, onDriver, provider }: Props) {
  return (
    <div>
      {people.map((p, i) => (
        <PersonCard
          key={p.id}
          person={p}
          you={i === 0}
          driving={p.id === driverId}
          color={cardColor(people, p.id, driverId)}
          onChange={(patch) => onChange(people.map((x) => (x.id === p.id ? { ...x, ...patch } : x)))}
          onRemove={i === 0 ? undefined : () => onChange(people.filter((x) => x.id !== p.id))}
          provider={provider}
        />
      ))}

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

      <DriverPick people={people} driverId={driverId} meId={people[0]?.id} onDriver={onDriver} />
    </div>
  )
}
