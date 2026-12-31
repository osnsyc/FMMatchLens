import { formatXt, teamXtValue, xtKeys, type XtSnapshot } from "@/api/xt/expectedThreat"
import type { PackingMetric, PackingSnapshot } from "@/api/packing/packing"
import { playerKey, reliablePlayerId } from "@/api/possession/buildPossessions"
import type { PlayerChainStats, PossessionSnapshot } from "@/api/possession/possessionTypes"
import { playerStatPosition } from "@/lib/playerStatPosition"
import { pressureStatMetrics } from "@/lib/pressureStatMetrics"
import type { MatchPlayer, PlayerStats, PlayerSeasonStatsSlot, PlayerSeasonDetailedStats } from "@/types/match"

export type ChainMetricId = Exclude<keyof PlayerChainStats,
  "playerId" | "team" | "pending" | "provisional" | "onPitchTeamXg">

export type PlayerMetric = {
  id: string
  derived?: boolean
  value: (player: MatchPlayer, possessions?: PossessionSnapshot, packing?: PackingSnapshot, xt?: XtSnapshot) => number | undefined
  chainMetric?: ChainMetricId
  chainXg?: boolean
  packingMetric?: PackingMetric
  seasonValue?: (stats: PlayerSeasonStatsSlot, player?: MatchPlayer) => number | undefined
  format?: (value: number) => string
  lowerIsBetter?: boolean
  statusIcon?: "condition" | "sharpness" | "morale"
}

const integer = (value: number) => Math.round(value).toString()
const decimal = (value: number) => value.toFixed(2)
const percent = (value: number) => `${value.toFixed(1)}%`
const metric = (id: keyof PlayerStats, detailed?: keyof PlayerSeasonDetailedStats, slot?: keyof PlayerSeasonStatsSlot, lowerIsBetter = false): PlayerMetric => ({
  id, value: (player) => player.stats[id], format: integer, lowerIsBetter,
  seasonValue: detailed ? (stats, player) => {
    if (player && playerStatPosition(player) === "GK" && ["tacklesAttempted", "tacklesWon", "headersAttempted", "headersWon", "blocks"].includes(detailed)) return undefined
    return stats.detailed?.[detailed]
  } : slot ? (stats) => {
    const value = stats[slot]
    return typeof value === "number" ? value : undefined
  } : undefined,
})
// These season words are shared with outfield counters in the native structure.
const goalkeeperSeason = (id: keyof PlayerStats, detailed: keyof PlayerSeasonDetailedStats, scale = 1): PlayerMetric => ({
  ...metric(id),
  format: scale === 1 ? integer : decimal,
  seasonValue: (stats, player) => {
    if (!player || playerStatPosition(player) !== "GK") return undefined
    const value = stats.detailed?.[detailed]
    return value == null ? undefined : value / scale
  },
})
// +0x32/+0x34 are integer open-play cross counts for outfield players,
// and saves tipped / xGOT faced times 100 for goalkeepers.
const outfieldCrossSeason = (id: "openPlayCrossesAttempted" | "openPlayCrossesCompleted", detailed: keyof PlayerSeasonDetailedStats): PlayerMetric => ({
  id, format: integer,
  value: (player) => {
    const high = id === "openPlayCrossesAttempted" ? player.stats.highCrossesAttempted : player.stats.highCrossesCompleted
    const low = id === "openPlayCrossesAttempted" ? player.stats.lowCrossesAttempted : player.stats.lowCrossesCompleted
    return high == null || low == null ? undefined : high + low
  },
  seasonValue: (stats, player) => {
    const position = player && playerStatPosition(player)
    if (!position || position === "GK" || position === "-") return undefined
    return stats.detailed?.[detailed]
      ?? (id === "openPlayCrossesAttempted" ? stats.detailed?.openPlayCrossesAttempted : undefined)
  },
})
const seasonOnly = (id: string, detailed?: keyof PlayerSeasonDetailedStats, slot?: keyof PlayerSeasonStatsSlot, scale = 1, lowerIsBetter = false): PlayerMetric => ({
  id, value: () => undefined, lowerIsBetter, format: scale === 1 ? integer : decimal,
  seasonValue: (stats) => {
    const value = detailed ? stats.detailed?.[detailed] : slot ? stats[slot] : undefined
    return typeof value === "number" ? value / scale : undefined
  },
})
const rate = (id: string, won: keyof PlayerStats, attempted: keyof PlayerStats, seasonWon: keyof PlayerSeasonDetailedStats, seasonAttempted: keyof PlayerSeasonDetailedStats): PlayerMetric => ({
  id, format: percent,
  value: (player) => ratio(player.stats[won], player.stats[attempted]),
  seasonValue: (stats) => ratio(stats.detailed?.[seasonWon], stats.detailed?.[seasonAttempted]),
})
function ratio(won?: number, attempted?: number) {
  return won == null || attempted == null ? undefined : attempted > 0 ? won / attempted * 100 : 0
}
const rating: PlayerMetric = {
  id: "rating", value: (player) => player.rating, format: decimal,
  seasonValue: (stats) => stats.ratingSumTimes10 != null && (stats.appearances ?? 0) > 0
    ? stats.ratingSumTimes10 / stats.appearances! / 10 : undefined,
}
const xg: PlayerMetric = { ...metric("xg", "expectedGoalsTimes100"), format: decimal, seasonValue: (stats) => stats.detailed?.expectedGoalsTimes100 == null ? undefined : stats.detailed.expectedGoalsTimes100 / 100 }
const xa: PlayerMetric = { ...metric("xa", "expectedAssistsTimes100"), format: decimal, seasonValue: (stats) => stats.detailed?.expectedAssistsTimes100 == null ? undefined : stats.detailed.expectedAssistsTimes100 / 100 }
function chainMetric(id: ChainMetricId, format = decimal): PlayerMetric {
  return {
    id, chainMetric: id, format,
    chainXg: !["chainsInvolved", "shotChains", "goalChains", "chainShotRate", "preAssist"].includes(id),
    value: (player, possessions) => {
      if (!possessions?.available || !reliablePlayerId(player.id)) return undefined
      const value = possessions.byPlayer.get(playerKey(player.team, player.id))?.[id]
      if (id === "chainShotRate" || id === "xgPerChain" || id === "xgChainShare" || id === "buildupShare")
        return value
      return value ?? 0
    },
  }
}
export const possessionStatMetrics = [
  chainMetric("xgChain"),
  chainMetric("xgBuildup"),
  chainMetric("chainsInvolved", integer),
  chainMetric("shotChains", integer),
  chainMetric("goalChains", integer),
  chainMetric("chainShotRate", percent),
  chainMetric("xgChainShare", percent),
  chainMetric("buildupShare", percent),
  chainMetric("xgPerChain", (value) => value.toFixed(3)),
  chainMetric("openPlayXgChain"),
  chainMetric("openPlayXgBuildup"),
  chainMetric("preAssist", integer),
]

