import { useEffect, useRef, useState } from 'react'
import Icon from './Icons'
import '../intro.css'

interface Panel {
  src: string
  /** One line, in the app's voice. The panel is the picture; this is the caption. */
  line: string
  /** What the picture shows, for anyone who can't see it. */
  alt: string
}

/**
 * Every panel is captured at this one size (scripts/render-intro.ps1), and the
 * frame below is pinned to it. A panel with its own shape would resize the
 * dialog as you stepped through, walking the buttons out from under your
 * thumb. Change the capture size and change these two together.
 */
const SHOT_W = 1000
const SHOT_H = 1200

/**
 * Captured by `npm run shots` from the app's own components — see
 * components/ShotsPage.tsx. Change the UI, re-run the script, and these are
 * the new UI. Nothing in them came from Google: the shots are taken against
 * the mock provider, so there are no map tiles and no real addresses to credit
 * or to keep.
 */
const PANELS: Panel[] = [
  {
    src: '/intro/where.png',
    line: 'Say where everyone’s headed, and when to be there.',
    alt: 'The Where and when form: a destination, a date, an arrival time and a round-trip switch.',
  },
  {
    src: '/intro/crew.png',
    line: 'Add who’s coming, and who’s got a car.',
    alt: "The Who's coming form, with two of the crew filled in and one of them marked as driving.",
  },
  {
    src: '/intro/plan.png',
    line: 'Shotgun works out when to leave, and what it costs each of you.',
    alt: 'A planned trip reading out a departure time, an arrival time, the drive in minutes and the cost each.',
  },
  {
    src: '/intro/ways.png',
    line: 'Every way in, for every rider, ranked by whose time it spends.',
    alt: "One rider's ways to join the car, ranked, each showing the minutes it costs the driver and the rider.",
  },
  {
    src: '/intro/ticket.png',
    line: 'Everyone gets their own ticket — no app, no sign-in.',
    alt: 'A printed ticket stub listing a rider’s pickup time, their arrival, the way home and their share of the cost.',
  },
]

/**
 * The first-time introduction: five pictures of the app, one line each.
 *
 * Shown once, to someone who has never had a trip here — App.tsx decides that
 * (firstVisit.ts), and this only ever renders when it has already been
 * decided. Escape closes it, the overlay closes it, and closing is what marks
 * it seen, however they leave.
 */
export default function IntroDialog({ onClose }: { onClose: () => void }) {
  const [at, setAt] = useState(0)
  const actionsRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  // All five, the moment the dialog opens. They are the dialog — fetching each
  // one when it is asked for means a blank frame on every tap, and the whole
  // set is smaller than one photograph.
  useEffect(() => {
    for (const p of PANELS) new Image().src = p.src
  }, [])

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

  const last = at === PANELS.length - 1
  const panel = PANELS[at]

  return (
    <div className="dialog-overlay intro-overlay" onClick={onClose}>
      <div
        className="dialog intro-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="intro-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ticket-head">
          <h2 id="intro-title">How Shotgun works</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <figure className="intro-shot">
          <img
            src={panel.src}
            alt={panel.alt}
            width={SHOT_W}
            height={SHOT_H}
            decoding="async"
          />
          <figcaption>{panel.line}</figcaption>
        </figure>

        <div className="intro-dots" aria-hidden="true">
          {PANELS.map((p, i) => (
            <span key={p.src} className={i === at ? 'on' : ''} />
          ))}
        </div>

        <div className="intro-actions" ref={actionsRef}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => (last ? onClose() : setAt((n) => n + 1))}
          >
            {last ? 'Plan a trip' : 'Next'}
          </button>
          <button
            type="button"
            className="link-btn intro-back"
            disabled={at === 0}
            onClick={() => setAt((n) => Math.max(0, n - 1))}
          >
            Back
          </button>
          <span className="flex-spacer" />
          {!last && (
            <button type="button" className="link-btn" onClick={onClose}>
              Skip
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
