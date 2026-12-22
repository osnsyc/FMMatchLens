import { describe, expect, it } from "vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createInstance } from "i18next"
import { I18nextProvider } from "react-i18next"
import { FormationFocus } from "@/components/formation/FormationFocus"
import {
  decodeAssignment,
  FormationTimeline,
  formationGoalkeeper,
  playerFormation,
} from "@/components/formation/formationProjection"
import { TacticalWireState } from "@/components/formation/tactics"
import {
  focusFormationPositions,
  focusInstructionGrid,
  focusPlayerInstructions,
  focusTacticalTweaks,
  focusTeamInstructions,
} from "@/components/formation/focus"
import { formationSnapshotsAt, toMatchSnapshot } from "@/api/realtimeMatch"
import { preprocessReplayArchive } from "@/api/replay/replayPreprocessor"
import { ReplaySession } from "@/api/replay/replaySession"
import { frame, replayFixture } from "./replay/replayTestFixtures"
import type { TacticalConfiguration, TacticalSnapshot } from "@/types/match"

const hex = (value: bigint) =>
  value.toString(16).padStart(16, "0").toUpperCase()

it("keeps player profiles and scouting available when a replay frame has no player statistics", () => {
  const metadata = replayFixture().metadata
  const attributes = { technical: { Passing: 72 }, mental: {}, physical: {}, goalkeeping: {} }
  const attributeRanges = { Passing: { min: 12, max: 16, lowerReceived: true, upperReceived: true } }
  const player = { ...metadata.players[0], attributes, attributeRanges }
  const snapshot = toMatchSnapshot({ ...frame(1), players: [] }, undefined, { ...metadata, players: [player] })
  expect(snapshot.players).toHaveLength(1)
  expect(snapshot.players[0]).toMatchObject({ attributes, attributeRanges, isOnPitch: false, stats: {} })
  expect(snapshot.players[0].isStarter).toBeUndefined()
  expect(snapshot.players[0].coordinate).toBeUndefined()
})

describe("match pitch dimensions", () => {
  it("prefers venue metadata and falls back to legacy frame dimensions", () => {
    const input = { ...frame(1), halfPitchLength: 60, halfPitchWidth: 40 }
    const metadata = { ...replayFixture().metadata, halfPitchLength: 50, halfPitchWidth: 34 }
    expect(toMatchSnapshot(input).pitchDimensions).toEqual({ length: 120, width: 80 })
    expect(toMatchSnapshot(input, undefined, metadata).pitchDimensions).toEqual({ length: 100, width: 68 })
    expect(toMatchSnapshot({ ...input, halfPitchLength: 0 }, undefined, metadata).pitchDimensions)
      .toEqual({ length: 100, width: 68 })
  })

  it("uses approximate dimensions for invalid inputs and upgrades a previous fallback", () => {
    const input = { ...frame(1), halfPitchLength: 0, halfPitchWidth: Number.NaN }
    const metadata = { ...replayFixture().metadata, halfPitchLength: -1, halfPitchWidth: 0 }
    const previous = toMatchSnapshot(input, undefined, metadata)
    expect(previous.pitchDimensions).toEqual({ length: 100.65, width: 68.625 })
    expect(toMatchSnapshot({ ...input, halfPitchLength: 54, halfPitchWidth: 36 },
      undefined, metadata, [], undefined, [], [], [], [], undefined, previous).pitchDimensions)
      .toEqual({ length: 108, width: 72 })
  })
})

