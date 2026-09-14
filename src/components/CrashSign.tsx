import { currentDetails } from '../feedback'

/**
 * What the page shows when drawing itself failed. Deliberately plain — no
 * icons, nothing from the app's state — so it can't be the next thing to break.
 * Telling us about it is an email rather than the feedback form, for the same
 * reason: the form is more of the app.
 */
export default function CrashSign({ error }: { error: Error }) {
  return (
    <div className="shell">
      <section className="closed" role="alert">
        <div className="closed-sign">
          <div className="closed-lead">WRONG TURN</div>
          <p className="closed-body">
            Something broke while drawing this page. Nothing was sent anywhere, and your settings
            are safe.
          </p>
          <div className="closed-actions">
            <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
              RELOAD
            </button>
            <div className="closed-alts">
              <button type="button" className="share-btn" onClick={startOver}>
                start over
              </button>
              <button type="button" className="share-btn" onClick={() => tellUs(error)}>
                tell us what happened
              </button>
            </div>
          </div>
          <p className="closed-fine crash-detail">{error.message}</p>
        </div>
      </section>
    </div>
  )
}

/** An email to the inbox with the error and the page in it, written in their own mail app. */
function tellUs(error: Error) {
  let page = ''
  try {
    page = currentDetails()
  } catch {
    // the details are a bonus; the email still goes
  }
  const body = ['What were you doing when it broke?', '', '', '— The page —', `Crash: ${error.message}`, page].join('\n')
  window.location.href = `mailto:hello@shotgunride.app?subject=${encodeURIComponent('Shotgun broke')}&body=${encodeURIComponent(body)}`
}

/** A link's payload is the likeliest thing to have tripped the render, so leave it behind. */
function startOver() {
  window.location.replace(window.location.pathname)
}
