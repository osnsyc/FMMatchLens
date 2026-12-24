import { memo, useId, useMemo } from "react"
import { useTranslation } from "react-i18next"
import {
  Area,
  Bar,
  Cell,
  ComposedChart,
  Label,
  ReferenceDot,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts"
import { barMinutes, initialMomentumPeriods, ticksPerMinute, updateMomentumPeriods } from "@/api/replay/momentumPeriods"
import { useStoredChoice } from "@/hooks/useStoredPreference"

import { MomentumEventMap } from "@/components/MomentumEventMap"
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { NativeTabs } from "@/components/ui/tabs"
import { samePlayerLabels } from "@/lib/matchRenderEquality"
import { latestChartMinute, matchChartAxis } from "@/lib/matchChartTimeline"
import { cn } from "@/lib/utils"
import type { MatchEvent, MatchMomentumPoint, MatchPlayer, MatchSnapshot, MomentumPeriod, TacticalEventPoint, TeamSide, XgTimelinePoint } from "@/types/match"
import { useTheme } from "@/components/theme-provider"
import { goalIconUrl } from "@/lib/goalIcon"
import { ReportGoalMarker } from "@/features/match-report/ReportGoalMarker"

type MomentumProps = {
  reportMode?: boolean
  match: MatchSnapshot
}

type MomentumMode = "line" | "bars" | "eventMap"

type MomentumPoint = {
  minute: number
  value: number
  positive: number | null
  negative: number | null
  timeTicks?: number
  homeWeight?: number
  awayWeight?: number
}

type Sample = { minute: number; value: number; timeTicks?: number }

type MomentumBar = Sample & {
  startMinute: number
  endMinute: number
  homeWeight?: number
  awayWeight?: number
}

type Periods = readonly MomentumPeriod[]

const eventWeights: Partial<Record<TacticalEventPoint["metricId"], number>> = {
  goals: 0.5,
  shotsOnTarget: 0.32,
  shotsOffTarget: 0.14,
  hitWoodwork: 0.4,
  blockedShots: 0.1,
}

const momentumYTicks = [-1, -0.5, 0, 0.5, 1]

export const Momentum = memo(function Momentum({ match, reportMode = false }: MomentumProps) {
  const { t } = useTranslation()
  const { settings } = useTheme()
  const colorblind = settings.colorVision === "colorblind"
  const highContrast = settings.contrast === "high"
  const awayPatternId = useId()
  const [storedMode, setMode] = useStoredChoice<MomentumMode>(
    "momentum.mode",
    "line",
    ["line", "bars", "eventMap"],
  )
  const mode = reportMode ? "bars" : storedMode
  const showsChart = mode !== "eventMap"
  const homeColor = match.home.color ?? "var(--team-home-fallback)"
  const awayColor = match.away.color ?? "var(--team-away-fallback)"
  const periods = mode === "bars" ? momentumPeriodsForMatch(match) : null
  const rollingPoints = useMemo(
    () => mode === "line" ? buildMomentumPoints(match.rollingMomentum) : [],
    [match.rollingMomentum, mode],
  )
  const needsNativePoints = mode === "line" && rollingPoints.length === 0
  const nativePoints = useMemo(
    () => needsNativePoints ? buildMomentumPoints(match.momentum) : [],
    [match.momentum, needsNativePoints],
  )
  const needsEstimate = mode === "line"
    ? rollingPoints.length === 0 && nativePoints.length === 0
    : mode === "bars" && !match.rollingMomentum.length && !match.momentum.length
  const estimatedPoints = useMemo(
    () => needsEstimate ? buildEstimatedMomentum(match.clock.minute, match.xgTimeline, match.tacticalEvents, periods) : [],
    [match.clock.minute, match.tacticalEvents, match.xgTimeline, needsEstimate, periods],
  )
  const minutePoints = rollingPoints.length ? rollingPoints : nativePoints.length ? nativePoints : estimatedPoints
  const linePoints = useMemo(
    () => mode === "line" ? splitAtZeroCrossings(minutePoints) : [],
    [minutePoints, mode],
  )
  const goalLabel = t("squad.goal")
  const goalMarkers = useMemo(
    () => showsChart ? buildMomentumGoalMarkers(match.events, match.players, goalLabel, periods) : [],
    [goalLabel, match.events, match.players, periods, showsChart],
  )
  const bars = useMemo(
    () => periods ? buildMomentumBars(
      periods, match.clock.minute, match.momentum,
      match.rollingMomentum.length ? match.rollingMomentum : estimatedPoints,
    ) : [],
    [match.clock.minute, match.momentum, match.rollingMomentum, estimatedPoints, periods],
  )
  const data: (MomentumPoint | MomentumBar)[] = mode === "line" ? linePoints : bars
  const { end: domainEnd, ticks: xTicks } = useMemo(
    () => matchChartAxis(periods ? (periods.length > 2 ? 120 : 90) : Math.max(
      match.clock.minute,
      latestChartMinute(minutePoints),
      latestChartMinute(goalMarkers),
    )),
    [periods, goalMarkers, match.clock.minute, minutePoints],
  )

  const chartConfig = {
    positive: { label: match.home.name, color: homeColor },
    negative: { label: match.away.name, color: awayColor },
    value: { label: t("momentum.title"), color: homeColor },
  } satisfies ChartConfig

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden">
      <CardHeader className="flex shrink-0 flex-row items-center gap-3 px-4 py-2">
        <CardTitle className="shrink-0 text-sm font-semibold @max-[200px]/card-header:hidden">
          {t("momentum.title")}
        </CardTitle>
        <NativeTabs
          value={mode}
          onValueChange={(value) => setMode(value as MomentumMode)}
          renderContent={false}
          className="ml-auto w-auto max-w-none"
          listClassName="h-6"
          triggerClassName="h-5 px-2 text-[10px]"
          items={[
            { id: "line", label: t("momentum.line"), content: null },
            { id: "bars", label: t("momentum.bars"), content: null },
            { id: "eventMap", label: t("momentum.eventMap"), content: null },
          ]}
        />
      </CardHeader>

      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        {mode === "eventMap" ? (
          <MomentumEventMap
            events={match.tacticalEvents}
            home={match.home}
            away={match.away}
            pitchDimensions={match.pitchDimensions}
          />
        ) : (
          <ChartContainer
            config={chartConfig}
            className={cn(
              "aspect-auto min-h-0 min-w-0 flex-1 overflow-hidden pb-3 pt-0",
              reportMode ? "px-6" : "px-3",
              mode === "bars" && "[&:has([data-popup-open])_:is(.recharts-tooltip-wrapper,.recharts-tooltip-cursor)]:hidden",
            )}
          >
            <ComposedChart data={data} margin={{ top: 4, right: 12, bottom: 4, left: 0 }}>
              {colorblind && mode === "bars" && (
                <defs>
                  <pattern id={awayPatternId} width={6} height={6} patternUnits="userSpaceOnUse">
                    <rect width={6} height={6} fill={awayColor} />
                    <path d="M0 6L6 0" stroke="var(--event-marker-foreground)" strokeWidth={1.5} />
                  </pattern>
                </defs>
              )}
              <XAxis
                dataKey="minute"
                type="number"
                domain={[0, domainEnd]}
                ticks={xTicks}
                allowDataOverflow
                niceTicks="none"
                interval="preserveStartEnd"
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => `${value}'`}
              />
              <YAxis
                type="number"
                domain={[-1.18, 1.18]}
                ticks={momentumYTicks}
                allowDataOverflow
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => Number(value).toFixed(value === 0 ? 0 : 1)}
                width={28}
              />
              {momentumYTicks.filter((tick) => tick !== 0).map((tick) => (
                <ReferenceLine
                  key={tick}
                  y={tick}
                  stroke="var(--viz-grid)"
                  strokeDasharray="3 3"
                />
              ))}
              <ReferenceLine y={0} stroke="var(--viz-grid)" strokeWidth={1.2} />
              {goalMarkers.map((marker) => {
                const markerY = marker.team === "home" ? 1.1 : -1.1
                return (
                  <ReferenceLine
                    key={`${marker.id}-line`}
                    segment={[
                      { x: marker.minute, y: 0 },
                      { x: marker.minute, y: markerY },
                    ]}
                    stroke={marker.team === "home" ? homeColor : awayColor}
                    strokeOpacity={0.7}
                    strokeDasharray="3 3"
                    ifOverflow="visible"
                  />
                )
              })}
              <ChartTooltip
                cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
                content={(
                  <MomentumTooltipDetails
                    homeColor={homeColor}
                    awayColor={awayColor}
                    fallback={t("momentum.title")}
                  />
                )}
              />

              {mode === "line" ? (
                <>
                  <Area
                    dataKey="positive"
                    type="monotone"
                    stroke="var(--color-positive)"
                    fill={homeColor}
                    fillOpacity={highContrast ? 0.25 : 0.5}
                    strokeWidth={highContrast ? 3 : 2}
                    dot={false}
                    activeDot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  <Area
                    dataKey="negative"
                    type="monotone"
                    stroke="var(--color-negative)"
                    fill={awayColor}
                    fillOpacity={highContrast ? 0.25 : 0.5}
                    strokeWidth={highContrast ? 3 : 2}
                    strokeDasharray={colorblind ? "7 4" : undefined}
                    dot={false}
                    activeDot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                </>
              ) : (
                <Bar dataKey="value" barSize={12} radius={[2, 2, 2, 2]} isAnimationActive={false}>
                  {bars.map((bar) => (
                    <Cell
                      key={`${bar.startMinute}-${bar.endMinute}`}
                      fill={bar.value >= 0 ? homeColor : colorblind ? `url(#${awayPatternId})` : awayColor}
                      fillOpacity={highContrast || colorblind ? 1 : 0.78}
                    />
                  ))}
                </Bar>
              )}

              {goalMarkers.map((marker) => {
                const isHome = marker.team === "home"
                const markerY = isHome ? 1.1 : -1.1
                const color = isHome ? homeColor : awayColor
                return (
                  <ReferenceDot
                    key={`${marker.id}-icon`}
                    x={marker.minute}
                    y={markerY}
                    r={1}
                    fill="transparent"
                    stroke="transparent"
                    ifOverflow="visible"
                  >
                    <Label
                      content={(
                        <GoalMarkerLabel
                          reportMode={reportMode}
                          color={color}
                          titles={marker.titles}
                          side={isHome ? "top" : "bottom"}
                        />
                      )}
                    />
                  </ReferenceDot>
                )
              })}
            </ComposedChart>
          </ChartContainer>
        )}
      </CardContent>
    </section>
  )
}, sameMomentumProps)

