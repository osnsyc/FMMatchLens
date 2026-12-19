import { afterEach, expect, it, vi } from "vitest"
import { connectV1, LiveTail } from "@/api/liveClient"
import {
  V1Client,
  discover,
  dashboard,
  dashboardFrame,
  type Batch,
} from "@/api/v1Client"
import { apiImage } from "@/api/assets"
import type { Capabilities, Live } from "@/api/v1.types"

const base = "http://127.0.0.1:3456"
const caps = {
  webSocket: true,
  profiles: ["analysis", "full"],
  topics: ["initialFrame", "motion", "historyAvailable"],
} as Capabilities
const client = (webSocket = true) =>
  new V1Client(base, { ...caps, webSocket }, true)
const head = (n: number, meta = 1) =>
  ({
    sessionId: "s",
    matchId: "m",
    revision: String(n),
    state: "live",
    availability: "ready",
    head: { frameRevision: String(n), metadataRevision: String(meta) },
  }) as Live
const row = (n: number) => ({
  operation: "append",
  frameRevision: String(n),
  frame: {
    tick: n,
    matchId: "m",
    sequence: String(n),
    players: [{ playerId: "42" }],
  },
})
const page = (n: number) => ({
  through: { sessionId: "s", revision: String(n), frameRevision: String(n) },
  items: [row(n)],
  hasMore: false,
  resumeCursor: "after" + n,
})
function handlers() {
  return {
    reset: vi.fn(),
    metadata: vi.fn(),
    current: vi.fn(),
    motion: vi.fn(),
    page: vi.fn(),
    settled: vi.fn(),
    disconnected: vi.fn(),
  }
}
let close: (() => void) | undefined
it("projects all frame Int64 fields while preserving lossless role masks and packed inputs", () => {
  const frame = {
    sequence: "123",
    capturedUnixMilliseconds: "1797230170153",
    ballHolderPlayerId: "-101",
    tacticsUnchangedFrom: "9",
    players: [
      {
        playerId: "-101",
        ratingInputs: {
          inPossessionRoleDuty: "18446744073709551615",
          statsPacked: "AA==",
          ratingEventsTail: ["AQID"],
        },
      },
    ],
    momentumEvents: [
      {
        playerId: "-101",
        receiverPlayerId: "202",
        trajectoryPoints: [{ lateralPosition: 1 }],
      },
    ],
    momentumEventUpdates: [
      {
        updateSequence: "50",
        revision: 2,
        event: { playerId: "202", receiverPlayerId: "-101" },
      },
    ],
    tactics: {
      revision: "9",
      capturedUnixMilliseconds: "1797230170153",
      home: { players: [{ playerId: "-101" }] },
      away: { players: [{ playerId: "202" }] },
    },
  }
  const expected = dashboard(structuredClone(frame))
  expect(dashboardFrame(structuredClone(frame))).toEqual(expected)
  expect(() =>
    dashboardFrame({ players: [{ playerId: "9007199254740992" }] })
  ).toThrow("Unsafe dashboard number")
})
afterEach(() => {
  close?.()
  close = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it("uses unauthenticated WS welcome and reads history without venue dimensions", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("window", globalThis)
  const socket = {
    onmessage: vi.fn(),
    onopen: () => {},
    close: vi.fn(),
    send: vi.fn(),
  }
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        return socket
      }
    }
  )
  const paths: URL[] = []
  let revision = 1
  const serve = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input)
    paths.push(url)
    expect(input).not.toContain("secret")
    expect(new Headers(init.headers).has("Authorization")).toBe(false)
    if (url.pathname.endsWith("metadata")) {
      const ready = paths.length > 1
      return Response.json({
        through: { sessionId: "s", metadataRevision: ready ? "2" : "1" },
        metadata: {
          matchId: "m",
          halfPitchWidth: ready ? 34 : null,
          halfPitchLength: 52,
        },
      })
    }
    return Response.json(page(revision))
  })
  vi.stubGlobal("fetch", serve)
  const sink = handlers()
  close = connectV1(client(), sink)
  socket.onopen()
  expect(JSON.parse(socket.send.mock.calls[0][0])).not.toHaveProperty("token")
  const push = (n: number, meta = 1) => {
    revision = n
    socket.onmessage({
      data: JSON.stringify({
        type: n === 1 ? "welcome" : "state",
        initialFrame: n === 1 ? row(1).frame : undefined,
        live: head(n, meta),
        changed: [],
        sequence: String(n),
      }),
    })
  }
  push(1)
  await vi.advanceTimersByTimeAsync(5)
  push(2)
  await vi.advanceTimersByTimeAsync(2000)
  expect(sink.current).toHaveBeenCalledOnce()
  expect(paths.map((p) => p.pathname.split("/").at(-1))).toEqual([
    "metadata",
    "frames",
    "frames",
  ])
  push(3, 2)
  await vi.advanceTimersByTimeAsync(10)
  push(4, 2)
  await vi.advanceTimersByTimeAsync(1100)
  expect(paths.map((p) => p.pathname.split("/").at(-1))).toEqual([
    "metadata",
    "frames",
    "frames",
    "metadata",
    "frames",
    "frames",
  ])
  expect(paths.at(-1)?.searchParams.get("after")).toBe("after3")
  expect(sink.page.mock.calls[3][0].frames[0].players[0].playerId).toBe(42)
})
it("uses conditional HTTP without a socket and settles an ended match", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("window", globalThis)
  const calls: string[] = []
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const path = new URL(input).pathname.split("/").at(-1)!
    calls.push(path)
    if (path === "metadata")
      return Response.json({
        through: { sessionId: "s", metadataRevision: "1" },
        metadata: { matchId: "m", halfPitchWidth: 34, halfPitchLength: 52 },
      })
    if (path === "frames") return Response.json(page(1))
    if (calls.length > 1) {
      expect(new Headers(init.headers).get("if-none-match")).toBe("tag")
      return new Response(null, { status: 304 })
    }
    const live = head(1)
    live.state = "ended"
    live.head.pomSettled = true
    return Response.json(live, { headers: { ETag: "tag" } })
  })
  const sink = handlers()
  close = connectV1(client(false), sink)
  await vi.advanceTimersByTimeAsync(6000)
  expect(calls).toEqual(["live", "metadata", "frames", "live"])
  expect(sink.settled).toHaveBeenCalledWith(true)
})
it("does not count a replaced tick twice, even between pages", () => {
  const tail = new LiveTail()
  const add = (tick: number, rev: number, replaces?: number) =>
    tail.push(
      {
        frames: [{ tick, sequence: rev }],
        rows: [
          {
            frameRevision: String(rev),
            operation: replaces ? "replaceTail" : "append",
            replacesRevision: String(replaces),
          },
        ],
      } as Batch,
      (f) => f
    )
  expect(add(7, 1).sealed).toEqual([])
  expect(add(7, 2, 1).sealed).toEqual([])
  expect(add(8, 3).sealed.map((x) => x.sequence)).toEqual([2])
  expect(tail.finish()?.sequence).toBe(3)
  expect(tail.finish()).toBeUndefined()
})
it("accepts LAN HTTP discovery and reuses blobs from the selected backend", async () => {
  const api = client()
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(new Blob(["test"], { type: "image/png" }))
  )
  vi.stubGlobal("fetch", fetcher)
  fetcher.mockImplementationOnce(async () =>
    Response.json({ ...caps, apiVersion: "v1", live: true })
  )
  await expect(
    discover("http://192.168.1.20:16726", new AbortController().signal)
  ).resolves.toMatchObject({ apiVersion: "v1" })
  fetcher.mockClear()
  expect(
    apiImage(api, "https://other.example/api/v1/assets/club/42/logo")
  ).toBeUndefined()
  const src = base + "/api/v1/assets/club/42/logo"
  await Promise.all([apiImage(api, src), apiImage(api, src)])
  expect(fetcher).toHaveBeenCalledOnce()
  expect(fetcher.mock.calls[0][0]).toBe(base + "/api/v1/assets/club/42/logo")
})
it("keeps the requested tick bounds over all pages of a tactical window", async () => {
  const api = client()
  api.live = head(2)
  const calls: URL[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(new URL(url))
    return Response.json({
      ...page(2),
      items: [row(calls.length)],
      hasMore: calls.length === 1,
      nextCursor: calls.length === 1 ? "next" : null,
    })
  })
  expect(
    (await api.window(1, 2, "m", new AbortController().signal)).map(
      (x) => x.tick
    )
  ).toEqual([1, 2])
  expect(calls[1].searchParams.get("toTick")).toBe("2")
  expect(calls[1].searchParams.get("cursor")).toBe("next")
})

