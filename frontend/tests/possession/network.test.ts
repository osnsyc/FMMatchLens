import { describe, expect, it } from "vitest"
import { buildPossessions } from "@/api/possession/buildPossessions"
import {
  buildXgChainNetwork,
  networkPeriod,
} from "@/api/xgChainNetwork"
import type { TacticalEventPoint, TeamSide } from "@/types/match"
import { event, input } from "./fixtures"

function pass(seq: number, from: number, to: number, type = 7, flags = 0) {
  return { ...event(seq, type, from, "home", flags), receiverPlayerId: to }
}

function setup(
  actions: ReturnType<typeof event>[],
  xg: Record<number, number> = {}
) {
  const source = input(actions, xg)
  const snapshot = buildPossessions(source)
  const points: TacticalEventPoint[] = actions.map((e) => ({
    id: String(e.sequenceIndex),
    sequenceIndex: e.sequenceIndex,
    team: e.team,
    playerId: e.playerId,
    receiverPlayerId: e.receiverPlayerId,
    tick: e.tick,
    displayTick: e.tick,
    minute: 0,
    x: 20,
    y: 30,
    endX: 60,
    endY: 40,
    flags: e.flags,
    nativeEventType: e.eventType,
    metricId: "passesCompleted",
  }))
  const network = (team: TeamSide = "home") =>
    buildXgChainNetwork(snapshot, points, team)
  return { network, points, snapshot, source }
}

describe("xGChain passing network", () => {
  it("excludes throw-ins encoded as completed passes without changing player xGChain", () => {
    const { network, snapshot } = setup(
      [pass(0, 1, 2, 7, 8), pass(1, 2, 3), event(2, 1, 3)],
      { 2: 0.3 }
    )
    const data = network()
    expect(data.edges).toMatchObject([{ passerId: 2, receiverId: 3, count: 1 }])
    expect(data.nodes.find((n) => n.playerId === 1)?.xgChain).toBe(
      snapshot.byPlayer.get("home:1")?.xgChain
    )
  })

  it("counts completed passes separately, credits each direction once per possession, and combines rebounds", () => {
    const { network, points, snapshot } = setup(
      [
        pass(0, 1, 2),
        pass(1, 2, 1),
        pass(2, 1, 2, 12),
        event(3, 4, 2),
        event(4, 1, 2),
        pass(5, 1, 2),
        event(6, 1, 2),
        pass(7, 1, 2),
      ],
      { 3: 0.3, 4: 0.5, 6: 0.2 }
    )
    points.reverse()
    const data = network()
    expect(data.edges).toHaveLength(2)
    expect(data.edges[0]).toMatchObject({
      passerId: 1,
      receiverId: 2,
      count: 4,
      shotChains: 2,
    })
    expect(data.edges[0].xgChain).toBeCloseTo(0.85)
    expect(data.edges[1]).toMatchObject({
      passerId: 2,
      receiverId: 1,
      count: 1,
      shotChains: 1,
    })
    expect(data.edges[1].xgChain).toBeCloseTo(0.65)
    for (const node of data.nodes)
      expect(node.xgChain).toBe(
        snapshot.byPlayer.get("home:" + node.playerId)?.xgChain
      )
    expect(data.nodes.find((n) => n.playerId === 1)).toMatchObject({
      passes: 4,
      received: 1,
    })
  })

  it("preserves circulation without a shot and uses pass and reception locations, rotated for the away side", () => {
    const { network } = setup([
      pass(0, 1, 2),
      { ...pass(1, 1, 2), team: "away" },
    ])
    expect(network().nodes).toMatchObject([
      { playerId: 1, x: 30, y: 80 },
      { playerId: 2, x: 40, y: 40 },
    ])
    expect(network("away").nodes).toMatchObject([
      { playerId: 1, x: 70, y: 20 },
      { playerId: 2, x: 60, y: 60 },
    ])
    expect(network("away").edges).toMatchObject([
      { count: 1, xgChain: 0, shotChains: 0 },
    ])
  })

  it("does not assign shot value to later passes or give credit for a mere reception", () => {
    const { network } = setup([pass(0, 1, 2), event(1, 4, 3), pass(2, 2, 4)], {
      1: 0.4,
    })
    const data = network()
    expect(data.nodes.find((n) => n.playerId === 2)?.xgChain).toBe(0)
    expect(data.edges).toMatchObject([
      { count: 1, xgChain: 0.4 },
      { count: 1, xgChain: 0 },
    ])
  })

  it("ignores invalid links, failed passes, standalone touch markers and unavailable snapshots", () => {
    const { network, points, snapshot } = setup([
      pass(0, 1, 2, 9),
      pass(1, 1, 1),
      pass(2, 1, 0),
      pass(3, 1, 2, 54),
      pass(4, 1, 2, 13),
      pass(5, 1, 2),
    ])
    points.at(-1)!.sequenceIndex = undefined
    expect(network().edges).toEqual([])
    for (const data of [undefined, { ...snapshot, available: false }]) {
      expect(buildXgChainNetwork(data, points, "home")).toMatchObject({
        nodes: [],
        edges: [],
      })
    }
  })

  it("uses only visible actions and shots in the rolling interval, and flags unresolved xG", () => {
    const { points, snapshot } = setup(
      [
        pass(0, 1, 2),
        event(1, 4, 2),
        pass(2, 2, 3),
        event(3, 4, 3),
        event(4, 1, 3),
      ],
      { 1: 0.4, 3: 0.25 }
    )
    const result = buildXgChainNetwork(snapshot, points, "home", {
      sinceTick: 2,
    })
    expect(result.edges).toMatchObject([
      { passerId: 2, receiverId: 3, xgChain: 0.25, pending: true },
    ])
    expect(result.nodes.map((n) => n.playerId)).toEqual([2, 3])
    expect(result.nodes[0].xgChain).toBe(0.25)
  })

  it("keeps set plays separate, excludes penalties and uses the actual last half at full time", () => {
    const { source, points } = setup(
      [
        pass(0, 1, 2, 12, 0x40),
        event(1, 1, 2),
        pass(2, 1, 3),
        event(3, 1, 3),
        event(4, 1, 4),
      ],
      { 1: 0.3, 3: 0.2, 4: 0.8 }
    )
    const xgShots = new Map(source.xgShots)
    xgShots.set(4, { ...xgShots.get(4)!, annotations: ["penaltyKick"] })
    const snapshot = buildPossessions({
      ...source,
      xgShots,
      periods: [...source.periods, { tick: 2, period: 2, mode: "playing" }],
    })
    const all = buildXgChainNetwork(snapshot, points, "home")
    expect(all.nodes.map((n) => n.playerId)).toEqual([1, 2, 3])
    expect(all.edges).toHaveLength(2)
    expect(
      networkPeriod({ period: 3, isFullTime: true, possessions: snapshot })
    ).toBe(2)
    for (const options of [{ period: 2 }, { openPlayOnly: true }]) {
      expect(
        buildXgChainNetwork(snapshot, points, "home", options).edges
      ).toMatchObject([{ receiverId: 3 }])
    }
  })
})