// A standalone snapshot has the current display clock, but no earlier frame history.
function momentumPeriodsForMatch(match: Pick<MatchSnapshot, "momentumPeriods" | "period" | "matchPeriod" | "clock">) {
  if (match.momentumPeriods) return match.momentumPeriods
  const { period, clock } = match
  const displayTick = clock.minute * ticksPerMinute + clock.second * 4
  return updateMomentumPeriods(initialMomentumPeriods, { period, matchPeriod: match.matchPeriod, tick: clock.elapsedTick, displayTick }, undefined, [])
}

function isPlayingTime(periods: Periods, event: { minute: number; tick?: number }) {
  const { tick, minute } = event
  return periods.some((period) => tick == null
    ? minute >= period.startMinute && minute < period.endMinute
    : tick >= period.startTick && tick < period.endTick)
}

/** Native and rolling timestamps count elapsed time, including earlier stoppages.
 * Chart slots and their tooltips always use five minutes of the display clock. */
function buildMomentumBars(
  periods: Periods,
  currentMinute: number,
  native: readonly MatchMomentumPoint[],
  samples: readonly Sample[],
): MomentumBar[] {
  const bars: MomentumBar[] = []
  for (const { startTick, endTick, startMinute, endMinute, windowEnds } of periods) {
    const seeded = windowEnds.length === (endMinute - startMinute) / barMinutes
    const windows = new Map<number, MatchMomentumPoint>()
    for (const point of native) {
      if (!Number.isFinite(point.value) || !(point.timeTicks > startTick && point.timeTicks <= endTick)) continue
      if (seeded) {
        const index = windowEnds.indexOf(point.timeTicks)
        if (index !== -1) windows.set(index + 1, point)
        continue
      }
      // Partial archives may lack the initial seed. Keep only the endpoint
      // closest to each regular five-minute boundary.
      const elapsed = point.timeTicks - startTick
      const minute = Math.max(1, Math.round(elapsed / ticksPerMinute))
      const slot = Math.ceil(minute / barMinutes)
      const target = startTick + slot * barMinutes * ticksPerMinute
      const previous = windows.get(slot)
      if (!previous || Math.abs(point.timeTicks - target) < Math.abs(previous.timeTicks - target)) {
        windows.set(slot, point)
      }
    }

    const fallback = new Map<number, { total: number; count: number }>()
    for (const sample of samples) {
      const minute = sample.timeTicks == null
        ? sample.minute - startMinute
        : (sample.timeTicks - startTick) / ticksPerMinute
      if (!(minute > 0 && minute <= endMinute - startMinute) || !Number.isFinite(sample.value)) continue
      const slot = Math.ceil(minute / barMinutes)
      if (windows.has(slot)) continue
      const bucket = fallback.get(slot) ?? { total: 0, count: 0 }
      bucket.total += Math.max(-1, Math.min(1, sample.value))
      bucket.count++
      fallback.set(slot, bucket)
    }

    for (let start = startMinute; start < endMinute && start <= currentMinute; start += barMinutes) {
      const slot = (start - startMinute) / barMinutes + 1
      const point = windows.get(slot)
      const bucket = fallback.get(slot)
      const value = point?.value ?? (bucket ? bucket.total / bucket.count : undefined)
      if (value == null) continue
      bars.push({
        ...point,
        startMinute: start,
        endMinute: start + barMinutes,
        minute: start + barMinutes / 2,
        value: Math.max(-1, Math.min(1, value)),
      })
    }
  }
  return bars
}