function config(): TacticalConfiguration {
  return {
    teamInstructions: btoa("\0".repeat(16)),
    styleKey: 0,
    nameUtf8: "",
    additionalState: 0,
    mentality: 0,
    phaseSlotMapping: btoa(String.fromCharCode(1, 255, ...Array(9).fill(255))),
    inPossession: Array.from({ length: 11 }, (_, i) => ({
      positionMask: i === 0 ? 1 : 0x400,
      roleDuty: hex(i === 0 ? 1n : 0x400020n),
      auxiliary: 0,
      flags: 0,
      instructions: [],
      applicability: [],
    })),
    outOfPossession: Array.from({ length: 11 }, (_, i) => ({
      positionMask: i === 0 ? 1 : 0x10,
      roleDuty: hex(i === 0 ? 1n : 8n),
      auxiliary: 0,
      flags: 0,
      instructions: [],
      applicability: [],
    })),
    inPossessionOverrides: [],
    outOfPossessionOverrides: [],
  }
}
function tactics(revision = 1): TacticalSnapshot {
  const team = () => ({
    status: "complete" as const,
    processing: config(),
    command: config(),
    personalOpposition: btoa("\0".repeat(78)),
    positionOpposition: [],
    players: [],
  })
  return {
    revision,
    observedTick: 1,
    capturedUnixMilliseconds: 0,
    home: {
      ...team(),
      players: [
        {
          slot: 1,
          playerId: 101,
          tacticSlot: 0,
          rosterSlot: 0,
          oppositionPositionKey: 1,
        },
        {
          slot: 2,
          playerId: 102,
          tacticSlot: 1,
          rosterSlot: 1,
          oppositionPositionKey: 0x400,
        },
      ],
    },
    away: team(),
  }
}
function tacticalFrame(
  tick: number,
  state: TacticalSnapshot | null = tactics()
) {
  return { ...frame(tick), sequence: tick, tactics: state }
}

