import {
  useStoredChoice,
  useStoredPreference,
} from "@/hooks/useStoredPreference"
import { parseMetricSelection } from "@/lib/preferences"
import { tacticalPresetCycleEventName } from "@/lib/appShortcuts"
import type { LiveMotionSource, LiveMotionStatus } from "@/api/liveMotionSource"
import type {
  ReplayMotionSource,
  ReplayMotionStatus,
} from "@/api/replay/replayMotionSource"
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
} from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import {
  ArrowUp01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ChartRelationshipIcon,
  Clock01Icon,
  LiveStreaming01Icon,
  Progress02Icon,
  Progress03Icon,
  Progress04Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  ContextMenuGroup,
  ContextMenuItem,
} from "@/components/ui/context-menu"
import { HoverCardHint } from "@/components/ui/hover-card"
import { MultiStateButton } from "@/components/ui/multi-state-button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarGroup,
  MenubarItem,
  MenubarLabel,
  MenubarMenu,
  MenubarSeparator,
  MenubarTrigger,
} from "@/components/ui/menubar"
import { PixiTactical } from "@/components/tactical/PixiTactical"
import {
  DEFAULT_PITCH_TEXTURE_PATTERN,
  pitchTexturePatterns,
} from "@/components/tactical/shared/core/pitchTexture"
import {
  TACTICAL_EVENT_OVERSCAN_PX,
  type TacticalHit,
} from "@/components/tactical/PixiTacticalRenderer"
import { PitchGoals } from "@/components/pitch/PitchGoals"
import { PitchMarkings } from "@/components/pitch/PitchMarkings"
import {
  emitExploreTourInteraction,
  exploreTourTacticalMetricsEventName,
} from "@/features/explore-tour/exploreTourEvents"
import { resolvePitchDimensions } from "@/components/pitch/pitchGeometry"
import { samePlayerLabels } from "@/lib/matchRenderEquality"
import {
  buildShotChains,
  buildTacticalScene,
  groups,
  initialSelectedMetrics,
  metricById,
  metrics,
  timelineWindow,
  TIMELINE_VISIBLE_ROWS,
  type DataMetric,
  type MarkerDecoration,
  type MarkerVariant,
  type Shape,
  type ShotChain,
  type TacticalRenderPoint,
} from "@/components/tactical/tacticalScene"
import type {
  MatchPlayer,
  MatchSnapshot,
  TacticalEventFilterMode,
  TacticalEventPoint,
} from "@/types/match"
import { useTheme } from "@/components/theme-provider"
import { cssVizTokens } from "@/theme/vizTokens"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import {
  buildDribblePlayback,
  DRIBBLE_PLAYBACK_SEARCH_RADIUS_TICKS,
} from "@/components/tactical/playback/builders/dribblePlayback"
import {
  buildEventPlayback,
  singleEventPlaybackTickRange,
} from "@/components/tactical/playback/builders/eventPlayback"
import {
  buildShotChainPlayback,
  isShotChainPlaybackTrigger,
  SHOT_CHAIN_PLAYBACK_PADDING_TICKS,
  shotChainPlaybackTickRange,
} from "@/components/tactical/playback/builders/shotChainPlayback"
import { useTacticalPlayback } from "@/components/tactical/playback/hooks/useTacticalPlayback"
import type {
  PlaybackText,
  TacticalPlayback,
} from "@/components/tactical/playback/core/types"
import {
  eventCompletionTick,
  playbackEventNeighbors,
} from "@/components/tactical/playback/core/playbackRange"
import {
  needsDisplayRotation,
  withPlaybackContext,
  buildPlaybackFrames,
} from "@/components/tactical/playback/core/frameProjector"

type TacticalBoardProps = {
  liveMotionSource?: LiveMotionSource
  replayMotionSource?: ReplayMotionSource
  isLiveSource?: boolean
  isPanelActive?: boolean
  match: MatchSnapshot
  loadTickFrames: (
    fromTick: number,
    toTick: number,
    signal: AbortSignal
  ) => Promise<readonly RealtimeFrame[]>
  isFocusMode: boolean
  eventFilterMode: TacticalEventFilterMode
  selectedPlayerIds: ReadonlySet<number>
  onEventFilterModeChange: (mode: TacticalEventFilterMode) => void
}

type HoveredTacticalPoint = {
  point: TacticalRenderPoint
  clientX: number
  clientY: number
}

const emptyShotChains: readonly ShotChain[] = []
const playbackControlClassName =
  "inline-flex aspect-square h-auto min-h-0 w-full min-w-0 items-center justify-center overflow-hidden rounded-[var(--radius-control)] border p-0 shadow-sm outline-none disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
const idlePlaybackSnapshot = {
  tick: 0,
  playing: false,
  speed: 1,
  buffering: false,
  activeEventIds: [] as readonly string[],
}
const subscribeIdlePlayback = () => () => {}
const getIdlePlaybackSnapshot = () => idlePlaybackSnapshot
const allTimelineMetrics = Object.fromEntries(
  metrics.map((metric) => [metric.id, true])
)
const emptyPassPressure = new Map<number, boolean>()

function passPressureForMatch(match: MatchSnapshot) {
  return typeof match.pressureStats === "object" ? match.pressureStats.passPressure : emptyPassPressure
}

const pressureBadgeColor = {
  P: "border-status-negative/35 bg-status-negative/10 text-status-negative",
  S: "border-status-positive/35 bg-status-positive/10 text-status-positive",
}
const metricPresetIds = ["1", "2", "3"] as const
const metricPresetIcons = {
  "1": Progress02Icon,
  "2": Progress03Icon,
  "3": Progress04Icon,
}
type MetricPresetId = (typeof metricPresetIds)[number]
type MetricPresets = Partial<Record<MetricPresetId, Record<string, boolean>>>

function parseMetricPresets(value: unknown): MetricPresets {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}

  const saved = value as Record<string, unknown>
  const presets: MetricPresets = {}
  for (const id of metricPresetIds) {
    if (Object.hasOwn(saved, id)) {
      presets[id] = parseMetricSelection(saved[id], initialSelectedMetrics)
    }
  }
  return presets
}

