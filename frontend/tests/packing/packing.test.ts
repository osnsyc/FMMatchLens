import { xtKeys } from "@/api/xt/expectedThreat"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { measurePacking, packingSample } from "@/api/packing/geometry"
import { PackingHistory, PackingTracker, teamPackingKeys } from "@/api/packing/packing"
import type {
  RealtimeFrame,
  RealtimeMomentumEventUpdate,
  RealtimeMatchMetadata,
} from "@/api/realtimeMatch"
import { preprocessReplayArchive } from "@/api/replay/replayPreprocessor"
import { HistoricalDerivations } from "@/api/replay/replayDerivations"
import { ReplaySession } from "@/api/replay/replaySession"
import { MatchStatsPanel } from "@/components/MatchStatsPanel"
import { defaultKeyStatSelection, keyStatColumns, packingStatMetrics, parseKeyStatOrder, xtStatMetrics, playerStatColumnGroups, playerStatGroups } from "@/lib/playerStatMetrics"
import { teamPressureStatMetrics } from "@/lib/pressureStatMetrics"
import { frame, replayFixture } from "../replay/replayTestFixtures"
import { event } from "../possession/fixtures"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const metadata: RealtimeMatchMetadata = {
  ...replayFixture().metadata,
  players: [
    {
      slot: 3,
      playerId: 1,
      team: "away",
      position: "GK",
      displayName: "Keeper",
    },
  ],
}
function sample(tick: number, end = false, holder?: number) {
  const f = frame(tick)
  f.executedStage = 1
  f.possessionTeam = "home"
  const y = end ? -20 : 0
  f.halfPitchLength = 50
  f.ballHolderPlayerId = holder
  f.ballYCentimeters = y * 100
  const [passer, receiver, opponent] = f.players
  // IDs ahead at the start: 2,3,4,5,6,8. At reception: 2,4,5,7.
  const distances = end
    ? [44, 5, 38, 12, 16, 34, 24, 39]
    : [1, 5, 10, 15, 20, 25, 51, 35]
  f.players = [
    {
      ...passer,
      x: 0,
      y: holder === 101 ? y : 0,
      isBallHolder: holder === 101,
    },
    { ...receiver, x: 0, y: -20, isBallHolder: holder === 102 },
    ...distances.map((d, i) => ({
      ...opponent,
      slot: i + 3,
      playerId: i + 1,
      x: 0,
      y: d - 50,
      isBallHolder: false,
    })),
  ]
  return { frame: f, metadata, period: 1, x: 0, y }
}
type Sample = ReturnType<typeof sample>

