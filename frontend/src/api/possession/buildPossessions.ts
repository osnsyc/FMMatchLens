import {
  isAssistPass,
  isCompletedPassOrCross,
  isKeyPass,
  isShotEvent,
} from "@/api/momentumEventSemantics"
import type { TeamSide } from "@/types/match"
import { splitPossessions, type PossessionSegment } from "./splitPossessions"
import type {
  ChainShot,
  PlayerChainStats,
  PossessionChain,
  PossessionInput,
  PossessionSnapshot,
} from "./possessionTypes"

export function playerKey(team: TeamSide, id: number) {
  return `${team}:${id}`
}

export function getChainForShot(
  snapshot: PossessionSnapshot,
  sequenceIndex: number
) {
  return snapshot.chainByShotSeq.get(sequenceIndex)
}

export function getChainsForPlayer(
  snapshot: PossessionSnapshot,
  team: TeamSide,
  id: number
) {
  return snapshot.chains.filter(
    (chain) => chain.team === team && chain.participants.includes(id)
  )
}

export function reliablePlayerId(id: number) {
  return Number.isSafeInteger(id) && id > 0
}

export function buildPossessions(input: PossessionInput): PossessionSnapshot {
  return summarizePossessions(input, splitPossessions(input))
}

export function summarizePossessions(
  input: PossessionInput,
  { chains: segments, diagnostics }: ReturnType<typeof splitPossessions>,
  scored?: WeakMap<PossessionSegment, ReturnType<typeof scorePossession>>
): PossessionSnapshot {
  const { nativeEvents } = input
  const chains: PossessionChain[] = []
  const byPlayer = new Map<string, PlayerChainStats>()
  const chainByShotSeq = new Map<number, PossessionChain>()
  const available = !input.missingSequences && nativeEvents.size > 0
  const snapshot = {
    rulesVersion: 2 as const,
    available,
    chains,
    byPlayer,
    chainByShotSeq,
    diagnostics,
  }
  if (!available) return snapshot

  function statsFor(team: TeamSide, playerId: number) {
    const key = playerKey(team, playerId)
    let stats = byPlayer.get(key)
    if (!stats) {
      stats = {
        team,
        playerId,
        xgChain: 0,
        xgBuildup: 0,
        openPlayXgChain: 0,
        openPlayXgBuildup: 0,
        chainsInvolved: 0,
        shotChains: 0,
        goalChains: 0,
        preAssist: 0,
        pending: false,
        provisional: false,
      }
      byPlayer.set(key, stats)
    }
    return stats
  }

  const incomplete = new Set<PlayerChainStats>()
  const unknownLineup = new Set<TeamSide>()
  for (const segment of segments) {
    let result = scored?.get(segment)
    if (!result) {
      result = scorePossession(segment, input)
      scored?.set(segment, result)
    }
    const { chain, invalidShots, missingPlayerIds } = result
    const { team, phase, shots, shotSeqs, adjustedXg, participants, pendingShotSeqs } = chain
    diagnostics.pendingShots += pendingShotSeqs.length
    diagnostics.invalidShots += invalidShots
    diagnostics.missingPlayerIds += missingPlayerIds
    chains.push(chain)
    for (const seq of shotSeqs) chainByShotSeq.set(seq, chain)
    if (phase === "penalty") continue
    // Use the same unit as xGChain: one combined value per shot chain.
    // A substitution between a shot and its arrival must not affect attribution.
    const shotTick = shots.at(-1)?.tick
    if (shotTick != null && input.lineups) {
      const onPitch = input.lineups.findLast((row) => row.tick <= shotTick)?.[
        team
      ]
      if (!onPitch?.length) unknownLineup.add(team)
      else {
        for (const id of onPitch) {
          const stats = statsFor(team, id)
          stats.onPitchTeamXg = (stats.onPitchTeamXg ?? 0) + adjustedXg
          if (pendingShotSeqs.length) incomplete.add(stats)
        }
        for (const id of participants) {
          if (!onPitch.includes(id)) incomplete.add(statsFor(team, id))
        }
      }
    }
    for (const playerId of participants) {
      const stats = statsFor(team, playerId)
      if (chain.preAssist?.playerId === playerId) stats.preAssist++
      stats.chainsInvolved++
      if (shotSeqs.length) stats.shotChains++
      if (chain.reason === "goal") stats.goalChains++
      stats.pending ||= pendingShotSeqs.length > 0
      stats.provisional ||= chain.reason === "active" && shotSeqs.length > 0
      stats.xgChain += adjustedXg
      if (chain.buildupParticipants.includes(playerId)) stats.xgBuildup += adjustedXg
      if (phase === "openPlay") {
        stats.openPlayXgChain += adjustedXg
        if (chain.buildupParticipants.includes(playerId)) stats.openPlayXgBuildup += adjustedXg
      }
    }
  }
  for (const stats of byPlayer.values()) {
    if (stats.chainsInvolved) {
      stats.chainShotRate = (stats.shotChains / stats.chainsInvolved) * 100
      stats.xgPerChain = stats.xgChain / stats.chainsInvolved
    }
    if (incomplete.has(stats) || unknownLineup.has(stats.team))
      stats.onPitchTeamXg = undefined
    if (stats.onPitchTeamXg && stats.onPitchTeamXg > 0) {
      stats.xgChainShare = (stats.xgChain / stats.onPitchTeamXg) * 100
      stats.buildupShare = (stats.xgBuildup / stats.onPitchTeamXg) * 100
    }
  }
  return snapshot
}

