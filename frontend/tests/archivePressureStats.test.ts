import { describe, expect, it } from "vitest"
import type {
  RealtimeFrame,
  RealtimeMomentumEventUpdate,
} from "@/api/realtimeMatch"
import { HistoricalDerivations } from "@/api/replay/replayDerivations"
import { preprocessReplayArchive } from "@/api/replay/replayPreprocessor"
import { ReplaySession } from "@/api/replay/replaySession"
import { buildPressureMap, pressureMapStartTick } from "@/api/pressureMap"
import { pressurePassRate, pressurePassSuccess } from "@/lib/pressureStatMetrics"
import { frame, replayFixture } from "./replay/replayTestFixtures"

function raw(
  tick: number,
  distance = 1.8,
  stage: number | null = 1,
  holder = 1
) {
  const base = frame(tick)
  return {
    ...base,
    matchId: "match",
    period: 1,
    tick,
    executedStage: stage,
    ballHolderPlayerId: holder,
    halfPitchLength: 52.5,
    halfPitchWidth: 34,
    players: [
      {
        ...base.players[0],
        playerId: 1,
        team: "home",
        x: 0,
        y: 0,
        isOnPitch: true,
        speedCentimetersPerSecond: 0,
        angleDegrees: 0,
      },
      {
        ...base.players[2],
        playerId: 2,
        team: "away",
        x: 0,
        y: distance,
        isOnPitch: true,
        speedCentimetersPerSecond: 100,
        angleDegrees: 180,
      },
    ],
  } satisfies RealtimeFrame
}

function pass(
  tick: number,
  flags = 0,
  eventType = 7,
  revision = 0
): RealtimeMomentumEventUpdate {
  return {
    sequenceIndex: tick,
    revision,
    updateSequence: tick,
    operation: revision ? "update" : "add",
    event: {
      eventIndex: tick,
      lateralPosition: 0,
      longitudinalPosition: 0,
      playerSlot: 1,
      receiverPlayerId: 0,
      receiverPlayerSlot: 0,
      completionTick: 0,
      tick,
      sequenceIndex: tick,
      playerId: 1,
      team: "home",
      flags,
      eventType,
    },
  }
}

function run(frames: RealtimeFrame[], updates: RealtimeMomentumEventUpdate[] = []) {
  const history = new HistoricalDerivations()
  history.append(frames.map((raw, i) => ({
    ...raw,
    momentumEventUpdates: i === frames.length - 1 ? updates : [],
  })))
  const result = history.snapshot(frames.at(-1)!.tick).pressureStats
  if (result === "empty") throw new Error("Expected pass statistics")
  return result
}

