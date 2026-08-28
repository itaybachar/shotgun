import type { Direction, TravelOption } from '../types'
import { fmtDur, fmtUSD } from '../engine/schedule'
import Icon, { vehicleIcon, type IconName } from './Icons'

const KIND_ICON: Record<TravelOption['kind'], IconName> = {
  direct: 'car',
  'meet-driver': 'home',
  'meet-drive': 'park',
  'meet-transit': 'bus',
  'meet-taxi': 'cab',
  'full-transit': 'train',
  relay: 'relay',
}

const COST_LABEL: Partial<Record<TravelOption['kind'], string>> = {
  'meet-drive': 'THEIR FUEL',
  'meet-taxi': 'CAB',
  'meet-driver': 'THEIR TRIP',
  direct: 'TOLLS',
}

interface Props {
  option: TravelOption
  friendName: string
  direction: Direction
  selected: boolean
  recommended: boolean
  onSelect: () => void
}

/** One option, drawn as a station hanging off the route line. */
export default function OptionCard({
  option: o,
  friendName,
  direction,
  selected,
  recommended,
  onSelect,
}: Props) {
  return (
    <button
      type="button"
      className={`station station--${o.kind} ${selected ? 'selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <span className="station-name">
        <Icon name={KIND_ICON[o.kind]} size={19} />
        {o.title}
        {selected && <span className="pick-tag">PICKED</span>}
        {recommended && !selected && <span className="best-tag">BEST</span>}
      </span>

      {o.meetingPoint && o.kind !== 'direct' && (
        <span className="station-where">
          <Icon name="pin" size={14} />
          {/* don't echo the name when the address already opens with it */}
          {o.meetingPoint.address?.startsWith(o.meetingPoint.name)
            ? o.meetingPoint.address
            : o.meetingPoint.name +
              (o.meetingPoint.address ? ` · ${o.meetingPoint.address}` : '')}
        </span>
      )}

      <span className="figs">
        <span className={`fig ${o.driverAddedMin === 0 ? 'zero' : ''}`}>
          YOU +{fmtDur(o.driverAddedMin).toUpperCase()}
        </span>
        {o.relayName != null && o.relayAddedMin != null && (
          <span className="fig">
            {o.relayName.toUpperCase()} +{fmtDur(o.relayAddedMin).toUpperCase()}
          </span>
        )}
        <span className="fig">
          {friendName.toUpperCase()}{' '}
          {o.friendMin === 0 ? 'NOTHING' : fmtDur(o.friendMin).toUpperCase()}
        </span>
        {o.waitMin >= 5 && <span className="fig wait">WAIT {fmtDur(o.waitMin).toUpperCase()}</span>}
        {o.costUSD != null && o.costUSD > 0 && (
          <span className="fig cost">
            {fmtUSD(o.costUSD)} {COST_LABEL[o.kind] ?? 'COST'}
          </span>
        )}
        {o.doorToShowMin != null && o.doorToShowMin > 0 && (
          <span className="fig soft">
            {direction === 'outbound' ? 'DOOR–SHOW' : 'SHOW–HOME'}{' '}
            {fmtDur(o.doorToShowMin).toUpperCase()}
          </span>
        )}
      </span>

      {o.transitSteps && o.transitSteps.length > 0 && (
        <span className="legs">
          {o.transitSteps.map((s, i) =>
            s.kind === 'transit' ? (
              <span className="leg" key={i}>
                <Icon name={vehicleIcon(s.vehicle)} size={14} />
                {s.lineName}
                {s.arriveStop ? ` → ${s.arriveStop}` : ''}
              </span>
            ) : (
              <span className="leg-walk" key={i}>
                <Icon name="walk" size={13} />
                {Math.round(s.durationMin)}m
              </span>
            ),
          )}
        </span>
      )}

      <span className="station-reason">{o.reason}</span>

      {o.warnings.map((w, i) => (
        <span className="station-warn" key={i}>
          <Icon name="warn" size={13} />
          {w}
        </span>
      ))}
    </button>
  )
}
