import { decodeFramePage } from "./analysis"
import { parseLocalArchive } from "./localArchive"
import type { RealtimeFrame, RealtimeMatchMetadata } from "./realtimeMatch"
import type {
  Capabilities,
  Frame,
  FramePage,
  Live,
  Metadata,
  Status,
} from "./v1.types"

export class V1Error extends Error {
  readonly status: number
  constructor(status: number, message = `HTTP ${status}`) {
    super(message)
    this.status = status
  }
}

function endpoint(base: string, path: string) {
  const url = new URL(base)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["https:", "http:"].includes(url.protocol)
  )
    throw new V1Error(0, "Invalid backend URL")
  const target = new URL(`${base}/api/v1/${path}`)
  if (!target.href.startsWith(`${base}/api/v1/`))
    throw new V1Error(0, "Invalid API path")
  return target.toString()
}

async function send(base: string, path: string, init: RequestInit) {
  const response = await fetch(endpoint(base, path), {
    ...init,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  })
  if (response.ok || response.status === 304) return response
  throw new V1Error(response.status)
}

export async function readStartup(base: string, signal: AbortSignal): Promise<unknown> {
  try {
    return await (await send(base, "startup", { signal })).json()
  } catch (error) {
    if (error instanceof V1Error && error.status === 404) return undefined
    throw error
  }
}

export async function discover(
  base: string,
  signal: AbortSignal
): Promise<Capabilities> {
  const response = await send(base, "capabilities", { signal })
  const caps: Capabilities = await response.json()
  if (
    caps.apiVersion !== "v1" ||
    !caps.live ||
    !caps.profiles?.includes("full")
  )
    throw new V1Error(426, "Incompatible API")
  return caps
}

// Keep the lossless wire format outside the existing dashboard projection.
const ids = new Set([
  "playerId",
  "receiverPlayerId",
  "ballHolderPlayerId",
  "sequence",
  "revision",
  "capturedUnixMilliseconds",
  "startedUnixMilliseconds",
  "updateSequence",
  "tacticsUnchangedFrom",
])
export function dashboard<T>(object: unknown, seen = new WeakSet<object>()): T {
  if (object && typeof object === "object" && !seen.has(object)) {
    seen.add(object)
    for (const [key, value] of Object.entries(object)) {
      if (typeof value === "string" && ids.has(key) && /^-?\d+$/.test(value)) {
        const n = Number(value)
        if (!Number.isSafeInteger(n)) throw new Error("Unsafe dashboard number")
        ;(object as Record<string, unknown>)[key] = n
      } else if (value && typeof value === "object") dashboard(value, seen)
    }
  }
  return object as T
}

function wireNumbers(object: unknown, fields: readonly string[]) {
  if (!object || typeof object !== "object") return
  const row = object as Record<string, unknown>
  for (const field of fields) {
    const value = row[field]
    if (typeof value !== "string" || !/^-?\d+$/.test(value)) continue
    const number = Number(value)
    if (!Number.isSafeInteger(number))
      throw new Error("Unsafe dashboard number")
    row[field] = number
  }
}

/** Convert only the Int64 fields in a frame's wire contract; leave statistics and packed data alone. */
export function dashboardFrame(value: unknown): RealtimeFrame {
  const frame = value as RealtimeFrame
  wireNumbers(frame, [
    "sequence",
    "capturedUnixMilliseconds",
    "ballHolderPlayerId",
    "tacticsUnchangedFrom",
  ])
  for (const player of frame.players ?? []) wireNumbers(player, ["playerId"])
  for (const event of frame.momentumEvents ?? [])
    wireNumbers(event, ["playerId", "receiverPlayerId"])
  for (const update of frame.momentumEventUpdates ?? []) {
    wireNumbers(update, ["updateSequence", "revision"])
    wireNumbers(update.event, ["playerId", "receiverPlayerId"])
  }
  const tactics = frame.tactics
  if (tactics) {
    wireNumbers(tactics, ["revision", "capturedUnixMilliseconds"])
    for (const team of [tactics.home, tactics.away])
      for (const player of team?.players ?? [])
        wireNumbers(player, ["playerId"])
  }
  return frame
}

