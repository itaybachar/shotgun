import type { RoutingProvider } from '../providers/RoutingProvider'
import { makePerson, type Person } from '../people'
import PersonCard from './PersonCard'
import Icon from './Icons'

/**
 * One per rider a full car can hold, so no two on a map line ever share a
 * colour. Amber is the driver's and stays out of the list.
 */
export const FRIEND_COLORS = [
  '#6fb2ef',
  '#ff5c7a',
  '#35d0a5',
  '#b18cff',
  '#4ddbe8',
  '#e879f9',
  '#a3e635',
]

/** A rider's colour, by their place among the riders — the same order the results use. */
export function friendColor(index: number): string {
  return FRIEND_COLORS[index % FRIEND_COLORS.length]
}

/**
 * The driver plus seven — the most any car's seat count allows. What actually
 * limits who rides is the driver's seats (engine/seats.ts); this only stops a
 * list growing past what one car could ever hold.
 */
export const MAX_PEOPLE = 8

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
  /** Let Shotgun decide, when there's more than one person who could. */
  auto?: boolean
  onAuto?: () => void
}

/**
 * "Who's driving?" — asked outright, among whoever can drive. With two or more
 * of them the question can be handed back: Shotgun weighs every candidate and
 * names one when the plan runs. Picking a person pins them instead.
 */
export function DriverPick({ people, driverId, meId, onDriver, auto, onAuto }: DriverPickProps) {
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
              aria-checked={!auto && p.id === driverId}
              className={!auto && p.id === driverId ? 'on' : ''}
              onClick={() => onDriver(p.id)}
            >
              {p.id === meId ? 'Me' : p.name || 'them'}
            </button>
          ))}
          {onAuto && drivers.length > 1 && (
            <button
              type="button"
              role="radio"
              aria-checked={!!auto}
              className={auto ? 'on' : ''}
              onClick={onAuto}
            >
              Figure it out for us
            </button>
          )}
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
  /** "Figure it out for us" is on — the plan will name the driver. */
  auto?: boolean
  onAuto?: () => void
}

/**
 * Everyone coming, you first, and an explicit answer to who drives. The old
 * form had a single "You start from" field that silently meant "you're
 * driving", and the first friends to use it couldn't tell who the driver was.
 */
export default function PeopleEditor({ people, driverId, onChange, onDriver, provider, auto, onAuto }: Props) {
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

      <DriverPick
        people={people}
        driverId={driverId}
        meId={people[0]?.id}
        onDriver={onDriver}
        auto={auto}
        onAuto={onAuto}
      />
    </div>
  )
}
