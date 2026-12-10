import { describe, expect, it } from "vitest"
import { aggregatePlayerTeamStats, playerTeamStatSources, samePlayerTeamStatInputs } from "../src/lib/teamStatMetrics"
import type { MatchPlayer, PlayerStats, TeamSide } from "../src/types/match"

function player(team: TeamSide, values: Partial<PlayerStats> = {}, onPitch = true): MatchPlayer {
  return {
    id: 1, name: "Player", team, isStarter: true, isOnPitch: onPitch,
    stats: { goals: 0, assists: 0, ...Object.fromEntries(playerTeamStatSources.map(key => [key, 0])), ...values },
  }
}

describe("player-derived team statistics", () => {
  it("separates teams and retains contributions after a player leaves the pitch", () => {
    const totals = aggregatePlayerTeamStats([
      player("home", { keyPasses: 3, errorsLeadingToGoal: 1, highCrossesAttempted: 4, highCrossesCompleted: 2 }, false),
      player("home", { keyPasses: 2, lowCrossesAttempted: 3, lowCrossesCompleted: 1 }),
      player("away", { keyPasses: 7, errorsLeadingToGoal: 2 }),
    ])
    expect(totals.home.keyPasses).toBe(5)
    expect(totals.away.keyPasses).toBe(7)
    expect(totals.home.errorsLeadingToGoal).toBe(1)
    expect(totals.home.openPlayCrossesAttempted).toBe(7)
    expect(totals.home.openPlayCrossesCompleted).toBe(3)
    expect(totals.home.lowCrossesAttempted).toBe(3)
    expect(totals.home.dribbles).toBe(0)
  })

  it("keeps missing counters and their dependent totals unknown without hiding other metrics", () => {
    const totals = aggregatePlayerTeamStats([
      player("home", { keyPasses: 2, highCrossesAttempted: 4 }),
      player("home", { keyPasses: undefined, lowCrossesAttempted: undefined }),
    ])
    expect(totals.home.keyPasses).toBeUndefined()
    expect(totals.home.openPlayCrossesAttempted).toBeUndefined()
    expect(totals.home.highCrossesAttempted).toBe(4)
    expect(totals.home.openPlayCrossesCompleted).toBe(0)
    expect(totals.away.keyPasses).toBeUndefined()
    expect(aggregatePlayerTeamStats([]).home.keyPasses).toBeUndefined()
  })

  it("recomputes totals from the selected snapshot when seeking backwards", () => {
    const early = [player("home", { dribbles: 1, errorsLeadingToGoal: 0 })]
    const late = [player("home", { dribbles: 6, errorsLeadingToGoal: 1 })]
    expect(aggregatePlayerTeamStats(late).home.dribbles).toBe(6)
    expect(aggregatePlayerTeamStats(early).home.dribbles).toBe(1)
    expect(aggregatePlayerTeamStats(early).home.errorsLeadingToGoal).toBe(0)
  })

  it("refreshes for player metric and team changes while ignoring unrelated movement", () => {
    const initial = [player("home", { keyHeaders: 1 })]
    expect(samePlayerTeamStatInputs(initial, [player("home", { keyHeaders: 2 })])).toBe(false)
    expect(samePlayerTeamStatInputs(initial, [player("away", { keyHeaders: 1 })])).toBe(false)
    expect(samePlayerTeamStatInputs(initial, [])).toBe(false)
    expect(samePlayerTeamStatInputs(initial, [{ ...initial[0], isOnPitch: false, rating: 8 }])).toBe(true)
  })
})