type GoalMarker = {
  id: string
  minute: number
  team: TeamSide
  titles: string[]
}

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function buildMomentumGoalMarkers(
  events: readonly MatchEvent[],
  players: readonly Pick<MatchPlayer, "id" | "team" | "name">[],
  goalLabel: string,
  periods: readonly MomentumPeriod[] | null,
): GoalMarker[] {
  const markers = new Map<string, GoalMarker>()
  for (const event of events) {
    if (event.type !== "goal" && event.type !== "own_goal") continue
    const player = players.find((candidate) => candidate.id === event.playerId)
    const eventTeam = event.team ?? player?.team
    if (!eventTeam) continue
    const team = event.type === "own_goal"
      ? eventTeam === "home" ? "away" : "home"
      : eventTeam

    // Only the bar chart pins goals to the end of a period. Elapsed ticks
    // distinguish first-half added time from the same minute after kick-off.
    const { tick } = event
    const period = periods?.findLast((p) => tick == null ? event.minute >= p.startMinute : tick >= p.startTick)
    const minute = period ? Math.min(event.minute, period.endMinute) : event.minute
    const seconds = period && tick != null
      ? period.startMinute * 60 + Math.floor((tick - period.startTick) / 4)
      : Math.round(Math.max(0, event.minute) * 60)
    const title = `${formatTime(seconds)} · ${goalLabel}${player ? ` · ${player.name}` : ""}`

    // Give co-located goals a single hover target so every scorer is reachable.
    const id = periods ? `${team}-${minute}` : event.id
    const marker = markers.get(id)
    if (marker) marker.titles.push(title)
    else markers.set(id, { id, minute, team, titles: [title] })
  }
  return [...markers.values()]
}

