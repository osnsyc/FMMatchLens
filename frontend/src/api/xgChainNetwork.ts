import { getHeatmap } from "@/api/heatmap"
import { isCompletedPassOrCross, THROW_IN_FLAG } from "@/api/momentumEventSemantics"
import { passMapPosition, type PassMapEdge } from "@/api/passMap"
import type {
  HeatmapSnapshot,
  PositionHeatmapRange,
  MatchSnapshot,
  TacticalEventPoint,
  TeamSide,
} from "@/types/match"
import { reliablePlayerId } from "./possession/buildPossessions"
import type { PossessionSnapshot } from "./possession/possessionTypes"

type Credit = {
  xgChain: number
  shotChains: number
  pending: boolean
  provisional: boolean
}

export type NetworkNode = Credit & {
  playerId: number
  x: number
  y: number
  samples: number
  passes: number
  received: number
}

export type NetworkEdge = PassMapEdge & Credit
export type XgChainNetwork = {
  nodes: NetworkNode[]
  edges: NetworkEdge[]
}

type NetworkOptions = {
  sinceTick?: number
  period?: number
  openPlayOnly?: boolean
}

// The match clock can advance its period flag after the whistle, even when
// no extra time is played. Use the last observed possession during stoppages.
export function networkPeriod(
  match: Pick<
    MatchSnapshot,
    "period" | "matchPeriod" | "isFullTime" | "possessions"
  >
) {
  if (match.isFullTime || (match.matchPeriod != null && match.matchPeriod < 6))
    return match.possessions?.chains.at(-1)?.period ?? match.period
  return match.period
}

function emptyCredit(): Credit {
  return { xgChain: 0, shotChains: 0, pending: false, provisional: false }
}

/** Use only the latest reconciled points from this snapshot. One direction
 * may earn the chain value once, regardless of its completed pass count. */
export function buildXgChainNetwork(
  snapshot: PossessionSnapshot | undefined,
  events: readonly TacticalEventPoint[],
  team: TeamSide,
  { sinceTick = 0, period, openPlayOnly }: NetworkOptions = {}
): XgChainNetwork {
  if (!snapshot?.available) return { nodes: [], edges: [] }
  const points = new Map<number, TacticalEventPoint>()
  for (const event of events) {
    if (
      event.team === team &&
      event.sequenceIndex != null &&
      event.tick >= sinceTick
    )
      points.set(event.sequenceIndex, event)
  }
  const nodes = new Map<number, NetworkNode>()
  const edges = new Map<string, NetworkEdge>()

  function sample(playerId: number, x?: number, y?: number) {
    let node = nodes.get(playerId)
    if (!node) {
      node = {
        playerId,
        x: 0,
        y: 0,
        samples: 0,
        passes: 0,
        received: 0,
        ...emptyCredit(),
      }
      nodes.set(playerId, node)
    }
    if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) {
      const position = passMapPosition(x, y, team)
      node.samples++
      node.x += position.x
      node.y += position.y
    }
    return node
  }

  for (const chain of snapshot.chains) {
    if (
      chain.team !== team ||
      chain.endTick < sinceTick ||
      chain.phase === "penalty" ||
      (period != null && chain.period !== period) ||
      (openPlayOnly && chain.phase !== "openPlay")
    )
      continue

    const lastShot = chain.shotSeqs.at(-1)
    let eligible = lastShot != null
    const credits = new Set<Credit>()
    for (const seq of chain.actionSeqs) {
      const point = points.get(seq)
      if (
        point &&
        point.nativeEventType !== 52 &&
        reliablePlayerId(point.playerId)
      ) {
        // A reception supplies a location. It never creates xGChain credit.
        const { playerId, receiverPlayerId: receiverId } = point
        const passer = sample(playerId, point.x, point.y)
        if (eligible) credits.add(passer)
        if (
          // FM also encodes completed throw-ins as type 7.
          isCompletedPassOrCross(point.nativeEventType) &&
          (point.flags & THROW_IN_FLAG) === 0 &&
          receiverId != null &&
          reliablePlayerId(receiverId) &&
          receiverId !== playerId
        ) {
          const receiver = sample(receiverId, point.endX, point.endY)
          passer.passes++
          receiver.received++
          const key = `${playerId}:${receiverId}`
          let edge = edges.get(key)
          if (!edge) {
            edge = {
              passerId: playerId,
              receiverId,
              count: 0,
              ...emptyCredit(),
            }
            edges.set(key, edge)
          }
          edge.count++
          if (eligible) credits.add(edge)
        }
      }
      // Later circulation still contributes to volume and average position.
      if (seq === lastShot) eligible = false
    }
    if (!credits.size) continue
    let value = chain.adjustedXg
    let pending = chain.pendingShotSeqs.length > 0
    // A rolling window may start between two shots in the same possession.
    if (chain.shots[0].tick < sinceTick) {
      const shots = chain.shots.filter((shot) => shot.tick >= sinceTick)
      if (!shots.length) continue
      value = 1 - shots.reduce((miss, shot) => miss * (1 - (shot.xg ?? 0)), 1)
      pending = shots.some((shot) => shot.xg == null)
    }
    for (const item of credits) {
      item.xgChain += value
      item.shotChains++
      item.pending ||= pending
      item.provisional ||= chain.reason === "active"
    }
  }

  const positioned: NetworkNode[] = []
  for (const node of nodes.values()) {
    if (!node.samples) continue
    positioned.push({
      ...node,
      x: node.x / node.samples,
      y: node.y / node.samples,
    })
  }
  return {
    nodes: positioned,
    edges: [...edges.values()]
      .filter(
        (edge) =>
          nodes.get(edge.passerId)?.samples &&
          nodes.get(edge.receiverId)?.samples
      )
      .sort(
        (a, b) =>
          b.xgChain - a.xgChain ||
          b.count - a.count ||
          a.passerId - b.passerId ||
          a.receiverId - b.receiverId
      ),
  }
}

// Restrict the graph after crediting the full possession. A player keeps
// credit for actions that involved a teammate who has since been replaced.
export function selectNetworkLineup(
  data: XgChainNetwork,
  ids: ReadonlySet<number>,
  heatmaps: HeatmapSnapshot,
  range: PositionHeatmapRange
): XgChainNetwork {
  const active = new Map(data.nodes.map((node) => [node.playerId, node]))
  const nodes: NetworkNode[] = []
  for (const playerId of ids) {
    const node = active.get(playerId)
    if (node) {
      nodes.push(node)
      continue
    }
    // An unused recipient or a new substitute may have no pass location.
    // Use a measured position only. Never count heatmap samples as actions.
    const scope = { type: "player", playerId } as const
    let grid = getHeatmap(heatmaps, { scope, phase: "all", range })
    if (!grid.sampleCount && range !== "full")
      grid = getHeatmap(heatmaps, { scope, phase: "all", range: "full" })
    if (grid.sampleCount)
      nodes.push({
        playerId,
        x: grid.averageX,
        y: grid.averageY,
        samples: 0,
        passes: 0,
        received: 0,
        ...emptyCredit(),
      })
  }
  const edges = data.edges.filter(
    (edge) => ids.has(edge.passerId) && ids.has(edge.receiverId)
  )
  return { nodes, edges }
}
