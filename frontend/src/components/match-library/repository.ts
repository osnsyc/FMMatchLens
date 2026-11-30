import type { ArchivePage, ArchiveSummary } from "@/api/archiveTypes"
import {
  archivedAssetUrl,
  graphicsAssetUrl,
  type RealtimeFrame,
  type RealtimeMatchMetadata,
} from "@/api/realtimeMatch"
import { presentArchive } from "@/components/archivePresentation"
import type {
  Competition,
  LibraryQuery,
  LibraryRepository,
  LibraryResult,
  MatchArchive,
} from "./types"

type Preferences = {
  favorites: Record<string, boolean>
  viewed: Record<string, number>
}

export function toLibraryArchive(archive: ArchiveSummary): MatchArchive {
  const item = presentArchive(archive, undefined, "en", "—", "—")
  // Older files carry their date and team names only in the file name.
  const matchDate =
    archive.matchDate?.slice(0, 10) ??
    /^\d{4}-\d{2}-\d{2}/.exec(archive.fileName ?? "")?.[0] ??
    ""
  const year = Number(matchDate.slice(0, 4))
  const startYear = Number(matchDate.slice(5, 7)) >= 7 ? year : year - 1
  return {
    ...archive,
    homeName: item.home,
    awayName: item.away,
    homeLogo:
      archive.homeClubUid != null
        ? graphicsAssetUrl("club", archive.homeClubUid, "logo")
        : undefined,
    awayLogo:
      archive.awayClubUid != null
        ? graphicsAssetUrl("club", archive.awayClubUid, "logo")
        : undefined,
    matchDate,
    season: year ? `${startYear}/${String(startYear + 1).slice(-2)}` : "—",
    saveId: "all",
    competitionUid: archive.competitionUid ?? 0,
    competitionName: item.competitionName ?? "—",
    competitionLogoPath:
      archive.competitionUid != null
        ? graphicsAssetUrl("comp", archive.competitionUid, "logo")
        : archivedAssetUrl(archive.competitionLogoPath),
    favorite: false,
  }
}

export function queryLibrary(
  all: MatchArchive[],
  q: LibraryQuery
): LibraryResult {
  const base = all.filter((m) => q.season === "all" || q.season === m.season)
  const scoped = base.filter(
    (m) =>
      q.scope === "all" ||
      (q.scope === "mine" &&
        (m.homeManagerIsHumanControlled ||
          m.awayManagerIsHumanControlled ||
          !!m.playerResult)) ||
      (q.scope === "favorites" && m.favorite) ||
      (q.scope === "recent" && !!m.lastViewedAt)
  )
  const competitions = new Map<number, Competition>()
  for (const m of scoped) {
    const c = competitions.get(m.competitionUid)
    if (c) c.count++
    else
      competitions.set(m.competitionUid, {
        uid: m.competitionUid,
        name: m.competitionName,
        short: m.competitionName,
        logo: m.competitionLogoPath,
        color: "var(--foreground)",
        count: 1,
      })
  }
  const terms = q.search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const rows = scoped.filter(
    (m) =>
      (q.competitionUid === null || q.competitionUid === m.competitionUid) &&
      (!q.from || m.matchDate >= q.from) &&
      (!q.to || (!!m.matchDate && m.matchDate <= q.to)) &&
      terms.every((term) =>
        `${m.homeName} ${m.awayName} ${m.competitionName} ${m.matchDate} ${m.homeGoals}-${m.awayGoals}`
          .toLocaleLowerCase()
          .includes(term)
      )
  )
  rows.sort((a, b) => {
    const va = q.sort === "goals" ? a.homeGoals + a.awayGoals : a[q.sort]
    const vb = q.sort === "goals" ? b.homeGoals + b.awayGoals : b[q.sort]
    return (
      (typeof va === "number" && typeof vb === "number"
        ? va - vb
        : String(va).localeCompare(String(vb))) * (q.desc ? -1 : 1) ||
      a.matchId.localeCompare(b.matchId)
    )
  })
  const pageCount = Math.max(1, Math.ceil(rows.length / q.pageSize))
  const page = Math.max(0, Math.min(q.page, pageCount - 1))
  return {
    items: rows.slice(page * q.pageSize, (page + 1) * q.pageSize),
    totalCount: rows.length,
    pageCount,
    page,
    totalLibrary: all.length,
    scopeCount: scoped.length,
    storageBytes: all.reduce((n, m) => n + m.fileSizeBytes, 0),
    competitions: [...competitions.values()].sort((a, b) =>
      a.name.localeCompare(b.name)
    ),
    seasons: [...new Set(all.map((m) => m.season))].sort().reverse(),
    saves: [],
  }
}

