import { passMapPosition } from "@/api/passMap"
import { ticksPerMinute } from "@/api/replay/momentumPeriods"
import type { PressureRow, PressureStats } from "@/components/tactical/shared/core/pressureStats"
import type { PositionHeatmapRange, TeamSide } from "@/types/match"

export const PRESSURE_MAP_COLUMNS = 3
export const PRESSURE_MAP_ROWS = 6
export const PRESSURE_MAP_CELL_COUNT = PRESSURE_MAP_COLUMNS * PRESSURE_MAP_ROWS

type MapPressureStats = Exclude<PressureStats, "empty">

export function pressureMapStartTick(
  range: PositionHeatmapRange,
  period: number,
  elapsedTick: number,
  periodStarts: MapPressureStats["periodStarts"] | undefined,
) {
  if (range === "half") return periodStarts?.get(period) ?? Infinity
  if (range === "recent15") return Math.max(0, elapsedTick - 15 * ticksPerMinute)
  return 0
}

export function buildPressureMap(
  passes: MapPressureStats["positionedPasses"] | undefined,
  startTick: number,
  selectedTeam?: TeamSide,
) {
  const zones: Partial<Record<TeamSide, Array<PressureRow | undefined>>> = {}
  for (const { event, tactical, pressed, completed } of passes ?? []) {
    const { team, tick } = event
    if (tick < startTick || (selectedTeam && selectedTeam !== team)) continue

    const start = tactical.trajectoryStartX != null && tactical.trajectoryStartY != null
      ? { x: tactical.trajectoryStartX, y: tactical.trajectoryStartY }
      : tactical.trajectoryPoints?.[0]
        ?? (Number.isFinite(event.lateralPosition) && Number.isFinite(event.longitudinalPosition)
          ? tactical
          : undefined)
    if (!start) continue

    const { x, y } = passMapPosition(start.x, start.y, team)
    const column = Math.min(PRESSURE_MAP_COLUMNS - 1, Math.floor(x * PRESSURE_MAP_COLUMNS / 100))
    const row = Math.min(PRESSURE_MAP_ROWS - 1, Math.floor(y * PRESSURE_MAP_ROWS / 100))
    const teamZones = zones[team] ??= Array.from({ length: PRESSURE_MAP_CELL_COUNT })
    const cell = teamZones[row * PRESSURE_MAP_COLUMNS + column] ??= {
      ordinary: { total: 0, pressed: 0, pressedComplete: 0, free: 0, freeComplete: 0 },
    }
    const counts = cell.ordinary
    counts.total += 1
    if (pressed) {
      counts.pressed += 1
      if (completed) counts.pressedComplete += 1
    } else {
      counts.free += 1
      if (completed) counts.freeComplete += 1
    }
  }
  return zones
}
