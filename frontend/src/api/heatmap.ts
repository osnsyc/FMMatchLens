import type { RealtimeFrame } from "@/api/realtimeMatch"
import { homeAttackDirection, MatchPeriodTimeline, playingPeriod, type AttackDirection } from "@/api/matchPeriod"
import { passMapPosition } from "@/api/passMap"
import type {
  HeatmapGrid,
  HeatmapPhase,
  HeatmapQuery,
  HeatmapScope,
  HeatmapSnapshot,
  PositionHeatmapRange,
  TeamSide,
} from "@/types/match"

export const HEATMAP_GRID_WIDTH = 40 as const
export const HEATMAP_GRID_HEIGHT = 60 as const
export const HEATMAP_BLUR_STEP_RATIO = 0.02

const GRID_WIDTH = HEATMAP_GRID_WIDTH
const GRID_HEIGHT = HEATMAP_GRID_HEIGHT
const CELL_COUNT = GRID_WIDTH * GRID_HEIGHT
const EMPTY_DENSITY = new Float32Array(CELL_COUNT)

type Accumulator = {
  sampleCount: number
  sumX: number
  sumY: number
  density: Float64Array
  output?: HeatmapGrid
  dirty: boolean
}

type Sample = {
  playerId: number
  team: TeamSide
  phase: Exclude<HeatmapPhase, "all">
  x: number
  y: number
}

type RecentFrame = {
  minute: number
  samples: Sample[]
}

const ranges: PositionHeatmapRange[] = ["full", "half", "recent15"]

export type HeatmapDerivationsState = {
  pendingDirection: RealtimeFrame[]
  stores: Array<
    [PositionHeatmapRange, Array<[string, Omit<Accumulator, "output">]>]
  >
  recentFrames: RecentFrame[]
  halfKey: number
  revision: number
}

/**
 * Incremental heatmap data engine. Forward playback visits every historical
 * frame exactly once; recent15 is maintained as a +1/-1 sliding window.
 */
export class HeatmapDerivations {
  private pendingDirection: RealtimeFrame[] = []
  private stores: Record<PositionHeatmapRange, Map<string, Accumulator>> = {
    full: new Map(),
    half: new Map(),
    recent15: new Map(),
  }
  private recentFrames: RecentFrame[] = []
  private recentStart = 0
  private halfKey = -1
  private snapshotCache: HeatmapSnapshot = { grids: new Map(), revision: 0 }
  private indexDirty = true
  private revision = 0
  private snapshotRevision = -1

  reset() {
    this.pendingDirection = []
    for (const range of ranges) this.stores[range].clear()
    this.recentFrames = []
    this.recentStart = 0
    this.halfKey = -1
    this.snapshotCache = { grids: new Map(), revision: 0 }
    this.indexDirty = true
    this.revision = 0
    this.snapshotRevision = -1
  }

  append(frames: readonly RealtimeFrame[]) {
    for (const frame of frames) this.appendFrame(frame)
  }

  appendRange(
    frames: readonly RealtimeFrame[],
    fromInclusive: number,
    toInclusive: number
  ) {
    const start = Math.max(0, fromInclusive)
    const end = Math.min(frames.length - 1, toInclusive)
    for (let index = start; index <= end; index += 1) {
      this.appendFrame(frames[index])
    }
  }

  appendFrame(frame: RealtimeFrame) {
    const direction = frame.firstHalfAttackDirection
    if (direction === null) {
      this.pendingDirection.push(frame)
      return
    }
    if (this.pendingDirection.length) {
      for (const pending of this.pendingDirection) this.processFrame(pending, direction)
      this.revision += this.pendingDirection.length
      this.pendingDirection = []
    }
    this.processFrame(frame, direction)
    this.revision += 1
  }

