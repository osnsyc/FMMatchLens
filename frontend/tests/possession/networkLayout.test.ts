import { expect, it } from "vitest"
import { nextSpatialMapView, spatialMapViews } from "@/lib/spatialMapViews"
import {
  layoutMarkers,
  markerSampleRange,
  overviewEdges,
  routeGeometry,
} from "@/components/map/networkGeometry"
import type { NetworkEdge, NetworkNode } from "@/api/xgChainNetwork"

const base = { shotChains: 0, xgChain: 0, pending: false, provisional: false }
const node: NetworkNode = {
  ...base,
  playerId: 1,
  x: 20,
  y: 30,
  samples: 2,
  passes: 2,
  received: 0,
}

it("cycles the toolbar and keyboard through the same four map views", () => {
  expect(spatialMapViews.map(nextSpatialMapView)).toEqual([
    "passMap",
    "press",
    "xgChain",
    "heatmap",
  ])
})

it("retains frequent and high-value links without duplicating a pair", () => {
  const edges: NetworkEdge[] = Array.from({ length: 30 }, (_, i) => ({
    ...base,
    passerId: 1,
    receiverId: i + 2,
    xgChain: i < 15 ? 1 / (i + 1) : 0,
    count: i + 1,
  }))
  edges[1].count = 50
  const displayed = overviewEdges(edges)
  expect(displayed).toContain(edges[0])
  expect(displayed).toContain(edges.at(-1))
  expect(displayed.filter((edge) => edge === edges[1])).toHaveLength(1)
  expect(displayed.length).toBeLessThanOrEqual(24)
  expect(edges[0].count).toBe(1)
})

it("separates coincident positions and keeps reciprocal lanes distinct in a vertical pitch", () => {
  const nodes = [node, { ...node, playerId: 2, samples: 5 }]
  const markers = layoutMarkers(nodes, 360, 540, markerSampleRange(nodes))
  const [a, b] = [...markers.values()]
  expect(a.radius).toBeLessThan(b.radius)
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.radius + b.radius)
  const forward = routeGeometry(a, b, 1, true, markers)!
  const reverse = routeGeometry(b, a, 9, true, markers)!
  expect(forward.width).toBeLessThan(reverse.width)
  expect(forward.path).not.toBe(reverse.path)
  expect(forward.path).not.toContain("NaN")
  expect(
    layoutMarkers([node], 250, 500, markerSampleRange([node])).get(1)
  ).toMatchObject({
    x: 50,
    y: 150,
  })
  expect(node).toMatchObject({ x: 20, y: 30 })
})

it("uses a shared sample range for both teams' marker radii", () => {
  const home = [
    { ...node, playerId: 1, samples: 20 },
    { ...node, playerId: 2, samples: 40 },
  ]
  const away = [
    { ...node, playerId: 3, samples: 40 },
    { ...node, playerId: 4, samples: 80 },
    { ...node, playerId: 5, samples: 0 },
  ]
  const range = markerSampleRange([...home, ...away])
  const homeMarkers = layoutMarkers(home, 360, 540, range)
  const awayMarkers = layoutMarkers(away, 360, 540, range)
  expect(homeMarkers.get(2)!.radius).toBe(awayMarkers.get(3)!.radius)
  expect(homeMarkers.get(1)!.radius).toBeLessThan(awayMarkers.get(4)!.radius)
  expect(awayMarkers.get(5)!.radius).toBeLessThan(homeMarkers.get(1)!.radius)
})
