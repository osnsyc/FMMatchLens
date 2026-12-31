import { expect, it, vi } from "vitest"
import { formatXt, XtHistory, xtCell, teamXtValue } from "@/api/xt/expectedThreat"
import {
  HistoricalDerivations,
  nativeMomentumEventToTacticalPoint,
} from "@/api/replay/replayDerivations"
import type { RealtimeMomentumEvent } from "@/api/realtimeMatch"
import { frame } from "../replay/replayTestFixtures"

// Deliberately asymmetric so a vertical mirror is observable even though
// the default public map is symmetric. Replacing it must not break this suite.
vi.mock("@/api/xt/grid.json", () => ({
  default: Array.from({ length: 8 }, (_, row) =>
    Array.from({ length: 12 }, (_, col) => (row * 12 + col) / 1000)
  ),
}))

const pass: RealtimeMomentumEvent = {
  eventIndex: 1,
  tick: 1,
  completionTick: 4,
  sequenceIndex: 0,
  playerId: 101,
  playerSlot: 1,
  receiverPlayerId: 102,
  receiverPlayerSlot: 2,
  team: "home",
  eventType: 7,
  flags: 0,
  lateralPosition: 0,
  longitudinalPosition: 0,
  trajectoryStartLateralPosition: 55,
  trajectoryStartLongitudinalPosition: 75,
  trajectoryEndLateralPosition: 55,
  trajectoryEndLongitudinalPosition: -75,
}
const point = nativeMomentumEventToTacticalPoint(frame(4), pass)!

it("formats xT to three decimals without negative zero", () => {
  expect(formatXt(0)).toBe("0.000")
  expect(formatXt(0.0001)).toBe("0.000")
  expect(formatXt(-0.0001)).toBe("0.000")
  expect(formatXt(0.0006)).toBe("0.001")
  expect(formatXt(-0.0006)).toBe("-0.001")
})

it("clamps both boundaries and assigns internal edges to the next cell", () => {
  expect(xtCell(-1, 0)).toBe(0)
  expect(xtCell(50, 50)).toBe(54)
  expect(xtCell(100, 100)).toBe(95)
  expect(xtCell(101, -1)).toBe(11)
})

it("sums positive moves before cancellation and separates crosses and passes", () => {
  const h = new XtHistory()
  h.revise(0, point)
  h.revise(1, { ...point, nativeEventType: 12, trajectoryStartX: 100, endX: 0 })
  h.revise(2, { ...point, endX: 1 })
  const result = h.snapshot()
  expect(result.teams.home).toMatchObject({
    xt: 0,
    xtPositive: 0.011,
    xtPass: 0.011,
    xtPassPositive: 0.011,
    xtCross: -0.011,
    xtCrossPositive: 0,
    moves: 3,
  })
  expect(result.byPlayer.size).toBe(1)
  expect(h.exportState().actions[2].delta).toBe(0)
  expect(teamXtValue(result, "home", "xtCarry")).toBeUndefined()
  expect(h.snapshot()).toBe(result)
  h.observeControl()
  expect(teamXtValue(h.snapshot(), "home", "xtCarry")).toBe(0)
  expect(teamXtValue(result, "home", "xtCarry")).toBeUndefined()
})

it("excludes failed passes, shots, dribbles, throw-ins and invalid coordinates", () => {
  const h = new XtHistory()
  for (const nativeEventType of [1, 6, 11, 34, 54])
    h.revise(nativeEventType, { ...point, nativeEventType })
  h.revise(100, { ...point, flags: 8 })
  h.revise(101, { ...point, playerId: 0 })
  h.revise(102, { ...point, endX: NaN })
  h.revise(103, { ...point, endX: undefined, trajectoryPoints: [] })
  expect(h.exportState().actions).toHaveLength(0)
  h.revise(104, {
    ...point,
    endX: undefined,
    endY: undefined,
    trajectoryStartX: undefined,
    trajectoryStartY: undefined,
  })
  expect(h.exportState().actions[0]).toMatchObject({ from: 0, to: 11 })
})