  snapshot(): HeatmapSnapshot {
    // Accumulator output grids are intentionally reused. Consumers receive a
    // fresh read-only index, while grid storage remains allocation-stable.
    const grids = this.indexDirty
      ? new Map<string, HeatmapGrid>()
      : (this.snapshotCache.grids as Map<string, HeatmapGrid>)
    for (const range of ranges) {
      for (const [key, accumulator] of this.stores[range]) {
        const output = toGrid(accumulator)
        if (this.indexDirty) grids.set(`${key}:${range}`, output)
      }
    }
    if (this.indexDirty || this.snapshotRevision !== this.revision) {
      this.snapshotCache = { grids, revision: this.revision }
      this.indexDirty = false
      this.snapshotRevision = this.revision
    }
    return this.snapshotCache
  }

  getHeatmap(query: HeatmapQuery): HeatmapGrid {
    return getHeatmap(this.snapshot(), query)
  }

  exportState(): HeatmapDerivationsState {
    return {
      pendingDirection: this.pendingDirection.slice(),
      stores: ranges.map((range) => [
        range,
        [...this.stores[range]].map(([key, accumulator]) => [
          key,
          {
            sampleCount: accumulator.sampleCount,
            sumX: accumulator.sumX,
            sumY: accumulator.sumY,
            density: accumulator.density.slice(),
            dirty: true,
          },
        ]),
      ]),
      recentFrames: this.recentFrames.slice(this.recentStart),
      halfKey: this.halfKey,
      revision: this.revision,
    }
  }

  restoreState(state: HeatmapDerivationsState) {
    this.reset()
    this.pendingDirection = state.pendingDirection.slice()
    for (const [range, entries] of state.stores) {
      this.stores[range] = new Map(
        entries.map(([key, accumulator]) => [
          key,
          { ...accumulator, density: accumulator.density.slice() },
        ])
      )
    }
    this.recentFrames = state.recentFrames.slice()
    this.recentStart = 0
    this.halfKey = state.halfKey
    this.revision = state.revision
    this.snapshotRevision = -1
    this.indexDirty = true
  }

  private processFrame(frame: RealtimeFrame, firstHalfDirection?: AttackDirection) {
    const minute = frameMinute(frame)
    // Stoppage time belongs to its actual period, even after minute 45/90.
    const nextHalfKey = playingPeriod(frame, this.halfKey)
    if (nextHalfKey !== this.halfKey) {
      this.halfKey = nextHalfKey
      this.stores.half.clear()
      this.indexDirty = true
    }

    const samples: Sample[] = []
    const halfWidth = validPitchHalf(frame.halfPitchWidth)
    const halfLength = validPitchHalf(frame.halfPitchLength)
    const inPlayingPeriod = frame.matchPeriod === undefined ||
      (frame.matchPeriod != null && frame.matchPeriod >= 6 && frame.matchPeriod <= 9)
    if (inPlayingPeriod && frame.possessionTeam != null && halfWidth && halfLength) {
      const homeDirection = homeAttackDirection(nextHalfKey, firstHalfDirection)
      for (const player of frame.players) {
        if (
          !player.isOnPitch ||
          !Number.isFinite(player.x) ||
          !Number.isFinite(player.y)
        )
          continue
        const { x, y } = passMapPosition(
          normalize(homeDirection * player.y, -halfLength, halfLength),
          normalize(homeDirection * player.x, -halfWidth, halfWidth),
          player.team
        )
        const sample: Sample = {
          playerId: player.playerId,
          team: player.team,
          phase:
            frame.possessionTeam === player.team
              ? "inPossession"
              : "outOfPossession",
          x,
          y,
        }
        samples.push(sample)
        this.applySample(this.stores.full, sample, 1)
        this.applySample(this.stores.half, sample, 1)
        this.applySample(this.stores.recent15, sample, 1)
      }
    }

    this.recentFrames.push({ minute, samples })
    const oldestMinute = Math.max(0, minute - 15)
    while (
      this.recentStart < this.recentFrames.length &&
      this.recentFrames[this.recentStart].minute < oldestMinute
    ) {
      for (const sample of this.recentFrames[this.recentStart].samples) {
        this.applySample(this.stores.recent15, sample, -1)
      }
      this.recentStart += 1
    }
    if (this.recentStart > 2_048) {
      this.recentFrames = this.recentFrames.slice(this.recentStart)
      this.recentStart = 0
    }
  }

