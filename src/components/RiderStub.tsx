import Icon from './Icons'

/**
 * The rider's plan as a physical object. Deliberately dependency-free and
 * presentational: the hosted rider page (when Shotgun deploys) renders this
 * exact component from the same data, with no engine or provider imports.
 */
export interface StubLine {
  time: string
  text: string
}

export interface RiderStubData {
  riderName: string
  serial: string
  dateLabel: string
  from: string
  to: string
  out: StubLine[]
  home?: StubLine[]
  share?: string
  navUrl?: string | null
}

export default function RiderStub({ data }: { data: RiderStubData }) {
  return (
    <div className="stub">
      <div className="stub-brand">
        <span>SHOTGUN</span>
        <span>RIDER STUB · {data.serial}</span>
      </div>

      <hr className="stub-rule" />

      <div className="stub-line">
        <span className="k">{data.dateLabel}</span>
        <span className="v">{data.riderName.toUpperCase()}</span>
      </div>
      <div className="stub-line">
        <span className="k">FROM</span>
        <span className="v">{data.from.toUpperCase()}</span>
      </div>
      <div className="stub-line">
        <span className="k">TO</span>
        <span className="v">{data.to.toUpperCase()}</span>
      </div>

      <hr className="stub-rule" />

      {data.out.map((l, i) => (
        <div className="stub-line" key={`o${i}`}>
          <span className="k">{l.time}</span>
          <span className="v">{l.text.toUpperCase()}</span>
        </div>
      ))}

      {data.home && data.home.length > 0 && (
        <>
          <hr className="stub-rule" />
          <div className="stub-line">
            <span className="k">HOME</span>
            <span className="v" />
          </div>
          {data.home.map((l, i) => (
            <div className="stub-line" key={`h${i}`}>
              <span className="k">{l.time}</span>
              <span className="v">{l.text.toUpperCase()}</span>
            </div>
          ))}
        </>
      )}

      {data.navUrl && (
        <a className="stub-nav" href={data.navUrl} target="_blank" rel="noopener noreferrer">
          <Icon name="nav" size={14} />
          OPEN YOUR LEG IN MAPS
        </a>
      )}

      <hr className="stub-rule" />

      <div className="stub-foot">
        <div className="stub-bars" aria-hidden="true" />
        {data.share && (
          <div>
            <div className="stub-tot-lab">YOUR SHARE</div>
            <div className="stub-tot">{data.share}</div>
          </div>
        )}
      </div>
    </div>
  )
}
