import type { CostSettings } from '../types'
import { KM_PER_MILE } from './schedule'

/** Heuristic street-cab/rideshare fare — there is no public live-pricing API. Rates are user-editable. */
export function taxiFareUSD(distanceKm: number, durationMin: number, s: CostSettings): number {
  const miles = distanceKm / KM_PER_MILE
  return s.taxiBase + miles * s.taxiPerMile + durationMin * s.taxiPerMinute
}
