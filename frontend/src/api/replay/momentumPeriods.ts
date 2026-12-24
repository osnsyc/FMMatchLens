import type { MomentumPeriod } from "@/types/match"
import { playingPeriod } from "@/api/matchPeriod"

export const ticksPerMinute = 240
export const barMinutes = 5
const periodMinutes = [0, 45, 90, 105, 120]

type Periods = readonly MomentumPeriod[]

function periodAt(index: number, offset: number): MomentumPeriod {
  const startMinute = periodMinutes[index]
  const endMinute = periodMinutes[index + 1]
  return {
    startMinute,
    endMinute,
    startTick: startMinute * ticksPerMinute + offset,
    endTick: endMinute * ticksPerMinute + offset,
    windowEnds: [],
  }
}

export const initialMomentumPeriods: Periods = [periodAt(0, 0)]

export function updateMomentumPeriods(
  periods: Periods,
  frame: { period?: number; matchPeriod?: number | null; tick: number; displayTick: number },
  previousDisplayTick: number | undefined,
  delta: readonly { timeTicks: number }[],
): Periods {
  if (frame.matchPeriod !== undefined && (frame.matchPeriod == null || frame.matchPeriod < 6 || frame.matchPeriod > 9))
    return periods
  const index = playingPeriod(frame) - 1
  if (!Number.isInteger(index) || index < 0 || index >= periodMinutes.length - 1) return periods
  let current = periods[index]
  if (!current) {
    // The period flag can advance while the clock is frozen at the final whistle.
    if (frame.displayTick === previousDisplayTick || !Number.isFinite(frame.displayTick)) return periods
    const offset = Math.max(0, frame.tick - frame.displayTick)
    current = periodAt(index, offset)
    const next = periods.slice()
    while (next.length < index) next.push(periodAt(next.length, 0))
    next.push(current)
    periods = next
  }

  // The plugin seeds every native window at kick-off. Keep their order even
  // when a long first-half stoppage shortens the provisional second-half span.
  // Later recalculations publish new end ticks for the same slots.
  const count = (current.endMinute - current.startMinute) / barMinutes
  if (!delta.length || current.windowEnds.length === count || frame.tick > current.endTick) return periods
  const ends = new Set(current.windowEnds)
  for (const { timeTicks } of delta) {
    if (timeTicks > current.startTick && timeTicks <= current.endTick) ends.add(timeTicks)
    if (ends.size === count) break
  }
  if (ends.size === current.windowEnds.length) return periods
  const next = periods.slice()
  next[index] = { ...current, windowEnds: [...ends].sort((a, b) => a - b) }
  return next
}
