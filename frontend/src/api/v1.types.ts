export interface SocketState {
  type: string
  sequence: string
  changed: string[]
  live: Live
  events: Event[]
  motion: Record<string, unknown> | null
  statistics: Record<string, unknown> | null
}
export interface Head {
  frameRevision: string
  metadataRevision: string
  tacticsRevision: string
  eventSequence: string
  frameCount: number
  missingTicks: string
  pomSettled: boolean
}
export interface Status {
  availability: string
  state: string
  sessionId: string | null
  matchId: string | null
  revision: string
  frameRevision: string
  metadataRevision: string
  tacticsRevision: string
  eventSequence: string
  frameCount: number
  missingTicks: string
  pomSettled: boolean
}
export interface Summary {
  source: Record<string, unknown>
  homeGoals: number
  awayGoals: number
  possessionTeam: string | null
  ballHolderPlayerId: string | null
}
export interface Live {
  apiVersion: "v1"
  availability: string
  state: string
  sessionId: string | null
  matchId: string | null
  revision: string
  readToken: string | null
  head: Head
  summary: Summary | null
}
export interface Snapshot {
  through: Status
  summary?: Summary | null
  motion?: Record<string, unknown> | null
  statistics?: Record<string, unknown> | null
  momentum?: Record<string, unknown> | null
  metadata?: Record<string, unknown> | null
  tactics?: Record<string, unknown> | null
  ratings?: Record<string, unknown> | null
}
export interface Metadata {
  through: Status
  metadata: Record<string, unknown> | null
}
export interface Frame {
  operation?: string
  frameRevision?: string
  replacesRevision?: string | null
  missingTicksBefore?: number
  frame?: Record<string, unknown>
  parts?: string[]
  length?: number
}
export interface FramePage {
  through: Status
  items: Frame[]
  hasMore: boolean
  nextCursor: string | null
  resumeCursor: string | null
}
export interface Event {
  sessionId?: string
  sequence?: string
  sequenceIndex?: number
  revision?: number
  kind?: string
  event?: Record<string, unknown> | null
  observedTick?: number
  parts?: string[]
  length?: number
}
export interface EventPage {
  through: Status
  items: Event[]
  hasMore: boolean
  nextCursor: string | null
  resumeCursor: string | null
}
export interface Problem {
  type: string
  title: string
  code: string
  status: number
  traceId: string
}
export interface Health {
  apiVersion: "v1"
  status: string
}
export interface Capabilities {
  apiVersion: "v1"
  legacy: boolean
  gzip: boolean
  maxRequests: number
  live: boolean
  profiles: string[]
  modules: string[]
  pageBytes: number
  maxFrames: number
  maxEvents: number
  webSocket: boolean
  topics: string[]
}
