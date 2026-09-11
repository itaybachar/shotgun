/**
 * What the page shows when drawing itself failed. Deliberately plain — no
 * icons, nothing from the app's state — so it can't be the next thing to break.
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
            </div>
          </div>
          <p className="closed-fine crash-detail">{error.message}</p>
        </div>
      </section>
    </div>
  )
}

/** A link's payload is the likeliest thing to have tripped the render, so leave it behind. */
function startOver() {
  window.location.replace(window.location.pathname)
}