export function scorePossession(segment: PossessionSegment, input: PossessionInput) {
  const { nativeEvents, xgShots } = input
  let invalidShots = 0
  let missingPlayerIds = 0
  const { team, phase, shotSeqs } = segment
  const participants = new Set<number>()
  const buildup = new Set<number>()
  const pendingShotSeqs: number[] = []
  const shots: ChainShot[] = []
  let rawXg = 0,
    miss = 1
  for (const seq of shotSeqs) {
    const shot = xgShots.get(seq)
    const { playerId, tick, eventType } = nativeEvents.get(seq)!.event
    const detail = { sequenceIndex: seq, playerId, tick }
    if (
      !shot ||
      shot.team !== team ||
      shot.nativeEventType !== eventType ||
      !Number.isFinite(shot.xg) ||
      shot.xg < 0 ||
      shot.xg > 1
    ) {
      shots.push(detail)
      pendingShotSeqs.push(seq)
      if (shot) invalidShots++
      continue
    }
    shots.push({
      ...detail,
      xg: shot.xg,
      confidence: shot.confidence,
      displayTick: shot.displayTick,
    })
    if (phase !== "penalty") {
      rawXg += shot.xg
      miss *= 1 - shot.xg
    }
  }
  // Filter actions before deduplicating players. A scorer may also have built the move.
  const lastShot = shotSeqs.at(-1)
  for (const seq of segment.actionSeqs) {
    const event = nativeEvents.get(seq)!.event
    if (event.eventType !== 52) {
      if (!reliablePlayerId(event.playerId)) missingPlayerIds++
      else {
        participants.add(event.playerId)
        if (!isShotEvent(event.eventType) && !isKeyPass(event))
          buildup.add(event.playerId)
      }
    }
    if (seq === lastShot) break
  }
  const adjustedXg = 1 - miss
  const chain = {
    ...segment,
    startDisplayTick: input.tactical?.get(segment.actionSeqs[0])?.displayTick,
    preAssist:
      segment.reason === "goal" &&
      phase !== "penalty" &&
      segment.ownGoalSeq == null
        ? findPreAssist(segment.actionSeqs, nativeEvents)
        : undefined,
    shots,
    rawXg,
    adjustedXg,
    pendingShotSeqs,
    participants: [...participants],
    buildupParticipants: [...buildup],
  }
  return { chain, invalidShots, missingPlayerIds }
}

// Walk backwards from the goal. Neither an earlier shot nor an incomplete
// pass may be skipped to manufacture a link between two successful passes.
function findPreAssist(
  seqs: readonly number[],
  events: PossessionInput["nativeEvents"]
): PossessionChain["preAssist"] {
  const goal = events.get(seqs[seqs.length - 1])!.event
  if (goal.eventType !== 1 || !reliablePlayerId(goal.playerId)) return
  let receiver = goal.playerId
  let assistSeq: number | undefined
  for (let i = seqs.length - 2; i >= 0; i--) {
    const e = events.get(seqs[i])!.event
    if (e.eventType === 52 || (e.eventType === 34 && e.playerId === receiver))
      continue
    if (
      !reliablePlayerId(e.playerId) ||
      e.playerId === receiver ||
      e.receiverPlayerId !== receiver ||
      !isCompletedPassOrCross(e.eventType)
    )
      return
    if (assistSeq != null)
      return {
        playerId: e.playerId,
        assistPlayerId: receiver,
        scorerId: goal.playerId,
        passSeq: e.sequenceIndex,
        assistSeq,
      }
    if (!isAssistPass(e)) return
    receiver = e.playerId
    assistSeq = e.sequenceIndex
  }
}
