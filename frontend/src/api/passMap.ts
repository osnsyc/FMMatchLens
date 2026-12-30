import { ticksPerMinute } from "@/api/replay/momentumPeriods"
import { THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import type {
  MatchEvent,
  MatchPlayer,
  MatchSnapshot,
  PositionHeatmapRange,
  TacticalEventPoint,
  TeamSide,
} from "@/types/match"

export type PassMapPositionMode = "pass" | "receive" | "combined"

export type PassMapNode = {
  playerId: number
  x: number
  y: number
  attempts: number
  completed: number
  successRate: number
}

export type PassMapEdge = {
  passerId: number
  receiverId: number
  count: number
}

export type PassMapData = {
  nodes: PassMapNode[]
  edges: PassMapEdge[]
}

export type PassMapFrequencyTier = 0 | 1 | 2 | 3
export type PassMapFrequencyThresholds = readonly [number, number, number]

type NodeAccumulator = {
  attempts: number
  completed: number
  positionSamples: number
  sumX: number
  sumY: number
}

const setPieceAnnotations = new Set([
  "corner",
  "attackingFreeKick",
  "defensiveFreeKick",
  "penaltyKick",
])
const ATTACKING_FREE_KICK_FLAG = 0x10
const DEFENSIVE_FREE_KICK_FLAG = 0x20
const CORNER_FLAG = 0x40
const SET_PIECE_FLAGS =
  THROW_IN_FLAG |
  ATTACKING_FREE_KICK_FLAG |
  DEFENSIVE_FREE_KICK_FLAG |
  CORNER_FLAG

function isGoalkeeperCode(value?: string) {
  return (
    !!value &&
    ["GK", "SK", "LK", "BPGK", "NNGK"].includes(value.trim().toUpperCase())
  )
}

export function isMapGoalkeeper(player: MatchPlayer) {
  const assignments = [player.inPossession, player.outOfPossession]
  if (
    assignments.some(
      (assignment) =>
        assignment != null &&
        ((assignment.positionMask & 0x0001ffff) === 1 ||
          isGoalkeeperCode(assignment.position) ||
          isGoalkeeperCode(assignment.roleAbbreviation) ||
          assignment.role?.toUpperCase().includes("GOALKEEPER"))
    )
  )
    return true
  if (
    assignments.some(
      (assignment) => assignment?.positionMask || assignment?.position
    )
  )
    return false
  if (player.position?.trim()) return isGoalkeeperCode(player.position)
  return (player.positionFamiliarities?.GK ?? 0) >= 15
}

export function mapPlayerIds(match: MatchSnapshot, team: TeamSide) {
  return passMapPlayerIds(
    match.players,
    team,
    match.clock.minute,
    match.isFullTime,
    {
      elapsedTick: match.clock.elapsedTick,
      events: match.events,
      redCards: match[team].stats.redCards,
    }
  )
}

type LineupContext = {
  events?: readonly MatchEvent[]
  redCards?: number
  elapsedTick?: number
}

export function passMapPlayerIds(
  players: readonly MatchPlayer[],
  team: TeamSide,
  currentMinute: number,
  isFullTime = false,
  { events = [], redCards = 0, elapsedTick }: LineupContext = {}
): Set<number> {
  const cards = new Map<number, number>()
  for (const event of events) {
    if (
      event.type === "red_card" &&
      event.team === team &&
      event.playerId != null
    )
      cards.set(event.playerId, event.minute)
  }

  let dismissed = 0,
    benchCards = 0
  const eligible = players.filter((player) => {
    if (player.team !== team) return false
    const { status } = player
    const appeared =
      player.isStarter ||
      player.isOnPitch ||
      status?.subbedOnMinute != null ||
      status?.subbedOnTick != null
    const sentOff = status?.sentOffMinute ?? cards.get(player.id)
    if (sentOff != null || (player.stats?.redCards ?? 0) > 0) {
      // A booking on the bench does not reduce the number of players on the field.
      if (
        !appeared ||
        (status?.subbedOffMinute != null &&
          (sentOff == null || status.subbedOffMinute < sentOff))
      )
        benchCards++
      else {
        dismissed++
        return false
      }
    }
    return isFullTime ? appeared : player.isOnPitch
  })
  const limit = Math.max(0, 11 - Math.max(dismissed, redCards - benchCards))
  if (!limit) return new Set()

  if (isFullTime) {
    const duration = (player: MatchPlayer) => {
      const { status } = player
      if (
        elapsedTick != null &&
        (player.isStarter || status?.subbedOnTick != null) &&
        (status?.leftPitchTick != null ||
          (status?.subbedOffMinute == null && player.isOnPitch))
      ) {
        return Math.max(
          0,
          (status?.leftPitchTick ?? elapsedTick) - (status?.subbedOnTick ?? 0)
        )
      }
      const start =
        status?.subbedOnMinute ?? (player.isStarter ? 0 : currentMinute)
      return (
        Math.max(0, (status?.subbedOffMinute ?? currentMinute) - start) *
        ticksPerMinute
      )
    }
    eligible.sort(
      (a, b) =>
        duration(b) - duration(a) ||
        Number(!!b.isStarter) - Number(!!a.isStarter) ||
        a.id - b.id
    )
  }
  const keeper = eligible.find(isMapGoalkeeper)
  const outfield = eligible
    .filter((player) => !isMapGoalkeeper(player))
    .slice(0, limit - (keeper ? 1 : 0))
  // Preserve roster order during play and keeper-first ordering at full time.
  const lineup =
    isFullTime && keeper
      ? [keeper, ...outfield]
      : eligible.filter(
          (player) => player === keeper || outfield.includes(player)
        )
  return new Set(lineup.map((player) => player.id))
}

export function buildPassMap(
  events: readonly TacticalEventPoint[],
  players: readonly MatchPlayer[],
  team: TeamSide,
  range: PositionHeatmapRange,
  currentMinute: number,
  positionMode: PassMapPositionMode = "pass"
): PassMapData {
  const currentPlayerIds = passMapPlayerIds(players, team, currentMinute)
  return buildPassMapForPlayerIds(
    events,
    currentPlayerIds,
    team,
    range,
    currentMinute,
    positionMode
  )
}

export function buildPassMapForPlayerIds(
  events: readonly TacticalEventPoint[],
  currentPlayerIds: ReadonlySet<number>,
  team: TeamSide,
  range: PositionHeatmapRange,
  currentMinute: number,
  positionMode: PassMapPositionMode = "pass"
): PassMapData {
  const rangeStart = passMapRangeStart(range, currentMinute)
  const nodes = new Map<number, NodeAccumulator>()
  const edges = new Map<string, PassMapEdge>()

  for (const event of events) {
    if (
      event.team !== team ||
      !currentPlayerIds.has(event.playerId) ||
      event.minute < rangeStart ||
      event.minute > currentMinute ||
      !isOpenPlayPass(event)
    )
      continue

    const accumulator = nodes.get(event.playerId) ?? {
      attempts: 0,
      completed: 0,
      positionSamples: 0,
      sumX: 0,
      sumY: 0,
    }
    accumulator.attempts += 1
    if (isCompletedPass(event)) accumulator.completed += 1
    if (
      positionMode !== "receive" &&
      Number.isFinite(event.x) &&
      Number.isFinite(event.y)
    ) {
      accumulator.positionSamples += 1
      const position = passMapPosition(event.x, event.y, team)
      accumulator.sumX += position.x
      accumulator.sumY += position.y
    }
    nodes.set(event.playerId, accumulator)

    const receiverId = event.receiverPlayerId
    if (
      receiverId == null ||
      receiverId === event.playerId ||
      !currentPlayerIds.has(receiverId)
    )
      continue
    if (
      positionMode !== "pass" &&
      isCompletedPass(event) &&
      event.endX != null &&
      event.endY != null &&
      Number.isFinite(event.endX) &&
      Number.isFinite(event.endY)
    ) {
      const receiver = nodes.get(receiverId) ?? {
        attempts: 0,
        completed: 0,
        positionSamples: 0,
        sumX: 0,
        sumY: 0,
      }
      receiver.positionSamples += 1
      const position = passMapPosition(event.endX, event.endY, team)
      receiver.sumX += position.x
      receiver.sumY += position.y
      nodes.set(receiverId, receiver)
    }
    const edgeKey = `${event.playerId}:${receiverId}`
    const edge = edges.get(edgeKey)
    if (edge) edge.count += 1
    else
      edges.set(edgeKey, {
        passerId: event.playerId,
        receiverId,
        count: 1,
      })
  }

  const outputNodes = [...nodes]
    .filter(([, value]) => value.positionSamples > 0)
    .map(([playerId, value]) => ({
      playerId,
      x: value.sumX / value.positionSamples,
      y: value.sumY / value.positionSamples,
      attempts: value.attempts,
      completed: value.completed,
      successRate:
        value.attempts > 0 ? (value.completed / value.attempts) * 100 : 0,
    }))
  const positionedPlayerIds = new Set(outputNodes.map((node) => node.playerId))

  return {
    nodes: outputNodes,
    edges: [...edges.values()].filter(
      (edge) =>
        positionedPlayerIds.has(edge.passerId) &&
        positionedPlayerIds.has(edge.receiverId)
    ),
  }
}

export function isOpenPlayPass(
  event: Pick<TacticalEventPoint, "nativeEventType" | "metricId" | "flags" | "annotations">
) {
  return (
    event.nativeEventType >= 6 &&
    event.nativeEventType <= 11 &&
    (event.metricId === "passesCompleted" ||
      event.metricId === "passesIncomplete") &&
    !isSetPieceEvent(event)
  )
}

export function isSetPieceEvent(event: Pick<TacticalEventPoint, "flags" | "annotations">) {
  return (event.flags & SET_PIECE_FLAGS) !== 0 ||
    (event.annotations ?? []).some((annotation) => setPieceAnnotations.has(annotation))
}

export function passMapFrequencyThresholds(
  edges: readonly PassMapEdge[]
): PassMapFrequencyThresholds {
  if (edges.length === 0) return [0, 0, 0]
  const counts = edges
    .map((edge) => edge.count)
    .sort((left, right) => left - right)
  return [
    nearestRank(counts, 0.25),
    nearestRank(counts, 0.5),
    nearestRank(counts, 0.75),
  ]
}

export function passMapFrequencyTier(
  count: number,
  thresholds: PassMapFrequencyThresholds
): PassMapFrequencyTier {
  if (count <= thresholds[0]) return 0
  if (count <= thresholds[1]) return 1
  if (count <= thresholds[2]) return 2
  return 3
}

export function passMapEdgesForPlayer(
  edges: readonly PassMapEdge[],
  playerId: number | undefined
): PassMapEdge[] {
  if (playerId == null) return [...edges]
  return edges.filter(
    (edge) => edge.passerId === playerId || edge.receiverId === playerId
  )
}

function isCompletedPass(event: TacticalEventPoint) {
  return (
    event.metricId === "passesCompleted" ||
    event.metricIds?.includes("passesCompleted") === true
  )
}

function passMapRangeStart(range: PositionHeatmapRange, currentMinute: number) {
  if (range === "recent15") return Math.max(0, currentMinute - 15)
  if (range === "half") {
    if (currentMinute < 45) return 0
    if (currentMinute < 90) return 45
    if (currentMinute < 105) return 90
    return 105
  }
  return 0
}

export function passMapPosition(
  longitudinal: number,
  lateral: number,
  team: TeamSide
) {
  // Tactical events already normalize half changes: home attacks right, away left.
  // Rotate away by 180 degrees so both teams attack upwards on the vertical pitch.
  const x = clampPercentage(lateral)
  const y = clampPercentage(longitudinal)
  return team === "home" ? { x, y: 100 - y } : { x: 100 - x, y }
}

function clampPercentage(value: number) {
  return Math.min(100, Math.max(0, value))
}

function nearestRank(values: readonly number[], percentile: number) {
  const index = Math.max(
    0,
    Math.min(values.length - 1, Math.ceil(values.length * percentile) - 1)
  )
  return values[index]
}
