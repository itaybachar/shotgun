import { useEffect, useState } from 'react'
import { fmtTime } from '../engine/schedule'
import type { ClosedScope } from '../quota'
import Icon from './Icons'

interface Props {
  until: Date
  /** The day's budget, or the month's: different waits, different words. */
  scope: ClosedScope
  onDemoMode: () => void
  /** Only where a key can be pasted — a dev build. */
  onOpenSettings?: () => void
  onRetry: () => void
}

function countdown(until: Date): string {
  const ms = until.getTime() - Date.now()
  if (ms <= 0) return '00:00:00'
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

export default function ClosedSign({ until, scope, onDemoMode, onOpenSettings, onRetry }: Props) {
  const [left, setLeft] = useState(() => countdown(until))
  const month = scope === 'month'

  useEffect(() => {
    if (month) return
    const id = window.setInterval(() => setLeft(countdown(until)), 1000)
    return () => window.clearInterval(id)
  }, [until, month])

  return (
    <section className="closed">
      <div className="closed-sign">
        <div className="closed-lead">{month ? 'OUT OF ROUTES FOR THE MONTH' : 'OUT OF ROUTES FOR TODAY'}</div>

        <p className="closed-body">
          Shotgun runs on one person's Google Maps budget, capped on purpose so it can stay free.
          {month ? " This month's lookups are spent." : " Today's lookups are spent."}
        </p>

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

        <div className="closed-actions">
          <button type="button" className="btn-primary" onClick={onDemoMode}>
            KEEP PLANNING WITH ESTIMATES
          </button>
          <div className="closed-alts">
            {import.meta.env.DEV && onOpenSettings && (
              <button type="button" className="share-btn" onClick={onOpenSettings}>
                <Icon name="gear" size={15} />
                use your own key
              </button>
            )}
            <button type="button" className="share-btn" onClick={onRetry}>
              <Icon name="nav" size={15} />
              try again
            </button>
          </div>
        </div>

        {!month && (
          <p className="closed-fine">
            If this was a short rate-limit rather than the daily cap, “try again” will just work.
          </p>
        )}
      </div>
    </section>
  )
}
