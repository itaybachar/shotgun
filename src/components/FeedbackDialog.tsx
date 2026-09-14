import { useEffect, useRef, useState } from 'react'
import { currentDetails, sendFeedback } from '../feedback'
import Icon from './Icons'
import Turnstile from './Turnstile'

const INBOX = 'hello@shotgunride.app'
const MESSAGE_MAX = 2000

/**
 * Help & feedback: a message to the site's inbox, from any page. What the page
 * was showing goes with it unless they untick it, and they can read exactly
 * what that is first. When it can't be sent, the inbox's address is right there.
 */
export default function FeedbackDialog({ onClose }: { onClose: () => void }) {
  // Read once, as the dialog opens: the page as it was when they reached for help.
  const [details] = useState(currentDetails)
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [include, setInclude] = useState(true)
  const [turnstile, setTurnstile] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const fieldRef = useRef<HTMLTextAreaElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    fieldRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  async function send() {
    if (!message.trim() || !turnstile || sending) return
    setSending(true)
    setError(null)
    const r = await sendFeedback({ message, email, details: include ? details : null, turnstile })
    setSending(false)
    if (r.ok) {
      setSent(true)
      return
    }
    setError(r.error)
    // A Turnstile token is good for one try.
    setTurnstile(null)
    setAttempt((n) => n + 1)
  }

  const mailto = `mailto:${INBOX}?subject=${encodeURIComponent('Shotgun feedback')}&body=${encodeURIComponent(
    `${message}\n\n${include ? details : ''}`.trim(),
  )}`

  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div
        className="dialog feedback-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ticket-head">
          <h2 id="feedback-title">Help & feedback</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        {sent ? (
          <>
            <p className="hint">Thanks — it's on its way.</p>
            <div className="feedback-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="hint">Something not working, or an idea? It goes straight to our inbox.</p>

            <div className="field feedback-field">
              <label htmlFor="feedback-message">What's going on?</label>
              <textarea
                id="feedback-message"
                ref={fieldRef}
                rows={5}
                maxLength={MESSAGE_MAX}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>

            <div className="field feedback-field">
              <label htmlFor="feedback-email">Your email, if you'd like an answer</label>
              <input
                id="feedback-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <label className="check-row feedback-include">
              <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
              <span>Include what this page was showing</span>
            </label>
            {include && (
              <details className="feedback-details">
                <summary>What's included</summary>
                <pre>{details}</pre>
              </details>
            )}

            <Turnstile key={attempt} action="feedback" onToken={setTurnstile} />

            {error && (
              <div className="error-strip" role="alert">
                {error} You can also email <a href={mailto}>{INBOX}</a>.
              </div>
            )}

            <div className="feedback-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={!message.trim() || !turnstile || sending}
                onClick={() => void send()}
              >
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