function packingMetric(id: PackingMetric): PlayerMetric {
  return {
    id, packingMetric: id, format: integer,
    value: (player, _possessions, snapshot) => {
      if (!snapshot || !reliablePlayerId(player.id)) return undefined
      const row = snapshot.byPlayer.get(playerKey(player.team, player.id))
      if (!row && !player.isStarter && !player.isOnPitch && player.status?.subbedOnMinute == null && player.status?.subbedOnTick == null) return undefined
      const team = snapshot.teams[player.team]
      if (team[id === "packingReceiving" ? "packingPass" : id] == null) return undefined
      return row?.[id] ?? 0
    },
  }
}
export const packingStatMetrics = [
  packingMetric("packing"),
  packingMetric("packingPass"),
  packingMetric("packingCarry"),
  packingMetric("packingActions"),
  packingMetric("packingDefenders"),
  packingMetric("packingReceiving"),
]

export const xtStatMetrics: PlayerMetric[] = xtKeys.map((id) => ({
  id,
  derived: true,
  format: formatXt,
  value: (player, _possessions, _packing, xt) => {
    if (!xt || !reliablePlayerId(player.id) || teamXtValue(xt, player.team, id) == null) return undefined
    const row = xt.byPlayer.get(playerKey(player.team, player.id))
    if (!row && !player.isStarter && !player.isOnPitch && player.status?.subbedOnMinute == null && player.status?.subbedOnTick == null)
      return undefined
    return row?.[id] ?? 0
  },
}))

const distance: PlayerMetric = {
  id: "distance", value: (player) => player.stats.distanceM == null ? undefined : player.stats.distanceM / 1000,
  seasonValue: (stats) => stats.detailed?.distanceKmTimes10 == null ? undefined : stats.detailed.distanceKmTimes10 / 10,
  format: (value) => `${value.toFixed(2)} km`,
}
const goals = metric("goals", undefined, "goals")
const assists = metric("assists", undefined, "assists")
const chances = metric("chancesCreated", "chancesCreated")
const passRate = rate("passAccuracy", "passesCompleted", "passes", "passesCompleted", "passesAttempted")
const profileStatusMetrics = [
  { ...metric("matchSharpness"), statusIcon: "sharpness" },
  { ...metric("overallPhysicalCondition"), statusIcon: "condition" },
  { ...metric("morale"), statusIcon: "morale" },
] satisfies PlayerMetric[]

