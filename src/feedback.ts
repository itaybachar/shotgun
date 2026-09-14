/*
 * What a Help & feedback message carries besides the words: a short, readable
 * account of the page it was sent from. Pages say what they know while they're
 * on screen (setFeedbackContext); the rest — address, version, browser, what
 * the page is showing, errors the browser caught — is read when it's sent.
 * Keys and tokens never go in, nor the part of a link after #, which holds a
 * trip or a ticket.
 */

export type Fact = string | number | boolean | null | undefined
export type Facts = Record<string, Fact>

const contexts = new Map<string, Facts>()

/** A page's facts, under its own name; null takes them away when the page goes. */
export function setFeedbackContext(name: string, facts: Facts | null): void {
  if (facts) contexts.set(name, facts)
  else contexts.delete(name)
}

const ERRORS_KEPT = 5
const errors: string[] = []

/** Remembers the last few errors the browser reports, from startup. */
export function watchErrors(target: Pick<Window, 'addEventListener'> = window): void {
  const note = (text: string) => {
    const line = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!line || errors[errors.length - 1] === line) return
    errors.push(line)
    if (errors.length > ERRORS_KEPT) errors.shift()
  }
  target.addEventListener('error', (e) => note((e as ErrorEvent).message || String((e as ErrorEvent).error ?? 'error')))
  target.addEventListener('unhandledrejection', (e) => {
    const reason = (e as PromiseRejectionEvent).reason
    note(`unhandled: ${reason instanceof Error ? reason.message : String(reason)}`)
  })
}

/** The errors remembered so far, oldest first. */
export const recentErrors = (): string[] => [...errors]

export interface PageFacts {
  path: string
  version: string
  now: Date
  timeZone: string
  browser: string
  screen: string
  language: string
  /** The page's own facts, by name. */
  contexts: [string, Facts][]
  /** Warnings and errors the page is showing, as they read. */
  showing: string[]
  errors: string[]
}

/** "people 5 · round trip": a true fact is its name, and a false or empty one isn't said. */
const factLine = (facts: Facts) =>
  Object.entries(facts)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .map(([k, v]) => (v === true ? k : `${k} ${v}`))
    .join(' · ')

/** The details block, as the email shows it and the form previews it. */
export function formatDetails(p: PageFacts): string {
  const lines = [
    `Page: ${p.path}`,
    `Version: ${p.version}`,
    `Sent: ${p.now.toISOString()} (${p.timeZone})`,
    ...p.contexts.map(([name, facts]) => `${name[0].toUpperCase()}${name.slice(1)}: ${factLine(facts)}`),
    ...(p.showing.length ? [`Showing: ${p.showing.map((s) => `“${s}”`).join(' ')}`] : []),
    ...(p.errors.length ? [`Errors: ${p.errors.join(' | ')}`] : []),
    `Browser: ${p.browser} · ${p.screen} · ${p.language}`,
  ]
  return lines.join('\n')
}

declare const __APP_VERSION__: string | undefined

/** The details for the page as it is right now. */
export function currentDetails(): string {
  const showing = [...document.querySelectorAll('.error-strip, .degraded-strip, .notice, .closed-lead')]
    .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter(Boolean)
  return formatDetails({
    path: window.location.pathname,
    version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    now: new Date(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    browser: navigator.userAgent,
    screen: `${window.innerWidth}×${window.innerHeight}`,
    language: navigator.language,
    contexts: [...contexts.entries()],
    showing: [...new Set(showing)].slice(0, 6),
    errors: recentErrors(),
  })
}

export type SendResult = { ok: true } | { ok: false; error: string }

export async function sendFeedback(input: {
  message: string
  email: string
  details: string | null
  turnstile: string
}): Promise<SendResult> {
  try {
    const res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: input.message,
        ...(input.email.trim() ? { email: input.email.trim() } : {}),
        ...(input.details ? { details: input.details } : {}),
        turnstile: input.turnstile,
      }),
    })
    if (res.ok) return { ok: true }
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    return { ok: false, error: data.error ?? "Couldn't send it just now." }
  } catch {
    return { ok: false, error: "Couldn't reach Shotgun." }
  }
}