describe("formation projection", () => {
  it("keeps a locked tweak pane beside locked IP and OOP panes in game mode", async () => {
    const state = tactics()
    state.home.activeTweaks = [
      {
        id: 0,
        targetSelectionIndex: 255,
        axis: 0,
        additionalState: 0,
        playerSlot: null,
        absoluteOverrides: [],
        shiftOverrides: [],
      },
    ]
    const match = toMatchSnapshot(tacticalFrame(1, state))
    match.home.manager = { isHumanControlled: false }
    const i18n = createInstance()
    await i18n.init({
      lng: "en",
      resources: {
        en: {
          translation: {
            settings: { instructionsHidden: "Instructions locked" },
            teamTactics: { tweakNames: { 0: "Take a Breather" } },
          },
        },
      },
    })
    const markup = renderToStaticMarkup(
      createElement(I18nextProvider, {
        i18n,
        children: createElement(FormationFocus, { match }),
      })
    )
    const tweakPane = markup.match(
      /<section[^>]*data-tactical-tweaks[^>]*>(.*?)<\/section>/
    )?.[0]
    expect(tweakPane).toContain('data-instructions-hidden="true"')
    expect(tweakPane).toContain('aria-label="Instructions locked"')
    expect(tweakPane).toContain("<svg")
    expect(tweakPane).not.toContain("Take a Breather")
    expect(markup.match(/aria-label="Instructions locked"/g)).toHaveLength(3)
  })

  it("uses the default grid while measurements are missing during a hot update", () => {
    const previousPanes = [{ width: 300, height: 140, gap: 4, count: 9 }]
    expect(Reflect.apply(focusInstructionGrid, undefined, [previousPanes])).toBeUndefined()
    expect(Reflect.apply(focusInstructionGrid, undefined, [300])).toBeUndefined()
    expect(focusInstructionGrid(300, [])).toBeUndefined()
  })

  it.each([
    [760, 184, 4, 20],
    [392, 141, 3, 12],
  ])("fits seven IP columns and three OOP columns with one card size", (width, height, gap, inset) => {
    const panes = [
      { inset, height, gap, count: 19, maxColumns: 7 },
      { inset, height, gap, count: 9, maxColumns: 3 },
    ]
    const grid = focusInstructionGrid(width, panes)!
    expect(grid.columns).toEqual([7, 3])
    expect(grid.cardWidth).toBeGreaterThan(0)
    expect(grid.cardHeight).toBeGreaterThan(0)
    expect(grid.widths[0] + grid.widths[1]).toBeLessThanOrEqual(width)
    panes.forEach(({ count }, index) => {
      const columns = grid.columns[index]
      expect(grid.rows * columns).toBeGreaterThanOrEqual(count)
      expect(grid.widths[index]).toBe(columns * grid.cardWidth + (columns - 1) * gap + inset)
      expect(grid.rows * grid.cardHeight + (grid.rows - 1) * gap).toBeLessThanOrEqual(height)
    })
  })

  it("separates team tweaks from individual tweaks by captured player binding", () => {
    const state = tactics()
    const tweak = {
      additionalState: 0,
      absoluteOverrides: [],
      shiftOverrides: [],
    }
    state.home.activeTweaks = [
      { ...tweak, id: 0, axis: 0, targetSelectionIndex: 255, playerSlot: null },
      { ...tweak, id: 14, axis: 1, targetSelectionIndex: 0, playerSlot: 1 },
      { ...tweak, id: 16, axis: 1, targetSelectionIndex: 1, playerSlot: 2 },
      { ...tweak, id: 19, axis: 1, targetSelectionIndex: 1, playerSlot: null },
    ]
    const snapshot = toMatchSnapshot(tacticalFrame(1, state)).tactics!
    expect(focusTacticalTweaks(snapshot.home)?.map(({ id }) => id)).toEqual([0])
    expect(focusTacticalTweaks(snapshot.home, 101)?.map(({ id }) => id)).toEqual([14])
    expect(focusTacticalTweaks(snapshot.home, 102)?.map(({ id }) => id)).toEqual([16])
    expect(focusTacticalTweaks(snapshot.home, 103)).toEqual([])
    expect(focusTacticalTweaks(snapshot.away)).toBeNull()
  })

  it("repairs missing substitute assignments only for legacy input", () => {
    const metadata = replayFixture().metadata
    metadata.players[0].inPossession = decodeAssignment(1, hex(1n), true)
    const raw = frame(241)
    raw.players[0] = { ...raw.players[0], isOnPitch: false, subbedOffMinute: 1 }
    raw.players[1] = { ...raw.players[1], subbedOnMinute: 1 }
    expect(toMatchSnapshot(raw, undefined, metadata).players[1].inPossession?.position).toBe("GK")
    const state = tactics()
    state.home.players = state.home.players.filter(binding => binding.playerId !== 102)
    expect(toMatchSnapshot({ ...raw, tactics: state }, undefined, metadata).players[1].inPossession).toBeUndefined()
  })
  it("decodes precise 64-bit roles and duty, including unknown roles", () => {
    expect(decodeAssignment(0x400, hex(0x400020n), true)).toMatchObject({
      role: "Central Midfielder",
      roleAbbreviation: "CM",
      duty: "Support",
    })
    expect(
      decodeAssignment(0x10, hex(0x40000000000000n), true)?.roleAbbreviation
    ).toBe("OCB")
    expect(decodeAssignment(1, hex(1n << 63n), false)?.role).toBe(
      "Unknown (0x8000000000000000)"
    )
    expect(decodeAssignment(0, hex(1n), true)).toBeUndefined()
  })
  it("uses Q, OOP mapping and 0xFF fallback, keeping phase roles distinct", () => {
    const raw = tacticalFrame(1)
    raw.tactics!.home.command!.inPossession[0].positionMask = 0x400
    const first = playerFormation(raw.tactics, raw.players[0])
    expect(first.inPossession?.position).toBe("GK")
    expect(first.outOfPossession?.position).toBe("DC")
    expect(first.outOfPossession?.roleAbbreviation).toBe("CB")
    expect(
      playerFormation(raw.tactics, raw.players[1]).outOfPossession?.position
    ).toBe("DC")
    expect(formationGoalkeeper(raw, raw.players[0])).toBe(true)
  })
  it("does not join a replacement player, opposite team or stale public slot", () => {
    const raw = tacticalFrame(1)
    for (const change of [
      { playerId: 999 },
      { team: "away" as const },
      { slot: 9 },
    ]) {
      expect(
        playerFormation(raw.tactics, { ...raw.players[0], ...change })
      ).toEqual({})
    }
  })
  it("rejects invalid mapped slots without using command or legacy assignments", () => {
    const state = tactics()
    state.home.processing!.phaseSlotMapping = btoa(
      String.fromCharCode(12, ...Array(10).fill(255))
    )
    const assignments = playerFormation(state, frame(1).players[0])
    expect(assignments.inPossession).toBeDefined()
    expect(assignments.outOfPossession).toBeUndefined()
  })
  it("clears assignments on null or unavailable Q; legacy fallback requires absent tactics", () => {
    const legacy = { inPossession: decodeAssignment(0x400, hex(0x20n), true) }
    const player = frame(1).players[0]
    expect(playerFormation(null, player, legacy)).toEqual({})
    expect(playerFormation(undefined, player, legacy)).toBe(legacy)
    const state = tactics()
    state.home.processing = null
    expect(playerFormation(state, player, legacy)).toEqual({})
  })
  it("provides the same assignments to snapshots, focus and goalkeeper detection", () => {
    const raw = tacticalFrame(1)
    const match = toMatchSnapshot(raw)
    expect(match.players[0].inPossession?.roleAbbreviation).toBe("GK")
    const positions = focusFormationPositions(match, "home", "inPossession")
    expect(positions[0].playerIds).toEqual([101])
    const sentOff = {
      ...match,
      players: match.players.map((p) => ({ ...p, isOnPitch: false })),
    }
    expect(
      focusFormationPositions(sentOff, "home", "inPossession")[0].playerIds
    ).toEqual([])
    expect(
      formationGoalkeeper(
        tacticalFrame(2, null),
        raw.players[0],
        match.players[0]
      )
    ).toBe(false)
  })
  it("presents team and player instructions in game order for both phases", () => {
    const config = toMatchSnapshot(tacticalFrame(1)).tactics!.home.processing!
    const groups = (instructions: ReturnType<typeof focusTeamInstructions>) =>
      instructions.map(({ groupKey }) => groupKey.split(".").pop())

    expect(groups(focusTeamInstructions(config, "inPossession"))).toEqual([
      "PassingDirectness",
      "Tempo",
      "AttackingWidth",
      "AttackingTransition",
      "CreativeFreedom",
      "TimeWasting",
      "PlayForSetPieces",
      "Patience",
      "ShotsFromDistance",
      "Crossing",
      "Dribbling",
      "SupportingRuns",
      "SupportingRunsSecondary",
      "ProgressThrough",
      "PassReception",
      "BuildUpStrategy",
      "GoalKicks",
      "GoalkeeperDistributionSpeed",
      "GoalkeeperDistributionTarget",
    ])
    expect(groups(focusTeamInstructions(config, "outOfPossession"))).toEqual([
      "LineOfEngagement",
      "DefensiveLine",
      "DefensiveLineBehaviour",
      "TriggerPress",
      "DefensiveTransition",
      "Tackling",
      "PreventShortGKDistribution",
      "PressingTrap",
      "CrossEngagement",
    ])
    expect(
      groups(
        focusPlayerInstructions(config.inPossession.positions[0], "inPossession")
      )
    ).toEqual(["0", "1", "2", "3", "4", "5", "6", "8", "7", "10", "9", "15", "16"])
    expect(
      groups(
        focusPlayerInstructions(
          config.outOfPossession.positions[0],
          "outOfPossession"
        )
      )
    ).toEqual(["11", "12", "13", "14"])
  })
  it("separates explicit unsupported-build fallback from missing revision gaps", () => {
    const stream = new TacticalWireState()
    expect(
      stream.hydrate({ ...frame(1), legacyFormation: true, tactics: null })
        .tactics
    ).toBeUndefined()
    expect(
      stream.hydrate({ ...frame(2), tacticsUnchangedFrom: 99 }).tactics
    ).toBeNull()
  })
  it("hydrates inherited tactical state before projecting playback goalkeeper markers", () => {
    const stream = new TacticalWireState()
    const first = stream.hydrate(tacticalFrame(1))
    const inherited = stream.hydrate({ ...tacticalFrame(2, null), tacticsUnchangedFrom: 1 })
    expect(inherited.tactics).toBe(first.tactics)
    expect(formationGoalkeeper(inherited, inherited.players[0])).toBe(true)
  })
})

