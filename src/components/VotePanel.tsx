import { useState } from 'react'
import type { Direction, TravelOption } from '../types'
import type { DirectionInput } from '../engine/optimizer'
import { reconcileReturn } from '../engine/returnLeg'
import { matchesDecision, type VoteChoice } from '../engine/rebuild'
import type { RelayedOptions } from '../carpool'
import OptionCard from './OptionCard'
import Icon from './Icons'

interface Props {
  /** The rider's own ways of travelling, both directions. */
  options: RelayedOptions
  friendId: string
  friendName: string
  organizerName: string
  /** Who drives, when it isn't the reader — see voice.ts. */
  driverName?: string
  /** What the plan was rebuilt from; the ride home is gated against it. */
  outInput: DirectionInput
  /** Their vote so far. */
  vote?: VoteChoice
  /** Handed over by the organizer's page, or worked out in this browser. */
  source: 'relay' | 'computed'
  saving: boolean
  onVote: (out: TravelOption, ret?: TravelOption) => void
  onWithdraw: () => void
  onClose: () => void
}

/** The engine's own pick among what can happen: first by score, a stranded car last. */
const bestOf = (options: TravelOption[]) =>
  options.find((o) => !o.blockedReason && !o.strandsReason) ?? options.find((o) => !o.blockedReason)

/**
 * A rider's say in how they travel. Their own options, ranked as the engine
 * ranks them, with BEST still marking its pick; tapping one votes for it. The
 * ride home is gated against the way there they chose, exactly as the planner
 * gates it, so a vote can't ask to drive home in a car that isn't there.
 */
export default function VotePanel(p: Props) {
  const [tab, setTab] = useState<Direction>('outbound')
  const votedOut = p.vote?.out ? p.options.out.find((o) => matchesDecision(o, p.vote!.out!)) : undefined
  const [outId, setOutId] = useState<string | undefined>(votedOut?.id)
  const chosenOut = p.options.out.find((o) => o.id === outId) ?? votedOut

  /** The ride home against a way there, on copies so no other choice is marked. A handful of options: cheap. */
  const gate = (way: TravelOption | undefined): TravelOption[] | undefined => {
    if (!p.options.ret) return undefined
    const ret = p.options.ret.map((o) => ({ ...o, blockedReason: undefined, strandsReason: undefined }))
    if (!way) return ret
    reconcileReturn(
      { friendPlans: [{ friendId: p.friendId, options: p.options.out }] },
      { friendPlans: [{ friendId: p.friendId, options: ret }] },
      { [p.friendId]: way.id },
      {},
      p.outInput,
    )
    return ret
  }
  const home = gate(chosenOut)
  const votedRet = p.vote?.ret ? home?.find((o) => !o.blockedReason && matchesDecision(o, p.vote!.ret!)) : undefined

  const pickOut = (o: TravelOption) => {
    setOutId(o.id)
    // Their ride home stays in the vote only if it still works after this way there.
    const stillHome = p.vote?.ret ? gate(o)?.find((r) => !r.blockedReason && matchesDecision(r, p.vote!.ret!)) : undefined
    p.onVote(o, stillHome)
  }
  const pickHome = (r: TravelOption) => {
    if (chosenOut) p.onVote(chosenOut, r)
  }

  const isReturn = tab === 'return' && !!home && !!chosenOut
  const list = isReturn ? home : p.options.out
  const best = bestOf(list)
  const voted = isReturn ? votedRet : votedOut

  return (
    <div className="plan-mine vote-panel">
      <div className="section-head">
        <h3>How do you want to get there?</h3>
        <button type="button" className="link-btn" onClick={p.onClose}>
          done
        </button>
      </div>
      <p className="person-line">
        Tap the one that suits you. {p.organizerName} sees your vote at the top of your list when planning, and makes
        the final call. {p.source === 'relay' ? 'These came straight from the plan.' : 'Worked out just now, for you.'}
      </p>

      {home && (
        <div className="dir-tabs">
          <button
            type="button"
            className={`dir-tab ${!isReturn ? 'active' : ''}`}
            onClick={() => setTab('outbound')}
          >
            heading out
          </button>
          <button
            type="button"
            className={`dir-tab ${isReturn ? 'active' : ''}`}
            disabled={!chosenOut}
            title={chosenOut ? undefined : 'Pick your way there first'}
            onClick={() => setTab('return')}
          >
            ride home
          </button>
        </div>
      )}

      <div className="line">
        {list.map((o) => (
          <OptionCard
            key={o.id}
            option={o}
            friendName={p.friendName}
            driverName={p.driverName}
            direction={isReturn ? 'return' : 'outbound'}
            selected={voted?.id === o.id}
            recommended={best?.id === o.id}
            voted={voted?.id === o.id}
            onSelect={() => {
              if (p.saving) return
              if (isReturn) pickHome(o)
              else pickOut(o)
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
