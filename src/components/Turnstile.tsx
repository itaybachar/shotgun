import { useEffect, useRef } from 'react'

/** Cloudflare's always-pass test key stands in on a dev build; production sets its own. */
const SITE_KEY =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.DEV ? '1x00000000000000000000AA' : '')

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string
  remove(id: string): void
}

let loading: Promise<TurnstileApi> | null = null

/** Cloudflare's script, loaded once and only when someone saves a trip or sends feedback. */
function load(): Promise<TurnstileApi> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => {
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile
      if (api) resolve(api)
      else reject(new Error('Turnstile did not load'))
    }
    script.onerror = () => {
      loading = null
      reject(new Error('Turnstile did not load'))
    }
    document.head.appendChild(script)
  })
  return loading
}

/**
 * The check that you're a person before a carpool is started or feedback is
 * sent. Reports its token, or null once it expires or fails; each token is good
 * for one try, so the parent remounts this (a new `key`) after a refused attempt.
 * `action` labels the check in Cloudflare's analytics.
 */
export default function Turnstile({
  onToken,
  action = 'start-carpool',
}: {
  onToken: (token: string | null) => void
  action?: string
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const report = useRef(onToken)
  report.current = onToken

  useEffect(() => {
    if (!SITE_KEY || !box.current) return
    let id: string | null = null
    let gone = false
    void load()
      .then((api) => {
        if (gone || !box.current) return
        id = api.render(box.current, {
          sitekey: SITE_KEY,
          action,
          callback: (token: string) => report.current(token),
          'expired-callback': () => report.current(null),
          'error-callback': () => report.current(null),
        })
      })
      .catch(() => report.current(null))
    return () => {
      gone = true
      if (id) void load().then((api) => api.remove(id as string))
    }
  }, [])

  return <div className="turnstile-box" ref={box} />
}
