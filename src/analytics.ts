/** Where visits are counted: the canonical site, not the workers.dev fallback or a local build. */
const SITE = 'shotgunride.app'

/**
 * Trip and ticket links carry names and places after the #, so nothing that
 * might read the page's address gets loaded on one of those.
 */
export function analyticsAllowed(host: string, hash: string): boolean {
  return host === SITE && !/[#&](stub|trip)=/.test(hash)
}

/**
 * Cloudflare Web Analytics: counts visits, sets no cookies and follows no one
 * across sites, so it needs no consent banner. The site is in manual (JS
 * snippet) mode because automatic injection would also fire on ticket links,
 * which the edge can't tell apart — the # never reaches it.
 */
export function startAnalytics(): void {
  const token = import.meta.env.VITE_CF_BEACON_TOKEN
  if (!import.meta.env.PROD || !token) return
  if (!analyticsAllowed(window.location.hostname, window.location.hash)) return
  const script = document.createElement('script')
  // The same module script Cloudflare's snippet uses.
  script.type = 'module'
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js'
  // No history-API tracking: the app never changes its address, and a stray
  // hash change must not turn into a reported page view.
  script.dataset.cfBeacon = JSON.stringify({ token, spa: false })
  document.head.appendChild(script)
}