  private applySample(
    store: Map<string, Accumulator>,
    sample: Sample,
    direction: 1 | -1
  ) {
    const gridX = Math.min(
      GRID_WIDTH - 1,
      Math.max(0, (sample.x / 100) * GRID_WIDTH - 0.5)
    )
    const gridY = Math.min(
      GRID_HEIGHT - 1,
      Math.max(0, (sample.y / 100) * GRID_HEIGHT - 0.5)
    )
    const x0 = Math.floor(gridX)
    const y0 = Math.floor(gridY)
    const x1 = Math.min(GRID_WIDTH - 1, x0 + 1)
    const y1 = Math.min(GRID_HEIGHT - 1, y0 + 1)
    const fractionX = gridX - x0
    const fractionY = gridY - y0
    const cell00 = y0 * GRID_WIDTH + x0
    const cell10 = y0 * GRID_WIDTH + x1
    const cell01 = y1 * GRID_WIDTH + x0
    const cell11 = y1 * GRID_WIDTH + x1
    const weight00 = (1 - fractionX) * (1 - fractionY) * direction
    const weight10 = fractionX * (1 - fractionY) * direction
    const weight01 = (1 - fractionX) * fractionY * direction
    const weight11 = fractionX * fractionY * direction
    const scopes: HeatmapScope[] = [
      { type: "player", playerId: sample.playerId },
      { type: "team", team: sample.team },
    ]
    const phases: HeatmapPhase[] = ["all", sample.phase]
    for (const scope of scopes) {
      for (const phase of phases) {
        const key = queryPrefix(scope, phase)
        let accumulator = store.get(key)
        if (!accumulator && direction === 1) {
          accumulator = {
            sampleCount: 0,
            sumX: 0,
            sumY: 0,
            density: new Float64Array(CELL_COUNT),
            dirty: true,
          }
          store.set(key, accumulator)
          this.indexDirty = true
        }
        if (!accumulator) continue
        accumulator.sampleCount += direction
        accumulator.sumX += sample.x * direction
        accumulator.sumY += sample.y * direction
        accumulator.density[cell00] += weight00
        accumulator.density[cell10] += weight10
        accumulator.density[cell01] += weight01
        accumulator.density[cell11] += weight11
        accumulator.dirty = true
        if (accumulator.sampleCount <= 0) {
          store.delete(key)
          this.indexDirty = true
        }
      }
    }
  }
}

export function getHeatmap(
  snapshot: HeatmapSnapshot,
  query: HeatmapQuery
): HeatmapGrid {
  if (typeof query.range !== "string") {
    // The public query shape reserves custom tick ranges for the next iteration.
    return emptyGrid()
  }
  return (
    snapshot.grids.get(
      `${queryPrefix(query.scope, query.phase)}:${query.range}`
    ) ?? emptyGrid()
  )
}

export function combineHeatmapGrids(
  grids: readonly HeatmapGrid[]
): HeatmapGrid {
  const density = new Float32Array(CELL_COUNT)
  let sampleCount = 0
  let sumX = 0
  let sumY = 0
  for (const grid of grids) {
    sampleCount += grid.sampleCount
    sumX += grid.averageX * grid.sampleCount
    sumY += grid.averageY * grid.sampleCount
    for (let index = 0; index < CELL_COUNT; index += 1) {
      density[index] += grid.density[index] ?? 0
    }
  }
  return {
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    density,
    sampleCount,
    averageX: sampleCount > 0 ? sumX / sampleCount : 50,
    averageY: sampleCount > 0 ? sumY / sampleCount : 50,
  }
}

const BLUR_KERNEL_STANDARD_DEVIATION = 1.648
const COLOR_SCALE_SIGMA_CELLS =
  HEATMAP_BLUR_STEP_RATIO * GRID_WIDTH * BLUR_KERNEL_STANDARD_DEVIATION
