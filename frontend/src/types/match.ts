export type TeamSide = "home" | "away"
export type TacticalEventFilterMode = "all" | TeamSide | "individual"

export const playerPositionLabels = [
  "GK",
  "SW",
  "DL",
  "DC",
  "DR",
  "DM",
  "ML",
  "MC",
  "MR",
  "AML",
  "AMC",
  "AMR",
  "ST",
  "WBL",
  "WBR",
] as const
export type PlayerPosition = (typeof playerPositionLabels)[number]
export type PlayerPositionFamiliarities = Partial<
  Record<PlayerPosition, number>
>

export type MatchEventType =
  "goal" | "own_goal" | "assist_candidate" | "yellow_card" | "red_card"

export type MatchEvent = {
  id: string
  type: MatchEventType
  minute: number
  tick?: number
  team?: TeamSide
  playerId?: number
}

export type XgTimelinePoint = {
  minute: number
  home: number
  away: number
}

export type XgShotConfidence = "exact" | "matched" | "estimated"

export type XgShotPoint = {
  sequenceIndex?: number
  id: string
  eventIndex: number
  team: TeamSide
  playerId?: number
  tick: number
  displayTick: number
  minute: number
  x: number
  y: number
  xg: number
  metricId: Extract<
    TacticalEventMetricId,
    | "goals"
    | "shotsOnTarget"
    | "shotsOffTarget"
    | "hitWoodwork"
    | "blockedShots"
  >
  nativeEventType: number
  annotations?: TacticalEventAnnotation[]
  confidence: XgShotConfidence
}

export type MomentumPeriod = {
  startMinute: number
  endMinute: number
  startTick: number
  endTick: number
  windowEnds: readonly number[]
}

export type MatchMomentumPoint = {
  value: number
  timeTicks: number
  minute: number
  homeWeight: number
  awayWeight: number
}

export type PositionHeatmapRange = "full" | "half" | "recent15"
export type HeatmapPhase = "all" | "inPossession" | "outOfPossession"
export type HeatmapScope =
  { type: "team"; team: TeamSide } | { type: "player"; playerId: number }
export type HeatmapRange =
  | PositionHeatmapRange
  | {
      type: "custom"
      fromTick: number
      toTick: number
    }
export type HeatmapQuery = {
  scope: HeatmapScope
  phase: HeatmapPhase
  range: HeatmapRange
}
export type HeatmapGrid = {
  width: 40
  height: 60
  /** Team-relative display coordinates: own goal below, attack upwards. */
  density: Float32Array
  sampleCount: number
  averageX: number
  averageY: number
}
export type HeatmapSnapshot = {
  /**
   * Query-keyed live view. The map itself is read-only, but grid objects are
   * reused and updated by HeatmapDerivations to avoid per-frame allocations.
   * Use getHeatmap() rather than retaining individual grid references.
   */
  grids: ReadonlyMap<string, HeatmapGrid>
  revision: number
}

export type TacticalEventMetricId =
  | "goals"
  | "shotsOnTarget"
  | "shotsOffTarget"
  | "hitWoodwork"
  | "blockedShots"
  | "passesCompleted"
  | "passesIncomplete"
  | "keyPasses"
  | "crossesCompleted"
  | "crossesIncomplete"
  | "fouled"
  | "foulsCommitted"
  | "tacklesWon"
  | "tacklesLost"
  | "aerialsWon"
  | "aerialsLost"
  | "interceptions"
  | "clearances"
  | "defensiveBlocks"
  | "dribblesCompleted"
  | "possessionGained"
  | "possessionLost"
  | "touches"
  | "offsides"
  | "goalkeeperSavesHeld"
  | "goalkeeperSavesParried"

export type TacticalEventAnnotation =
  | "corner"
  | "passTurnedOver"
  | "passBlocked"
  | "crossIntercepted"
  | "crossBlocked"
  | "crossOutOfPlay"
  | "goalkeeperSaveHeld"
  | "goalkeeperSaveParried"
  | "goalkeeperSaveTipped"
  | "attackingFreeKick"
  | "defensiveFreeKick"
  | "clearCutChance"
  | "halfChance"
  | "yellowCard"
  | "redCard"
  | "penaltyKick"
  | "ownGoal"
  | "keyTackle"

export type TacticalEventPoint = {
  id: string
  metricId: TacticalEventMetricId
  metricIds?: TacticalEventMetricId[]
  playerId: number
  receiverPlayerId?: number
  team: TeamSide
  tick: number
  displayTick: number
  minute: number
  x: number
  y: number
  anchorX?: number
  anchorY?: number
  trajectoryStartX?: number
  trajectoryStartY?: number
  trajectoryPoints?: Array<{ x: number; y: number }>
  endX?: number
  endY?: number
  nativeEventType: number
  flags: number
  sequenceIndex?: number
  completionTick?: number
  annotations?: TacticalEventAnnotation[]
}

