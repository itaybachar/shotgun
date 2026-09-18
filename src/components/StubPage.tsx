import type { RiderStubData } from './RiderStub'
import RiderStub from './RiderStub'
import Icon, { IconSprite } from './Icons'
import SiteFooter from './SiteFooter'

/**
 * What a rider sees when they open their link.
 *
 * Everything on this page came out of the URL. No provider, no API key, no
 * network call — which is the whole point: the driver spent the quota once, and
 * handing the result to three people costs nothing. It also means this works on
 * a phone with no signal in a car park, which is exactly when someone reads it.
 *
 * `data` is null when the link arrived damaged — a chat app that cut it short
 * is the usual culprit — and the rider is told so rather than shown a planner
 * they never asked for.
 */
export default function StubPage({ data }: { data: RiderStubData | null }) {
  return (
    <div className="shell stub-page">
      <IconSprite />
      <header className="masthead">
        <h1 className="wordmark">
          SHOT<span>GUN</span>
          <small>{data ? `your ride, ${data.riderName.toLowerCase()}` : 'your ride'}</small>
        </h1>
      </header>

      {data ? (
        <RiderStub data={data} />
      ) : (
        <div className="error-strip" role="alert">
          This ticket link is incomplete — part of it got lost on the way here. Ask whoever sent
          it to send it again.
        </div>
      )}

      <div className="stub-page-foot">
        {data && (
          <p className="hint">
            Someone planned this trip and sent you your part of it. Nothing here needs a
            connection — it's all in the link, so you can keep it open on the way.
          </p>
        )}
        {/* The planner, not this ticket's own trip: a ticket link carries the
            carpool's path, and following it lands on someone else's carpool. */}
        <a className="share-btn" href="/">
          <Icon name="car" size={15} />
          plan a trip of your own
        </a>
      </div>

      <SiteFooter />
    </div>
  )
}