const COLOR_SCALE_KERNEL = gaussianKernel(COLOR_SCALE_SIGMA_CELLS)
const COLOR_SCALE_PERCENTILE = 0.99

/**
 * Shared post-blur cell-share P99 ceiling for a set of comparable grids.
 *
 * Rendering and scale estimation use the exact same blur in grid space.
 * P99 keeps isolated peaks from flattening the map and lets comparable grids
 * (for example both teams) share one scale, independently of display size.
 */
export function getHeatmapColorScaleBounds(grids: readonly HeatmapGrid[]) {
  return calculateHeatmapColorScaleBounds(grids)
}

function calculateHeatmapColorScaleBounds(
  grids: readonly HeatmapGrid[],
  blurredByGrid = new Map<HeatmapGrid, Float64Array>(),
  scratch = new Float64Array(CELL_COUNT)
) {
  let rawMaxCellShare = 0
  const blurredCellShares: number[] = []
  for (const grid of grids) {
    if (grid.sampleCount <= 0) continue
    for (const density of grid.density) {
      rawMaxCellShare = Math.max(rawMaxCellShare, density / grid.sampleCount)
    }
    const blurred = getBlurredHeatmapDensity(grid, scratch)
    blurredByGrid.set(grid, blurred)
    for (let y = 0; y < GRID_HEIGHT; y += 1) {
      for (let x = 0; x < GRID_WIDTH; x += 1) {
        const cellShare = blurred[y * GRID_WIDTH + x] / grid.sampleCount
        if (cellShare > 0) blurredCellShares.push(cellShare)
      }
    }
  }
  blurredCellShares.sort((a, b) => a - b)
  const percentileIndex = Math.max(
    0,
    Math.ceil(blurredCellShares.length * COLOR_SCALE_PERCENTILE) - 1
  )
  const blurredP99CellShare = blurredCellShares[percentileIndex] ?? 0
  return { rawMaxCellShare, blurredP99CellShare }
}

export type HeatmapColorScale = {
  /** P99 of blurred density divided by sample count; shared across comparable grids. */
  maxCellShare: number
}

export function getHeatmapColorScale(
  grids: readonly HeatmapGrid[]
): HeatmapColorScale {
  return { maxCellShare: getHeatmapColorScaleBounds(grids).blurredP99CellShare }
}

export type HeatmapRenderData = {
  density: Float32Array
}

/** Prepare one immutable render snapshot, reusing each blur for scale and pixels. */
export function prepareHeatmapRenderData(
  grid: HeatmapGrid,
  comparableGrids: readonly HeatmapGrid[] = [grid]
): HeatmapRenderData {
  const blurredByGrid = new Map<HeatmapGrid, Float64Array>()
  const scratch = new Float64Array(grid.width * grid.height)
  const bounds = calculateHeatmapColorScaleBounds(
    [...new Set([grid, ...comparableGrids])],
    blurredByGrid,
    scratch
  )
  const blurred = blurredByGrid.get(grid)
  return {
    density: blurred
      ? normalizeHeatmapDensity(
          blurred,
          grid.sampleCount * bounds.blurredP99CellShare
        )
      : new Float32Array(grid.width * grid.height),
  }
}

/** No canvas dimensions or device pixel ratio enter this calculation. */
export function getHeatmapDisplayDensity(
  grid: HeatmapGrid,
  colorScale?: HeatmapColorScale
): Float32Array {
  if (!colorScale) return prepareHeatmapRenderData(grid).density
  return normalizeHeatmapDensity(
    getBlurredHeatmapDensity(grid),
    grid.sampleCount * colorScale.maxCellShare
  )
}

function normalizeHeatmapDensity(
  blurred: Float64Array,
  divisor: number
) {
  const density = new Float32Array(blurred.length)
  if (divisor > 0) {
    for (let index = 0; index < blurred.length; index += 1) {
      density[index] = Math.max(
        0,
        Math.min(1, blurred[index] / divisor)
      )
    }
  }
  return density
}

