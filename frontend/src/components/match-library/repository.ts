import type { ArchiveSummary } from "@/api/archiveTypes"
import {
  archivedAssetUrl,
  graphicsAssetUrl,
} from "@/api/realtimeMatch"
import { presentArchive } from "@/components/archivePresentation"
import type {
  Competition,
  LibraryQuery,
  LibraryRepository,
  LibraryResult,
  MatchArchive,
} from "./types"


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
      (archive.homeClubUid ?? archive.homeTeamUid) != null
        ? graphicsAssetUrl(
            "club",
            (archive.homeClubUid ?? archive.homeTeamUid)!,
            "logo"
          )
        : undefined,
    awayLogo:
      (archive.awayClubUid ?? archive.awayTeamUid) != null
        ? graphicsAssetUrl(
            "club",
            (archive.awayClubUid ?? archive.awayTeamUid)!,
            "logo"
          )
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

export function createLibraryRepository(): LibraryRepository {
  return {
    async list(query) { return queryLibrary([], query) },
    async setFavorite() {},
    async markViewed() {},
  }
}
