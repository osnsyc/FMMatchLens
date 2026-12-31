import type {
  RealtimeFrame,
  RealtimeMatchMetadata,
  RealtimeMomentumEventUpdate,
  RealtimeMomentumPoint,
} from "@/api/realtimeMatch"
import type { LocalArchiveSummary } from "@/api/localArchive"
import type { RatingWeightConfiguration } from "@/lib/ratingCalculator"
import type { PressureStats } from "@/components/tactical/shared/core/pressureStats"
import type {
  HeatmapSnapshot,
  MatchEvent,
  MatchMomentumPoint,
  MomentumPeriod,
  TacticalEventPoint,
  XgShotPoint,
  XgTimelinePoint,
} from "@/types/match"

export type StreamRevision<T> = {
  commonLength: number
  tail: readonly T[]
}

export type ReplayStreamRevision = {
  carryRevisions?: readonly { id: number; event?: import("@/api/carries").CarryEvent }[]
  hasCarryControl?: boolean
  packing?: readonly import("@/api/packing/packing").PackingChange[]
  momentumEvents: StreamRevision<RealtimeMomentumEventUpdate>
  momentum: StreamRevision<RealtimeMomentumPoint>
  rollingMomentum: StreamRevision<RealtimeMomentumPoint>
}

/**
 * A frame retained for replay. Cumulative streams are removed and represented
 * once in ReplayArchive.streamRevisions instead.
 */
export type ReplayFrame = RealtimeFrame

export type ReplayArchive = {
  summary: LocalArchiveSummary
  frameCount: number
  ticks: Int32Array
  metadata?: RealtimeMatchMetadata
  metadataTimeline: readonly RealtimeMatchMetadata[]
  formationFrames: readonly ReplayFrame[]
  frames: readonly ReplayFrame[]
  streamRevisions: readonly ReplayStreamRevision[]
  ratingConfiguration?: RatingWeightConfiguration
}

export type HistoricalDerivationSnapshot = import("@/api/matchPeriod").MatchDirection & {
  pressureStats: PressureStats
  xt: import("@/api/xt/expectedThreat").XtSnapshot
  packing: import("@/api/packing/packing").PackingSnapshot
  possessions: import("@/api/possession/possessionTypes").PossessionSnapshot
  momentumPeriods: readonly MomentumPeriod[]
  xgTimeline: XgTimelinePoint[]
  events: MatchEvent[]
  tacticalEvents: TacticalEventPoint[]
  xgShots: XgShotPoint[]
  heatmaps: HeatmapSnapshot
  momentum: MatchMomentumPoint[]
  rollingMomentum: MatchMomentumPoint[]
}