function buildMomentumPoints(points: MatchSnapshot["momentum"]): MomentumPoint[] {
  if (!points?.length) return []
  return points
    .filter((point) => Number.isFinite(point.value) && Number.isFinite(point.minute))
    .sort((left, right) => left.timeTicks - right.timeTicks)
    .map((point) => toMomentumPoint(point.minute, Math.max(-1, Math.min(1, point.value)), point))
}

function buildEstimatedMomentum(
  currentMinute: number,
  xgTimeline: MatchSnapshot["xgTimeline"],
  tacticalEvents: MatchSnapshot["tacticalEvents"],
  periods: readonly MomentumPeriod[] | null,
): MomentumPoint[] {
  const throughMinute = periods
    ? Math.min(currentMinute, periods.at(-1)?.endMinute ?? 90)
    : Math.ceil(Math.max(currentMinute, latestChartMinute(xgTimeline), latestChartMinute(tacticalEvents)))
  const raw = Array.from({ length: throughMinute + 1 }, () => 0)
  const xgByMinute = cumulativeXgByMinute(xgTimeline, throughMinute)

  for (let minute = 1; minute <= throughMinute; minute += 1) {
    const current = xgByMinute[minute]
    const previous = xgByMinute[minute - 1]
    raw[minute] += Math.max(0, current.home - previous.home) * 2.8
    raw[minute] -= Math.max(0, current.away - previous.away) * 2.8
  }

  for (const event of tacticalEvents) {
    if (event.minute < 0 || event.minute > throughMinute || (periods && !isPlayingTime(periods, event))) continue
    const direction = event.team === "home" ? 1 : -1
    raw[Math.floor(event.minute)] += direction * (eventWeights[event.metricId] ?? 0)
  }

  return raw.map((_, minute) => {
    let pressure = 0
    for (let lag = 0; lag < 5; lag += 1) {
      const sourceMinute = minute - lag
      if (sourceMinute < 0) break
      pressure += raw[sourceMinute] * (1 - lag * 0.16)
    }
    const value = Math.tanh(pressure / 1.35)
    return toMomentumPoint(minute, value)
  })
}

