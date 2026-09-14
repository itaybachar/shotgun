import { describe, expect, it } from 'vitest'
import { hashToken } from './model'
import { RELAY_MAX, relayMessage } from './relay'

describe('handing options over between pages', () => {
  const adminHash = 'admin-hash'
  const hash = async (t: string) => (t === 'the-admin-token' ? adminHash : 'someone-else')
  const options = { type: 'options', token: 'the-admin-token', basedOn: 4, riders: { pPriya000: { out: [] } } }

  it('passes on a request for options from anyone', async () => {
    expect(await relayMessage(JSON.stringify({ type: 'want-options', extra: 'dropped' }), adminHash, hash)).toBe(
      '{"type":"want-options"}',
    )
  })

  it("forwards the organizer's options, and never their token", async () => {
    const out = await relayMessage(JSON.stringify(options), adminHash, hash)
    expect(JSON.parse(out!)).toEqual({ type: 'options', basedOn: 4, riders: { pPriya000: { out: [] } } })
    expect(out).not.toContain('the-admin-token')
  })

  it("passes on what the rider's page needs to know about a list, as it was sent", async () => {
    const riders = { pPriya000: { out: [], incomplete: true } }
    const out = await relayMessage(JSON.stringify({ ...options, riders }), adminHash, hash)
    expect(JSON.parse(out!).riders).toEqual(riders)
  })

  it('drops options from anyone but the organizer', async () => {
    expect(await relayMessage(JSON.stringify({ ...options, token: 'a-guess' }), adminHash, hash)).toBeNull()
    expect(await relayMessage(JSON.stringify({ ...options, token: undefined }), adminHash, hash)).toBeNull()
  })

  it('drops anything that is not a well-formed message', async () => {
    expect(await relayMessage('not json', adminHash, hash)).toBeNull()
    expect(await relayMessage(new ArrayBuffer(8), adminHash, hash)).toBeNull()
    expect(await relayMessage(JSON.stringify({ type: 'carpool' }), adminHash, hash)).toBeNull()
    expect(await relayMessage(JSON.stringify({ ...options, riders: { '../../etc': {} } }), adminHash, hash)).toBeNull()
    expect(await relayMessage('x'.repeat(RELAY_MAX + 1), adminHash, hash)).toBeNull()
  })

  it('checks the token the way every other admin action does', async () => {
    const real = await hashToken('the-admin-token')
    expect(await relayMessage(JSON.stringify(options), real, hashToken)).not.toBeNull()
  })
})
