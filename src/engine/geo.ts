import type { LatLng } from '../types'

const EARTH_R_KM = 6371
const rad = (d: number) => (d * Math.PI) / 180

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_R_KM * Math.asin(Math.sqrt(s))
}

export function pathLengthKm(path: LatLng[]): number {
  let total = 0
  for (let i = 1; i < path.length; i++) total += haversineKm(path[i - 1], path[i])
  return total
}

export interface PathSample {
  point: LatLng
  fraction: number
}

/** Interpolated points at the given fractions (0..1) of the path's cumulative length. */
export function samplePath(path: LatLng[], fractions: number[]): PathSample[] {
  if (path.length < 2) return []
  const cum: number[] = [0]
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + haversineKm(path[i - 1], path[i]))
  }
  const total = cum[cum.length - 1]
  if (total === 0) return []

  return fractions.map((fraction) => {
    const target = fraction * total
    let i = 1
    while (i < cum.length - 1 && cum[i] < target) i++
    const segLen = cum[i] - cum[i - 1]
    const t = segLen === 0 ? 0 : (target - cum[i - 1]) / segLen
    const a = path[i - 1]
    const b = path[i]
    return {
      point: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t },
      fraction,
    }
  })
}

/** Drop samples closer than minKm to an already-kept one (keeps earlier ones). */
export function dedupeSamples(samples: PathSample[], minKm: number): PathSample[] {
  const kept: PathSample[] = []
  for (const s of samples) {
    if (kept.every((k) => haversineKm(k.point, s.point) >= minKm)) kept.push(s)
  }
  return kept
}

/** Fraction along `path` of the point nearest to `p` — cheap projection for schematic display. */
export function nearestFraction(path: LatLng[], p: LatLng): number {
  if (path.length < 2) return 0
  const cum: number[] = [0]
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + haversineKm(path[i - 1], path[i]))
  }
  const total = cum[cum.length - 1]
  if (total === 0) return 0
  let bestIdx = 0
  let bestDist = Infinity
  path.forEach((pt, i) => {
    const d = haversineKm(pt, p)
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  })
  return cum[bestIdx] / total
}

/** Run async fn over items with bounded concurrency, preserving order of results. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
