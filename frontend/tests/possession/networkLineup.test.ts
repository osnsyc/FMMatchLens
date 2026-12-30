import { expect, it } from "vitest"
import { passMapPlayerIds } from "@/api/passMap"
import { selectNetworkLineup, type XgChainNetwork } from "@/api/xgChainNetwork"
import {
  networkScale,
  networkColor,
  layoutMarkers,
  markerSampleRange,
} from "@/components/map/networkGeometry"
import type { MatchPlayer, HeatmapGrid } from "@/types/match"

function player(id: number, active = true, keeper = false): MatchPlayer {
  return {
    id,
    name: String(id),
    team: "home",
    isStarter: id <= 11,
    isOnPitch: active,
    position: keeper ? "GK" : "CM",
    status: {},
    stats: {},
  }
}
const starters = () =>
  Array.from({ length: 11 }, (_, i) => player(i + 1, true, i === 0))
it("shows only current players after a switch and reserves just one keeper slot", () => {
  const squad = starters()
  squad[0] = { ...squad[0], isOnPitch: false, status: { subbedOffMinute: 70 } }
  squad.push({ ...player(12, true, true), status: { subbedOnMinute: 70 } })
  const live = passMapPlayerIds(squad, "home", 72)
  expect(live.size).toBe(11)
  expect(live.has(12)).toBe(true)
  expect(live.has(1)).toBe(false)
  const final = passMapPlayerIds(squad, "home", 90, true)
  expect(final.has(12)).toBe(false)
  expect(final.has(1)).toBe(true)
  expect(final.size).toBe(11)
  const duplicate = passMapPlayerIds(
    [...squad, player(13, true, true), player(14)],
    "home",
    72
  )
  expect(duplicate.size).toBe(11)
  expect([12, 13].filter((id) => duplicate.has(id))).toHaveLength(1)
})

it("uses the tactical role when an outfielder replaces a dismissed keeper", () => {
  const squad = starters()
  squad[0].status = { sentOffMinute: 82 }
  squad[0].isOnPitch = false
  squad[1].outOfPossession = {
    positionMask: 1,
    position: "GK",
    role: "Goalkeeper",
    roleDuty: "",
    roleAbbreviation: "GK",
  }
  squad[2].position = "GK"
  squad[2].outOfPossession = {
    positionMask: 2,
    position: "DC",
    role: "Defender",
    roleDuty: "",
    roleAbbreviation: "CD",
  }
  const ids = passMapPlayerIds(squad, "home", 90, true)
  expect([...ids][0]).toBe(2)
  expect(ids.has(3)).toBe(true)
  expect(ids.size).toBe(10)
})

it("does not fill vacancies after a dismissal, even with eligible substitutes at full time", () => {
  const squad = starters()
  squad[1] = { ...squad[1], isOnPitch: false, status: { subbedOffMinute: 60 } }
  squad.push({ ...player(12), status: { subbedOnMinute: 60 } })
  squad[2].stats.redCards = 1
  for (const full of [false, true]) {
    const ids = passMapPlayerIds(squad, "home", 90, full, {
      redCards: 1,
      events: [
        { id: "r", team: "home", minute: 70, type: "red_card", playerId: 3 },
      ],
    })
    expect(ids.size).toBe(10)
    expect(ids.has(1)).toBe(true)
    expect(ids.has(3)).toBe(false)
    expect(ids.has(12)).toBe(!full)
  }
  squad[3].status = { sentOffMinute: 80 }
  expect(passMapPlayerIds(squad, "home", 90, true).size).toBe(9)
})
it("distinguishes cards shown on the bench and keeps the replacement keeper", () => {
  const squad = starters()
  squad[0].isOnPitch = false
  squad[1] = { ...squad[1], isOnPitch: false, status: { subbedOffMinute: 30 } }
  squad.push({ ...player(12, true, true), status: { subbedOnMinute: 30 } })
  const ids = passMapPlayerIds(squad, "home", 90, true, {
    redCards: 2,
    events: [
      { id: "k", type: "red_card", playerId: 1, team: "home", minute: 30 },
      { id: "bench", type: "red_card", playerId: 2, team: "home", minute: 70 },
    ],
  })
  expect(ids.size).toBe(10)
  expect(ids.has(12)).toBe(true)
  expect(ids.has(1)).toBe(false)
})
it("uses exact game ticks for final ranking and falls back to minutes when absent", () => {
  const squad = starters()
  squad[2] = {
    ...squad[2],
    isOnPitch: false,
    status: { subbedOffMinute: 45, leftPitchTick: 10790 },
  }
  squad.push({
    ...player(12),
    status: { subbedOnMinute: 45, subbedOnTick: 10790 },
  })
  expect(
    passMapPlayerIds(squad, "home", 90, true, { elapsedTick: 21600 }).has(12)
  ).toBe(true)
})
const credit = {
  xgChain: 0.6,
  shotChains: 1,
  pending: false,
  provisional: false,
}
const data: XgChainNetwork = {
  nodes: [1, 2, 3].map((playerId) => ({
    ...credit,
    playerId,
    x: 30,
    y: 50,
    samples: 4,
    passes: 2,
    received: 1,
  })),
  edges: [2, 3].map((receiverId) => ({
    ...credit,
    passerId: 1,
    receiverId,
    count: 1,
  })),
}
it("limits visible links to both endpoints, retaining real player credits and zero-action positions", () => {
  const grid = { averageX: 45, averageY: 90, sampleCount: 65 } as HeatmapGrid
  const heatmaps = {
    grids: new Map([["player:4:all:full", grid]]),
    revision: 1,
  }
  const result = selectNetworkLineup(
    data,
    new Set([1, 2, 4]),
    heatmaps,
    "recent15"
  )
  expect(result.edges).toEqual([data.edges[0]])
  expect(result.nodes.map((n) => n.playerId)).toEqual([1, 2, 4])
  expect(result.nodes[0].xgChain).toBe(0.6)
  expect(result.nodes[2]).toMatchObject({
    x: 45,
    y: 90,
    samples: 0,
    xgChain: 0,
    shotChains: 0,
  })
  expect(data.nodes).toHaveLength(3)
})
it("maps to all six heatmap stops and separates low- from high-activity rings", () => {
  expect(networkScale).toHaveLength(6)
  expect(networkScale.map(networkColor)).toEqual(
    Array.from({ length: 6 }, (_, i) => `var(--heatmap-stop-${i})`)
  )
  expect(networkColor(5)).toBe("var(--heatmap-stop-5)")
  const nodes = data.nodes.map((node, i) => ({
    ...node,
    samples: [30, 60, 120][i],
  }))
  const markers = layoutMarkers(nodes, 360, 540, markerSampleRange(nodes))
  const radii = [...markers.values()].map((n) => n.radius)
  expect(radii[0]).toBeGreaterThanOrEqual(11)
  expect(radii[2] / radii[0]).toBeGreaterThan(1.7)
})
