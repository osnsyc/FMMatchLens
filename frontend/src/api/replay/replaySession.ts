import {
  HistoricalDerivations,
  type HistoricalDerivationsState,
} from "@/api/replay/replayDerivations"
import { metadataAtTick } from "@/api/archiveMetadata"
import type { ReplayArchive } from "@/api/replay/replayTypes"
import {
  calculateFrameRatingContributions,
  toMatchSnapshot,
  formationSnapshotsAt,
  type RatingContribution,
} from "@/api/realtimeMatch"
import type { MatchSnapshot } from "@/types/match"
import type { RatingWeightConfiguration } from "@/lib/ratingCalculator"

type ReplayCheckpoint = {
  index: number
  state: HistoricalDerivationsState
}

export type ReplaySessionOptions = {
  checkpointInterval?: number
  maxCheckpoints?: number
  allowLocalAssets?: boolean
  ratingConfiguration?: RatingWeightConfiguration
}

export class ReplaySession {
  readonly frameCount: number
  private readonly checkpointInterval: number
  private readonly maxCheckpoints: number
  private readonly derivations = new HistoricalDerivations()
  private readonly checkpoints = new Map<number, ReplayCheckpoint>()
  private readonly ratingKeyframes = new Map<number, readonly (RatingContribution | undefined)[]>()
  private index = -1
  private cachedSnapshot?: MatchSnapshot
  private disposed = false
  private readonly archive: ReplayArchive
  private allowLocalAssets: boolean
  private ratingConfiguration?: RatingWeightConfiguration
  private processedFrames = 0

  constructor(archive: ReplayArchive, options: ReplaySessionOptions = {}) {
    this.archive = archive
    this.allowLocalAssets = options.allowLocalAssets ?? true
    this.ratingConfiguration = options.ratingConfiguration ?? archive.ratingConfiguration
    this.frameCount = archive.frameCount
    this.checkpointInterval = Math.max(1, options.checkpointInterval ?? 2_400)
    this.maxCheckpoints = Math.max(1, options.maxCheckpoints ?? 4)
  }

  get currentIndex() {
    return this.index
  }

  get checkpointCount() {
    return this.checkpoints.size
  }

  get processedFrameCount() {
    return this.processedFrames
  }

  setAllowLocalAssets(allowLocalAssets: boolean) {
    this.assertActive()
    if (allowLocalAssets === this.allowLocalAssets) return undefined
    this.allowLocalAssets = allowLocalAssets
    if (this.index >= 0) return this.buildSnapshot()
  }

  setRatingConfiguration(configuration: RatingWeightConfiguration | undefined) {
    this.assertActive()
    const next = configuration ?? this.archive.ratingConfiguration
    if (next === this.ratingConfiguration) return undefined
    this.ratingConfiguration = next
    this.ratingKeyframes.clear()
    if (this.index >= 0) return this.buildSnapshot()
  }

  advanceTo(frameIndex: number): MatchSnapshot {
    this.assertActive()
    const target = this.clampIndex(frameIndex)
    if (target === this.index && this.cachedSnapshot) return this.cachedSnapshot
    if (target < this.index) return this.seek(target)

    // A prior playback pass may already have a checkpoint between the current
    // cursor and a forward seek target. Reuse it instead of replaying that
    // known range again.
    const forwardCheckpoint = this.nearestCheckpoint(target)
    if (forwardCheckpoint && forwardCheckpoint.index > this.index) {
      this.derivations.restoreState(forwardCheckpoint.state)
      this.index = forwardCheckpoint.index
      this.cachedSnapshot = undefined
      this.touchCheckpoint(forwardCheckpoint)
    }

    for (let next = this.index + 1; next <= target; next += 1) {
      this.derivations.appendFrame(
        this.archive.frames[next],
        this.archive.streamRevisions[next]
      )
      this.processedFrames += 1
      this.index = next
      if (
        next === 0 ||
        (next % this.checkpointInterval === 0 &&
          target - next < this.checkpointInterval)
      ) {
        this.saveCheckpoint(next)
      }
    }
    return this.buildSnapshot()
  }

  seek(frameIndex: number): MatchSnapshot {
    this.assertActive()
    const target = this.clampIndex(frameIndex)
    if (target >= this.index) return this.advanceTo(target)
    const checkpoint = this.nearestCheckpoint(target)
    if (checkpoint) {
      this.derivations.restoreState(checkpoint.state)
      this.index = checkpoint.index
      this.touchCheckpoint(checkpoint)
    } else {
      this.derivations.reset()
      this.index = -1
    }
    this.cachedSnapshot = undefined
    return this.advanceTo(target)
  }

  reset() {
    this.assertActive()
    this.derivations.reset()
    this.checkpoints.clear()
    this.ratingKeyframes.clear()
    this.index = -1
    this.processedFrames = 0
    this.cachedSnapshot = undefined
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.derivations.reset()
    this.checkpoints.clear()
    this.ratingKeyframes.clear()
    this.cachedSnapshot = undefined
  }

  private buildSnapshot() {
    const ratingContributions = this.ratingContributionsAt(this.index)
    this.cachedSnapshot = replaySnapshot(
      this.archive,
      this.index,
      this.derivations,
      this.cachedSnapshot,
      this.allowLocalAssets,
      this.ratingConfiguration,
      ratingContributions,
    )
    return this.cachedSnapshot
  }

