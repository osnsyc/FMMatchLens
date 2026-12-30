import { it, expect, vi } from "vitest"
import { HistoricalDerivations } from "@/api/replay/replayDerivations"
import { buildPossessions } from "@/api/possession/buildPossessions"
import { preprocessReplayArchive } from "@/api/replay/replayPreprocessor"
import { ReplaySession } from "@/api/replay/replaySession"
import { frame, replayFixture } from "../replay/replayTestFixtures"
import { event } from "./fixtures"

vi.mock("@/lib/teamColors", () => ({
  selectTeamThemeColors: () => ({
    home: { light: "#fff", dark: "#000" },
    away: { light: "#fff", dark: "#000" },
  }),
}))
const pass = event(0, 7, 101)
const shot = event(4, 4, 102)
function update(e = pass, revision = 0) {
  return {
    event: e,
    revision,
    operation: revision ? ("update" as const) : ("add" as const),
    sequenceIndex: e.sequenceIndex,
    updateSequence: revision + 1,
  }
}
function sample(
  tick: number,
  homeXg: number,
  ...updates: ReturnType<typeof update>[]
) {
  return { ...frame(tick, { homeXg }), momentumEventUpdates: updates }
}
it("invalidates only on new facts; upserts, reclassification and late corrections replace scores", () => {
  const history = new HistoricalDerivations()
  history.append([sample(1, 0, update()), sample(7, 0, update(shot))])
  const pending = history.snapshot(7).possessions
  expect(pending.chains[0].pendingShotSeqs).toEqual([4])
  history.appendFrame(sample(8, 0.4))
  const original = history.snapshot(8).possessions
  expect(original.byPlayer.get("home:101")?.xgBuildup).toBeCloseTo(0.4)
  history.appendFrame({
    ...sample(9, 0.4),
    ballHolderPlayerId: undefined,
    possessionTeam: "home",
  })
  expect(history.snapshot(9).possessions).toBe(original)
  history.appendFrame(sample(10, 0.25))
  const corrected = history.snapshot(10).possessions
  expect(corrected.byPlayer.get("home:101")?.xgBuildup).toBeCloseTo(0.25)
  const key = update({ ...pass, flags: 2 }, 2)
  history.appendFrame(sample(250, 0.25, key))
  const revised = history.snapshot(250).possessions
  expect(revised.byPlayer.get("home:101")).toMatchObject({
    xgChain: 0.25,
    xgBuildup: 0,
  })
  history.appendFrame(sample(251, 0.25, key, update(pass, 1)))
  expect(history.snapshot(251).possessions).toBe(revised)
  expect(original.byPlayer.get("home:101")?.xgBuildup).toBeCloseTo(0.4)
  history.appendFrame(
    sample(252, 0.25, update({ ...shot, eventType: 34 }, 1), update(shot))
  )
  expect(history.snapshot(252).xgShots).toHaveLength(0)
  expect(history.snapshot(252).possessions.chainByShotSeq.size).toBe(0)
  history.appendFrame({ ...sample(1, 0, update()), matchId: "new" })
  expect(history.snapshot(1).possessions.chains[0].id).toBe("new:0")
})
it("closes periods without events, assigns late actions by tick and excludes shootouts", () => {
  const history = new HistoricalDerivations()
  history.appendFrame({ ...sample(1, 0, update()), matchPeriod: 6 })
  const state = history.exportState()
  history.appendFrame({ ...sample(5, 0), matchPeriod: 1 })
  expect(history.snapshot(5).possessions.chains[0].reason).toBe("periodEnd")
  history.appendFrame({
    ...sample(8, 0.4, update(shot), update(event(6, 7, 101, "home", 0, 8))),
    matchPeriod: 7,
  })
  history.appendFrame({ ...sample(9, 0.4), matchPeriod: null })
  history.appendFrame({
    ...sample(10, 0.7, update(event(10, 1))),
    matchPeriod: 4,
  })
  const p = history.snapshot(10, true).possessions
  expect(p.chains).toMatchObject([
    { period: 1, shotSeqs: [4] },
    { period: 2, shotSeqs: [] },
  ])
  expect(p.diagnostics.shootoutShots).toBe(1)
  history.restoreState(state)
  expect(history.snapshot(1).possessions.chains).toMatchObject([
    { reason: "active", actionSeqs: [0] },
  ])
})
it("reconciles a legacy pass revision after restoring a checkpoint", () => {
  const h = new HistoricalDerivations()
  h.appendFrame(frame(1, { momentumEvents: [pass] }))
  const saved = h.exportState()
  h.appendFrame(frame(2, { momentumEvents: [{ ...pass, flags: 2 }] }))
  h.restoreState(saved)
  h.appendFrame(frame(3, { momentumEvents: [{ ...pass, flags: 2 }] }))
  expect(h.snapshot(3).possessions.chains[0].buildupParticipants).toEqual([])
  h.appendFrame({ ...frame(4), missingMomentumSequences: true })
  expect(h.snapshot(4).possessions.available).toBe(false)
})
it("matches live, batched, checkpoint and reset playback at arrival frames", async () => {
  const frames = [
    sample(1, 0, update()),
    sample(5, 0),
    sample(7, 0.4, update(shot)),
    sample(15, 0.25),
    sample(22, 0.25),
  ]
  const archive = await preprocessReplayArchive({ ...replayFixture(), frames })
  const session = new ReplaySession(archive, { checkpointInterval: 2 })
  const live = new HistoricalDerivations()
  const expected = frames.map((f, i) => {
    live.appendFrame(f)
    const p = live.snapshot(f.tick, i === frames.length - 1).possessions
    expect(session.advanceTo(i).possessions).toEqual(p)
    return p
  })
  expect(expected.at(-1)!.chains[0].reason).toBe("fullTime")
  for (const tick of [7, 5, 15, 22]) {
    const index = archive.ticks.findLastIndex((t) => t <= tick)
    expect(session.seek(index).possessions).toEqual(expected[index])
  }
  expect(expected[1].chainByShotSeq.size).toBe(0)
  session.reset()
  expect(session.advanceTo(4).possessions).toEqual(expected[4])
  session.dispose()
})

