import { afterEach, expect, it, vi } from "vitest"
import { useRealtimeMatch } from "@/api/realtimeMatch"
import type { LiveSink } from "@/api/liveClient"
import type { V1Client, Batch } from "@/api/v1Client"
import { frame, replayFixture } from "./replay/replayTestFixtures"
import { decodeRealtimeRatingInputs } from "@/lib/ratingCalculator"
import type { RealtimeRatingInputs } from "@/api/realtimeMatch"
import type { MatchSnapshot } from "@/types/match"
import type { LiveMotionSource } from "@/api/liveMotionSource"
import { preprocessReplayArchive } from "@/api/replay/replayPreprocessor"
import { ReplaySession } from "@/api/replay/replaySession"

function through(matchId: string, revision: number): Batch["through"] {
  return {
    availability: "ready",
    state: "live",
    sessionId: "s",
    matchId,
    revision: String(revision),
    frameRevision: String(revision),
    metadataRevision: "1",
    tacticsRevision: "0",
    eventSequence: "0",
    frameCount: revision,
    missingTicks: "0",
    pomSettled: false,
  }
}

const state = vi.hoisted(() => ({
  setMatch: vi.fn(),
  sink: undefined as LiveSink | undefined,
  cleanup: undefined as (() => void) | undefined,
}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => () => void) => {
    state.cleanup = effect()
  },
  useState: () => [null, state.setMatch],
  useRef: (current: unknown) => ({ current }),
}))
vi.mock("@/api/liveClient", async (original) => ({
  ...(await original<typeof import("@/api/liveClient")>()),
  connectV1: (_: unknown, sink: LiveSink) => {
    state.sink = sink
    return () => {}
  },
}))
afterEach(() => {
  state.cleanup?.()
  state.setMatch.mockClear()
})

it("publishes pressure statistics as confirmed live frames arrive", async () => {
  useRealtimeMatch(true, "http://127.0.0.1", undefined, {} as V1Client)
  const sink = state.sink!
  const samples = [1, 2, 3, 4].map((tick) => {
    const next = frame(tick)
    next.executedStage = 1
    next.ballHolderPlayerId = undefined
    next.ballYCentimeters = [-100, 0, 300, 600][tick - 1]
    next.players = next.players.map((player) => ({
      ...player,
      x: 0,
      y: player.team === "home" ? 0 : 1,
      isOnPitch: true,
      speedCentimetersPerSecond: 0,
      angleDegrees: 0,
    }))
    return next
  })
  const event = replayFixture().frames[1].momentumEvents[0]
  samples[1].momentumEvents = [{
    ...event,
    tick: 1,
    lateralPosition: 0,
    longitudinalPosition: 0,
    trajectoryEndLateralPosition: 0,
    trajectoryEndLongitudinalPosition: 12,
  }]
  const pressure = () => (state.setMatch.mock.lastCall?.[0]?.value as MatchSnapshot)?.pressureStats
  sink.reset(samples[0].matchId)
  samples.forEach((sample, index) => {
    sink.page({
      through: through(sample.matchId, index + 1),
      frames: [sample],
      rows: [],
      frameRevision: String(index + 1),
      last: true,
    })
    if (index < 2) expect(pressure()).toBe("empty")
    if (index === 2) {
      const match = state.setMatch.mock.lastCall?.[0]?.value as MatchSnapshot
      expect(match.tacticalEvents).toEqual(expect.arrayContaining([
        expect.objectContaining({ sequenceIndex: event.sequenceIndex, playerId: event.playerId }),
      ]))
      expect(pressure()).toMatchObject({
        teams: { home: { ordinary: { total: 1, pressed: 0, free: 0 } } },
        passPressure: new Map(),
      })
    }
  })
  expect(pressure()).toMatchObject({
    teams: { home: { ordinary: { total: 1, pressed: 1, pressedComplete: 1 } } },
    passPressure: new Map([[event.sequenceIndex, true]]),
  })
  const archive = await preprocessReplayArchive({
    ...replayFixture(),
    frames: [...samples, frame(5)],
  })
  const replayPressure = new ReplaySession(archive).seek(3).pressureStats
  expect(pressure()).toEqual(replayPressure)
  sink.settled(true)
  expect(pressure()).toMatchObject({ teams: { home: { ordinary: { total: 1, pressed: 1 } } } })
  sink.reset("new-match")
  expect(pressure()).toBeUndefined()
})

