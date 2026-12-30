import { memo, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { mapPlayerIds } from "@/api/passMap"
import { ticksPerMinute } from "@/api/replay/momentumPeriods"
import {
  buildXgChainNetwork,
  networkPeriod,
  selectNetworkLineup,
  type NetworkEdge,
  type NetworkNode,
  type XgChainNetwork,
} from "@/api/xgChainNetwork"
import { PitchMarkings } from "@/components/pitch/PitchMarkings"
import {
  resolvePitchDimensions,
  type PitchDimensions,
} from "@/components/pitch/pitchGeometry"
import { CardAction, CardContent, CardHeader } from "@/components/ui/card"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { MultiStateButton } from "@/components/ui/multi-state-button"
import { useStoredChoice } from "@/hooks/useStoredPreference"
import { sameMapRoster, samePlayerLabels } from "@/lib/matchRenderEquality"
import type { SpatialMapView } from "@/lib/spatialMapViews"
import type {
  MatchPlayer,
  MatchSnapshot,
  PositionHeatmapRange,
  TeamSide,
} from "@/types/match"
import { MapPanelControls, MapViewTitle } from "./MapPanelControls"
import {
  edgeKey,
  layoutMarkers,
  markerSampleRange,
  networkColor,
  networkScale,
  overviewEdges,
  routeGeometry,
  type MarkerSampleRange,
} from "./networkGeometry"

type Props = {
  match: MatchSnapshot
  isFocusMode: boolean
  selectedTeam: TeamSide
  selectedRange: PositionHeatmapRange
  onViewChange: (view: SpatialMapView) => void
  onTeamChange: (team: TeamSide) => void
  onRangeChange: (range: PositionHeatmapRange) => void
}

type Target = string | number | undefined
type PlayerIndex = Map<number, Pick<MatchPlayer, "name" | "shirtNumber">>
const teams: TeamSide[] = ["home", "away"]

function score(item: NetworkNode | NetworkEdge) {
  return (
    item.xgChain.toFixed(3) + (item.pending ? "…" : item.provisional ? "*" : "")
  )
}

function label(players: PlayerIndex, id: number) {
  return players.get(id)?.name || `#${id}`
}

function pair(players: PlayerIndex, edge: NetworkEdge) {
  return `${label(players, edge.passerId)} → ${label(players, edge.receiverId)}`
}

function firstWindowTick(ticks: readonly number[], cutoff: number) {
  let low = 0
  let high = ticks.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (ticks[middle] >= cutoff) high = middle
    else low = middle + 1
  }
  return ticks[low] ?? Infinity
}