it("re-evaluates penalty annotations when a late auxiliary is corrected", () => {
  const history = new HistoricalDerivations()
  const marker = event(5, 22, 102)
  history.append([
    sample(1, 0, update()),
    sample(6, 0.7, update(shot), update(marker)),
  ])
  expect(history.snapshot(6).possessions.chainByShotSeq.get(4)?.phase).toBe(
    "penalty"
  )
  history.appendFrame(sample(7, 0.7, update({ ...marker, eventType: 54 }, 1)))
  expect(
    history.snapshot(7).possessions.byPlayer.get("home:101")?.xgChain
  ).toBeCloseTo(0.7)
})

it("uses only the final accepted version in a batch when a shot changes category", () => {
  const history = new HistoricalDerivations()
  history.append([
    sample(1, 0, update()),
    sample(7, 0.3, update(shot), update({ ...shot, eventType: 7 }, 1)),
  ])
  expect(history.snapshot(7).xgShots).toHaveLength(0)
})

it("recalculates the boundary when a pass is later identified as a throw-in", () => {
  const history = new HistoricalDerivations()
  const restart = event(2, 7, 102)
  history.append([
    sample(1, 0, update()),
    sample(7, 0.4, update(restart), update(shot)),
  ])
  const before = history.snapshot(7).possessions
  expect(before.byPlayer.get("home:101")?.xgBuildup).toBeCloseTo(0.4)

  history.appendFrame(sample(8, 0.4, update({ ...restart, flags: 0x08 }, 1)))
  const after = history.snapshot(8).possessions
  expect(after.chainByShotSeq.get(4)).toMatchObject({ phase: "throwIn", actionSeqs: [2, 4] })
  expect(after.byPlayer.get("home:101")?.xgBuildup).toBe(0)
  expect(before.chainByShotSeq.get(4)?.actionSeqs).toEqual([0, 2, 4])
})

