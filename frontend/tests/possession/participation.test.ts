import { expect, it } from "vitest"
import { buildPossessions } from "@/api/possession/buildPossessions"
import {
  possessionStatMetrics,
  playerStatGroups,
  playerStatColumnGroups,
  keyStatColumns,
  defaultKeyStatSelection,
} from "@/lib/playerStatMetrics"
import type { MatchPlayer } from "@/types/match"
import { input, event, clip } from "./fixtures"

const lineup = (tick: number, home: number[], away: number[] = []) => ({
  tick,
  home,
  away,
})
const field = (id: string) => keyStatColumns.find((f) => f.id === id)!
const player = { team: "home", id: 1 } as MatchPlayer

it("groups all twelve match-only metrics under Derived Stats in the tab and column editor", () => {
  const ids = [
    "xgChain",
    "xgBuildup",
    "chainsInvolved",
    "shotChains",
    "goalChains",
    "chainShotRate",
    "xgChainShare",
    "buildupShare",
    "xgPerChain",
    "openPlayXgChain",
    "openPlayXgBuildup",
    "preAssist",
  ]
  expect(possessionStatMetrics.map((f) => f.id)).toEqual(ids)
  expect(playerStatGroups.map((g) => g.id)).not.toContain("chains")
  for (const id of ids) {
    expect(
      playerStatColumnGroups
        .filter((group) => group.fields.some((field) => field.id === id))
        .map((group) => group.id)
    ).toEqual(["derived"])
    expect(
      playerStatGroups.some((group) => group.fields.some((field) => field.id === id))
    ).toBe(false)
    expect(defaultKeyStatSelection[id]).toBe(false)
    expect(field(id).seasonValue).toBeUndefined()
    expect(field(id).value(player)).toBeUndefined()
  }
})

it("counts rebounds once, averages over all involvements and keeps team denominators independent of individual participation", () => {
  const p = buildPossessions({
    ...input(
      [
        event(0, 7, 1),
        event(1, 23),
        event(2, 7, 1),
        event(3, 4, 2),
        event(4, 1, 2),
        event(5, 1, 1, "home", 16),
        event(6, 1, 2),
        event(7, 1, 1, "away"),
      ],
      { 3: 0.5, 4: 0.5, 5: 0.25, 6: 0.5, 7: 0.4 }
    ),
    lineups: [lineup(0, [1, 2, 3], [1])],
  })
  const stats = p.byPlayer.get("home:1")!
  expect(stats).toMatchObject({
    chainsInvolved: 3,
    shotChains: 2,
    goalChains: 2,
    xgChain: 1,
    xgBuildup: 0.75,
    openPlayXgChain: 0.75,
    openPlayXgBuildup: 0.75,
    onPitchTeamXg: 1.5,
    buildupShare: 50,
  })
  expect(stats.chainShotRate).toBeCloseTo(200 / 3)
  expect(stats.xgPerChain).toBeCloseTo(1 / 3)
  expect(stats.xgChainShare).toBeCloseTo(200 / 3)
  expect(p.byPlayer.get("away:1")?.xgChainShare).toBeCloseTo(100)
  expect(
    field("xgPerChain").format!(field("xgPerChain").value(player, p)!)
  ).toBe("0.333")
  expect(field("chainShotRate").format!(stats.chainShotRate!)).toBe("66.7%")
  expect(field("xgChainShare").value({ ...player, id: 3 }, p)).toBe(0)
  expect(field("chainShotRate").value({ ...player, id: 3 }, p)).toBeUndefined()
  expect(field("xgPerChain").value({ ...player, id: 3 }, p)).toBeUndefined()
})
it("does not fabricate percentages from missing, zero, uncertain or inconsistent exposure", () => {
  const data = input([event(1, 1, 1)], { 1: 0.2 })
  for (const lineups of [undefined, [], [lineup(3, [1])], [lineup(0, [2])]]) {
    expect(
      field("xgChainShare").value(
        player,
        buildPossessions({ ...data, lineups })
      )
    ).toBeUndefined()
  }
  for (const values of [{ 1: 0 }, undefined]) {
    const p = buildPossessions({
      ...input([event(1, 1, 1)], values),
      lineups: [lineup(0, [1])],
    })
    expect(field("buildupShare").value(player, p)).toBeUndefined()
    expect(field("chainsInvolved").value(player, p)).toBe(1)
  }
})
it("excludes penalties from counts, shares and secondary assists", () => {
  const data = input([event(0, 1, 1), event(1, 1, 2)], { 0: 0.4, 1: 0.8 })
  const xgShots = new Map(data.xgShots)
  xgShots.set(1, { ...xgShots.get(1)!, annotations: ["penaltyKick"] })
  const stats = buildPossessions({
    ...data,
    xgShots,
    lineups: [lineup(0, [1, 2])],
  })
  expect(stats.byPlayer.get("home:1")?.xgChainShare).toBeCloseTo(100)
  expect(field("goalChains").value({ ...player, id: 2 }, stats)).toBe(0)
})

it("requires a linked pair of completed passes, an assist flag and the scorer, allowing a dribble", () => {
  const first = { ...event(0, 7, 1), receiverPlayerId: 2 }
  const assist = { ...event(2, 12, 2, "home", 6), receiverPlayerId: 3 }
  const goal = event(4, 1, 3)
  const p = buildPossessions(
    input([first, event(1, 34, 2), assist, event(3, 34, 3), goal], { 4: 0.1 })
  )
  expect(p.byPlayer.get("home:1")?.preAssist).toBe(1)
  expect(p.chains[0].preAssist).toMatchObject({
    playerId: 1,
    assistPlayerId: 2,
    scorerId: 3,
  })
  for (const events of [
    [first, { ...assist, flags: 2 }, goal],
    [first, { ...assist, receiverPlayerId: 9 }, goal],
    [{ ...first, receiverPlayerId: 0 }, assist, goal],
    [first, event(1, 9, 2), assist, goal],
    [first, event(1, 23, 1), assist, goal],
    [first, assist, event(3, 4, 3), goal],
    [first, assist, { ...goal, eventType: 49 }],
    [first, assist, { ...goal, eventType: 4 }],
  ]) {
    expect(
      buildPossessions(input(events)).byPlayer.get("home:1")?.preAssist
    ).toBe(0)
  }
  expect(
    buildPossessions(clip("deflectionGoal")).chains[0].preAssist
  ).toBeUndefined()
})

it("uses the match clock to locate a chain with no shot", () => {
  const snapshot = buildPossessions({
    ...input([event(9, 7, 1, "home", 0, 12000)]),
    tactical: new Map([
      [9, { team: "home", nativeEventType: 7, displayTick: 10900 }],
    ]),
  })
  expect(snapshot.chains[0]).toMatchObject({
    startTick: 12000,
    startDisplayTick: 10900,
    shotSeqs: [],
  })
})
