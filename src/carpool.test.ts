import { describe, expect, it } from 'vitest'
import { carpoolIdFromPath, keysFor, loadMe, saveKeys, saveMe, tokenFor, type KeyValue } from './carpool'

function memory(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  }
}

const DAY = 24 * 60 * 60 * 1000

describe('carpool links', () => {
  it('know a carpool path when they see one', () => {
    expect(carpoolIdFromPath('/carpool/H7rW2P9l4fV')).toBe('H7rW2P9l4fV')
    expect(carpoolIdFromPath('/carpool/H7rW2P9l4fV/')).toBe('H7rW2P9l4fV')
    expect(carpoolIdFromPath('/carpool/short')).toBeNull()
    expect(carpoolIdFromPath('/')).toBeNull()
  })
})

describe('the keys a device holds', () => {
  it('keep each carpool apart', () => {
    const store = memory()
    saveKeys('AAAAAAAAAAA', { admin: 'a', me: 'p1', tokens: {} }, store)
    saveKeys('BBBBBBBBBBB', { me: 'p2', tokens: { p2: 'b' } }, store)
    expect(keysFor('AAAAAAAAAAA', store).admin).toBe('a')
    expect(keysFor('BBBBBBBBBBB', store).tokens.p2).toBe('b')
    expect(keysFor('CCCCCCCCCCC', store)).toEqual({ tokens: {} })
  })

  it("edit a card with its own token, or else the organizer's", () => {
    expect(tokenFor({ admin: 'a', tokens: { p1: 't1' } }, 'p1')).toBe('t1')
    expect(tokenFor({ admin: 'a', tokens: {} }, 'p9')).toBe('a')
    expect(tokenFor({ tokens: {} }, 'p9')).toBeUndefined()
  })

  it('survive storage that throws', () => {
    const broken: KeyValue = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {},
    }
    expect(keysFor('AAAAAAAAAAA', broken)).toEqual({ tokens: {} })
    expect(() => saveKeys('AAAAAAAAAAA', { tokens: {} }, broken)).not.toThrow()
  })
})

describe('remember me', () => {
  const me = {
    name: 'Priya',
    start: { placeId: 'ChIJabc', lat: 47.27, lng: -122.49, fetchedAt: 0 },
    canDrive: false,
    seats: 0,
    modes: { transit: true, taxi: true },
  }

  it('comes back as it was saved', () => {
    const store = memory()
    const now = Date.UTC(2026, 8, 11)
    saveMe({ ...me, start: { ...me.start, fetchedAt: now - DAY } }, store)
    expect(loadMe(now, store)?.start?.placeId).toBe('ChIJabc')
  })

  it('forgets a start older than 30 days, and keeps the rest', () => {
    const store = memory()
    const now = Date.UTC(2026, 8, 11)
    saveMe({ ...me, start: { ...me.start, fetchedAt: now - 31 * DAY } }, store)
    expect(loadMe(now, store)).toMatchObject({ name: 'Priya', start: null, canDrive: false })
  })

  it('can be forgotten', () => {
    const store = memory()
    saveMe(me, store)
    saveMe(null, store)
    expect(loadMe(Date.now(), store)).toBeNull()
  })
})