export function createLibraryRepository(
  apiBase: string,
  enabled = true
): LibraryRepository {
  const key = `fmmatchlens.library:${apiBase}`
  let prefs: Preferences = { favorites: {}, viewed: {} }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null")
    if (saved)
      prefs = { favorites: saved.favorites ?? {}, viewed: saved.viewed ?? {} }
  } catch {
    /* Storage is optional. */
  }
  const persist = () => {
    try {
      localStorage.setItem(key, JSON.stringify(prefs))
    } catch {
      /* Keep in-memory preferences. */
    }
  }
  const previews = new Map<string, MatchArchive>()
  let cache: ArchiveSummary[] | undefined
  return {
    invalidate() {
      cache = undefined
      previews.clear()
    },
    async list(query, signal) {
      signal?.throwIfAborted()
      if (!enabled) return queryLibrary([], query)
      if (cache)
        return queryLibrary(
          cache.map((m, index) => ({
            compactPage: Math.floor(index / 5),
            ...toLibraryArchive(m),
            favorite: prefs.favorites[m.matchId] ?? false,
            lastViewedAt: prefs.viewed[m.matchId],
          })),
          query
        )
      const all: ArchiveSummary[] = []
      // The existing endpoint caps pages at 50. Fetch summaries only, never replay frames.
      let page = 0,
        pageCount: number
      do {
        signal?.throwIfAborted()
        const response = await fetch(
          `${apiBase}/api/archives?page=${page}&pageSize=50`,
          { signal }
        )
        if (!response.ok)
          throw new Error(`Archive library: HTTP ${response.status}`)
        const result: ArchivePage = await response.json()
        all.push(...result.items)
        pageCount = result.pageCount
        page++
      } while (page < pageCount)
      signal?.throwIfAborted()
      cache = [...new Map(all.map((m) => [m.matchId, m])).values()]
      return queryLibrary(
        cache.map((m, index) => ({
          compactPage: Math.floor(index / 5),
          ...toLibraryArchive(m),
          favorite: prefs.favorites[m.matchId] ?? false,
          lastViewedAt: prefs.viewed[m.matchId],
        })),
        query
      )
    },
    async preview(match, signal) {
      signal?.throwIfAborted()
      const cacheKey = `${match.matchId}:${match.lastTick}:${match.frameCount}`
      const cached = previews.get(cacheKey)
      if (cached)
        return {
          ...cached,
          favorite: match.favorite,
          lastViewedAt: match.lastViewedAt,
        }

      const response = await fetch(
        `${apiBase}/api/archives/${encodeURIComponent(match.matchId)}/frames?fromTick=${match.lastTick}&stride=1&limit=1`,
        { signal }
      )
      if (!response.ok)
        throw new Error(`Archive preview: HTTP ${response.status}`)
      const data: {
        frames: RealtimeFrame[]
        metadata?: RealtimeMatchMetadata
        metadataTimeline?: RealtimeMatchMetadata[]
      } = await response.json()
      const frame = data.frames.at(-1)
      const metadata = data.metadataTimeline?.at(-1) ?? data.metadata
      const logo = (side: "home" | "away") => {
        const team = metadata?.[side]
        const clubUid = team?.clubUid ?? team?.uid
        return clubUid != null
          ? graphicsAssetUrl("club", clubUid, "logo")
          : archivedAssetUrl(team?.logoPath)
      }
      const pom = metadata?.players.find(
        (p) => (p.uid ?? p.playerId) === metadata.pomUid
      )
      const player = pom
        ? frame?.players.find((p) => p.playerId === pom.playerId)
        : undefined
      const preview: MatchArchive = {
        ...match,
        homeLogo: logo("home"),
        awayLogo: logo("away"),
        homeXg: frame?.home.xg,
        awayXg: frame?.away.xg,
        homeShots: frame?.home.shots,
        awayShots: frame?.away.shots,
        homePossession:
          frame && frame.home.possessionTime + frame.away.possessionTime > 0
            ? Math.round(
                (frame.home.possessionTime /
                  (frame.home.possessionTime + frame.away.possessionTime)) *
                  100
              )
            : undefined,
        homePreviewStats: frame
          ? { ...frame.home, passesAttempted: frame.home.passes }
          : undefined,
        awayPreviewStats: frame
          ? { ...frame.away, passesAttempted: frame.away.passes }
          : undefined,
        playerOfTheMatch:
          pom && player
            ? {
                name: pom.displayName,
                side: pom.team,
                rating: player.rating,
                portraitUrl:
                  pom.uid != null
                    ? graphicsAssetUrl("person", pom.uid, "portrait")
                    : archivedAssetUrl(pom.portraitPath),
              }
            : undefined,
      }
      signal?.throwIfAborted()
      previews.set(cacheKey, preview)
      return preview
    },
    async setFavorite(ids, value) {
      for (const id of ids) prefs.favorites[id] = value
      persist()
    },
    async markViewed(id) {
      prefs.viewed[id] = Date.now()
      persist()
    },
  }
}
