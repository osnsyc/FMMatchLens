import { memo, useMemo } from "react"
import { useTranslation } from "react-i18next"
import {
  CartesianGrid,
  ComposedChart,
  Label,
  Line,
  ReferenceDot,
  XAxis,
  YAxis,
} from "recharts"
import { useStoredChoice } from "@/hooks/useStoredPreference"

import {
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { NativeTabs } from "@/components/ui/tabs"
import { XgMap } from "@/components/XgMap"
import { samePlayerLabels } from "@/lib/matchRenderEquality"
import { buildXgChartTimeline, latestChartMinute, matchChartAxis } from "@/lib/matchChartTimeline"
import type {
  MatchSnapshot,
  TeamSide,
  XgTimelinePoint,
} from "@/types/match"
import { useTheme } from "@/components/theme-provider"
import { goalIconUrl } from "@/lib/goalIcon"
import { ReportGoalMarker } from "@/features/match-report/ReportGoalMarker"

type XgTimelineProps = {
  reportMode?: boolean
  match: MatchSnapshot
}

type XgViewMode = "timeline" | "map"

type GoalMarker = {
  id: string
  minute: number
  team: TeamSide
  xg: number
  scorer: string | undefined
  assistants: string[]
}

export const XgTimeline = memo(function XgTimeline({
  reportMode = false,
  match,
}: XgTimelineProps) {
  const { t } = useTranslation()
  const { settings } = useTheme()
  const [mode, setMode] = useStoredChoice<XgViewMode>(
    "xg.mode",
    "timeline",
    ["timeline", "map"],
  )
  const colorblind = settings.colorVision === "colorblind"
  const lineWidth = settings.contrast === "high" ? 3 : 2

  const homeColor =
    match.home.color ?? "var(--team-home-fallback)"

  const awayColor =
    match.away.color ?? "var(--team-away-fallback)"

  const timeline = useMemo(
    () => mode === "timeline" ? buildXgChartTimeline(
      match.xgTimeline,
      match.clock.minute,
      match.home.stats.xg,
      match.away.stats.xg
    ) : [],
    [match.away.stats.xg, match.clock.minute, match.home.stats.xg, match.xgTimeline, mode]
  )

  const goalMarkers = useMemo(
    () =>
      timeline.length ? buildGoalMarkers(match.events, match.players, timeline) : [],
    [match.events, match.players, timeline]
  )
  const { end: domainEnd, ticks: xTicks } = useMemo(
    () => matchChartAxis(Math.max(timeline.at(-1)?.minute ?? 0, latestChartMinute(goalMarkers))),
    [goalMarkers, timeline],
  )

  const chartConfig = {
    home: {
      label: match.home.name,
      color: homeColor,
    },
    away: {
      label: match.away.name,
      color: awayColor,
    },
  } satisfies ChartConfig

  const yMax = useMemo(() => {
    let maxXg = Math.max(match.home.stats.xg, match.away.stats.xg)
    for (const point of timeline) maxXg = Math.max(maxXg, point.home, point.away)
    // Keep 20% headroom so goal markers stay inside the plotting area.
    return Math.max(0.5, Math.ceil(maxXg * 1.2 * 10) / 10)
  }, [match.away.stats.xg, match.home.stats.xg, timeline])

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Header */}
      <CardHeader className="flex shrink-0 flex-row items-center gap-3 px-4 py-2">
        <CardTitle className="shrink-0 text-sm font-semibold @max-[220px]/card-header:hidden">
          {t("stats.expectedGoals")}
        </CardTitle>

        <NativeTabs
          items={[
            { id: "timeline", label: t("xg.timeline"), content: null },
            { id: "map", label: t("xg.map"), content: null },
          ]}
          value={mode}
          onValueChange={(value) => setMode(value as XgViewMode)}
          renderContent={false}
          className="ml-auto w-auto min-w-28 max-w-40 flex-1"
        />
      </CardHeader>

      {/* Chart / xG map */}
      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        {mode === "map" ? (
          <XgMap match={match} homeColor={homeColor} awayColor={awayColor} />
        ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div className={`xg-score-summary pointer-events-none absolute top-2 z-10 flex items-center gap-2 ${reportMode ? "left-[52px]" : "left-10"}`}>
            <span
              data-team="home"
              className="team-line-key text-sm leading-none font-semibold tabular-nums"
              style={{ color: homeColor }}
            >
              {match.home.stats.xg.toFixed(2)}
            </span>
            <span className="text-[10px] text-muted-foreground/40">/</span>
            <span
              data-team="away"
              className="team-line-key text-sm leading-none font-semibold tabular-nums"
              style={{ color: awayColor }}
            >
              {match.away.stats.xg.toFixed(2)}
            </span>
          </div>
          <ChartContainer
            config={chartConfig}
            className={`aspect-auto min-h-0 min-w-0 flex-1 overflow-hidden pb-3 pt-0 ${reportMode ? "px-6" : "px-3"}`}
          >
            <ComposedChart
            data={timeline}
            margin={{
              top: 4,
              right: 12,
              bottom: 4,
              left: 0,
            }}
          >
            <CartesianGrid
              stroke="var(--viz-grid)"
              strokeDasharray="3 3"
              vertical={false}
            />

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
              tickFormatter={(value) =>
                `${value}'`
              }
            />

            <YAxis
              type="number"
              domain={[0, yMax]}
              allowDataOverflow
              tickLine={false}
              axisLine={false}
              tickFormatter={(value) => Number(value).toFixed(1)}
              width={28}
            />

            <ChartTooltip
              cursor={false}
              content={(
                <XgTimelineTooltip
                  homeColor={homeColor}
                  awayColor={awayColor}
                  fallback={t("stats.expectedGoals")}
                />
              )}
            />

            <Line
              dataKey="home"
              type="stepAfter"
              stroke="var(--color-home)"
              strokeWidth={lineWidth}
              dot={false}
              activeDot={{
                r: 3,
              }}
              isAnimationActive={false}
            />

            <Line
              dataKey="away"
              type="stepAfter"
              stroke="var(--color-away)"
              strokeWidth={lineWidth}
              strokeDasharray={colorblind ? "7 4" : undefined}
              dot={false}
              activeDot={{
                r: 3,
              }}
              isAnimationActive={false}
            />

            {goalMarkers.map(
              (marker) => (
                <ReferenceDot
                  key={marker.id}
                  x={marker.minute}
                  y={marker.xg}
                  r={1}
                  fill="transparent"
                  stroke="transparent"
                  ifOverflow="visible"
                >
                  <Label
                    content={
                      <GoalMarkerLabel
                        reportMode={reportMode}
                        color={
                          marker.team ===
                          "home"
                            ? homeColor
                            : awayColor
                        }
                        title={[
                          `${marker.minute}'`,
                          marker.scorer ? `${t("squad.goal")} · ${marker.scorer}` : t("squad.goal"),
                          ...marker.assistants.map((name) => `${t("squad.assist")} · ${name}`),
                        ].join("\n")}
                      />
                    }
                  />
                </ReferenceDot>
              )
            )}
            </ComposedChart>
          </ChartContainer>
        </div>
        )}
      </CardContent>
    </section>
  )
}, sameXgTimelineProps)

