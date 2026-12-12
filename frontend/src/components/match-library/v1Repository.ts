import type { ArchiveSummary, ArchivePage } from "@/api/archiveTypes"
import type {
  ArchiveItem,
  ArchivePreview,
  Catalog,
  LibraryStatus,
  PreferenceChange,
  PreferenceVersion,
  Refresh,
} from "@/api/v1.types"
import { V1Client, V1Error } from "@/api/v1Client"
import { graphicsAssetUrl } from "@/api/realtimeMatch"
import type { LibraryRepository, MatchArchive } from "./types"
import { queryLibrary, toLibraryArchive } from "./repository"

type Pending<T> = {
  controller: AbortController
  users: number
  work: Promise<T>
}

// Cancelling a dialog detaches just that reader. The last reader owns network cancellation.
function shared<T>(
  tasks: Map<string, Pending<T>>,
  key: string,
  read: (s: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  signal?.throwIfAborted()
  let task = tasks.get(key)
  if (!task) {
    const controller = new AbortController()
    task = { controller, users: 0, work: read(controller.signal) }
    tasks.set(key, task)
    const done = () => {
      if (tasks.get(key) === task) tasks.delete(key)
    }
    void task.work.then(done, done)
  }
  const item = task
  item.users++
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      if (--item.users === 0) {
        tasks.delete(key)
        item.controller.abort()
      }
      reject(signal?.reason)
    }
    signal?.addEventListener("abort", abort, { once: true })
    item.work
      .then(resolve, reject)
      .finally(() => signal?.removeEventListener("abort", abort))
  })
}

function summary(item: ArchiveItem): ArchiveSummary {
  return {
    matchId: item.id,
    fileName: item.fileName,
    startedUnixMilliseconds: Number(item.startedUnixMilliseconds),
    fileSizeBytes: Number(item.fileSizeBytes),
    ended: true,
    frameCount: item.frameCount,
    firstTick: item.firstTick,
    lastTick: item.lastTick,
    homeName: item.homeName ?? undefined,
    awayName: item.awayName ?? undefined,
    homeClubUid: item.homeClubUid ?? undefined,
    awayClubUid: item.awayClubUid ?? undefined,
    matchDate: item.matchDate ?? undefined,
    competitionUid: item.competitionUid ?? undefined,
    competitionName: item.competitionName ?? undefined,
    stageName: item.stageName,
    roundName: item.roundName,
    legName: item.legName,
    homeGoals: item.homeGoals,
    awayGoals: item.awayGoals,
    homeManagerIsHumanControlled:
      item.homeManagerIsHumanControlled ?? undefined,
    awayManagerIsHumanControlled:
      item.awayManagerIsHumanControlled ?? undefined,
    playerResult: (item.playerResult ??
      undefined) as ArchiveSummary["playerResult"],
    duplicateGroupId: item.duplicateGroupId
      ? Number(item.duplicateGroupId)
      : null,
    favorite: item.favorite,
    lastViewedAt: item.lastViewedAt ? Number(item.lastViewedAt) : undefined,
  }
}

function decorate(match: MatchArchive, data: ArchivePreview): MatchArchive {
  const { home, away, playerOfTheMatch: player } = data
  const total = (home?.possessionTime ?? 0) + (away?.possessionTime ?? 0)
  return {
    ...match,
    homeXg: home?.xg,
    awayXg: away?.xg,
    homeShots: home?.shots,
    awayShots: away?.shots,
    homePossession:
      home && total > 0
        ? Math.round((home.possessionTime * 100) / total)
        : undefined,
    homePreviewStats: home ?? undefined,
    awayPreviewStats: away ?? undefined,
    playerOfTheMatch: player
      ? {
          name: player.name ?? String(player.uid),
          side: player.side === "home" ? "home" : "away",
          rating: player.rating,
          portraitUrl: graphicsAssetUrl("person", player.uid, "portrait"),
        }
      : undefined,
  }
}

