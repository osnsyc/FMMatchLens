import { isShotAnnotation, isShotEvent } from "@/api/momentumEventSemantics"
import type { RealtimeMomentumEvent as Event } from "@/api/realtimeMatch"
import type { TeamSide } from "@/types/match"
import { controlEvidence, restartPhase, sortedEvents } from "./possessionRules"
import type {
  CloseReason,
  Phase,
  PossessionDiagnostics,
  PossessionInput,
} from "./possessionTypes"

export type PossessionSegment = {
  id: string
  team: TeamSide
  period: number
  phase: Phase
  startTick: number
  endTick: number
  reason: CloseReason
  ownGoalSeq?: number
  actionSeqs: number[]
  contextSeqs: number[]
  shotSeqs: number[]
}

export function splitPossessions(input: PossessionInput) {
  const splitter = createPossessionSplitter()
  if (!input.missingSequences) {
    for (const event of sortedEvents(input.nativeEvents)) splitter.append(event, input)
  }
  return splitter.snapshot(input)
}

export function createPossessionSplitter() {
  const chains: PossessionSegment[] = []
  const diagnostics: PossessionDiagnostics = {
    unknownEvents: [],
    orphanTouches: 0,
    missingPlayerIds: 0,
    disputedRecoveries: 0,
    uncertainRestarts: 0,
    pendingShots: 0,
    invalidShots: 0,
    shootoutShots: 0,
    ownGoals: 0,
  }
  let active: PossessionSegment | undefined
  let periodIndex = 0
  let interrupted = false
  const candidates: Event[] = []
  let input: PossessionInput
  const at = (seq: number) => input.nativeEvents.get(seq)!.event

  function discardCandidates() {
    if (active && candidates.length) {
      for (const c of candidates) active.contextSeqs.push(c.sequenceIndex)
      // Other context (e.g. a touch) may have arrived between two candidates.
      active.contextSeqs.sort((a, b) => at(a).tick - at(b).tick || a - b)
    }
    candidates.length = 0
  }
  function close(reason: CloseReason, tick?: number) {
    discardCandidates()
    if (active) {
      active.reason = reason
      if (tick != null) active.endTick = Math.max(active.endTick, tick)
    }
    active = undefined
    interrupted = false
  }
  function add(chain: PossessionSegment, e: Event) {
    chain.actionSeqs.push(e.sequenceIndex)
    chain.endTick = e.tick
    if (isShotEvent(e.eventType)) chain.shotSeqs.push(e.sequenceIndex)
  }
  function confirm(e: Event) {
    const shot = isShotEvent(e.eventType)
      ? (input.xgShots.get(e.sequenceIndex) ?? input.tactical?.get(e.sequenceIndex))
      : undefined
    const restart = restartPhase(
      e,
      shot?.team === e.team && shot.nativeEventType === e.eventType
        ? shot
        : undefined
    )
    const first = active && at(active.actionSeqs[0])
    // A 52 can precede or follow the actual set piece.
    const sameRestart =
      active &&
      active.team === e.team &&
      restart === active.phase &&
      active.actionSeqs.length === 1 &&
      (first?.eventType === 52 || e.eventType === 52) &&
      !interrupted
    if (restart && !sameRestart) close("restart", e.tick)

    const conflict = candidates.some((c) => c.team !== candidates[0].team)
    if (conflict) diagnostics.disputedRecoveries++
    const recovered = !conflict && candidates[0]?.team === e.team
    if (!recovered) discardCandidates()
    const start = candidates[0] ?? e
    const uncertain = interrupted && active?.team !== e.team && !restart
    if (active && active.team !== e.team) {
      // Confirmed recoveries belong to the next chain. Keep them across this boundary.
      active.reason = "controlChange"
      active.endTick = start.tick
      active = undefined
    }
    if (!active) {
      if (uncertain) diagnostics.uncertainRestarts++
      active = {
        id: `${input.matchId}:${start.sequenceIndex}`,
        team: e.team,
        period: input.periods[periodIndex]?.period ?? 1,
        phase: restart ?? (uncertain ? "unknown" : "openPlay"),
        startTick: start.tick,
        endTick: start.tick,
        reason: "active",
        actionSeqs: [],
        contextSeqs: [],
        shotSeqs: [],
      }
      chains.push(active)
    }
    for (const c of candidates) add(active, c)
    candidates.length = 0
    interrupted = false
    add(active, e)
    if (e.eventType === 1) close("goal", e.tick)
    if (e.eventType === 16) close("out", e.tick)
  }
  function boundary() {
    const next = input.periods[++periodIndex]
    close(
      next.mode === "ended" && input.fullTimeTick != null
        ? "fullTime"
        : "periodEnd",
      next.tick
    )
  }

  function append(e: Event, nextInput: PossessionInput) {
    input = nextInput
    const { periods } = input
    while (
      periodIndex + 1 < periods.length &&
      periods[periodIndex + 1].tick <= e.tick
    )
      boundary()
    if (periods[periodIndex]?.mode === "shootout") {
      if (isShotEvent(e.eventType)) diagnostics.shootoutShots++
      return
    }
    const kind = controlEvidence(e.eventType)
    switch (kind) {
      case "control":
        confirm(e)
        break
      case "candidate": {
        const last = active && at(active.actionSeqs.at(-1)!)
        if (
          active &&
          last?.eventType === 52 &&
          last.team === e.team &&
          last.tick === e.tick
        )
          add(active, e)
        else candidates.push(e)
        break
      }
      case "ownGoal":
        diagnostics.ownGoals++
        if (active) active.ownGoalSeq = e.sequenceIndex
        close(active?.team === e.team ? "ownGoalConceded" : "goal", e.tick)
        break
      case "offside":
        close("offside", e.tick)
        break
      default: {
        if (kind === "unknown") diagnostics.unknownEvents.push(e.eventType)
        if (kind === "foul") interrupted = true
        if (e.eventType === 54 && !active) diagnostics.orphanTouches++
        const last = chains.at(-1)
        if (active) active.contextSeqs.push(e.sequenceIndex)
        else if (
          last?.reason === "goal" &&
          last.team === e.team &&
          last.endTick === e.tick &&
          isShotAnnotation(e.eventType)
        )
          last.contextSeqs.push(e.sequenceIndex)
      }
    }
  }

  // The parser can only change the last chain. Checkpoints keep its lengths,
  // so capturing one doesn't copy all actions in a long active possession.
  function checkpoint() {
    const tail = chains.at(-1)
    return {
      chainCount: chains.length,
      tail: tail && {
        segment: { ...tail, contextSeqs: tail.contextSeqs.slice() },
        actionCount: tail.actionSeqs.length,
        shotCount: tail.shotSeqs.length,
      },
      active: !!active,
      periodIndex,
      interrupted,
      candidates: candidates.slice(),
      diagnostics: { ...diagnostics },
      unknownCount: diagnostics.unknownEvents.length,
    }
  }

  function restore(state: ReturnType<typeof checkpoint>) {
    chains.length = state.chainCount
    if (state.tail) {
      const { segment, actionCount, shotCount } = state.tail
      chains[chains.length - 1] = {
        ...segment,
        actionSeqs: segment.actionSeqs.slice(0, actionCount),
        contextSeqs: segment.contextSeqs.slice(),
        shotSeqs: segment.shotSeqs.slice(0, shotCount),
      }
    }
    active = state.active ? chains.at(-1) : undefined
    periodIndex = state.periodIndex
    interrupted = state.interrupted
    candidates.length = 0
    for (const candidate of state.candidates) candidates.push(candidate)
    const unknownEvents = state.diagnostics.unknownEvents.slice(0, state.unknownCount)
    Object.assign(diagnostics, state.diagnostics, { unknownEvents })
  }

  function snapshot(nextInput: PossessionInput) {
    input = nextInput
    const output = chains.slice()
    const tail = output.at(-1)
    if (active && tail) {
      const next = input.periods[periodIndex + 1]
      const end = input.periods[periodIndex]
      const closingPeriod = next ?? (end?.mode !== "playing" ? end : undefined)
      const fullTime = input.fullTimeTick != null && (!next || next.mode === "ended")
      const endTick = next?.tick ?? input.fullTimeTick ?? closingPeriod?.tick
      output[output.length - 1] = {
        ...tail,
        reason: fullTime ? "fullTime" : closingPeriod ? "periodEnd" : "active",
        endTick: endTick == null ? tail.endTick : Math.max(tail.endTick, endTick),
        actionSeqs: tail.actionSeqs.slice(),
        contextSeqs: candidates.length
          ? [...tail.contextSeqs, ...candidates.map((event) => event.sequenceIndex)]
              .sort((a, b) => at(a).tick - at(b).tick || a - b)
          : tail.contextSeqs.slice(),
        shotSeqs: tail.shotSeqs.slice(),
      }
    } else if (tail?.reason === "goal") {
      // Same-tick annotations can still attach to the last completed goal.
      output[output.length - 1] = { ...tail, contextSeqs: tail.contextSeqs.slice() }
    }
    return { chains: output, diagnostics: { ...diagnostics, unknownEvents: diagnostics.unknownEvents.slice() } }
  }

  return { append, checkpoint, restore, snapshot }
}