type XgTimelineTooltipProps = {
  active?: boolean
  payload?: Array<{ payload?: XgTimelinePoint }>
  homeColor: string
  awayColor: string
  fallback: string
}

function XgTimelineTooltip({
  active,
  payload,
  homeColor,
  awayColor,
  fallback,
}: XgTimelineTooltipProps) {
  const point = payload?.find((entry) => entry.payload)?.payload
  if (!active || !point) return null

  return (
    <div className="pointer-events-none grid min-w-24 place-items-center content-center gap-1 rounded-lg border border-border/50 bg-background/60 px-2.5 py-2 text-xs shadow-xl backdrop-blur-sm">
      <div className="font-medium tabular-nums text-foreground">
        {Number.isFinite(point.minute) ? formatTooltipMinute(point.minute) : fallback}
      </div>
      <div className="flex items-center justify-center gap-1.5 font-mono font-semibold tabular-nums">
        <span style={{ color: homeColor }}>{formatTooltipValue(point.home)}</span>
        <span className="text-muted-foreground">–</span>
        <span style={{ color: awayColor }}>{formatTooltipValue(point.away)}</span>
      </div>
    </div>
  )
}

function formatTooltipValue(value: number) {
  const rounded = Math.abs(value) < 0.005 ? 0 : Number(value.toFixed(2))
  return String(rounded)
}

