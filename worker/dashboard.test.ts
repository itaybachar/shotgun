import { describe, expect, it } from 'vitest'
import { handle } from './api'

describe('/api/dashboard', () => {
  const get = (method = 'GET') => handle(new Request('https://shotgunride.app/api/dashboard', { method }), {} as Env)

  it('serves the page to anyone, without touching the counters or the secret', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-robots-tag')).toBe('noindex')
    const html = await res.text()
    // The page reads the counts from /api/stats with the visitor's own token; none are baked in.
    expect(html).toContain('/api/stats?days=')
    expect(html).not.toMatch(/carpool_created":\s*\d/)
  })

  it('may fetch nothing but our own stats, and holds no other address', async () => {
    const res = await get()
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'")
    expect(await res.text()).not.toMatch(/https?:\/\//)
  })

  it('answers only GET', async () => {
    expect((await get('POST')).status).toBe(405)
  })
})