export const XgChainPassingNetwork = memo(
  function XgChainPassingNetwork({
    match,
    isFocusMode,
    selectedTeam,
    selectedRange,
    onTeamChange,
    onRangeChange,
    onViewChange,
  }: Props) {
    const { t } = useTranslation()
    const [phase, setPhase] = useStoredChoice(
      "spatialMap.xgChain.phase",
      "openPlay",
      ["all", "openPlay"] as const
    )
    const period = selectedRange === "half" ? networkPeriod(match) : undefined
    const recent = selectedRange === "recent15"
    const windowTicks = useMemo(() => {
      if (!recent) return []
      const ticks = new Set(match.tacticalEvents.map((event) => event.tick))
      for (const chain of match.possessions?.chains ?? []) {
        for (const shot of chain.shots) ticks.add(shot.tick)
      }
      return [...ticks].sort((a, b) => a - b)
    }, [recent, match.tacticalEvents, match.possessions])
    // Between observed actions and shots the rolling window has identical credit.
    const sinceTick = recent
      ? firstWindowTick(windowTicks, Math.max(0, match.clock.elapsedTick - 15 * ticksPerMinute))
      : 0
    const dimensions = resolvePitchDimensions(match.pitchDimensions)
    const networks = useMemo(
      () =>
        teams.map((team) => ({
          team,
          data: buildXgChainNetwork(
            match.possessions,
            match.tacticalEvents,
            team,
            {
              sinceTick,
              period,
              openPlayOnly: phase === "openPlay",
            }
          ),
        })),
      [match.possessions, match.tacticalEvents, sinceTick, period, phase]
    )
    const lineups = networks.map(({ team, data }) => {
      const ids = mapPlayerIds(match, team)
      return {
        team,
        ids,
        data: match.possessions?.available
          ? selectNetworkLineup(data, ids, match.heatmaps, selectedRange)
          : data,
      }
    })
    const sampleRange = markerSampleRange(
      lineups.flatMap(({ data }) => data.nodes)
    )
    const displayedLineups = isFocusMode
      ? lineups
      : lineups.filter(({ team }) => team === selectedTeam)
    return (
      <section className="flex h-full min-h-0 flex-col overflow-hidden">
        <CardHeader className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2">
          <MapViewTitle view="xgChain" onViewChange={onViewChange} />
          <CardAction className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <MapPanelControls
              selectedRange={selectedRange}
              selectedTeam={selectedTeam}
              showTeam={!isFocusMode}
              onRangeChange={onRangeChange}
              onTeamChange={onTeamChange}
            />
            <MultiStateButton
              value={phase}
              onValueChange={setPhase}
              variant="outline"
              size="sm"
              className="min-w-12 px-2 text-[11px]"
              aria-label={t("heatmap.phase")}
              states={[
                { value: "all", label: t("heatmap.all") },
                {
                  value: "openPlay",
                  label: t("chainNetwork.openPlay"),
                  buttonLabel: "oP",
                },
              ]}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 gap-3 px-3 pb-3">
          {displayedLineups.map(({ team, ids, data }) => (
            <TeamNetwork
              key={`${match.matchId}:${team}:${phase}:${selectedRange}:${[...ids].join(",")}`}
              team={team}
              teamName={match[team].name}
              showTeamName={isFocusMode}
              roster={match.players}
              dimensions={dimensions}
              data={data}
              sampleRange={sampleRange}
              available={!!match.possessions?.available}
            />
          ))}
        </CardContent>
      </section>
    )
  },
  (a, b) =>
    a.isFocusMode === b.isFocusMode &&
    a.selectedTeam === b.selectedTeam &&
    a.selectedRange === b.selectedRange &&
    a.onViewChange === b.onViewChange &&
    a.onTeamChange === b.onTeamChange &&
    a.onRangeChange === b.onRangeChange &&
    a.match.matchId === b.match.matchId &&
    a.match.possessions === b.match.possessions &&
    a.match.tacticalEvents === b.match.tacticalEvents &&
    a.match.home.name === b.match.home.name &&
    a.match.away.name === b.match.away.name &&
    a.match.pitchDimensions?.length === b.match.pitchDimensions?.length &&
    a.match.pitchDimensions?.width === b.match.pitchDimensions?.width &&
    (a.selectedRange !== "half" ||
      networkPeriod(a.match) === networkPeriod(b.match)) &&
    (a.selectedRange !== "recent15" ||
      a.match.clock.elapsedTick === b.match.clock.elapsedTick) &&
    a.match.heatmaps === b.match.heatmaps &&
    sameMapRoster(a.match, b.match)
)

function useNetworkPitch(dimensions: PitchDimensions) {
  const pitchRef = useRef<HTMLDivElement>(null)
  const [fittedWidth, setFittedWidth] = useState(360)
  useEffect(() => {
    const observer = new ResizeObserver(
      ([
        {
          contentRect: { width },
        },
      ]) => {
        if (width > 0) setFittedWidth(width)
      }
    )
    if (pitchRef.current) observer.observe(pitchRef.current)
    return () => observer.disconnect()
  }, [])
  const ratio = dimensions.width / dimensions.length
  const width = fittedWidth < 155 ? 250 : fittedWidth < 220 ? 310 : 360
  return { pitchRef, width, height: width / ratio, aspect: ratio }
}

type TeamNetworkProps = {
  team: TeamSide
  teamName: string
  showTeamName: boolean
  roster: MatchPlayer[]
  dimensions: PitchDimensions
  data: XgChainNetwork
  sampleRange: MarkerSampleRange
  available: boolean
}

