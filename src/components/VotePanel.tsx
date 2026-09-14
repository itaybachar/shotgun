import type { TravelOption } from '../types'
import { matchesDecision, type VoteChoice } from '../engine/rebuild'
import type { RelayedOptions } from '../carpool'
import OptionCard from './OptionCard'
import Icon from './Icons'

interface Props {
  /** The rider's own ways there. */
  options: RelayedOptions
  friendName: string
  organizerName: string
  /** Who drives, when it isn't the reader — see voice.ts. */
  driverName?: string
  /** Their vote so far. */
  vote?: VoteChoice
  saving: boolean
  onVote: (out: TravelOption) => void
  onWithdraw: () => void
  onClose: () => void
}

/**
 * A rider's say in how they travel: their own ways there, ranked as the engine
 * ranks them, with BEST still marking its pick; tapping one votes for it. The
 * way home isn't voted on — it follows the way there.
 */
export default function VotePanel(p: Props) {
  const voted = p.vote?.out ? p.options.out.find((o) => matchesDecision(o, p.vote!.out!)) : undefined
  const best = p.options.out.find((o) => !o.noSeatReason)

  return (
    <div className="plan-mine vote-panel">
      <div className="section-head">
        <h3>How do you want to get there?</h3>
        <button type="button" className="link-btn" onClick={p.onClose}>
          done
        </button>
      </div>
      <p className="person-line">Tap the way that suits you — {p.organizerName} makes the final call.</p>

      <div className="line">
        {p.options.out.map((o) => (
          <OptionCard
            key={o.id}
            option={o}
            friendName={p.friendName}
            driverName={p.driverName}
            direction="outbound"
            selected={voted?.id === o.id}
            recommended={best?.id === o.id}
            voted={voted?.id === o.id}
            onSelect={() => {
              if (!p.saving) p.onVote(o)
            }}
          />
        ))}
      </div>

      {p.vote && (
        <button type="button" className="link-btn" disabled={p.saving} onClick={p.onWithdraw}>
          <Icon name="close" size={14} />
          take my vote back
        </button>
      )}
    </div>
  )
}
