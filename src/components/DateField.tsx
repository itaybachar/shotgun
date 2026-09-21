import { useEffect, useRef, useState } from 'react'
import { dayLabel } from '../engine/schedule'
import Icon from './Icons'
import { monthGrid, usePopover } from './usePopover'

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}
/** The whole date, for a screen reader: "Saturday, 19 September 2026". */
const spoken = (s: string) =>
  parse(s).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

interface Props {
  label: string
  value: string
  onChange: (v: string) => void
  /** Earliest pickable day, 'yyyy-mm-dd'. Days before it are shown, disabled. */
  min?: string
}

/**
 * A date, picked in Shotgun's own language rather than four different
 * browsers'. The value stays the 'yyyy-mm-dd' the rest of the app passes
 * around, so this is a swap at the call site and nothing downstream changes.
 */
export default function DateField({ label, value, onChange, min }: Props) {
  const { open, setOpen, close, closeQuietly, panelRef, triggerRef } = usePopover<HTMLDivElement>()
  // The day the arrow keys are on. Follows the value while shut.
  const [cursor, setCursor] = useState(value)
  const [month, setMonth] = useState(() => parse(value))
  const dayRefs = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    if (open) return
    setCursor(value)
    setMonth(parse(value))
  }, [value, open])

  // Follow the cursor with focus so the keyboard and the screen reader agree.
  // preventScroll: focusing a day otherwise scrolls its ancestors, which on
  // iOS means the page moves under the finger.
  useEffect(() => {
    if (open) dayRefs.current.get(cursor)?.focus({ preventScroll: true })
  }, [open, cursor])

  const blocked = (d: string) => !!min && d < min
  const go = (days: number) => {
    const d = parse(cursor)
    const next = iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days))
    setCursor(next)
    setMonth(parse(next))
  }
  const goMonth = (by: number) => {
    const d = parse(cursor)
    const next = new Date(d.getFullYear(), d.getMonth() + by, d.getDate())
    setCursor(iso(next))
    setMonth(next)
  }
  const pick = (d: string) => {
    if (blocked(d)) return
    onChange(d)
    close()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      ArrowUp: () => go(-7),
      ArrowDown: () => go(7),
      PageUp: () => goMonth(-1),
      PageDown: () => goMonth(1),
      Home: () => go(-((parse(cursor).getDay() + 6) % 7)),
      End: () => go(6 - ((parse(cursor).getDay() + 6) % 7)),
      Enter: () => pick(cursor),
      ' ': () => pick(cursor),
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    run()
  }

  const grid = monthGrid(month.getFullYear(), month.getMonth())
  const heading = `${MONTHS[month.getMonth()]} ${month.getFullYear()}`

  return (
    <div className="field picker-field">
      <label id={`${label}-lab`}>{label}</label>
      <button
        type="button"
        ref={triggerRef}
        className="picker-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${label}-lab`}
        onClick={() => setOpen(!open)}
      >
        <span>{dayLabel(value)}</span>
        <Icon name="flag" size={16} />
      </button>

      {open && (
        <div className="picker-pop" ref={panelRef} role="dialog" aria-label={label} onBlur={(e) => {
            // A null relatedTarget means focus went nowhere — a tap on a
            // control that doesn't take focus, which on touch is most of them.
            // Leaving the panel for real is handled here; leaving by clicking
            // away is handled by the outside-pointerdown listener.
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) closeQuietly()
        }}>
          <div className="picker-head">
            <button type="button" aria-label="Previous month" onClick={() => goMonth(-1)}>
              <Icon name="chevron" size={15} />
            </button>
            <span aria-live="polite">{heading}</span>
            <button type="button" aria-label="Next month" onClick={() => goMonth(1)}>
              <Icon name="chevron" size={15} />
            </button>
          </div>

          <div className="cal-week" aria-hidden="true">
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>

          <div className="cal-grid" role="grid" aria-label={heading} onKeyDown={onKeyDown}>
            {grid.map(({ date, inMonth }) => (
              <button
                key={date}
                type="button"
                role="gridcell"
                ref={(el) => {
                  if (el) dayRefs.current.set(date, el)
                  else dayRefs.current.delete(date)
                }}
                // One stop for the whole grid; the arrows move within it.
                tabIndex={date === cursor ? 0 : -1}
                className={`cal-day ${inMonth ? '' : 'outside'} ${date === value ? 'on' : ''}`}
                aria-selected={date === value}
                aria-label={spoken(date)}
                disabled={blocked(date)}
                onClick={() => pick(date)}
              >
                {parse(date).getDate()}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
