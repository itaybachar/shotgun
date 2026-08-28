/**
 * Two finishes of the same sign. Structure is identical between them —
 * only the personality layer (display face, glow, chunk) changes.
 */
export type Skin = 'plate' | 'neon'

const KEY = 'shotgun.skin'

export function loadSkin(): Skin {
  try {
    return localStorage.getItem(KEY) === 'plate' ? 'plate' : 'neon'
  } catch {
    return 'neon'
  }
}

export function saveSkin(skin: Skin): void {
  try {
    localStorage.setItem(KEY, skin)
  } catch {
    // private mode — the skin just won't persist
  }
}
