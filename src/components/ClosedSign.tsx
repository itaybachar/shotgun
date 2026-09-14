import { useEffect, useState } from 'react'
import { fmtTime } from '../engine/schedule'
import type { ClosedScope } from '../quota'

interface Props {
  until: Date
  /** The day's budget, or the month's: different waits, different words. */
  scope: ClosedScope
  /** The moment it's back: the sign takes itself down. */
  onReopen: () => void
}

function countdown(until: Date): string {
  const ms = until.getTime() - Date.now()
  if (ms <= 0) return '00:00:00'
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

/**
 * The planner's closed sign, while the site's Google budget is spent. It knows
 * when routes are back, so there's nothing to press: it counts down and takes
 * itself down on time.
 */
export default function ClosedSign({ until, scope, onReopen }: Props) {
  const [left, setLeft] = useState(() => countdown(until))
  const month = scope === 'month'

  useEffect(() => {
    const id = window.setInterval(() => {
      if (until.getTime() <= Date.now()) {
        window.clearInterval(id)
        onReopen()
        return
      }
      if (!month) setLeft(countdown(until))
    }, 1000)
    return () => window.clearInterval(id)
  }, [until, month, onReopen])

  return (
    <section className="closed">
      <div className="closed-sign">
        <div className="closed-lead">{month ? 'OUT OF ROUTES FOR THE MONTH' : 'OUT OF ROUTES FOR TODAY'}</div>

        <p className="closed-body">Shotgun's free Google Maps budget is spent until this counts down.</p>

        <div className="closed-clock">
          {/* a countdown in hours reads as a joke when it's days away */}
          <div className="closed-lab">{month ? 'FRESH ROUTES ON' : 'FRESH ROUTES IN'}</div>
          <div className="closed-count">
            {month
              ? until.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()
              : left}
          </div>
          <div className="closed-sub">around {fmtTime(until)} your time</div>
        </div>
      </div>
    </section>
  )
}
