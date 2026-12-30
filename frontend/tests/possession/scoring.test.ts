import { it, expect } from "vitest"
import {
  buildPossessions,
  getChainsForPlayer,
  getChainForShot,
} from "@/api/possession/buildPossessions"
import { clip, event, input } from "./fixtures"

it("scores the first goal at arrival and keeps earlier dribbles eligible", () => {
  expect(
    buildPossessions(clip("firstGoal", 96)).chains[0].buildupParticipants
  ).toContain(10026)
  const before = buildPossessions(clip("firstGoal", 111))
  expect(before.chainByShotSeq.size).toBe(0)
  expect(before.chains[0].buildupParticipants).not.toContain(10026)
  const goal = buildPossessions(clip("firstGoal", 114))
  const revised = buildPossessions(clip("firstGoal", 189))
  expect(goal.chains[0].preAssist).toBeUndefined()
  expect(revised.chains[0].preAssist).toMatchObject({
    playerId: 10031,
    passSeq: 10,
    assistSeq: 11,
  })
  expect(revised.byPlayer.get("away:10031")?.preAssist).toBe(1)
  expect(goal.chains[0]).toMatchObject({
    participants: [10027, 10022, 10031, 10026, 10028],
    buildupParticipants: [10027, 10022, 10031, 10028],
  })
  for (const id of goal.chains[0].participants) {
    const stats = goal.byPlayer.get("away:" + id)!
    expect(stats.xgChain).toBeCloseTo(0.23195487260818481, 12)
    expect(stats.xgBuildup).toBe(id === 10026 ? 0 : stats.xgChain)
    expect(stats.goalChains).toBe(1)
    expect(revised.byPlayer.get("away:" + id)).toMatchObject({
      xgChain: stats.xgChain,
      xgBuildup: stats.xgBuildup,
    })
  }
})
it("traces real crosses, blocked key passes, touches and restarts", () => {
  const save = buildPossessions(clip("crossTouchSave"))
  expect(getChainForShot(save, 371)?.buildupParticipants).toEqual([
    10004, 10008,
  ])
  expect(getChainsForPlayer(save, "away", 10023)).toEqual([])
  expect(save.byPlayer.get("home:10004")?.xgBuildup).toBeCloseTo(0.14057332)
  const goal = buildPossessions(clip("deflectionGoal"))
  expect(getChainsForPlayer(goal, "away", 10022)[0]).toBe(
    getChainForShot(goal, 692)
  )
  expect(goal.byPlayer.get("away:10022")?.xgBuildup).toBeCloseTo(0.89570016)
  expect(goal.byPlayer.size).toBe(3)
  const restart = buildPossessions(clip("turnoverRestart"))
  expect(restart.byPlayer.get("away:10031")).toMatchObject({
    xgBuildup: 0,
    openPlayXgChain: 0,
  })
  expect(restart.byPlayer.get("away:10031")?.xgChain).toBeCloseTo(0.02054536)
})
it("unions three shots once, ignores players after the last shot and preserves identities", () => {
  const events = [
    event(0, 7, 1),
    event(1, 9, 1, "home", 2),
    event(2, 4, 2),
    event(3, 38, 1, "away"),
    event(4, 5, 1),
    event(5, 4, 3),
    event(6, 7, 4),
    event(7, 37, 1, "away"),
  ]
  const values = { 2: 0.3, 4: 0.5, 5: 0.4 }
  const stats = buildPossessions(input(events, values))
  expect(buildPossessions(input(events.toReversed(), values))).toEqual(stats)
  expect(stats.chains[0].rawXg).toBeCloseTo(1.2)
  expect(stats.chains[0].adjustedXg).toBeCloseTo(0.79)
  expect(stats.chains[0].participants).toEqual([1, 2, 3])
  expect(stats.chains[0].buildupParticipants).toEqual([1])
  expect(stats.byPlayer.get("home:3")?.xgChain).toBeCloseTo(0.79)
  expect(stats.byPlayer.get("away:1")?.xgChain).toBe(0)
})
it("keeps pending, invalid and zero distinct and excludes penalties", () => {
  const data = input(
    [
      event(0, 7, 0),
      ...Array.from({ length: 6 }, (_, i) => event(i + 1, 4)),
      event(7, 1),
    ],
    { 2: 0, 3: NaN, 4: 2, 5: 0.2, 6: 0.4, 7: 0.8 }
  )
  const shots = new Map(data.xgShots)
  shots.set(5, { ...shots.get(5)!, team: "away" })
  shots.set(7, { ...shots.get(7)!, annotations: ["penaltyKick"] })
  const stats = buildPossessions({ ...data, xgShots: shots })
  expect(stats.chains[0]).toMatchObject({
    pendingShotSeqs: [1, 3, 4, 5],
    rawXg: 0.4,
  })
  expect(stats.diagnostics).toMatchObject({
    missingPlayerIds: 1,
    invalidShots: 3,
    pendingShots: 4,
  })
  expect(stats.chains[1]).toMatchObject({ phase: "penalty", adjustedXg: 0 })
  expect(stats.byPlayer.has("home:0")).toBe(false)
  expect(stats.byPlayer.get("home:8")?.xgChain ?? 0).toBe(0)
})
it("keeps contributions invariant under arbitrary inserted touches", () => {
  const events = [event(0, 7), event(5, 4)]
  const base = buildPossessions(input(events, { 5: 0.4 }))
  const touched = buildPossessions(
    input(
      [
        ...events,
        event(1, 54),
        event(2, 54, 22, "away"),
        event(4, 54, 44, "away", 0, 5),
      ],
      { 5: 0.4 }
    )
  )
  expect(touched.byPlayer).toEqual(base.byPlayer)
  expect(touched.chains[0]).toEqual({
    ...base.chains[0],
    contextSeqs: [1, 2, 4],
  })
})

it("separates a replacement in the same slot, unknown restarts and single shots", () => {
  const p = buildPossessions(
    input(
      [
        event(0, 7, 10),
        event(1, 23),
        event(2, 18, 11),
        event(3, 7, 11),
        event(4, 1, 11),
        event(5, 1, 20, "away"),
      ],
      { 4: 0.2, 5: 0.4 }
    )
  )
  expect(p.byPlayer.get("home:10")?.xgChain).toBe(0)
  expect(p.byPlayer.get("home:11")?.openPlayXgChain).toBe(0)
  expect(p.byPlayer.get("home:11")?.xgBuildup).toBeCloseTo(0.2)
  expect(p.byPlayer.get("away:20")?.xgBuildup).toBe(0)
  expect(p.byPlayer.get("away:20")?.xgChain).toBeCloseTo(0.4)
  expect(p.diagnostics.uncertainRestarts).toBe(1)
})
