import { useEffect, useRef, useState } from 'react'

/**
 * The behaviour a field's popover needs, written once so the date and the time
 * pickers cannot drift apart: Escape closes it, a click outside closes it, and
 * focus goes into the panel when it opens and back to the trigger when it
 * shuts — which is the part that is easy to leave out and impossible to use
 * without.
 *
 * Closing is deliberately split: `close()` returns focus, `closeQuietly()`
 * doesn't. Tabbing out of the panel shouldn't yank the caret back to the
 * trigger you were trying to leave.
 */
export function usePopover<T extends HTMLElement>() {
  const [open, setOpen] = useState(false)
  const panelRef = useRef<T | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const close = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }
  const closeQuietly = () => setOpen(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    // Pointer down, not click: a click that starts outside and ends inside
    // shouldn't keep the panel open, and this fires before focus moves.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (panelRef.current?.contains(t) || triggerRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [open])

  return { open, setOpen, close, closeQuietly, panelRef, triggerRef }
}

/** Every 15 minutes of a day as 'HH:mm' — what the time picker offers. */
export function quarterHours(): string[] {
  const out: string[] = []
  for (let m = 0; m < 24 * 60; m += 15) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
  }
  return out
}

/**
 * The days a month's grid shows, Monday-first, padded with the neighbouring
 * months so every row holds seven. Dates are 'yyyy-mm-dd' so they compare as
 * strings, the way `min` does, with no Date arithmetic at the call site.
 */
export function monthGrid(year: number, month: number): { date: string; inMonth: boolean }[] {
  const pad = (n: number) => String(n).padStart(2, '0')
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const first = new Date(year, month, 1)
  // getDay() is Sunday-first; the grid starts on Monday.
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year, month, 1 - lead)
  const out: { date: string; inMonth: boolean }[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    out.push({ date: iso(d), inMonth: d.getMonth() === month })
    // Six rows only when the month needs them.
    if (i >= 34 && i % 7 === 6 && d.getMonth() !== month) break
  }
  return out
}
