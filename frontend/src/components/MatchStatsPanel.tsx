import { memo, useState, type CSSProperties } from "react"
import { useTranslation } from "react-i18next"
import { useStoredChoice, useStoredPreference } from "@/hooks/useStoredPreference"
import { Analytics01Icon, AdventureIcon, GripVerticalIcon, ShieldCogIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Button } from "@/components/ui/button"
import { NativeTabs } from "@/components/ui/tabs"
import { aggregatePlayerTeamStats, oppda, possessionTotal, samePlayerTeamStatInputs, type PlayerTeamStats } from "@/lib/teamStatMetrics"
import { sameTeamStats } from "@/lib/matchRenderEquality"
import type {
  MatchSnapshot,
  TeamSide,
  TeamStats,
} from "@/types/match"

type MatchStatsPanelProps = {
  exportMode?: boolean
  match: MatchSnapshot
  isFocusMode: boolean
}

type StatGroup = "all" | "attack" | "defence"

type StatSource =
  | keyof TeamStats
  | keyof PlayerTeamStats
  | "oppda"
  | "possessionWon"
  | "possessionLost"
  | "possession"
  | "passAccuracy"
  | "crossAccuracy"
  | "tackleSuccess"
  | "aerialSuccess"

type StatRow = {
  label: string
  source: StatSource
  precision?: number
  suffix?: string
  lowerIsBetter?: boolean
}

