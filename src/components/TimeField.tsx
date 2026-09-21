import { useEffect, useRef, useState } from 'react'
import { clockLabel } from '../engine/schedule'
import Icon from './Icons'
import { usePopover } from './usePopover'

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1)
const QUARTERS = [0, 15, 30, 45]
const HALVES = ['AM', 'PM'] as const

type Half = (typeof HALVES)[number]
type Col = 0 | 1 | 2

const pad = (n: number) => String(n).padStart(2, '0')

/** 'HH:mm' as the three things the columns ask for. */
function parts(value: string): { hour: number; minute: number; half: Half } {
  const [h, m] = value.split(':').map(Number)
  return { hour: ((h + 11) % 12) + 1, minute: m || 0, half: h < 12 ? 'AM' : 'PM' }
}

/** …and back again. */
function toValue(hour: number, minute: number, half: Half): string {
  const h = (hour % 12) + (half === 'PM' ? 12 : 0)
  return `${pad(h)}:${pad(minute)}`
}

interface Props {
  label: string
  value: string
  onChange: (v: string) => void
}

/**
 * A time as three short columns — hour, minute, half — rather than one list of
 * ninety-six rows. Nothing scrolls far, and every quarter is still reachable.
 *
 * Each pick applies at once and leaves the panel open: a time isn't chosen
 * until all three columns say so, and closing on the first tap would put the
 * other two out of reach. It shuts on Escape, on a click away, or on the
 * trigger. The value stays 'HH:mm'.
 */
export default function TimeField({ label, value, onChange }: Props) {
  const { open, setOpen, close, closeQuietly, panelRef, triggerRef } = usePopover<HTMLDivElement>()
  const { hour, minute, half } = parts(value)
  // A time off the quarter — carried in from a link, or set before this
  // existed — is offered rather than silently rounded away.
  const minutes = QUARTERS.includes(minute) ? QUARTERS : [...QUARTERS, minute].sort((a, b) => a - b)

  const [col, setCol] = useState<Col>(0)
  const cells = useRef(new Map<string, HTMLButtonElement>())
  const at = (c: Col, v: number | string) => `${c}:${v}`

  useEffect(() => {
    if (!open) setCol(0)
  }, [open])

  // Focus follows the column being driven, so the keyboard and the screen
  // reader agree about where you are.
  useEffect(() => {
    if (!open) return
    const current = [hour, minute, half][col]
    const el = cells.current.get(at(col, current))
    el?.scrollIntoView({ block: 'center' })
    el?.focus()
  }, [open, col, hour, minute, half])

  const setHour = (h: number) => onChange(toValue(h, minute, half))
  const setMinute = (m: number) => onChange(toValue(hour, m, half))
  const setHalf = (x: Half) => onChange(toValue(hour, minute, x))

  const step = (by: number) => {
    const pick = <T,>(list: readonly T[], now: T, set: (v: T) => void) =>
      set(list[Math.min(list.length - 1, Math.max(0, list.indexOf(now) + by))])
    if (col === 0) pick(HOURS, hour, setHour)
    else if (col === 1) pick(minutes, minute, setMinute)
    else pick(HALVES, half, setHalf)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowUp: () => step(-1),
      ArrowDown: () => step(1),
      ArrowLeft: () => setCol((c) => Math.max(0, c - 1) as Col),
      ArrowRight: () => setCol((c) => Math.min(2, c + 1) as Col),
      Enter: () => close(),
      ' ': () => close(),
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    run()
  }

  function Column<T extends number | string>(props: {
    col: Col
    name: string
    items: readonly T[]
    current: T
    show: (v: T) => string
    pick: (v: T) => void
  }) {
    return (
      <div
        className="time-col"
        role="listbox"
        aria-label={props.name}
        onKeyDown={onKeyDown}
        onFocus={() => setCol(props.col)}
      >
        {props.items.map((v) => (
          <button
            key={String(v)}
            type="button"
            role="option"
            ref={(el) => {
              if (el) cells.current.set(at(props.col, v), el)
              else cells.current.delete(at(props.col, v))
            }}
            // One stop per column, so Tab crosses columns and the arrows work
            // inside one.
            tabIndex={v === props.current ? 0 : -1}
            className={`time-opt ${v === props.current ? 'on' : ''}`}
            aria-selected={v === props.current}
            onClick={() => props.pick(v)}
          >
            {props.show(v)}
          </button>
        ))}
      </div>
    )
  }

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
        <span>{clockLabel(value)}</span>
        <Icon name="clock" size={16} />
      </button>

      {open && (
        <div
          className="picker-pop time-pop"
          ref={panelRef}
          role="dialog"
          aria-label={label}
          onBlur={(e) => {
            // A null relatedTarget means focus went nowhere — a tap on a
            // control that doesn't take focus, which on touch is most of them.
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) closeQuietly()
          }}
        >
          <Column col={0} name="Hour" items={HOURS} current={hour} show={String} pick={setHour} />
          <Column col={1} name="Minute" items={minutes} current={minute} show={(m) => `:${pad(m)}`} pick={setMinute} />
          <Column col={2} name="AM or PM" items={HALVES} current={half} show={(x) => x} pick={setHalf} />
        </div>
      )}
    </div>
  )
}
