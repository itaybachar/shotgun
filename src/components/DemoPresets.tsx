import { DEMO_TRIPS, type DemoTrip } from '../demo'

/** Presets filed under their region, in the order they appear in demo.ts. */
const DEMO_GROUPS: [DemoTrip['group'], DemoTrip[]][] = [...new Set(DEMO_TRIPS.map((t) => t.group))].map(
  (g) => [g, DEMO_TRIPS.filter((t) => t.group === g)],
)

export default function DemoPresets({ onDemo }: { onDemo: (trip: DemoTrip) => void }) {
  return (
    <div className="form-foot">
      {DEMO_GROUPS.map(([group, trips]) => (
        <div className="demo-group" key={group}>
          <span className="demo-group-name">{group}</span>
          {trips.map((t) => (
            <button key={t.label} type="button" className="link-btn" onClick={() => onDemo(t)}>
              {t.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
