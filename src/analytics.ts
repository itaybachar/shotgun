/**
 * Trip and ticket links carry names and places after the #. Nothing that
 * might read the page's address gets loaded on one of those.
 */
export function analyticsAllowed(hash: string): boolean {
  return !/[#&](stub|trip)=/.test(hash)
}

/**
 * Cloudflare Web Analytics: counts visits, sets no cookies and follows no one
 * across sites, so it needs no consent banner. Only the deployed build loads
 * it, and only with a site token (VITE_CF_BEACON_TOKEN); a local checkout
 * reports nothing.
 */
export function startAnalytics(): void {
  const token = import.meta.env.VITE_CF_BEACON_TOKEN
  if (!import.meta.env.PROD || !token || !analyticsAllowed(window.location.hash)) return
  const script = document.createElement('script')
  script.defer = true
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js'
  // No history-API tracking: the app never changes its address, and a stray
  // hash change must not turn into a reported page view.
  script.dataset.cfBeacon = JSON.stringify({ token, spa: false })
  document.head.appendChild(script)
}
