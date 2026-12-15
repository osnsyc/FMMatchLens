import { afterEach, describe, expect, it, vi } from "vitest"
import type { ArchiveSummary } from "@/api/archiveTypes"
import {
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
  it("preserves database duplicate groups through conversion and pagination", () => {
    const rows = [
      archive(1, { duplicateGroupId: 42 }),
      archive(2, { duplicateGroupId: 42 }),
      archive(3),
    ].map(toLibraryArchive)
    const page = queryLibrary(rows, { ...defaultQuery, pageSize: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0].duplicateGroupId).toBe(42)
    expect(rows[2].duplicateGroupId).toBeUndefined()
  })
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

