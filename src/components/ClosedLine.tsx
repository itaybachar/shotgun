import { fmtTime } from '../engine/schedule'
import type { Closure } from '../quota'
import Icon from './Icons'

/**
 * The trip page's closed sign: one line where Google-backed work would have
 * happened, saying when it's back. Nothing to press — the page reopens on
 * time — and everything that needs no Google (who's in, the plan in words)
 * stays on the page around it.
 */
export default function ClosedLine({ closure }: { closure: Closure }) {
  const month = closure.scope === 'month'
  const back = month
    ? closure.until.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : `at ${fmtTime(closure.until)}`
  return (
    <div className="notice closed-line" role="status">
      <Icon name="warn" size={17} />
      <span>
        <b>
          Out of routes for {month ? 'the month' : 'today'} — back {back}.
        </b>
      </span>
    </div>
  )
}
