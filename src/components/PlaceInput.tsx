import { useEffect, useRef, useState } from 'react'
import type { Place } from '../types'
import type { PlaceSuggestion, RoutingProvider } from '../providers/RoutingProvider'
import Icon from './Icons'
import GoogleMapsCredit from './GoogleMapsCredit'

interface Props {
  label: string
  placeholder?: string
  value: Place | null
  onChange: (p: Place | null) => void
  provider: RoutingProvider
}

/**
 * What the field shows for a place: its whole address, led by its name when the
 * address doesn't already start with it. The same street exists in many towns,
 * and the town is how you see you picked the right one.
 */
function lineOf(p: Place | null): string {
  if (!p) return ''
  if (!p.address) return p.name
  return p.address.startsWith(p.name) ? p.address : `${p.name}, ${p.address}`
}

export default function PlaceInput({ label, placeholder, value, onChange, provider }: Props) {
  const [text, setText] = useState(lineOf(value))
  const [sugs, setSugs] = useState<PlaceSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  const dirtyRef = useRef(false)
  const seqRef = useRef(0)
  // One autocomplete session per input, stable for the life of the field, so
  // several inputs on screen don't interleave and invalidate each other.
  const sessionRef = useRef(`place-${Math.random().toString(36).slice(2)}`)

  useEffect(() => {
    if (!dirtyRef.current) setText(lineOf(value))
  }, [value])

  useEffect(() => {
    if (!dirtyRef.current) return
    const q = text.trim()
    if (q.length < 2) {
      setSugs([])
      setOpen(false)
      return
    }
    const seq = ++seqRef.current
    const t = setTimeout(async () => {
      try {
        const res = await provider.suggest(q, sessionRef.current)
        if (seq !== seqRef.current) return
        setSugs(res)
        setNote(
          res.length === 0
            ? provider.id === 'mock'
              ? 'No demo matches — try “Manhattan”, “Hoboken”, “Cherry Hill”…'
              : 'No matches found.'
            : null,
        )
        setHi(0)
        setOpen(true)
      } catch (e) {
        if (seq !== seqRef.current) return
        setSugs([])
        setNote(`Search failed: ${(e as Error).message}`)
        setOpen(true)
      }
    }, 250)
    return () => clearTimeout(t)
  }, [text, provider])

  async function pick(s: PlaceSuggestion) {
    setOpen(false)
    dirtyRef.current = false
    try {
      const place = await provider.resolve(s.id, sessionRef.current)
      setText(lineOf(place))
      onChange(place)
    } catch (e) {
      setNote((e as Error).message)
      setOpen(true)
    }
  }

  return (
    <div className="field place-input">
      <label>{label}</label>
      <input
        type="text"
        value={text}
        placeholder={placeholder ?? 'Search a place…'}
        onChange={(e) => {
          dirtyRef.current = true
          setText(e.target.value)
          if (value) onChange(null)
        }}
        onFocus={() => {
          if (sugs.length && dirtyRef.current) setOpen(true)
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !sugs.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setHi((h) => Math.min(h + 1, sugs.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setHi((h) => Math.max(h - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            void pick(sugs[hi])
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      {value && (
        <button
          type="button"
          className="clear-btn"
          aria-label="Clear"
          onClick={() => {
            dirtyRef.current = false
            setText('')
            onChange(null)
          }}
        >
          <Icon name="close" size={16} />
        </button>
      )}
      {open && (
        <ul className="suggestions">
          {sugs.map((s, i) => (
            <li
              key={s.id}
              className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                void pick(s)
              }}
            >
              {s.primary}
              {s.secondary && <small>{s.secondary}</small>}
            </li>
          ))}
          {note && <li className="empty">{note}</li>}
          {/* Autocomplete predictions are Google content shown off a map. */}
          {provider.id === 'google' && sugs.length > 0 && (
            <li className="suggest-credit">
              <GoogleMapsCredit />
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