function getBlurredHeatmapDensity(grid: HeatmapGrid, scratch?: Float64Array) {
  const horizontal = blurDensity(
    grid.density,
    grid.width,
    grid.height,
    COLOR_SCALE_KERNEL,
    true,
    scratch
  )
  return blurDensity(
    horizontal,
    grid.width,
    grid.height,
    COLOR_SCALE_KERNEL,
    false
  )
}

export function buildHeatmapSnapshot(
  frames: readonly RealtimeFrame[],
  throughIndex = frames.length - 1
): HeatmapSnapshot {
  const engine = new HeatmapDerivations()
  const end = Math.min(Math.max(throughIndex, -1), frames.length - 1)
  const timeline = new MatchPeriodTimeline()
  for (let index = 0; index <= end; index += 1) {
    const frame = frames[index]
    timeline.append(frame)
    if (timeline.firstHalfAttackDirection === null)
      timeline.observeFirstEvent(frame.momentumEventUpdates ?? frame.momentumEvents.map(event => ({ event })), frame.tick)
    engine.appendFrame({
      ...frame,
      firstHalfAttackDirection: frame.firstHalfAttackDirection === undefined
        ? timeline.firstHalfAttackDirection
        : frame.firstHalfAttackDirection,
    })
  }
  return engine.snapshot()
}

function queryPrefix(scope: HeatmapScope, phase: HeatmapPhase) {
  return scope.type === "team"
    ? `team:${scope.team}:${phase}`
    : `player:${scope.playerId}:${phase}`
}

function toGrid(accumulator: Accumulator): HeatmapGrid {
  const output = accumulator.output ?? {
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    density: new Float32Array(CELL_COUNT),
    sampleCount: 0,
    averageX: 50,
    averageY: 50,
  }
  accumulator.output = output
  if (!accumulator.dirty) return output
  output.density.set(accumulator.density)
  output.sampleCount = accumulator.sampleCount
  output.averageX =
    accumulator.sampleCount > 0
      ? accumulator.sumX / accumulator.sampleCount
      : 50
  output.averageY =
    accumulator.sampleCount > 0
      ? accumulator.sumY / accumulator.sampleCount
      : 50
  accumulator.dirty = false
  return output
}

function emptyGrid(): HeatmapGrid {
  return {
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    density: EMPTY_DENSITY,
    sampleCount: 0,
    averageX: 50,
    averageY: 50,
  }
}

function frameMinute(frame: RealtimeFrame) {
  const tick = Number.isFinite(frame.displayTick)
    ? frame.displayTick
    : frame.tick
  return Math.floor(Math.max(0, tick) / 240)
}

function validPitchHalf(value: number) {
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function normalize(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return 50
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
}

function gaussianKernel(sigma: number) {
  const radius = Math.ceil(sigma * 3)
  const kernel = new Float64Array(radius * 2 + 1)
  let total = 0
  for (let offset = -radius; offset <= radius; offset += 1) {
    const weight = Math.exp(-(offset * offset) / (2 * sigma * sigma))
    kernel[offset + radius] = weight
    total += weight
  }
  for (let index = 0; index < kernel.length; index += 1) {
    kernel[index] /= total
  }
  return kernel
}

function blurDensity(
  density: ArrayLike<number>,
  width: number,
  height: number,
  kernel: Float64Array,
  horizontal: boolean,
  output: Float64Array = new Float64Array(width * height)
) {
  const radius = (kernel.length - 1) / 2
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let value = 0
      for (let index = 0; index < kernel.length; index += 1) {
        const offset = index - radius
        const sampleX = horizontal
          ? Math.min(width - 1, Math.max(0, x + offset))
          : x
        const sampleY = horizontal
          ? y
          : Math.min(height - 1, Math.max(0, y + offset))
        value += density[sampleY * width + sampleX] * kernel[index]
      }
      output[y * width + x] = value
    }
  }
  return output
}
