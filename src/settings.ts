import type { CostSettings } from './types'

export const COSTS_STORAGE = 'shotgun.costs'

export const DEFAULT_SETTINGS: CostSettings = {
  mpg: 25,
  gasPricePerGallon: 3.2,
  taxiBase: 3,
  taxiPerMile: 2.5,
  taxiPerMinute: 0.6,
  pickupBufferMin: 3,
  driverWeight: 2.5,
  manualTollsUSD: 0,
}

/** The glovebox figures this device keeps, over the defaults. */
export function loadSettings(): CostSettings {
  try {
    const raw = localStorage.getItem(COSTS_STORAGE)
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS
  } catch {
    return DEFAULT_SETTINGS
  }
}
