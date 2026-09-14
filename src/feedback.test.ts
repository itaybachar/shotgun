import { describe, expect, it } from 'vitest'
import { formatDetails, recentErrors, watchErrors, type PageFacts } from './feedback'

const page = (patch: Partial<PageFacts> = {}): PageFacts => ({
  path: '/carpool/qTcKdjSTEkY',
  version: 'a5aeb23',
  now: new Date('2026-09-14T16:05:00Z'),
  timeZone: 'America/Los_Angeles',
  browser: 'Mozilla/5.0',
  screen: '390×844',
  language: 'en-US',
  contexts: [],
  showing: [],
  errors: [],
  ...patch,
})

describe('what a feedback message says about the page', () => {
  it('reads as a few labelled lines', () => {
    expect(formatDetails(page())).toBe(
      [
        'Page: /carpool/qTcKdjSTEkY',
        'Version: a5aeb23',
        'Sent: 2026-09-14T16:05:00.000Z (America/Los_Angeles)',
        'Browser: Mozilla/5.0 · 390×844 · en-US',
      ].join('\n'),
    )
  })

  it("says a page's facts, a true one by name and a false or empty one not at all", () => {
    const text = formatDetails(
      page({
        contexts: [
          ['trip', { id: 'qTcKdjSTEkY', people: 5, 'round trip': true, 'unsaved changes': false, plan: '', role: undefined }],
        ],
      }),
    )
    expect(text).toContain('Trip: id qTcKdjSTEkY · people 5 · round trip\n')
  })

  it('quotes what the page is showing and lists the errors it caught', () => {
    const text = formatDetails(
      page({ showing: ["Some lookups failed, so this plan wasn't sent."], errors: ['TypeError: x is undefined'] }),
    )
    expect(text).toContain("Showing: “Some lookups failed, so this plan wasn't sent.”")
    expect(text).toContain('Errors: TypeError: x is undefined')
  })
})

describe('the errors a report remembers', () => {
  it('keeps the last few, once each in a row', () => {
    const handlers: Record<string, (e: unknown) => void> = {}
    watchErrors({ addEventListener: ((type: string, fn: (e: unknown) => void) => (handlers[type] = fn)) as Window['addEventListener'] })
    for (const n of [1, 1, 2, 3, 4, 5, 6]) handlers.error({ message: `boom ${n}` })
    handlers.unhandledrejection({ reason: new Error('lost') })
    expect(recentErrors()).toEqual(['boom 3', 'boom 4', 'boom 5', 'boom 6', 'unhandled: lost'])
  })
})
