import { afterEach, describe, expect, it, vi } from "vitest"
import type { ArchiveSummary } from "@/api/archiveTypes"
import {
  createLibraryRepository,
  queryLibrary,
  toLibraryArchive,
} from "@/components/match-library/repository"
import { defaultQuery } from "@/components/match-library/types"

vi.mock("@/api/realtimeMatch", () => ({
  archivedAssetUrl: (path?: string) => (path ? `assets/${path}` : undefined),
  graphicsAssetUrl: (type: string, uid: number) => `assets/${type}/${uid}`,
}))

function archive(
  index: number,
  overrides: Partial<ArchiveSummary> = {}
): ArchiveSummary {
  return {
    matchId: String(index),
    startedUnixMilliseconds: index,
    ended: true,
    frameCount: 100,
    firstTick: 0,
    lastTick: 99,
    fileSizeBytes: 1000,
    matchDate: "2026-11-30",
    homeName: "Home",
    awayName: "Away",
    homeGoals: 2,
    awayGoals: 1,
    competitionUid: 10,
    competitionName: "Cup",
    ...overrides,
  }
}

afterEach(() => vi.unstubAllGlobals())

describe("match library queries", () => {
  it.each([true, false])(
    "sorts recently viewed matches by match date (descending: %s)",
    (desc) => {
      const rows = [
        {
          ...toLibraryArchive(archive(1, { matchDate: "2025-01-01" })),
          lastViewedAt: 300,
        },
        {
          ...toLibraryArchive(archive(2, { matchDate: "2026-01-01" })),
          lastViewedAt: 100,
        },
        {
          ...toLibraryArchive(archive(3, { matchDate: "2024-01-01" })),
          lastViewedAt: 200,
        },
        toLibraryArchive(archive(4, { matchDate: "2027-01-01" })),
      ]
      const result = queryLibrary(rows, {
        ...defaultQuery,
        scope: "recent",
        sort: "matchDate",
        desc,
      })
      expect(result.items.map((m) => m.matchId)).toEqual(
        desc ? ["2", "1", "3"] : ["3", "1", "2"]
      )
      expect(result.totalCount).toBe(3)
    }
  )
  it("combines scope, date, competition and search before paging", () => {
    const rows = [
      archive(1, { homeManagerIsHumanControlled: true }),
      archive(2),
      archive(3, { homeManagerIsHumanControlled: true, competitionUid: 20 }),
      archive(4, {
        homeManagerIsHumanControlled: true,
        matchDate: "2025-06-01",
      }),
      archive(5, { homeManagerIsHumanControlled: true, homeGoals: 3 }),
      archive(6, { homeManagerIsHumanControlled: true, ended: false }),
    ].map(toLibraryArchive)
    const result = queryLibrary(rows, {
      ...defaultQuery,
      scope: "mine",
      competitionUid: 10,
      search: "home 2-1",
      from: "2026-01-01",
      to: "2026-12-31",
      pageSize: 1,
      page: 100,
    })
    expect(result.items.map((m) => m.matchId)).toEqual(["6"])
    expect(result.page).toBe(1)
    expect(result.pageCount).toBe(2)
    expect(result.totalCount).toBe(2)
    expect(result.totalLibrary).toBe(6)
    expect(result.competitions.map((c) => [c.uid, c.count])).toEqual([
      [10, 4],
      [20, 1],
    ])
  })

  it("recovers older file names and groups both halves of a season", () => {
    const old = toLibraryArchive(
      archive(1, {
        homeName: undefined,
        awayName: undefined,
        matchDate: undefined,
        fileName: "2026-05-30-Alpha-vs-Beta-2-1.fmlens",
      })
    )
    expect(old).toMatchObject({
      homeName: "Alpha",
      awayName: "Beta",
      matchDate: "2026-05-30",
      season: "2025/26",
    })
    expect(
      toLibraryArchive(archive(2, { matchDate: "2025-07-01" })).season
    ).toBe(old.season)
    const unknown = toLibraryArchive(archive(3, { matchDate: undefined }))
    expect(
      queryLibrary([unknown], { ...defaultQuery, to: "2026-12-31" }).items
    ).toEqual([])
  })

  it("sorts numeric goal totals and returns an empty first page", () => {
    const rows = [
      archive(1, { homeGoals: 9 }),
      archive(2, { homeGoals: 2 }),
    ].map(toLibraryArchive)
    expect(
      queryLibrary(rows, { ...defaultQuery, sort: "goals" }).items.map(
        (m) => m.matchId
      )
    ).toEqual(["1", "2"])
    expect(
      queryLibrary(rows, { ...defaultQuery, search: "missing", page: 99 })
    ).toMatchObject({ items: [], page: 0, pageCount: 1 })
  })
})

