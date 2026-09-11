/**
 * Whether a Turnstile token came from a person. A carpool is the one thing on
 * this site a script could create by the thousand, so starting one takes a
 * token. Fails closed: no secret, no answer from Cloudflare, no carpool.
 */
export async function isPerson(env: Env, token: unknown, ip: string | null): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET?.trim()
  if (!secret) {
    console.error('[turnstile] TURNSTILE_SECRET is not set')
    return false
  }
  if (typeof token !== 'string' || !token || token.length > 2048) return false
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(5000),
    })
    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] }
    if (data.success !== true) console.error('[turnstile] refused:', data['error-codes']?.join(', ') ?? res.status)
    return data.success === true
  } catch (e) {
    console.error('[turnstile] siteverify unreachable:', (e as Error).message)
    return false
  }
}