  private ratingContributionsAt(index: number) {
    const isKeyframe = index === 0 || index % this.checkpointInterval === 0
    if (!isKeyframe) return undefined
    const cached = this.ratingKeyframes.get(index)
    if (cached) {
      if (index !== 0) {
        this.ratingKeyframes.delete(index)
        this.ratingKeyframes.set(index, cached)
      }
      return cached
    }
    const calculated = calculateFrameRatingContributions(
      this.archive.frames[index],
      this.ratingConfiguration,
    )
    this.ratingKeyframes.set(index, calculated)
    while (this.ratingKeyframes.size > this.maxCheckpoints) {
      const removable = [...this.ratingKeyframes.keys()].find((key) => key !== 0)
      if (removable == null) break
      this.ratingKeyframes.delete(removable)
    }
    return calculated
  }

  private saveCheckpoint(index: number) {
    if (
      !this.checkpoints.has(index) &&
      this.checkpoints.size >= this.maxCheckpoints
    ) {
      const earliestCached = [...this.checkpoints.keys()].find(
        (key) => key !== 0
      )
      // A backward replay should not evict all of the warm forward path. Frame
      // zero already bounds the cold prefix, so retain the farther LRU entries.
      if (earliestCached != null && index < earliestCached) return
    }
    const checkpoint = { index, state: this.derivations.exportState() }
    this.checkpoints.delete(index)
    this.checkpoints.set(index, checkpoint)
    while (this.checkpoints.size > this.maxCheckpoints) {
      const removable = [...this.checkpoints.keys()].find((key) => key !== 0)
      if (removable == null) break
      this.checkpoints.delete(removable)
    }
  }

  private nearestCheckpoint(target: number) {
    let selected: ReplayCheckpoint | undefined
    for (const checkpoint of this.checkpoints.values()) {
      if (
        checkpoint.index <= target &&
        (!selected || checkpoint.index > selected.index)
      ) {
        selected = checkpoint
      }
    }
    return selected
  }

  private touchCheckpoint(checkpoint: ReplayCheckpoint) {
    if (checkpoint.index === 0) return
    this.checkpoints.delete(checkpoint.index)
    this.checkpoints.set(checkpoint.index, checkpoint)
  }

  private clampIndex(index: number) {
    if (this.frameCount === 0) throw new Error("Replay archive has no frames")
    return Math.min(this.frameCount - 1, Math.max(0, Math.trunc(index)))
  }

  private assertActive() {
    if (this.disposed) throw new Error("ReplaySession has been disposed")
  }
}

/** Builds the bootstrap screen without creating a second persistent session. */
export function buildInitialReplaySnapshot(
  archive: ReplayArchive,
  options: Pick<ReplaySessionOptions, "allowLocalAssets" | "ratingConfiguration"> = {}
) {
  if (archive.frameCount === 0) throw new Error("Replay archive has no frames")
  const derivations = new HistoricalDerivations()
  derivations.appendFrame(archive.frames[0], archive.streamRevisions[0])
  return replaySnapshot(
    archive,
    0,
    derivations,
    undefined,
    options.allowLocalAssets ?? true,
    options.ratingConfiguration
  )
}

function replaySnapshot(
  archive: ReplayArchive,
  index: number,
  derivations: HistoricalDerivations,
  previous?: MatchSnapshot,
  allowLocalAssets = true,
  ratingConfiguration = archive.ratingConfiguration,
  ratingContributions?: readonly (RatingContribution | undefined)[]
) {
  const frame = archive.frames[index]
  const isFullTime = archive.summary.ended && index === archive.frameCount - 1
  const historical = derivations.snapshot(frame.tick, isFullTime)
  const metadata =
    metadataAtTick(archive.metadataTimeline, frame.tick) ??
    archive.metadataTimeline[0] ??
    archive.metadata
  const snapshot = toMatchSnapshot(
    frame,
    historical.xgTimeline,
    metadata,
    historical.events,
    historical.heatmaps,
    historical.tacticalEvents,
    historical.xgShots,
    historical.momentum,
    historical.rollingMomentum,
    formationSnapshotsAt(
      archive.formationFrames,
      frame.tick,
      (tick) =>
        metadataAtTick(archive.metadataTimeline, tick) ?? archive.metadata,
      allowLocalAssets
    ),
    previous,
    allowLocalAssets,
    ratingConfiguration,
    ratingContributions
  )
  return {
    ...snapshot,
    firstHalfAttackDirection: historical.firstHalfAttackDirection,
    momentumPeriods: historical.momentumPeriods,
    pressureStats: historical.pressureStats,
    xt: historical.xt,
    packing: historical.packing,
    possessions: historical.possessions,
    isFullTime,
  }
}

export function replayFrameIndexAtPercent(ticks: Int32Array, percent: number) {
  if (ticks.length <= 1) return 0
  const clamped = Math.min(100, Math.max(0, percent))
  const target =
    ticks[0] + ((ticks[ticks.length - 1] - ticks[0]) * clamped) / 100
  let low = 0
  let high = ticks.length - 1
  while (low < high) {
    const middle = (low + high) >>> 1
    if (ticks[middle] < target) low = middle + 1
    else high = middle
  }
  if (low === 0) return 0
  return target - ticks[low - 1] <= ticks[low] - target ? low - 1 : low
}
