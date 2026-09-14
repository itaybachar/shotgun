import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handle } from './api'
import { feedbackEmail, MESSAGE_MAX, readFeedback } from './feedback'

// Cloudflare's siteverify, stubbed: any token but "bad" is a person's.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const { response } = JSON.parse(String(init.body)) as { response: string }
      return Response.json({ success: response !== 'bad' })
    }),
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The Worker's env with the email binding and the day's counter standing in. */
function feedbackEnv(vars: Record<string, string> = {}, cap = Infinity) {
  const sent: Parameters<SendEmail['send']>[0][] = []
  let counted = 0
  const env = {
    TURNSTILE_SECRET: 'secret',
    FEEDBACK_TO: 'itay@example.com',
    FEEDBACK_FROM: 'feedback@shotgunride.app',
    FEEDBACK: { send: async (m: Parameters<SendEmail['send']>[0]) => (sent.push(m), { messageId: 'm1' }) },
    PLAN_BUDGET: {
      idFromName: (name: string) => name,
      get: () => ({ countToday: async (max: number) => ++counted <= Math.min(max, cap) }),
    },
    ...vars,
  } as unknown as Env
  return { env, sent }
}

const post = (body: unknown, site: string | null = 'same-origin') =>
  new Request('https://shotgunride.app/api/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(site ? { 'Sec-Fetch-Site': site } : {}) },
    body: JSON.stringify(body),
  })

describe('reading feedback', () => {
  it('takes a message, and an email and details when given', () => {
    expect(readFeedback({ message: '  The plan button did nothing  ' })).toEqual({ message: 'The plan button did nothing' })
    expect(readFeedback({ message: 'hi', email: 'maya@example.com', details: 'Page: /trips' })).toEqual({
      message: 'hi',
      email: 'maya@example.com',
      details: 'Page: /trips',
    })
  })

  it('refuses no message, too long a message, or an email that is not one', () => {
    expect(readFeedback({ message: '   ' })).toBeNull()
    expect(readFeedback({ message: 'x'.repeat(MESSAGE_MAX + 1) })).toBeNull()
    expect(readFeedback({ message: 'hi', email: 'maya at example' })).toBeNull()
    expect(readFeedback({ message: 'hi', email: 'a@b.com\nBcc: x@y.com' })).toBeNull()
    expect(readFeedback(null)).toBeNull()
  })
})

describe('the email it becomes', () => {
  it("leads with the message's first line, and keeps it to one header line", () => {
    const { subject, text } = feedbackEmail({ message: 'Plan broke\u0007 twice\nSecond line', email: 'maya@example.com', details: 'Page: /' })
    expect(subject).toBe('Shotgun feedback: Plan broke  twice')
    expect(text).toBe('Plan broke\u0007 twice\nSecond line\n\nReply to: maya@example.com\n\n— The page —\nPage: /')
    expect(feedbackEmail({ message: 'y'.repeat(80) }).subject).toHaveLength('Shotgun feedback: '.length + 60)
  })
})

describe('sending feedback', () => {
  it('emails the inbox, with the sender to reply to', async () => {
    const { env, sent } = feedbackEnv()
    const res = await handle(post({ message: 'Love it', email: 'maya@example.com', turnstile: 'a-person' }), env)
    expect(res.status).toBe(200)
    expect(sent).toEqual([
      expect.objectContaining({
        to: 'itay@example.com',
        from: { email: 'feedback@shotgunride.app', name: 'Shotgun feedback' },
        replyTo: 'maya@example.com',
        subject: 'Shotgun feedback: Love it',
      }),
    ])
  })

  it('only for a person, only from the site, and only a real message', async () => {
    const { env, sent } = feedbackEnv()
    expect((await handle(post({ message: 'hi', turnstile: 'bad' }), env)).status).toBe(403)
    expect((await handle(post({ message: 'hi', turnstile: 'a-person' }, 'cross-site'), env)).status).toBe(403)
    expect((await handle(post({ message: '', turnstile: 'a-person' }), env)).status).toBe(400)
    expect((await handle(new Request('https://shotgunride.app/api/feedback'), env)).status).toBe(405)
    expect(sent).toEqual([])
  })

  it("says so when it isn't set up, and when the day's feedback is used up", async () => {
    const unset = feedbackEnv({ FEEDBACK_TO: '' })
    expect((await handle(post({ message: 'hi', turnstile: 'a-person' }), unset.env)).status).toBe(503)
    const capped = feedbackEnv({}, 1)
    expect((await handle(post({ message: 'one', turnstile: 'a-person' }), capped.env)).status).toBe(200)
    expect((await handle(post({ message: 'two', turnstile: 'a-person' }), capped.env)).status).toBe(429)
    expect(capped.sent).toHaveLength(1)
  })

  it('reports a failed send without losing the message from the logs', async () => {
    const { env } = feedbackEnv()
    ;(env.FEEDBACK as unknown as { send: () => Promise<never> }).send = async () => {
      throw Object.assign(new Error('destination not verified'), { code: 'E_RECIPIENT_NOT_VERIFIED' })
    }
    const res = await handle(post({ message: 'Lost?', turnstile: 'a-person' }), env)
    expect(res.status).toBe(502)
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('Lost?')
  })
})
