import type { CostSettings } from '../types'
import { KM_PER_MILE } from './schedule'

export function gasCostUSD(distanceKm: number, s: CostSettings): number {
  const miles = distanceKm / KM_PER_MILE
  return (miles / s.mpg) * s.gasPricePerGallon
}

export function splitEvenUSD(total: number, people: number): number {
  return people > 0 ? total / people : total
}