function geometrySample({ frame, period, metadata, x, y }: Sample) {
  return { ...packingSample(frame, period, metadata), x, y }
}
function pass(revision = 0, type = 7, flags = 0): RealtimeMomentumEventUpdate {
  return {
    sequenceIndex: 1,
    updateSequence: revision + 1,
    operation: revision ? "update" : "add",
    revision,
    event: {
      ...event(1, type, 101, "home", flags, 1),
      completionTick: 3,
      receiverPlayerId: 102,
      trajectoryStartLateralPosition: 0,
      trajectoryStartLongitudinalPosition: 0,
      trajectoryEndLateralPosition: 0,
      trajectoryEndLongitudinalPosition: -20,
    },
  }
}
function track(
  frames: Sample[],
  updates: RealtimeMomentumEventUpdate[] = [pass()]
) {
  const tracker = new PackingTracker()
  const history = new PackingHistory()
  for (const item of frames)
    history.apply(
      tracker.append(
        item.frame,
        item.frame.tick === 3 ? updates : [],
        item.metadata
      )
    )
  history.apply(tracker.finish())
  return { ...history.snapshot(), actions: history.actionDetails() }
}
const flight = () => [sample(1, false, 101), sample(2), sample(3, true, 102)]
it("counts identities, simultaneous recoveries and the nearest five outfield opponents at release", () => {
  const result = measurePacking(geometrySample(sample(1)), geometrySample(sample(3, true)), "home", 101, 102)!
  expect(result.bypassed).toEqual([3, 6, 8])
  expect(result.defenders).toEqual([3, 6])
  expect(result.recovered).toEqual([7])
  expect(result.bypassed.length - result.recovered.length).toBe(2)
})
it("uses radial distances, strict ties and reverses the target for away play and halftime", () => {
  const start = sample(1)
  const end = sample(2, true)
  const p = start.frame.players.find((p) => p.playerId === 3)!
  p.x = 51
  const tied = start.frame.players.find((p) => p.playerId === 6)!
  tied.y = 0
  const bypassed = (team: "home" | "away") =>
    measurePacking(geometrySample(start), geometrySample(end), team, 101, 102)?.bypassed
  expect(bypassed("home")).toEqual([8])
  for (const item of [start, end]) {
    item.period = 2
    item.y = -item.y
    for (const q of item.frame.players) q.y = -q.y
  }
  expect(bypassed("home")).toEqual([8])
  for (const item of [start, end]) {
    item.period = 1
    item.metadata = {
      ...metadata,
      players: [{ ...metadata.players[0], team: "home" }],
    }
    for (const q of item.frame.players)
      q.team = q.team === "home" ? "away" : "home"
  }
  expect(bypassed("away")).toEqual([8])
})
it.each([7, 12])(
  "credits the receiver separately without doubling team Packing for event %d",
  (type) => {
    const result = track(flight(), [pass(0, type)])
    expect(result.teams.home).toMatchObject({
      packing: 3,
      packingPass: 3,
      packingCarry: undefined,
      packingDefenders: 2,
      packingActions: 1,
    })
    expect(result.byPlayer.get("home:101")?.packing).toBe(3)
    expect(result.byPlayer.get("home:102")).toMatchObject({
      packing: 0,
      packingReceiving: 3,
    })
    expect(result.teams.away.packing).toBeUndefined()
  }
)
it("does not credit failed passes, throw-ins or self-passes", () => {
  for (const u of [pass(0, 6), pass(0, 7, 8), pass(0, 13)]) {
    expect(track(flight(), [u]).teams.home.packingPass).toBeUndefined()
  }
  const u = pass()
  u.event.receiverPlayerId = 101
  expect(track(flight(), [u]).actions).toHaveLength(0)
})
it("uses the event ticks even when the receiver has an earlier tracked contact", () => {
  const frames = [
    sample(1, false, 101),
    sample(2),
    sample(3, true, 102),
    sample(4),
    sample(5, true),
  ]
  const u = pass()
  u.event.completionTick = 5
  expect(track(frames, [u]).actions[0].endTick).toBe(5)
  expect(track(frames.slice(0, -1), [u]).teams.home.packingPass).toBeUndefined()
})
it("skips missing tracks, unmatched lineups, unknown keepers and non-playing phases", () => {
  for (const mutate of [
    (f: RealtimeFrame) => {
      f.players[4].x = NaN
    },
    (f: RealtimeFrame) => {
      f.players[4].isOnPitch = false
    },
    (f: RealtimeFrame) => {
      f.players[2].playerId = 77
    },
    (f: RealtimeFrame) => {
      f.period = 2
    },
    (f: RealtimeFrame) => {
      f.matchPeriod = 4
    },
  ]) {
    const a = flight()
    mutate(a[2].frame)
    expect(track(a).teams.home.packingPass).toBeUndefined()
  }
})

it("uses legacy keeper roles only when the frame allows a fallback", () => {
  const frames = flight()
  frames[2].frame.tactics = null
  expect(track(frames).teams.home.packingPass).toBeUndefined()
  frames[2].frame.legacyFormation = true
  expect(track(frames).teams.home.packingPass).toBe(3)
})

it("closes a continuous controlled carry only once and bridges a single empty holder observation", () => {
  const first = sample(1, false, 101)
  const middle = sample(2)
  middle.frame.ballYCentimeters = -300
  middle.frame.players[0].y = -3
  const advance = sample(3, false, 101)
  const last = sample(4, false, 101)
  for (const { frame } of [advance, last]) {
    frame.ballYCentimeters = -600
    frame.players[0].y = -6
    frame.players[3].y = 1
  }
  const s = track(
    [first, middle, advance, last],
    []
  )
  expect(s.teams.home).toMatchObject({
    packingCarry: 1,
    packing: 1,
    packingPass: undefined,
    packingActions: 1,
  })
  expect(s.actions[0].receiverId).toBeUndefined()
  expect(track([first, advance], []).teams.home.packingCarry).toBe(1)
  expect(track([first, last], []).actions).toHaveLength(0)
  const backward = sample(4, false, 101)
  backward.frame.ballYCentimeters = -300
  backward.frame.players[0].y = -3
  expect(track([advance, backward], []).actions).toHaveLength(0)
})