const TeamNetwork = memo(function TeamNetwork({
  team,
  teamName,
  showTeamName,
  roster,
  dimensions,
  data,
  sampleRange: { min: minSamples, max: maxSamples },
  available,
}: TeamNetworkProps) {
  const { t } = useTranslation()
  const players = useMemo(() => {
    const squad = roster.filter((player) => player.team === team)
    const labels: PlayerIndex = new Map()
    for (const { id, name, shirtNumber } of squad) {
      const duplicate = squad.some(
        (other) => other.id !== id && other.name === name
      )
      labels.set(id, {
        name: duplicate ? `${name} #${shirtNumber || id}` : name,
        shirtNumber,
      })
    }
    return labels
  }, [roster, team])
  const [selected, select] = useState<Target>()
  const [hovered, hover] = useState<Target>()
  const { pitchRef, width, height, aspect } = useNetworkPitch(dimensions)
  const availableHeight = showTeamName ? "(100cqh - 1.5rem)" : "100cqh"
  const markers = useMemo(
    () =>
      layoutMarkers(data.nodes, width, height, {
        min: minSamples,
        max: maxSamples,
      }),
    [data.nodes, width, height, minSamples, maxSamples]
  )
  const selectedNode =
    typeof selected === "number" ? markers.get(selected) : undefined
  const selectedEdge =
    typeof selected === "string"
      ? data.edges.find((edge) => edgeKey(edge) === selected)
      : undefined
  const links = useMemo(() => {
    const edges = selectedNode
      ? data.edges.filter(
          (e) =>
            e.passerId === selectedNode.playerId ||
            e.receiverId === selectedNode.playerId
        )
      : selectedEdge
        ? [selectedEdge]
        : overviewEdges(data.edges)
    const keys = new Set(edges.map(edgeKey))
    return edges
      .sort((a, b) => a.xgChain - b.xgChain || a.count - b.count)
      .map((edge) => {
        const from = markers.get(edge.passerId)!,
          to = markers.get(edge.receiverId)!
        const geometry = routeGeometry(
          from,
          to,
          edge.count,
          keys.has(`${edge.receiverId}:${edge.passerId}`),
          markers
        )
        return { edge, key: edgeKey(edge), geometry }
      })
  }, [data, markers, selectedNode, selectedEdge])
  const node = typeof hovered === "number" ? markers.get(hovered) : undefined
  const edge = links.find((item) => item.key === hovered)?.edge
  const description = (item: NetworkNode | NetworkEdge) =>
    "playerId" in item
      ? !item.samples
        ? t("chainNetwork.noSamples")
        : t("chainNetwork.node", {
            passes: item.passes,
            received: item.received,
            samples: item.samples,
          })
      : t("chainNetwork.edge", { passes: item.count, chains: item.shotChains })
  const toggle = (id: Target) => select((old) => (old === id ? undefined : id))
  return (
    <div
      className="flex min-w-0 flex-1 flex-col"
      data-network-team={team}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          select(undefined)
          hover(undefined)
        }
      }}
    >
      <div className="[container-type:size] relative flex min-h-0 flex-1 flex-col items-center justify-center">
        {showTeamName && (
          <div className="h-6 max-w-full shrink-0 truncate px-2 text-center text-xs font-semibold text-muted-foreground">
            {teamName}
          </div>
        )}
        <div
          ref={pitchRef}
          className="relative shrink-0 bg-[var(--heatmap-pitch-surface)]"
          style={{
            width: `min(100cqw, calc(${availableHeight} * ${aspect}))`,
            aspectRatio: aspect,
          }}
        >
          <PitchMarkings orientation="vertical" dimensions={dimensions} />
          <div
            className="pointer-events-none absolute top-1 left-1/2 z-10 flex -translate-x-1/2 items-center gap-[clamp(0.125rem,2cqw,0.5rem)] rounded bg-[var(--heatmap-pitch-surface)] px-1 py-0.5 text-[clamp(0.4375rem,4cqw,0.625rem)] leading-none text-foreground tabular-nums"
            aria-label="xGChain"
          >
            {networkScale.map((stop) => (
              <span key={stop} className="inline-flex items-center gap-0.5">
                <span
                  className="size-[0.7em] rounded-full ring-1 ring-foreground/35"
                  style={{ backgroundColor: networkColor(stop) }}
                />
                {stop}
                {stop === 2 ? "+" : ""}
              </span>
            ))}
          </div>
          {data.nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-2 text-center text-xs text-muted-foreground">
              {t(available ? "chainNetwork.empty" : "chainNetwork.unavailable")}
            </div>
          )}
          <svg
            className="absolute inset-0 size-full overflow-visible"
            viewBox={`0 0 ${width} ${height}`}
            role="group"
            aria-label={`${t("panels.xgChain")} · ${teamName}`}
            onClick={() => select(undefined)}
            onPointerLeave={() => hover(undefined)}
          >
            {links.map(({ edge: item, key, geometry: g }) => {
              if (!g) return null
              const highlight = hovered === key || item === selectedEdge
              const strokeWidth = g.width + (highlight ? 2 : 0)
              const outlineColor =
                item.xgChain < networkScale[1]
                  ? highlight
                    ? "var(--foreground)"
                    : "var(--text-muted)"
                  : undefined
              const muted =
                node &&
                node.playerId !== item.passerId &&
                node.playerId !== item.receiverId
              return (
                <HoverCard key={key}>
                  <HoverCardTrigger
                    render={
                      <g
                        style={{ color: networkColor(item.xgChain) }}
                        data-link={key}
                        opacity={
                          muted
                            ? 0.12
                            : highlight
                              ? 1
                              : item.xgChain
                                ? 0.86
                                : 0.43
                        }
                        onPointerEnter={() => hover(key)}
                        onPointerLeave={() => hover(undefined)}
                        onClick={(event) => {
                          event.stopPropagation()
                          toggle(key)
                        }}
                        className="cursor-pointer"
                      >
                        {outlineColor && (
                          <path
                            d={g.path}
                            fill="none"
                            stroke={outlineColor}
                            strokeWidth={strokeWidth + 3}
                            strokeLinecap="round"
                          />
                        )}
                        <path
                          d={g.path}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={strokeWidth}
                          strokeLinecap="round"
                        />
                        <path
                          d={g.arrow}
                          stroke={outlineColor ?? "none"}
                          strokeWidth={1.5}
                          fill="currentColor"
                          transform={g.transform}
                        />
                        <path
                          d={g.path}
                          fill="none"
                          stroke="transparent"
                          strokeWidth="10"
                        />
                      </g>
                    }
                  />
                  <NetworkHoverContent
                    name={pair(players, item)}
                    item={item}
                    description={description(item)}
                  />
                </HoverCard>
              )
            })}
            {[...markers.values()].map((item) => {
              const id = item.playerId
              const focused =
                node?.playerId === id || selectedNode?.playerId === id
              const linked = edge ?? selectedEdge
              const dim =
                linked && id !== linked.passerId && id !== linked.receiverId
              return (
                <HoverCard key={id}>
                  <HoverCardTrigger
                    render={
                      <g
                        role="button"
                        tabIndex={0}
                        aria-pressed={selected === id}
                        aria-label={`${label(players, id)} · xGChain ${score(item)} · ${description(item)}`}
                        className="cursor-pointer outline-none"
                        transform={`translate(${item.x} ${item.y})`}
                        onClick={(event) => {
                          event.stopPropagation()
                          toggle(id)
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault()
                            toggle(id)
                          }
                        }}
                        onPointerEnter={() => hover(id)}
                        onPointerLeave={() => hover(undefined)}
                        onFocus={() => hover(id)}
                        onBlur={() => hover(undefined)}
                      >
                        <circle
                          r={item.radius + 2}
                          fill="var(--surface-panel)"
                          stroke={focused ? "var(--foreground)" : "none"}
                          strokeWidth={2}
                        />
                        <circle
                          r={item.radius - 1}
                          stroke={
                            item.xgChain < networkScale[1]
                              ? "var(--text-muted)"
                              : "none"
                          }
                          strokeDasharray={item.samples ? undefined : "4 3"}
                          strokeWidth={2.5}
                          fill={networkColor(item.xgChain)}
                          opacity={dim ? 0.35 : 1}
                        />
                        <circle
                          r={item.radius * 0.74}
                          fill="var(--surface-panel)"
                        />
                        <text
                          fill="var(--foreground)"
                          fontWeight="bold"
                          textAnchor="middle"
                          dy="0.35em"
                          fontSize={Math.min(18, item.radius)}
                        >
                          {players.get(id)?.shirtNumber ?? "?"}
                        </text>
                      </g>
                    }
                  />
                  <NetworkHoverContent
                    name={label(players, id)}
                    item={item}
                    description={description(item)}
                  />
                </HoverCard>
              )
            })}
          </svg>
        </div>
      </div>
    </div>
  )
}, (a, b) =>
  a.team === b.team &&
  a.teamName === b.teamName &&
  a.showTeamName === b.showTeamName &&
  a.available === b.available &&
  a.dimensions.width === b.dimensions.width &&
  a.dimensions.length === b.dimensions.length &&
  a.sampleRange.min === b.sampleRange.min &&
  a.sampleRange.max === b.sampleRange.max &&
  samePlayerLabels(a.roster, b.roster) &&
  a.data.nodes.length === b.data.nodes.length &&
  a.data.nodes.every((node, i) => {
    const next = b.data.nodes[i]
    return node === next ||
      (!node.samples && !next.samples && node.playerId === next.playerId &&
        node.x === next.x && node.y === next.y)
  }) &&
  a.data.edges.length === b.data.edges.length &&
  a.data.edges.every((edge, i) => edge === b.data.edges[i])
)

function NetworkHoverContent({
  name,
  item,
  description,
}: {
  name: string
  item: NetworkNode | NetworkEdge
  description: string
}) {
  return (
    <HoverCardContent
      side="top"
      alignOffset={0}
      className="w-max max-w-72 bg-popover text-popover-foreground ring-border"
    >
      {"playerId" in item ? (
        <div className="flex items-baseline gap-3 font-semibold">
          <span className="min-w-0 truncate">{name}</span>
          <span className="shrink-0 tabular-nums">{score(item)}</span>
        </div>
      ) : (
        <>
          <div className="font-semibold">{name}</div>
          <div className="tabular-nums">xGChain {score(item)}</div>
        </>
      )}
      <div className="text-muted-foreground">{description}</div>
    </HoverCardContent>
  )
}