export type PlayerStats = {
  highCrossesAttempted?: number
  highCrossesCompleted?: number
  lowCrossesAttempted?: number
  lowCrossesCompleted?: number
  npxg?: number
  xgFaced?: number
  xgOnTargetFaced?: number
  longShots?: number
  halfChances?: number
  shortPassesAttempted?: number
  shortPassesCompleted?: number
  mediumPassesAttempted?: number
  mediumPassesCompleted?: number
  longPassesAttempted?: number
  longPassesCompleted?: number
  switchesAttempted?: number
  switchesCompleted?: number
  keyHeaders?: number
  blocksAllTypes?: number
  directFreeKickGoals?: number
  flaggedClearances?: number
  goalsOutsideBox?: number
  freeKickShots?: number

  openPlayXa?: number
  penaltyAttempts?: number
  blocks?: number
  penaltiesFaced?: number
  penaltiesSaved?: number
  yellowCards?: number
  redCards?: number
  openPlayKeyPasses?: number
  errorsLeadingToGoal?: number
  possessionWon?: number

  goalsConceded?: number
  chancesCreated?: number
  offsides?: number
  headersLost?: number
  possessionLost?: number
  pressesAttempted?: number
  pressesWon?: number
  shotsOutsideBox?: number
  sprints?: number

  goals?: number
  assists?: number
  penalties?: number
  ownGoals?: number
  xg?: number
  xa?: number
  shots?: number
  shotsOnTarget?: number
  blockedShots?: number
  clearCutChances?: number
  hitWoodwork?: number
  dribbles?: number
  fouls?: number
  fouled?: number
  crosses?: number
  crossesCompleted?: number
  passes?: number
  passesCompleted?: number
  progressivePasses?: number
  keyPasses?: number
  tacklesAttempted?: number
  tacklesWon?: number
  keyTackles?: number
  aerials?: number
  aerialsWon?: number
  interceptions?: number
  throwIns?: number
  corners?: number
  defensiveFreeKicks?: number
  attackingFreeKicks?: number
  clearances?: number
  shotsFaced?: number
  savesHeld?: number
  savesParried?: number
  savesTipped?: number
  distanceM?: number
  overallPhysicalCondition?: number
  matchSharpness?: number
  /** Match UI morale, 1–20; absent in archives before 2.12. */
  morale?: number
}

export type PlayerProfile = {
  weeklyWage?: number
  heightCm?: number
  condition?: number
  morale?: number
  currentAbility?: number
  potentialAbility?: number
  currentReputation?: number
  dateOfBirth?: string
  nationUid?: number
  bodyType?: number
  guideValueGbp?: number
  internationalApps?: number
  internationalGoals?: number
  youthApps?: number
  youthGoals?: number
  matchSharpness?: number
  seasonStats?: PlayerSeasonStats
}

export type PlayerSeasonStats = {
  friendly?: PlayerSeasonStatsSlot
  league?: PlayerSeasonStatsSlot
  cup?: PlayerSeasonStatsSlot
  otherCompetition?: PlayerSeasonStatsSlot
  international?: PlayerSeasonStatsSlot
  clubTotal?: PlayerSeasonStatsSlot
  unknown?: PlayerSeasonStatsSlot
  internationalTotal?: PlayerSeasonStatsSlot
}

export type PlayerSeasonStatsSlot = {
  ratingSumTimes10?: number
  minutes?: number
  starts?: number
  substituteAppearances?: number
  appearances?: number
  goals?: number
  assists?: number
  goalsConceded?: number
  penaltyAttempts?: number
  penaltiesScored?: number
  playerOfMatchAwards?: number
  redCards?: number
  yellowCards?: number
  cleanSheets?: number
  detailed?: PlayerSeasonDetailedStats
}

