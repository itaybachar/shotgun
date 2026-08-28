import type { Direction, TravelOption } from '../types'
import { fmtDur, fmtUSD } from '../engine/schedule'

const KIND_ICON: Record<TravelOption['kind'], string> = {
  direct: '🚗',
  'meet-driver': '🏠',
  'meet-drive': '🅿️',
  'meet-transit': '🚌',
  'meet-taxi': '🚕',
  'full-transit': '🚆',
  relay: '🤝',
}

const VEHICLE_ICON: Record<string, string> = {
  BUS: '🚌',
  INTERCITY_BUS: '🚌',
  TROLLEYBUS: '🚌',
  SUBWAY: '🚇',
  METRO_RAIL: '🚇',
  TRAM: '🚊',
  COMMUTER_TRAIN: '🚆',
  HEAVY_RAIL: '🚆',
  RAIL: '🚆',
  HIGH_SPEED_TRAIN: '🚄',
  FERRY: '⛴️',
}

const COST_LABEL: Partial<Record<TravelOption['kind'], string>> = {
  'meet-drive': 'their gas',
  'meet-taxi': 'cab',
  'meet-driver': 'their trip',
  direct: 'tolls',
}

interface Props {
  option: TravelOption
  friendName: string
  direction: Direction
  selected: boolean
  recommended: boolean
  onSelect: () => void
}

export default function OptionCard({
  option,
  friendName,
  direction,
  selected,
  recommended,
  onSelect,
}: Props) {
  const o = option
  return (
    <button
      type="button"
      className={`opt opt--${o.kind} ${selected ? 'selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <div className="opt-top">
        <span className="opt-icon">{KIND_ICON[o.kind]}</span>
        <span className="opt-title">{o.title}</span>
        {o.meetingPoint && o.kind !== 'direct' && (
          <span className="opt-place" title={o.meetingPoint.address}>
            📍 {o.meetingPoint.name}
          </span>
        )}
        {recommended && <span className="best-badge">BEST</span>}
      </div>
      {o.meetingPoint?.address && o.kind !== 'direct' && (
        <div className="opt-address">{o.meetingPoint.address}</div>
      )}
      <div className="opt-stats">
        <span className="stat">
          YOU <b>+{fmtDur(o.driverAddedMin)}</b>
        </span>
        {o.relayName != null && o.relayAddedMin != null && (
          <span className="stat">
            {o.relayName.toUpperCase()} <b>+{fmtDur(o.relayAddedMin)}</b>
          </span>
        )}
        <span className="stat">
          {friendName.toUpperCase()} <b>{o.friendMin === 0 ? 'NO EFFORT' : fmtDur(o.friendMin)}</b>
        </span>
        {o.waitMin >= 5 && <span className="stat wait">WAIT ~{fmtDur(o.waitMin)}</span>}
        {o.costUSD != null && o.costUSD > 0 && (
          <span className="stat cost">
            ≈ <b>{fmtUSD(o.costUSD)}</b> {COST_LABEL[o.kind] ?? 'cost'}
          </span>
        )}
        {o.doorToShowMin != null && o.doorToShowMin > 0 && (
          <span className="stat">
            {direction === 'outbound' ? 'DOOR→SHOW' : 'SHOW→HOME'} {fmtDur(o.doorToShowMin)}
          </span>
        )}
      </div>
      {o.transitSteps && o.transitSteps.length > 0 && (
        <div className="transit-line">
          {o.transitSteps.map((s, i) =>
            s.kind === 'transit' ? (
              <span className="line-badge" key={i}>
                {VEHICLE_ICON[s.vehicle ?? ''] ?? '🚌'} {s.lineName}
                {s.arriveStop ? ` → ${s.arriveStop}` : ''}
              </span>
            ) : (
              <span className="walk-badge" key={i}>
                🚶 {Math.round(s.durationMin)}m
              </span>
            ),
          )}
        </div>
      )}
      <p className="opt-reason">{o.reason}</p>
      {o.warnings.map((w, i) => (
        <p className="opt-warning" key={i}>
          ⚠ {w}
        </p>
      ))}
    </button>
  )
}