// Native team counters are supplemented by full-squad player totals.
// Percentage rows are derived only when both inputs are known.
const allRows: StatRow[] = [
  { label: "stats.goals", source: "goals" },
  { label: "stats.expectedGoals", source: "xg", precision: 2 },
  { label: "stats.possession", source: "possession", suffix: "%" },
  { label: "stats.shots", source: "shots" },
  { label: "stats.shotsOnTarget", source: "shotsOnTarget" },
  { label: "stats.shotsOffTarget", source: "shotsOffTarget" },
  { label: "stats.blockedShots", source: "blockedShots" },
  { label: "stats.clearCutChances", source: "clearCutChances" },
  { label: "stats.halfChances", source: "halfChances" },
  { label: "stats.openPlayXa", source: "openPlayXa", precision: 2 },
  { label: "stats.dribbles", source: "dribbles" },
  { label: "stats.passes", source: "passes" },
  { label: "stats.completedPasses", source: "passesCompleted" },
  { label: "stats.passAccuracy", source: "passAccuracy", suffix: "%" },
  { label: "stats.keyPasses", source: "keyPasses" },
  { label: "stats.openPlayKeyPasses", source: "openPlayKeyPasses" },
  { label: "stats.corners", source: "corners" },
  { label: "stats.tacklesAttempted", source: "tacklesAttempted" },
  { label: "stats.tacklesWon", source: "tacklesWon" },
  { label: "stats.tackleSuccess", source: "tackleSuccess", suffix: "%" },
  { label: "stats.keyTackles", source: "keyTackles" },
  { label: "stats.interceptions", source: "interceptions" },
  { label: "stats.clearances", source: "clearances" },
  { label: "stats.flaggedClearances", source: "flaggedClearances" },
  { label: "stats.fouls", source: "fouls", lowerIsBetter: true },
  { label: "stats.yellowCards", source: "yellowCards", lowerIsBetter: true },
  { label: "stats.redCards", source: "redCards", lowerIsBetter: true },
  { label: "stats.offsides", source: "offsides", lowerIsBetter: true },
  { label: "stats.progressivePasses", source: "progressivePasses" },
  { label: "stats.finalThirdPasses", source: "finalThirdPasses" },
  { label: "stats.passesCompletedAttackingThird", source: "passesCompletedAttackingThird" },
  { label: "stats.passesMiddleThird", source: "passesMiddleThird" },
  { label: "stats.passesCompletedMiddleThird", source: "passesCompletedMiddleThird" },
  { label: "stats.passesDefensiveThird", source: "passesDefensiveThird" },
  { label: "stats.passesCompletedDefensiveThird", source: "passesCompletedDefensiveThird" },
  { label: "stats.crosses", source: "crosses" },
  { label: "stats.crossesCompleted", source: "crossesCompleted" },
  { label: "stats.crossAccuracy", source: "crossAccuracy", suffix: "%" },
  { label: "stats.openPlayCrossesAttempted", source: "openPlayCrossesAttempted" },
  { label: "stats.openPlayCrossesCompleted", source: "openPlayCrossesCompleted" },
  { label: "stats.highCrossesAttempted", source: "highCrossesAttempted" },
  { label: "stats.highCrossesCompleted", source: "highCrossesCompleted" },
  { label: "stats.lowCrossesAttempted", source: "lowCrossesAttempted" },
  { label: "stats.lowCrossesCompleted", source: "lowCrossesCompleted" },
  { label: "stats.aerials", source: "aerials" },
  { label: "stats.aerialsWon", source: "aerialsWon" },
  { label: "stats.aerialsLost", source: "aerialsLost" },
  { label: "stats.aerialSuccess", source: "aerialSuccess", suffix: "%" },
  { label: "stats.keyHeaders", source: "keyHeaders" },
  { label: "stats.possessionWon", source: "possessionWon" },
  { label: "stats.possessionLost", source: "possessionLost", lowerIsBetter: true },
  { label: "stats.oppda", source: "oppda", precision: 1, lowerIsBetter: true },
  { label: "stats.pressesAttempted", source: "pressesAttempted" },
  { label: "stats.pressesWon", source: "pressesWon" },
  { label: "stats.blocksAllTypes", source: "blocksAllTypes" },
  { label: "stats.defensiveBlocks", source: "defensiveBlocks" },
  { label: "stats.hitWoodwork", source: "hitWoodwork" },
  { label: "stats.longShots", source: "longShots" },
  { label: "stats.shotsOutsideBox", source: "shotsOutsideBox" },
  { label: "stats.firstHalfShots", source: "firstHalfShots" },
  { label: "stats.secondHalfShots", source: "secondHalfShots" },
  { label: "stats.shortPassesAttempted", source: "shortPassesAttempted" },
  { label: "stats.shortPassesCompleted", source: "shortPassesCompleted" },
  { label: "stats.mediumPassesAttempted", source: "mediumPassesAttempted" },
  { label: "stats.mediumPassesCompleted", source: "mediumPassesCompleted" },
  { label: "stats.longPassesAttempted", source: "longPassesAttempted" },
  { label: "stats.longPassesCompleted", source: "longPassesCompleted" },
  { label: "stats.switchesAttempted", source: "switchesAttempted" },
  { label: "stats.switchesCompleted", source: "switchesCompleted" },
  { label: "stats.savesHeld", source: "savesHeld" },
  { label: "stats.savesParried", source: "savesParried" },
  { label: "stats.savesTipped", source: "savesTipped" },
  { label: "stats.freeKicks", source: "freeKicks" },
  { label: "stats.attackingFreeKicks", source: "attackingFreeKicks" },
  { label: "stats.defensiveFreeKicks", source: "defensiveFreeKicks" },
  { label: "stats.throwIns", source: "throwIns" },
  { label: "stats.penaltyAttempts", source: "penaltyAttempts" },
  { label: "stats.penalties", source: "penalties" },
  { label: "stats.penaltiesFaced", source: "penaltiesFaced" },
  { label: "stats.penaltiesSavedByOpponent", source: "penaltiesSavedByOpponent" },
  { label: "stats.ownGoals", source: "ownGoals", lowerIsBetter: true },
  { label: "stats.errorsLeadingToGoal", source: "errorsLeadingToGoal", lowerIsBetter: true },
]

const reportGroups = [
  { label: "Overview", icon: Analytics01Icon, sources: ["possession", "xg", "shots", "shotsOnTarget", "clearCutChances", "halfChances"] },
  { label: "Attack", icon: AdventureIcon, sources: ["passes", "passAccuracy", "progressivePasses", "finalThirdPasses", "crosses", "crossAccuracy", "corners", "offsides"] },
  { label: "Defence", icon: ShieldCogIcon, sources: ["tacklesAttempted", "tackleSuccess", "aerials", "aerialSuccess", "pressesWon", "oppda", "fouls", "yellowCards"] },
].map(group => ({ ...group, rows: group.sources.map(source => allRows.find(row => row.source === source)!) }))