export type PlayerSeasonDetailedStats = {
  expectedGoalsFacedTimes100?: number
  /** +0x32: saves tipped for keepers; open-play cross attempts for outfield players. */
  savesTipped?: number
  /** +0x34: xGOT faced times 100 for keepers; integer open-play cross completions for outfield players. */
  expectedGoalsOnTargetFacedTimes100?: number
  keyHeaders?: number
  directFreeKickGoals?: number
  secondYellowCards?: number
  freeKickShots?: number
  goalsMinusExpectedGoalsTimes100?: number
  defensiveBlocks?: number
  shortPassesAttempted?: number
  shortPassesCompleted?: number
  mediumPassesAttempted?: number
  mediumPassesCompleted?: number
  longPassesAttempted?: number
  longPassesCompleted?: number
  switchesAttempted?: number
  switchesCompleted?: number
  teamGoals?: number
  teamGoalsConceded?: number
  wins?: number
  losses?: number
  passesAttempted?: number
  passesCompleted?: number
  tacklesAttempted?: number
  tacklesWon?: number
  headersAttempted?: number
  headersWon?: number
  dribbles?: number
  fouls?: number
  fouled?: number
  shots?: number
  shotsOnTarget?: number
  errorsLeadingToGoal?: number
  distanceKmTimes10?: number
  offsides?: number
  openPlayCrossesCompleted?: number
  keyPasses?: number
  keyTackles?: number
  interceptions?: number
  chancesCreated?: number
  blocks?: number
  possessionLost?: number
  possessionWon?: number
  expectedGoalsTimes100?: number
  expectedAssistsTimes100?: number
  clearances?: number
  goalsOutsideBox?: number
  openPlayCrossesAttempted?: number
  shotsOutsideBox?: number
  goalsPreventedTimes100?: number
  sprints?: number
  progressivePasses?: number
  pressesAttempted?: number
  pressesWon?: number
  openPlayKeyPasses?: number
  nonPenaltyExpectedGoalsTimes100?: number
  crossesAttempted?: number
  crossesCompleted?: number
  headersLost?: number
}

export type PlayerAttributes = {
  technical: Record<string, number>
  mental: Record<string, number>
  physical: Record<string, number>
  goalkeeping: Record<string, number>
  traits?: string
}

export type TeamStats = {
  openPlayXa?: number
  aerialsLost?: number
  shortPassesAttempted?: number
  shortPassesCompleted?: number
  mediumPassesAttempted?: number
  mediumPassesCompleted?: number
  longPassesAttempted?: number
  longPassesCompleted?: number
  switchesAttempted?: number
  switchesCompleted?: number
  pressesAttempted?: number
  pressesWon?: number
  flaggedClearances?: number
  passesDefensiveThird?: number
  passesMiddleThird?: number
  passesCompletedDefensiveThird?: number
  passesCompletedMiddleThird?: number
  passesCompletedAttackingThird?: number
  longShots?: number
  blocksAllTypes?: number
  penaltyAttempts?: number
  penalties?: number
  halfChances?: number
  ownGoals?: number
  savesHeld?: number
  savesParried?: number
  savesTipped?: number
  penaltiesFaced?: number
  penaltiesSavedByOpponent?: number
  defensiveBlocks?: number
  freeKicks?: number
  defensiveActionsZone0?: number
  defensiveActionsZone1?: number
  defensiveActionsZone2?: number
  defensiveActionsZone3?: number
  defensiveActionsZone4?: number
  defensiveActionsZone5?: number
  possessionWonZone0?: number
  possessionWonZone1?: number
  possessionWonZone2?: number
  possessionWonZone3?: number
  possessionWonZone4?: number
  possessionWonZone5?: number
  possessionLostZone0?: number
  possessionLostZone1?: number
  possessionLostZone2?: number
  possessionLostZone3?: number
  possessionLostZone4?: number
  possessionLostZone5?: number

  goals: number
  xg: number
  possessionTime: number
  shots: number
  shotsOnTarget: number
  firstHalfShots: number
  secondHalfShots: number
  shotsOffTarget: number
  blockedShots: number
  clearCutChances: number
  hitWoodwork: number
  passes: number
  passesCompleted: number
  progressivePasses: number
  finalThirdPasses: number
  keyPasses: number
  crosses: number
  crossesCompleted: number
  dribbles: number
  assists: number
  xa: number
  corners: number
  offsides: number
  tacklesAttempted: number
  tacklesWon: number
  keyTackles: number
  interceptions: number
  clearances: number
  aerials: number
  aerialsWon: number
  fouls: number
  fouled: number
  yellowCards: number
  redCards: number
  defensiveFreeKicks: number
  attackingFreeKicks: number
  throwIns: number
}

export type PlayerAttributeRanges = Record<string, {
  min?: number | null
  max?: number | null
  lowerReceived: boolean
  upperReceived: boolean
}>

export type MatchPlayer = {
  id: number
  uid?: number
  name: string
  fullName?: string
  portraitPath?: string
  portraitUrl?: string
  team: TeamSide
  shirtNumber?: number
  squadNumber?: number
  shirtName?: string
  position?: string
  positionFamiliarities?: PlayerPositionFamiliarities
  inPossession?: PlayerTacticalAssignment
  outOfPossession?: PlayerTacticalAssignment
  rating?: number
  ratingContribution?: import("@/api/realtimeMatch").RatingContribution
  resolveRatingContribution?: () => import("@/api/realtimeMatch").RatingContribution | undefined
  age?: number
  isStarter?: boolean
  isOnPitch: boolean
  coordinate?: {
    rawX: number
    rawY: number
    displayX: number
    displayY: number
  }
  status?: {
    penalties?: number
    ownGoals?: number
    subbedOnMinute?: number
    subbedOffMinute?: number
    subbedOnTick?: number
    leftPitchTick?: number
    sentOffMinute?: number
  }
  profile?: PlayerProfile
  attributes?: PlayerAttributes
  attributeRanges?: PlayerAttributeRanges
  transferValueText?: string
  weeklyWageText?: string
  stats: PlayerStats
}

