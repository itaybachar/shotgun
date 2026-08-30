import type { RiderStubData } from './RiderStub'
import RiderStub from './RiderStub'
import Icon, { IconSprite } from './Icons'

/**
 * What a rider sees when they open their link.
 *
 * Everything on this page came out of the URL. No provider, no API key, no
 * network call — which is the whole point: the driver spent the quota once, and
 * handing the result to three people costs nothing. It also means this works on
 * a phone with no signal in a car park, which is exactly when someone reads it.
 */
export default function StubPage({ data }: { data: RiderStubData }) {
  return (
    <div className="shell stub-page">
      <IconSprite />
      <header className="masthead">
        <h1 className="wordmark">
          SHOT<span>GUN</span>
          <small>your ride, {data.riderName.toLowerCase()}</small>
        </h1>
      </header>

      <RiderStub data={data} />

      <div className="stub-page-foot">
        <p className="hint">
          Someone planned this trip and sent you your part of it. Nothing here needs a
          connection — it's all in the link, so you can keep it open on the way.
        </p>
        <a className="share-btn" href={window.location.pathname}>
          <Icon name="car" size={15} />
          plan a trip of your own
        </a>
      </div>
    </div>
  )
}
