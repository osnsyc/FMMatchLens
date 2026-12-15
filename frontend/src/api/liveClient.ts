import { dashboardFrame, V1Client, V1Error, type Batch } from "./v1Client"
import type { Live, SocketState } from "./v1.types"
import type { RealtimeFrame, RealtimeMatchMetadata } from "./realtimeMatch"

export interface LiveSink {
  reset: (id: string) => void
  metadata: (value: RealtimeMatchMetadata | null) => void
  current: (frame: RealtimeFrame) => void
  motion: (message: SocketState) => void
  page: (batch: Batch) => void
  settled: (finished: boolean) => void
  disconnected: () => void
}

// Hold exactly one mutable tick outside irreversible accumulators.
export class LiveTail {
  private pending?: { frame: RealtimeFrame; revision?: string }
  push(batch: Batch, hydrate: (value: RealtimeFrame) => RealtimeFrame) {
    const sealed: RealtimeFrame[] = []
    let pending = this.pending
    for (const [index, value] of batch.frames.entries()) {
      const row = batch.rows[index]
      if (row?.operation === "replaceTail") {
        if (
          !pending ||
          !pending.revision ||
          pending.revision !== row.replacesRevision ||
          pending.frame.tick !== value.tick
        )
          throw new V1Error(409)
      } else if (pending) {
        if (value.tick <= pending.frame.tick) throw new V1Error(409)
        sealed.push(pending.frame)
      }
      pending = {
        frame: hydrate(value),
        revision:
          row?.frameRevision ??
          (index === batch.frames.length - 1 ? batch.frameRevision : undefined),
      }
    }
    this.pending = pending
    return { sealed, latest: pending?.frame }
  }
  finish() {
    const tail = this.pending
    this.pending = undefined
    return tail?.frame
  }
}

