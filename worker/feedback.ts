import { limit } from './claim'
import { crossSite, json } from './http'
import { isPerson } from './turnstile'

/*
 * Help & feedback: what someone writes on the site, emailed to its inbox.
 * Cloudflare Email Routing sends to a verified destination address for free,
 * and the address stays out of the repo as the FEEDBACK_TO secret. Nothing is
 * stored — the email is the record.
 */

export interface Feedback {
  message: string
  /** Where to answer, when they gave one. */
  email?: string
  /** What the page said about itself, when they let it (src/feedback.ts). */
  details?: string
}

export const MESSAGE_MAX = 2000
const DETAILS_MAX = 4000
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/

/** A message worth sending, or null. Details too long are cut, never refused. */
export function readFeedback(body: unknown): Feedback | null {
  const b = body as Record<string, unknown> | null
  if (!b || typeof b !== 'object') return null
  const message = typeof b.message === 'string' ? b.message.trim() : ''
  if (!message || message.length > MESSAGE_MAX) return null
  const email = typeof b.email === 'string' ? b.email.trim() : ''
  if (email && (email.length > 254 || !EMAIL.test(email))) return null
  const details = typeof b.details === 'string' ? b.details.trim().slice(0, DETAILS_MAX) : ''
  return { message, ...(email ? { email } : {}), ...(details ? { details } : {}) }
}

/** The email it becomes: the message first, then who to answer and what the page said. */
export function feedbackEmail(f: Feedback): { subject: string; text: string } {
  // One line, no control characters: it goes in a header.
  const first = f.message.split('\n')[0].replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  const subject = `Shotgun feedback: ${first.length > 60 ? `${first.slice(0, 59)}…` : first}`
  const text = [
    f.message,
    '',
    f.email ? `Reply to: ${f.email}` : 'No email given.',
    ...(f.details ? ['', '— The page —', f.details] : []),
  ].join('\n')
  return { subject, text }
}

export async function feedbackRoute(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (crossSite(request)) return json({ error: 'Forbidden' }, 403)
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const f = readFeedback(body)
  if (!f) return json({ error: 'Write a message, and check the email address if you gave one.' }, 400)
  if (!(await isPerson(env, body?.turnstile, request.headers.get('CF-Connecting-IP')))) {
    return json({ error: "Couldn't confirm you're a person — try the check again." }, 403)
  }

  // Whatever goes wrong from here, the message reaches the Worker's logs, so
  // nothing anyone took the time to write is lost.
  const logged = JSON.stringify(f)
  const to = env.FEEDBACK_TO?.trim()
  if (!to || !env.FEEDBACK) {
    console.error('[feedback] FEEDBACK_TO or the FEEDBACK binding is missing. The message:', logged)
    return json({ error: "Feedback can't be sent from here yet." }, 503)
  }
  // A day's worth, so a flood can't bury the inbox.
  const budget = env.PLAN_BUDGET.get(env.PLAN_BUDGET.idFromName('feedback'))
  if (!(await budget.countToday(limit(env.FEEDBACK_DAY, 50)))) {
    console.error('[feedback] over the day’s cap. The message:', logged)
    return json({ error: 'Too much feedback today.' }, 429)
  }

  const { subject, text } = feedbackEmail(f)
  try {
    await env.FEEDBACK.send({
      from: { email: env.FEEDBACK_FROM?.trim() || 'feedback@shotgunride.app', name: 'Shotgun feedback' },
      to,
      subject,
      text,
      ...(f.email ? { replyTo: f.email } : {}),
    })
  } catch (e) {
    const err = e as { code?: string; message?: string }
    console.error('[feedback] send failed:', err.code ?? '', err.message ?? String(e), 'The message:', logged)
    return json({ error: "Couldn't send it just now." }, 502)
  }
  return json({ ok: true })
}
