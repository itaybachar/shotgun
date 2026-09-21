import { useEffect, useRef, useState } from 'react'
import { clockLabel } from '../engine/schedule'
import Icon from './Icons'
import { quarterHours, usePopover } from './usePopover'

interface Props {
  label: string
  value: string
  onChange: (v: string) => void
}

/**
 * A time, from a list rather than three spinning columns: one control to make
 * work with a keyboard and a screen reader instead of three, and a easier
 * target under a thumb. The value stays 'HH:mm'.
 *
 * A time that isn't on the quarter — one carried in from a link, or typed
 * before this existed — is offered alongside them rather than silently moved.
 */
export default function TimeField({ label, value, onChange }: Props) {
  const { open, setOpen, close, closeQuietly, panelRef, triggerRef } = usePopover<HTMLDivElement>()
  const times = useRef<string[]>([])
  if (times.current.length === 0 || !times.current.includes(value)) {
    times.current = [...new Set([...quarterHours(), value])].sort()
  }
  const [cursor, setCursor] = useState(value)
  const optionRefs = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    if (!open) setCursor(value)
  }, [value, open])

  useEffect(() => {
    if (!open) return
    const el = optionRefs.current.get(cursor)
    el?.focus()
    el?.scrollIntoView({ block: 'center' })
  }, [open, cursor])

  const move = (by: number) => {
    const list = times.current
    const i = list.indexOf(cursor)
    setCursor(list[Math.min(list.length - 1, Math.max(0, (i < 0 ? 0 : i) + by))])
  }
  const pick = (t: string) => {
    onChange(t)
    close()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowUp: () => move(-1),
      ArrowDown: () => move(1),
      PageUp: () => move(-4),
      PageDown: () => move(4),
      Home: () => setCursor(times.current[0]),
      End: () => setCursor(times.current[times.current.length - 1]),
      Enter: () => pick(cursor),
      ' ': () => pick(cursor),
    }
    const run = keys[e.key]
    if (run) {
      e.preventDefault()
      run()
      return
    }
    // Typeahead: "7" jumps to 7 am, "19" to 7 pm.
    if (/^[0-9]$/.test(e.key)) {
      const hit = times.current.find((t) => clockLabel(t).startsWith(e.key) || t.startsWith(e.key))
      if (hit) {
        e.preventDefault()
        setCursor(hit)
      }
    }
  }

  return (
    <div className="field picker-field">
      <label id={`${label}-lab`}>{label}</label>
      <button
        type="button"
        ref={triggerRef}
        className="picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${label}-lab`}
        onClick={() => setOpen(!open)}
      >
        <span>{clockLabel(value)}</span>
        <Icon name="clock" size={16} />
      </button>

      {open && (
        <div
          className="picker-pop time-pop"
          ref={panelRef}
          onBlur={(e) => {
              // A null relatedTarget means focus went nowhere — a tap on a
            // control that doesn't take focus, which on touch is most of them.
            // Leaving the panel for real is handled here; leaving by clicking
            // away is handled by the outside-pointerdown listener.
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) closeQuietly()
          }}
        >
          <div className="time-list" role="listbox" aria-label={label} onKeyDown={onKeyDown}>
            {times.current.map((t) => (
              <button
                key={t}
                type="button"
                role="option"
                ref={(el) => {
                  if (el) optionRefs.current.set(t, el)
                  else optionRefs.current.delete(t)
                }}
                tabIndex={t === cursor ? 0 : -1}
                className={`time-opt ${t === value ? 'on' : ''}`}
                aria-selected={t === value}
                onClick={() => pick(t)}
              >
                {clockLabel(t)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