describe("persistent formation history", () => {
  it("isolates consecutive matches even when the next match starts at a lower tick", () => {
    const timeline = new FormationTimeline()
    timeline.append(tacticalFrame(481))
    timeline.append({ ...tacticalFrame(1), matchId: "next-match" })
    expect(timeline.frames.map(f => [f.matchId, f.tick])).toEqual([["next-match", 1]])
  })
  it("never projects future legacy assignments backwards, including a stable metadata baseline", () => {
    const metadata = { ...replayFixture().metadata, capturedTick: 241 }
    metadata.players = metadata.players.map((p) =>
      p.playerId === 101
        ? {
            ...p,
            inPossession: decodeAssignment(1, hex(1n), true),
          }
        : p
    )
    const timeline = new FormationTimeline()
    timeline.append(frame(1), metadata)
    timeline.append(frame(241), metadata)
    const snapshots = formationSnapshotsAt(timeline.frames, 241, () => metadata)
    expect(snapshots.map((s) => s.tick)).toEqual([1, 241])
    expect(snapshots[0].players[0].inPossession).toBeUndefined()
    expect(snapshots[1].players[0].inPossession?.position).toBe("GK")
    expect(
      toMatchSnapshot(frame(1), undefined, metadata).players[0].inPossession
    ).toBeUndefined()
  })
  it("ignores instruction-only changes, retains duty changes, roster changes and gaps", () => {
    const timeline = new FormationTimeline()
    const initial = tacticalFrame(1)
    timeline.append(initial)
    timeline.append({ ...initial, tick: 2, sequence: 2 })
    const instructions = tactics(2)
    instructions.home.processing!.teamInstructions = btoa(
      "\x01" + "\0".repeat(15)
    )
    timeline.append(tacticalFrame(241, instructions))
    expect(timeline.frames.map((f) => f.tick)).toEqual([1])
    const duty = tactics(3)
    duty.home.processing!.inPossession[1].roleDuty = hex(0x800020n)
    timeline.append(tacticalFrame(481, duty))
    const roster = tacticalFrame(482, duty)
    roster.players = roster.players.map((p) =>
      p.playerId === 101 ? { ...p, isOnPitch: false } : p
    )
    timeline.append(roster)
    timeline.append(tacticalFrame(483, null))
    expect(timeline.frames.map((f) => f.tick)).toEqual([1, 481, 482, 483])
    const snapshots = formationSnapshotsAt(
      timeline.frames,
      483,
      () => undefined
    )
    expect(snapshots[0].tick).toBe(1)
    expect(snapshots[1].players[1].inPossession?.duty).toBe("Attack")
    expect(
      snapshots
        .at(-1)!
        .players.every((p) => !p.inPossession && !p.outOfPossession)
    ).toBe(true)
    expect(formationSnapshotsAt(timeline.frames, 483, () => undefined)).toBe(
      snapshots
    )
  })
  it("replaces a same-tick final observation when its sequence is newer", () => {
    const timeline = new FormationTimeline()
    timeline.append(tacticalFrame(1))
    timeline.append(tacticalFrame(241))
    const final = tactics(2)
    final.home.processing!.inPossession[0].positionMask = 0x400
    timeline.append({ ...tacticalFrame(241, final), sequence: 242 })
    expect(timeline.frames.map((f) => f.tick)).toEqual([1, 241])
    expect(
      formationSnapshotsAt(timeline.frames, 241, () => undefined).at(-1)!
        .players[0].inPossession?.position
    ).toBe("MC")
  })
  it("restores full history after remount and selects only past changes when seeking", async () => {
    const fixture = replayFixture()
    const changed = tactics(2)
    changed.home.processing!.inPossession[0].positionMask = 0x400
    const archive = await preprocessReplayArchive({
      ...fixture,
      frames: [
        tacticalFrame(1),
        tacticalFrame(241, changed),
        tacticalFrame(481, null),
      ],
    })
    const session = new ReplaySession(archive)
    expect(session.advanceTo(2).formationSnapshots?.map((s) => s.tick)).toEqual(
      [1, 241, 481]
    )
    expect(session.seek(0).formationSnapshots?.map((s) => s.tick)).toEqual([1])
    expect(session.seek(1).players[0].inPossession?.position).toBe("MC")
    expect(
      new ReplaySession(archive)
        .advanceTo(2)
        .formationSnapshots?.map((s) => s.tick)
    ).toEqual([1, 241, 481])
    session.dispose()
  })
  it("reads old assignment-only archives without changing their storage layout", async () => {
    const fixture = replayFixture()
    fixture.metadata.players[0].inPossession = decodeAssignment(
      1,
      hex(1n),
      true
    )
    fixture.metadataTimeline = []
    const archive = await preprocessReplayArchive({
      ...fixture,
      frames: [tacticalFrame(1, null), tacticalFrame(241, null)],
    })
    expect(archive.frames[0].tactics).toBeUndefined()
    expect(
      new ReplaySession(archive).advanceTo(1).players[0].inPossession?.position
    ).toBe("GK")
  })
})
