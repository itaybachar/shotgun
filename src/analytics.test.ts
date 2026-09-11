import { describe, expect, it } from 'vitest'
import { analyticsAllowed } from './analytics'

describe('analyticsAllowed', () => {
  it('counts an ordinary visit', () => {
    expect(analyticsAllowed('')).toBe(true)
    expect(analyticsAllowed('#')).toBe(true)
  })

  it('stays off trip and ticket links, which carry names and places', () => {
    expect(analyticsAllowed('#stub=eyJyaWRlck5hbWUi')).toBe(false)
    expect(analyticsAllowed('#trip=eyJ2IjoxLCJvcmln')).toBe(false)
    expect(analyticsAllowed('#utm=chat&stub=eyJ')).toBe(false)
  })
})