function cumulativeXgByMinute(points: readonly XgTimelinePoint[], throughMinute: number) {
  const sorted = [...points]
    .filter((point) => point.minute >= 0 && point.minute <= throughMinute)
    .sort((left, right) => left.minute - right.minute)
  const result: Array<{ home: number; away: number }> = []
  let home = 0
  let away = 0
  let pointIndex = 0

  for (let minute = 0; minute <= throughMinute; minute += 1) {
    while (pointIndex < sorted.length && sorted[pointIndex].minute <= minute) {
      home = sorted[pointIndex].home
      away = sorted[pointIndex].away
      pointIndex += 1
    }
    result.push({ home, away })
  }
  return result
}

function splitAtZeroCrossings(points: readonly MomentumPoint[]) {
  const result: MomentumPoint[] = []
  for (const point of points) {
    const previous = result.at(-1)
    if (previous && previous.value * point.value < 0) {
      const ratio = Math.abs(previous.value) / (Math.abs(previous.value) + Math.abs(point.value))
      result.push(toMomentumPoint(
        previous.minute + (point.minute - previous.minute) * ratio,
        0,
        {
          timeTicks: interpolateOptional(previous.timeTicks, point.timeTicks, ratio),
          homeWeight: interpolateOptional(previous.homeWeight, point.homeWeight, ratio),
          awayWeight: interpolateOptional(previous.awayWeight, point.awayWeight, ratio),
        },
      ))
    }
    result.push(point)
  }
  return result
}

function interpolateOptional(start: number | undefined, end: number | undefined, ratio: number) {
  if (start == null || end == null) return undefined
  return start + (end - start) * ratio
}

function sameMomentumProps(previous: MomentumProps, next: MomentumProps) {
  const left = previous.match
  const right = next.match
  return previous.reportMode === next.reportMode
    && left.home.name === right.home.name
    && left.home.color === right.home.color
    && left.away.name === right.away.name
    && left.away.color === right.away.color
    && left.pitchDimensions?.length === right.pitchDimensions?.length
    && left.pitchDimensions?.width === right.pitchDimensions?.width
    && left.clock.minute === right.clock.minute
    && left.period === right.period
    && left.matchPeriod === right.matchPeriod
    && left.momentumPeriods === right.momentumPeriods
    && left.momentum === right.momentum
    && left.rollingMomentum === right.rollingMomentum
    && left.xgTimeline === right.xgTimeline
    && left.tacticalEvents === right.tacticalEvents
    && left.events === right.events
    && samePlayerLabels(left.players, right.players)
}

