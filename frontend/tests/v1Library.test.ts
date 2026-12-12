import { afterEach, expect, it, vi } from "vitest"
import { catalogFor } from "@/components/match-library/v1Repository"
import { defaultQuery } from "@/components/match-library/types"
import { V1Client } from "@/api/v1Client"
import type { Capabilities } from "@/api/v1.types"
const base = "http://127.0.0.1:16726"
function connect() {
  return new V1Client(base, {} as Capabilities, true)
}
function page(indexed = true) {
  const item = {
    id: "a-1",
    legacyRef: "match-3",
    databaseRef: indexed ? "archive-8" : null,
    fileName: "game.fmlens",
    homeName: "Home",
    awayName: "Away",
    homeGoals: 2,
    awayGoals: 1,
    startedUnixMilliseconds: "14",
    lastViewedAt: null,
    favorite: false,
    fileSizeBytes: "100",
    competitionUid: 7,
    matchDate: "2026-09-18",
  }
  return {
    items: [item],
    indexed,
    revision: "2",
    preferenceRevision: indexed ? "p1" : null,
    totalCount: 1,
    page: 0,
    pageSize: 5,
    pageCount: 1,
    counts: { totalLibrary: 1, scopeCount: 1, storageBytes: "100" },
    facets: { competitions: [], seasons: [] },
  }
}
afterEach(() => vi.unstubAllGlobals())
it("uses a single request per picker and loads a named preview on demand", async () => {
  const api = connect()
  const repo = catalogFor(api)
  const calls: string[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url)
    return Response.json(
      url.endsWith("/preview")
        ? {
            id: "a-1",
            home: { shots: 5, possessionTime: 10 },
            away: { shots: 4, possessionTime: 10 },
            playerOfTheMatch: null,
          }
        : page()
    )
  })
  expect(repo).toBe(catalogFor(api))
  const compact = await repo.compact(0, new AbortController().signal)
  expect(compact.items[0].matchId).toBe("a-1")
  const full = await repo.list(defaultQuery)
  expect(calls).toHaveLength(2)
  expect(calls.every((p) => p.includes("/api/v1/archives?"))).toBe(true)
  expect(full.items[0].fileSizeBytes).toBe(100)
  const load = () => repo.preview!(full.items[0])
  const [first] = await Promise.all([load(), load()])
  expect(first.homeShots).toBe(5)
  expect((await load()).homePossession).toBe(50)
  expect(calls).toHaveLength(3)
  api.libraryChanged()
  await load()
  expect(calls).toHaveLength(4)
})
it("shares the request until the last reader cancels", async () => {
  const repo = catalogFor(connect())
  let network: AbortSignal | undefined
  let done!: (response: Response) => void
  const fetcher = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve) => {
        network = init.signal!
        done = resolve
      })
  )
  vi.stubGlobal("fetch", fetcher)
  const first = new AbortController(),
    second = new AbortController()
  const a = repo.compact(1, first.signal)
  const b = repo.compact(1, second.signal)
  first.abort()
  await expect(a).rejects.toMatchObject({ name: "AbortError" })
  expect(network?.aborted).toBe(false)
  expect(fetcher).toHaveBeenCalledOnce()
  done(Response.json(page()))
  await b
  const last = new AbortController()
  const c = repo.compact(3, last.signal)
  last.abort()
  await expect(c).rejects.toMatchObject({ name: "AbortError" })
  expect(network?.aborted).toBe(true)
})
it("reads legacy local preferences without migrating them to SQLite", async () => {
  const key = "fmmatchlens.library:" + base
  const saved = new Map([
    [
      key,
      JSON.stringify({
        favorites: { "match-3": true },
        viewed: { "match-3": 20 },
      }),
    ],
  ])
  const store = vi.fn((k: string, v: string) => saved.set(k, v))
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k),
    setItem: store,
  })
  const fetcher = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json(
      init.method === "PATCH" ? { preferenceRevision: "p2" } : page()
    )
  )
  vi.stubGlobal("fetch", fetcher)
  const repo = catalogFor(connect())
  const result = await repo.list(defaultQuery)
  expect(result.items[0].favorite).toBe(false)
  expect(result.items[0].lastViewedAt).toBeUndefined()
  expect(fetcher).toHaveBeenCalledOnce()
  expect(store).not.toHaveBeenCalled()
  await repo.setFavorite(["a-1"], true)
  const init = fetcher.mock.calls[1][1] as RequestInit
  expect(init.method).toBe("PATCH")
  expect(new Headers(init.headers).get("If-Match")).toBe('"p1"')
  expect(JSON.parse(String(init.body)).changes).toEqual([
    { id: "a-1", favorite: true },
  ])
  fetcher.mockImplementationOnce(async () => Response.json(page(false)))
  const local = await catalogFor(connect()).list(defaultQuery)
  expect(local.items[0].favorite).toBe(true)
  expect(local.items[0].lastViewedAt).toBe(20)
})
it("retains complete scope counts and facets across local preference batches", async () => {
  const items = Array.from({ length: 101 }, (_, i) => ({
    ...page(false).items[0],
    id: `a-${i}`,
    legacyRef: `match-${i}`,
    competitionUid: i % 2 ? 8 : 7,
  }))
  const favorites = Object.fromEntries(items.map((item) => [item.id, true]))
  vi.stubGlobal("localStorage", {
    getItem: () => JSON.stringify({ favorites, viewed: {} }),
    setItem: vi.fn(),
  })
  const calls: URL[] = []
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input)
    calls.push(url)
    expect(url.searchParams.has("competitionUid")).toBe(false)
    const ids = url.searchParams.get("localIds")!.split(",")
    const selected = items.filter((item) => ids.includes(item.id))
    return Response.json({
      ...page(false),
      items: selected,
      totalCount: selected.length,
    })
  })
  const result = await catalogFor(connect()).list({
    ...defaultQuery,
    scope: "favorites",
    competitionUid: 7,
  })
  expect(calls).toHaveLength(2)
  expect(result.scopeCount).toBe(101)
  expect(result.totalCount).toBe(51)
  expect(result.competitions.map((c) => c.uid).sort()).toEqual([7, 8])
})
it("stores favorites locally without SQLite and only scans on an explicit refresh", async () => {
  const repo = catalogFor(connect())
  const calls: string[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url)
    return Response.json(
      url.endsWith("refresh")
        ? { scanId: "2", indexed: false }
        : url.endsWith("status")
          ? { completedScanId: "2", indexed: false }
          : page(false)
    )
  })
  await repo.list(defaultQuery)
  await repo.setFavorite(["a-1"], true)
  expect(
    (await repo.list({ ...defaultQuery, scope: "favorites" })).items[0].favorite
  ).toBe(true)
  expect(calls).toHaveLength(2)
  await repo.refresh(new AbortController().signal)
  expect(calls.slice(-2).map((p) => p.split("/").at(-1))).toEqual([
    "refresh",
    "status",
  ])
})
