import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import type { ArchivePage, ArchiveSummary } from "@/api/archiveTypes"
import { parseLocalArchive } from "@/api/localArchive"
import type { RealtimeFrame } from "@/api/realtimeMatch"
import type { ReplayMotionSource } from "@/api/replay/replayMotionSource"
import type { ReplayArchive } from "@/api/replay/replayTypes"
import { fetchServerArchive } from "@/api/serverArchive"
import type { V1Client } from "@/api/v1Client"
import { catalogFor } from "@/components/match-library/v1Repository"
import { useReplaySession } from "@/hooks/useReplaySession"
import type { RatingWeightConfiguration } from "@/lib/ratingCalculator"
import type { MatchSnapshot } from "@/types/match"

const emptyFrames: readonly RealtimeFrame[] = []

type ActiveArchive = {
  id: string
  archive: ReplayArchive
  summary?: ArchiveSummary
}

type ArchiveLoadKind = "local" | "server" | "demo"

function localArchiveId(archive: ReplayArchive) {
  return `local:${archive.summary.matchId}:${archive.summary.fileName}`
}

export function useMatchArchiveSelection({
  api,
  replayMotionSource,
  ratingConfiguration,
  onReplayFrame,
  onLive,
}: {
  api?: V1Client
  replayMotionSource: ReplayMotionSource
  ratingConfiguration?: RatingWeightConfiguration
  onReplayFrame: (snapshot: MatchSnapshot) => void
  onLive: () => void
}) {
  const { t, i18n } = useTranslation()
  const catalog = api?.caps.archives ? catalogFor(api) : undefined
  const [catalogPage, setCatalogPage] = useState<{
    catalog: NonNullable<typeof catalog>
    page: ArchivePage
  }>()
  const page = catalogPage?.catalog === catalog ? catalogPage?.page : undefined
  const [refreshing, setRefreshing] = useState(false)
  const [active, setActive] = useState<ActiveArchive>()
  const [localArchive, setLocalArchive] = useState<ReplayArchive>()
  const [selectedArchivePage, setSelectedArchivePage] = useState(0)
  const [loading, setLoading] = useState<ArchiveLoadKind>()
  const [archiveError, setArchiveError] = useState("")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pageRequest = useRef<AbortController | null>(null)
  const loadRequest = useRef<AbortController | null>(null)
  const serverLoadRequest = useRef<AbortController | null>(null)
  const { prepare, activate, advanceTo, dispose, preprocessing, progress } =
    useReplaySession(onReplayFrame, catalog != null, ratingConfiguration)

  const refresh = useCallback(
    async (requestedPage: number, explicit = false) => {
      if (!catalog) return
      pageRequest.current?.abort()
      const request = new AbortController()
      pageRequest.current = request
      setRefreshing(true)
      try {
        if (explicit) await catalog.refresh(request.signal)
        const result = await catalog.compact(requestedPage, request.signal)
        if (!request.signal.aborted) setCatalogPage({ catalog, page: result })
      } catch {
        // Keep the last successful list available for this connection.
      } finally {
        if (pageRequest.current === request) {
          pageRequest.current = null
          setRefreshing(false)
        }
      }
    },
    [catalog]
  )

  useEffect(() => () => pageRequest.current?.abort(), [catalog])
  useEffect(() => () => serverLoadRequest.current?.abort(), [catalog])
  useEffect(() => () => loadRequest.current?.abort(), [])

  const activateArchive = (source: ActiveArchive) => {
    replayMotionSource.setFrames(source.archive.frames)
    replayMotionSource.setPlaying(false)
    replayMotionSource.seek(0)
    activate(source.archive)
    setActive(source)
  }

  const loadArchive = async (
    kind: ArchiveLoadKind,
    read: (
      signal: AbortSignal
    ) => Promise<Awaited<ReturnType<typeof fetchServerArchive>>>,
    serverId?: string,
    compactPage?: number
  ) => {
    loadRequest.current?.abort()
    const request = new AbortController()
    loadRequest.current = request
    serverLoadRequest.current = kind === "server" ? request : null
    const { signal } = request
    setLoading(kind)
    setArchiveError("")
    try {
      const { parsed, summary } = await read(signal)
      signal.throwIfAborted()
      const archive = await prepare(
        {
          summary: parsed.archive,
          metadata: parsed.metadata,
          metadataTimeline: parsed.metadataTimeline,
          frames: parsed.frames,
          ratingConfiguration: parsed.ratingConfiguration,
        },
        signal
      )
      if (!archive || signal.aborted) return
      if (archive.frameCount === 0)
        throw new Error(t("timeline.archiveReadFailed"))
      if (serverId == null) setLocalArchive(archive)
      else setSelectedArchivePage(compactPage ?? 0)
      activateArchive({
        id: serverId ?? localArchiveId(archive),
        archive,
        summary: serverId == null ? undefined : summary,
      })
    } catch (error) {
      if (signal.aborted) return
      setArchiveError(
        kind === "server"
          ? t("timeline.serverArchiveReadFailed")
          : kind === "demo"
            ? t("timeline.demoArchiveReadFailed")
            : error instanceof Error
              ? error.message
              : t("timeline.localArchiveReadFailed")
      )
    } finally {
      if (serverLoadRequest.current === request)
        serverLoadRequest.current = null
      if (loadRequest.current === request) {
        loadRequest.current = null
        setLoading(undefined)
      }
    }
  }

  const openLocalArchive = (file: File) =>
    loadArchive("local", async () => {
      if (!file.name.toLowerCase().endsWith(".fmlens"))
        throw new Error(t("timeline.chooseArchive"))
      const parsed = await parseLocalArchive(
        await file.arrayBuffer(),
        file.name
      )
      return { parsed, summary: parsed.archive }
    })

  const openDemoArchive = (url: string) =>
    loadArchive("demo", async (signal) => {
      const response = await fetch(url, { signal, cache: "force-cache" })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const parsed = await parseLocalArchive(
        await response.arrayBuffer(),
        "online-demo.fmlens"
      )
      return { parsed, summary: parsed.archive }
    })

  const cancelLoad = () => {
    loadRequest.current?.abort()
    loadRequest.current = null
    setLoading(undefined)
    setArchiveError("")
  }

  const selectSource = (id: string, compactPage?: number) => {
    if (!id) {
      cancelLoad()
      setActive(undefined)
      replayMotionSource.clear()
      dispose()
      onLive()
    } else if (localArchive && id === localArchiveId(localArchive)) {
      cancelLoad()
      activateArchive({ id, archive: localArchive })
    } else if (id === active?.id) {
      cancelLoad()
      if (compactPage != null) setSelectedArchivePage(compactPage)
    } else if (api && catalog) {
      void loadArchive(
        "server",
        (signal) => fetchServerArchive(api, id, signal),
        id,
        compactPage ?? page?.page
      )
    }
  }

  const busy = loading != null || preprocessing
  return {
    active,
    frames: active?.archive.frames ?? emptyFrames,
    advanceTo,
    preprocessing,
    progress,
    busy,
    loading,
    archiveError,
    fileInputRef,
    openLocalArchive,
    openDemoArchive,
    pickerProps: {
      archives: page?.items ?? [],
      page: page?.page ?? 0,
      pageCount: page?.pageCount ?? 1,
      totalCount: page?.totalCount ?? 0,
      selectedId: active?.id ?? "",
      selectedArchive: active?.summary,
      selectedArchivePage,
      localArchive,
      busy,
      refreshing,
      archiveError,
      locale: i18n.resolvedLanguage ?? i18n.language,
      onSelectLive: () => selectSource(""),
      onSelectArchive: selectSource,
      onSelectLocalArchive: () => {
        if (localArchive) selectSource(localArchiveId(localArchive))
      },
      onOpenLocalFile: () => fileInputRef.current?.click(),
      onDropLocalFile: (file: File) => void openLocalArchive(file),
      onRefresh: () => void refresh(page?.page ?? 0, true),
      onPageChange: (requestedPage: number) => void refresh(requestedPage),
    },
  }
}