it("degrades when sequence keys are lost", () => {
  const history = new HistoricalDerivations()
  history.appendFrame(
    sample(1, 0, { ...update(), sequenceIndex: 20 }, update(shot))
  )
  expect(history.snapshot(1).possessions.available).toBe(false)
})

it("separates a penalty before its xG arrives", () => {
  const h = new HistoricalDerivations()
  h.append([
    sample(1, 0, update()),
    sample(6, 0, update(shot), update(event(5, 22, 102))),
  ])
  expect(h.snapshot(6).possessions.chainByShotSeq.get(4)).toMatchObject({
    phase: "penalty",
    pendingShotSeqs: [4],
  })
  h.appendFrame(sample(8, 0.75))
  expect(h.snapshot(8).possessions.byPlayer.get("home:101")?.xgChain).toBe(0)
})

it("uses the lineup at the shot tick for late arrivals, corrections and backward seeks", async () => {
  const before = sample(0, 0)
  const sub = sample(6, 0)
  const late = sample(8, 0.4, update({ ...shot, eventType: 1, playerId: 101 }))
  const current = sample(10, 0.6, update(event(10, 1, 103)))
  const corrected = sample(11, 0.5)
  const frames = [before, sub, late, current, corrected]
  for (const f of frames.slice(1)) {
    f.players[0] = { ...f.players[0], playerId: 103 }
  }
  const history = new HistoricalDerivations()
  history.append(frames)
  const end = history.snapshot(11, true).possessions
  expect(end.byPlayer.get("home:101")?.onPitchTeamXg).toBeCloseTo(0.4)
  expect(end.byPlayer.get("home:103")?.onPitchTeamXg).toBeCloseTo(0.1)
  expect(end.byPlayer.get("home:102")?.onPitchTeamXg).toBeCloseTo(0.5)
  const session = new ReplaySession(
    await preprocessReplayArchive({ ...replayFixture(), frames }),
    { checkpointInterval: 1 }
  )
  expect(session.seek(4).possessions).toEqual(end)
  expect(
    session.seek(2).possessions?.byPlayer.get("home:103")?.xgChainShare
  ).toBeUndefined()
  expect(
    session.seek(3).possessions?.byPlayer.get("home:103")?.onPitchTeamXg
  ).toBeCloseTo(0.2)
  expect(session.seek(4).possessions).toEqual(end)
  session.dispose()
})

it("reuses closed chains and matches a full calculation after a revision rewinds the parser", () => {
  const history = new HistoricalDerivations()
  const opening = Array.from({ length: 150 }, (_, index) =>
    update(event(index, index % 20 === 19 ? 16 : 7, 101, "home", 0, 2 * index))
  )
  history.appendFrame(sample(300, 0, ...opening))
  const before = history.snapshot(300).possessions
  const saved = history.exportState()
  history.appendFrame(sample(310, 0, update(event(150, 7, 102, "home", 0, 310))))
  expect(history.snapshot(310).possessions.chains[0]).toBe(before.chains[0])

  history.appendFrame(sample(320, 0, update({
    ...opening[135].event,
    eventType: 23,
    tick: 265,
  }, 1)))
  const after = history.snapshot(320).possessions
  const state = history.exportState()
  expect(after).toEqual(buildPossessions({
    matchId: saved.previous!.matchId,
    lineups: state.lineups,
    periods: state.possessionPeriods,
    nativeEvents: new Map(state.nativeEvents),
    tactical: new Map(state.tactical),
    xgShots: new Map(state.xgShots),
  }))
  expect(after.chains[0]).toBe(before.chains[0])
  expect(before.chains.flatMap((chain) => chain.actionSeqs)).toContain(135)
  expect(after.chains.flatMap((chain) => chain.actionSeqs)).not.toContain(135)
  history.restoreState(saved)
  expect(history.snapshot(300).possessions).toEqual(before)
})