function GoalMarkerLabel({
  reportMode = false,
  color,
  titles,
  side,
  viewBox,
}: {
  reportMode?: boolean
  color: string
  titles: string[]
  side: "top" | "bottom"
  viewBox?: unknown
}) {
  const point = viewBox && typeof viewBox === "object" && "x" in viewBox && "y" in viewBox
    ? viewBox as { x?: number; y?: number }
    : null
  if (point?.x == null || point.y == null) return null
  if (reportMode) {
    return (
      <ReportGoalMarker
        x={point.x - 8}
        y={point.y - 8}
        size={16}
        color={color}
        title={titles.join("\n")}
        count={titles.length}
      />
    )
  }

  return (
    <foreignObject
      x={point.x - 8}
      y={point.y - 8}
      width="16"
      height="16"
      style={{ overflow: "visible" }}
    >
      <HoverCard>
        <HoverCardTrigger
          render={(
            <button
              type="button"
              aria-label={titles.join(" · ")}
              className="relative flex size-4 cursor-help items-center justify-center rounded-full border bg-background shadow-sm outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring"
              style={{ borderColor: color }}
            />
          )}
        >
          <img src={goalIconUrl} alt="" aria-hidden="true" className="size-3" />
          {titles.length > 1 && (
            <span
              aria-hidden="true"
              className="absolute -right-1 -bottom-0.5 grid size-2.5 place-items-center rounded-full bg-foreground text-[9px] leading-none font-bold text-background"
            >
              {titles.length}
            </span>
          )}
        </HoverCardTrigger>
        <HoverCardContent
          side={side}
          sideOffset={6}
          className="w-auto max-w-72 whitespace-pre-line px-2.5 py-1.5 font-medium"
        >
          {titles.join("\n")}
        </HoverCardContent>
      </HoverCard>
    </foreignObject>
  )
}

function toMomentumPoint(
  minute: number,
  value: number,
  source?: Pick<MomentumPoint, "timeTicks" | "homeWeight" | "awayWeight">,
): MomentumPoint {
  return {
    minute,
    value,
    positive: value >= 0 ? value : null,
    negative: value <= 0 ? value : null,
    timeTicks: source?.timeTicks,
    homeWeight: source?.homeWeight,
    awayWeight: source?.awayWeight,
  }
}

type MomentumTooltipDetailsProps = {
  active?: boolean
  payload?: Array<{ payload?: MomentumPoint | MomentumBar }>
  homeColor: string
  awayColor: string
  fallback: string
}

function MomentumTooltipDetails({
  active,
  payload,
  homeColor,
  awayColor,
  fallback,
}: MomentumTooltipDetailsProps) {
  const point = payload?.find((entry) => entry.payload)?.payload
  if (!active || !point) return null
  const label = momentumTooltipLabel(point, fallback)

  return (
    <div className="pointer-events-none grid min-w-24 place-items-center content-center gap-1 rounded-lg border border-border/50 bg-background/60 px-2.5 py-2 text-xs shadow-xl backdrop-blur-sm">
      <div className="flex items-center justify-center gap-4">
        <span className="font-medium tabular-nums text-foreground">{label}</span>
        <span
          className="font-mono font-semibold tabular-nums"
          style={{ color: point.value >= 0 ? homeColor : awayColor }}
        >
          {formatTooltipValue(point.value)}
        </span>
      </div>
      <div className="flex items-center justify-center gap-1.5 font-mono tabular-nums">
        {point.homeWeight != null && point.awayWeight != null ? (
          <>
            <span style={{ color: homeColor }}>{formatTooltipValue(point.homeWeight)}</span>
            <span className="text-muted-foreground">–</span>
            <span style={{ color: awayColor }}>{formatTooltipValue(point.awayWeight)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </div>
    </div>
  )
}

function formatTooltipValue(value: number) {
  const rounded = Math.abs(value) < 0.005 ? 0 : Number(value.toFixed(2))
  return String(rounded)
}

function momentumTooltipLabel(payload: MomentumPoint | MomentumBar, fallback: string) {
  if ("startMinute" in payload && "endMinute" in payload) {
    return `${formatTooltipMinute(payload.startMinute)}-${formatTooltipMinute(payload.endMinute)}`
  }
  if (payload.timeTicks != null) return formatMomentumTick(payload.timeTicks)
  if (Number.isFinite(payload.minute)) return formatTooltipMinute(payload.minute)
  return fallback
}

function formatMomentumTick(ticks: number) {
  return formatTooltipMinute(Math.floor(Math.max(0, ticks) / 4) / 60)
}

function formatTooltipMinute(minute: number) {
  return `${Math.floor(Math.max(0, minute))}′`
}