export const playerStatGroups = [
  {
    id: "key",
    fields: [
      rating,
      goals,
      xg,
      assists,
      xa,
      chances,
      metric("keyPasses", "keyPasses"),
      metric("dribbles", "dribbles"),
      metric("progressivePasses", "progressivePasses"),
      passRate,
      metric("crossesCompleted", "crossesCompleted"),
      metric("tacklesWon", "tacklesWon"),
      metric("possessionWon", "possessionWon"),
      metric("possessionLost", "possessionLost", undefined, true),
      distance,
      metric("sprints", "sprints"),
    ],
  },
  {
    id: "attack",
    fields: [
      goals,
      xg,
      { ...metric("npxg"), format: decimal, seasonValue: (s) => s.detailed?.nonPenaltyExpectedGoalsTimes100 == null ? undefined : s.detailed.nonPenaltyExpectedGoalsTimes100 / 100 },
      seasonOnly("goalsMinusExpectedGoals", "goalsMinusExpectedGoalsTimes100", undefined, 100),
      metric("shots", "shots"),
      metric("shotsOnTarget", "shotsOnTarget"),
      rate("shotAccuracy", "shotsOnTarget", "shots", "shotsOnTarget", "shots"),
      metric("blockedShots"),
      metric("clearCutChances"),
      metric("halfChances"),
      metric("hitWoodwork"),
      metric("longShots"),
      metric("shotsOutsideBox", "shotsOutsideBox"),
      metric("goalsOutsideBox", "goalsOutsideBox"),
      metric("freeKickShots", "freeKickShots"),
      metric("directFreeKickGoals", "directFreeKickGoals"),
      metric("penaltyAttempts", undefined, "penaltyAttempts"),
      metric("penalties", undefined, "penaltiesScored"),
    ],
  },
  {
    id: "creation",
    fields: [
      assists,
      xa,
      { ...metric("openPlayXa"), format: decimal },
      chances,
      metric("keyPasses", "keyPasses"),
      metric("openPlayKeyPasses", "openPlayKeyPasses"),
      metric("dribbles", "dribbles"),
      metric("offsides", "offsides", undefined, true),
    ],
  },
  {
    id: "passing",
    fields: [
      metric("passes", "passesAttempted"),
      metric("passesCompleted", "passesCompleted"),
      passRate,
      metric("progressivePasses", "progressivePasses"),
      metric("shortPassesAttempted", "shortPassesAttempted"),
      metric("shortPassesCompleted", "shortPassesCompleted"),
      metric("mediumPassesAttempted", "mediumPassesAttempted"),
      metric("mediumPassesCompleted", "mediumPassesCompleted"),
      metric("longPassesAttempted", "longPassesAttempted"),
      metric("longPassesCompleted", "longPassesCompleted"),
      metric("switchesAttempted", "switchesAttempted"),
      metric("switchesCompleted", "switchesCompleted"),
      metric("crosses", "crossesAttempted"),
      metric("crossesCompleted", "crossesCompleted"),
      rate("crossAccuracy", "crossesCompleted", "crosses", "crossesCompleted", "crossesAttempted"),
      outfieldCrossSeason("openPlayCrossesAttempted", "savesTipped"),
      outfieldCrossSeason("openPlayCrossesCompleted", "expectedGoalsOnTargetFacedTimes100"),
      metric("highCrossesAttempted"),
      metric("highCrossesCompleted"),
      metric("lowCrossesAttempted"),
      metric("lowCrossesCompleted"),
      metric("corners"),
      metric("attackingFreeKicks"),
      metric("defensiveFreeKicks"),
      metric("throwIns"),
    ],
  },
  {
    id: "defence",
    fields: [
      metric("tacklesAttempted", "tacklesAttempted"),
      metric("tacklesWon", "tacklesWon"),
      rate("tackleAccuracy", "tacklesWon", "tacklesAttempted", "tacklesWon", "tacklesAttempted"),
      metric("keyTackles", "keyTackles"),
      metric("interceptions", "interceptions"),
      metric("clearances", "clearances"),
      metric("flaggedClearances"),
      metric("blocksAllTypes", "blocks"),
      metric("blocks", "defensiveBlocks"),
      metric("aerials", "headersAttempted"),
      metric("aerialsWon", "headersWon"),
      metric("headersLost", "headersLost"),
      rate("aerialAccuracy", "aerialsWon", "aerials", "headersWon", "headersAttempted"),
      metric("keyHeaders", "keyHeaders"),
      metric("possessionWon", "possessionWon"),
      metric("possessionLost", "possessionLost", undefined, true),
      metric("pressesAttempted", "pressesAttempted"),
      metric("pressesWon", "pressesWon"),
      rate("pressAccuracy", "pressesWon", "pressesAttempted", "pressesWon", "pressesAttempted"),
      metric("fouls", "fouls", undefined, true),
      metric("fouled", "fouled"),
      metric("yellowCards", undefined, "yellowCards", true),
      seasonOnly("secondYellowCards", "secondYellowCards", undefined, 1, true),
      metric("redCards", undefined, "redCards", true),
      metric("errorsLeadingToGoal", "errorsLeadingToGoal", undefined, true),
      metric("ownGoals", undefined, undefined, true),
    ],
  },
  {
    id: "goalkeeping",
    fields: [
      metric("goalsConceded", undefined, "goalsConceded", true),
      seasonOnly("cleanSheets", undefined, "cleanSheets"),
      goalkeeperSeason("shotsFaced", "blocks"),
      { ...metric("xgFaced"), format: decimal, seasonValue: (s) => s.detailed?.expectedGoalsFacedTimes100 == null ? undefined : s.detailed.expectedGoalsFacedTimes100 / 100 },
      goalkeeperSeason("xgOnTargetFaced", "expectedGoalsOnTargetFacedTimes100", 100),
      seasonOnly("goalsPrevented", "goalsPreventedTimes100", undefined, 100),
      goalkeeperSeason("savesHeld", "headersAttempted"),
      goalkeeperSeason("savesParried", "headersWon"),
      goalkeeperSeason("savesTipped", "savesTipped"),
      goalkeeperSeason("penaltiesFaced", "tacklesAttempted"),
      goalkeeperSeason("penaltiesSaved", "tacklesWon"),
    ],
  },
  {
    id: "season",
    fields: [
      seasonOnly("appearances", undefined, "appearances"),
      seasonOnly("starts", undefined, "starts"),
      seasonOnly("substituteAppearances", undefined, "substituteAppearances"),
      seasonOnly("minutes", undefined, "minutes"),
      seasonOnly("wins", "wins"),
      seasonOnly("losses", "losses", undefined, 1, true),
      seasonOnly("teamGoals", "teamGoals"),
      seasonOnly("teamGoalsConceded", "teamGoalsConceded", undefined, 1, true),
      seasonOnly("playerOfMatchAwards", undefined, "playerOfMatchAwards"),
    ],
  },
] satisfies Array<{ id: string; fields: PlayerMetric[] }>