export const TacticalBoard = memo(function TacticalBoard({
  liveMotionSource,
  replayMotionSource,
  isLiveSource = false,
  isPanelActive = true,
  match,
  loadTickFrames,
  isFocusMode,
  eventFilterMode,
  selectedPlayerIds,
  onEventFilterModeChange,
}: TacticalBoardProps) {
  const { t } = useTranslation()
  const pitchDimensions = resolvePitchDimensions(match.pitchDimensions)
  const pitchStyle = {
    "--pitch-aspect-ratio": pitchDimensions.length / pitchDimensions.width,
    "--tactical-pitch-gutter": `${TACTICAL_EVENT_OVERSCAN_PX}px`,
  } as CSSProperties
  const { settings, resolvedScheme } = useTheme()
  const [mode, setMode] = useStoredChoice<"events" | "liveMotion">(
    "tactical.mode",
    "events",
    ["events", "liveMotion"]
  )
  const [liveStatus, setLiveStatus] = useState<
    LiveMotionStatus | ReplayMotionStatus
  >("buffering")
  const motionAvailable = isLiveSource || replayMotionSource != null
  const liveMode = mode === "liveMotion" && motionAvailable
  const [pressureCountdownEnabled, setPressureCountdownEnabled] = useState(false)
  const [pitchControlEnabled, setPitchControlEnabled] = useState(false)
  const [convexHullEnabled, setConvexHullEnabled] = useState(false)
  const [ballRenderEnabled, setBallRenderEnabled] = useState(false)
  const [showNumbers, setShowNumbers] = useState(true)
  const [pitchTextureEnabled, setPitchTextureEnabled] = useStoredPreference(
    "tactical.showPitchTexture",
    false,
    (value) => value === true
  )
  const [pitchTexturePattern, setPitchTexturePattern] = useStoredChoice(
    "tactical.pitchTexture",
    DEFAULT_PITCH_TEXTURE_PATTERN,
    pitchTexturePatterns
  )
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null)
  const [selectedMetrics, setSelectedMetrics] = useStoredPreference(
    "tactical.metrics",
    initialSelectedMetrics,
    (value) => parseMetricSelection(value, initialSelectedMetrics)
  )
  const [metricPresetId, setMetricPresetId] = useStoredChoice<MetricPresetId>(
    "tactical.metricPreset",
    metricPresetIds[0],
    metricPresetIds
  )
  const [metricPresets, setMetricPresets] = useStoredPreference<MetricPresets>(
    "tactical.metricPresets",
    {},
    parseMetricPresets
  )
  const [hovered, setHovered] = useState<HoveredTacticalPoint | null>(null)
  const {
    playback: tacticalPlayback,
    startPlayback,
    clearPlayback,
  } = useTacticalPlayback(loadTickFrames)
  const savedMetricSelection = metricPresets[metricPresetId] ?? initialSelectedMetrics
  const hasUnsavedMetrics = metrics.some(
    ({ id }) => selectedMetrics[id] !== savedMetricSelection[id]
  )
  const metricPresetLabel = t("dataMap.metricPresets.label", { number: metricPresetId })
  const metricPresetHint = hasUnsavedMetrics
    ? t("dataMap.metricPresets.unsaved", { preset: metricPresetLabel })
    : metricPresetLabel
  const eventsLabel = t("dataMap.liveMotion.backToEvents")
  const liveLabel = t("dataMap.liveMotion.enable")
  const currentModeLabel = liveMode ? liveLabel : eventsLabel

  const applyMetricPreset = useCallback((selection: Record<string, boolean>) => {
    setSelectedMetrics(selection)
    setSelectedShotId(null)
    setHovered(null)
    clearPlayback()
  }, [clearPlayback, setSelectedMetrics])

  const selectMetricPreset = useCallback((id: MetricPresetId) => {
    setMetricPresetId(id)
    applyMetricPreset(metricPresets[id] ?? initialSelectedMetrics)
  }, [applyMetricPreset, metricPresets, setMetricPresetId])

  useEffect(() => {
    const cycleMetricPreset = () => {
      const nextIndex = (metricPresetIds.indexOf(metricPresetId) + 1) % metricPresetIds.length
      selectMetricPreset(metricPresetIds[nextIndex])
    }
    window.addEventListener(tacticalPresetCycleEventName, cycleMetricPreset)
    return () => window.removeEventListener(tacticalPresetCycleEventName, cycleMetricPreset)
  }, [metricPresetId, selectMetricPreset])

  useEffect(() => {
    const selectTourMetricGroup = (event: Event) => {
      const group = (event as CustomEvent<{ group: "shots" | "distribution" }>)
        .detail.group
      setSelectedMetrics(
        Object.fromEntries(
          metrics.map((metric) => [metric.id, metric.group === group])
        )
      )
      setSelectedShotId(null)
      clearPlayback()
    }
    window.addEventListener(
      exploreTourTacticalMetricsEventName,
      selectTourMetricGroup
    )
    return () =>
      window.removeEventListener(
        exploreTourTacticalMetricsEventName,
        selectTourMetricGroup
      )
  }, [clearPlayback, setSelectedMetrics])

  useEffect(() => {
    if (!isPanelActive || liveMode) clearPlayback()
  }, [isPanelActive, liveMode, clearPlayback])

  const groupLabel = (group: (typeof groups)[number]) =>
    t(`dataMap.groups.${group.id}`, { defaultValue: group.label })
  const metricLabel = useCallback(
    (metric: DataMetric) =>
      t(`dataMap.events.${metric.id}`, { defaultValue: metric.label }),
    [t]
  )
  const resolvePlaybackText = useCallback(
    (text: PlaybackText) =>
      t(text.key, { defaultValue: text.defaultValue, ...text.values }),
    [t]
  )

  const selectedMetricList = useMemo(
    () => metrics.filter((metric) => selectedMetrics[metric.id]),
    [selectedMetrics]
  )
  const selectedMetricGroups = useMemo(
    () =>
      groups
        .map((group) => ({
          group,
          metrics: selectedMetricList.filter(
            (metric) => metric.group === group.id
          ),
        }))
        .filter(({ metrics: groupMetrics }) => groupMetrics.length > 0),
    [selectedMetricList]
  )
  const filteredTacticalEvents = useMemo(() => {
    if (liveMode || !isPanelActive) return []
    if (eventFilterMode === "all") return match.tacticalEvents
    if (eventFilterMode === "individual") {
      return match.tacticalEvents.filter((event) =>
        selectedPlayerIds.has(event.playerId)
      )
    }
    return match.tacticalEvents.filter(
      (event) => event.team === eventFilterMode
    )
  }, [
    eventFilterMode,
    match.tacticalEvents,
    selectedPlayerIds,
    liveMode,
    isPanelActive,
  ])
  const scene = useMemo(
    () =>
      buildTacticalScene(
        liveMode || !isPanelActive ? [] : filteredTacticalEvents,
        selectedMetrics
      ),
    [filteredTacticalEvents, selectedMetrics, liveMode, isPanelActive]
  )
  const playerById = useMemo(
    () => new Map(match.players.map((player) => [player.id, player])),
    [match.players]
  )
  const activeSelectedShotId = useMemo(
    () =>
      selectedShotId != null &&
      scene.points.some((point) => point.id === selectedShotId)
        ? selectedShotId
        : null,
    [scene, selectedShotId]
  )
  const visibleShotChains = useMemo(
    () =>
      activeSelectedShotId == null
        ? emptyShotChains
        : buildShotChains(
            filteredTacticalEvents,
            selectedMetrics,
            activeSelectedShotId
          ),
    [activeSelectedShotId, filteredTacticalEvents, selectedMetrics]
  )
  const selectDribble = useCallback(
    (event: TacticalEventPoint) => {
      startPlayback({
        id: event.id,
        fromTick: Math.max(
          0,
          event.tick - DRIBBLE_PLAYBACK_SEARCH_RADIUS_TICKS
        ),
        toTick:
          eventCompletionTick(event) + DRIBBLE_PLAYBACK_SEARCH_RADIUS_TICKS,
        build: (frames) =>
          withPlaybackContext(
            buildDribblePlayback(event, frames, playerById),
            match.tacticalEvents
          ),
        project: (frames) =>
          buildPlaybackFrames(
            frames,
            0,
            frames.length - 1,
            playerById,
            needsDisplayRotation(event)
          ),
      })
    },
    [match.tacticalEvents, playerById, startPlayback]
  )
  const selectEvent = useCallback(
    (event: TacticalEventPoint) => {
      const range = singleEventPlaybackTickRange(event)
      startPlayback({
        id: event.id,
        fromTick: range.startTick,
        toTick: range.endTick,
        build: (frames) =>
          withPlaybackContext(
            buildEventPlayback(event, frames, playerById),
            match.tacticalEvents
          ),
        project: (frames) =>
          buildPlaybackFrames(
            frames,
            0,
            frames.length - 1,
            playerById,
            needsDisplayRotation(event)
          ),
      })
    },
    [match.tacticalEvents, playerById, startPlayback]
  )
  const selectShotChain = useCallback(
    (chain: ShotChain) => {
      if (!chain.events.length) return
      const range = shotChainPlaybackTickRange(chain)
      startPlayback({
        id: chain.id,
        fromTick: Math.max(
          0,
          range.startTick - SHOT_CHAIN_PLAYBACK_PADDING_TICKS
        ),
        toTick: range.endTick + SHOT_CHAIN_PLAYBACK_PADDING_TICKS,
        build: (frames) =>
          withPlaybackContext(
            buildShotChainPlayback(chain, frames, playerById),
            match.tacticalEvents
          ),
        project: (frames) =>
          buildPlaybackFrames(
            frames,
            0,
            frames.length - 1,
            playerById,
            needsDisplayRotation(chain.events[0])
          ),
      })
    },
    [match.tacticalEvents, playerById, startPlayback]
  )
  const appearance = useMemo(
    () => ({
      homeColor: match.home.color ?? "var(--team-home-fallback)",
      awayColor: match.away.color ?? "var(--team-away-fallback)",
      homeGoalkeeperColor:
        match.home.colorSource?.goalkeeperShirtBackgroundColor,
      awayGoalkeeperColor:
        match.away.colorSource?.goalkeeperShirtBackgroundColor,
      showNumbers,
      tokens: cssVizTokens(
        settings.presetId,
        resolvedScheme,
        settings.colorVision,
        settings.contrast
      ),
    }),
    [
      match.away.color,
      match.away.colorSource?.goalkeeperShirtBackgroundColor,
      match.home.color,
      match.home.colorSource?.goalkeeperShirtBackgroundColor,
      resolvedScheme,
      settings.contrast,
      settings.colorVision,
      settings.presetId,
      showNumbers,
    ]
  )

  const toggleMetric = (metric: DataMetric) => {
    setSelectedMetrics((current) => ({
      ...current,
      [metric.id]: !current[metric.id],
    }))
  }
  const setGroupSelected = (groupMetrics: DataMetric[], selected: boolean) => {
    setSelectedMetrics((current) => ({
      ...current,
      ...Object.fromEntries(
        groupMetrics.map((metric) => [metric.id, selected])
      ),
    }))
  }
  const invertGroup = (groupMetrics: DataMetric[]) => {
    setSelectedMetrics((current) => ({
      ...current,
      ...Object.fromEntries(
        groupMetrics.map((metric) => [metric.id, !current[metric.id]])
      ),
    }))
  }

  function changeMode(nextMode: "events" | "liveMotion") {
    if (nextMode === mode) return
    clearPlayback()
    setSelectedShotId(null)
    setHovered(null)
    setMode(nextMode)
  }

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden">
      <CardHeader className="tactical-header-controls flex shrink-0 flex-row items-center gap-2 px-4 py-2">
        <CardTitle className="shrink-0 text-sm font-semibold @max-[420px]/card-header:hidden">
          {t("panels.dataMap")}
        </CardTitle>

        <HoverCardHint content={currentModeLabel}>
          <MultiStateButton<"events" | "liveMotion">
            value={liveMode ? "liveMotion" : "events"}
            variant="control"
            size="icon-sm"
            disabled={!motionAvailable}
            showLabel={false}
            aria-label={currentModeLabel}
            onValueChange={changeMode}
            states={[
              {
                value: "events",
                label: eventsLabel,
                icon: <HugeiconsIcon icon={ChartRelationshipIcon} className="size-4" aria-hidden="true" />,
              },
              {
                value: "liveMotion",
                label: liveLabel,
                icon: <HugeiconsIcon icon={LiveStreaming01Icon} className="size-4" aria-hidden="true" />,
              },
            ]}
          />
        </HoverCardHint>
        {!liveMode && (
          <HoverCardHint content={metricPresetHint}>
            <MultiStateButton
              value={metricPresetId}
              onValueChange={selectMetricPreset}
              variant="control"
              size="icon-sm"
              className="relative"
              showLabel={false}
              aria-label={metricPresetHint}
              states={metricPresetIds.map((id) => ({
                value: id,
                label: t("dataMap.metricPresets.label", { number: id }),
                icon: (
                  <>
                    <HugeiconsIcon icon={metricPresetIcons[id]} className="size-4" aria-hidden="true" />
                    {hasUnsavedMetrics && id === metricPresetId && (
                      <span aria-hidden="true" className="absolute top-0.5 left-0.5 text-[9px] leading-none text-primary">*</span>
                    )}
                  </>
                ),
              }))}
              contextMenuClassName="min-w-28"
              contextMenuContent={
                <ContextMenuGroup>
                  <ContextMenuItem onClick={() => {
                    setMetricPresets((current) => ({ ...current, [metricPresetId]: selectedMetrics }))
                  }}>
                    {t("dataMap.metricPresets.save")}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => {
                    setMetricPresets((current) => ({ ...current, [metricPresetId]: undefined }))
                    applyMetricPreset(initialSelectedMetrics)
                  }}>
                    {t("dataMap.metricPresets.reset")}
                  </ContextMenuItem>
                </ContextMenuGroup>
              }
            />
          </HoverCardHint>
        )}
        {liveMode && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Button
              type="button"
              variant="control"
              size="sm"
              aria-pressed={pitchControlEnabled}
              className="shrink-0 px-1.5 text-[10px]"
              onClick={() => setPitchControlEnabled((current) => !current)}
            >
              {t("dataMap.pitchControl.label")}
            </Button>
            <Button
              type="button"
              variant="control"
              size="sm"
              aria-pressed={convexHullEnabled}
              className="shrink-0 px-1.5 text-[10px]"
              onClick={() => setConvexHullEnabled((current) => !current)}
            >
              {t("dataMap.convexHull.label")}
            </Button>
            <Button
              type="button"
              variant="control"
              size="sm"
              aria-pressed={pressureCountdownEnabled}
              className="shrink-0 px-1.5 text-[10px]"
              onClick={() => setPressureCountdownEnabled((current) => !current)}
            >
              {t("dataMap.pressureCountdown.label")}
            </Button>
            <div className="flex items-center gap-2">
              <span role="status" className="text-[10px] text-muted-foreground">
                {t(`dataMap.liveMotion.status.${liveStatus}`)}
              </span>
              <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
                {t("timeline.experimentalBadge")}
              </Badge>
            </div>
          </div>
        )}
        {isFocusMode && !liveMode && (
          <MultiStateButton
            data-tour="tactical-event-filter"
            data-tour-state={eventFilterMode}
            value={eventFilterMode}
            onValueChange={(value) => {
              onEventFilterModeChange(value)
              emitExploreTourInteraction({
                id: "tactical-filter-change",
                value,
              })
            }}
            variant="outline"
            size="sm"
            className="min-w-14 px-2 text-[10px]"
            aria-label={t("dataMap.eventFilter")}
            contextMenuClassName="min-w-28"
            states={(["all", "home", "away", "individual"] as const).map(
              (value) => ({
                value,
                label: t(`dataMap.filters.${value}`),
              })
            )}
          />
        )}

        {!liveMode && (
          <Menubar
            className="ml-auto h-6 min-w-0 flex-1 shadow-none"
            style={{ boxShadow: "none" }}
          >
            {groups.map((group) => {
              const groupMetrics = metrics.filter(
                (metric) => metric.group === group.id
              )
              const enabledCount = groupMetrics.filter(
                (metric) => selectedMetrics[metric.id]
              ).length
              return (
                <MenubarMenu key={group.id}>
                  <MenubarTrigger className="h-5 min-w-0 flex-1 justify-center gap-1 px-1.5 text-[10px]">
                    <MarkerGlyph
                      shape={group.shape}
                      variant="solid"
                      color="var(--primary)"
                      size={15}
                    />
                    <span className="truncate">{groupLabel(group)}</span>
                    <span className="text-[9px] text-muted-foreground tabular-nums">
                      {enabledCount}/{groupMetrics.length}
                    </span>
                  </MenubarTrigger>
                  <MenubarContent
                    className="z-[100] min-w-52 shadow-none"
                    style={{ boxShadow: "none" }}
                  >
                    <MenubarGroup>
                      <MenubarLabel>{groupLabel(group)}</MenubarLabel>
                      <MenubarSeparator />
                      <MenubarItem
                        onClick={() =>
                          setGroupSelected(
                            groupMetrics,
                            enabledCount !== groupMetrics.length
                          )
                        }
                      >
                        {enabledCount === groupMetrics.length
                          ? t("dataMap.clearAll")
                          : t("dataMap.selectAll")}
                      </MenubarItem>
                      <MenubarItem onClick={() => invertGroup(groupMetrics)}>
                        {t("dataMap.invertGroup")}
                      </MenubarItem>
                      <MenubarSeparator />
                      {groupMetrics.map((metric) => (
                        <MenubarCheckboxItem
                          key={metric.id}
                          checked={selectedMetrics[metric.id]}
                          onCheckedChange={() => toggleMetric(metric)}
                        >
                          <MarkerGlyph
                            shape={metric.shape}
                            variant={metric.variant}
                            decoration={metric.decoration}
                            color="var(--primary)"
                            size={16}
                          />
                          <span>{metricLabel(metric)}</span>
                        </MenubarCheckboxItem>
                      ))}
                    </MenubarGroup>
                  </MenubarContent>
                </MenubarMenu>
              )
            })}
          </Menubar>
        )}

        <DropdownMenu key={liveMode ? "liveMotion" : "events"}>
          <DropdownMenuTrigger
            render={
              <Button
                variant="control"
                size="sm"
                className="ml-auto shrink-0 px-1.5 text-[10px] shadow-none focus-visible:outline-2 focus-visible:outline-ring"
                style={{ boxShadow: "none" }}
              />
            }
          >
            {t("dataMap.displaySettings")}
            <span className="ml-1 text-[9px] text-primary tabular-nums">
              {liveMode
                ? Number(ballRenderEnabled) + Number(pitchTextureEnabled)
                : Number(showNumbers)}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="z-[100] min-w-36 shadow-none"
            style={{ boxShadow: "none" }}
          >
            {liveMode ? (
              <>
                <DropdownMenuCheckboxItem
                  checked={ballRenderEnabled}
                  onCheckedChange={setBallRenderEnabled}
                >
                  {t("dataMap.ballRender.label")}
                </DropdownMenuCheckboxItem>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={pitchTextureEnabled}
                  onCheckedChange={setPitchTextureEnabled}
                >
                  {t("dataMap.pitchTexture.label")}
                </DropdownMenuCheckboxItem>
                <DropdownMenuRadioGroup
                  aria-label={t("dataMap.pitchTexture.label")}
                  value={pitchTextureEnabled ? pitchTexturePattern : null}
                  onValueChange={(texture) => {
                    setPitchTexturePattern(texture)
                    setPitchTextureEnabled(true)
                  }}
                >
                  {pitchTexturePatterns.map((texture) => (
                    <DropdownMenuRadioItem key={texture} value={texture}>
                      <span
                        aria-hidden="true"
                        data-pitch-texture={texture}
                        className="h-4 w-6 shrink-0 rounded-xs ring-1 ring-foreground/15"
                      />
                      {t(`dataMap.pitchTexture.${texture}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </>
            ) : (
              <DropdownMenuCheckboxItem
                checked={showNumbers}
                onCheckedChange={setShowNumbers}
              >
                {t("dataMap.showNumbers")}
              </DropdownMenuCheckboxItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </CardHeader>

      <CardContent className="flex min-h-0 flex-1 flex-col p-0">
        <div
          className="tactical-board-layout flex min-h-0 min-w-0 flex-1 items-stretch gap-2 overflow-hidden px-3 pt-0 pb-3"
          style={pitchStyle}
        >
          {(liveMode || tacticalPlayback) && isPanelActive && (
            <TacticalEventTimeline
              key={match.matchId}
              match={match}
              metricLabel={metricLabel}
              playback={tacticalPlayback}
              passPressure={passPressureForMatch(match)}
            />
          )}
          {!liveMode && !tacticalPlayback && (
            <aside className="tactical-board-sidebar min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-1">
              {selectedMetricGroups.length > 0 ? (
                <ul className="space-y-2.5">
                  {selectedMetricGroups.map(
                    ({ group, metrics: groupMetrics }) => (
                      <li key={`legend-group-${group.id}`}>
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-foreground/90">
                          <MarkerGlyph
                            shape={group.shape}
                            variant="solid"
                            color="var(--primary)"
                            size={15}
                          />
                          <span className="min-w-0 truncate leading-4">
                            {groupLabel(group)}
                          </span>
                        </div>
                        <ul className="mt-1 ml-[7px] space-y-1 border-l border-border/70 pl-2">
                          {groupMetrics.map((metric) => (
                            <li
                              key={`legend-${metric.id}`}
                              className="flex items-center gap-1.5 text-[9px] text-muted-foreground"
                            >
                              <MarkerGlyph
                                shape={metric.shape}
                                variant={metric.variant}
                                decoration={metric.decoration}
                                color="var(--primary)"
                                size={13}
                              />
                              <span className="min-w-0 leading-tight">
                                {metricLabel(metric)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </li>
                    )
                  )}
                </ul>
              ) : (
                <span className="text-[9px] text-muted-foreground">
                  {t("dataMap.noSelection")}
                </span>
              )}
            </aside>
          )}

          <div
            data-tour="tactical-pitch"
            className="tactical-pitch-viewport flex min-h-0 min-w-0 shrink-0 items-center justify-center overflow-hidden"
          >
            <div
              className="tactical-pitch relative shrink-0 text-[var(--pitch-line)]"
              style={pitchStyle}
            >
              <div className="relative size-full bg-[var(--tactical-pitch-surface)]">
                <PixiTactical
                  liveMode={liveMode}
                  pitchTextureEnabled={pitchTextureEnabled}
                  pitchTexturePattern={pitchTexturePattern}
                  pressureCountdownEnabled={pressureCountdownEnabled}
                  pitchControlEnabled={pitchControlEnabled}
                  convexHullEnabled={convexHullEnabled}
                  ballRenderEnabled={ballRenderEnabled}
                  liveMotionSource={liveMotionSource}
                  replayMotionSource={replayMotionSource}
                  isPanelActive={isPanelActive}
                  onLiveStatus={setLiveStatus}
                  scene={scene}
                  players={playerById}
                  appearance={appearance}
                  selectedShotId={activeSelectedShotId}
                  shotChains={visibleShotChains}
                  playback={tacticalPlayback}
                  playbackTextResolver={resolvePlaybackText}
                  onHover={(hit, clientX, clientY) => {
                    setHovered((current) => {
                      if (!hit) return null
                      if (
                        current?.point.id === hit.point.id &&
                        current.clientX === clientX &&
                        current.clientY === clientY
                      )
                        return current
                      return { point: hit.point, clientX, clientY }
                    })
                  }}
                  onPointClick={(hit: TacticalHit) => {
                    if (hit.historical) {
                      const chain = visibleShotChains.find((candidate) =>
                        isShotChainPlaybackTrigger(candidate, hit.point.id)
                      )
                      if (chain) {
                        selectShotChain(chain)
                        emitExploreTourInteraction({
                          id: "tactical-shot-chain-playback",
                          chainId: chain.id,
                        })
                        return
                      }
                    }
                    const event = filteredTacticalEvents.find(
                      (candidate) => candidate.id === hit.point.id
                    )
                    if (!event) return
                    if (
                      hit.point.group === "shots" &&
                      event.id !== activeSelectedShotId &&
                      buildShotChains(
                        filteredTacticalEvents,
                        selectedMetrics,
                        event.id
                      ).length > 0
                    ) {
                      clearPlayback()
                      setSelectedShotId(event.id)
                      emitExploreTourInteraction({
                        id: "tactical-shot-select",
                        eventId: event.id,
                      })
                      return
                    }
                    setSelectedShotId(null)
                    if (event.metricId === "dribblesCompleted") {
                      selectDribble(event)
                    } else {
                      selectEvent(event)
                    }
                  }}
                  onEmptyClick={() => {
                    setSelectedShotId(null)
                    clearPlayback()
                    emitExploreTourInteraction({ id: "tactical-empty-click" })
                  }}
                />
                <PitchMarkings dimensions={pitchDimensions} />
                <PitchGoals dimensions={pitchDimensions} />

                {!liveMode &&
                  (selectedMetricList.length === 0 ||
                    scene.points.length === 0) && (
                    <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center">
                      <div className="rounded-md border bg-background/90 px-3 py-2 text-xs text-muted-foreground shadow-sm backdrop-blur-sm">
                        {selectedMetricList.length === 0
                          ? t("dataMap.noMetrics")
                          : eventFilterMode === "individual" &&
                              selectedPlayerIds.size === 0
                            ? t("dataMap.selectPlayers")
                            : t("dataMap.noData")}
                      </div>
                    </div>
                  )}
              </div>
            </div>
          </div>
        </div>
      </CardContent>

      {hovered && (
        <TacticalPointTooltip
          hovered={hovered}
          players={playerById}
          homeColor={appearance.homeColor}
          awayColor={appearance.awayColor}
          unknownPlayer={t("dataMap.unknownPlayer")}
          metricLabel={metricLabel}
        />
      )}
    </section>
  )
}, sameTacticalBoardProps)

function sameTacticalBoardProps(
  previous: TacticalBoardProps,
  next: TacticalBoardProps
) {
  const left = previous.match
  const right = next.match
  return (
    left.tacticalEvents === right.tacticalEvents &&
    passPressureForMatch(left) === passPressureForMatch(right) &&
    left.matchId === right.matchId &&
    previous.isPanelActive === next.isPanelActive &&
    previous.liveMotionSource === next.liveMotionSource &&
    previous.replayMotionSource === next.replayMotionSource &&
    previous.isLiveSource === next.isLiveSource &&
    previous.loadTickFrames === next.loadTickFrames &&
    previous.isFocusMode === next.isFocusMode &&
    previous.eventFilterMode === next.eventFilterMode &&
    previous.selectedPlayerIds === next.selectedPlayerIds &&
    previous.onEventFilterModeChange === next.onEventFilterModeChange &&
    left.pitchDimensions?.length === right.pitchDimensions?.length &&
    left.pitchDimensions?.width === right.pitchDimensions?.width &&
    left.home.color === right.home.color &&
    left.away.color === right.away.color &&
    samePlayerLabels(left.players, right.players)
  )
}

function TacticalPointTooltip({
  hovered,
  players,
  homeColor,
  awayColor,
  unknownPlayer,
  metricLabel,
}: {
  hovered: HoveredTacticalPoint
  players: ReadonlyMap<number, MatchPlayer>
  homeColor: string
  awayColor: string
  unknownPlayer: string
  metricLabel: (metric: DataMetric) => string
}) {
  const { t } = useTranslation()
  const { point, clientX, clientY } = hovered
  const player = players.get(point.playerId)
  const receiver =
    point.receiverPlayerId == null
      ? undefined
      : players.get(point.receiverPlayerId)
  const metric = metricById.get(point.metricId)
  if (!metric) return null
  const color = point.team === "home" ? homeColor : awayColor
  const counterpartPlayer = point.counterpart
    ? players.get(point.counterpart.playerId)
    : undefined
  const counterpartMetric = point.counterpart
    ? metricById.get(point.counterpart.metricId)
    : undefined
  const counterpartColor =
    point.counterpart?.team === "home" ? homeColor : awayColor
  const tooltipX =
    window.innerWidth < 208
      ? window.innerWidth / 2
      : Math.min(Math.max(clientX, 104), window.innerWidth - 104)
  const placeBelow = clientY < 128
  const playerName = player?.name ?? unknownPlayer
  const receiverName = receiver?.name ?? unknownPlayer
  const counterpartName = counterpartPlayer
    ? counterpartPlayer.name
    : unknownPlayer
  const hasReceiver = point.receiverPlayerId != null
  const hasAssociations = Boolean(
    hasReceiver || (point.counterpart && counterpartMetric)
  )

  return createPortal(
    <div
      role="tooltip"
      className={`pointer-events-none fixed z-[100] w-fit max-w-48 min-w-40 -translate-x-1/2 overflow-hidden rounded-lg border bg-popover/95 text-popover-foreground shadow-xl backdrop-blur-sm ${placeBelow ? "translate-y-2.5" : "-translate-y-[calc(100%+10px)]"}`}
      style={{ left: tooltipX, top: clientY, borderColor: color }}
    >
      <div className="flex items-center gap-2 px-2.5 py-2">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-[10px] font-extrabold tabular-nums shadow-sm"
          style={{
            backgroundColor: color,
            color: "var(--event-marker-foreground)",
          }}
        >
          {player?.shirtNumber ?? "-"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] leading-4 font-semibold">
            {metricLabel(metric)}
          </div>
          <div className="truncate text-[10px] leading-4 text-muted-foreground">
            {playerName}
          </div>
        </div>
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground tabular-nums">
          <HugeiconsIcon
            icon={Clock01Icon}
            strokeWidth={2}
            className="size-3"
          />
          {formatMatchTick(point.displayTick)}
        </span>
      </div>

      {hasAssociations && (
        <div className="border-t border-border/60 bg-muted/30 px-2 py-1">
          {hasReceiver && (
            <TacticalAssociationRow
              player={receiver}
              playerName={receiverName}
              color={color}
              eventName={metricLabel(metric)}
            />
          )}
          {point.counterpart && counterpartMetric && (
            <TacticalAssociationRow
              player={counterpartPlayer}
              playerName={counterpartName}
              color={counterpartColor}
              eventName={metricLabel(counterpartMetric)}
            />
          )}
        </div>
      )}

      {point.annotations && point.annotations.length > 0 && (
        <div className="flex flex-wrap gap-1 border-t border-border/60 px-2.5 py-1.5">
          {point.annotations.map((annotation) => (
            <span
              key={annotation}
              className="rounded-sm bg-muted px-1.5 py-0.5 text-[9px] leading-3.5 font-medium text-muted-foreground"
            >
              {t(`dataMap.annotations.${annotation}`)}
            </span>
          ))}
        </div>
      )}
    </div>,
    document.body
  )
}

function TacticalAssociationRow({
  player,
  playerName,
  color,
  eventName,
}: {
  player?: MatchPlayer
  playerName: string
  color: string
  eventName: string
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 py-0.5 text-[9px] leading-4">
      <span
        className="flex size-[18px] shrink-0 items-center justify-center rounded text-[8px] font-extrabold tabular-nums"
        style={{
          backgroundColor: color,
          color: "var(--event-marker-foreground)",
        }}
      >
        {player?.shirtNumber ?? "-"}
      </span>
      <span className="min-w-0 flex-1 truncate font-medium">{playerName}</span>
      <span className="max-w-20 shrink-0 truncate text-muted-foreground">
        {eventName}
      </span>
    </div>
  )
}

function TacticalEventTimeline({
  match,
  metricLabel,
  playback = null,
  passPressure,
}: {
  match: MatchSnapshot
  metricLabel: (metric: DataMetric) => string
  playback?: TacticalPlayback | null
  passPressure: ReadonlyMap<number, boolean>
}) {
  const { t } = useTranslation()
  const scrollRef = useRef<HTMLDivElement>(null)
  const controller = playback?.controller
  const cursor = useSyncExternalStore(
    controller?.subscribe ?? subscribeIdlePlayback,
    controller?.getSnapshot ?? getIdlePlaybackSnapshot
  )
  const timelineEvents = playback?.contextEvents ?? match.tacticalEvents
  const chronological = playback != null
  const cutoffTick = chronological ? null : match.clock.elapsedTick
  const points = useMemo(
    () =>
      buildTacticalScene(
        cutoffTick == null
          ? timelineEvents
          : timelineEvents.filter((event) => event.tick <= cutoffTick),
        allTimelineMetrics
      ).points.sort((left, right) =>
        chronological ? left.tick - right.tick : right.tick - left.tick
      ),
    [timelineEvents, cutoffTick, chronological]
  )
  const players = useMemo(
    () => new Map(match.players.map((player) => [player.id, player])),
    [match.players]
  )
  let activeTick = -1
  if (playback)
    for (const point of points) {
      if (point.tick <= cursor.tick) activeTick = point.tick
    }
  const activeEventIds = useMemo(
    () => (playback ? new Set(cursor.activeEventIds) : undefined),
    [playback, cursor.activeEventIds]
  )
  const navigationRange =
    playback?.navigationRange ??
    (playback
      ? {
          startTick: playback.frames[0].tick,
          endTick: playback.frames.at(-1)!.tick,
        }
      : undefined)
  const available = points.filter(
    (point) =>
      navigationRange &&
      point.tick >= navigationRange.startTick &&
      point.tick <= navigationRange.endTick
  )
  const { previous, next } = playbackEventNeighbors(available, cursor.tick)
  return (
    <aside
      className="tactical-board-sidebar relative flex min-h-0 flex-1 flex-col"
      aria-label={t("dataMap.eventTimeline")}
    >
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          className="h-full overflow-x-hidden overflow-y-auto py-1"
        >
          {points.length === 0 ? (
            <p className="text-[10px] text-muted-foreground">
              {t("dataMap.noTimelineEvents")}
            </p>
          ) : (
            <TacticalTimelineRows
              points={points}
              players={players}
              match={match}
              metricLabel={metricLabel}
              scrollRef={scrollRef}
              activeTick={playback ? activeTick : undefined}
              activeEventIds={activeEventIds}
              passPressure={passPressure}
            />
          )}
        </div>
        {!controller && <TimelineScrollTop scrollRef={scrollRef} />}
      </div>
      {controller && (
        <div
          className="absolute bottom-2 left-1/2 grid -translate-x-1/2 grid-cols-4 gap-x-[2.5%]"
          style={{
            width: "min(6rem, max(0px, calc((100% - 0.5rem) * 2 / 3)))",
            containerType: "inline-size",
          }}
          aria-busy={cursor.buffering}
        >
          <button
            type="button"
            className={`${playbackControlClassName} border-[var(--control-border)] bg-background/80 text-foreground backdrop-blur-sm hover:bg-accent hover:text-accent-foreground`}
            disabled={!previous}
            aria-label={t("dataMap.previousEvent")}
            onClick={() => previous && controller.seek(previous.tick)}
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              className="size-2 max-h-[55%] max-w-[55%]"
            />
          </button>
          <button
            type="button"
            className={`${playbackControlClassName} border-primary bg-primary text-primary-foreground hover:bg-primary/80`}
            aria-label={t(cursor.playing ? "timeline.pause" : "timeline.play")}
            onClick={() => controller.setPlaying(!cursor.playing)}
          >
            <svg
              viewBox="0 0 24 24"
              className="size-2 max-h-[55%] max-w-[55%]"
              fill="currentColor"
              aria-hidden="true"
            >
              {cursor.playing ? (
                <path d="M6 4h4v16H6zm8 0h4v16h-4z" />
              ) : (
                <path d="M7 4v16l14-8z" />
              )}
            </svg>
          </button>
          <button
            type="button"
            className={`${playbackControlClassName} border-[var(--control-border)] bg-background/80 text-foreground backdrop-blur-sm hover:bg-accent hover:text-accent-foreground`}
            disabled={!next}
            aria-label={t("dataMap.nextEvent")}
            onClick={() => next && controller.seek(next.tick)}
          >
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              className="size-2 max-h-[55%] max-w-[55%]"
            />
          </button>
          <button
            type="button"
            className={`${playbackControlClassName} border-[var(--control-border)] bg-background/80 text-[min(6px,8cqw)] text-foreground tabular-nums backdrop-blur-sm hover:bg-accent hover:text-accent-foreground`}
            aria-label={`${t("timeline.speed")}: ${cursor.speed}X`}
            onClick={() =>
              controller.setSpeed(
                cursor.speed === 0.5 ? 1 : cursor.speed === 1 ? 2 : 0.5
              )
            }
          >
            {cursor.speed}X
          </button>
        </div>
      )}
    </aside>
  )
}

const TacticalTimelineRows = memo(
  function TacticalTimelineRows({
    points,
    players,
    match,
    metricLabel,
    scrollRef,
    activeTick,
    activeEventIds,
    passPressure,
  }: {
    points: readonly TacticalRenderPoint[]
    players: ReadonlyMap<number, MatchPlayer>
    match: MatchSnapshot
    metricLabel: (metric: DataMetric) => string
    scrollRef: RefObject<HTMLDivElement | null>
    activeTick?: number
    activeEventIds?: ReadonlySet<string>
    passPressure: ReadonlyMap<number, boolean>
  }) {
    const { t } = useTranslation()
    const [windowState, setWindowState] = useState({ first: 0, rowHeight: 48 })
    useEffect(() => {
      const element = scrollRef.current
      if (!element) return
      const update = () => {
        // Keep 30 rows sufficient even in unusually tall panels.
        const rowHeight = Math.max(
          48,
          Math.ceil(element.clientHeight / TIMELINE_VISIBLE_ROWS)
        )
        const first = Math.floor(element.scrollTop / rowHeight)
        setWindowState((previous) =>
          previous.first === first && previous.rowHeight === rowHeight
            ? previous
            : { first, rowHeight }
        )
      }
      update()
      element.addEventListener("scroll", update, { passive: true })
      const observer = new ResizeObserver(update)
      observer.observe(element)
      return () => {
        element.removeEventListener("scroll", update)
        observer.disconnect()
      }
    }, [scrollRef])
    const { start, end } = timelineWindow(points.length, windowState.first)
    useEffect(() => {
      if (activeTick == null || activeTick < 0) return
      const element = scrollRef.current
      const index = points.findIndex((point) => point.tick === activeTick)
      if (!element || index < 0) return
      const top = index * windowState.rowHeight
      const viewportHeight = Math.max(0, element.clientHeight - 44)
      if (
        top < element.scrollTop ||
        top + windowState.rowHeight > element.scrollTop + viewportHeight
      )
        element.scrollTo({ top: Math.max(0, top - viewportHeight / 2) })
    }, [activeTick, points, scrollRef, windowState.rowHeight])
    const playerName = (id: number) =>
      players.get(id)?.name ?? t("dataMap.unknownPlayer")
    return (
      <ol
        className="relative ml-2 border-l border-border/70"
        style={{
          height:
            points.length * windowState.rowHeight +
            (activeTick == null ? 32 : 44),
        }}
      >
        {points.slice(start, end).map((point, index) => {
          const metric = metricById.get(point.metricId)!
          const color =
            match[point.team].color ?? `var(--team-${point.team}-fallback)`
          const associatedIds = [
            ...new Set(
              [point.receiverPlayerId, point.counterpart?.playerId].filter(
                (id): id is number => id != null && id !== point.playerId
              )
            ),
          ]
          const mutedClass =
            activeEventIds && !activeEventIds.has(point.id) ? "opacity-40" : ""
          const pressed = point.sequenceIndex == null ? undefined : passPressure.get(point.sequenceIndex)
          const pressureBadge = pressed !== undefined && point.group === "distribution"
            ? pressed ? "P" : "S"
            : undefined
          return (
            <li
              key={point.id}
              aria-posinset={start + index + 1}
              aria-setsize={points.length}
              aria-current={activeEventIds?.has(point.id) ? "step" : undefined}
              className="absolute inset-x-0 pr-1 pb-3 pl-3"
              style={{
                top: (start + index) * windowState.rowHeight,
                height: windowState.rowHeight,
              }}
            >
              <span
                className={`absolute top-0.5 -left-[7px] bg-background transition-opacity ${mutedClass}`}
              >
                <MarkerGlyph
                  shape={metric.shape}
                  variant={metric.variant}
                  decoration={metric.decoration}
                  color={color}
                  size={13}
                />
              </span>
              <div
                title={`${metricLabel(metric)} · ${formatMatchTick(point.displayTick)}`}
                className="mb-0.5 text-[10px] leading-4 font-medium"
              >
                <span
                  className={`block truncate transition-opacity ${mutedClass}`}
                >
                  {metricLabel(metric)} ·{" "}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {formatMatchTick(point.displayTick)}
                  </span>
                </span>
              </div>
              <div
                title={[
                  playerName(point.playerId),
                  ...associatedIds.map(playerName),
                ].join(" → ")}
                className={`flex items-center gap-1 text-[10px] leading-4 transition-opacity ${mutedClass}`}
              >
                <span className="min-w-0 truncate">
                  {playerName(point.playerId)}
                  {associatedIds.map((id) => (
                    <span key={id} className="text-muted-foreground">
                      {" "}
                      → {playerName(id)}
                    </span>
                  ))}
                </span>
                {pressureBadge && (
                  <HoverCardHint content={t(`dataMap.pressureCountdown.badges.${pressureBadge}`)}>
                    <Badge
                      variant="outline"
                      className={`px-1 py-0 text-[9px] leading-3 ${pressureBadgeColor[pressureBadge]}`}
                    >
                      <span aria-hidden="true">{pressureBadge}</span>
                      <span className="sr-only">{t(`dataMap.pressureCountdown.badges.${pressureBadge}`)}</span>
                    </Badge>
                  </HoverCardHint>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    )
  },
  (previous, next) =>
    previous.points === next.points &&
    previous.metricLabel === next.metricLabel &&
    previous.scrollRef === next.scrollRef &&
    previous.activeTick === next.activeTick &&
    previous.activeEventIds === next.activeEventIds &&
    previous.passPressure === next.passPressure &&
    previous.match.home.color === next.match.home.color &&
    previous.match.away.color === next.match.away.color &&
    samePlayerLabels(previous.match.players, next.match.players)
)

function TimelineScrollTop({
  scrollRef,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const update = () => setVisible(element.scrollTop > 0)
    update()
    element.addEventListener("scroll", update, { passive: true })
    return () => element.removeEventListener("scroll", update)
  }, [scrollRef])
  return visible ? (
    <button
      type="button"
      aria-label={t("dataMap.backToTop")}
      className="absolute bottom-2 left-1/2 flex size-7 -translate-x-1/2 items-center justify-center rounded-[var(--radius-control)] bg-primary text-primary-foreground shadow-sm hover:bg-primary/85 focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() =>
        scrollRef.current?.scrollTo({
          top: 0,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? "instant"
            : "smooth",
        })
      }
    >
      <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={2} className="size-4" />
    </button>
  ) : null
}

function formatMatchTick(tick: number) {
  const seconds = Math.floor(Math.max(0, tick) / 4)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function MarkerGlyph({
  shape,
  variant,
  decoration,
  color,
  size,
}: {
  shape: Shape
  variant: MarkerVariant
  decoration?: MarkerDecoration
  color: string
  size: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <ShapeElement shape={shape} {...markerStyle(variant, color)} />
      {decoration && (
        <MarkerDecorationElement decoration={decoration} color={color} />
      )}
    </svg>
  )
}

function markerStyle(variant: MarkerVariant, color: string) {
  switch (variant) {
    case "solid":
      return { fill: color, stroke: color, strokeWidth: 1.2 }
    case "outline":
      return { fill: "transparent", stroke: color, strokeWidth: 2.2 }
    case "important":
      return { fill: color, stroke: "var(--important-event)", strokeWidth: 2 }
    case "important-solid":
      return {
        fill: "var(--important-event)",
        stroke: "var(--important-event)",
        strokeWidth: 2,
      }
    case "negative-solid":
      return {
        fill: "var(--status-negative)",
        stroke: "var(--status-negative)",
        strokeWidth: 2,
      }
    default:
      return { fill: color, stroke: "var(--background)", strokeWidth: 1 }
  }
}

function MarkerDecorationElement({
  decoration,
  color,
}: {
  decoration: MarkerDecoration
  color: string
}) {
  const coordinates = {
    top: { x1: 6, y1: 0, x2: 14, y2: 0 },
    bottom: { x1: 6, y1: 20, x2: 14, y2: 20 },
    left: { x1: 0, y1: 6, x2: 0, y2: 14 },
    right: { x1: 20, y1: 6, x2: 20, y2: 14 },
  }[decoration]
  return (
    <line
      {...coordinates}
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  )
}

function ShapeElement({
  shape,
  fill,
  stroke,
  strokeWidth,
  strokeDasharray,
}: {
  shape: Shape
  fill: string
  stroke: string
  strokeWidth: number
  strokeDasharray?: string
}) {
  const common = {
    fill,
    stroke,
    strokeWidth,
    strokeDasharray,
    strokeLinejoin: "round" as const,
    vectorEffect: "non-scaling-stroke" as const,
  }
  switch (shape) {
    case "square":
      return <rect x="3" y="3" width="14" height="14" rx="2" {...common} />
    case "circle":
      return <circle cx="10" cy="10" r="7" {...common} />
    case "triangle":
      return <polygon points="10,2.5 18,17 2,17" {...common} />
    case "triangle-down":
      return <polygon points="2,3 18,3 10,17.5" {...common} />
    case "pentagon":
      return <polygon points="10,2 18,7.8 15,17 5,17 2,7.8" {...common} />
    case "diamond":
      return <polygon points="10,2 18,10 10,18 2,10" {...common} />
  }
}
