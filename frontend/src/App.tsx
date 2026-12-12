import { ConnectionContext, useConnection } from "@/api/useConnection"
import { ApiConnection } from "@/components/ApiConnection"
import { useAppSettings } from "@/lib/appSettings"
import { useStoredChoice, useStoredPreference } from "@/hooks/useStoredPreference"
import { defaultKeyStatOrder, defaultKeyStatSelection, parseKeyStatOrder } from "@/lib/playerStatMetrics"
import { parseMetricSelection } from "@/lib/preferences"
import { LiveMotionSource } from "@/api/liveMotionSource"
import { ReplayMotionSource } from "@/api/replay/replayMotionSource"
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, MotionConfig } from "framer-motion"
import {
  Coffee01Icon,
  Github01Icon,
  GlobalIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ScoreHeader } from "@/components/ScoreHeader"
import { PlayerComparisonPopup, SquadPanel } from "@/components/SquadPanel"
import { PlayerMatchDetailsPopup } from "@/components/PlayerMatchDetailsPopup"
import { useMatchKits } from "@/hooks/useMatchKits"
import { MatchKitSymbols } from "@/components/PlayerShirt"
import { ThemeToggle } from "@/components/ThemeToggle"
import { SettingsDialog } from "@/components/SettingsDialog"
import { useTheme } from "@/components/theme-provider"
import { useRealtimeMatch, type RealtimeFrame } from "@/api/realtimeMatch"
import { TacticalWireState } from "@/components/formation/tactics"
import {
  defaultBackendUrl,
  loadBackendUrl,
  saveBackendUrl,
} from "@/api/backend"
import { parseLocalArchive } from "@/api/localArchive"
import { preprocessReplayArchive } from "@/api/replay/replayPreprocessor"
import { buildInitialReplaySnapshot } from "@/api/replay/replaySession"
import type { ReplayArchive } from "@/api/replay/replayTypes"
import { changeLanguage, type SupportedLanguage } from "@/i18n"
import type {
  MatchSnapshot,
  TacticalEventFilterMode,
  TeamSide,
} from "@/types/match"
import { selectTeamDisplayColors } from "@/lib/teamColors"
import {
  pinnedPlayerMatchScopeKey,
  updatePinnedPlayer,
  type PinnedPlayersState,
} from "@/lib/pinnedPlayerSelection"
import {
  shortcutForKeyboardEvent,
  playbackToggleEventName,
  tacticalPresetCycleEventName,
  type DashboardFocusPanel,
} from "@/lib/appShortcuts"
import { useExploreTour } from "@/features/explore-tour/useExploreTour"
import { exploreTourCloseOverlaysEventName } from "@/features/explore-tour/exploreTourEvents"
import { FMMatchLensLogo } from "@/components/fmmatchlens-logo"
import { UpdateBadge } from "@/components/UpdateBadge"
import type { SpatialMapView } from "@/components/map/MapPanelControls"

type PlayerDetailsOverlayState = {
  side: TeamSide
  playerId: number
  panelElement: HTMLElement
  anchorElement: HTMLElement
  pinned: boolean
}

const FormationPitch = lazy(() =>
  import("@/components/FormationPitch").then((module) => ({
    default: module.FormationPitch,
  }))
)
const MatchStatsPanel = lazy(() =>
  import("@/components/MatchStatsPanel").then((module) => ({
    default: module.MatchStatsPanel,
  }))
)
const MatchTimeline = lazy(() =>
  import("@/components/MatchTimeline").then((module) => ({
    default: module.MatchTimeline,
  }))
)
const Momentum = lazy(() =>
  import("@/components/Momentum").then((module) => ({
    default: module.Momentum,
  }))
)
const TacticalBoard = lazy(() =>
  import("@/components/TacticalBoard").then((module) => ({
    default: module.TacticalBoard,
  }))
)
const XgTimeline = lazy(() =>
  import("@/components/XgTimeline").then((module) => ({
    default: module.XgTimeline,
  }))
)
const SpatialMapPanel = lazy(() =>
  import("@/components/SpatialMapPanel").then((module) => ({
    default: module.SpatialMapPanel,
  }))
)

const layoutTransition = {
  duration: 0.2,
  ease: [0.2, 0, 0, 1],
} as const

const cardTransition = {
  duration: 0.12,
  ease: [0.2, 0, 0, 1],
} as const

function AnimatedDashboardCard({
  active = true,
  tacticalBoard = false,
  children,
}: {
  active?: boolean
  tacticalBoard?: boolean
  children: ReactNode
}) {
  return (
    <motion.div
      layout
      initial={false}
      animate={{ opacity: active ? 1 : 0 }}
      transition={layoutTransition}
      aria-hidden={!active}
      inert={!active ? true : undefined}
      className={`${active ? "" : "hidden"} min-h-0 min-w-0 overflow-hidden`}
    >
      <Card
        data-dashboard-card
        data-tactical-board={tacticalBoard || undefined}
        className="h-full min-h-0 min-w-0 overflow-hidden p-0"
      >
        {children}
      </Card>
    </motion.div>
  )
}

