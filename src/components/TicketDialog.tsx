import { useEffect, useRef } from 'react'
import RiderStub, { type RiderStubData } from './RiderStub'
import ShareButton from './ShareButton'
import Icon from './Icons'
import { stubLink } from '../engine/stubLink'

interface Props {
  riderName: string
  stub: RiderStubData
  /** The same plan as plain text, for chats that mangle links. */
  text: string
  onClose: () => void
}

/**
 * A rider's handout, previewed before it goes out: the stub exactly as it will
 * open on their phone, and the link that carries it. Sharing the link is the
 * main action — it opens with no app and no sign-in, and viewing it spends no
 * quota. The first friends cohort never noticed the stub printed inline under
 * the options, so it lives here now, one deliberate tap away.
 */
export default function TicketDialog({ riderName, stub, text, onClose }: Props) {
  const actionsRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    // Focus goes to the main action, and back to whatever opened the dialog.
    const opener = document.activeElement as HTMLElement | null
    actionsRef.current?.querySelector('button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  return (
    <div className="dialog-overlay ticket-overlay" onClick={onClose}>
      <div
        className="dialog ticket-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ticket-head">
          <h2 id="ticket-title">Ticket for {riderName}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <RiderStub data={stub} />

        <p className="hint">
          Opens on {riderName}'s phone with no app and no sign-in — everything is in the link.
        </p>

        <div className="ticket-actions" ref={actionsRef}>
          <ShareButton
            label="share ticket link"
            icon="link"
            title={`Shotgun ticket for ${riderName}`}
            buildText={() => stubLink(stub)}
            asLink
            primary
          />
          <ShareButton
            label="copy as text"
            icon="share"
            title={`Shotgun plan for ${riderName}`}
            buildText={() => text}
          />
        </div>
      </div>
    </div>
  )
}
