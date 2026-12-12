import type { ArchiveSummary } from "@/api/archiveTypes"
export interface TeamPreviewStats {
  shotsOnTarget?: number
  clearCutChances?: number
  passesCompleted?: number
  passesAttempted?: number
  progressivePasses?: number
  finalThirdPasses?: number
  crosses?: number
  crossesCompleted?: number
  corners?: number
  fouls?: number
  tacklesWon?: number
  offsides?: number
  yellowCards?: number
  redCards?: number
}
export interface PlayerOfTheMatch {
  name: string
  side: "home" | "away"
  rating: number
  position?: string
  number?: number
  portraitUrl?: string
  goals?: number
  assists?: number
  minutesPlayed?: number
}
export interface MatchArchive extends ArchiveSummary {
  compactPage?: number
  season: string
  saveId: string
  homeName: string
  awayName: string
  matchDate: string
  competitionUid: number
  competitionName: string
  homeLogo?: string
  awayLogo?: string
  round?: string
  homeXg?: number
  awayXg?: number
  homeShots?: number
  awayShots?: number
  homePossession?: number
  homePreviewStats?: TeamPreviewStats
  awayPreviewStats?: TeamPreviewStats
  playerOfTheMatch?: PlayerOfTheMatch
  favorite: boolean
  lastViewedAt?: number
  version?: string
}
export interface Competition {
  uid: number
  name: string
  short: string
  color: string
  logo?: string
  count: number
}
export type Scope = "all" | "mine" | "recent" | "favorites"
export type SortKey =
  | "matchDate"
  | "homeName"
  | "awayName"
  | "competitionName"
  | "fileSizeBytes"
  | "goals"
export interface LibraryQuery {
  season: string
  saveId: string
  scope: Scope
  competitionUid: number | null
  search: string
  from: string
  to: string
  sort: SortKey
  desc: boolean
  page: number
  pageSize: number
}
export interface LibraryResult {
  items: MatchArchive[]
  totalCount: number
  pageCount: number
  page: number
  totalLibrary: number
  scopeCount: number
  storageBytes: number
  competitions: Competition[]
  seasons: string[]
  saves: string[]
}
export interface LibraryRepository {
  invalidate?(): void
  refresh?(signal: AbortSignal): Promise<void>
  preview?(match: MatchArchive, signal?: AbortSignal): Promise<MatchArchive>
  list(query: LibraryQuery, signal?: AbortSignal): Promise<LibraryResult>
  setFavorite(ids: string[], value: boolean): Promise<void>
  markViewed(id: string): Promise<void>
  reset?(): Promise<void>
}
export const defaultQuery: LibraryQuery = {
  season: "all",
  saveId: "all",
  scope: "all",
  competitionUid: null,
  search: "",
  from: "",
  to: "",
  sort: "matchDate",
  desc: true,
  page: 0,
  pageSize: 50,
}