export type PlayerTacticalAssignment = {
  positionMask: number
  position: string
  roleDuty: string
  role: string
  roleAbbreviation: string
  duty?: string
}

export type FormationSnapshot = {
  tick: number
  minute: number
  players: MatchPlayer[]
}

export type MatchManager = {
  uid?: number
  firstName?: string
  secondName?: string
  isHumanControlled: boolean
}

export type TeamThemeColors = {
  light: string
  dark: string
}

export type MatchSnapshot = import("@/api/matchPeriod").MatchDirection & {
  competition?: { uid?: number; name?: string; logoUrl?: string }
  isFullTime?: boolean
  /** Live history and final metadata have been synchronized for report export. */
  reportDataReady?: boolean
  pomUid?: number
  tactics?: import("@/components/formation/tactics").DecodedTacticalSnapshot
  matchId?: string
  /** Actual venue dimensions in metres when available. */
  pitchDimensions?: {
    length: number
    width: number
  }
  clock: {
    minute: number
    second: number
    elapsedMinute: number
    elapsedSecond: number
    elapsedTick: number
  }
  period: number
  matchPeriod?: number | null
  executedStage?: number | null
  xt?: import("@/api/xt/expectedThreat").XtSnapshot
  packing?: import("@/api/packing/packing").PackingSnapshot
  possessions?: import("@/api/possession/possessionTypes").PossessionSnapshot
  momentumPeriods?: readonly MomentumPeriod[]
  pressureStats?: import("@/components/tactical/shared/core/pressureStats").PressureStats
  score: { home: number; away: number }
  home: {
    uid?: number
    clubUid?: number
    name: string
    color?: string
    colorSource?: import("@/lib/teamColors").TeamColorSource
    themeColors?: TeamThemeColors
    logoPath?: string
    logoUrl?: string
    manager?: MatchManager
    formation?: string
    stats: TeamStats
  }
  away: {
    uid?: number
    clubUid?: number
    name: string
    color?: string
    colorSource?: import("@/lib/teamColors").TeamColorSource
    themeColors?: TeamThemeColors
    logoPath?: string
    logoUrl?: string
    manager?: MatchManager
    formation?: string
    stats: TeamStats
  }
  players: MatchPlayer[]
  events: MatchEvent[]
  xgTimeline: XgTimelinePoint[]
  heatmaps: HeatmapSnapshot
  tacticalEvents: TacticalEventPoint[]
  xgShots: XgShotPoint[]
  momentum: MatchMomentumPoint[]
  rollingMomentum: MatchMomentumPoint[]
  formationSnapshots?: FormationSnapshot[]
}

/** Raw native inputs: UInt64 values are fixed-width hex strings, byte arrays base64. */
export type TacticalRoleInstructions = { roleKey: string; bits: string; markPosition: number; markPlayer: number }
export type TacticalPosition = {
  positionMask: number
  auxiliary: number
  flags: number
  roleDuty: string
  instructions: TacticalRoleInstructions[] | null
  applicability: { instructionId: number; roleMask: string }[] | null
}
export type TacticalPersonalOverride = { personKey: number; positions: TacticalPosition[] }
export type TacticalConfiguration = {
  teamInstructions: string
  styleKey: number
  nameUtf8: string | null
  additionalState: number
  mentality: number
  phaseSlotMapping: string
  inPossession: TacticalPosition[]
  outOfPossession: TacticalPosition[]
  inPossessionOverrides: TacticalPersonalOverride[] | null
  outOfPossessionOverrides: TacticalPersonalOverride[] | null
}
export type TacticalPlayerSlot = { slot: number; playerId: number; rosterSlot: number | null; tacticSlot: number | null; oppositionPositionKey: number | null }
export type TacticalTweakInstruction = { instruction: number; value: number }
export type TacticalTweak = {
  id: number
  targetSelectionIndex: number
  axis: number
  additionalState: number
  absoluteOverrides: TacticalTweakInstruction[]
  shiftOverrides: TacticalTweakInstruction[]
  playerSlot: number | null
}
export type TacticalTeamData = {
  status: "complete" | "partial" | "unavailable"
  processing: TacticalConfiguration | null
  command: TacticalConfiguration | null
  personalOpposition: string | null
  positionOpposition: { positionKey: number; packedInstructions: number }[] | null
  players: TacticalPlayerSlot[]
  activeTweaks?: TacticalTweak[] | null
}
export type TacticalSnapshot = {
  revision: number
  observedTick: number
  capturedUnixMilliseconds: number
  home: TacticalTeamData
  away: TacticalTeamData
}