const attackRows: StatRow[] = [
  { label: "stats.goals", source: "goals" },
  { label: "stats.expectedGoals", source: "xg", precision: 2 },
  { label: "stats.possession", source: "possession", suffix: "%" },
  { label: "stats.shots", source: "shots" },
  { label: "stats.shotsOnTarget", source: "shotsOnTarget" },
  { label: "stats.shotsOffTarget", source: "shotsOffTarget" },
  { label: "stats.blockedShots", source: "blockedShots" },
  { label: "stats.clearCutChances", source: "clearCutChances" },
  { label: "stats.halfChances", source: "halfChances" },
  { label: "stats.openPlayXa", source: "openPlayXa", precision: 2 },
  { label: "stats.dribbles", source: "dribbles" },
  { label: "stats.passes", source: "passes" },
  { label: "stats.completedPasses", source: "passesCompleted" },
  { label: "stats.passAccuracy", source: "passAccuracy", suffix: "%" },
  { label: "stats.keyPasses", source: "keyPasses" },
  { label: "stats.openPlayKeyPasses", source: "openPlayKeyPasses" },
  { label: "stats.progressivePasses", source: "progressivePasses" },
  { label: "stats.finalThirdPasses", source: "finalThirdPasses" },
  { label: "stats.passesCompletedAttackingThird", source: "passesCompletedAttackingThird" },
  { label: "stats.passesMiddleThird", source: "passesMiddleThird" },
  { label: "stats.passesCompletedMiddleThird", source: "passesCompletedMiddleThird" },
  { label: "stats.passesDefensiveThird", source: "passesDefensiveThird" },
  { label: "stats.passesCompletedDefensiveThird", source: "passesCompletedDefensiveThird" },
  { label: "stats.crosses", source: "crosses" },
  { label: "stats.crossesCompleted", source: "crossesCompleted" },
  { label: "stats.crossAccuracy", source: "crossAccuracy", suffix: "%" },
  { label: "stats.openPlayCrossesAttempted", source: "openPlayCrossesAttempted" },
  { label: "stats.openPlayCrossesCompleted", source: "openPlayCrossesCompleted" },
  { label: "stats.highCrossesAttempted", source: "highCrossesAttempted" },
  { label: "stats.highCrossesCompleted", source: "highCrossesCompleted" },
  { label: "stats.lowCrossesAttempted", source: "lowCrossesAttempted" },
  { label: "stats.lowCrossesCompleted", source: "lowCrossesCompleted" },
  { label: "stats.corners", source: "corners" },
  { label: "stats.offsides", source: "offsides", lowerIsBetter: true },
  { label: "stats.hitWoodwork", source: "hitWoodwork" },
  { label: "stats.longShots", source: "longShots" },
  { label: "stats.shotsOutsideBox", source: "shotsOutsideBox" },
  { label: "stats.firstHalfShots", source: "firstHalfShots" },
  { label: "stats.secondHalfShots", source: "secondHalfShots" },
  { label: "stats.shortPassesAttempted", source: "shortPassesAttempted" },
  { label: "stats.shortPassesCompleted", source: "shortPassesCompleted" },
  { label: "stats.mediumPassesAttempted", source: "mediumPassesAttempted" },
  { label: "stats.mediumPassesCompleted", source: "mediumPassesCompleted" },
  { label: "stats.longPassesAttempted", source: "longPassesAttempted" },
  { label: "stats.longPassesCompleted", source: "longPassesCompleted" },
  { label: "stats.switchesAttempted", source: "switchesAttempted" },
  { label: "stats.switchesCompleted", source: "switchesCompleted" },
  { label: "stats.aerials", source: "aerials" },
  { label: "stats.aerialsWon", source: "aerialsWon" },
  { label: "stats.aerialsLost", source: "aerialsLost" },
  { label: "stats.aerialSuccess", source: "aerialSuccess", suffix: "%" },
  { label: "stats.keyHeaders", source: "keyHeaders" },
  { label: "stats.possessionWon", source: "possessionWon" },
  { label: "stats.possessionLost", source: "possessionLost", lowerIsBetter: true },
  { label: "stats.freeKicks", source: "freeKicks" },
  { label: "stats.attackingFreeKicks", source: "attackingFreeKicks" },
  { label: "stats.defensiveFreeKicks", source: "defensiveFreeKicks" },
  { label: "stats.throwIns", source: "throwIns" },
  { label: "stats.penaltyAttempts", source: "penaltyAttempts" },
  { label: "stats.penalties", source: "penalties" },
]