export function App() {
  const appSettings = useAppSettings()
  const { t, i18n } = useTranslation()
  const [keyStatSelection, setKeyStatSelection] = useStoredPreference(
    "squad.keyStats",
    defaultKeyStatSelection,
    (value) => parseMetricSelection(value, defaultKeyStatSelection),
  )
  const [keyStatOrder, setKeyStatOrder] = useStoredPreference(
    "squad.keyStatOrder",
    defaultKeyStatOrder,
    parseKeyStatOrder,
  )
  const {
    settings,
    resolvedScheme,
    preset,
    schemeLocked,
    setSchemePreference,
  } = useTheme()
  const [replayMatch, setReplayMatch] = useState<MatchSnapshot | null>(null)
  const [experimentalLiveEnabled, setExperimentalLiveEnabled] = useState(false)
  const [backendUrl, setBackendUrl] = useState(loadBackendUrl)
  const [backendUrlDraft, setBackendUrlDraft] = useState(loadBackendUrl)
  const [backendUrlError, setBackendUrlError] = useState("")
  const liveConnectionEnabled =
    !__ONLINE_DEMO_ENABLED__ || experimentalLiveEnabled
  const [liveMotionSource] = useState(() => new LiveMotionSource())
  const [replayMotionSource] = useState(() => new ReplayMotionSource())
  const connection = useConnection(backendUrl, liveConnectionEnabled)
  const v1 = connection.client
  const allowLegacy = connection.legacy
  const realtimeMatch = useRealtimeMatch(
    replayMatch === null && liveConnectionEnabled && (allowLegacy || !!v1),
    backendUrl,
    liveMotionSource,
    v1
  )
  const [startupArchive, setStartupArchive] = useState<ReplayArchive>()
  const [tacticalReplayFrames, setTacticalReplayFrames] = useState<
    readonly RealtimeFrame[]
  >([])
  const [archiveError, setArchiveError] = useState("")
  const [draggingArchive, setDraggingArchive] = useState(false)
  const [isDemoLoading, setIsDemoLoading] = useState(false)
  const [focusedPanel, setFocusedPanel] = useState<DashboardFocusPanel | null>(
    null
  )
  const [spatialMapView, setSpatialMapView] =
    useStoredChoice<SpatialMapView>("spatialMap.view", "heatmap", ["heatmap", "passMap"])
  const [isChromeHidden, setIsChromeHidden] = useState(false)
  const isTacticalFocusMode = focusedPanel === "tactical"
  const [tacticalEventFilterMode, setTacticalEventFilterMode] =
    useState<TacticalEventFilterMode>("all")
  const [tacticalPlayerIds, setTacticalPlayerIds] = useState<
    ReadonlySet<number>
  >(() => new Set())
  const [pinnedPlayers, setPinnedPlayers] = useState<PinnedPlayersState>({
    ids: {},
  })
  const [playerDetailsOverlay, setPlayerDetailsOverlay] =
    useState<PlayerDetailsOverlayState | null>(null)
  const [, refreshLiveMovement] = useState(0)
  const playerDetailsCloseTimerRef = useRef<number | undefined>(undefined)
  const cancelPlayerDetailsClose = useCallback(() => {
    if (playerDetailsCloseTimerRef.current == null) return
    window.clearTimeout(playerDetailsCloseTimerRef.current)
    playerDetailsCloseTimerRef.current = undefined
  }, [])
  const previewPlayerDetails = useCallback((
    side: TeamSide,
    playerId: number,
    panelElement: HTMLElement,
    anchorElement: HTMLElement,
  ) => {
    cancelPlayerDetailsClose()
    setPlayerDetailsOverlay((current) => current?.pinned
      ? current
      : { side, playerId, panelElement, anchorElement, pinned: false })
  }, [cancelPlayerDetailsClose])
  const finishPlayerDetailsPreview = useCallback((side: TeamSide, playerId: number) => {
    cancelPlayerDetailsClose()
    playerDetailsCloseTimerRef.current = window.setTimeout(() => {
      playerDetailsCloseTimerRef.current = undefined
      setPlayerDetailsOverlay((current) => (
        current && !current.pinned && current.side === side && current.playerId === playerId
          ? null
          : current
      ))
    }, 120)
  }, [cancelPlayerDetailsClose])
  const pinPlayerDetails = useCallback((
    side: TeamSide,
    playerId: number,
    panelElement: HTMLElement,
    anchorElement: HTMLElement,
  ) => {
    cancelPlayerDetailsClose()
    setPlayerDetailsOverlay({ side, playerId, panelElement, anchorElement, pinned: true })
  }, [cancelPlayerDetailsClose])
  const closePlayerDetails = useCallback(() => {
    cancelPlayerDetailsClose()
    setPlayerDetailsOverlay(null)
  }, [cancelPlayerDetailsClose])
  useEffect(() => () => cancelPlayerDetailsClose(), [cancelPlayerDetailsClose])
  useEffect(() => {
    window.addEventListener(exploreTourCloseOverlaysEventName, closePlayerDetails)
    return () => window.removeEventListener(exploreTourCloseOverlaysEventName, closePlayerDetails)
  }, [closePlayerDetails])
  useEffect(() => {
    if (!playerDetailsOverlay || replayMatch !== null) return
    // Movement history is aggregated continuously, but the popup only needs a
    // low-frequency refresh. This keeps the 250 ms live path render-free.
    const timer = window.setInterval(() => refreshLiveMovement((value) => value + 1), 5_000)
    return () => window.clearInterval(timer)
  }, [playerDetailsOverlay, replayMatch])
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const demoAbortRef = useRef<AbortController | null>(null)
  const showReplayFrame = useCallback((snapshot: MatchSnapshot) => {
    setReplayMatch(snapshot)
  }, [])
  const returnToLive = useCallback(() => setReplayMatch(null), [])
  const prepareStartupArchive = useCallback(
    async (buffer: ArrayBuffer, fileName: string) => {
      if (!fileName.toLowerCase().endsWith(".fmlens")) {
        throw new Error(t("timeline.chooseArchive"))
      }
      const parsed = await parseLocalArchive(buffer, fileName)
      return preprocessReplayArchive({
        summary: parsed.archive,
        metadata: parsed.metadata,
        metadataTimeline: parsed.metadataTimeline,
        frames: parsed.frames,
        ratingConfiguration: parsed.ratingConfiguration,
      })
    },
    [t]
  )
  const showStartupArchive = useCallback(
    (archive: ReplayArchive) => {
      setStartupArchive(archive)
      setReplayMatch(
        buildInitialReplaySnapshot(archive, {
          allowLocalAssets: liveConnectionEnabled,
        })
      )
    },
    [liveConnectionEnabled]
  )
  const openStartupArchive = useCallback(
    async (file: File) => {
      demoAbortRef.current?.abort()
      demoAbortRef.current = null
      setIsDemoLoading(false)
      setDraggingArchive(false)
      setArchiveError("")
      try {
        showStartupArchive(
          await prepareStartupArchive(await file.arrayBuffer(), file.name)
        )
      } catch (error) {
        setArchiveError(
          error instanceof Error
            ? error.message
            : t("timeline.localArchiveReadFailed")
        )
      }
    },
    [prepareStartupArchive, showStartupArchive, t]
  )
  const openDemoArchive = useCallback(async () => {
    const controller = new AbortController()
    demoAbortRef.current?.abort()
    demoAbortRef.current = controller
    setArchiveError("")
    setIsDemoLoading(true)
    try {
      const response = await fetch(__DEMO_ARCHIVE_URL__, {
        signal: controller.signal,
        cache: "force-cache",
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const archive = await prepareStartupArchive(
        await response.arrayBuffer(),
        "online-demo.fmlens"
      )
      if (!controller.signal.aborted) showStartupArchive(archive)
    } catch (error) {
      if (!controller.signal.aborted) {
        setArchiveError(t("timeline.demoArchiveReadFailed"))
        console.error("Unable to load online demo archive", error)
      }
    } finally {
      if (demoAbortRef.current === controller) {
        demoAbortRef.current = null
        setIsDemoLoading(false)
      }
    }
  }, [prepareStartupArchive, showStartupArchive, t])
  useEffect(() => () => demoAbortRef.current?.abort(), [])
  const currentLanguage: SupportedLanguage =
    i18n.language === "en" ? "en" : "zh-CN"
  const handleLanguageChange = (value: string | null) => {
    if (value === "en" || value === "zh-CN") {
      void changeLanguage(value)
      document.documentElement.lang = value
    }
  }
  const applyBackendUrl = () => {
    try {
      const normalized = saveBackendUrl(backendUrlDraft)
      setBackendUrlDraft(normalized)
      setBackendUrl(normalized)
      setBackendUrlError("")
    } catch {
      setBackendUrlError(t("timeline.invalidBackendUrl"))
    }
  }
  const sourceMatch = replayMatch ?? realtimeMatch
  const isReplayMode = replayMatch !== null
  const activeMatchId = sourceMatch?.matchId
  const loadTacticalFrames = useCallback(
    async (fromTick: number, toTick: number, signal: AbortSignal) => {
      if (isReplayMode) {
        if (signal.aborted) return []
        return tacticalReplayFrames.slice(
          lowerBoundFrameTick(tacticalReplayFrames, fromTick),
          lowerBoundFrameTick(tacticalReplayFrames, toTick + 1)
        )
      }

      if (v1) return v1.window(fromTick, toTick, activeMatchId, signal)
      if (!allowLegacy || !liveConnectionEnabled) return []
      const limit = Math.max(1, toTick - fromTick + 1)
      const response = await fetch(
        `${backendUrl}/api/match/frames?fromTick=${fromTick}&toTick=${toTick}&stride=1&limit=${limit}`,
        { cache: "no-store", signal }
      )
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const slice = (await response.json()) as {
        matchId?: string
        frames: RealtimeFrame[]
      }
      if (
        signal.aborted ||
        (activeMatchId && slice.matchId && slice.matchId !== activeMatchId)
      ) {
        return []
      }
      const tactics = new TacticalWireState()
      return slice.frames
        .map((frame) => tactics.hydrate(frame))
        .filter((frame) => frame.tick <= toTick)
    },
    [activeMatchId, backendUrl, isReplayMode, tacticalReplayFrames, v1, allowLegacy, liveConnectionEnabled]
  )
  const pinnedPlayerMatchScope = pinnedPlayerMatchScopeKey(sourceMatch)
  const pinnedPlayerMatchScopeRef = useRef(pinnedPlayerMatchScope)

  useLayoutEffect(() => {
    if (pinnedPlayerMatchScopeRef.current === pinnedPlayerMatchScope) return
    pinnedPlayerMatchScopeRef.current = pinnedPlayerMatchScope
    setPinnedPlayers({ ids: {} })
    setTacticalPlayerIds(new Set())
    closePlayerDetails()
  }, [closePlayerDetails, pinnedPlayerMatchScope])

  const match = useMemo(() => {
    if (!sourceMatch) return null
    const displayColors = selectTeamDisplayColors(
      sourceMatch.home.colorSource ??
        colorSourceFromCss(sourceMatch.home.color),
      sourceMatch.away.colorSource ??
        colorSourceFromCss(sourceMatch.away.color),
      {
        presetId: settings.presetId,
        resolvedScheme,
        colorVision: settings.colorVision,
        contrast: settings.contrast,
        teamColorMode: preset.teamColorMode,
      }
    )
    const homeColor = displayColors.home
    const awayColor = displayColors.away
    if (
      homeColor === sourceMatch.home.color &&
      awayColor === sourceMatch.away.color
    ) {
      return sourceMatch
    }
    return {
      ...sourceMatch,
      home:
        homeColor === sourceMatch.home.color
          ? sourceMatch.home
          : { ...sourceMatch.home, color: homeColor },
      away:
        awayColor === sourceMatch.away.color
          ? sourceMatch.away
          : { ...sourceMatch.away, color: awayColor },
    }
  }, [
    sourceMatch,
    resolvedScheme,
    settings.colorVision,
    settings.contrast,
    settings.presetId,
    preset,
  ])
  const hasMatch = match !== null
  const kits = useMatchKits(match?.home.colorSource, match?.away.colorSource)

  const setPinnedPlayer = useCallback((side: TeamSide, playerId?: number) => {
    setPinnedPlayers((current) => updatePinnedPlayer(current, side, playerId))
  }, [])
  const setPinnedHomePlayer = useCallback(
    (playerId?: number) => setPinnedPlayer("home", playerId),
    [setPinnedPlayer]
  )
  const setPinnedAwayPlayer = useCallback(
    (playerId?: number) => setPinnedPlayer("away", playerId),
    [setPinnedPlayer]
  )
  const toggleTacticalPlayer = useCallback((playerId: number) => {
    setTacticalPlayerIds((current) => {
      const next = new Set(current)
      if (next.has(playerId)) next.delete(playerId)
      else next.add(playerId)
      return next
    })
  }, [])
  const clearPinnedPlayers = useCallback(
    () => setPinnedPlayers({ ids: {} }),
    []
  )
  const exploreTourAdapter = useMemo(
    () => ({
      setFocusedPanel,
      setChromeHidden: setIsChromeHidden,
      clearPinnedPlayers,
    }),
    [clearPinnedPlayers]
  )
  const exploreTour = useExploreTour(exploreTourAdapter)

  useEffect(() => {
    if (pinnedPlayers.ids.home == null && pinnedPlayers.ids.away == null) return
    const closePinnedProfiles = (event: PointerEvent) => {
      if (
        document.documentElement.dataset.exploreTourStep ===
        "squad-pin-comparison"
      )
        return
      const target = event.target
      if (
        target instanceof Element &&
        target.closest(
          "[data-player-profile-popup], [data-player-comparison-popup], [data-player-profile-pin]"
        )
      )
        return
      setPinnedPlayers({ ids: {} })
    }
    document.addEventListener("pointerdown", closePinnedProfiles, true)
    return () =>
      document.removeEventListener("pointerdown", closePinnedProfiles, true)
  }, [pinnedPlayers.ids.away, pinnedPlayers.ids.home])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const shortcut = shortcutForKeyboardEvent(event, appSettings.shortcuts)
      if (!shortcut || (shortcut.requiresMatch && !hasMatch)) return

      event.preventDefault()
      switch (shortcut.id) {
        case "zen":
          setIsChromeHidden((current) => !current)
          break
        case "matchStats":
        case "tactical":
        case "heatmap":
        case "formation": {
          const panel = shortcut.id
          setFocusedPanel((current) => (current === panel ? null : panel))
          break
        }
        case "mapMode":
          setSpatialMapView((current) =>
            current === "heatmap" ? "passMap" : "heatmap"
          )
          break
        case "playback":
          window.dispatchEvent(new Event(playbackToggleEventName))
          break
        case "tacticalPreset":
          window.dispatchEvent(new Event(tacticalPresetCycleEventName))
          break
        case "theme":
          if (!schemeLocked) {
            setSchemePreference(resolvedScheme === "dark" ? "light" : "dark")
          }
          break
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [hasMatch, resolvedScheme, schemeLocked, setSchemePreference, setSpatialMapView, appSettings.shortcuts])

  if (!match) {
    return (
      <ConnectionContext.Provider value={connection}>
      <main className="relative flex min-h-svh w-full items-center justify-center overflow-auto bg-background p-6">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_25%,color-mix(in_oklch,var(--primary)_18%,transparent),transparent_38%)]" />
        <div className="relative flex w-full max-w-lg flex-col items-center">
          <Card className="w-full overflow-hidden border-border/70 bg-card/90 p-0 shadow-2xl backdrop-blur-xl">
            <div className="flex flex-col items-center px-8 py-10 text-center sm:px-12">
              <div className="relative mb-5 size-20">
                <FMMatchLensLogo
                  size={80}
                  color="currentColor"
                  className="size-20 text-primary drop-shadow-[0_0_24px_color-mix(in_oklch,var(--primary)_55%,transparent)]"
                  aria-hidden="true"
                />
                <UpdateBadge />
              </div>
              <h1 className="font-fm-universe text-3xl tracking-tight text-foreground">
                FMMatchLens
              </h1>
              {__ONLINE_DEMO_ENABLED__ && (
                <label className="mt-6 flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Switch
                    size="sm"
                    checked={experimentalLiveEnabled}
                    onCheckedChange={setExperimentalLiveEnabled}
                    aria-label={t("timeline.connectMatch")}
                  />
                  <span>{t("timeline.connectMatch")}</span>
                  <Badge variant="outline">
                    {t("timeline.experimentalBadge")}
                  </Badge>
                </label>
              )}
              <Accordion
                className={`${__ONLINE_DEMO_ENABLED__ ? "mt-3" : "mt-6"} w-full max-w-xs rounded-none border-0 bg-transparent`}
              >
                <AccordionItem
                  value="backend"
                  className="border-0 data-open:bg-transparent"
                >
                  <AccordionTrigger className="items-center justify-center px-5 py-1 text-center text-xs font-normal text-muted-foreground hover:text-foreground hover:no-underline [&_[data-slot=accordion-trigger-icon]]:absolute [&_[data-slot=accordion-trigger-icon]]:right-0">
                    <span className="flex min-w-0 items-center justify-center gap-2">
                      <span className="relative flex size-2 shrink-0">
                        {liveConnectionEnabled && (
                          <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                        )}
                        <span
                          className={`relative inline-flex size-2 rounded-full ${liveConnectionEnabled ? "bg-primary" : "bg-muted-foreground/40"}`}
                        />
                      </span>
                      <span className="truncate">
                        {liveConnectionEnabled
                          ? t("timeline.waitingForConnection")
                          : t("timeline.enableLiveConnection")}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="px-0 pb-0">
                    <form
                      className="px-2 pt-1 pb-1 text-left"
                      onSubmit={(event) => {
                        event.preventDefault()
                        applyBackendUrl()
                      }}
                    >
                      <div className="mx-auto flex max-w-64 items-end gap-1">
                        <input
                          id="backend-url"
                          type="text"
                          inputMode="url"
                          value={backendUrlDraft}
                          placeholder={defaultBackendUrl}
                          spellCheck={false}
                          aria-label={t("timeline.backendUrl")}
                          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2.5 text-center font-mono text-[11px] text-foreground shadow-xs transition-colors outline-none placeholder:text-center placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
                          onChange={(event) =>
                            setBackendUrlDraft(event.target.value)
                          }
                          aria-invalid={backendUrlError ? true : undefined}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          variant="ghost"
                          className="px-2 text-muted-foreground"
                        >
                          {t("timeline.applyBackendUrl")}
                        </Button>
                      </div>
                      {backendUrlError && (
                        <p className="mt-1.5 text-[11px] text-destructive">
                          {backendUrlError}
                        </p>
                      )}
                    </form>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
              <div className="mt-2 w-full max-w-xs">
                <ApiConnection key={backendUrl} />
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".fmlens,application/octet-stream"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void openStartupArchive(file)
                  event.target.value = ""
                }}
              />
              <div
                className={`mt-7 flex min-h-44 w-full max-w-sm flex-col items-center justify-center rounded-xl border border-dashed px-5 py-7 transition-colors ${draggingArchive ? "border-primary bg-primary/10" : "border-border bg-background/40"}`}
                onDragEnter={(event) => {
                  event.preventDefault()
                  setDraggingArchive(true)
                }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={(event) => {
                  if (
                    !event.currentTarget.contains(
                      event.relatedTarget as Node | null
                    )
                  )
                    setDraggingArchive(false)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  const file = event.dataTransfer.files[0]
                  if (file) void openStartupArchive(file)
                  else setDraggingArchive(false)
                }}
              >
                <span className="text-xs text-muted-foreground">
                  {t("timeline.dropArchive")}
                </span>
                <div className="mt-4 flex items-center gap-3">
                  {__ONLINE_DEMO_ENABLED__ && (
                    <>
                      <Button
                        type="button"
                        size="lg"
                        variant="outline"
                        className="min-w-32"
                        disabled={isDemoLoading}
                        onClick={() => void openDemoArchive()}
                      >
                        {isDemoLoading
                          ? t("timeline.loadingDemo")
                          : t("timeline.onlineDemo")}
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {t("timeline.archiveChoiceSeparator")}
                      </span>
                    </>
                  )}
                  <Button
                    type="button"
                    size="lg"
                    className="min-w-32"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t("timeline.openArchive")}
                  </Button>
                </div>
              </div>
              {archiveError && (
                <p className="mt-3 text-xs text-destructive">{archiveError}</p>
              )}

              <div className="mt-6 flex items-center gap-2">
                <ThemeToggle />
                <SettingsDialog />
                <Select
                  value={currentLanguage}
                  onValueChange={handleLanguageChange}
                >
                  <SelectTrigger
                    size="sm"
                    className="h-8 w-28"
                    aria-label={t("common.language")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="zh-CN">{t("common.chinese")}</SelectItem>
                    <SelectItem value="en">{t("common.english")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </Card>

          <div className="mt-4 flex w-full flex-col items-center">
            <p className="text-[11px] text-muted-foreground">
              v{__APP_VERSION__} · {__APP_AUTHOR__}
            </p>
            <nav
              aria-label="FMMatchLens project links"
              className="mt-2 flex flex-wrap justify-center gap-2"
            >
              <a
                href={__AUTHOR_BLOG_URL__}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background/60 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                aria-label="Author blog"
              >
                <HugeiconsIcon
                  icon={GlobalIcon}
                  strokeWidth={1.8}
                  className="size-3.5"
                />
                Blog
              </a>
              <a
                href={__GITHUB_PROJECT_URL__}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background/60 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                aria-label="GitHub project"
              >
                <HugeiconsIcon
                  icon={Github01Icon}
                  strokeWidth={1.8}
                  className="size-3.5"
                />
                GitHub
              </a>
              <a
                href={__KOFI_URL__}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[color:color-mix(in_srgb,var(--brand-kofi)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--brand-kofi)_10%,transparent)] px-2.5 text-xs font-semibold text-[color:var(--brand-kofi)] transition-colors hover:border-[color:color-mix(in_srgb,var(--brand-kofi-hover)_60%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--brand-kofi-hover)_20%,transparent)] focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--brand-kofi)_30%,transparent)] focus-visible:outline-none"
                aria-label={__KOFI_LABEL__}
              >
                <HugeiconsIcon
                  icon={Coffee01Icon}
                  strokeWidth={2}
                  className="size-3.5"
                />
                Ko-fi
              </a>
            </nav>
          </div>
        </div>
      </main>
    </ConnectionContext.Provider>
    )
  }
  const homePlayers = match.players.filter((player) => player.team === "home")

  const awayPlayers = match.players.filter((player) => player.team === "away")
  const pinnedHomePlayer = homePlayers.find(
    (player) => player.id === pinnedPlayers.ids.home
  )
  const pinnedAwayPlayer = awayPlayers.find(
    (player) => player.id === pinnedPlayers.ids.away
  )
  const comparisonOpen = pinnedHomePlayer != null && pinnedAwayPlayer != null
  const playerDetailsPlayer = playerDetailsOverlay
    ? match.players.find((player) => (
        player.id === playerDetailsOverlay.playerId &&
        player.team === playerDetailsOverlay.side
      ))
    : undefined
  const playerDetailsLiveMovement = playerDetailsOverlay && !isReplayMode
    ? liveMotionSource.getPlayerMovement(playerDetailsOverlay.playerId)
    : undefined

  return (
    <ConnectionContext.Provider value={connection}>
    <main className="scrollbar-hidden h-svh w-full overflow-auto bg-background p-4 sm:p-6">
      <MatchKitSymbols kits={kits} />
      {exploreTour.Tour}
      {exploreTour.spotlightLayer}
      {exploreTour.cueLayer}
      <Suspense
        fallback={
          <div className="grid h-full place-items-center text-sm text-muted-foreground">
            {t("timeline.loadingDemo")}
          </div>
        }
      >
        <MotionConfig reducedMotion="user" transition={layoutTransition}>
          <motion.div
            data-tour="dashboard"
            data-player-profile-blur-scope
            data-chrome-hidden={isChromeHidden || undefined}
            className={`relative grid h-full min-h-0 w-full min-w-0 grid-cols-1 gap-x-2 md:min-w-[1360px] ${
              isChromeHidden
                ? "grid-rows-[minmax(0,1fr)] gap-y-0"
                : "grid-rows-[64px_minmax(0,1fr)_88px] gap-y-2"
            }`}
          >
            {/* Score header */}
            <motion.div
              data-player-profile-blur-target
              initial={false}
              animate={{
                opacity: isChromeHidden ? 0 : 1,
                y: isChromeHidden ? -4 : 0,
              }}
              transition={cardTransition}
              aria-hidden={isChromeHidden}
              inert={isChromeHidden ? true : undefined}
              layout
              className={`${isChromeHidden ? "pointer-events-none absolute inset-x-0 top-0 h-16" : "relative min-h-0"} overflow-hidden`}
            >
              <Card className="h-full min-h-0 border-transparent bg-transparent p-0 shadow-none">
                <ScoreHeader
                  match={match}
                  getReportContext={() => ({
                    movementFrames: tacticalReplayFrames,
                    pomMovement: !isReplayMode && match.pomUid
                      ? (() => {
                          const player = match.players.find((candidate) => candidate.uid === match.pomUid)
                          return player ? liveMotionSource.getPlayerMovement(player.id) : undefined
                        })()
                      : undefined,
                  })}
                  onStartExploreTour={exploreTour.start}
                  showExploreTourHint={exploreTour.showHint}
                  exploreTourActive={exploreTour.active}
                />
              </Card>
            </motion.div>

            {/* Main layout: home squad | central dashboard | away squad */}
            <motion.div
              data-tour="squads"
              data-tour-tactical-focus={isTacticalFocusMode || undefined}
              layout
              transition={layoutTransition}
              className="grid min-h-0 min-w-0 grid-cols-1 gap-2 md:grid-cols-[minmax(260px,1fr)_minmax(0,6fr)_minmax(260px,1fr)]"
            >
              {/* Home squad */}
              <Card
                data-squad-panel
                data-tour="squad-panel"
                data-side="home"
                className="min-h-0 min-w-0 overflow-hidden p-0"
              >
                <SquadPanel
                  title={match.home.name}
                  pomUid={match.isFullTime ? match.pomUid : undefined}
                  teamUid={match.home.uid}
                  side="home"
                  keyStatSelection={keyStatSelection}
                  onKeyStatSelectionChange={setKeyStatSelection}
                  keyStatOrder={keyStatOrder}
                  onKeyStatOrderChange={setKeyStatOrder}
                  players={homePlayers}
                  allPlayers={match.players}
                  events={match.events}
                  teamColor={match.home.color}
                  pinnedPlayerId={pinnedHomePlayer?.id}
                  attackingOpponent={
                    pinnedPlayers.attackingSide === "away"
                      ? pinnedAwayPlayer
                      : undefined
                  }
                  profilePopupSuppressed={comparisonOpen}
                  onPinnedPlayerChange={setPinnedHomePlayer}
                  detailsPinnedPlayerId={
                    playerDetailsOverlay?.pinned && playerDetailsOverlay.side === "home"
                      ? playerDetailsOverlay.playerId
                      : undefined
                  }
                  onPlayerDetailsPreview={previewPlayerDetails}
                  onPlayerDetailsPreviewEnd={finishPlayerDetailsPreview}
                  onPlayerDetailsPin={pinPlayerDetails}
                  tacticalSelectionActive={
                    isTacticalFocusMode &&
                    tacticalEventFilterMode === "individual"
                  }
                  tacticalSelectedPlayerIds={tacticalPlayerIds}
                  onTacticalPlayerToggle={toggleTacticalPlayer}
                />
              </Card>

              {/* Central dashboard */}
              <motion.div
                data-tour="dashboard-main"
                data-dashboard-focus={focusedPanel ?? "none"}
                layout
                transition={layoutTransition}
                className={`relative grid min-h-0 min-w-0 gap-2 ${
                  focusedPanel != null
                    ? "grid-rows-1"
                    : "grid-rows-2 md:grid-rows-[minmax(0,0.8fr)_minmax(0,1.25fr)]"
                }`}
              >
                {/* Top row: momentum | xG | formation */}
                <motion.div
                  data-player-profile-blur-target
                  layout
                  initial={false}
                  animate={{
                    opacity:
                      focusedPanel != null && focusedPanel !== "formation"
                        ? 0
                        : 1,
                  }}
                  transition={cardTransition}
                  aria-hidden={
                    focusedPanel != null && focusedPanel !== "formation"
                  }
                  inert={
                    focusedPanel != null && focusedPanel !== "formation"
                      ? true
                      : undefined
                  }
                  className={`${
                    focusedPanel != null && focusedPanel !== "formation"
                      ? "hidden"
                      : "grid"
                  } min-h-0 min-w-0 grid-cols-1 gap-2 overflow-hidden ${
                    focusedPanel === "formation"
                      ? ""
                      : "md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,3fr)]"
                  }`}
                >
                  <AnimatedDashboardCard active={focusedPanel !== "formation"}>
                    {focusedPanel == null && <Momentum match={match} />}
                  </AnimatedDashboardCard>

                  <AnimatedDashboardCard active={focusedPanel !== "formation"}>
                    {focusedPanel == null && <XgTimeline match={match} />}
                  </AnimatedDashboardCard>

                  <AnimatedDashboardCard>
                    <div data-tour="formation-panel" className="h-full min-h-0">
                      <FormationPitch
                        match={match}
                        kits={kits}
                        isFocusMode={focusedPanel === "formation"}
                      />
                    </div>
                  </AnimatedDashboardCard>
                </motion.div>

                {/* Bottom row: stats | tactical board | zone */}
                <motion.div
                  data-player-profile-blur-target
                  layout
                  initial={false}
                  animate={{
                    opacity: focusedPanel === "formation" ? 0 : 1,
                  }}
                  transition={cardTransition}
                  aria-hidden={focusedPanel === "formation"}
                  inert={focusedPanel === "formation" ? true : undefined}
                  className={`${focusedPanel === "formation" ? "hidden" : "grid"} min-h-0 min-w-0 grid-cols-1 gap-2 overflow-hidden ${
                    focusedPanel == null
                      ? "md:grid-cols-[minmax(180px,2.2fr)_minmax(0,6fr)_minmax(220px,2.5fr)]"
                      : ""
                  }`}
                >
                  <AnimatedDashboardCard
                    active={
                      focusedPanel == null || focusedPanel === "matchStats"
                    }
                  >
                    <MatchStatsPanel
                      match={match}
                      isFocusMode={focusedPanel === "matchStats"}
                    />
                  </AnimatedDashboardCard>

                  <AnimatedDashboardCard
                    active={focusedPanel == null || focusedPanel === "tactical"}
                    tacticalBoard
                  >
                    <div data-tour="tactical-panel" className="h-full min-h-0">
                      <TacticalBoard
                        match={match}
                        loadTickFrames={loadTacticalFrames}
                        isFocusMode={isTacticalFocusMode}
                        isPanelActive={
                          focusedPanel == null || focusedPanel === "tactical"
                        }
                        liveMotionSource={liveMotionSource}
                        replayMotionSource={
                          isReplayMode ? replayMotionSource : undefined
                        }
                        isLiveSource={
                          replayMatch === null && liveConnectionEnabled
                        }
                        eventFilterMode={tacticalEventFilterMode}
                        selectedPlayerIds={tacticalPlayerIds}
                        onEventFilterModeChange={setTacticalEventFilterMode}
                      />
                    </div>
                  </AnimatedDashboardCard>

                  <AnimatedDashboardCard
                    active={focusedPanel == null || focusedPanel === "heatmap"}
                  >
                    <div data-tour="heatmap-panel" className="h-full min-h-0">
                      <SpatialMapPanel
                        match={match}
                        isFocusMode={focusedPanel === "heatmap"}
                        view={spatialMapView}
                        onViewChange={setSpatialMapView}
                      />
                    </div>
                  </AnimatedDashboardCard>
                </motion.div>
                {comparisonOpen && (
                  <PlayerComparisonPopup
                    leftPlayer={pinnedHomePlayer}
                    rightPlayer={pinnedAwayPlayer}
                    leftColor={match.home.color ?? "var(--team-home-fallback)"}
                    rightColor={match.away.color ?? "var(--team-away-fallback)"}
                  />
                )}
              </motion.div>

              {/* Away squad */}
              <Card
                data-squad-panel
                data-tour="squad-panel"
                data-side="away"
                className="min-h-0 min-w-0 overflow-hidden p-0"
              >
                <SquadPanel
                  title={match.away.name}
                  pomUid={match.isFullTime ? match.pomUid : undefined}
                  teamUid={match.away.uid}
                  side="away"
                  keyStatSelection={keyStatSelection}
                  onKeyStatSelectionChange={setKeyStatSelection}
                  keyStatOrder={keyStatOrder}
                  onKeyStatOrderChange={setKeyStatOrder}
                  players={awayPlayers}
                  allPlayers={match.players}
                  events={match.events}
                  teamColor={match.away.color}
                  pinnedPlayerId={pinnedAwayPlayer?.id}
                  attackingOpponent={
                    pinnedPlayers.attackingSide === "home"
                      ? pinnedHomePlayer
                      : undefined
                  }
                  profilePopupSuppressed={comparisonOpen}
                  onPinnedPlayerChange={setPinnedAwayPlayer}
                  detailsPinnedPlayerId={
                    playerDetailsOverlay?.pinned && playerDetailsOverlay.side === "away"
                      ? playerDetailsOverlay.playerId
                      : undefined
                  }
                  onPlayerDetailsPreview={previewPlayerDetails}
                  onPlayerDetailsPreviewEnd={finishPlayerDetailsPreview}
                  onPlayerDetailsPin={pinPlayerDetails}
                  tacticalSelectionActive={
                    isTacticalFocusMode &&
                    tacticalEventFilterMode === "individual"
                  }
                  tacticalSelectedPlayerIds={tacticalPlayerIds}
                  onTacticalPlayerToggle={toggleTacticalPlayer}
                />
              </Card>
            </motion.div>

            {/* Match timeline */}
            <motion.div
              data-player-profile-blur-target
              initial={false}
              animate={{
                opacity: isChromeHidden ? 0 : 1,
                y: isChromeHidden ? 4 : 0,
              }}
              transition={cardTransition}
              aria-hidden={isChromeHidden}
              inert={isChromeHidden ? true : undefined}
              layout
              className={`${isChromeHidden ? "pointer-events-none absolute inset-x-0 bottom-0 h-[88px]" : "relative min-h-0"} overflow-hidden`}
            >
              <Card className="h-full min-h-0 border-transparent bg-transparent p-0 shadow-none">
                <MatchTimeline
                  match={match}
                  initialLocalArchive={startupArchive}
                  localConnectionEnabled={liveConnectionEnabled && (allowLegacy || !!v1?.caps.archives || !!v1?.caps.legacy)}
                  backendUrl={backendUrl}
                  onReplayFrame={showReplayFrame}
                  onReplayFramesChange={setTacticalReplayFrames}
                  replayMotionSource={replayMotionSource}
                  onLive={returnToLive}
                />
              </Card>
            </motion.div>
          </motion.div>
        </MotionConfig>
      </Suspense>
      <AnimatePresence>
        {playerDetailsOverlay && playerDetailsPlayer && (
          <PlayerMatchDetailsPopup
          key="shared-player-details"
          player={playerDetailsPlayer}
          side={playerDetailsOverlay.side}
          pinned={playerDetailsOverlay.pinned}
          teamColor={
            (playerDetailsOverlay.side === "home" ? match.home.color : match.away.color) ??
            (playerDetailsOverlay.side === "home" ? "var(--team-home-fallback)" : "var(--team-away-fallback)")
          }
          panelElement={playerDetailsOverlay.panelElement}
          anchorElement={playerDetailsOverlay.anchorElement}
          matchMinute={match.clock.minute}
          matchTick={match.clock.elapsedTick}
          movementFrames={tacticalReplayFrames}
          movementAnalysis={playerDetailsLiveMovement}
          heatmaps={match.heatmaps}
          pitchDimensions={match.pitchDimensions}
          onPointerEnter={cancelPlayerDetailsClose}
          onPointerLeave={() => finishPlayerDetailsPreview(
            playerDetailsOverlay.side,
            playerDetailsOverlay.playerId,
          )}
          onClose={closePlayerDetails}
          />
        )}
      </AnimatePresence>
    </main>
    </ConnectionContext.Provider>
  )
}

function colorSourceFromCss(color?: string) {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return undefined
  return { backgroundColour: Number.parseInt(color.slice(1), 16) }
}

function lowerBoundFrameTick(frames: readonly RealtimeFrame[], tick: number) {
  let low = 0
  let high = frames.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (frames[middle].tick < tick) low = middle + 1
    else high = middle
  }
  return low
}

export default App
