import { it, expect } from "vitest"
import { splitPossessions } from "@/api/possession/splitPossessions"
import { buildPossessions } from "@/api/possession/buildPossessions"
import { clip, event, input } from "./fixtures"

const split = (...types: number[]) =>
  splitPossessions(
    input(
      types.map((type, i) =>
        event(i, Math.abs(type), i + 1, type < 0 ? "away" : "home")
      )
    )
  )
it("keeps crosses, deflections and saves together until independent control", () => {
  const { chains } = splitPossessions(clip("crossTouchSave"))
  expect(chains).toMatchObject([
    {
      actionSeqs: [367, 368, 369, 371],
      contextSeqs: [370],
      shotSeqs: [371],
      reason: "controlChange",
    },
    { team: "away", actionSeqs: [372] },
  ])
  expect(splitPossessions(clip("deflectionGoal")).chains).toMatchObject([
    {
      actionSeqs: [686, 687, 688, 692],
      contextSeqs: [689, 690, 691, 693],
      reason: "goal",
    },
  ])
  expect(splitPossessions(clip("turnoverRestart")).chains).toMatchObject([
    { team: "home", contextSeqs: [307, 308] },
    { team: "away", startTick: 3554, reason: "restart" },
    { actionSeqs: [315], phase: "freeKick" },
  ])
})
it("ignores touches, losses and defensive interference until confirmation", () => {
  expect(split(54, -54).chains).toHaveLength(0)
  expect(
    split(7, 53, -54, 54, -25, -27, -29, -38, 52, 7, 4, -39, 1).chains
  ).toMatchObject([{ shotSeqs: [10, 12] }])
  expect(split(7, 53, -31, 54, -54, -52, -7).chains).toMatchObject([
    { reason: "controlChange" },
    { startTick: 2, actionSeqs: [2, 5, 6] },
  ])
  expect(split(7, 53, -7, -52).chains).toHaveLength(2)
  expect(split(7, -28, 24, -31, -7).diagnostics.disputedRecoveries).toBe(1)
  expect(split(7, -28, 24, -31, -7).chains[1].startTick).toBe(4)
  expect(split(7, -31, 23, -7).chains[1].startTick).toBe(3)
  expect(split(7, -24, -54).chains[0].endTick).toBe(0)
})
it("marks own goals, dead balls and unknowns without inventing shots", () => {
  expect(split(7, -49, 7, 16, 7, 23, 7, 99).chains).toMatchObject([
    { reason: "goal", ownGoalSeq: 1, shotSeqs: [] },
    { reason: "out" },
    { reason: "offside" },
    { reason: "active", contextSeqs: [7] },
  ])
  expect(split(99).diagnostics.unknownEvents).toEqual([99])
})
it("credits the attacking chain only when the opposition scores an own goal", () => {
  const result = buildPossessions(input([
    event(0, 7, 101),
    event(1, 49, 102),
    event(2, 7, 103),
    event(3, 49, 201, "away"),
  ]))
  expect(result.chains.map(({ reason, ownGoalSeq }) => ({ reason, ownGoalSeq }))).toEqual([
    { reason: "ownGoalConceded", ownGoalSeq: 1 },
    { reason: "goal", ownGoalSeq: 3 },
  ])
  expect(result.byPlayer.get("home:101")?.goalChains).toBe(0)
  expect(result.byPlayer.get("home:103")?.goalChains).toBe(1)
})
it("combines a restart marker and execution but splits consecutive corners", () => {
  expect(
    splitPossessions(
      input([
        event(0, 7),
        event(1, 52, 1, "home", 64),
        event(2, 12, 1, "home", 64),
        event(3, 14, 1, "home", 64),
      ])
    ).chains
  ).toMatchObject([
    { phase: "openPlay" },
    { phase: "corner", actionSeqs: [1, 2] },
    { phase: "corner", actionSeqs: [3] },
  ])
})

it("starts a new possession at each throw-in, including a same-team restart", () => {
  const source = input([
    event(0, 7, 101),
    event(1, 24, 201, "away"),
    event(3, 7, 102, "home", 0x109),
    event(4, 10, 102, "home", 0x08),
    event(5, 4, 103),
  ], { 5: 0.3 })
  const result = buildPossessions(source)

  expect(result.chains).toMatchObject([
    { phase: "openPlay", reason: "restart", actionSeqs: [0], contextSeqs: [1] },
    { phase: "throwIn", reason: "restart", actionSeqs: [3] },
    { phase: "throwIn", reason: "active", actionSeqs: [4, 5] },
  ])
  expect(result.byPlayer.get("home:101")?.xgBuildup).toBe(0)
  expect(result.byPlayer.get("home:102")?.xgBuildup).toBeCloseTo(0.3)
  expect(result.byPlayer.get("home:102")?.openPlayXgBuildup).toBe(0)
})
