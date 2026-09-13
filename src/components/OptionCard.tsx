import type { Direction, ParkingInfo, TravelOption } from '../types'
import { fmtDur, fmtUSD } from '../engine/schedule'
import { voice } from '../engine/voice'
import Icon, { vehicleIcon, type IconName } from './Icons'

/**
 * What a rider needs to know before leaving a car somewhere they don't know.
 * Free beats paid where both are flagged — it's the one they'll look for.
 * Empty when Google told us nothing, which is most of the time.
 */
function parkingLabels(p: ParkingInfo | undefined): string[] {
  if (!p) return []
  const out: string[] = []
  if (p.freeLot) out.push('FREE LOT')
  else if (p.paidLot) out.push('PAID LOT')
  if (p.freeGarage) out.push('FREE GARAGE')
  else if (p.paidGarage) out.push('PAID GARAGE')
  if (p.freeStreet) out.push('FREE STREET')
  else if (p.paidStreet) out.push('PAID STREET')
  return out
}

const KIND_ICON: Record<TravelOption['kind'], IconName> = {
  direct: 'car',
  'meet-driver': 'home',
  'meet-drive': 'park',
  'meet-transit': 'bus',
  'meet-taxi': 'cab',
  'full-transit': 'train',
  'own-car': 'nav',
}

const COST_LABEL: Partial<Record<TravelOption['kind'], string>> = {
  'meet-drive': 'THEIR FUEL',
  'meet-taxi': 'CAB',
  'meet-driver': 'THEIR COST',
  'own-car': 'THEIR FUEL',
}

interface Props {
  option: TravelOption
  friendName: string
  /** Who drives, when it isn't the reader — see voice.ts. */
  driverName?: string
  direction: Direction
  selected: boolean
  recommended: boolean
  /** The rider voted for this one — shown alongside BEST, never instead of it. */
  voted?: boolean
  onSelect: () => void
}

/** One option, drawn as a station hanging off the route line. */
export default function OptionCard({
  option: o,
  friendName,
  driverName,
  direction,
  selected,
  recommended,
  voted,
  onSelect,
}: Props) {
  const parking = parkingLabels(o.meetingPoint?.parking)
  const d = voice(driverName)
  // Two different impossibilities, shown the same way: the car isn't where this
  // would need it to be, or the car is full. Both stay on the list — seeing the
  // option you can't have is how the reason lands.
  const off = o.blockedReason ?? o.noSeatReason
  return (
    <button
      type="button"
      className={`station station--${o.kind} ${selected ? 'selected' : ''} ${off ? 'blocked' : ''}`}
      onClick={onSelect}
      disabled={!!off}
      aria-pressed={selected}
    >
      <span className="station-name">
        <Icon name={KIND_ICON[o.kind]} size={19} />
        {o.title}
        {/* A voted pick is shown as the vote; the card's own highlight says it's picked. */}
        {selected && !voted && <span className="pick-tag">PICKED</span>}
        {voted && <span className="vote-tag">VOTED</span>}
        {recommended && !selected && !off && <span className="best-tag">BEST</span>}
      </span>

      {o.meetingPoint && o.kind !== 'direct' && (
        <span className="station-where">
          <Icon name="pin" size={14} />
          {/* don't echo the name when the address already opens with it */}
          <span className="where-text">
            {o.meetingPoint.address?.startsWith(o.meetingPoint.name)
              ? o.meetingPoint.address
              : o.meetingPoint.name +
                (o.meetingPoint.address ? ` · ${o.meetingPoint.address}` : '')}
          </span>
        </span>
      )}

      {parking.length > 0 && (
        <span className="station-parking">
          <Icon name="park" size={13} />
          {parking.map((label) => (
            <span className={`park-tag ${label.startsWith('FREE') ? 'free' : 'paid'}`} key={label}>
              {label}
            </span>
          ))}
        </span>
      )}

      <span className="figs">
        {/* A rebuilt card never measured its own detour; the plan's total is the real figure. */}
        {!o.rebuilt && (
          <span
            className={`fig ${o.driverAddedMin === 0 ? 'zero' : ''}`}
            title={`What collecting ${friendName} this way costs ${d.who} if they were the only stop. With several riders these overlap, so they don't add up — the plan's own "${d.whose} detour" figure is the real total.`}
          >
            {d.who.toUpperCase()} +{fmtDur(o.driverAddedMin).toUpperCase()}
          </span>
        )}
        {/* A sketch's own leg wasn't found, so it has no time to show — not a time of nothing. */}
        {!o.sketch && (
          <span className="fig">
            {friendName.toUpperCase()}{' '}
            {o.friendMin === 0 ? 'NOTHING' : fmtDur(o.friendMin).toUpperCase()}
          </span>
        )}
        {o.waitMin >= 5 && <span className="fig wait">WAIT {fmtDur(o.waitMin).toUpperCase()}</span>}
        {o.costUSD != null && o.costUSD > 0 && (
          <span className="fig cost">
            {fmtUSD(o.costUSD)} {COST_LABEL[o.kind] ?? 'COST'}
          </span>
        )}
        {o.riderTotalMin != null && o.riderTotalMin > 0 && (
          <span
            className="fig soft"
            title={
              direction === 'outbound'
                ? "Their whole trip, front door to arrival"
                : 'Their whole trip, arrival back to their front door'
            }
          >
            THEIR TOTAL {fmtDur(o.riderTotalMin).toUpperCase()}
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

      {off ? (
        <span className="station-blocked">
          <Icon name="warn" size={13} />
          {off}
        </span>
      ) : (
        <>
          <span className="station-reason">{o.reason}</span>
          {o.strandsReason && (
            <span className="station-warn strand">
              <Icon name="warn" size={13} />
              {o.strandsReason}
            </span>
          )}
        </>
      )}

      {/* on a blocked option the footnotes are noise — the reason it can't happen is the point */}
      {!off &&
        o.warnings.map((w, i) => (
          <span className="station-warn" key={i}>
            <Icon name="warn" size={13} />
            {w}
          </span>
        ))}
    </button>
  )
}
