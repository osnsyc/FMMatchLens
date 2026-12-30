import type { RealtimeMomentumEvent } from "@/api/realtimeMatch"
import type { TeamSide, XgShotPoint } from "@/types/match"

export type Phase = "openPlay" | "throwIn" | "corner" | "freeKick" | "penalty" | "unknown"
export type CloseReason =
  | "controlChange"
  | "restart"
  | "goal"
  | "ownGoalConceded"
  | "offside"
  | "out"
  | "periodEnd"
  | "fullTime"
  | "active"
export type PeriodBoundary = Readonly<{
  tick: number
  period: number
  mode: "playing" | "break" | "shootout" | "ended"
}>
export type Shot = Partial<Pick<XgShotPoint, "displayTick">> &
  Pick<
    XgShotPoint,
    "team" | "nativeEventType" | "xg" | "confidence" | "annotations"
  >

export type PitchLineup = Readonly<{
  tick: number
  home: readonly number[]
  away: readonly number[]
}>

export type PossessionInput = {
  lineups?: readonly PitchLineup[]
  matchId: string
  nativeEvents: ReadonlyMap<
    number,
    { event: RealtimeMomentumEvent; revision: number }
  >
  xgShots: ReadonlyMap<number, Shot>
  // A pending shot can already have a penalty annotation before xG is matched.
  tactical?: ReadonlyMap<
    number,
    Pick<Shot, "team" | "nativeEventType" | "annotations" | "displayTick">
  >
  periods: readonly PeriodBoundary[]
  fullTimeTick?: number
  missingSequences?: boolean
}

export type ChainShot = Readonly<{
  sequenceIndex: number
  playerId: number
  tick: number
  displayTick?: number
  xg?: number
  confidence?: Shot["confidence"]
}>

export type PossessionChain = Readonly<{
  id: string
  team: TeamSide
  period: number
  phase: Phase
  startTick: number
  startDisplayTick?: number
  endTick: number
  reason: CloseReason
  ownGoalSeq?: number
  preAssist?: Readonly<{
    playerId: number
    assistPlayerId: number
    scorerId: number
    passSeq: number
    assistSeq: number
  }>
  actionSeqs: readonly number[]
  contextSeqs: readonly number[]
  shotSeqs: readonly number[]
  shots: readonly ChainShot[]
  participants: readonly number[]
  buildupParticipants: readonly number[]
  rawXg: number
  adjustedXg: number
  pendingShotSeqs: readonly number[]
}>

export type PlayerChainStats = {
  team: TeamSide
  playerId: number
  xgChain: number
  xgBuildup: number
  openPlayXgChain: number
  openPlayXgBuildup: number
  chainsInvolved: number
  shotChains: number
  goalChains: number
  preAssist: number
  chainShotRate?: number
  xgPerChain?: number
  onPitchTeamXg?: number
  xgChainShare?: number
  buildupShare?: number
  pending: boolean
  provisional: boolean
}

export type PossessionDiagnostics = {
  unknownEvents: number[]
  orphanTouches: number
  missingPlayerIds: number
  disputedRecoveries: number
  uncertainRestarts: number
  pendingShots: number
  invalidShots: number
  shootoutShots: number
  ownGoals: number
}

export type PossessionSnapshot = Readonly<{
  rulesVersion: 2
  available: boolean
  chains: readonly PossessionChain[]
  byPlayer: ReadonlyMap<string, Readonly<PlayerChainStats>>
  chainByShotSeq: ReadonlyMap<number, PossessionChain>
  diagnostics: Readonly<
    Omit<PossessionDiagnostics, "unknownEvents"> & {
      unknownEvents: readonly number[]
    }
  >
}>