interface CatalogRepository extends LibraryRepository {
  compact(page: number, signal: AbortSignal): Promise<ArchivePage>
  refresh(signal: AbortSignal): Promise<void>
}
const repositories = new WeakMap<V1Client, CatalogRepository>()
export function catalogFor(api: V1Client) {
  let value = repositories.get(api)
  if (!value) {
    value = create(api)
    repositories.set(api, value)
  }
  return value
}

function create(api: V1Client): CatalogRepository {
  const key = `fmmatchlens.library:${api.base}`
  const prefs: {
    favorites: Record<string, boolean>
    viewed: Record<string, number>
  } = { favorites: {}, viewed: {} }
  try {
    const existing = JSON.parse(localStorage.getItem(key) ?? "null")
    prefs.favorites = existing?.favorites ?? {}
    prefs.viewed = existing?.viewed ?? {}
  } catch {
    /* Private browsing may disallow storage. */
  }
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify(prefs))
    } catch {
      /* Keep in-memory values for this tab. */
    }
  }
  const lists = new Map<string, Pending<Catalog>>()
  const previews = new Map<string, Pending<ArchivePreview>>()
  const cache = new Map<string, ArchivePreview>()
  const scans = new Map<string, Pending<void>>()
  const known = new Map<string, ArchiveItem>()
  let revision = "",
    version: string | null = null,
    generation = 0,
    write = Promise.resolve()
  api.onLibraryChange(() => {
    generation++
    cache.clear()
  })
  async function list(path: string, signal?: AbortSignal) {
    const stamp = generation
    const page = await shared(
      lists,
      stamp + ":" + path,
      (s) => api.json<Catalog>(path, { signal: s }),
      signal
    )
    signal?.throwIfAborted()
    if (!revision || BigInt(revision) <= BigInt(page.revision)) {
      if (page.revision !== revision) cache.clear()
      revision = page.revision
      if (stamp === generation || !version) version = page.preferenceRevision
      for (const row of page.items) known.set(row.id, row)
    }
    return page
  }

  function sync(changes: PreferenceChange[]) {
    const run = write.then(async () => {
      const remote = changes.filter((c) => known.get(c.id)?.databaseRef)
      if (remote.length) {
        if (!version) throw new V1Error(412)
        const body = JSON.stringify({ changes: remote })
        const headers = {
          "Content-Type": "application/json",
          "If-Match": `"${version}"`,
          "Idempotency-Key": Array.from(
            crypto.getRandomValues(new Uint32Array(4))
          ).join("-"),
        }
        const send = () =>
          api.json<PreferenceVersion>("library/preferences", {
            method: "PATCH",
            headers,
            body,
          })
        const result = await send().catch((e) => {
          if (e instanceof V1Error) throw e
          return send()
        })
        version = result.preferenceRevision
        generation++
      }
      for (const c of changes) {
        const row = known.get(c.id)
        const aliases = [c.id, row?.legacyRef, row?.databaseRef].filter(
          (id): id is string => !!id
        )
        for (const alias of aliases) {
          if (c.favorite !== undefined) prefs.favorites[alias] = c.favorite
          if (c.viewed)
            prefs.viewed[alias] = Math.max(
              Number(c.viewed),
              prefs.viewed[alias] ?? 0
            )
        }
      }
      save()
    })
    write = run.catch(() => {})
    return run
  }
  async function scan(signal: AbortSignal) {
    const target = await api.json<Refresh>("library/refresh", {
      method: "POST",
      signal,
    })
    for (let i = 0; i < 240; i++) {
      signal.throwIfAborted()
      const status = await api.json<LibraryStatus>("library/status", { signal })
      if (
        status.indexed !== target.indexed ||
        BigInt(status.completedScanId) >= BigInt(target.scanId)
      )
        return
      if (BigInt(status.failedScanId) >= BigInt(target.scanId))
        throw new Error("Archive scan failed")
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error("Archive scan timed out")
  }

  return {
    async compact(page, signal) {
      const result = await list(
        `archives?page=${page}&pageSize=5&sort=startedAt`,
        signal
      )
      const meta = api.metadata
      return {
        page: result.page,
        pageSize: result.pageSize,
        totalCount: result.totalCount,
        pageCount: result.pageCount,
        items: result.items.map((item) =>
          meta &&
          meta.matchId === item.legacyRef &&
          api.live?.matchId === meta.matchId
            ? {
                ...summary(item),
                homeName: meta.home.name,
                awayName: meta.away.name,
                matchDate: meta.matchDate,
              }
            : summary(item)
        ),
      }
    },
    refresh(signal) {
      return shared(scans, "refresh", scan, signal)
    },
    async list(q, signal) {
      await write
      const ids =
        q.scope === "favorites" || q.scope === "recent"
          ? Object.keys(
              q.scope === "favorites" ? prefs.favorites : prefs.viewed
            ).filter((id) => q.scope !== "favorites" || prefs.favorites[id])
          : []
      const params = new URLSearchParams({ include: "counts,facets" })
      for (const [k, v] of Object.entries(q))
        if (k !== "saveId" && v !== null && v !== "") params.set(k, String(v))
      // Fetch the complete scope before applying filters when local preferences contribute rows.
      // Keep local IDs bounded and deduplicate rows shared by batches.
      const localScope = ids.length > 0
      if (localScope) {
        for (const name of ["competitionUid", "search", "from", "to"])
          params.delete(name)
      }
      const matches = new Map<string, MatchArchive>()
      let result: Catalog
      let start = 0
      do {
        if (ids.length)
          params.set("localIds", ids.slice(start, start + 100).join(","))
        if (localScope) {
          params.set("pageSize", "200")
          params.set("page", "0")
        }
        for (;;) {
          result = await list("archives?" + params, signal)
          for (const row of result.items) {
            const aliases = [row.id, row.databaseRef, row.legacyRef].filter(
              (id): id is string => !!id
            )
            const localFavorite = aliases
              .map((id) => prefs.favorites[id])
              .find((value) => typeof value === "boolean")
            const favorite = row.databaseRef
              ? row.favorite
              : (localFavorite ?? row.favorite)
            const lastViewedAt = row.databaseRef
              ? Number(row.lastViewedAt) || undefined
              : Math.max(
                  Number(row.lastViewedAt),
                  ...aliases.map((id) => prefs.viewed[id] || 0)
                ) || undefined
            matches.set(row.id, {
              ...toLibraryArchive(summary(row)),
              favorite,
              lastViewedAt,
            })
          }
          if (!localScope || result.page + 1 >= result.pageCount) break
          params.set("page", String(result.page + 1))
        }
        start += 100
      } while (start < ids.length)
      signal?.throwIfAborted()
      const { counts, facets } = result
      if (!counts || !facets) throw new Error("Missing catalog facets")
      const items = [...matches.values()]
      const common = {
        totalLibrary: counts.totalLibrary,
        storageBytes: Number(counts.storageBytes),
        seasons: facets.seasons,
        saves: [],
      }
      if (localScope) return { ...queryLibrary(items, q), ...common }
      return {
        ...common,
        items,
        totalCount: result.totalCount,
        page: result.page,
        pageCount: result.pageCount,
        scopeCount: counts.scopeCount,
        competitions: facets.competitions.map((c) => ({
          ...c,
          short: c.name,
          color: "var(--foreground)",
          logo: c.uid ? graphicsAssetUrl("comp", c.uid, "logo") : undefined,
        })),
      }
    },
    async preview(match, signal) {
      signal?.throwIfAborted()
      const id = match.matchId,
        key = revision + ":" + id
      const found = cache.get(key)
      if (found) return decorate(match, found)
      const data = await shared(
        previews,
        key,
        (s) =>
          api.json<ArchivePreview>(
            `archives/${encodeURIComponent(id)}/preview`,
            { signal: s }
          ),
        signal
      )
      signal?.throwIfAborted()
      if (data.id !== id) throw new Error("Preview mismatch")
      if (cache.size >= 64) cache.delete(cache.keys().next().value!)
      cache.set(key, data)
      return decorate(match, data)
    },
    setFavorite(ids, value) {
      return sync([...new Set(ids)].map((id) => ({ id, favorite: value })))
    },
    markViewed(id) {
      return sync([{ id, viewed: String(Date.now()) }])
    },
  }
}
