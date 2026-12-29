import { memo, useEffect, useId, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  buildPressureMap,
  pressureMapStartTick,
  PRESSURE_MAP_CELL_COUNT,
  PRESSURE_MAP_COLUMNS,
  PRESSURE_MAP_ROWS,
} from "@/api/pressureMap"
import { MapPanelControls, type SpatialMapView } from "@/components/map/MapPanelControls"
import { PitchMarkings } from "@/components/pitch/PitchMarkings"
import { resolvePitchDimensions, type PitchDimensions } from "@/components/pitch/pitchGeometry"
import { CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { pressurePassRate, pressurePassSuccess } from "@/lib/pressureStatMetrics"
import type { MatchSnapshot, PositionHeatmapRange, TeamSide } from "@/types/match"

type PressMapProps = {
  match: MatchSnapshot
  isFocusMode: boolean
  selectedTeam: TeamSide
  selectedRange: PositionHeatmapRange
  onTeamChange: (team: TeamSide) => void
  onRangeChange: (range: PositionHeatmapRange) => void
  onViewChange: (view: SpatialMapView) => void
}

export function PressMap({
  match,
  isFocusMode,
  selectedTeam,
  selectedRange,
  onTeamChange,
  onRangeChange,
  onViewChange,
}: PressMapProps) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let inViewport = typeof IntersectionObserver === "undefined"
    const update = () => setVisible(inViewport && !document.hidden)
    const observer = inViewport ? undefined : new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting
        && entry.intersectionRect.width > 0
        && entry.intersectionRect.height > 0
      update()
    })
    observer?.observe(host)
    const frame = requestAnimationFrame(update)
    document.addEventListener("visibilitychange", update)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      document.removeEventListener("visibilitychange", update)
    }
  }, [])

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden">
      <CardHeader className="shrink-0 grid-cols-[auto_1fr] items-center gap-2 px-3 py-2">
        <CardTitle className="min-w-0 text-sm font-semibold">
          <button
            type="button"
            className="block w-full cursor-pointer truncate py-1 text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={t("mapView.switchToHeatmap")}
            onClick={() => onViewChange("heatmap")}
          >
            {t("panels.press")}
          </button>
        </CardTitle>
        <CardAction className="flex min-w-0 flex-nowrap items-center justify-end gap-1.5">
          <MapPanelControls
            selectedTeam={selectedTeam}
            selectedRange={selectedRange}
            onTeamChange={onTeamChange}
            onRangeChange={onRangeChange}
            showTeam={!isFocusMode}
          />
        </CardAction>
      </CardHeader>
      <CardContent ref={hostRef} className="flex min-h-0 flex-1 px-3 pb-3">
        {visible && (
          <PressPitches
            key={match.matchId}
            match={match}
            team={isFocusMode ? undefined : selectedTeam}
            range={selectedRange}
          />
        )}
      </CardContent>
    </section>
  )
}

function PressPitches({
  match,
  team,
  range,
}: {
  match: MatchSnapshot
  team?: TeamSide
  range: PositionHeatmapRange
}) {
  const stats = typeof match.pressureStats === "object" ? match.pressureStats : undefined
  const passes = stats?.positionedPasses
  const startTick = pressureMapStartTick(range, match.period, match.clock.elapsedTick, stats?.periodStarts)
  const [result, setResult] = useState<{
    range: PositionHeatmapRange
    startTick: number
    team?: TeamSide
    zones: ReturnType<typeof buildPressureMap>
  }>()
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (document.hidden) return
      setResult({ range, startTick, team, zones: buildPressureMap(passes, startTick, team) })
    })
    return () => cancelAnimationFrame(frame)
  }, [passes, range, startTick, team])

  const dimensions = resolvePitchDimensions(match.pitchDimensions)
  const teams: readonly TeamSide[] = team ? [team] : ["home", "away"]
  const zones = result?.range === range && result.team === team
    && (range === "recent15" ? result.startTick <= startTick : result.startTick === startTick)
    ? result.zones
    : undefined

  return (
    <div className={`grid min-h-0 min-w-0 flex-1 gap-3 ${team ? "grid-cols-1" : "grid-cols-2"}`}>
      {teams.map((side) => (
        <div key={side} className="flex min-h-0 min-w-0 flex-col items-center">
          {!team && (
            <div className="w-full shrink-0 truncate pb-1 text-center text-xs font-semibold text-muted-foreground">
              {match[side].name}
            </div>
          )}
          <PressPitch
            teamName={match[side].name}
            color={match[side].color ?? (side === "home" ? "var(--team-home-fallback)" : "var(--team-away-fallback)")}
            length={dimensions.length}
            width={dimensions.width}
            zones={zones?.[side]}
          />
        </div>
      ))}
    </div>
  )
}

