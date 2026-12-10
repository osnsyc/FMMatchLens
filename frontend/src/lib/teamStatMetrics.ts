import type { MatchPlayer, TeamSide, TeamStats } from "@/types/match"

export const playerTeamStatSources = [
  "keyPasses", "openPlayKeyPasses", "dribbles", "shotsOutsideBox",
  "highCrossesAttempted", "highCrossesCompleted", "lowCrossesAttempted", "lowCrossesCompleted",
  "keyTackles", "keyHeaders", "errorsLeadingToGoal", "attackingFreeKicks", "defensiveFreeKicks",
] as const

type PlayerTeamStatSource = typeof playerTeamStatSources[number]
export type PlayerTeamStats = Record<PlayerTeamStatSource | "openPlayCrossesAttempted" | "openPlayCrossesCompleted", number | undefined>

// Include the full squad, including substituted and dismissed players. Missing
// counters invalidate only that metric, rather than presenting a partial total.
export function aggregatePlayerTeamStats(players: readonly MatchPlayer[]): Record<TeamSide, PlayerTeamStats> {
  const totals = { home: {} as PlayerTeamStats, away: {} as PlayerTeamStats }
  const counts = { home: 0, away: 0 }
  for (const side of ["home", "away"] as const) {
    for (const source of playerTeamStatSources) totals[side][source] = 0
  }
  for (const player of players) {
    const stats = totals[player.team]
    counts[player.team]++
    for (const source of playerTeamStatSources) {
      const value = player.stats[source]
      stats[source] = stats[source] == null || value == null || !Number.isFinite(value)
        ? undefined : stats[source] + value
    }
  }
  for (const side of ["home", "away"] as const) {
    const stats = totals[side]
    if (counts[side] === 0) for (const source of playerTeamStatSources) stats[source] = undefined
    stats.openPlayCrossesAttempted = stats.highCrossesAttempted == null || stats.lowCrossesAttempted == null
      ? undefined : stats.highCrossesAttempted + stats.lowCrossesAttempted
    stats.openPlayCrossesCompleted = stats.highCrossesCompleted == null || stats.lowCrossesCompleted == null
      ? undefined : stats.highCrossesCompleted + stats.lowCrossesCompleted
  }
  return totals
}

export function samePlayerTeamStatInputs(left: readonly MatchPlayer[], right: readonly MatchPlayer[]) {
  return left === right || (left.length === right.length && left.every((player, index) => {
    const candidate = right[index]
    return player.team === candidate.team && playerTeamStatSources.every(source =>
      Object.is(player.stats[source], candidate.stats[source]))
  }))
}

export function possessionTotal(stats: TeamStats, kind: "possessionWon" | "possessionLost"): number | undefined {
  const values = [0, 1, 2, 3, 4, 5].map(zone => stats[(kind + "Zone" + zone) as keyof TeamStats])
  return values.some(value => value == null) ? undefined : values.reduce<number>((sum, value) => sum + value!, 0)
}

export function oppda(stats: TeamStats, opponent: TeamStats): number | undefined {
  const actions = [stats.defensiveActionsZone2, stats.defensiveActionsZone3, stats.defensiveActionsZone4, stats.defensiveActionsZone5]
  if (actions.some(value => value == null) || opponent.passesDefensiveThird == null || opponent.passesMiddleThird == null) return undefined
  const denominator = actions.reduce<number>((sum, value) => sum + value!, 0)
  return denominator > 0 ? (opponent.passesDefensiveThird + opponent.passesMiddleThird) / denominator : 0
}