describe("incremental TTI statistics", () => {
  it("counts pressure strictly below 0.5s without rounding into a band", () => {
    const frames = [
      raw(1, 1.999),
      raw(2, 2),
      raw(3, 2.25),
      raw(4, 1),
      raw(5, 10),
    ]
    const { teams, players, passPressure, positionedPasses } = run(frames, [
      pass(1),
      pass(2),
      pass(3),
      pass(4, 0, 8),
      pass(5),
    ])
    expect(teams.home).toMatchObject({
      ordinary: {
        total: 5,
        pressed: 2,
        pressedComplete: 1,
        free: 3,
        freeComplete: 3,
      },
    })
    expect(players.get(1)).toEqual(teams.home)
    expect(passPressure).toEqual(new Map([[1, true], [2, false], [3, false], [4, true], [5, false]]))
    const zones = buildPressureMap(positionedPasses, 0, "home")
    expect(pressurePassRate(zones.home![10]!)).toBe(40)
    expect(pressurePassSuccess(zones.home![10]!)).toBe(50)
    expect(zones.home?.[0]).toBeUndefined()
    expect(zones.away).toBeUndefined()
  })
  it("counts a pass once when two defenders are within the pressure threshold", () => {
    const frames = [raw(1), raw(2)]
    for (const frame of frames) {
      frame.players.push({ ...frame.players[1], playerId: 3, slot: 4, y: 1.7 })
    }
    const { teams, players, passPressure } = run(frames, [pass(2)])
    expect(teams.home).toMatchObject({
      ordinary: { total: 1, pressed: 1, pressedComplete: 1 },
    })
    expect(players.get(1)).toEqual(teams.home)
    expect(passPressure).toEqual(new Map([[2, true]]))
  })
  it.each([null, 0, 2, 3, 4, 5])(
    "blocks stage %s for pass matching and release fallback",
    (stage) => {
      const { teams } = run(
        [raw(1), raw(2, 1, stage, 0), raw(3, 1, stage), raw(4)],
        [pass(2), pass(3)]
      )
      expect(teams.home).toMatchObject({
        ordinary: { total: 2, pressed: 0, free: 0 },
      })
    }
  )
  it("excludes tagged restart passes and crosses from totals and pressure labels", () => {
    const { teams, players, passPressure, positionedPasses } = run(
      Array.from({ length: 9 }, (_, i) => i === 0 ? raw(1, 1, null, 0) : raw(i + 1)),
      [
        pass(1, 8),
        pass(2, 16),
        pass(3, 32),
        pass(4, 64),
        pass(5, 0, 8),
        pass(6, 64, 12),
        pass(7),
        pass(8, 0, 12),
        pass(9, 0, 13),
      ]
    )
    expect(teams.home).toMatchObject({
      ordinary: { total: 4, pressed: 4, pressedComplete: 2, free: 0, freeComplete: 0 },
    })
    expect(players.get(1)).toEqual(teams.home)
    expect(passPressure).toEqual(new Map([[5, true], [7, true], [8, true], [9, true]]))
    expect(buildPressureMap(positionedPasses, 0).home?.[10]).toEqual(teams.home)
  })
  it("plots the trajectory origin with both teams attacking upwards, across changes of ends", () => {
    const frames = [raw(1, 1), { ...raw(2, 1), period: 2 }, { ...raw(3, 1), period: 2 }]
    const updates = [pass(1, 0, 12), pass(2, 0x100, 13), pass(3, 0, 7)]
    for (const [index, update] of updates.entries()) {
      const direction = index === 1 ? 1 : -1
      const x = -34 * direction
      const y = 52.5 * direction
      // The event anchor is at midfield, away from the actual kick.
      update.event.trajectoryStartLateralPosition = x
      update.event.trajectoryStartLongitudinalPosition = y
      for (const player of frames[index].players) {
        player.x += x
        player.y += y
      }
    }
    updates[2].event.team = "away"
    frames[2].players[0].team = "away"
    frames[2].players[1].team = "home"
    const { positionedPasses, periodStarts } = run(frames, updates)
    const zones = buildPressureMap(positionedPasses, 0)
    expect(zones.home?.[0]?.ordinary).toMatchObject({ total: 2, pressed: 2, pressedComplete: 1 })
    expect(zones.away?.[0]?.ordinary).toMatchObject({ total: 1, pressed: 1, pressedComplete: 1 })
    const half = buildPressureMap(positionedPasses, pressureMapStartTick("half", 2, 3, periodStarts))
    expect(half.home?.[0]?.ordinary).toMatchObject({ total: 1, pressed: 1, pressedComplete: 0 })
    expect(half.away?.[0]).toEqual(zones.away?.[0])
  })
  it("filters the last 15 minutes by elapsed capture ticks across a display clock reset", () => {
    const firstHalf = { ...raw(11_000, 1), displayTick: 11_000 }
    const secondHalf = { ...raw(11_200, 1), period: 2, displayTick: 10_800 }
    const { positionedPasses, periodStarts } = run(
      [firstHalf, secondHalf],
      [pass(firstHalf.tick), pass(secondHalf.tick, 0x100, 13)],
    )
    const atBoundary = pressureMapStartTick("recent15", 2, 14_600, periodStarts)
    expect(buildPressureMap(positionedPasses, atBoundary).home?.[10]?.ordinary.total).toBe(2)
    const afterBoundary = pressureMapStartTick("recent15", 2, 14_601, periodStarts)
    expect(buildPressureMap(positionedPasses, afterBoundary).home?.[10]?.ordinary).toMatchObject({
      total: 1, pressed: 1, pressedComplete: 0,
    })
  })
  it("applies the last event revision only and never borrows from a conflicting holder", () => {
    const { teams } = run(
      [raw(1), raw(2, 1, 1, 0), raw(3, 1, 1, 0), raw(4), raw(5, 1, 1, 2)],
      [pass(2, 8), pass(2, 0, 8, 2), pass(2, 8, 7, 1), pass(3), pass(5)]
    )
    expect(teams.home).toMatchObject({
      ordinary: { total: 3, pressed: 2, pressedComplete: 1, free: 0 },
    })
  })
  it("prefers the earlier eligible sample when both adjacent frames have the passer", () => {
    const { teams } = run([raw(1), raw(2, 1.8, 1, 0), raw(3, 5)], [pass(2)])
    expect(teams.home.ordinary).toMatchObject({ total: 1, pressed: 1, free: 0 })
  })
  it("does not use a future sample across a gap, change of period or a recorded holder", () => {
    const { teams } = run(
      [raw(1, 1.8, 1, 0), raw(2, 1.8, 1, 0), { ...raw(3), period: 2 }, raw(5, 1.8, 1, 0), raw(7), raw(8, 1.8, 1, 2), raw(9)],
      [pass(2), pass(5), pass(8)]
    )
    expect(teams.home.ordinary).toMatchObject({ total: 3, pressed: 0, free: 0 })
  })
  it("keeps an observed pass in the denominator even when there are no classified samples", () => {
    const { teams } = run([raw(1, 1.8, 1, 0)], [pass(1)])
    expect(teams.home.ordinary).toMatchObject({ total: 1, pressed: 0, free: 0 })
  })
  it("breaks at gaps, period boundaries and partial frames", () => {
    const partial = raw(6)
    partial.players[1].y = NaN
    const { teams } = run(
      [raw(1), raw(3), { ...raw(4), period: 2 }, raw(5), partial, raw(7)],
      [pass(6)]
    )
    expect(teams.home).toMatchObject({
      ordinary: { total: 1, pressed: 0, free: 0 },
    })
  })
  it("replays only through the cursor and restores pass outcomes when seeking", async () => {
    const firstPass = pass(1, 0, 7)
    firstPass.event.completionTick = 3
    const revisedPass = pass(1, 0, 8, 1)
    revisedPass.event.trajectoryStartLateralPosition = 0
    revisedPass.event.trajectoryStartLongitudinalPosition = -1
    const restartRevision = pass(1, 16, 8, 2)
    const frames: RealtimeFrame[] = [
      { ...raw(1), momentumEventUpdates: [firstPass] },
      { ...raw(2), momentumEventUpdates: [] },
      { ...raw(3), momentumEventUpdates: [] },
      { ...raw(4), momentumEventUpdates: [revisedPass] },
      { ...raw(5), momentumEventUpdates: [restartRevision] },
    ]
    const archive = await preprocessReplayArchive({ ...replayFixture(), frames })
    const session = new ReplaySession(archive, { checkpointInterval: 1, maxCheckpoints: 6 })
    const expectHome = (index: number, total: number, completed: number) => {
      const stats = session.seek(index).pressureStats
      if (total === 0) expect(stats).toBe("empty")
      else expect(stats).toMatchObject({
        teams: { home: { ordinary: { total, pressed: total, pressedComplete: completed } } },
        passPressure: new Map([[1, true]]),
      })
      if (typeof stats === "object") {
        const zones = buildPressureMap(stats.positionedPasses, pressureMapStartTick("half", 1, index + 1, stats.periodStarts))
        expect(zones.home?.[completed ? 10 : 7]).toEqual(stats.teams.home)
        expect(zones.home?.[completed ? 7 : 10]).toBeUndefined()
      }
    }
    expectHome(0, 0, 0)
    expectHome(1, 0, 0)
    expectHome(2, 1, 1)
    expectHome(3, 1, 0)
    expectHome(4, 0, 0)
    expectHome(1, 0, 0)
    expectHome(2, 1, 1)
    expectHome(4, 0, 0)
  })
  it("counts the event once at its own tick and resolves the next frame only when the cursor reaches it", async () => {
    const frames: RealtimeFrame[] = [
      { ...raw(1), momentumEventUpdates: [] },
      { ...raw(2, 1.8, 1, 0), momentumEventUpdates: [] },
      { ...raw(3, 1.8, 1, 0), momentumEventUpdates: [pass(3, 0, 12)] },
      { ...raw(4), momentumEventUpdates: [] },
    ]
    const archive = await preprocessReplayArchive({ ...replayFixture(), frames })
    const session = new ReplaySession(archive, { checkpointInterval: 1 })
    for (const [index, matched] of [[2, 0], [3, 1], [2, 0], [3, 1]]) {
      const snapshot = session.seek(index)
      expect(snapshot.tacticalEvents).toEqual(expect.arrayContaining([
        expect.objectContaining({ sequenceIndex: 3, playerId: 1 }),
      ]))
      expect(snapshot.pressureStats).toMatchObject({
        teams: { home: { ordinary: { total: 1, pressed: matched, pressedComplete: matched, free: 0 } } },
        passPressure: matched ? new Map([[3, true]]) : new Map(),
      })
    }
  })

  it("assigns S when the release window closes without pressure evidence", () => {
    const frames = [raw(1, 1.8, 1, 0), raw(10, 1.8, 1, 0)]
    const { teams, passPressure } = run(frames, [pass(1)])
    expect(teams.home.ordinary).toMatchObject({ total: 1, free: 1, freeComplete: 1 })
    expect(passPressure).toEqual(new Map([[1, false]]))
  })

  it("finalizes pending pressure labels at the end of a completed archive", async () => {
    const update = pass(1)
    const frames = [
      { ...raw(1, 1.8, 1, 0), momentumEventUpdates: [update] },
      raw(2, 1.8, 1, 0),
    ]
    const archive = await preprocessReplayArchive({ ...replayFixture(), frames })
    const session = new ReplaySession(archive, { checkpointInterval: 1 })
    expect(session.seek(0).pressureStats).toMatchObject({ passPressure: new Map() })
    expect(session.seek(1).pressureStats).toMatchObject({ passPressure: new Map([[1, false]]) })
    expect(session.seek(0).pressureStats).toMatchObject({ passPressure: new Map() })
  })

  it("calibrates a pass on the first frame with a directed release without a recorded holder", async () => {
    const update = pass(10, 0, 12)
    update.event.lateralPosition = 4
    update.event.trajectoryStartLateralPosition = 4
    update.event.trajectoryStartLongitudinalPosition = 0
    update.event.trajectoryEndLateralPosition = 4
    update.event.trajectoryEndLongitudinalPosition = 12
    const frames = [raw(10, 5, 1, 1), raw(11, 5, 1, 0), raw(12, 1, 1, 0), raw(13, 5, 1, 2)]
    for (const [index, frame] of frames.entries()) {
      frame.ballXCentimeters = 400
      frame.ballYCentimeters = [0, -100, 0, 300][index]
      for (const player of frame.players) player.x = 4
      frame.momentumEventUpdates = index === 0 ? [update] : []
    }
    const archive = await preprocessReplayArchive({ ...replayFixture(), frames })
    const session = new ReplaySession(archive, { checkpointInterval: 1 })
    for (const [index, expected] of [[1, false], [3, true], [1, false], [3, true]] as const) {
      expect(session.seek(index).pressureStats).toMatchObject({
        teams: { home: { ordinary: { total: 1, pressed: Number(expected), free: Number(!expected) } } },
        passPressure: new Map([[10, expected]]),
      })
    }
  })

  it("keeps a holderless ball moving opposite the event trajectory unclassified", () => {
    const update = pass(10)
    update.event.trajectoryEndLongitudinalPosition = 12
    update.event.trajectoryEndLateralPosition = 0
    const next = raw(11, 1, 1, 0)
    next.ballYCentimeters = -300
    expect(run([raw(10, 1, 1, 0), next], [update]).passPressure.size).toBe(0)
  })

  it("can calibrate a blocked pass when the outgoing ball deflects at the pass origin", () => {
    const update = pass(10, 0, 9)
    update.event.trajectoryEndLongitudinalPosition = 1
    update.event.trajectoryEndLateralPosition = 0
    const approach = raw(9, 1, 1, 0)
    approach.ballYCentimeters = 40
    const deflection = raw(11, 1, 1, 0)
    deflection.ballYCentimeters = -180
    const result = run([approach, raw(10, 1, 1, 0), deflection], [update])
    expect(result.passPressure).toEqual(new Map([[10, true]]))
    expect(result.teams.home.ordinary).toMatchObject({ pressed: 1, pressedComplete: 0 })
  })
})