describe("archive library integration", () => {
  it("loads every backend page, caches filters and maps the selected archive to its compact page", async () => {
    const rows = Array.from({ length: 53 }, (_, i) => archive(i))
    const fetch = vi.fn(async (url: string) => {
      const page = Number(new URL(url).searchParams.get("page"))
      return {
        ok: true,
        json: async () => ({
          items: rows.slice(page * 50, (page + 1) * 50),
          pageCount: 2,
        }),
      }
    })
    vi.stubGlobal("fetch", fetch)
    const repo = createLibraryRepository("http://test")
    const result = await repo.list({
      ...defaultQuery,
      search: "Home",
      pageSize: 100,
    })
    expect(result.totalLibrary).toBe(53)
    expect(result.items.find((m) => m.matchId === "52")?.compactPage).toBe(10)
    await repo.setFavorite(["52"], true)
    expect(
      (await repo.list({ ...defaultQuery, scope: "favorites" })).items.map(
        (m) => m.matchId
      )
    ).toEqual(["52"])
    await repo.markViewed("1")
    expect(
      (await repo.list({ ...defaultQuery, scope: "recent" })).items.map(
        (m) => m.matchId
      )
    ).toEqual(["1"])
    expect(fetch).toHaveBeenCalledTimes(2)
    repo.invalidate?.()
    await repo.list(defaultQuery)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it("honors cancellation, reports HTTP failures and avoids connections in online demo mode", async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 503 }))
    vi.stubGlobal("fetch", fetch)
    const controller = new AbortController()
    controller.abort()
    const repo = createLibraryRepository("http://test")
    await expect(repo.list(defaultQuery, controller.signal)).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
    await expect(repo.list(defaultQuery)).rejects.toThrow("503")
    fetch.mockClear()
    expect(
      (await createLibraryRepository("http://test", false).list(defaultQuery))
        .items
    ).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it("reads only the final frame for a preview and uses the explicit player of the match", async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        metadata: {
          pomUid: 42,
          home: { uid: 1 },
          away: { uid: 2 },
          players: [
            { playerId: 7, uid: 42, displayName: "Player", team: "home" },
          ],
        },
        frames: [
          {
            home: { xg: 1.5, shots: 10, possessionTime: 60, passes: 100 },
            away: { xg: 0.5, shots: 5, possessionTime: 40 },
            players: [{ playerId: 7, rating: 8.2 }],
          },
        ],
      }),
    }))
    vi.stubGlobal("fetch", fetch)
    const repo = createLibraryRepository("http://test")
    const preview = await repo.preview!(toLibraryArchive(archive(1)))
    expect(fetch.mock.calls[0]).toEqual([
      "http://test/api/archives/1/frames?fromTick=99&stride=1&limit=1",
      { signal: undefined },
    ])
    expect(preview).toMatchObject({
      homeXg: 1.5,
      homePossession: 60,
      homePreviewStats: { passesAttempted: 100 },
      playerOfTheMatch: {
        name: "Player",
        rating: 8.2,
        portraitUrl: "assets/person/42",
      },
    })
    await repo.setFavorite(["1"], true)
    const cached = await repo.preview!({
      ...toLibraryArchive(archive(1)),
      favorite: true,
    })
    expect(cached.favorite).toBe(true)
    expect(cached.homeLogo).toBe("assets/club/1")
    expect(fetch).toHaveBeenCalledTimes(1)
    repo.invalidate?.()
    await repo.preview!(toLibraryArchive(archive(1)))
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it("maps summary club IDs to transparent badge assets for table rows", () => {
    expect(
      toLibraryArchive(archive(1, { homeClubUid: 12, awayClubUid: 34 }))
    ).toMatchObject({ homeLogo: "assets/club/12", awayLogo: "assets/club/34" })
  })
})