function formatTooltipMinute(minute: number) {
  return `${Math.floor(Math.max(0, minute))}′`
}

function GoalMarkerLabel({
  reportMode = false,
  color,
  title,
  viewBox,
}: {
  reportMode?: boolean
  color: string
  title: string
  viewBox?: unknown
}) {
  const point =
    viewBox &&
    typeof viewBox === "object" &&
    "x" in viewBox &&
    "y" in viewBox
      ? (viewBox as {
          x?: number
          y?: number
        })
      : null

  if (
    point?.x == null ||
    point.y == null
  ) {
    return null
  }

  if (reportMode) return <ReportGoalMarker x={point.x - 7} y={point.y - 17} size={14} color={color} title={title} />
  return (
    <foreignObject
      x={point.x - 7}
      y={point.y - 17}
      width="14"
      height="14"
      style={{ overflow: "visible" }}
    >
      <HoverCard>
        <HoverCardTrigger
          render={(
            <button
              type="button"
              aria-label={title.replaceAll("\n", " · ")}
              className="flex size-3.5 cursor-pointer items-center justify-center rounded-full border bg-background shadow-sm outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring"
              style={{ borderColor: color }}
            />
          )}
        >
          <img
            src={goalIconUrl}
            alt=""
            aria-hidden="true"
            className="size-2.5"
          />
        </HoverCardTrigger>
        <HoverCardContent
          side="top"
          sideOffset={6}
          className="w-auto max-w-72 whitespace-pre-line px-2.5 py-1.5 font-medium"
        >
          {title}
        </HoverCardContent>
      </HoverCard>
    </foreignObject>
  )
}

function buildGoalMarkers(
  events: MatchSnapshot["events"],
  players: MatchSnapshot["players"],
  points: XgTimelinePoint[]
) {
  return events
    .filter(
      (event) =>
        event.type === "goal"
    )
    .map((event) => {
      const team =
        event.team ??
        players.find(
          (player) =>
            player.id ===
            event.playerId
        )?.team

      if (!team) {
        return null
      }

      return {
        id: event.id,
        minute: event.minute,
        team,
        scorer: players.find((player) => player.id === event.playerId)?.name,
        assistants: events
          .filter((candidate) =>
            candidate.type === "assist_candidate" &&
            candidate.minute === event.minute &&
            candidate.team === team
          )
          .map((candidate) => players.find((player) => player.id === candidate.playerId)?.name)
          .filter((name): name is string => Boolean(name)),
        xg: xgAtMinute(
          points,
          event.minute,
          team
        ),
      }
    })
    .filter(
      (
        marker
      ): marker is GoalMarker =>
        marker != null
    )
}

function sameXgTimelineProps(previous: XgTimelineProps, next: XgTimelineProps) {
  const left = previous.match
  const right = next.match
  return previous.reportMode === next.reportMode && left.home.name === right.home.name
    && left.home.color === right.home.color
    && left.home.stats.xg === right.home.stats.xg
    && left.away.name === right.away.name
    && left.away.color === right.away.color
    && left.away.stats.xg === right.away.stats.xg
    && left.clock.minute === right.clock.minute
    && left.xgTimeline === right.xgTimeline
    && left.xgShots === right.xgShots
    && left.events === right.events
    && left.pitchDimensions?.length === right.pitchDimensions?.length
    && left.pitchDimensions?.width === right.pitchDimensions?.width
    && samePlayerLabels(left.players, right.players)
}

function xgAtMinute(
  points: readonly XgTimelinePoint[],
  minute: number,
  team: TeamSide
) {
  // The chart timeline is already sorted by minute.
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index].minute <= minute) return points[index][team]
  }
  return points[0]?.[team] ?? 0
}
