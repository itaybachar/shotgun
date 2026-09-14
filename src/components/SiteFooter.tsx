import { lazy, Suspense, useState } from 'react'
import { createPortal } from 'react-dom'
import GoogleMapsCredit from './GoogleMapsCredit'

// Only loaded when someone asks for help, with the Turnstile check inside it.
const FeedbackDialog = lazy(() => import('./FeedbackDialog'))

/**
 * The quiet links every page carries. The legal pages repeat it in plain HTML.
 * Pages showing Google's places and times off its map (`credit`) carry its
 * credit here, once, rather than beside every piece of it.
 */
export default function SiteFooter({ credit = false }: { credit?: boolean }) {
  const [helping, setHelping] = useState(false)
  return (
    <footer className="site-foot">
      {credit && (
        <>
          <span className="foot-credit">
            Powered by <GoogleMapsCredit />
          </span>
          <span className="foot-credit-sep" aria-hidden="true">
            ·
          </span>
        </>
      )}
      <button type="button" className="foot-link" onClick={() => setHelping(true)}>
        Help & feedback
      </button>
      <span aria-hidden="true">·</span>
      <a href="/privacy">Privacy</a>
      <span aria-hidden="true">·</span>
      <a href="/terms">Terms</a>
      {/* On the page's body, not in here: the footer's small faint type would carry into it. */}
      {helping &&
        createPortal(
          <Suspense fallback={null}>
            <FeedbackDialog onClose={() => setHelping(false)} />
          </Suspense>,
          document.body,
        )}
    </footer>
  )
}
