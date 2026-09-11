import { describe, expect, it } from 'vitest'
import type { RiderStubData } from '../components/RiderStub'
import { packJson, unpackJson } from './shareLink'
import { decodeStub, encodeStub } from './stubLink'

const stub: RiderStubData = {
  riderName: 'Zoë',
  serial: 'NO 0421',
  dateLabel: 'SAT, SEP 12',
  from: 'Proctor District',
  to: 'Chateau Ste. Michelle Winery',
  out: [
    { time: '12:41 PM', text: 'drive to Tukwila park & ride (≈38 min) and park' },
    { time: '1:19 PM', text: 'hop in with me (your car stays there till the ride home)' },
    { time: '2:00 PM', text: 'arrive · Chateau Ste. Michelle Winery' },
  ],
  home: [{ time: '6:32 PM', text: 'I drop you back at your car (Tukwila park & ride)' }],
  share: '$3.06',
  navUrl: 'https://www.google.com/maps/dir/?api=1&destination=47.46,-122.26&travelmode=driving',
}

describe('stub links', () => {
  it('round-trips a ticket, names outside ASCII included', () => {
    expect(decodeStub(encodeStub(stub))).toEqual(stub)
  })

  it('rejects every truncated copy of a real link', () => {
    const raw = encodeStub(stub)
    for (let n = 0; n < raw.length; n++) {
      expect(decodeStub(raw.slice(0, n)), `cut at ${n} of ${raw.length}`).toBeNull()
    }
  })

  it('stamps new links with the version they were written in', () => {
    expect(unpackJson<{ v: number }>(encodeStub(stub)).v).toBe(1)
  })

  it('still reads tickets sent before links carried a version', () => {
    expect(decodeStub(packJson(stub))).toEqual(stub)
  })

  it('refuses a version it was never taught', () => {
    expect(decodeStub(packJson({ v: 2, ...stub }))).toBeNull()
  })

  it('rejects a payload that decodes but is not a ticket', () => {
    expect(decodeStub(packJson({ riderName: 'Theo' }))).toBeNull()
    expect(decodeStub(packJson({ ...stub, out: 'nope' }))).toBeNull()
    expect(decodeStub('!!!')).toBeNull()
  })
})