it.each([720, 256])(
  "requests up to the advertised %i frames for history and windows",
  async (maxFrames) => {
    const api = new V1Client(base, { ...caps, maxFrames }, true)
    api.live = head(1)
    const calls: URL[] = []
    vi.stubGlobal("fetch", async (input: string) => {
      calls.push(new URL(input))
      return Response.json(page(1))
    })
    for await (const batch of api.pages(head(1), new AbortController().signal))
      expect(batch.frames).toHaveLength(1)
    await api.window(1, 2, "m", new AbortController().signal)
    expect(calls).toHaveLength(2)
    expect(
      calls.every((url) => url.searchParams.get("limit") === String(maxFrames))
    ).toBe(true)
  }
)

it("cancels in-flight history on hide and rechecks the session on visibility", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("window", globalThis)
  const doc = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal("document", doc)
  const sockets: {
    onmessage: (e: { data: string }) => void
    close: () => void
  }[] = []
  vi.stubGlobal(
    "WebSocket",
    class {
      onmessage = vi.fn()
      close = vi.fn()
      constructor() {
        sockets.push(this)
      }
    }
  )
  let pending: AbortSignal | undefined
  vi.stubGlobal("fetch", async (_input: string, init: RequestInit) => {
    if (!pending) {
      pending = init.signal!
      return new Promise<Response>((_, reject) =>
        pending!.addEventListener("abort", () => reject(pending!.reason))
      )
    }
    return Response.json({
      through: { sessionId: "s2", metadataRevision: "1" },
      metadata: null,
    })
  })
  const sink = handlers()
  close = connectV1(client(), sink)
  const welcome = (live: Live) =>
    sockets.at(-1)!.onmessage({
      data: JSON.stringify({
        type: "welcome",
        sequence: "1",
        live,
        changed: [],
      }),
    })
  welcome(head(1))
  await vi.advanceTimersByTimeAsync(5)
  doc.hidden = true
  doc.dispatchEvent(new Event("visibilitychange"))
  expect(pending?.aborted).toBe(true)
  doc.hidden = false
  doc.dispatchEvent(new Event("visibilitychange"))
  expect(sockets).toHaveLength(2)
  welcome({
    ...head(1),
    sessionId: "s2",
    matchId: "new",
    head: { ...head(1).head, frameRevision: "0" },
  })
  await vi.advanceTimersByTimeAsync(10)
  expect(sink.reset).toHaveBeenLastCalledWith("new")
  expect(sink.metadata).toHaveBeenCalledOnce()
  expect(sink.page).not.toHaveBeenCalled()
})

it("retries transient v1 failures without calling a legacy URL", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("window", globalThis)
  const api = client(false)
  const request = vi.fn(async (url: string) => {
    expect(url).toBe(base + "/api/v1/live")
    return new Response(null, { status: 503 })
  })
  vi.stubGlobal("fetch", request)
  close = connectV1(api, handlers())
  await vi.advanceTimersByTimeAsync(60000)
  expect(request.mock.calls.length).toBeGreaterThan(1)
  expect(
    request.mock.calls.every(([url]) => url === base + "/api/v1/live")
  ).toBe(true)
})
