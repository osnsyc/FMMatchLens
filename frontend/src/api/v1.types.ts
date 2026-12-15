export interface LibraryStatus {
  indexed: boolean
  initializing: boolean
  ready: boolean
  indexing: boolean
  requestedScanId: string
  completedScanId: string
  failedScanId: string
  error: boolean
  catalogRevision: string
  indexRevision: string
  preferenceRevision: string | null
}
export interface Refresh {
  indexed: boolean
  scanId: string
}
export interface PreferenceChange {
  id: string
  favorite?: boolean
  viewed?: string
}
export interface Preferences {
  changes: PreferenceChange[]
}
export interface PreferenceVersion {
  preferenceRevision: string
}
export interface ArchiveItem {
  id: string
  legacyRef: string
  databaseRef: string | null
  fileName: string
  startedUnixMilliseconds: string
  endedUnixMilliseconds: string | null
  frameCount: number
  firstTick: number
  lastTick: number
  homeName: string | null
  awayName: string | null
  matchDate: string | null
  homeGoals: number
  awayGoals: number
  homeManagerIsHumanControlled: boolean | null
  awayManagerIsHumanControlled: boolean | null
  playerResult: string | null
  fileSizeBytes: string
  competitionUid: number | null
  competitionName: string | null
  stageName: string | null
  roundName: string | null
  legName: string | null
  homeClubUid: number | null
  awayClubUid: number | null
  duplicateGroupId: string | null
  favorite: boolean
  lastViewedAt: string | null
  homeLogo: string | null
  awayLogo: string | null
  competitionLogo: string | null
}
export interface ArchiveCompetition {
  uid: number
  name: string
  count: number
}
export interface Facets {
  competitions: ArchiveCompetition[]
  seasons: string[]
}
export interface Counts {
  totalLibrary: number
  scopeCount: number
  storageBytes: string
}
export interface Catalog {
  items: ArchiveItem[]
  preferenceRevision: string | null
  revision: string
  indexed: boolean
  page: number
  pageSize: number
  pageCount: number
  totalCount: number
  counts: Counts | null
  facets: Facets | null
}
export interface ArchiveStats {
  xg: number
  possessionTime: number
  shots: number
  shotsOnTarget: number
  clearCutChances: number
  passesAttempted: number
  passesCompleted: number
  corners: number
  fouls: number
  progressivePasses: number
  finalThirdPasses: number
  crosses: number
  crossesCompleted: number
}
export interface ArchivePlayer {
  uid: number
  name: string | null
  side: string
  rating: number
}
export interface ArchivePreview {
  id: string
  home: ArchiveStats | null
  away: ArchiveStats | null
  playerOfTheMatch: ArchivePlayer | null
}
export interface ArchiveEvent {
  sequenceIndex: number
  eventIndex: number
  event: Record<string, unknown>
}
export interface ArchiveEvents {
  id: string
  items: ArchiveEvent[]
  nextOffset: number | null
}
export interface SocketState {
  type: string
  sequence: string
  changed: string[]
  live: Live
  events: Event[]
  initialFrame?: Record<string, unknown> | null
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
  historyFormats?: string[]
  apiVersion: "v1"
  legacy: boolean
  archives: boolean
  assets: boolean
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