it("keeps rating event prefixes when JSON resumes after an archive snapshot", () => {
  const source = {
    reset: vi.fn(),
    resetMovement: vi.fn(),
    setStatus: vi.fn(),
    publish: vi.fn(),
    ingestMovementFrames: vi.fn(),
  }
  const wire: RealtimeRatingInputs = {
    statsPacked: btoa(String.fromCharCode(...new Uint8Array(36))),
    internalW25: 0,
    internalW24: 0,
    specialW2C: 0,
    specialW2D: 0,
    specialW2E: 0,
    specialW2F: 0,
    specialW30: 0,
    specialW31: 0,
    rawInternalRating: 6700,
    specialConditionA: 0,
    specialConditionB: 0,
    inPossessionRoleDuty: "128",
    outOfPossessionRoleDuty: "0",
    totalEligibleDuration: 100,
    ratingEventsCommonLength: 0,
    ratingEventsTail: [btoa(String.fromCharCode(...new Uint8Array(16)))],
  }
  useRealtimeMatch(
    true,
    "http://127.0.0.1",
    source as unknown as LiveMotionSource,
    {} as V1Client
  )
  const first = frame(1)
  first.players[0] = {
    ...first.players[0],
    archiveRatingInputs: decodeRealtimeRatingInputs(wire),
  }
  state.sink!.reset(first.matchId)
  state.sink!.page({
    through: through(first.matchId, 1),
    frames: [first],
    rows: [],
    frameRevision: "1",
    last: false,
  })
  for (const tick of [2, 3]) {
    const next = frame(tick)
    next.players[0] = {
      ...next.players[0],
      ratingInputs: {
        ...wire,
        totalEligibleDuration: tick * 100,
        ratingEventsCommonLength: 1,
        ratingEventsTail: [],
      },
    }
    state.sink!.page({
      through: through(next.matchId, tick),
      frames: [next],
      rows: [{ operation: "append", frameRevision: String(tick) }],
      last: true,
    })
  }
  const restored = source.ingestMovementFrames.mock.calls
    .flatMap((call) => call[0])
    .find((value) => value.tick === 2)
  expect(restored.players[0].archiveRatingInputs.ratingEvents).toHaveLength(1)
  expect(
    restored.players[0].archiveRatingInputs.classificationDurations
  ).toEqual([{ categoryBit: 7, duration: 200 }])
})

it("does not replace a newer WS correction with an older same-tick history frame", () => {
  useRealtimeMatch(true, "http://127.0.0.1", undefined, {} as V1Client)
  const old = { ...frame(7), sequence: 100 }
  const latest = { ...old, sequence: 101, home: { ...old.home, goals: 1 } }
  state.sink!.reset(old.matchId)
  state.sink!.current(latest)
  expect(state.setMatch.mock.lastCall?.[0].value.score.home).toBe(1)
  state.sink!.page({
    through: through(old.matchId, 1),
    frames: [old],
    rows: [{ operation: "append", frameRevision: "1" }],
    last: true,
  })
  expect(state.setMatch.mock.lastCall?.[0].value.score.home).toBe(1)
})

it("uses fallback pitch dimensions until v1 venue metadata arrives", () => {
  useRealtimeMatch(true, "http://127.0.0.1", undefined, {} as V1Client)
  const raw = { ...frame(7), halfPitchWidth: 0, halfPitchLength: 0 }
  state.sink!.reset(raw.matchId)
  state.sink!.current(raw)
  expect(state.setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({
    width: 68.625,
    length: 100.65,
  })
  state.sink!.metadata({
    ...replayFixture().metadata,
    matchId: raw.matchId,
    halfPitchWidth: 36,
    halfPitchLength: 54,
  })
  expect(state.setMatch.mock.lastCall?.[0].value.pitchDimensions).toEqual({
    width: 72,
    length: 108,
  })
})
