import type { Friend, TravelOption } from '../types'
import { friendColor } from './FriendEditor'

interface Props {
  originName: string
  destName: string
  friends: Friend[]
  selectedOptions: TravelOption[]
}

/** Mock mode has no Google Map to draw on, so show the route as a stylized road. */
export default function SchematicView({ originName, destName, friends, selectedOptions }: Props) {
  const pins = selectedOptions
    .filter((o) => o.meetingPoint && o.meetFraction != null)
    .map((o) => {
      const idx = friends.findIndex((f) => f.id === o.friendId)
      return {
        x: 44 + (o.meetFraction as number) * 512,
        color: friendColor(idx),
        initial: (friends[idx]?.name.charAt(0) ?? '?').toUpperCase(),
        key: o.id,
      }
    })

  return (
    <svg className="schematic" viewBox="0 0 600 132" role="img" aria-label="Route schematic">
      <rect x="24" y="56" width="552" height="20" fill="#23272e" />
      <line x1="44" y1="66" x2="556" y2="66" stroke="#ffb020" strokeWidth="7" />
      <circle cx="44" cy="66" r="9" fill="#0b0c0e" stroke="#ffb020" strokeWidth="5" />
      <text x="44" y="104" textAnchor="start" fill="#8b8577" fontSize="11" fontFamily="Overpass">
        {originName}
      </text>
      {/* destination: a drawn flag, not an emoji */}
      <g stroke="#ece7dc" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M556 78V44" />
        <path d="M556 46h13l-3 4.2 3 4.2h-13" />
      </g>
      <text x="556" y="104" textAnchor="end" fill="#8b8577" fontSize="11" fontFamily="Overpass">
        {destName}
      </text>
      {pins.map((p) => (
        <g key={p.key}>
          <circle cx={p.x} cy="66" r="10" fill={p.color} stroke="#131110" strokeWidth="2" />
          <text
            x={p.x}
            y="70.5"
            textAnchor="middle"
            fill="#131110"
            fontSize="11"
            fontWeight="700"
            fontFamily="Overpass Mono"
          >
            {p.initial}
          </text>
        </g>
      ))}
    </svg>
  )
}
