import { crc32 } from "node:zlib"
import { afterEach, expect, it, vi } from "vitest"
import { V1Client, type Batch } from "@/api/v1Client"
import { LiveTail } from "@/api/liveClient"
import { parseLocalArchive } from "@/api/localArchive"
import { playingPeriod } from "@/api/matchPeriod"
import type { Capabilities, Live, Status } from "@/api/v1.types"
import fixtures from "./fixtures/binary-history.json"

// Frozen 2.15 response emitted by BinarySnapshotFreezesHistoryAndResumesBeforeMutableTail.
const fixture = fixtures.legacyHistory
const bytes = Uint8Array.from(atob(fixture.body), (value) =>
  value.charCodeAt(0)
)
const base = "http://127.0.0.1:16726"
const target = {
  sessionId: "s",
  matchId: fixture.matchId,
  revision: "10",
  readToken: "frozen",
  head: { frameRevision: "3", metadataRevision: "1" },
} as Live
const through = {
  sessionId: "s",
  matchId: fixture.matchId,
  revision: "10",
  frameRevision: "3",
  metadataRevision: "1",
} as Status
const client = () =>
  new V1Client(
    base,
    {
      profiles: ["analysis", "full"],
      historyFormats: ["fmlens"],
    } as Capabilities,
    true
  )
function response(overrides: Record<string, string> = {}) {
  return new Response(bytes.slice(), {
    headers: {
      "Content-Type": "application/vnd.fmmatchlens.archive",
      "X-FMMatchLens-Through": JSON.stringify(through),
      "X-FMMatchLens-Frame-Count": "2",
      "X-FMMatchLens-Frame-Revision": "2",
      "X-FMMatchLens-Resume": "resume",
      ...overrides,
    },
  })
}
afterEach(() => vi.unstubAllGlobals())

it("reads the C# 2.18 writer's raw periods, stages, and unchanged rating flags", async () => {
  const encoded = "Rk1MRU5TMgACABIANwAAAD8AAAAAAAAADm1hdGNoLXByb2dyZXNzAQAAAAAAAAABgAABJIdKIgE9AAAAjW8nmgEBAgRBd2F5BEhvbWUAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAHCgAAAHvK5L6UCgAAAAAAAAAAAkJMSzIBAAAAAADxVQAABACcAAAATAAAAMkKZU39lGcWeAFjZGJgYGJiYmD4//8/PwNOgF8Wqo2RtaGhgYOBEWwgD1QQQjEyMDAw3bvOtO8iEwMziAMRZmBgAHFA9n9jZoGLgYQZWRgATJsMGgMQAAAAHLp+/wQA4tcCAAABAOLXApABTAQECAAAABTYBycCAAAAAAAAAA=="
  const buffer = Uint8Array.from(atob(encoded), character => character.charCodeAt(0)).buffer
  const replay = await parseLocalArchive(buffer, "match-progress.fmlens")
  expect(replay.frames.map(frame => frame.matchPeriod)).toEqual([0, 6, 4, 255])
  expect(replay.frames.map(frame => frame.executedStage)).toEqual([1, 1, null, 2])
  expect(replay.frames.map(frame => frame.ratingModel?.matchPhase)).toEqual([0, 6, 4, 255])
  expect(replay.frames.map(frame => frame.ratingModel?.ratingBaseCondition)).toEqual([
    0x01000000, 0x01000000, 0x01000000, 0x01000004,
  ])
  expect(playingPeriod({ period: 1, matchPeriod: 9 })).toBe(4)
  expect(playingPeriod({ period: 1, matchPeriod: 4, playingPeriod: 4 })).toBe(4)
  expect(playingPeriod({ period: 1 })).toBe(1)
})

it("replays applied tweaks, override changes, removals, and unavailable readings from 2.17 chunks", async () => {
  const archive = Uint8Array.from(atob(fixtures.tacticalTweaks.body), (byte) =>
    byte.charCodeAt(0)
  )
  const replay = await parseLocalArchive(archive.buffer, "tactical-tweaks.fmlens")
  const tactics = replay.frames.map(({ tactics }) => tactics!)

  expect(tactics.map(({ revision }) => revision)).toEqual([1, 1, 2, 2, 3, 4])
  expect(tactics[0].home.activeTweaks).toEqual([{
    id: 14, targetSelectionIndex: 0, axis: 1, additionalState: 7, playerSlot: 0,
    absoluteOverrides: [{ instruction: 8, value: 4 }], shiftOverrides: [],
  }])
  expect(tactics[1]).toBe(tactics[0])
  expect(tactics[2].home.activeTweaks?.[0].absoluteOverrides).toEqual([
    { instruction: 8, value: 3 },
  ])
  expect(tactics[2].away.activeTweaks).toBe(tactics[0].away.activeTweaks)
  expect(tactics[3]).toEqual(tactics[2])
  expect(tactics[3]).not.toBe(tactics[2])
  expect(tactics[4].home.activeTweaks).toEqual([])
  expect(tactics[5].home.activeTweaks).toBeNull()
  expect(tactics[5].away.activeTweaks?.[0].shiftOverrides).toEqual([
    { instruction: 2, value: 1 },
  ])
})