const PressPitch = memo(function PressPitch({
  teamName,
  color,
  length,
  width: pitchWidth,
  zones,
}: PitchDimensions & {
  teamName: string
  color: string
  zones: ReturnType<typeof buildPressureMap>[TeamSide]
}) {
  const { t, i18n } = useTranslation()
  const descriptionId = useId()
  const percent = useMemo(
    () => new Intl.NumberFormat(i18n.resolvedLanguage, { style: "percent", maximumFractionDigits: 1 }),
    [i18n.resolvedLanguage]
  )
  const format = (value: number | undefined) => value === undefined ? "—" : percent.format(value / 100)
  const rateLabel = t("derivedStats.metrics.passRate")
  const successLabel = t("derivedStats.metrics.success")
  const width = 360
  const height = width * length / pitchWidth
  const cellWidth = width / PRESSURE_MAP_COLUMNS
  const cellHeight = height / PRESSURE_MAP_ROWS
  const cells = Array.from({ length: PRESSURE_MAP_CELL_COUNT }, (_, index) => {
    const zone = zones?.[index]
    const rate = zone && pressurePassRate(zone)
    return {
      x: (index % PRESSURE_MAP_COLUMNS) * cellWidth,
      y: Math.floor(index / PRESSURE_MAP_COLUMNS) * cellHeight,
      opacity: (rate ?? 0) / 100,
      rateText: format(rate),
      successText: format(zone && pressurePassSuccess(zone)),
    }
  })

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="min-h-0 w-full flex-1"
      role="group"
      aria-label={`${t("panels.press")} · ${teamName}`}
      aria-describedby={descriptionId}
    >
      <desc id={descriptionId}>{t("pressMap.description")}</desc>
      <rect width={width} height={height} fill="var(--heatmap-pitch-surface)" />
      {cells.map(({ x, y, opacity, rateText, successText }, index) => (
        <HoverCard key={index}>
          <HoverCardTrigger
            render={
              <rect
                x={x}
                y={y}
                width={cellWidth}
                height={cellHeight}
                fill={color}
                fillOpacity={opacity}
                stroke="var(--border)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                className="focus-visible:stroke-ring focus-visible:stroke-2 focus-visible:outline-hidden"
                tabIndex={0}
                aria-label={`${rateLabel} ${rateText} · ${successLabel} ${successText}`}
              />
            }
          />
          <HoverCardContent
            alignOffset={0}
            className="grid w-max max-w-72 grid-cols-[1fr_auto] gap-x-3 bg-popover text-popover-foreground ring-border"
          >
            <span>{rateLabel}</span>
            <span className="text-right font-semibold tabular-nums">{rateText}</span>
            <span>{successLabel}</span>
            <span className="text-right font-semibold tabular-nums">{successText}</span>
          </HoverCardContent>
        </HoverCard>
      ))}
      <PitchMarkings
        dimensions={{ length, width: pitchWidth }}
        orientation="vertical"
        className="pointer-events-none h-full w-full"
      />
      {cells.map(({ x, y, rateText, successText }, index) => (
        <text
          key={index}
          x={x + cellWidth / 2}
          y={y + cellHeight / 2 - 8}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-primary)"
          stroke="var(--surface-page)"
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke fill"
          fontSize={18}
          className="pointer-events-none tabular-nums"
          aria-hidden="true"
        >
          <tspan fontWeight={600}>{rateText}</tspan>
          <tspan x={x + cellWidth / 2} dy={19} fontSize={16}>{successText}</tspan>
        </text>
      ))}
    </svg>
  )
})
