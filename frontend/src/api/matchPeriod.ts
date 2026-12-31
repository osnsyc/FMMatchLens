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

export type AttackDirection = 1 | -1

export type MatchDirection = {
  /** Null until the first momentum event establishes the starting end. */
  firstHalfAttackDirection?: AttackDirection | null
}

/** Direction of the home attack along the game's longitudinal Y axis. */
export function homeAttackDirection(period: number, firstHalf: AttackDirection = -1): AttackDirection {
  return period === 2 || period === 4 ? oppositeDirection(firstHalf) : firstHalf
}

/** Read the attack direction from a live or replay match snapshot. */
export function matchHomeAttackDirection(match: MatchDirection, period: number): AttackDirection | null {
  const firstHalf = match.firstHalfAttackDirection
  return firstHalf == null ? null : homeAttackDirection(period, firstHalf)
}

function oppositeDirection(direction: AttackDirection): AttackDirection {
  return direction === 1 ? -1 : 1
}

type EventDirection = { team: "home" | "away"; flags: number }

export function eventHomeAttackDirection(event: EventDirection): AttackDirection {
  const direction = (event.flags & 0x100) !== 0 ? 1 : -1
  return event.team === "home" ? direction : oppositeDirection(direction)
}

type ClockEntry = { tick: number; period: number; offset: number }
type DirectionEvent = EventDirection & { tick: number; sequenceIndex: number }
type TimelineState = {
  clock: ClockEntry[]
  firstHalfAttackDirection: AttackDirection | null
}

/** Match-local observations shared by live and replay derivations. */
export class MatchPeriodTimeline {
  private clock: ClockEntry[] = []
  firstHalfAttackDirection: AttackDirection | null = null

  append(frame: PeriodObservation & { tick: number; displayTick: number }) {
    const last = this.clock.at(-1)
    if (frame.matchPeriod !== undefined && !(frame.matchPeriod != null && frame.matchPeriod >= 6 && frame.matchPeriod <= 9)) return
    const period = playingPeriod(frame, last?.period)
    if (period < 1 || period > 4) return
    const offset = Number.isFinite(frame.displayTick)
      ? Math.max(0, frame.tick - frame.displayTick)
      : (last?.offset ?? 0)
    if (period !== last?.period || offset !== last.offset) {
      // Capture can start at tick 1 while kickoff events are recorded at tick 0.
      const tick = !last && frame.tick === 1 ? 0 : frame.tick
      this.clock.push({ tick, period, offset })
    }
  }

  observeFirstEvent(updates: readonly { event: DirectionEvent }[], throughTick: number) {
    if (this.firstHalfAttackDirection !== null) return
    let first: { event: DirectionEvent; period: number } | undefined
    for (const { event } of updates) {
      if (event.tick > throughTick) continue
      const clock = this.at(event.tick)
      if (!clock) continue
      if (!first || event.tick < first.event.tick ||
        (event.tick === first.event.tick && event.sequenceIndex < first.event.sequenceIndex))
        first = { event, period: clock.period }
    }
    if (first)
      this.firstHalfAttackDirection = homeAttackDirection(first.period, eventHomeAttackDirection(first.event))
  }

  displayTick(tick: number) {
    return Math.max(0, tick - (this.at(tick)?.offset ?? 0))
  }

  exportState(): TimelineState {
    return { clock: this.clock.slice(), firstHalfAttackDirection: this.firstHalfAttackDirection }
  }

  restoreState(state: TimelineState) {
    this.clock = state.clock.slice()
    this.firstHalfAttackDirection = state.firstHalfAttackDirection
  }

  private at(tick: number) {
    let lo = 0
    let hi = this.clock.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.clock[mid].tick <= tick) lo = mid + 1
      else hi = mid
    }
    return this.clock[lo - 1]
  }
}