it.each([false, true])("rejects a 20 m movement across two ticks in live and replay (holder change: %s)", async (holderChange) => {
  const samples = [sample(1, false, 101), sample(2), sample(3, true, 101)]
  if (holderChange) samples.push(sample(4, true, 102))
  const frames = samples.map(({ frame }) => frame)
  const lastIndex = frames.length - 1
  const live = new HistoricalDerivations()
  for (const frame of frames) live.appendFrame(frame, undefined, metadata)
  live.finishPacking()
  const expected = live.snapshot(frames[lastIndex].tick, true).packing
  expect(expected.teams.home.packingCarry).toBeUndefined()
  expect(expected.byPlayer.size).toBe(0)

  const archive = await preprocessReplayArchive({
    ...replayFixture(), frames, metadata, metadataTimeline: [metadata],
  })
  const session = new ReplaySession(archive, { checkpointInterval: 1 })
  expect(session.seek(lastIndex).packing).toEqual(expected)
  session.seek(0)
  expect(session.seek(lastIndex).packing).toEqual(expected)
  session.dispose()
})

function boundaryFlight() {
  return [0, -3, -6].map((y, index) => {
    const item = sample(index + 1, false, 101)
    item.frame.ballYCentimeters = y * 100
    item.frame.players[0].y = y
    item.frame.players[3].y = -2
    return item
  })
}

it("leaves pass endpoints available on a non-stage-1 tick while splitting a carry", () => {
  const frames = flight()
  frames[2].frame.executedStage = 2
  expect(track(frames).teams.home.packingPass).toBe(3)

  const carry = boundaryFlight()
  expect(track(carry, []).teams.home.packingCarry).toBe(1)
  carry[1].frame.executedStage = 2
  expect(track(carry, []).teams.home.packingCarry).toBeUndefined()
})

it.each([
  [7, 0x08, 2, 0],  // throw-in
  [12, 0x40, 2, 0], // corner
  [7, 0x10, 2, 0],  // attacking free kick
  [7, 0x20, 2, 0],  // defensive free kick
  [18, 0, 2, 0],    // fouled
  [19, 0, 2, 0],    // foul committed
  [22, 0, 2, 0],    // penalty
  [23, 0, 2, 0],    // offside
  [1, 0, 1, 2],     // goal
  [49, 0, 1, 2],    // own goal
  [11, 0, 1, 2],    // pass out of play
  [16, 0, 1, 2],    // cross out of play
])("breaks a same-holder carry for event type %i with flags %i", (type, flags, tick, completionTick) => {
  const frames = boundaryFlight()
  frames[1].frame.momentumEventUpdates = [{
    ...pass(0, type, flags),
    event: { ...pass(0, type, flags).event, tick, completionTick },
  }]
  const live = new HistoricalDerivations()
  for (const { frame } of frames) live.appendFrame(frame, undefined, metadata)
  live.finishPacking()
  expect(live.snapshot(3, true).packing.teams.home.packingCarry).toBeUndefined()
})

it("retracts a closed carry at an arriving stoppage and restores it when the event is corrected", async () => {
  const frames = [...boundaryFlight(), sample(4), sample(5), sample(6), sample(7)].map(({ frame }) => frame)
  frames[0].momentumEvents = [event(10, 54, 101, "home", 0, frames[0].tick)]
  frames[3].executedStage = 2
  const foul = pass(0, 19)
  foul.event.tick = 2
  frames[4].momentumEventUpdates = [foul]
  frames[5].momentumEventUpdates = [{ ...pass(1, 54), event: { ...foul.event, eventType: 54 } }]
  const archive = await preprocessReplayArchive({
    ...replayFixture(), frames, metadata, metadataTimeline: [metadata],
  })
  const session = new ReplaySession(archive, { checkpointInterval: 1 })
  const live = new HistoricalDerivations()
  for (const [index, frame] of frames.entries()) {
    live.appendFrame(frame, undefined, metadata)
    if (index === frames.length - 1) live.finishPacking()
    const replay = session.advanceTo(index)
    const snapshot = live.snapshot(frame.tick)
    expect(replay.packing).toEqual(snapshot.packing)
    expect(replay.xt).toEqual(snapshot.xt)
  }
  expect(session.seek(4).xt?.teams.home.carries).toBe(0)
  expect(session.seek(3).xt?.teams.home.carries).toBe(1)
  expect(session.seek(5).xt?.teams.home.carries).toBe(1)
  expect(session.seek(4).packing?.teams.home.packingCarry).toBeUndefined()
  expect(session.seek(3).packing?.teams.home.packingCarry).toBe(1)
  expect(session.seek(5).packing?.teams.home.packingCarry).toBe(1)
  session.dispose()
})