it("reads legacy 2.15 and preserves game-formatted value and wage text in 2.16 scouting metadata", async () => {
  const legacy = await parseLocalArchive(bytes.slice().buffer, "legacy.fmlens")
  const player = legacy.metadata!.players.find((entry) => entry.uid != null)!
  expect(player.transferValueText).toBeUndefined()
  expect(player.weeklyWageText).toBeUndefined()

  const text = "40K\u00a0€ - 55K\u00a0€"
  const weeklyWageText = "€950\u00a0–\u00a0€1.2K p/w"
  const encoder = new TextEncoder()
  const encodedValue = encoder.encode(text)
  const encodedWage = encoder.encode(weeklyWageText)
  const payload = new Uint8Array(8 + encodedValue.length + encodedWage.length)
  const record = new DataView(payload.buffer)
  record.setUint8(0, 1)
  record.setUint32(1, player.uid!, true)
  record.setUint8(5, encodedValue.length)
  payload.set(encodedValue, 6)
  const wageOffset = 6 + encodedValue.length
  record.setUint8(wageOffset, encodedWage.length)
  payload.set(encodedWage, wageOffset + 1)
  record.setUint8(payload.length - 1, 0)

  const archive = new Uint8Array(bytes.length + 9 + payload.length)
  archive.set(bytes)
  const view = new DataView(archive.buffer)
  const headerCrcOffset = view.getUint32(12, true) - 4
  view.setUint16(10, 16, true)
  view.setUint32(headerCrcOffset, crc32(archive.subarray(0, headerCrcOffset)), true)
  view.setUint8(bytes.length, 8)
  view.setUint32(bytes.length + 1, payload.length, true)
  view.setUint32(bytes.length + 5, crc32(payload), true)
  archive.set(payload, bytes.length + 9)

  const parsed = await parseLocalArchive(archive.buffer, "scouting.fmlens")
  expect(parsed.metadata!.players.find((entry) => entry.uid === player.uid)).toMatchObject({
    transferValueText: text,
    weeklyWageText,
  })
  expect(parsed.frames.map((frame) => frame.tick)).toEqual([1, 2])
})

it("decodes the C# snapshot and bridges into JSON changes without duplicating the tail", async () => {
  const parsed = await parseLocalArchive(bytes.slice().buffer, "fixture.fmlens")
  expect(parsed.frames.map((frame) => frame.tick)).toEqual([1, 2])
  const next = {
    ...parsed.frames[1],
    tick: 3,
    sequence: parsed.frames[1].sequence + 1,
  }
  const paths: URL[] = []
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input)
    paths.push(url)
    if (url.pathname.endsWith("/history")) return response()
    expect(url.searchParams.get("after")).toBe("resume")
    expect(url.searchParams.has("at")).toBe(false)
    return Response.json({
      through,
      items: [{ operation: "append", frameRevision: "3", frame: next }],
      hasMore: false,
      resumeCursor: "next",
    })
  })
  const batches: Batch[] = []
  for await (const batch of client().pages(
    target,
    new AbortController().signal
  ))
    batches.push(batch)
  expect(paths).toHaveLength(2)
  expect(batches[0].frameRevision).toBe("2")
  const tail = new LiveTail()
  const sealed = batches.flatMap(
    (batch) => tail.push(batch, (frame) => frame).sealed
  )
  const replacement = { ...next, sequence: next.sequence + 1 }
  expect(
    tail.push(
      {
        frames: [replacement],
        rows: [
          {
            operation: "replaceTail",
            frameRevision: "4",
            replacesRevision: "3",
          },
        ],
      } as Batch,
      (frame) => frame
    ).sealed
  ).toEqual([])
  expect([...sealed, tail.finish()!].map((frame) => frame.tick)).toEqual([
    1, 2, 3,
  ])
  expect(tail.finish()).toBeUndefined()
})

it("uses binary tactical windows without falling through to JSON", async () => {
  const api = client()
  api.live = target
  const fetcher = vi.fn(async (input: string) => {
    const url = new URL(input)
    expect(url.searchParams.get("fromTick")).toBe("1")
    expect(url.searchParams.get("toTick")).toBe("2")
    return response()
  })
  vi.stubGlobal("fetch", fetcher)
  expect(
    (await api.window(1, 2, fixture.matchId, new AbortController().signal)).map(
      (frame) => frame.tick
    )
  ).toEqual([1, 2])
  expect(fetcher).toHaveBeenCalledOnce()
})

it("continues with JSON when the only captured tick is still mutable", async () => {
  const parsed = await parseLocalArchive(bytes.slice().buffer, "fixture.fmlens")
  const only = { ...through, frameRevision: "1" }
  const live = { ...target, head: { ...target.head, frameRevision: "1" } }
  vi.stubGlobal("fetch", async (input: string) => {
    if (input.includes("/history?"))
      return response({
        "X-FMMatchLens-Through": JSON.stringify(only),
        "X-FMMatchLens-Frame-Count": "0",
        "X-FMMatchLens-Frame-Revision": "0",
      })
    return Response.json({
      through: only,
      items: [
        { operation: "append", frameRevision: "1", frame: parsed.frames[0] },
      ],
      hasMore: false,
      resumeCursor: "next",
    })
  })
  const frames = []
  for await (const batch of client().pages(live, new AbortController().signal))
    frames.push(...batch.frames)
  expect(frames.map((frame) => frame.tick)).toEqual([1])
})

it.each<Record<string, string>>([
  { "X-FMMatchLens-Frame-Count": "3" },
  {
    "X-FMMatchLens-Through": JSON.stringify({ ...through, sessionId: "other" }),
  },
  { "X-FMMatchLens-Through": JSON.stringify({ ...through, revision: "11" }) },
])("rejects partial or mismatched binary snapshots", async (headers) => {
  vi.stubGlobal("fetch", async () => response(headers))
  await expect(
    client().pages(target, new AbortController().signal).next()
  ).rejects.toMatchObject({ status: 409 })
})

it("discards a binary response cancelled while it was downloading", async () => {
  const stop = new AbortController()
  vi.stubGlobal("fetch", async () => {
    const value = response()
    stop.abort()
    return value
  })
  await expect(
    client().pages(target, stop.signal).next()
  ).rejects.toMatchObject({ name: "AbortError" })
})