const defenceRows: StatRow[] = [
  { label: "stats.tacklesAttempted", source: "tacklesAttempted" },
  { label: "stats.tacklesWon", source: "tacklesWon" },
  { label: "stats.tackleSuccess", source: "tackleSuccess", suffix: "%" },
  { label: "stats.keyTackles", source: "keyTackles" },
  { label: "stats.interceptions", source: "interceptions" },
  { label: "stats.clearances", source: "clearances" },
  { label: "stats.flaggedClearances", source: "flaggedClearances" },
  { label: "stats.blocksAllTypes", source: "blocksAllTypes" },
  { label: "stats.defensiveBlocks", source: "defensiveBlocks" },
  { label: "stats.possessionWon", source: "possessionWon" },
  { label: "stats.possessionLost", source: "possessionLost", lowerIsBetter: true },
  { label: "stats.possession", source: "possession", suffix: "%" },
  { label: "stats.oppda", source: "oppda", precision: 1, lowerIsBetter: true },
  { label: "stats.pressesAttempted", source: "pressesAttempted" },
  { label: "stats.pressesWon", source: "pressesWon" },
  { label: "stats.aerials", source: "aerials" },
  { label: "stats.aerialsWon", source: "aerialsWon" },
  { label: "stats.aerialsLost", source: "aerialsLost" },
  { label: "stats.aerialSuccess", source: "aerialSuccess", suffix: "%" },
  { label: "stats.keyHeaders", source: "keyHeaders" },
  { label: "stats.fouls", source: "fouls", lowerIsBetter: true },
  { label: "stats.yellowCards", source: "yellowCards", lowerIsBetter: true },
  { label: "stats.redCards", source: "redCards", lowerIsBetter: true },
  { label: "stats.savesHeld", source: "savesHeld" },
  { label: "stats.savesParried", source: "savesParried" },
  { label: "stats.savesTipped", source: "savesTipped" },
  { label: "stats.penaltiesFaced", source: "penaltiesFaced" },
  { label: "stats.penaltiesSavedByOpponent", source: "penaltiesSavedByOpponent" },
  { label: "stats.ownGoals", source: "ownGoals", lowerIsBetter: true },
  { label: "stats.errorsLeadingToGoal", source: "errorsLeadingToGoal", lowerIsBetter: true },
]

function focusedRowColumns(rows: readonly StatRow[]) {
  const baseSize = Math.floor(rows.length / 3)
  const remainder = rows.length % 3
  const firstColumnSize = baseSize + (remainder > 0 ? 1 : 0)
  const secondColumnEnd = firstColumnSize + baseSize + (remainder > 1 ? 1 : 0)

  return [
    rows.slice(0, firstColumnSize),
    rows.slice(firstColumnSize, secondColumnEnd),
    rows.slice(secondColumnEnd),
  ]
}

const groups: Array<{
  id: StatGroup
  label: string
  rows: StatRow[]
}> = [
    {
      id: "all",
      label: "stats.all",
      rows: allRows,
    },
    {
      id: "attack",
      label: "stats.attack",
      rows: attackRows,
    },
    {
      id: "defence",
      label: "stats.defence",
      rows: defenceRows,
    },
  ]

type StatOrder = Partial<Record<StatGroup, StatSource[]>>

function parseStatOrder(value: unknown): StatOrder {
  if (value == null || typeof value !== "object") return {}

  const order: StatOrder = {}
  for (const { id, rows } of groups) {
    const saved = (value as Record<string, unknown>)[id]
    if (!Array.isArray(saved)) continue
    const sources = new Set(rows.map((row) => row.source))
    order[id] = [...new Set(saved.filter((source): source is StatSource => sources.has(source)))]
  }
  return order
}

function percentage(
  value: number,
  total: number
) {
  return total > 0
    ? Math.round((value / total) * 100)
    : 0
}

