import { describe, expect, it } from "vitest"
import {
  frameImpact,
  timeToImpact,
} from "@/components/tactical/shared/core/pressureStats"
import { interpolateMotionFrame } from "@/components/tactical/shared/core/interpolation"
import type {
  TacticalMotionFrame,
  TacticalMotionPlayer,
} from "@/components/tactical/shared/core/types"

function player(
  playerId: number,
  x: number,
  vx: number,
  y = 0,
  vy = 0
): TacticalMotionPlayer {
  return {
    playerId,
    team: playerId === 1 ? "home" : "away",
    x: 0,
    y: 0,
    velocityXPerTick: 0,
    velocityYPerTick: 0,
    positionMeters: { x, y },
    velocity: { x: vx, y: vy },
  }
}
const holder = player(1, 0, 0)
const frame = (...opponents: TacticalMotionPlayer[]): TacticalMotionFrame => ({
  tick: 10,
  observation: { matchId: "test", period: 1, executedStage: 1 },
  ballHolderPlayerId: 1,
  players: [holder, ...opponents],
})

describe("first entry at constant relative velocity", () => {
  it.each([
    [5, 6, 0, 0.5833],
    [5, 6, 15, 0.6785],
    [1, -2, 0, 0],
    [0, 0, 0, 0],
    [4.5, 1, 0, 3],
  ])("distance %d speed %d heading %d", (d, speed, degrees, expected) => {
    const angle = (degrees * Math.PI) / 180
    const result = timeToImpact(
      holder,
      player(2, d, -speed * Math.cos(angle), 0, speed * Math.sin(angle))
    )
    expect(result.state).toBe("hit")
    expect(result.impactSec).toBeCloseTo(expected, 3)
  })
  it("handles tangency, the holder running toward a stationary opponent, and exact contact without velocity", () => {
    expect(timeToImpact(holder, player(2, 4, -2, 1.5)).impactSec).toBe(2)
    expect(timeToImpact(player(1, 0, 4), player(2, 3.5, 0)).impactSec).toBe(0.5)
    expect(
      timeToImpact(holder, { ...player(2, 1.5, 3), velocity: undefined })
        .impactSec
    ).toBe(0)
  })
  it.each([
    [player(2, 5, -6 * Math.cos(Math.PI / 6), 0, 3), "miss"],
    [player(2, 5, 1), "miss"],
    [player(2, 5, 0), "miss"],
    [player(2, 5, -1), "beyond"],
    [{ ...player(2, 5, -3), velocity: undefined }, "unknown"],
    [{ ...player(2, 5, -3), displayOnlyVelocity: true }, "unknown"],
    [player(2, NaN, 1), "unknown"],
    [player(2, 2, Infinity), "unknown"],
  ] as const)("keeps non-hits nullable (%s)", (p, state) => {
    expect(timeToImpact(holder, p)).toEqual({
      defenderId: 2,
      state,
      impactSec: null,
    })
  })
  it("uses a configurable radius and a horizon above the loose threshold", () => {
    const defender = player(2, 6, -1)
    expect(
      timeToImpact(holder, defender, { radiusMeters: 2, horizonSec: 4 })
        .impactSec
    ).toBe(4)
    expect(() =>
      timeToImpact(holder, defender, { radiusMeters: 2, horizonSec: 2 })
    ).toThrow(RangeError)
  })
})
describe("raw possession samples", () => {
  it("orders by time then ID, includes keepers and excludes teammates and exactly one second", () => {
    const f = frame(
      player(4, 3, -1),
      player(3, 5, -7),
      { ...player(2, 5, -7), isGoalkeeper: true },
      player(5, 2.5, -1),
      { ...player(6, 0, 0), team: "home" }
    )
    const result = frameImpact(f)!
    expect(result).toMatchObject({
      holderId: 1,
      defenderId: 2,
      impactSec: 0.5,
      nearCount: 2,
      partial: false,
    })
    expect(result.pairs.map((p) => p.defenderId)).toEqual([2, 3, 5, 4])
    expect(result.prediction).toEqual({
      holder: { x: 0, y: 0 },
      defender: { x: 1.5, y: 0 },
    })
    expect(
      frameImpact(frame(player(4, 3, -1), player(3, 5, -7)))?.defenderId
    ).toBe(3)
  })
  it("does not promote a partial minimum or confuse missing data with clear space", () => {
    const f = frame(player(2, 1, 0), player(3, NaN, 1))
    expect(frameImpact(f)).toMatchObject({
      partial: true,
      impactSec: null,
      nearCount: null,
      defenderId: null,
      prediction: null,
    })
    expect(frameImpact(frame())?.state).toBe("unknown")
    expect(frameImpact(frame(player(2, 5, 2), player(3, 7, -1)))).toMatchObject(
      { state: "clear", nearCount: 0 }
    )
    const dropped = frame(player(2, 1, 0))
    dropped.observation!.missingPositions = [{ team: "away", playerId: 4 }]
    expect(frameImpact(dropped)?.pairs[1]).toEqual({
      defenderId: 4,
      state: "unknown",
      impactSec: null,
    })
  })
  it("clears immediately with no confirmed holder or playing stage", () => {
    const f = frame(player(2, 5, -7))
    for (const id of [undefined, 0, 77])
      expect(frameImpact({ ...f, ballHolderPlayerId: id })).toBeNull()
    for (const stage of [0, 2, 3, 4, 5, null, undefined])
      expect(
        frameImpact({
          ...f,
          observation: { ...f.observation!, executedStage: stage },
        })
      ).toBeNull()
  })
  it("retains the anchor through pause and interpolation, then rebinds on seek or reversal", () => {
    const f = frame(player(2, 5, -7))
    const next = { ...frame(player(2, 4, 7)), tick: 11 }
    for (const t of [0, 0.2, 0.9, 0.9, 0.1])
      expect(frameImpact(interpolateMotionFrame(f, next, t))).toEqual(
        frameImpact(f)
      )
    expect(frameImpact(interpolateMotionFrame(f, next, 1))?.state).toBe("clear")
    expect(
      frameImpact({ ...next, players: [player(1, 0, 0), player(2, -5, 7)] })
        ?.impactSec
    ).toBe(0.5)
  })
})
