import type { NetworkEdge, NetworkNode } from "@/api/xgChainNetwork"

// Use the heatmap's six theme-aware stops, including its background stop.
export const networkScale = [0, 0.1, 0.25, 0.5, 1, 2] as const
export function networkColor(value: number) {
  const index = networkScale.findLastIndex((stop) => value >= stop)
  return `var(--heatmap-stop-${Math.max(0, index)})`
}

export type Marker = NetworkNode & { radius: number }
export type MarkerSampleRange = { min: number; max: number }

export function markerSampleRange(
  nodes: readonly NetworkNode[]
): MarkerSampleRange {
  const counts = nodes.map((node) => node.samples)
  const max = Math.max(1, ...counts)
  return { min: Math.min(max, ...counts), max }
}

export function edgeKey(edge: NetworkEdge) {
  return `${edge.passerId}:${edge.receiverId}`
}

// Keep the same overview in both panel sizes. Include frequent circulation
// even if it never produced a shot, and rare connections in high-value moves.
export function overviewEdges(edges: NetworkEdge[]) {
  const highValue = edges.filter((edge) => edge.xgChain > 0).slice(0, 12)
  const frequent = [...edges].sort((a, b) => b.count - a.count).slice(0, 12)
  return [...new Set([...highValue, ...frequent])]
}

// Both substitutes and starters can occupy almost identical mean positions.
// Separate their badges in display space only. The raw means stay untouched.
export function layoutMarkers(
  nodes: NetworkNode[],
  width: number,
  height: number,
  { min, max }: MarkerSampleRange
): Map<number, Marker> {
  const markers = nodes.map((node) => ({
    ...node,
    x: (node.x / 100) * width,
    y: (node.y / 100) * height,
    // Stretch the observed range, while keeping two-digit shirts legible.
    radius: !node.samples
      ? 10
      : min === max
        ? 15
        : 11 + (12 * (node.samples - min)) / (max - min),
  }))
  for (let iteration = 0; iteration < 18; iteration++) {
    for (let i = 0; i < markers.length; i++) {
      const a = markers[i]
      for (let j = i + 1; j < markers.length; j++) {
        const b = markers[j]
        const dx = b.x - a.x,
          dy = b.y - a.y
        const distance = Math.hypot(dx, dy)
        const overlap = a.radius + b.radius + 21 - distance
        if (overlap <= 0) continue
        const shiftX = ((distance ? dx / distance : 1) * overlap) / 2
        const shiftY = ((distance ? dy / distance : 0) * overlap) / 2
        a.x -= shiftX
        a.y -= shiftY
        b.x += shiftX
        b.y += shiftY
      }
    }
    for (const marker of markers) {
      const inset = marker.radius + 3
      marker.x = Math.min(width - inset, Math.max(inset, marker.x))
      marker.y = Math.min(height - inset, Math.max(inset, marker.y))
    }
  }
  return new Map(markers.map((node) => [node.playerId, node]))
}

// Trace reciprocal passes in separate lanes. The arrowhead follows the
// tangent to the curve and terminates outside the receiver's badge.
export function routeGeometry(
  from: Marker,
  to: Marker,
  count: number,
  paired: boolean,
  markers: ReadonlyMap<number, Marker>
) {
  const dx = to.x - from.x,
    dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < from.radius + to.radius + 5) return
  const ux = dx / length,
    uy = dy / length
  const width = Math.min(6, 0.95 + count * 0.33)
  const offset = paired ? 5 : 0
  const x1 = from.x + ux * (from.radius + 2) - uy * offset
  const y1 = from.y + uy * (from.radius + 2) + ux * offset
  const x2 = to.x - ux * (to.radius + 2) - uy * offset
  const y2 = to.y - uy * (to.radius + 2) + ux * offset
  // Prefer a straight path. When a badge lies across the lane, try a shallow
  // arc to either side, keeping reciprocal passes on opposite sides.
  const span = length - from.radius - to.radius - 4
  const base = paired ? Math.min(11, span * 0.1) : 0
  let bend = base,
    best = Infinity
  for (const curve of paired ? [base, 30, 60] : [base, 30, -30, 60, -60]) {
    if (Math.abs(curve) > span * 0.7) continue
    let penalty = Math.abs(curve) * 0.04
    for (const marker of markers.values()) {
      if (marker === from || marker === to) continue
      const x = marker.x - x1,
        y = marker.y - y1
      const t = (x * ux + y * uy) / span
      if (t <= 0 || t >= 1) continue
      const clearance = Math.abs(y * ux - x * uy - 2 * t * (1 - t) * curve)
      penalty += Math.max(0, marker.radius + 5 - clearance)
    }
    if (penalty < best) {
      bend = curve
      best = penalty
    }
    if (penalty === 0) break
  }
  const cx = (x1 + x2) / 2 - uy * bend
  const cy = (y1 + y2) / 2 + ux * bend
  const angle = Math.atan2(y2 - cy, x2 - cx)
  const tip = 6 + width * 0.75
  const endX = x2 - tip * Math.cos(angle),
    endY = y2 - tip * Math.sin(angle)
  return {
    width,
    path: `M${x1} ${y1} Q${cx} ${cy} ${endX} ${endY}`,
    arrow: `M0 0 L-${tip} ${tip / 2} L-${tip} -${tip / 2} Z`,
    transform: `translate(${x2} ${y2}) rotate(${(angle * 180) / Math.PI})`,
  }
}
