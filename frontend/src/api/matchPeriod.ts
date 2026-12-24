type PeriodObservation = {
  period?: number
  matchPeriod?: number | null
  displayTick?: number
  tick?: number
  playingPeriod?: number
}

export function playingPeriod(frame: PeriodObservation, previous?: number): number {
  // An omitted field identifies a legacy frame. Null means a new read failed.
  // TODO: Use the original identifiers in future refactoring.  
  const { matchPeriod } = frame
  if (matchPeriod === undefined) return frame.period ?? 0
  if (matchPeriod != null && matchPeriod >= 6 && matchPeriod <= 9) return matchPeriod - 5
  if (matchPeriod === 0 || matchPeriod === 1) return 1
  if (matchPeriod === 2 || matchPeriod === 3) return matchPeriod
  // Shootout, full time, and unreadable observations retain the last playing end.
  if (frame.playingPeriod != null) return frame.playingPeriod
  if (previous != null && previous >= 1 && previous <= 4) return previous
  // A standalone snapshot can first arrive after play has stopped.
  const clock = frame.displayTick ?? frame.tick ?? 0
  if (clock >= 105 * 240) return 4
  if (clock >= 45 * 240 || matchPeriod === 4 || matchPeriod === 5) return 2
  return 1
}

export function periodEndSeconds(period: number, matchPeriod?: number | null): number {
  if (matchPeriod !== undefined && period >= 3) return (period === 3 ? 105 : 120) * 60
  return (period >= 2 ? 90 : 45) * 60
}

/** Direction of the home attack along the game's longitudinal Y axis. */
export function homeAttackDirection(period: number): 1 | -1 {
  return period < 2 || period === 3 ? -1 : 1
}
