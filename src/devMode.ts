const KEY = 'shotgun.dev'
const PASTED_KEY = 'shotgun.gmaps-key'

/**
 * Developer mode: shows the controls that only make sense to whoever is
 * building this — the API key field, the sign-finish switch and the presets.
 *
 * It exists only in a local dev build. A deployed build carries its own key,
 * and a friend opening the link should see a trip planner, not a settings
 * panel asking for Google credentials they don't have. Production compiles
 * all of it out rather than hiding it behind a switch anyone could flip.
 */
export function devMode(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setDevMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // private mode — the preference just won't survive a reload
  }
}

/**
 * The key the app should run on.
 *
 * In a dev build, a key pasted into the glovebox wins, so a developer can spend
 * their own quota instead of the deployment's. Otherwise the build-time key,
 * injected at deploy with `VITE_GMAPS_KEY=… npm run build`. Neither present
 * means demo mode, which is the right answer for a local checkout with nothing
 * configured.
 *
 * Note the deployed key is readable in the bundle — unavoidable for the Maps JS
 * SDK, which is why it has to be HTTP-referrer restricted and capped by daily
 * quota in the Cloud console rather than kept secret.
 */
export function resolveApiKey(): string {
  return pastedKey() || (import.meta.env.VITE_GMAPS_KEY ?? '')
}

/**
 * True when this browser runs on a key pasted into the glovebox. That spends
 * the developer's own quota, not the deployment's, so the app's shared plan
 * budget doesn't apply to it.
 */
export function usingOwnKey(): boolean {
  return pastedKey() !== ''
}

/** Remember (or forget) the key pasted into the glovebox. Dev builds only. */
export function saveApiKey(key: string): void {
  try {
    if (key) localStorage.setItem(PASTED_KEY, key)
    else localStorage.removeItem(PASTED_KEY)
  } catch {
    // private mode etc. — the key just won't persist
  }
}

function pastedKey(): string {
  // Production has no key field, so a key pasted during an old visit must not
  // quietly take over — or skip the shared plan budget.
  if (!import.meta.env.DEV) return ''
  try {
    return localStorage.getItem(PASTED_KEY) ?? ''
  } catch {
    return ''
  }
}