it("withdraws a carry crossing a stoppage whose tracking has expired", () => {
  const tracker = new PackingTracker()
  const history = new PackingHistory()
  for (const { frame } of boundaryFlight()) history.apply(tracker.append(frame, [], metadata))
  const stopped = sample(4).frame
  stopped.executedStage = 2
  history.apply(tracker.append(stopped, [], metadata))
  expect(history.snapshot().teams.home.packingCarry).toBe(1)

  const foul = pass(0, 19)
  foul.event.tick = 2
  history.apply(tracker.append(sample(600).frame, [foul], metadata))
  expect(history.snapshot().teams.home.packingCarry).toBeUndefined()
})
it("retracts a corrected pass, ignores stale revisions, and never mutates prior snapshots", () => {
  const tracker = new PackingTracker()
  const history = new PackingHistory()
  const apply = (
    f: Sample,
    ...updates: RealtimeMomentumEventUpdate[]
  ) => history.apply(tracker.append(f.frame, updates, metadata))
  for (const f of flight()) apply(f)
  apply(sample(5), pass())
  const before = history.snapshot()
  expect(before.teams.home.packing).toBe(3)
  apply(sample(6), pass(1, 7, 4))
  expect(history.snapshot()).toBe(before)
  apply(sample(7), pass(2, 6), pass(1))
  const after = history.snapshot()
  expect(history.actionDetails()).toHaveLength(0)
  expect(after.teams.home.packing).toBeUndefined()
  expect(after.byPlayer.get("home:102")?.packingReceiving ?? 0).toBe(0)
  expect(before.teams.home.packing).toBe(3)
  expect(before.byPlayer.get("home:102")?.packingReceiving).toBe(3)
})

it("reuses the published snapshot when revisions leave visible figures unchanged", () => {
  const history = new PackingHistory()
  const [action] = track(flight()).actions
  history.apply([{ id: 1, action }])
  const first = history.snapshot()
  const replacement = { ...action, recovered: [] }
  history.apply([{ id: 1, action: replacement }])
  expect(history.snapshot()).toBe(first)
  expect(history.actionDetails()).toEqual([replacement])

  const zero = { ...action, bypassed: [], defenders: [] }
  history.apply([{ id: 2, action: zero }, { id: 3 }])
  expect(history.snapshot()).toBe(first)

  history.apply([{ id: 1, action: { ...action, playerId: 110 } }])
  const changed = history.snapshot()
  expect(changed.teams).toBe(first.teams)
  expect(changed.byPlayer.get("home:110")?.packingPass).toBe(3)
  expect(first.byPlayer.get("home:101")?.packingPass).toBe(3)
})

it("keeps only tracking and revision fields and releases them when finishing", () => {
  const tracker = new PackingTracker()
  const first = sample(1, false, 101)
  const pending = pass()
  const unrelated = pass(2, 4)
  unrelated.event.sequenceIndex = unrelated.sequenceIndex = 2
  tracker.append(first.frame, [pending, unrelated], metadata)
  const state = tracker.exportState()
  expect(state.frames[1]?.frame).not.toHaveProperty("momentumEvents")
  expect(state.frames[1]?.frame.players[0]).not.toHaveProperty("slot")
  expect(state.frames[1]).not.toHaveProperty("metadata")
  expect(state.pending.get(1)).toBe(state.latest.get(1))
  expect(state.pending.get(1)).not.toHaveProperty("trajectoryPoints")
  expect(state.latest.get(2)).toBe(2)
  expect(tracker.finish()).toHaveLength(0)
  expect(tracker.exportState().frames.filter(Boolean)).toHaveLength(0)
  expect(tracker.exportState().pending.size).toBe(0)
  expect(tracker.exportState().latest.size).toBe(0)
  expect(tracker.activeRun).toBeUndefined()
  expect(tracker.finish()).toHaveLength(0)
  tracker.restoreState(state)
  expect(tracker.append(sample(3, true, 102).frame, [pass(1, 7, 4)], metadata))
    .toMatchObject([{ id: 1, action: { bypassed: [3, 6, 8] } }])
})

