import { describe, expect, it } from 'vitest'
import { markSeen, offerIntro } from './firstVisit'
import type { KeyValue } from './carpool'

function store(seed: Record<string, string> = {}): KeyValue & { data: Record<string, string> } {
  const data = { ...seed }
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v
    },
    removeItem: (k) => {
      delete data[k]
    },
  }
}

describe('offerIntro', () => {
  it('shows the introduction to someone arriving cold', () => {
    expect(offerIntro('', store())).toBe(true)
    expect(offerIntro('#', store())).toBe(true)
  })

  it('stops once it has been shown', () => {
    const s = store()
    markSeen(s)
    expect(offerIntro('', s)).toBe(false)
  })

  it('never shows it to someone who has a trip', () => {
    // The stronger signal, and the one that survives a cleared flag: anyone
    // who has started or joined a trip has already met the app.
    const s = store({ 'shotgun.carpools': JSON.stringify({ H7rW2P9l4fV: { tokens: {} } }) })
    expect(offerIntro('', s)).toBe(false)
  })

  it('stays out of the way of someone arriving on a trip link', () => {
    // #trip= loads straight into the planner, so unlike /carpool/ and #stub=
    // this one really does reach the page the introduction would open over.
    expect(offerIntro('#trip=eyJ2IjoxLCJvcmln', store())).toBe(false)
    expect(offerIntro('#utm=chat&trip=eyJ2IjoxLCJvcmln', store())).toBe(false)
  })

  it('survives storage being unavailable', () => {
    // Private mode: the introduction opens again, which is one closable dialog.
    expect(offerIntro('', null)).toBe(true)
    expect(() => markSeen(null)).not.toThrow()
  })
})
