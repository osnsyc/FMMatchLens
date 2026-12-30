import { it, expect } from "vitest"
import {
  defaultKeyStatSelection,
  keyStatColumns,
} from "@/lib/playerStatMetrics"
import { buildPossessions } from "@/api/possession/buildPossessions"
import type { MatchPlayer } from "@/types/match"
import { clip, input, event } from "./fixtures"

it("adds opt-in match-only columns with sortable raw values, zero and unavailable", () => {
  const p = buildPossessions(clip("firstGoal"))
  const player = { team: "away", id: 10028 } as MatchPlayer
  for (const id of ["xgChain", "xgBuildup"]) {
    const field = keyStatColumns.find((f) => f.id === id)!
    expect(defaultKeyStatSelection[id]).toBe(false)
    expect(field.seasonValue).toBeUndefined()
    expect(field.value(player, p)).toBeCloseTo(0.23195487260818481, 12)
    expect(field.format!(field.value(player, p)!)).toBe("0.23")
    expect(field.value({ ...player, team: "home" }, p)).toBe(0)
    expect(field.value({ ...player, id: 0 }, p)).toBeUndefined()
    expect(field.value(player, buildPossessions(input([])))).toBeUndefined()
    expect(field.value(player)).toBeUndefined()
  }
})
it("shows original shot keys, tick and quality for a partially scored chain", () => {
  const p = buildPossessions(
    input([event(0, 7), event(5, 4), event(6, 2)], { 5: 0.401 })
  )
  expect(p.chains[0].shots).toMatchObject([
    { sequenceIndex: 5, xg: 0.401, confidence: "exact" },
    { sequenceIndex: 6, tick: 6 },
  ])
  expect(p.byPlayer.get("home:1")).toMatchObject({
    pending: true,
    provisional: true,
  })
})
