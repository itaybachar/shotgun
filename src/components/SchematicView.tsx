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
      <rect x="24" y="52" width="552" height="28" rx="14" fill="#26211c" stroke="#3b332c" />
      <line
        x1="44"
        y1="66"
        x2="556"
        y2="66"
        stroke="#f5b942"
        strokeWidth="2.5"
        strokeDasharray="14 12"
        opacity="0.6"
      />
      <circle cx="44" cy="66" r="9" fill="#f5b942" stroke="#131110" strokeWidth="2" />
      <text x="44" y="106" textAnchor="start" fill="#a99c89" fontSize="11" fontFamily="Overpass Mono">
        {originName}
      </text>
      <text x="556" y="40" textAnchor="end" fontSize="15">
        🏁
      </text>
      <text x="556" y="106" textAnchor="end" fill="#a99c89" fontSize="11" fontFamily="Overpass Mono">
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
