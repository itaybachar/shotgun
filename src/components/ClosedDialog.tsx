import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { fmtTime } from '../engine/schedule'
import type { Closure } from '../quota'
import Icon from './Icons'

/**
 * The closed sign, when it's the answer to something just pressed. The plan
 * button wears the state the rest of the time; said as a banner instead, it
 * stacks on whatever notice the page is already carrying.
 */
export default function ClosedDialog({ closure, onClose }: { closure: Closure; onClose: () => void }) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  const month = closure.scope === 'month'
  const back = month
    ? closure.until.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : `at ${fmtTime(closure.until)}`
  return createPortal(
    <div className="dialog-overlay" onClick={onClose}>
      <div
        className="dialog closed-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="closed-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ticket-head">
          <h2 id="closed-title">
            <Icon name="warn" size={18} />
            Out of routes for {month ? 'the month' : 'today'}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="person-line">
          Shotgun's share of Google's routes is spent — planning is back {back}.
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