export function connectV1(api: V1Client, sink: LiveSink) {
  let stopped = false,
    awake = false,
    connected = false,
    socket: WebSocket | undefined
  let timer: number | undefined,
    pollTimer: number | undefined,
    retryTimer: number | undefined,
    watchdog: number | undefined
  let session: string | null = null,
    frame = "0",
    metadata = "",
    resume: string | undefined
  let target: Live | undefined,
    etag: string | undefined,
    sync: AbortController | undefined,
    poll: AbortController | undefined
  let last = -Infinity,
    retries = 0,
    idle = 1000,
    pending = false
  function reset(id: string | null, matchId: string) {
    sync?.abort()
    sync = undefined
    target = undefined
    session = id
    frame = "0"
    metadata = ""
    resume = undefined
    last = -Infinity
    api.metadata = undefined
    clearTimeout(timer)
    timer = undefined
    sink.reset(matchId)
  }
  function schedule(delay = 0) {
    if (!awake || !target?.sessionId || target.availability !== "ready") return
    pending = true
    if (sync || timer !== undefined) return
    timer = window.setTimeout(
      () => {
        timer = undefined
        void load()
      },
      Math.max(delay, last + 1000 - Date.now())
    )
  }
  function accept(live: Live, message?: SocketState) {
    if (!awake) return
    if (!target || live.sessionId !== session)
      reset(live.sessionId, live.matchId ?? "")
    if (target && BigInt(target.revision) > BigInt(live.revision)) return
    api.live = target = live
    if (message?.changed.includes("libraryChanged")) api.libraryChanged()
    if (message?.initialFrame)
      sink.current(dashboardFrame(message.initialFrame))
    if (message?.motion) sink.motion(message)
    schedule()
  }

  async function load() {
    if (!target?.sessionId || sync) return
    const head = target
    const task = (sync = new AbortController()),
      signal = task.signal
    pending = false
    last = Date.now()
    let progressed = false
    try {
      if (BigInt(metadata || "-1") < BigInt(head.head.metadataRevision)) {
        const result = await api.readMetadata(head, signal)
        signal.throwIfAborted()
        if (result.data && result.data.matchId !== head.matchId)
          throw new V1Error(409)
        metadata = result.revision
        api.metadata = result.data ?? undefined
        sink.metadata(result.data)
      }
      if (BigInt(frame) < BigInt(head.head.frameRevision)) {
        for await (const page of api.pages(head, signal, resume)) {
          signal.throwIfAborted()
          sink.page(page)
          progressed = true
          resume = page.resume
          frame = page.frameRevision ?? page.rows.at(-1)?.frameRevision ?? frame
          if (page.last && frame !== page.through.frameRevision)
            throw new V1Error(409)
        }
      }
      const latest = target
      if (
        latest &&
        latest.head.frameRevision === frame &&
        latest.head.metadataRevision === metadata
      )
        sink.settled(latest.state === "ended" && latest.head.pomSettled)
    } catch (error) {
      if (signal.aborted) return
      const stale =
        error instanceof V1Error && [400, 409, 410].includes(error.status)
      if (stale) {
        if (!progressed && !head.readToken) reset(null, "")
        else if (target) target = { ...target, readToken: null }
        etag = undefined
        if (!target) {
          void probe(true)
          return
        }
      }
      pending = true
    } finally {
      if (sync === task) {
        sync = undefined
        if (pending) schedule()
      }
    }
  }

  async function probe(force = false) {
    if (!awake || (connected && !force) || poll) return
    const controller = (poll = new AbortController())
    const timeout = window.setTimeout(() => controller.abort(), 10000)
    try {
      const result = await api.request("live", {
        signal: controller.signal,
        headers: etag ? { "If-None-Match": etag } : {},
      })
      const next: Live | undefined =
        result.status === 304 ? undefined : await result.json()
      if (controller.signal.aborted || !awake || (connected && !force)) return
      if (next) {
        etag = result.headers.get("ETag") ?? undefined
        accept(next)
      }
      idle =
        target?.state === "live"
          ? 1000
          : Math.min(30000, Math.max(5000, idle * 2))
    } catch {
      idle = Math.min(30000, idle * 2)
    } finally {
      clearTimeout(timeout)
      if (poll === controller) {
        poll = undefined
        if (awake && !connected)
          pollTimer = window.setTimeout(() => void probe(), idle)
      }
    }
  }

  function reconnect() {
    if (!awake) return
    connected = false
    clearTimeout(watchdog)
    clearTimeout(pollTimer)
    sink.disconnected()
    void probe()
    retryTimer = window.setTimeout(
      open,
      Math.min(30000, 1000 * 2 ** retries++) + Math.random() * 250
    )
  }
  function open() {
    if (!awake) return
    if (!api.caps.webSocket) {
      void probe()
      return
    }
    let ws: WebSocket
    try {
      ws = socket = api.openSocket()
    } catch {
      reconnect()
      return
    }
    let sequence = 0n
    watchdog = window.setTimeout(() => ws.close(), 5000)
    ws.onmessage = (event) => {
      if (ws !== socket || !awake) return
      clearTimeout(watchdog)
      watchdog = window.setTimeout(() => ws.close(), 35000)
      try {
        const message = JSON.parse(event.data) as SocketState & {
          code?: string
        }
        if (message.type === "ping") {
          ws.send(JSON.stringify({ type: "pong" }))
          return
        }
        if (
          !["state", "welcome"].includes(message.type) ||
          ++sequence !== BigInt(message.sequence)
        ) {
          ws.close()
          return
        }
        connected = true
        retries = 0
        etag = undefined
        clearTimeout(pollTimer)
        poll?.abort()
        poll = undefined
        accept(message.live, message)
      } catch {
        ws.close()
      }
    }
    ws.onclose = () => {
      if (ws === socket) {
        socket = undefined
        reconnect()
      }
    }
    ws.onerror = () => ws.close()
  }
  function pause() {
    awake = connected = false
    for (const tid of [timer, retryTimer, pollTimer, watchdog])
      clearTimeout(tid)
    timer = undefined
    sync?.abort()
    sync = undefined
    poll?.abort()
    poll = undefined
    const old = socket
    socket = undefined
    old?.close()
    etag = undefined
  }
  function visible() {
    pause()
    if (!stopped && (typeof document === "undefined" || !document.hidden)) {
      awake = true
      idle = 1000
      open()
    }
  }
  function stop() {
    stopped = true
    pause()
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", visible)
  }
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", visible)
  visible()
  return stop
}
