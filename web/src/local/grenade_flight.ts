import type { Grenade } from '../pack/types'

export type flight_point = { tick: number; x: number; y: number; z: number }

export function flight_segments(flight: Grenade, rate: number): flight_point[][] {
  const points = flight.source_points
  if (!points?.length) return []
  const segments: flight_point[][] = [[points[0]]]
  const gap_limit = Math.max(2, Math.round(rate * .20))
  for (let i = 1; i < points.length; i++) {
    if (points[i].tick - points[i - 1].tick > gap_limit) segments.push([])
    segments[segments.length - 1].push(points[i])
  }
  return segments
}

export function flight_at(flight: Grenade, tick: number, rate: number): flight_point | null {
  const points = flight.source_points
  if (!points?.length || tick < points[0].tick || tick > points[points.length - 1].tick) return null
  let low = 0, high = points.length
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (points[middle].tick <= tick) low = middle
    else high = middle
  }
  const a = points[low], b = points[low + 1]
  if (!b || a.tick === tick) return a
  const time = b.tick - a.tick
  if (time <= 0 || time > Math.max(2, Math.round(rate * .20))) return null
  const u = (tick - a.tick) / time
  const bounce = flight.bounces?.some((at) => at >= a.tick && at <= b.tick)
  const z = a.z + (b.z - a.z) * u + (bounce ? 0 : .5 * 320 * (time / rate) ** 2 * u * (1 - u))
  return { tick, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z }
}