it("settles the terminal carry once in live and only on the last replay frame", async () => {
  const frames = boundaryFlight().map(({ frame }) => frame)
  frames[0].momentumEvents = [event(10, 54, 101, "home", 0, frames[0].tick)]
  frames[1].ballHolderPlayerId = undefined
  const last = frames[2]
  const live = new HistoricalDerivations()
  for (const frame of frames) live.appendFrame(frame, undefined, metadata)
  const before = live.snapshot(last.tick).packing
  expect(before.teams.home.packingCarry).toBeUndefined()
  expect(live.snapshot(last.tick, true).packing).toBe(before)
  live.finishPacking()
  const finished = live.snapshot(last.tick, true).packing
  expect(finished.teams.home.packingCarry).toBe(1)
  expect(live.exportState().tracker).toBeUndefined()
  live.finishPacking()
  expect(live.snapshot(last.tick, true).packing).toBe(finished)

  const archive = await preprocessReplayArchive({
    ...replayFixture(), frames, metadata, metadataTimeline: [metadata],
  })
  const session = new ReplaySession(archive, { checkpointInterval: 1 })
  const liveXt = live.snapshot(last.tick, true).xt
  expect(liveXt.teams.home.carries).toBe(1)
  const terminal = session.seek(2)
  expect(terminal.packing).toEqual(finished)
  expect(terminal.xt).toEqual(liveXt)
  const start = session.seek(0)
  expect(start.packing).toEqual(before)
  expect(start.xt?.teams.home.carries).toBe(0)
  expect(session.seek(2).xt).toEqual(liveXt)
  session.dispose()
})

it("publishes a pending pass at its completion tick in live and replay", async () => {
  const frames = flight().map((s) => s.frame)
  frames[0].momentumEventUpdates = [pass()]
  const archive = await preprocessReplayArchive({
    ...replayFixture(),
    metadata,
    metadataTimeline: [metadata],
    frames,
  })
  const session = new ReplaySession(archive, { checkpointInterval: 1 })
  const last = session.seek(2)
  expect(last.packing?.teams.home.packing).toBe(3)
  expect(session.seek(1).packing?.teams.home.packing).toBeUndefined()
  expect(session.seek(2).packing).toEqual(last.packing)
  const live = new HistoricalDerivations()
  live.appendFrame(frames[0], undefined, metadata)
  const checkpoint = live.exportState()
  for (let repeat = 0; repeat < 2; repeat++) {
    live.restoreState(checkpoint)
    for (const f of frames.slice(1)) live.appendFrame(f, undefined, metadata)
    live.finishPacking()
    expect(live.snapshot(3, true).packing).toEqual(last.packing)
  }
  const fields = packingStatMetrics
  expect(fields).toHaveLength(6)
  expect(fields[0].value(last.players[0], undefined, last.packing)).toBe(3)
  expect(fields[5].value(last.players[1], undefined, last.packing)).toBe(3)
  expect(fields[0].value(last.players[0])).toBeUndefined()

  const renderStats = (group: string) => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key.endsWith("matchStats.group") ? JSON.stringify(group)
        : key.endsWith("matchStats.order") ? JSON.stringify({ [group]: [...teamPackingKeys].reverse() })
        : null,
    })
    try {
      return renderToStaticMarkup(createElement(MatchStatsPanel, { match: last, isFocusMode: true }))
    } finally {
      vi.unstubAllGlobals()
    }
  }
  const derived = renderStats("derived")
  const attack = renderStats("attack")
  const all = renderStats("all")
  const pressureLabel = `>derivedStats.metrics.${teamPressureStatMetrics[0].id}</span><svg`
  let derivedPosition = -1
  let allPosition = -1
  for (const key of [...teamPackingKeys].reverse()) {
    const brandedLabel = `>derivedStats.metrics.${key}</span><svg`
    const nextDerivedPosition = derived.indexOf(brandedLabel)
    const nextAllPosition = all.indexOf(brandedLabel)
    expect(nextDerivedPosition).toBeGreaterThan(derivedPosition)
    expect(nextAllPosition).toBeGreaterThan(allPosition)
    derivedPosition = nextDerivedPosition
    allPosition = nextAllPosition
    expect(attack).not.toContain(brandedLabel)
  }
  for (const key of xtKeys) {
    const brandedLabel = `>derivedStats.metrics.${key}</span><svg`
    expect(derived).toContain(brandedLabel)
    expect(all).toContain(brandedLabel)
    expect(attack).not.toContain(brandedLabel)
  }
  expect(derived.indexOf(pressureLabel)).toBeGreaterThan(derivedPosition)
  expect(all.indexOf(pressureLabel)).toBeGreaterThan(allPosition)
  session.dispose()
})