export type StatGroupId = typeof playerStatGroups[number]["id"]

// Keep the preset columns first and list metrics shared by multiple tabs only once.
const columnsById = new Map<string, PlayerMetric>()
const columnCategories = new Map<string, StatGroupId>()
for (const group of playerStatGroups) {
  for (const field of group.fields) {
    if (!columnsById.has(field.id)) columnsById.set(field.id, field)
    if (group.id !== "key" && !columnCategories.has(field.id)) {
      columnCategories.set(field.id, group.id)
    }
  }
}
export const playerStatColumns = [...columnsById.values(), ...profileStatusMetrics, ...possessionStatMetrics, ...packingStatMetrics, ...xtStatMetrics]
export const keyStatColumns = playerStatColumns.filter((field) => columnCategories.get(field.id) !== "season")

const standardColumnGroups = playerStatGroups
  .filter(({ id }) => id !== "season")
  .map(({ id, fields }) => ({
    id,
    fields: (id === "key" ? [...fields, ...profileStatusMetrics] : fields)
      .filter((field) => (columnCategories.get(field.id) ?? "key") === id),
  }))

export const playerStatColumnGroups = [
  ...standardColumnGroups,
  { id: "derived", fields: [...pressureStatMetrics, ...possessionStatMetrics, ...packingStatMetrics, ...xtStatMetrics] },
]

const presetKeyStatIds = new Set(playerStatGroups[0].fields.map((field) => field.id))
export const defaultKeyStatSelection = Object.fromEntries(
  [...keyStatColumns, ...pressureStatMetrics].map((field) => [field.id, presetKeyStatIds.has(field.id)]),
)
export const defaultKeyStatOrder = [...keyStatColumns, ...pressureStatMetrics].map(({ id }) => id)

export function parseKeyStatOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return defaultKeyStatOrder

  const validIds = new Set(defaultKeyStatOrder)
  const savedIds = value.filter((id): id is string => typeof id === "string" && validIds.has(id))
  return [...new Set([...savedIds, ...defaultKeyStatOrder])]
}
