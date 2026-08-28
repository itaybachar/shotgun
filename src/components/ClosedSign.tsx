import { useEffect, useState } from 'react'
import { fmtTime } from '../engine/schedule'
import Icon from './Icons'

interface Props {
  until: Date
  onDemoMode: () => void
  onOpenSettings: () => void
  onRetry: () => void
}

function countdown(until: Date): string {
  const ms = until.getTime() - Date.now()
  if (ms <= 0) return '00:00:00'
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

export default function ClosedSign({ until, onDemoMode, onOpenSettings, onRetry }: Props) {
  const [left, setLeft] = useState(() => countdown(until))

  useEffect(() => {
    const id = window.setInterval(() => setLeft(countdown(until)), 1000)
    return () => window.clearInterval(id)
  }, [until])

  return (
    <section className="closed">
      <div className="closed-sign">
        <div className="closed-lead">OUT OF ROUTES FOR TODAY</div>

        <p className="closed-body">
          Shotgun runs on one person's Google Maps budget, capped on purpose so it can stay free.
          Today's lookups are spent.
        </p>

        <div className="closed-clock">
          <div className="closed-lab">FRESH ROUTES IN</div>
          <div className="closed-count">{left}</div>
          <div className="closed-sub">around {fmtTime(until)} your time</div>
        </div>

        <div className="closed-actions">
          <button type="button" className="btn-primary" onClick={onDemoMode}>
            KEEP PLANNING WITH ESTIMATES
          </button>
          <div className="closed-alts">
            <button type="button" className="share-btn" onClick={onOpenSettings}>
              <Icon name="gear" size={15} />
              use your own key
            </button>
            <button type="button" className="share-btn" onClick={onRetry}>
              <Icon name="nav" size={15} />
              try again
            </button>
          </div>
        </div>

        <p className="closed-fine">
          If this was a short rate-limit rather than the daily cap, “try again” will just work.
        </p>
      </div>
    </section>
  )
}