it("offers Packing and xT as opt-in derived columns in the core editor", () => {
  expect(packingStatMetrics).toHaveLength(6)
  expect(xtStatMetrics.map(({ id }) => id)).toEqual(xtKeys)
  for (const field of [...packingStatMetrics, ...xtStatMetrics]) {
    expect(keyStatColumns).toContain(field)
    expect(defaultKeyStatSelection[field.id]).toBe(false)
    expect(playerStatGroups.some((group) => group.fields.includes(field))).toBe(false)
    expect(playerStatColumnGroups.filter((group) => group.fields.some(({ id }) => id === field.id)).map(({ id }) => id)).toEqual(["derived"])
    expect(parseKeyStatOrder([field.id])[0]).toBe(field.id)
  }
})

it("ends a carry on the controlled release and starts the pass at that same contact", () => {
  const frames = boundaryFlight()
  const u = pass()
  u.event.tick = 3
  u.event.completionTick = 4
  u.event.trajectoryStartLongitudinalPosition = -6
  const result = track([...frames, sample(4, true, 102)], [u])
  expect(result.teams.home.packingCarry).toBeDefined()
  expect(result.actions.find(action => action.receiverId === 102)?.startTick).toBe(3)
})

it.each([
  { type: 7, missingRelease: false },
  { type: 12, missingRelease: false },
  { type: 4, missingRelease: false },
  { type: 7, missingRelease: true },
])("truncates a stale holder at a late type $type release, with missing release frame $missingRelease", async ({ type, missingRelease }) => {
  const releaseTick = 110
  const frames = [105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115]
    .filter((tick) => !missingRelease || tick !== releaseTick)
    .map((tick) => {
      const { frame } = sample(tick, false, 101)
      const y = -1.5 * (tick - 105)
      frame.ballYCentimeters = y * 100
      frame.players[0].y = y
      frame.players[3].y = -3
      return frame
    })
  const release = pass(0, type)
  release.event.tick = releaseTick
  release.event.completionTick = 116
  frames.at(-1)!.momentumEventUpdates = [release]

  const tracker = new HistoricalDerivations()
  for (const frame of frames) tracker.appendFrame(frame, undefined, metadata)
  tracker.finishPacking()
  const carries = tracker.exportState().packing.filter(({ id }) => id < 0)
  expect(carries).toHaveLength(1)
  expect(carries[0].action).toMatchObject({ startTick: 105, endTick: missingRelease ? 109 : 110 })

  const archive = await preprocessReplayArchive({
    ...replayFixture(), frames, metadata, metadataTimeline: [metadata],
  })
  const session = new ReplaySession(archive, { checkpointInterval: 1 })
  expect(session.seek(frames.length - 1).packing).toEqual(tracker.snapshot(115, true).packing)
  session.seek(0)
  expect(session.seek(frames.length - 1).packing?.teams.home.packingCarry).toBe(1)
  session.dispose()
})

it("uses event coordinates regardless of sampled ball positions and holders", () => {
  const start = sample(1, false, 4)
  const end = sample(3, true, 4)
  start.frame.ballYCentimeters = Number.NaN
  end.frame.ballYCentimeters = 0
  const result = track([start, sample(2), end])
  expect(result.actions[0]).toMatchObject({
    startTick: 1,
    endTick: 3,
    bypassed: [3, 6, 8],
  })
})

it("preserves a measured zero and does not invent a reception from missing tracking", () => {
  const untouched = flight()
  untouched[2].frame.ballYCentimeters = 0
  untouched[2].frame.players[1].y = 0
  untouched[2].frame.players.splice(
    2,
    8,
    ...untouched[0].frame.players.slice(2)
  )
  const noProgress = pass()
  noProgress.event.trajectoryEndLongitudinalPosition = 0
  const zero = track(untouched, [noProgress])
  expect(zero.teams.home).toMatchObject({
    packing: 0,
    packingPass: 0,
  })
  expect(zero.actions).toHaveLength(0)
  for (const end of [undefined, Number.NaN]) {
    const invalid = pass()
    invalid.event.trajectoryEndLongitudinalPosition = end
    expect(track(flight(), [invalid]).teams.home.packingPass).toBeUndefined()
  }
})
