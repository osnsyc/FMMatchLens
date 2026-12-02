export type ArchiveSummary = {
  matchId: string
  archiveId?: number
  duplicateGroupId?: number | null
  homeTeamUid?: number
  awayTeamUid?: number
  fileName?: string
  relativePath?: string
  competitionFolder?: string
  startedUnixMilliseconds: number
  ended: boolean
  frameCount: number
  firstTick: number
  lastTick: number
  homeName?: string
  awayName?: string
  homeClubUid?: number
  awayClubUid?: number
  favorite?: boolean
  lastViewedAt?: number
  stageName?: string | null
  roundName?: string | null
  legName?: string | null
  matchDate?: string
  homeGoals: number
  awayGoals: number
  homeManagerIsHumanControlled?: boolean
  awayManagerIsHumanControlled?: boolean
  playerResult?: "win" | "draw" | "loss"
  fileSizeBytes: number
  competitionUid?: number
  competitionName?: string
  competitionLogoPath?: string
  competitionPrimaryColour?: number
  competitionSecondaryColour?: number
  competitionTertiaryColour?: number
}

export type ArchivePage = {
  items: ArchiveSummary[]
  page: number
  pageSize: number
  totalCount: number
  pageCount: number
}
