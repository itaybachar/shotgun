import { describe, expect, it } from 'vitest'
import { analyticsAllowed } from './analytics'

describe('analyticsAllowed', () => {
  it('counts an ordinary visit to the site', () => {
    expect(analyticsAllowed('shotgunride.app', '')).toBe(true)
    expect(analyticsAllowed('shotgunride.app', '#')).toBe(true)
  })

  it('stays off trip and ticket links, which carry names and places', () => {
    expect(analyticsAllowed('shotgunride.app', '#stub=eyJyaWRlck5hbWUi')).toBe(false)
    expect(analyticsAllowed('shotgunride.app', '#trip=eyJ2IjoxLCJvcmln')).toBe(false)
    expect(analyticsAllowed('shotgunride.app', '#utm=chat&stub=eyJ')).toBe(false)
  })

  it('stays off carpool pages, whose address is the key to them', () => {
    expect(analyticsAllowed('shotgunride.app', '', '/carpool/H7rW2P9l4fV')).toBe(false)
    expect(analyticsAllowed('shotgunride.app', '', '/privacy')).toBe(true)
  })

  it('counts nothing off the canonical site', () => {
    expect(analyticsAllowed('shotgun.itay-bachar01.workers.dev', '')).toBe(false)
    expect(analyticsAllowed('localhost', '')).toBe(false)
  })
})