function opposite(
  side: TeamSide
): TeamSide {
  return side === "home"
    ? "away"
    : "home"
}

export const MatchStatsPanel = memo(function MatchStatsPanel({
  exportMode = false,
  match,
  isFocusMode,
}: MatchStatsPanelProps) {
  const { t } = useTranslation()
  const playerTotals = aggregatePlayerTeamStats(match.players)

  const [activeGroup, setActiveGroup] =
    useStoredChoice<StatGroup>("matchStats.group", "all", ["all", "attack", "defence"])
  const [savedOrder, setSavedOrder] = useStoredPreference<StatOrder>("matchStats.order", {}, parseStatOrder)
  const [draftOrder, setDraftOrder] = useState<StatOrder | null>(null)
  const [drag, setDrag] = useState<{ source: StatSource; target?: StatSource } | null>(null)

  if (!isFocusMode && draftOrder !== null) {
    setDraftOrder(null)
    setDrag(null)
  }
  const isEditing = isFocusMode && draftOrder !== null

  const homeColor =
    match.home.color ?? "var(--team-home-fallback)"

  const awayColor =
    match.away.color ?? "var(--team-away-fallback)"

  const defaultRows = groups.find((group) => group.id === activeGroup)?.rows ?? allRows
  const preferredOrder = (isEditing ? draftOrder : savedOrder)[activeGroup] ?? []
  const rowsBySource = new Map(defaultRows.map((row) => [row.source, row]))
  const activeRows = [...new Set([...preferredOrder, ...rowsBySource.keys()])]
    .map((source) => rowsBySource.get(source)!)

  const focusedColumns = focusedRowColumns(activeRows)

  function moveRow(source: StatSource, target: StatSource) {
    if (source === target) return
    const next = activeRows.map((row) => row.source)
    const from = next.indexOf(source)
    const to = next.indexOf(target)
    if (from < 0 || to < 0) return
    next.splice(from, 1)
    next.splice(to, 0, source)
    setDraftOrder((current) => current && { ...current, [activeGroup]: next })
  }

  function closeEditor() {
    setDraftOrder(null)
    setDrag(null)
  }

  function numericValue(
    row: StatRow,
    side: TeamSide
  ) {
    const stats =
      match[side].stats

    if (row.source in playerTotals[side]) {
      return playerTotals[side][row.source as keyof PlayerTeamStats] ?? 0
    }

    switch (row.source) {
      case "oppda":
        return oppda(stats, match[opposite(side)].stats) ?? 0
      case "possessionWon":
      case "possessionLost":
        return possessionTotal(stats, row.source) ?? 0

      case "possession":
        return possession(side)

      case "crossAccuracy":
        return percentage(
          stats.crossesCompleted,
          stats.crosses
        )

      case "passAccuracy":
        return percentage(
          stats.passesCompleted,
          stats.passes
        )

      case "tackleSuccess":
        return percentage(
          stats.tacklesWon,
          stats.tacklesAttempted
        )

      case "aerialSuccess":
        return percentage(
          stats.aerialsWon,
          stats.aerials
        )

      default:
        return Number(
          stats[
          row.source as keyof TeamStats
          ] ?? 0
        )
    }
  }

  function formattedValue(
    row: StatRow,
    side: TeamSide
  ) {
    const stats = match[side].stats
    const source = row.source
    if (source === "oppda" ? oppda(stats, match[opposite(side)].stats) == null
      : source === "possessionWon" || source === "possessionLost" ? possessionTotal(stats, source) == null
      : source in playerTotals[side] ? playerTotals[side][source as keyof PlayerTeamStats] == null
      : source in stats ? stats[source as keyof TeamStats] == null
      : !["possession", "passAccuracy", "crossAccuracy", "tackleSuccess", "aerialSuccess"].includes(source)) return "?"
    return `${numericValue(
      row,
      side
    ).toFixed(
      row.precision ?? 0
    )}${row.suffix ?? ""}`
  }

  function barStyle(
    row: StatRow
  ): CSSProperties {
    const home = Math.max(
      0,
      numericValue(
        row,
        "home"
      )
    )

    const away = Math.max(
      0,
      numericValue(
        row,
        "away"
      )
    )

    const total =
      home + away

    if (total <= 0) {
      return {
        gridTemplateColumns:
          "1fr 1fr",
      }
    }

    if (home <= 0) {
      return {
        gridTemplateColumns: "0 1fr",
        columnGap: 0,
      }
    }

    if (away <= 0) {
      return {
        gridTemplateColumns: "1fr 0",
        columnGap: 0,
      }
    }

    const homeShare =
      home / total

    const awayShare =
      away / total

    return {
      gridTemplateColumns: `${homeShare}fr ${awayShare}fr`,
    }
  }

  function isLeading(
    row: StatRow,
    side: TeamSide
  ) {
    const current =
      numericValue(
        row,
        side
      )

    const other =
      numericValue(
        row,
        opposite(side)
      )

    if (current === other) {
      return false
    }

    return row.lowerIsBetter
      ? current < other
      : current > other
  }

  function possession(
    side: TeamSide
  ) {
    const homeTime =
      match.home.stats
        .possessionTime

    const awayTime =
      match.away.stats
        .possessionTime

    const totalTime =
      homeTime + awayTime

    if (totalTime > 0) {
      return Math.round(
        ((side === "home"
          ? homeTime
          : awayTime) /
          totalTime) *
        100
      )
    }

    return 0
  }

  function renderStatRow(row: StatRow, position?: { column: number; row: number }) {
    const label = t(row.label)
    const canMove = isEditing && position != null
    return (
      <div
        key={row.source}
        data-report-stat={exportMode ? row.source : undefined}
        style={position && { gridColumn: position.column, gridRow: position.row }}
        className={exportMode ? "report-stat-row" : position
          ? `min-w-0 px-4 py-1 ${position.column > 1 ? "border-l border-border/70" : ""} ${drag?.target === row.source ? "bg-primary/10 ring-1 ring-primary ring-inset" : ""}`
          : "py-1.5"}
        onDragOver={canMove ? (event) => {
          if (!drag || drag.source === row.source) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "move"
          if (drag.target !== row.source) setDrag({ ...drag, target: row.source })
        } : undefined}
        onDragLeave={canMove ? (event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
          if (drag?.target === row.source) setDrag({ source: drag.source })
        } : undefined}
        onDrop={canMove ? (event) => {
          if (!drag) return
          event.preventDefault()
          moveRow(drag.source, row.source)
          setDrag(null)
        } : undefined}
      >
        <div
          className={`${position ? "mb-1" : "mb-1.5"} ${canMove ? "flex items-center justify-center gap-1" : "truncate text-center"} text-xs leading-none text-muted-foreground`}
        >
          {canMove && (
            <button
              type="button"
              draggable
              aria-label={t("stats.moveMetric", { metric: label })}
              aria-keyshortcuts="ArrowUp ArrowDown"
              className="inline-flex size-4 shrink-0 cursor-grab items-center justify-center rounded hover:bg-muted hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring active:cursor-grabbing"
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move"
                event.dataTransfer.setData("text/plain", row.source)
                setDrag({ source: row.source })
              }}
              onDragEnd={() => setDrag(null)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
                event.preventDefault()
                const target = activeRows[activeRows.indexOf(row) + (event.key === "ArrowUp" ? -1 : 1)]
                if (target) moveRow(row.source, target.source)
              }}
            >
              <HugeiconsIcon icon={GripVerticalIcon} className="pointer-events-none size-3" aria-hidden="true" />
            </button>
          )}
          {canMove ? <span className="truncate">{label}</span> : label}
        </div>

        <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center gap-1.5">
          <span
            className={`truncate text-right text-sm leading-none tabular-nums ${
              isLeading(row, "home")
                ? "font-semibold text-foreground"
                : "font-medium text-muted-foreground"
            }`}
          >
            {formattedValue(row, "home")}
          </span>

          <div
            className="grid h-2.5 w-full min-w-0 gap-1"
            style={barStyle(row)}
            aria-hidden="true"
          >
            <div
              className="h-full min-w-0 rounded-[var(--radius-stat-bar)]"
              style={{ backgroundColor: homeColor }}
            />
            <div
              className="stat-bar-away h-full min-w-0 rounded-[var(--radius-stat-bar)]"
              style={{ backgroundColor: awayColor }}
            />
          </div>

          <span
            className={`truncate text-left text-sm leading-none tabular-nums ${
              isLeading(row, "away")
                ? "font-semibold text-foreground"
                : "font-medium text-muted-foreground"
            }`}
          >
            {formattedValue(row, "away")}
          </span>
        </div>
      </div>
    )
  }

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden">
      {!exportMode && <CardHeader className={isFocusMode
        ? "grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-2"
        : "grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 py-2"}>
        <CardTitle className={isFocusMode
          ? "truncate text-sm font-semibold"
          : "whitespace-nowrap text-sm font-semibold @max-[240px]/card-header:hidden"}>
          {t(
            "panels.matchStats"
          )}
        </CardTitle>

        {isFocusMode && (
          <div className="flex items-center gap-1">
            {isEditing && (
              <>
                <Button type="button" variant="ghost" size="sm" onClick={() => {
                  setDraftOrder((current) => ({ ...current, [activeGroup]: undefined }))
                }}>
                  {t("stats.defaultOrder")}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={closeEditor}>
                  {t("stats.cancelOrder")}
                </Button>
                <Button type="button" size="sm" onClick={() => {
                  setSavedOrder(draftOrder)
                  closeEditor()
                }}>
                  {t("stats.finishOrder")}
                </Button>
              </>
            )}
            <Button type="button" variant="outline" size="sm" disabled={isEditing} onClick={() => setDraftOrder(savedOrder)}>
              {t("stats.editOrder")}
            </Button>
          </div>
        )}
        <NativeTabs
          value={activeGroup}
          onValueChange={(value) => {
            setActiveGroup(value as StatGroup)
            setDrag(null)
          }}
          renderContent={false}
          className={isFocusMode
            ? "col-span-2 min-w-0 max-w-none"
            : "min-w-0 max-w-none @max-[240px]/card-header:col-start-2 @max-[240px]/card-header:w-auto @max-[240px]/card-header:justify-self-end"}
          listClassName="h-6"
          triggerClassName="h-5 px-1 text-[10px]"
          items={groups.map((group) => ({
            id: group.id,
            label: t(group.label),
            content: null,
          }))}
        />
      </CardHeader>}

      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        {exportMode ? (
          <div className="report-stat-rows px-3 py-2">
            {reportGroups.map(group => (
              <section key={group.label} className="report-stat-group" style={{ flexGrow: group.rows.length }} data-report-stat-group={group.label}>
                <h3 className="report-stat-group-title"><span className="report-stat-group-leading"><HugeiconsIcon icon={group.icon} size={24} /></span><span>{t(`report.groups.${group.label}`)}</span><span className="report-stat-group-trailing" aria-hidden /></h3>
                <div className="report-stat-group-rows">{group.rows.map(row => renderStatRow(row))}</div>
              </section>
            ))}
          </div>
        ) : isFocusMode ? (
          <div className="scrollbar-hidden min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
            <div className="grid grid-cols-3">
              {focusedColumns.flatMap((rows, columnIndex) => rows.map((row, rowIndex) =>
                renderStatRow(row, { column: columnIndex + 1, row: rowIndex + 1 })
              ))}
            </div>
          </div>
        ) : (
          <ScrollArea className="scrollbar-hidden min-h-0 flex-1">
            <div className="px-3 pb-3 pt-0">
              <div>{activeRows.map((row) => renderStatRow(row))}</div>
            </div>
          </ScrollArea>
        )}
      </CardContent>
    </section>
  )
}, sameMatchStatsPanelProps)

function sameMatchStatsPanelProps(previous: MatchStatsPanelProps, next: MatchStatsPanelProps) {
  return previous.exportMode === next.exportMode && previous.isFocusMode === next.isFocusMode
    && previous.match.home.color === next.match.home.color
    && previous.match.away.color === next.match.away.color
    && sameTeamStats(previous.match.home.stats, next.match.home.stats)
    && sameTeamStats(previous.match.away.stats, next.match.away.stats)
    && samePlayerTeamStatInputs(previous.match.players, next.match.players)
}
