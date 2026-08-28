import type { TimelineEvent } from '../types'
import { fmtTime } from '../engine/schedule'

const ICONS: Record<TimelineEvent['icon'], string> = {
  depart: '🚗',
  drive: '🚙',
  taxi: '🚕',
  transit: '🚌',
  pickup: '🤝',
  dropoff: '👋',
  arrive: '🏁',
}

export default function ItineraryTimeline({
  events,
  tz,
}: {
  events: TimelineEvent[]
  tz?: string | null
}) {
  return (
    <div className="timeline">
      {events.map((e, i) => (
        <div className="tl-row" key={i}>
          <span className="tl-time">{fmtTime(e.time, tz)}</span>
          <span className="tl-node">{ICONS[e.icon]}</span>
          <span className="tl-text">
            {e.who !== 'driver' && <span className="who">{e.who}</span>}
            {e.text}
          </span>
        </div>
      ))}
    </div>
  )
}
