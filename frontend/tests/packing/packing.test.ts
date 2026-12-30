import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { measurePacking, type TrackingSample } from "@/api/packing/geometry"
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
import { defaultKeyStatSelection, keyStatColumns, packingStatMetrics, parseKeyStatOrder, playerStatColumnGroups, playerStatGroups } from "@/lib/playerStatMetrics"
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
function sample(tick: number, end = false, holder?: number): TrackingSample {
  const f = frame(tick)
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
  frames: TrackingSample[],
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
  history.apply(tracker.finalChanges())
  return history.snapshot()
}
const flight = () => [sample(1, false, 101), sample(2), sample(3, true, 102)]
it("counts identities, simultaneous recoveries and the nearest five outfield opponents at release", () => {
  const result = measurePacking(sample(1), sample(3, true), "home", 101, 102)!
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
  expect(measurePacking(start, end, "home", 101, 102)?.bypassed).toEqual([8])
  for (const item of [start, end]) {
    item.period = 2
    item.y = -item.y
    for (const q of item.frame.players) q.y = -q.y
  }
  expect(measurePacking(start, end, "home", 101, 102)?.bypassed).toEqual([8])
  for (const item of [start, end]) {
    item.period = 1
    item.metadata = {
      ...metadata,
      players: [{ ...metadata.players[0], team: "home" }],
    }
    for (const q of item.frame.players)
      q.team = q.team === "home" ? "away" : "home"
  }
  expect(measurePacking(start, end, "away", 101, 102)?.bypassed).toEqual([8])
})
it.each([7, 12])(
  "credits the receiver separately without doubling team Packing for event %d",
  (type) => {
    const result = track(flight(), [pass(0, type)])
    expect(result.teams.home).toMatchObject({
      packing: 3,
      packingPass: 3,
      packingCarry: 0,
      packingDefenders: 2,
      packingActions: 1,
      measured: 1,
      completed: 1,
    })
    expect(result.byPlayer.get("home:101")?.packing).toBe(3)
    expect(result.byPlayer.get("home:102")).toMatchObject({
      packing: 0,
      packingReceiving: 3,
    })
    expect(result.teams.away.packing).toBe(0)
  }
)
it("does not credit failed passes, throw-ins or self-passes", () => {
  for (const u of [pass(0, 6), pass(0, 7, 8), pass(0, 13)]) {
    expect(track(flight(), [u]).teams.home.completed).toBe(0)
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
  expect(track(frames.slice(0, -1), [u]).teams.home).toMatchObject({ measured: 0, completed: 1 })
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
    expect(track(a).teams.home.measured).toBe(0)
  }
})
it("closes a continuous controlled carry only once and bridges a single empty holder observation", () => {
  const s = track(
    [
      sample(1, false, 101),
      sample(2),
      sample(3, true, 101),
      sample(4, true, 101),
    ],
    []
  )
  expect(s.teams.home).toMatchObject({
    packingCarry: 3,
    packing: 3,
    packingPass: 0,
    packingActions: 1,
  })
  expect(s.actions[0].receiverId).toBeUndefined()
  expect(
    track([sample(1, false, 101), sample(3, true, 101)], []).actions
  ).toHaveLength(0)
  expect(
    track([sample(1, true, 101), sample(2, false, 101)], []).actions
  ).toHaveLength(0)
})
it("retracts a corrected pass, ignores stale revisions, and never mutates prior snapshots", () => {
  const tracker = new PackingTracker()
  const history = new PackingHistory()
  const apply = (
    f: TrackingSample,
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
  expect(after.actions).toHaveLength(0)
  expect(after.teams.home.packing).toBe(0)
  expect(after.byPlayer.get("home:102")?.packingReceiving ?? 0).toBe(0)
  expect(before.teams.home.packing).toBe(3)
  expect(before.byPlayer.get("home:102")?.packingReceiving).toBe(3)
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
  expect(session.seek(1).packing?.teams.home.packing).toBe(0)
  expect(session.seek(2).packing).toEqual(last.packing)
  const live = new HistoricalDerivations()
  live.appendFrame(frames[0], undefined, metadata)
  const checkpoint = live.exportState()
  for (let repeat = 0; repeat < 2; repeat++) {
    live.restoreState(checkpoint)
    for (const f of frames.slice(1)) live.appendFrame(f, undefined, metadata)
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
  expect(derived.indexOf(pressureLabel)).toBeGreaterThan(derivedPosition)
  expect(all.indexOf(pressureLabel)).toBeGreaterThan(allPosition)
  session.dispose()
})

it("offers all six Packing columns as opt-in derived columns in the core editor", () => {
  expect(packingStatMetrics).toHaveLength(6)
  for (const field of packingStatMetrics) {
    expect(keyStatColumns).toContain(field)
    expect(defaultKeyStatSelection[field.id]).toBe(false)
    expect(playerStatGroups.some((group) => group.fields.includes(field))).toBe(false)
    expect(playerStatColumnGroups.filter((group) => group.fields.some(({ id }) => id === field.id)).map(({ id }) => id)).toEqual(["derived"])
    expect(parseKeyStatOrder([field.id])[0]).toBe(field.id)
  }
})

it("ends a carry on the controlled release and starts the pass at that same contact", () => {
  const first = sample(1, false, 101)
  const release = sample(2, false, 101)
  release.frame.ballYCentimeters = -300
  release.frame.players[0].y = -3
  const u = pass()
  u.event.tick = 2
  u.event.trajectoryStartLongitudinalPosition = -3
  const result = track([first, release, sample(3, true, 102)], [u])
  expect(result.teams.home.carries).toBe(1)
  expect(result.actions.find(action => action.receiverId === 102)?.startTick).toBe(2)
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
    measured: 1,
    completed: 1,
  })
  expect(zero.actions).toHaveLength(0)
  for (const end of [undefined, Number.NaN]) {
    const invalid = pass()
    invalid.event.trajectoryEndLongitudinalPosition = end
    expect(track(flight(), [invalid]).teams.home).toMatchObject({ measured: 0, completed: 1 })
  }
})
