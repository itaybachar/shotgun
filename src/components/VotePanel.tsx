import type { TravelOption } from '../types'
import { matchesDecision, type VoteChoice } from '../engine/rebuild'
import { riderCopy } from '../engine/riderCopy'
import type { RelayedOptions } from '../carpool'
import OptionCard from './OptionCard'
import Icon from './Icons'

interface Props {
  /** The rider's own ways there, once the organizer's page or this one has them. */
  options: RelayedOptions | null
  /** Still waiting to hear from the organizer's page, so no button yet. */
  asking: boolean
  /** Said when the list may be missing ways, which depends on who worked it out. */
  incompleteNote: string
  friendName: string
  organizerName: string
  driverName: string
  roundTrip: boolean
  /** Their vote so far, and the same in a few words from what's saved. */
  vote?: VoteChoice
  votePhrase?: string
  open: boolean
  onToggle: () => void
  onSeeOptions: () => void
  busy: boolean
  saving: boolean
  onVote: (out: TravelOption) => void
  onWithdraw: () => void
}

/**
 * A rider's say in how they travel: their own ways there, ranked as the engine
 * ranks them, with BEST still marking its pick; tapping one votes for it. The
 * way home isn't voted on — it follows the way there. It stays open until they
 * vote, then folds to a line saying what they voted for.
 */
export default function VotePanel(p: Props) {
  const list = p.options?.out ?? []
  const voted = p.vote?.out ? list.find((o) => matchesDecision(o, p.vote!.out!)) : undefined
  const best = list.find((o) => !o.noSeatReason)
  const title = p.votePhrase
    ? `You voted: ${p.votePhrase}${p.roundTrip ? ' — home the same way' : ''}`
    : 'How do you want to get there?'
  const trip = { driver: p.driverName, roundTrip: p.roundTrip }
  // Shown whether or not the options are loaded: after a reload a rider has
  // their vote back from the carpool but no options, and fetching those to
  // reach this button would spend one of the trip's option lookups.
  const withdraw = p.vote ? (
    <button type="button" className="btn-quiet danger" disabled={p.saving} onClick={p.onWithdraw}>
      <Icon name="close" size={13} />
      take my vote back
    </button>
  ) : null

  return (
    <div className={`vote-panel ${p.options && p.open ? 'open' : ''}`}>
      {/* The way out of a vote rides in the head with the line that states it.
          At the foot of the open list it was shut inside the thing it undoes:
          voting folds the panel, so whoever had voted never saw it. */}
      {p.options ? (
        <div className="options-head">
          <h3>
            <button type="button" className="options-toggle" aria-expanded={p.open} onClick={p.onToggle}>
              <span>{title}</span>
              <Icon name="chevron" size={16} />
            </button>
          </h3>
          {withdraw}
        </div>
      ) : (
        <div className="options-head">
          <h3>{title}</h3>
          {!p.asking && (
            <button type="button" className="btn-secondary" disabled={p.busy} onClick={p.onSeeOptions}>
              See your options
            </button>
          )}
          {withdraw}
        </div>
      )}

      {p.options && p.open && (
        <>
          <p className="person-line">Tap the way that suits you — {p.organizerName} makes the final call.</p>
          {p.options.incomplete && <p className="person-line options-note">{p.incompleteNote}</p>}

          <div className="line">
            {list.map((o) => (
              <OptionCard
                key={o.id}
                option={o}
                friendName={p.friendName}
                driverName={p.driverName}
                direction="outbound"
                selected={voted?.id === o.id}
                recommended={best?.id === o.id}
                voted={voted?.id === o.id}
                copy={riderCopy(o, trip)}
                onSelect={() => {
                  if (!p.saving) p.onVote(o)
                }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