it.each([
  ["home", 1, -1],
  ["away", 1, 1],
  ["home", 2, 1],
  ["away", 2, -1],
  ["home", 3, -1],
  ["away", 4, -1],
] as const)(
  "orients native passes and tracking equally for %s in period %i",
  (team, period, dir) => {
    const h = new XtHistory()
    const native = nativeMomentumEventToTacticalPoint(frame(4, { period }), {
      ...pass,
      team,
      flags: dir === 1 ? 256 : 0,
      trajectoryStartLateralPosition: -55 * dir,
      trajectoryStartLongitudinalPosition: -75 * dir,
      trajectoryEndLateralPosition: -55 * dir,
      trajectoryEndLongitudinalPosition: 75 * dir,
    })
    h.revise(0, native)
    h.reviseCarry(-6, {
      team,
      period,
      playerId: 101,
      startTick: 5,
      endTick: 10,
      displayTick: 5,
      halfPitchWidth: 55,
      halfPitchLength: 75,
      distance: 15,
      start: { x: -55 * dir, y: 75 * dir },
      end: { x: -55 * dir, y: 60 * dir },
    })
    expect(h.exportState().actions).toMatchObject([
      { kind: "xtPass", from: 0, to: 11 },
      { kind: "xtCarry", from: 11, to: 10 },
    ])
    expect(h.snapshot().teams[team]).toMatchObject({
      xt: 0.01,
      xtPositive: 0.011,
      xtCarry: -0.001,
      xtCarryPositive: 0,
    })
  }
)

it("retracts the previous version once and preserves checkpoints", () => {
  const history = new HistoricalDerivations()
  function update(tick: number, revision: number, eventType: number) {
    history.appendFrame({
      ...frame(tick),
      momentumEventUpdates: [
        {
          revision,
          sequenceIndex: 0,
          operation: revision ? "update" : "add",
          updateSequence: tick,
          event: { ...pass, eventType },
        },
      ],
    })
  }
  update(4, 0, 7)
  const initial = history.snapshot(4).xt
  const checkpoint = history.exportState()
  update(5, 1, 12)
  update(6, 0, 7)
  expect(history.snapshot(6).xt.teams.home).toMatchObject({
    xtPass: 0,
    xtCross: 0.011,
    moves: 1,
  })
  update(7, 2, 11)
  expect(history.snapshot(7).xt.byPlayer.size).toBe(0)
  expect(initial.teams.home.xtPass).toBe(0.011)
  history.restoreState(checkpoint)
  expect(history.snapshot(4).xt).toEqual(initial)
  history.reset()
  expect(history.exportState().xt.actions).toHaveLength(0)
})

it.each([-1, 1])("flushes the last controlled run exactly once in direction %i", (direction) => {
  const history = new HistoricalDerivations()
  for (let i = 0; i <= 8; i++) {
    const f = frame(10 + i)
    if (i === 0) f.momentumEvents = [{ ...pass, eventType: 54, tick: f.tick }]
    f.executedStage = 1
    f.possessionTeam = "home"
    f.ballYCentimeters = direction * 200 * i
    Object.assign(f.players[0], { x: 0, y: direction * 2 * i })
    history.appendFrame(f)
  }
  expect(history.exportState().xt.actions).toHaveLength(0)
  expect(history.snapshot(18, true).xt.teams.home.carries).toBe(0)
  history.finishPacking()
  const settled = history.snapshot(18, true).xt
  expect(settled.teams.home.xtCarry).toBe(direction < 0 ? 0.001 : -0.002)
  expect(settled.teams.home.xtCarryPositive).toBe(direction < 0 ? 0.001 : 0)
  history.finishPacking()
  expect(history.snapshot(18, true).xt).toBe(settled)
  expect(history.exportState().xt.actions).toHaveLength(1)
})
