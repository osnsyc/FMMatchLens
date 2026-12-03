import type { XgTimelinePoint } from "@/types/match"

export function latestChartMinute(points: readonly { minute: number }[]) {
  return points.reduce(
    (latest, { minute }) => Number.isFinite(minute) ? Math.max(latest, minute) : latest,
    0,
  )
}

export function matchChartAxis(latestMinute: number) {
  const end = Math.max(90, Math.ceil(latestMinute))
  const ticks = Array.from({ length: Math.floor(end / 15) + 1 }, (_, index) => index * 15)
  if (ticks.at(-1) !== end) ticks.push(end)
  return { end, ticks }
}

export function buildXgChartTimeline(
  points: readonly XgTimelinePoint[],
  currentMinute: number,
  home: number,
  away: number,
): XgTimelinePoint[] {
  const byMinute = new Map<number, XgTimelinePoint>([[0, { minute: 0, home: 0, away: 0 }]])
  for (const point of points) {
    if (Number.isFinite(point.minute) && point.minute >= 0) byMinute.set(point.minute, point)
  }

  // Snapshot history already follows the current replay frame. The displayed
  // clock can trail the last history point at a period boundary.
  const end = Math.max(0, currentMinute)
  if (end > latestChartMinute(points) || points.length === 0) {
    byMinute.set(end, { minute: end, home, away })
  }
  return [...byMinute.values()].sort((left, right) => left.minute - right.minute)
}

export function bucketMomentumMinutes(
  points: readonly { minute: number; value: number }[],
  coveredThrough?: number,
) {
  const lastMinute = latestChartMinute(points)
  if (coveredThrough != null && lastMinute <= coveredThrough) return []
  const lastBucket = Math.max(0, Math.ceil(lastMinute / 5) - 1)
  const buckets = new Map<number, { total: number; count: number }>()

  for (const { minute, value } of points) {
    if (coveredThrough != null && minute <= coveredThrough) continue
    const bucketIndex = Math.min(lastBucket, Math.floor(minute / 5))
    const bucket = buckets.get(bucketIndex) ?? { total: 0, count: 0 }
    bucket.total += value
    bucket.count += 1
    buckets.set(bucketIndex, bucket)
  }

  return [...buckets].map(([index, { total, count }]) => ({
    startMinute: Math.max(index * 5, coveredThrough ?? 0),
    endMinute: Math.min((index + 1) * 5, Math.max(1, lastMinute)),
    value: total / count,
  }))
}