export type Batch = {
  through: Status
  frames: RealtimeFrame[]
  rows: Frame[]
  last: boolean
  resume?: string
  /** Change-stream watermark for a binary snapshot, whose frames have no JSON rows. */
  frameRevision?: string
}
export class V1Client {
  live?: Live
  metadata?: RealtimeMatchMetadata
  private readonly libraryListeners = new Set<() => void>()
  readonly base: string
  readonly caps: Capabilities
  readonly analysis: boolean
  constructor(base: string, caps: Capabilities, analysis: boolean) {
    this.base = base
    this.caps = caps
    this.analysis = analysis
  }

  libraryChanged() {
    this.libraryListeners.forEach((notify) => notify())
  }
  onLibraryChange(notify: () => void) {
    this.libraryListeners.add(notify)
    return () => {
      this.libraryListeners.delete(notify)
    }
  }
  async request(path: string, init: RequestInit = {}) {
    return send(this.base, path, init)
  }
  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    return (await this.request(path, init)).json()
  }
  openSocket() {
    const url = new URL(endpoint(this.base, "ws"))
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    const socket = new WebSocket(url)
    socket.onopen = () => {
      const topics = [
        "initialFrame",
        "lifecycle",
        "motion",
        "summary",
        "historyAvailable",
        "metadataChanged",
        "libraryChanged",
      ].filter((t) => this.caps.topics.includes(t))
      socket.send(
        JSON.stringify({
          type: "subscribe",
          topics,
          maxRateHz: 4,
        })
      )
    }
    return socket
  }
  async readMetadata(target: Live, signal: AbortSignal) {
    const q = new URLSearchParams({
      include:
        "teams,roster,venue,kits,competition,profiles,attributes,seasonStats",
    })
    if (target.readToken) q.set("at", target.readToken)
    const { metadata, through } = await this.json<Metadata>(
      `live/${target.sessionId}/metadata?${q}`,
      { signal }
    )
    if (through.sessionId !== target.sessionId) throw new V1Error(409)
    return {
      data: dashboard<RealtimeMatchMetadata | null>(metadata),
      revision: through.metadataRevision,
    }
  }
  private async unpack(
    prefix: string,
    row: Frame,
    signal: AbortSignal
  ): Promise<Frame> {
    if (!row.parts) return row
    if (!row.length || row.length > 32 * 1024 * 1024 || row.parts.length > 64)
      throw new Error("Invalid part length")
    const bytes = new Uint8Array(row.length)
    let position = 0
    for (const part of row.parts) {
      if (!/^[\w-]+$/.test(part)) throw new Error("Invalid part id")
      const data = await (
        await this.request(`${prefix}/parts/${part}`, { signal })
      ).arrayBuffer()
      bytes.set(new Uint8Array(data), position)
      position += data.byteLength
    }
    if (position !== bytes.length) throw new Error("Incomplete frame")
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  }

  async *pages(
    target: Live,
    signal: AbortSignal,
    after?: string,
    window?: [number, number]
  ): AsyncGenerator<Batch> {
    const prefix = `live/${target.sessionId}`
    const q = new URLSearchParams({
      profile:
        this.analysis && this.caps.profiles.includes("analysis")
          ? "analysis"
          : "full",
      limit: String(Math.min(720, this.caps.maxFrames ?? 720)),
    })
    if (window) {
      q.set("fromTick", String(window[0]))
      q.set("toTick", String(window[1]))
    }
    if (after) q.set("after", after)
    if (target.readToken) q.set("at", target.readToken)
    if (!after && this.caps.historyFormats?.includes("fmlens")) {
      const binary = await this.binaryHistory(target, signal, window)
      yield binary
      if (window) return
      // The resume cursor opens a fresh view at the exact change-stream position.
      // Decoding a snapshot must not depend on the short-lived frozen view staying alive.
      q.delete("at")
      q.set("after", binary.resume!)
    }
    let through: string | undefined
    do {
      const page = await this.json<FramePage>(`${prefix}/frames?${q}`, {
        signal,
      })
      if (
        page.through.sessionId !== target.sessionId ||
        (through && page.through.revision !== through) ||
        !!page.nextCursor !== page.hasMore ||
        (page.hasMore && !page.items.length)
      )
        throw new V1Error(409)
      through = page.through.revision
      const rows = page.items
      for (let i = 0; i < rows.length; i++)
        if (rows[i].parts) rows[i] = await this.unpack(prefix, rows[i], signal)
      for (const row of rows) if (row.frame) dashboardFrame(row.frame)
      const frames = decodeFramePage(rows)
      if (frames.some((f) => f.matchId !== target.matchId))
        throw new V1Error(409)
      signal.throwIfAborted()
      yield {
        frames,
        rows,
        through: page.through,
        last: !page.hasMore,
        resume: page.resumeCursor ?? undefined,
      }
      if (!page.nextCursor) break
      q.delete("after")
      q.delete("at")
      q.set("cursor", page.nextCursor)
    } while (!signal.aborted)
  }

  async window(
    from: number,
    to: number,
    matchId: string | undefined,
    signal: AbortSignal
  ) {
    const target = this.live
    if (!target?.sessionId || target.matchId !== matchId) return []
    const frames: RealtimeFrame[] = []
    for await (const page of this.pages(
      { ...target, readToken: null },
      signal,
      undefined,
      [from, to]
    )) {
      if (this.live?.sessionId !== target.sessionId) return []
      frames.push(...page.frames)
    }
    return frames
  }

  private async binaryHistory(
    target: Live,
    signal: AbortSignal,
    window?: [number, number]
  ): Promise<Batch> {
    const q = new URLSearchParams({
      profile:
        this.analysis && this.caps.profiles.includes("analysis")
          ? "analysis"
          : "full",
    })
    if (target.readToken) q.set("at", target.readToken)
    if (window) {
      q.set("fromTick", String(window[0]))
      q.set("toTick", String(window[1]))
    }
    const response = await this.request(
      `live/${target.sessionId}/history?${q}`,
      { signal }
    )
    if (
      response.headers.get("Content-Type")?.split(";")[0] !==
      "application/vnd.fmmatchlens.archive"
    )
      throw new Error("Unexpected binary history format")
    const header = response.headers.get("X-FMMatchLens-Through")
    if (!header) throw new Error("Missing history version")
    const through = JSON.parse(header) as Status
    const countHeader = response.headers.get("X-FMMatchLens-Frame-Count")
    const count = Number(countHeader)
    const revision = response.headers.get("X-FMMatchLens-Frame-Revision")
    const resume = response.headers.get("X-FMMatchLens-Resume") ?? undefined
    if (
      through.sessionId !== target.sessionId ||
      through.matchId !== target.matchId ||
      (target.readToken != null && through.revision !== target.revision) ||
      !/^\d+$/.test(countHeader ?? "") ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !revision ||
      !/^\d+$/.test(revision) ||
      BigInt(revision) > BigInt(through.frameRevision) ||
      (!window && !resume)
    )
      throw new V1Error(409)
    const bytes = await response.arrayBuffer()
    signal.throwIfAborted()
    let frames: RealtimeFrame[] = []
    if (count) {
      const archive = await parseLocalArchive(bytes, "live-history.fmlens")
      if (
        archive.archive.matchId !== target.matchId ||
        archive.frames.length !== count ||
        archive.archive.frameCount !== count
      )
        throw new V1Error(409)
      frames = archive.frames
    }
    signal.throwIfAborted()
    return {
      through,
      frames,
      rows: [],
      frameRevision: revision,
      last: !!window,
      resume,
    }
  }
}
