import type { XtSnapshot } from "@/api/xt/expectedThreat"
import { XtContext } from "@/components/xtContext"
import type { PackingSnapshot } from "@/api/packing/packing"
import { playerKey } from "@/api/possession/buildPossessions"
import type { PossessionSnapshot } from "@/api/possession/possessionTypes"
import { useStoredChoice, useStoredPreference } from "@/hooks/useStoredPreference"
import type { PressureStats } from "@/components/tactical/shared/core/pressureStats"
import { BrandIcon } from "@/components/BrandIcon"
import { PackingContext } from "@/components/packingContext"
import { pressureStatMetrics } from "@/lib/pressureStatMetrics"
import { playerStatPosition } from "@/lib/playerStatPosition"
import { defaultKeyStatOrder, defaultKeyStatSelection, keyStatColumns, packingStatMetrics, playerStatColumns, playerStatGroups, possessionStatMetrics, xtStatMetrics, type PlayerMetric, type StatGroupId } from "@/lib/playerStatMetrics"
import { parseChoice } from "@/lib/preferences"
import { memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { useTranslation } from "react-i18next"
import { GripVerticalIcon, Pin02Icon, SidebarLeft01Icon, SlidersHorizontalIcon, StarIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { StatusGlyph } from "@/components/PlayerMatchStatus"
import { getPlayerMatchStatuses, type PlayerStatus } from "@/lib/playerMatchStatus"
import { PlayerProfileStatusIcon } from "@/components/PlayerProfileStatusIcon"
import { PlayerStatColumnEditor } from "@/components/PlayerStatColumnEditor"
import { FootAbilityIcon, footAbilityTier } from "@/components/FootAbility"
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Popover, PopoverTrigger } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import {
  HoverCard,
  HoverCardContent,
  HoverCardHint,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { NativeTabs } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type {
  MatchEvent,
  MatchPlayer,
  PlayerPositionFamiliarities,
  PlayerSeasonStats,
  TeamSide,
} from "@/types/match"
import { playerPositionLabels } from "@/types/match"
import { nationDisplay } from "@/lib/nations"
import { findNearestPositionPlayerIds } from "@/lib/playerPositionMatch"
import { decodePlayerTraits } from "@/lib/playerTraits"
import { sameSquadPlayers } from "@/lib/matchRenderEquality"
import { setPlayerProfileBackdrop } from "@/lib/playerProfileBackdrop"
import { visiblePlayerFinances } from "@/lib/playerFinances"
import { exploreTourCloseOverlaysEventName } from "@/features/explore-tour/exploreTourEvents"
import { useAppSettings } from "@/lib/appSettings"
import {
  attributeDifference,
  displayAttributeValue,
  findAttributeValue,
  formatAttributeBounds,
  scoutingBounds,
  visiblePlayerAttribute,
  type AttributeBounds,
} from "@/lib/playerAttributes"

type KeyStatPreferencesProps = {
  keyStatSelection: Record<string, boolean>
  onKeyStatSelectionChange: Dispatch<SetStateAction<Record<string, boolean>>>
  keyStatOrder: readonly string[]
  onKeyStatOrderChange: Dispatch<SetStateAction<string[]>>
}

type SquadPanelProps = KeyStatPreferencesProps & {
  title: string
  pomUid?: number
  teamUid?: number
  side: TeamSide
  players: MatchPlayer[]
  pressureStats?: PressureStats
  allPlayers?: MatchPlayer[]
  possessions?: PossessionSnapshot
  events: MatchEvent[]
  teamColor?: string
  pinnedPlayerId?: number
  attackingOpponent?: MatchPlayer
  profilePopupSuppressed?: boolean
  onPinnedPlayerChange: (playerId?: number) => void
  detailsPinnedPlayerId?: number
  onPlayerDetailsPreview: (side: TeamSide, playerId: number, panel: HTMLElement, anchor: HTMLElement) => void
  onPlayerDetailsPreviewEnd: (side: TeamSide, playerId: number) => void
  onPlayerDetailsPin: (side: TeamSide, playerId: number, panel: HTMLElement, anchor: HTMLElement) => void
  tacticalSelectionActive?: boolean
  tacticalSelectedPlayerIds?: ReadonlySet<number>
  onTacticalPlayerToggle?: (playerId: number) => void
}

const emptyPlayerIdSet: ReadonlySet<number> = new Set()

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase()
}

function squadRole(player: MatchPlayer) {
  if (!player.isStarter) {
    return familiarPosition(player)
  }

  return player.inPossession?.roleAbbreviation ?? "-"
}

function familiarPosition(player: MatchPlayer) {
  return formatPositionFamiliarities(player.positionFamiliarities) ?? player.position ?? "-"
}

function formatPositionFamiliarities(familiarities?: PlayerPositionFamiliarities) {
  if (!familiarities) return undefined

  const positions = new Set(
    playerPositionLabels.filter((position) => (familiarities[position] ?? 0) >= 15)
  )
  if (positions.size === 0) return undefined

  const parts: string[] = []
  if (positions.has("GK")) parts.push("GK")
  if (positions.has("SW")) parts.push("SW")

  const defenderSides = positionSides(positions, "DR", "DL", "DC")
  const wingBackSides = positionSides(positions, "WBR", "WBL")
  if (defenderSides.size > 0 && setsEqual(defenderSides, wingBackSides)) {
    parts.push(`D/WB(${formatPositionSides(defenderSides)})`)
  } else {
    addWidePosition(parts, "D", defenderSides)
    addWidePosition(parts, "WB", wingBackSides)
  }

  const midfieldSides = positionSides(positions, "MR", "ML", "MC")
  if (positions.has("DM") && setsEqual(midfieldSides, new Set(["C"]))) {
    parts.push("DM/MC")
    midfieldSides.clear()
  } else if (positions.has("DM")) {
    parts.push("DM")
  }

  addWidePosition(parts, "M", midfieldSides)
  addWidePosition(parts, "AM", positionSides(positions, "AMR", "AML", "AMC"))
  if (positions.has("ST")) parts.push("ST")
  return parts.join(",")
}

function positionSides(
  positions: ReadonlySet<string>,
  right: string,
  left: string,
  centre?: string
) {
  const sides = new Set<string>()
  if (positions.has(right)) sides.add("R")
  if (positions.has(left)) sides.add("L")
  if (centre && positions.has(centre)) sides.add("C")
  return sides
}

function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  return left.size === right.size && [...left].every((value) => right.has(value))
}

function addWidePosition(parts: string[], line: string, sides: ReadonlySet<string>) {
  if (sides.size > 0) parts.push(`${line}(${formatPositionSides(sides)})`)
}

function formatPositionSides(sides: ReadonlySet<string>) {
  return ["R", "L", "C"].filter((side) => sides.has(side)).join("")
}

function PositionTicker({ text }: { text: string }) {
  const viewportRef = useRef<HTMLSpanElement | null>(null)
  const trackRef = useRef<HTMLSpanElement | null>(null)
  const [overflow, setOverflow] = useState(0)

  useEffect(() => {
    const viewport = viewportRef.current
    const track = trackRef.current
    if (!viewport || !track) return

    const measure = () => setOverflow(Math.max(0, track.scrollWidth - viewport.clientWidth))
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(track)
    measure()
    return () => observer.disconnect()
  }, [text])

  return (
    <span
      ref={viewportRef}
      className="squad-position-ticker relative block h-2.5 w-full min-w-0 overflow-hidden"
      data-overflow={overflow > 0 ? "true" : "false"}
      style={{ "--squad-position-overflow": `${overflow}px` } as React.CSSProperties}
    >
      <span
        ref={trackRef}
        className="squad-position-ticker-track absolute left-0 top-0 block w-max text-[8px] font-medium uppercase leading-2.5 tracking-wide text-muted-foreground"
      >
        {text}
      </span>
    </span>
  )
}

function ratingClass(
  rating?: number
) {
  if (rating == null) {
    return "text-muted-foreground"
  }

  if (rating >= 7.5) {
    return "text-status-positive"
  }

  if (rating < 6.5) {
    return "text-status-negative"
  }

  return "text-foreground"
}

export const SquadPanel = memo(function SquadPanel({
  title,
  pomUid,
  teamUid,
  side,
  players,
  pressureStats,
  allPlayers = players,
  possessions,
  events,
  teamColor,
  pinnedPlayerId,
  attackingOpponent,
  profilePopupSuppressed = false,
  onPinnedPlayerChange,
  detailsPinnedPlayerId,
  onPlayerDetailsPreview,
  onPlayerDetailsPreviewEnd,
  onPlayerDetailsPin,
  keyStatSelection,
  onKeyStatSelectionChange,
  keyStatOrder,
  onKeyStatOrderChange,
  tacticalSelectionActive = false,
  tacticalSelectedPlayerIds = emptyPlayerIdSet,
  onTacticalPlayerToggle,
}: SquadPanelProps) {
  const { t } = useTranslation()
  const panelRef = useRef<HTMLElement | null>(null)
  const [isStatsDrawerOpen, setIsStatsDrawerOpen] = useState(false)
  const [drawerRect, setDrawerRect] = useState<DOMRect | null>(null)
  const [profileResetVersion, setProfileResetVersion] = useState(0)

  useEffect(() => {
    const close = () => {
      setIsStatsDrawerOpen(false)
      setProfileResetVersion((current) => current + 1)
    }
    window.addEventListener(exploreTourCloseOverlaysEventName, close)
    return () => window.removeEventListener(exploreTourCloseOverlaysEventName, close)
  }, [])

  const openStatsDrawer = () => {
    const panel = panelRef.current
    if (!panel) return
    setDrawerRect(panel.getBoundingClientRect())
    window.requestAnimationFrame(() => setIsStatsDrawerOpen(true))
  }

  useEffect(() => {
    const panel = panelRef.current
    if (!isStatsDrawerOpen || !panel) return

    const updateRect = () => setDrawerRect(panel.getBoundingClientRect())
    const resizeObserver = new ResizeObserver(updateRect)
    resizeObserver.observe(panel)
    window.addEventListener("resize", updateRect)
    window.addEventListener("scroll", updateRect, true)
    updateRect()

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener("resize", updateRect)
      window.removeEventListener("scroll", updateRect, true)
    }
  }, [isStatsDrawerOpen])

  const starters = useMemo(
    () =>
      players.filter(
        (player) =>
          player.isStarter !== false
      ),
    [players]
  )

  const substitutes = useMemo(
    () =>
      players.filter(
        (player) =>
          player.isStarter === false
      ),
    [players]
  )

  const orderedPlayers = useMemo(
    () => [...starters, ...substitutes],
    [starters, substitutes]
  )

  const resolvedTeamColor =
    teamColor ??
    (side === "home"
      ? "var(--team-home-fallback)"
      : "var(--team-away-fallback)")

  const positionHighlights = useMemo(() => ({
    formation: attackingOpponent
      ? findNearestPositionPlayerIds(attackingOpponent, players, "formation")
      : new Set<number>(),
    matchup: attackingOpponent
      ? findNearestPositionPlayerIds(attackingOpponent, players, "matchup")
      : new Set<number>(),
  }), [attackingOpponent, players])


  const renderPlayer = (
    player: MatchPlayer
  ) => {
    const statuses =
      getPlayerMatchStatuses(player, events, t)
    const displayName = player.name
    const isPlayerOfMatch = pomUid != null && pomUid > 0 && player.uid === pomUid
    const positionLabel = squadRole(player)
    const showsFamiliarPosition = !player.isStarter
    const positionDescription = showsFamiliarPosition
      ? positionLabel
      : player.inPossession
        ? t(`inPossessionRoleNames.${player.inPossession.roleAbbreviation}`, {
            defaultValue: player.inPossession.role,
          })
        : positionLabel
    const isFormationNearest = positionHighlights.formation.has(player.id)
    const isMatchupNearest = positionHighlights.matchup.has(player.id)
    const isTacticalSelected =
      tacticalSelectionActive && tacticalSelectedPlayerIds.has(player.id)
    const positionHighlightStyle: React.CSSProperties | undefined = isFormationNearest || isMatchupNearest
      ? {
          background: isFormationNearest && isMatchupNearest
            ? "linear-gradient(90deg,color-mix(in srgb,var(--viz-series-2) 22%,transparent),transparent 48%,color-mix(in srgb,var(--viz-series-3) 22%,transparent))"
            : isFormationNearest
              ? "linear-gradient(90deg,color-mix(in srgb,var(--viz-series-2) 22%,transparent),transparent 72%)"
              : "linear-gradient(270deg,color-mix(in srgb,var(--viz-series-3) 22%,transparent),transparent 72%)",
        }
      : undefined

    return (
      <li
        key={player.id}
        data-tour="squad-player"
        data-formation-nearest={isFormationNearest || undefined}
        data-matchup-nearest={isMatchupNearest || undefined}
        data-tactical-selected={isTacticalSelected || undefined}
        role={tacticalSelectionActive ? "button" : undefined}
        tabIndex={tacticalSelectionActive ? 0 : undefined}
        aria-pressed={tacticalSelectionActive ? isTacticalSelected : undefined}
        onClick={
          tacticalSelectionActive
            ? () => onTacticalPlayerToggle?.(player.id)
            : undefined
        }
        onKeyDown={
          tacticalSelectionActive
            ? (event) => {
                if (event.key !== "Enter" && event.key !== " ") return
                event.preventDefault()
                onTacticalPlayerToggle?.(player.id)
              }
            : undefined
        }
        className={`
          group relative grid min-w-0
          grid-cols-[1.75rem_1.5rem_minmax(3.5rem,1fr)_minmax(0,3.25rem)_2.25rem]
          items-center gap-1 whitespace-nowrap rounded-md
          px-1.5 py-1.5
          transition-colors
          hover:bg-muted/45
          focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none
          sm:grid-cols-[2rem_1.75rem_minmax(4.5rem,1fr)_minmax(0,4rem)_2.5rem]
          sm:gap-1.5 sm:px-2
          ${tacticalSelectionActive ? "cursor-pointer" : ""}
          ${
            !player.isOnPitch
              ? "opacity-50"
              : ""
          }
        `}
      >
        {positionHighlightStyle && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-md" style={positionHighlightStyle} />
        )}
        {isTacticalSelected && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-md"
            style={{
              background: `linear-gradient(90deg, color-mix(in srgb, ${resolvedTeamColor} 22%, transparent), transparent 78%)`,
              boxShadow: `inset 0 0 0 1px ${resolvedTeamColor}99`,
            }}
          />
        )}
        {/* subtle team-color hover marker */}
        <span
          aria-hidden="true"
          className="
            pointer-events-none absolute
            bottom-1.5 left-0 top-1.5
            w-[2px] rounded-full
            opacity-0
            transition-opacity
            group-hover:opacity-100
          "
          style={{
            backgroundColor:
              resolvedTeamColor,
            boxShadow: `0 0 8px ${resolvedTeamColor}66`,
          }}
        />

        {/* Avatar */}
        <PlayerProfileHover
          key={`${player.id}-${profileResetVersion}`}
          player={player}
          side={side}
          teamColor={resolvedTeamColor}
          panelRef={panelRef}
          pinned={pinnedPlayerId === player.id}
          isPlayerOfMatch={isPlayerOfMatch}
          hoverEnabled={!tacticalSelectionActive && !profilePopupSuppressed && (pinnedPlayerId == null || pinnedPlayerId === player.id)}
          popupSuppressed={profilePopupSuppressed || tacticalSelectionActive}
          interactionDisabled={tacticalSelectionActive}
          onPinnedPlayerChange={onPinnedPlayerChange}
        >
        <div className="flex size-7 shrink-0 items-center justify-center sm:size-8">
          <Avatar
            className="
              size-6
              ring-1 ring-border
              transition-all
              group-hover:ring-2
              sm:size-7
            "
            style={
              {
                "--tw-ring-color":
                  resolvedTeamColor,
              } as React.CSSProperties
            }
          >
            {player.portraitUrl && (
              <AvatarImage
                src={player.portraitUrl}
                alt={player.name}
                className="object-cover"
              />
            )}
            <AvatarFallback
              className="
                bg-muted/75
                text-[10px]
                font-semibold
                text-foreground
              "
            >
              {initials(
                player.name
              )}
            </AvatarFallback>
            {pinnedPlayerId === player.id && (
              <AvatarBadge aria-hidden="true" className="size-3! [&>svg]:size-2.5!">
                <HugeiconsIcon icon={Pin02Icon} strokeWidth={2.2} />
              </AvatarBadge>
            )}
            {isPlayerOfMatch && (
              <AvatarBadge
                role="img"
                aria-label={t("squad.playerOfMatch")}
                title={t("squad.playerOfMatch")}
                className="pointer-events-none top-0! bottom-auto! size-3! text-background [&>svg]:size-2.5!"
              >
                <HugeiconsIcon icon={StarIcon} fill="currentColor" strokeWidth={0} />
              </AvatarBadge>
            )}
          </Avatar>
        </div>
        </PlayerProfileHover>

        {/* Shirt number + position */}
        <HoverCard>
          <HoverCardTrigger
            render={<div className="flex min-w-0 flex-col items-center justify-center overflow-hidden text-center" />}
          >
            <span
              className="flex h-[18px] items-center text-[14px] font-bold leading-[18px] tabular-nums"
              style={{
                color: resolvedTeamColor,
                textShadow: `0 0 8px ${resolvedTeamColor}30`,
              }}
            >
              {player.shirtNumber ?? "-"}
            </span>
            <PositionTicker text={positionLabel} />
          </HoverCardTrigger>
          <HoverCardContent
            side="top"
            sideOffset={6}
            className="w-auto max-w-72 whitespace-nowrap px-2.5 py-1.5 font-medium"
          >
            {positionDescription}
          </HoverCardContent>
        </HoverCard>

        {/* Player name */}
        <HoverCard>
          <HoverCardTrigger
            render={
              <span className="min-w-0 truncate text-sm font-medium text-foreground/90 transition-colors group-hover:text-foreground" />
            }
          >
            <span className="block truncate leading-7">{displayName}</span>
          </HoverCardTrigger>
          <HoverCardContent
            side="top"
            sideOffset={6}
            className="w-auto max-w-72 whitespace-nowrap px-2.5 py-1.5 font-medium"
          >
            {player.fullName ?? player.name}
          </HoverCardContent>
        </HoverCard>

        {/* Match status */}
        <PlayerStatusStrip statuses={statuses} />

        {/* Rating */}
        <PlayerDetailsTrigger
          player={player}
          side={side}
          teamColor={resolvedTeamColor}
          pinned={detailsPinnedPlayerId === player.id}
          panelRef={panelRef}
          onPreview={onPlayerDetailsPreview}
          onPreviewEnd={onPlayerDetailsPreviewEnd}
          onPin={onPlayerDetailsPin}
        />
      </li>
    )
  }

  return (
    <TooltipProvider>
      <>
      <section
        ref={panelRef}
        className="flex h-full min-h-0 min-w-0 flex-col"
        data-side={side}
      >
        {/* Team header */}
        <div
          className="
            font-heading
            relative flex shrink-0
            items-center justify-center
            overflow-hidden
            px-3 py-3
            sm:px-4 sm:py-4
          "
        >
          {/* team-color background atmosphere */}
          <div
            aria-hidden="true"
            className="
              pointer-events-none
              absolute inset-0
              opacity-[0.08]
            "
            style={{
              background: `linear-gradient(
                90deg,
                transparent 0%,
                ${resolvedTeamColor} 50%,
                transparent 100%
              )`,
            }}
          />

          <div className="relative z-10 min-w-0 max-w-full text-center">
            {teamUid == null ? (
              <h2 className="truncate text-sm font-semibold leading-7 tracking-[0.01em]" style={{ color: resolvedTeamColor, textShadow: `0 0 12px ${resolvedTeamColor}28` }}>{title}</h2>
            ) : (
              <Tooltip>
                <TooltipTrigger render={<h2 className="truncate text-sm font-semibold leading-7 tracking-[0.01em]" style={{ color: resolvedTeamColor, textShadow: `0 0 12px ${resolvedTeamColor}28` }} />}>{title}</TooltipTrigger>
                <TooltipContent>UID {teamUid}</TooltipContent>
              </Tooltip>
            )}
          </div>

          <Button
            data-tour="player-data-button"
            type="button"
            variant="ghost"
            size="icon"
            className={`absolute z-20 size-7 border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary ${side === "home" ? "right-2" : "left-2"}`}
            aria-label={t("playerData.openTeam", { team: title })}
            aria-expanded={isStatsDrawerOpen}
            onClick={openStatsDrawer}
          >
            <HugeiconsIcon icon={SidebarLeft01Icon} strokeWidth={1.8} primaryColor="currentColor" className="size-4 text-primary" />
          </Button>
        </div>

        <ScrollArea className="scrollbar-hidden min-h-0 min-w-0 flex-1">
          <ol className="flex min-w-0 flex-col p-1.5">
            {starters.map(
              renderPlayer
            )}

            {/* Substitutes separator */}
            {substitutes.length > 0 && <li className="relative my-3 flex min-w-0 items-center px-1">
              <Separator className="opacity-60" />

              <span
                className="
                  absolute left-1/2
                  -translate-x-1/2
                  whitespace-nowrap
                  bg-card
                  px-2.5
                  text-[9px]
                  font-semibold
                  uppercase
                  tracking-[0.14em]
                  text-muted-foreground
                "
              >
                {t(
                  "squad.substitutes"
                )}
              </span>
            </li>}

            {substitutes.map(
              renderPlayer
            )}
          </ol>
        </ScrollArea>
      </section>
      {drawerRect && (
        <TeamStatsDrawer
          open={isStatsDrawerOpen}
          title={title}
          players={orderedPlayers}
          pressureStats={pressureStats}
          allPlayers={allPlayers}
          possessions={possessions}
          side={side}
          teamColor={resolvedTeamColor}
          rect={drawerRect}
          keyStatSelection={keyStatSelection}
          onKeyStatSelectionChange={onKeyStatSelectionChange}
          keyStatOrder={keyStatOrder}
          onKeyStatOrderChange={onKeyStatOrderChange}
          onClose={() => setIsStatsDrawerOpen(false)}
        />
      )}
      </>
    </TooltipProvider>
  )
}, sameSquadPanelProps)

function sameSquadPanelProps(previous: SquadPanelProps, next: SquadPanelProps) {
  return previous.title === next.title
    && previous.pomUid === next.pomUid
    && previous.teamUid === next.teamUid
    && previous.side === next.side
    && previous.pressureStats === next.pressureStats
    && previous.keyStatSelection === next.keyStatSelection
    && previous.onKeyStatSelectionChange === next.onKeyStatSelectionChange
    && previous.keyStatOrder === next.keyStatOrder
    && previous.onKeyStatOrderChange === next.onKeyStatOrderChange
    && previous.teamColor === next.teamColor
    && previous.pinnedPlayerId === next.pinnedPlayerId
    && previous.attackingOpponent === next.attackingOpponent
    && previous.profilePopupSuppressed === next.profilePopupSuppressed
    && previous.onPinnedPlayerChange === next.onPinnedPlayerChange
    && previous.detailsPinnedPlayerId === next.detailsPinnedPlayerId
    && previous.onPlayerDetailsPreview === next.onPlayerDetailsPreview
    && previous.onPlayerDetailsPreviewEnd === next.onPlayerDetailsPreviewEnd
    && previous.onPlayerDetailsPin === next.onPlayerDetailsPin
    && previous.tacticalSelectionActive === next.tacticalSelectionActive
    && previous.tacticalSelectedPlayerIds === next.tacticalSelectedPlayerIds
    && previous.onTacticalPlayerToggle === next.onTacticalPlayerToggle
    && previous.possessions === next.possessions
    && previous.events === next.events
    && sameSquadPlayers(previous.players, next.players)
    && sameSquadPlayers(
      previous.allPlayers ?? previous.players,
      next.allPlayers ?? next.players,
    )
}

const PlayerProfileHover = memo(function PlayerProfileHover({
  player,
  side,
  teamColor,
  panelRef,
  pinned,
  hoverEnabled,
  popupSuppressed,
  interactionDisabled,
  onPinnedPlayerChange,
  children,
}: {
  player: MatchPlayer
  side: TeamSide
  teamColor: string
  panelRef: React.RefObject<HTMLElement | null>
  pinned: boolean
  isPlayerOfMatch: boolean
  hoverEnabled: boolean
  popupSuppressed: boolean
  interactionDisabled: boolean
  onPinnedPlayerChange: (playerId?: number) => void
  children: React.ReactNode
}) {
  const { t, i18n } = useTranslation()
  const [sideOffset, setSideOffset] = useState(8)
  const [hoverOpen, setHoverOpen] = useState(false)
  const pinRequestedRef = useRef(false)
  const open = !popupSuppressed && (pinned || (hoverEnabled && hoverOpen))
  const isGoalkeeper = playerIsGoalkeeper(player)
  const { dataCompleteness } = useAppSettings()
  const exactAttributes = dataCompleteness === "all" ? player.attributes : undefined
  const language = i18n.resolvedLanguage ?? i18n.language
  const attributeColumns = buildAttributeColumns(isGoalkeeper, language).map((column) => ({
    ...column,
    rows: column.names.flatMap((name) => {
      const bounds = visiblePlayerAttribute(player, name, dataCompleteness)
      return bounds || dataCompleteness === "game" ? [{ name, bounds }] : []
    }),
  }))
  const hasAttributes = exactAttributes != null || attributeColumns.some((column) => column.rows.length > 0)
  const nation = nationDisplay(player.profile?.nationUid, i18n.resolvedLanguage ?? i18n.language)

  useLayoutEffect(() => {
    if (!open) return
    setPlayerProfileBackdrop(true)
    return () => setPlayerProfileBackdrop(false)
  }, [open])

  useLayoutEffect(() => {
    if (pinned) pinRequestedRef.current = false
  }, [pinned])

  const togglePinned = () => {
    if (!pinned) {
      pinRequestedRef.current = true
      setHoverOpen(true)
    }
    onPinnedPlayerChange(pinned ? undefined : player.id)
  }

  const updateOffset = (trigger: HTMLElement) => {
    const panel = panelRef.current?.getBoundingClientRect()
    const anchor = trigger.getBoundingClientRect()
    if (!panel) return
    setSideOffset(side === "home" ? Math.max(8, panel.right - anchor.right + 8) : Math.max(8, anchor.left - panel.left + 8))
  }

  return (
    <Tooltip
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && (pinned || pinRequestedRef.current)) return
        setHoverOpen(nextOpen)
      }}
    >
      <TooltipTrigger
        render={
          <div
            role={interactionDisabled ? undefined : "button"}
            tabIndex={interactionDisabled ? undefined : 0}
            aria-pressed={interactionDisabled ? undefined : pinned}
            data-player-profile-pin={interactionDisabled ? undefined : true}
            className={interactionDisabled ? "cursor-pointer" : "cursor-pin"}
            onPointerEnter={
              interactionDisabled
                ? undefined
                : (event) => updateOffset(event.currentTarget)
            }
            onClick={interactionDisabled ? undefined : togglePinned}
            onKeyDown={
              interactionDisabled
                ? undefined
                : (event) => {
                    if (event.key !== "Enter" && event.key !== " ") return
                    event.preventDefault()
                    togglePinned()
                  }
            }
          />
        }
      >
        {children}
      </TooltipTrigger>
      {open && <TooltipContent
        side={side === "home" ? "right" : "left"}
        sideOffset={sideOffset}
        align="start"
        alignOffset={-8}
        showArrow={false}
        data-player-profile-popup
        className="max-w-none bg-transparent p-0 text-card-foreground shadow-none [animation:none]"
      >
        <Card className="w-[42rem] max-w-[calc(100vw-2rem)] gap-0 border border-border/80 py-0 shadow-2xl">
          <CardHeader className="grid min-h-28 grid-cols-[7rem_minmax(0,1fr)] gap-0 overflow-hidden bg-muted/35 p-0">
            <Avatar className="h-28 w-28 rounded-none after:hidden">
              {player.portraitUrl && <AvatarImage src={player.portraitUrl} alt={player.name} className="rounded-none object-cover" />}
              <AvatarFallback className="rounded-none bg-transparent text-lg font-bold" style={{ color: teamColor }}>{initials(player.name)}</AvatarFallback>
            </Avatar>
            <div className="grid min-w-0 grid-rows-[auto_1fr]">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_min(20rem,68%)] items-center gap-3 px-3 pb-2 pt-3">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-lg font-bold" title={player.fullName ?? player.name}>{player.name}</h3>
                    <div className="mt-1 text-xs text-muted-foreground">{familiarPosition(player)}</div>
                  </div>
                </div>
                <div className="grid min-w-0 grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-x-2 border-l border-border/70 pl-3 text-[10px]">
                  <div className="min-w-0 space-y-1">
                    <PlayerFinanceFacts player={player} />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <ProfileValue value={nation ? <span className="inline-flex items-center gap-1"><span aria-hidden="true">{nation.flag}</span>{nation.name}</span> : "-"} />
                    <ProfileValue value={formatInternationalRecord(player.profile, t)} />
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-6 content-center gap-x-3 border-t border-border/60 px-3 py-1.5 text-[10px] [&_svg]:size-[calc((2.5em+0.125rem)*2/3)]">
                <ProfileFact label={t("playerProfile.age")} value={formatAgeAndBirthDate(player.age, player.profile?.dateOfBirth)} />
                <ProfileFact label={t("playerProfile.bodyType")} value={formatBodyType(player.profile?.bodyType, t)} />
                <ProfileFact label={t("playerProfile.height")} value={player.profile?.heightCm ? `${player.profile.heightCm} cm` : "-"} />
                <div className="flex min-w-0 items-center"><PlayerProfileStatusIcon status="condition" value={player.stats.overallPhysicalCondition} /></div>
                <div className="flex min-w-0 items-center"><PlayerProfileStatusIcon status="sharpness" value={player.stats.matchSharpness} /></div>
                <div className="flex min-w-0 items-center"><PlayerProfileStatusIcon status="morale" value={player.stats.morale} /></div>
              </div>
            </div>
          </CardHeader>

          <CardContent className="grid grid-cols-3 gap-x-6 p-3">
            {hasAttributes ? attributeColumns.map((column, columnIndex) => (
                <section key={column.title} className="flex min-w-0 flex-col">
                  <h3 className="mb-1.5 border-b pb-1 text-xs font-bold uppercase tracking-wide" style={{ color: teamColor }}>
                    {t(`playerProfile.attributeGroups.${column.title}`)}
                  </h3>
                  <div className="space-y-0.5">
                    {column.rows.map(({ name, bounds }) => (
                          <div key={name} className="flex items-center justify-between gap-2 leading-5">
                            <span className="truncate text-[11px] text-muted-foreground">
                              {t(`playerProfile.attributes.${name}`, { defaultValue: name })}
                            </span>
                            <span
                              className="shrink-0 text-right"
                              title={dataCompleteness === "game" ? t("playerProfile.scoutingRange") : undefined}
                            >
                              <AttributeValue bounds={bounds} />
                            </span>
                          </div>
                        ))}
                  </div>
                  {columnIndex === 0 && (
                    <PlayerFootAbility attributes={player.attributes} />
                  )}
                  {columnIndex === 1 && (
                    <PlayerTraitList traits={player.attributes?.traits} scoutingRequired={dataCompleteness === "game" && !traitsScouted(player)} />
                  )}
                  {columnIndex === 2 && (
                    <PlayerAttributeRadar
                      player={player}
                      showRanges={dataCompleteness === "game"}
                      isGoalkeeper={isGoalkeeper}
                      color={teamColor}
                    />
                  )}
                </section>
              )) : (
              <div className="col-span-3 py-8 text-center text-muted-foreground">
                {t("playerProfile.noAttributes")}
                <PlayerFootAbility attributes={player.attributes} />
              </div>
            )}
          </CardContent>
        </Card>
      </TooltipContent>}
    </Tooltip>
  )
}, (previous, next) =>
  previous.side === next.side &&
  previous.teamColor === next.teamColor &&
  previous.panelRef === next.panelRef &&
  previous.pinned === next.pinned &&
  // Avatar children can change at full time even when player data is unchanged.
  previous.isPlayerOfMatch === next.isPlayerOfMatch &&
  previous.hoverEnabled === next.hoverEnabled &&
  previous.popupSuppressed === next.popupSuppressed &&
  previous.interactionDisabled === next.interactionDisabled &&
  previous.onPinnedPlayerChange === next.onPinnedPlayerChange &&
  previous.player.uid === next.player.uid &&
  previous.player.name === next.player.name &&
  previous.player.fullName === next.player.fullName &&
  previous.player.shirtNumber === next.player.shirtNumber &&
  previous.player.shirtName === next.player.shirtName &&
  previous.player.position === next.player.position &&
  previous.player.positionFamiliarities === next.player.positionFamiliarities &&
  previous.player.inPossession === next.player.inPossession &&
  previous.player.outOfPossession === next.player.outOfPossession &&
  previous.player.portraitUrl === next.player.portraitUrl &&
  previous.player.stats.overallPhysicalCondition === next.player.stats.overallPhysicalCondition &&
  previous.player.stats.matchSharpness === next.player.stats.matchSharpness &&
  previous.player.stats.morale === next.player.stats.morale &&
  previous.player.profile === next.player.profile &&
  previous.player.attributes === next.player.attributes &&
  previous.player.attributeRanges === next.player.attributeRanges &&
  previous.player.transferValueText === next.player.transferValueText &&
  previous.player.weeklyWageText === next.player.weeklyWageText
)

function PlayerDetailsTrigger({
  player,
  side,
  teamColor,
  pinned,
  panelRef,
  onPreview,
  onPreviewEnd,
  onPin,
}: {
  player: MatchPlayer
  side: TeamSide
  teamColor: string
  pinned: boolean
  panelRef: React.RefObject<HTMLElement | null>
  onPreview: (side: TeamSide, playerId: number, panel: HTMLElement, anchor: HTMLElement) => void
  onPreviewEnd: (side: TeamSide, playerId: number) => void
  onPin: (side: TeamSide, playerId: number, panel: HTMLElement, anchor: HTMLElement) => void
}) {
  const { t } = useTranslation()
  const showPreview = (anchor: HTMLElement) => {
    const panel = panelRef.current
    if (panel) onPreview(side, player.id, panel, anchor)
  }
  const pin = (anchor: HTMLElement) => {
    const panel = panelRef.current
    if (panel) onPin(side, player.id, panel, anchor)
  }

  return (
    <span
      data-player-details-trigger
      role="button"
      tabIndex={0}
      aria-pressed={pinned}
      aria-label={t("playerDetails.open", { player: player.name })}
      className={`
        col-start-5
        relative flex h-6 w-9 shrink-0
        cursor-pointer items-center justify-center
        justify-self-end rounded-md
        border border-transparent bg-muted/35 text-sm font-semibold
        tabular-nums outline-none transition-colors
        hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/60
        sm:w-10
        ${ratingClass(player.rating)}
      `}
      onPointerEnter={(event) => {
        event.currentTarget.style.boxShadow = `inset 0 0 0 1px ${teamColor}`
        showPreview(event.currentTarget)
      }}
      onPointerLeave={(event) => {
        event.currentTarget.style.boxShadow = ""
        onPreviewEnd(side, player.id)
      }}
      onFocus={(event) => {
        event.currentTarget.style.boxShadow = `inset 0 0 0 1px ${teamColor}`
        showPreview(event.currentTarget)
      }}
      onBlur={(event) => {
        event.currentTarget.style.boxShadow = ""
        onPreviewEnd(side, player.id)
      }}
      onClick={(event) => {
        event.stopPropagation()
        pin(event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        event.stopPropagation()
        pin(event.currentTarget)
      }}
    >
      {player.rating?.toFixed(1) ?? "-"}
      {pinned && (
        <AvatarBadge
          aria-hidden="true"
          className="-bottom-0.5! -right-1.5! left-auto! size-3! [&>svg]:size-2.5!"
        >
          <HugeiconsIcon icon={Pin02Icon} strokeWidth={2.2} />
        </AvatarBadge>
      )}
    </span>
  )
}

export function PlayerComparisonPopup({
  leftPlayer,
  rightPlayer,
  leftColor,
  rightColor,
}: {
  leftPlayer: MatchPlayer
  rightPlayer: MatchPlayer
  leftColor: string
  rightColor: string
}) {
  const { t, i18n } = useTranslation()
  const { dataCompleteness } = useAppSettings()
  const isGoalkeeper = playerIsGoalkeeper(leftPlayer)
  const showExact = dataCompleteness === "all"
  const leftAttributes = showExact ? leftPlayer.attributes : undefined
  const rightAttributes = showExact ? rightPlayer.attributes : undefined
  const language = i18n.resolvedLanguage ?? i18n.language
  const attributeColumns = buildAttributeColumns(isGoalkeeper, language).map((column) => ({
    ...column,
    rows: column.names.flatMap((name) => {
      const left = visiblePlayerAttribute(leftPlayer, name, dataCompleteness)
      const right = visiblePlayerAttribute(rightPlayer, name, dataCompleteness)
      return left || right || !showExact ? [{ name, left, right }] : []
    }),
  }))
  const hasAttributes = leftAttributes != null || rightAttributes != null ||
    attributeColumns.some((column) => column.rows.length > 0)

  useLayoutEffect(() => {
    setPlayerProfileBackdrop(true)
    return () => setPlayerProfileBackdrop(false)
  }, [])

  return (
    <div
      data-player-comparison-popup
      className="pointer-events-auto absolute left-1/2 top-1/2 z-50 w-[65rem] max-w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2"
    >
      <Card className="w-full gap-0 border border-border/80 py-0 shadow-2xl">
        <CardHeader className="relative grid min-h-28 grid-cols-2 gap-0 overflow-hidden bg-muted/35 p-0">
          <ComparisonPlayerHeader player={leftPlayer} color={leftColor} side="left" />
          <ComparisonPlayerHeader player={rightPlayer} color={rightColor} side="right" />
          <ComparisonProfileFacts
            leftPlayer={leftPlayer}
            rightPlayer={rightPlayer}
            leftColor={leftColor}
            rightColor={rightColor}
          />
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-x-6 p-3">
          {hasAttributes ? attributeColumns.map((column, columnIndex) => (
            <section key={column.title} className="flex min-w-0 flex-col">
              <h3 className="mb-1.5 border-b pb-1 text-center text-xs font-bold uppercase tracking-wide">
                {t(`playerProfile.attributeGroups.${column.title}`)}
              </h3>
              <div className="space-y-0.5">
                {column.rows.map(({ name, left, right }) => (
                    <ComparisonAttributeRow
                      key={name}
                      name={t(`playerProfile.attributes.${name}`, { defaultValue: name })}
                      left={left}
                      right={right}
                      leftColor={leftColor}
                      rightColor={rightColor}
                      showRanges={!showExact}
                    />
                  ))}
              </div>
              {columnIndex === 0 && (
                <ComparisonFootAbility
                  leftAttributes={leftPlayer.attributes}
                  rightAttributes={rightPlayer.attributes}
                />
              )}
              {columnIndex === 1 && (
                <ComparisonTraitList
                  leftTraits={leftPlayer.attributes?.traits}
                  rightTraits={rightPlayer.attributes?.traits}
                  leftScoutingRequired={!showExact && !traitsScouted(leftPlayer)}
                  rightScoutingRequired={!showExact && !traitsScouted(rightPlayer)}
                  leftColor={leftColor}
                  rightColor={rightColor}
                />
              )}
              {columnIndex === 2 && (
                <PlayerComparisonRadar
                  leftPlayer={leftPlayer}
                  rightPlayer={rightPlayer}
                  showRanges={!showExact}
                  isGoalkeeper={isGoalkeeper}
                  leftColor={leftColor}
                  rightColor={rightColor}
                />
              )}
            </section>
          )) : (
            <div className="col-span-3 py-8 text-center text-muted-foreground">
              {t("playerProfile.noAttributes")}
              <ComparisonFootAbility leftAttributes={leftPlayer.attributes} rightAttributes={rightPlayer.attributes} />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function ComparisonPlayerHeader({
  player,
  color,
  side,
}: {
  player: MatchPlayer
  color: string
  side: "left" | "right"
}) {
  const { t, i18n } = useTranslation()
  const nation = nationDisplay(player.profile?.nationUid, i18n.resolvedLanguage ?? i18n.language)
  const avatar = (
    <Avatar className={`${side === "right" ? "order-2" : ""} h-28 w-28 rounded-none after:hidden`}>
      {player.portraitUrl && <AvatarImage src={player.portraitUrl} alt={player.name} className="rounded-none object-cover" />}
      <AvatarFallback className="rounded-none bg-transparent text-lg font-bold" style={{ color }}>{initials(player.name)}</AvatarFallback>
    </Avatar>
  )
  const details = (
    <div className={`grid min-w-0 pb-12 ${side === "right" ? "order-1 border-r text-right" : "order-2 border-l"} border-border/70`}>
      <div className={`grid min-w-0 items-center gap-2 px-3 pb-2 pt-3 ${side === "right" ? "grid-cols-[min(11.5rem,56%)_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_min(11.5rem,56%)]"}`}>
        <div
          className={`min-w-0 ${
            side === "right"
              ? "order-2 pr-2 text-right"
              : "pl-2 text-left"
          }`}
        >
          <CardTitle
            className={`flex w-full min-w-0 text-lg font-bold ${
              side === "right" ? "justify-end" : "justify-start"
            }`}
          >
            <span className="min-w-0 truncate">{player.name}</span>
          </CardTitle>
          <div className={`mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground ${side === "right" ? "flex-row-reverse" : ""}`}>
            <span className="font-semibold" style={{ color }}>#{player.shirtNumber ?? "-"}</span>
            <span>{familiarPosition(player)}</span>
            {nation && <span>{side === "right" ? <>{nation.name} <span aria-hidden="true">{nation.flag}</span></> : <><span aria-hidden="true">{nation.flag}</span> {nation.name}</>}</span>}
          </div>
        </div>
        <div className={`min-w-0 space-y-1 text-[10px] ${side === "right" ? "order-1" : ""}`}>
          <PlayerFinanceFacts player={player} mirrored={side === "right"} />
          <ProfileValue value={formatInternationalRecord(player.profile, t)} />
        </div>
      </div>
    </div>
  )

  return (
    <div className={`grid min-w-0 ${side === "right" ? "grid-cols-[minmax(0,1fr)_7rem]" : "grid-cols-[7rem_minmax(0,1fr)]"}`}>
      {avatar}
      {details}
    </div>
  )
}

function ComparisonProfileFacts({
  leftPlayer,
  rightPlayer,
  leftColor,
  rightColor,
}: {
  leftPlayer: MatchPlayer
  rightPlayer: MatchPlayer
  leftColor: string
  rightColor: string
}) {
  const { t } = useTranslation()
  const facts = [
    {
      label: t("playerProfile.age"),
      left: formatAgeAndBirthDate(leftPlayer.age, leftPlayer.profile?.dateOfBirth),
      right: formatAgeAndBirthDate(rightPlayer.age, rightPlayer.profile?.dateOfBirth),
    },
    {
      label: t("playerProfile.bodyType"),
      left: formatBodyType(leftPlayer.profile?.bodyType, t),
      right: formatBodyType(rightPlayer.profile?.bodyType, t),
    },
    {
      label: t("playerProfile.height"),
      left: leftPlayer.profile?.heightCm ? `${leftPlayer.profile.heightCm} cm` : "-",
      right: rightPlayer.profile?.heightCm ? `${rightPlayer.profile.heightCm} cm` : "-",
    },
    {
      label: t("playerProfile.overallPhysicalCondition"),
      iconOnly: true,
      left: <PlayerProfileStatusIcon status="condition" value={leftPlayer.stats.overallPhysicalCondition} />,
      right: <PlayerProfileStatusIcon status="condition" value={rightPlayer.stats.overallPhysicalCondition} />,
    },
    {
      label: t("playerProfile.matchSharpness"),
      iconOnly: true,
      left: <PlayerProfileStatusIcon status="sharpness" value={leftPlayer.stats.matchSharpness} />,
      right: <PlayerProfileStatusIcon status="sharpness" value={rightPlayer.stats.matchSharpness} />,
    },
    {
      label: t("playerProfile.morale"),
      iconOnly: true,
      left: <PlayerProfileStatusIcon status="morale" value={leftPlayer.stats.morale} />,
      right: <PlayerProfileStatusIcon status="morale" value={rightPlayer.stats.morale} />,
    },
  ]

  return (
    <div className="absolute inset-x-28 bottom-0 grid grid-cols-6 gap-x-2 border-t border-border/60 bg-muted/35 px-3 py-1.5 text-[10px] [&_svg]:size-[calc((2.5em+0.125rem)*2/3)]">
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0 text-center leading-tight">
          {!fact.iconOnly && <div className="truncate text-muted-foreground">{fact.label}</div>}
          <div className={`grid grid-cols-2 gap-1 font-semibold tabular-nums ${fact.iconOnly ? "h-full items-center" : "mt-0.5"}`}>
            <span className={fact.iconOnly ? "flex min-w-0 items-center justify-end" : "truncate text-right"} style={{ color: leftColor }}>{fact.left}</span>
            <span className={fact.iconOnly ? "flex min-w-0 items-center justify-start" : "truncate text-left"} style={{ color: rightColor }}>{fact.right}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

function ComparisonAttributeRow({
  name,
  left,
  right,
  leftColor,
  rightColor,
  showRanges,
}: {
  name: string
  left?: AttributeBounds
  right?: AttributeBounds
  leftColor: string
  rightColor: string
  showRanges: boolean
}) {
  const difference = showRanges
    ? attributeDifference(scoutingBounds(left), scoutingBounds(right))
    : attributeDifference(left, right)
  const sides = difference && [
    { ...difference.left, anchor: "right" as const, color: leftColor },
    { ...difference.right, anchor: "left" as const, color: rightColor },
  ]
  const maxDifference = showRanges && difference
    ? Math.max(10, difference.left.possible, difference.right.possible)
    : 10
  const width = (value: number) => `${Math.min(value, maxDifference) / maxDifference * 50}%`
  return (
    <div className={`grid items-center gap-1 leading-5 ${showRanges
      ? "grid-cols-[minmax(0,1fr)_2.6rem_minmax(2.5rem,0.85fr)_2.6rem]"
      : "grid-cols-[minmax(0,1fr)_1.5rem_minmax(3.5rem,0.85fr)_1.5rem]"}`}>
      <div className="truncate text-[11px] text-muted-foreground">{name}</div>
      <span className="text-right"><AttributeValue bounds={left} /></span>
      <div aria-hidden="true" className="relative h-1.5 overflow-hidden rounded-full bg-muted">
        {sides?.filter(({ possible }) => possible > 0).map(({ anchor, color, certain, possible }) => (
          <div key={anchor}>
            {possible > certain && (
              <span
                className="absolute top-0 h-full"
                style={{ [anchor]: "50%", width: width(possible), backgroundColor: `color-mix(in srgb, ${color} 45%, var(--muted))` }}
              />
            )}
            {certain > 0 && (
              <span
                className={`absolute top-0 h-full ${possible === certain ? "rounded-full" : ""}`}
                style={{ [anchor]: "50%", width: width(certain), backgroundColor: color }}
              />
            )}
          </div>
        ))}
        <span className="absolute left-1/2 top-0 h-full w-px bg-border" />
      </div>
      <span className="text-left"><AttributeValue bounds={right} /></span>
    </div>
  )
}

function playerIsGoalkeeper(player: MatchPlayer) {
  return player.inPossession?.position === "GK" || player.outOfPossession?.position === "GK" ||
    (player.positionFamiliarities?.GK ?? 0) >= 15 || player.position === "GK"
}

function ProfileFact({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex min-w-0 flex-col leading-tight"><span className="truncate text-muted-foreground">{label}</span><span className="mt-0.5 truncate font-medium tabular-nums">{value}</span></div>
}

function PlayerFinanceFacts({ player, mirrored = false }: { player: MatchPlayer; mirrored?: boolean }) {
  const { t, i18n } = useTranslation()
  const { dataCompleteness } = useAppSettings()
  const { transferValue, wage } = visiblePlayerFinances(player, dataCompleteness, i18n.resolvedLanguage ?? i18n.language)
  return (
    <>
      <CompactProfileFact label={t("playerProfile.guideValue")} value={transferValue} mirrored={mirrored} />
      <CompactProfileFact label={t("playerProfile.weeklyWage")} value={wage} mirrored={mirrored} />
    </>
  )
}

function CompactProfileFact({ label, value, mirrored }: { label: string; value?: string; mirrored: boolean }) {
  return (
    <div className={`flex min-w-0 gap-1 leading-tight ${mirrored ? "flex-row-reverse" : ""}`}>
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span title={value} className="min-w-0 wrap-anywhere whitespace-pre-wrap font-medium tabular-nums">
        {value ?? "-"}
      </span>
    </div>
  )
}

function ProfileValue({ value }: { value: React.ReactNode }) {
  return <div className="truncate font-medium leading-tight tabular-nums">{value}</div>
}

function formatAgeAndBirthDate(age?: number, dateOfBirth?: string) {
  if (!dateOfBirth) return "-"
  return age == null ? dateOfBirth : `${age} (${dateOfBirth})`
}

function formatBodyType(value: number | undefined, t: ReturnType<typeof useTranslation>["t"]) {
  return value && value >= 1 && value <= 5
    ? t(`playerProfile.bodyTypes.${value}`)
    : "-"
}

function formatInternationalRecord(profile: MatchPlayer["profile"], t: ReturnType<typeof useTranslation>["t"]) {
  if ((profile?.internationalApps ?? 0) > 0) {
    return t("playerProfile.internationalRecordValue", {
      apps: profile!.internationalApps,
      goals: profile?.internationalGoals ?? 0,
    })
  }
  if ((profile?.youthApps ?? 0) > 0) {
    return t("playerProfile.youthInternationalRecordValue", {
      apps: profile!.youthApps,
      goals: profile?.youthGoals ?? 0,
    })
  }
  if (profile?.internationalApps === 0 && profile.youthApps === 0) {
    return t("playerProfile.noInternationalRecord")
  }
  return "-"
}

function attributeValueClass(value: number) {
  if (value >= 15) return "text-status-positive"
  if (value >= 10) return "text-status-warning"
  if (value >= 7) return "text-foreground"
  return "text-muted-foreground/65"
}

function AttributeValue({ bounds }: { bounds?: AttributeBounds }) {
  const isMaximum = bounds?.min === 20 && bounds.max === 20
  return (
    <span className={`text-xs font-bold tabular-nums ${attributeValueClass(bounds?.min ?? 0)}`}>
      {isMaximum ? <span className="rounded-sm px-0.5 ring-1 ring-current">20</span> : formatAttributeBounds(bounds)}
    </span>
  )
}

function PlayerFootAbility({
  attributes,
}: {
  attributes?: MatchPlayer["attributes"]
}) {
  const { t } = useTranslation()
  const rawLeftFoot = displayAttributeValue(attributes?.technical["Left Foot"] ?? 0)
  const rawRightFoot = displayAttributeValue(attributes?.technical["Right Foot"] ?? 0)
  const leftFoot = rawLeftFoot ? footAbilityTier(rawLeftFoot) : undefined
  const rightFoot = rawRightFoot ? footAbilityTier(rawRightFoot) : undefined

  return (
    <div className="mt-auto grid h-16 w-full grid-cols-[minmax(0,1fr)_1.75rem_1.75rem_minmax(0,1fr)] items-center gap-0 border-t pt-2">
      <span className="min-w-0 text-right text-[10px] leading-tight">
        <span className="block truncate font-medium text-muted-foreground">{t("playerProfile.leftFoot")}</span>
        <span className={`block truncate font-semibold ${leftFoot?.className ?? "text-muted-foreground"}`}>
          {leftFoot ? t(`playerProfile.footStrength.${leftFoot.description}`) : "-"}
        </span>
      </span>
      <FootAbilityIcon mirrored className={leftFoot?.className ?? "text-muted-foreground/35"} />
      <FootAbilityIcon className={rightFoot?.className ?? "text-muted-foreground/35"} />
      <span className="min-w-0 text-left text-[10px] leading-tight">
        <span className="block truncate font-medium text-muted-foreground">{t("playerProfile.rightFoot")}</span>
        <span className={`block truncate font-semibold ${rightFoot?.className ?? "text-muted-foreground"}`}>
          {rightFoot ? t(`playerProfile.footStrength.${rightFoot.description}`) : "-"}
        </span>
      </span>
    </div>
  )
}

function PlayerTraitList({ traits: rawTraits, scoutingRequired }: { traits?: string; scoutingRequired: boolean }) {
  const { t } = useTranslation()
  const traits = scoutingRequired ? [] : decodePlayerTraits(rawTraits)

  return (
    <div className="mt-auto h-16 border-t pt-2" aria-label={t("playerProfile.playerTraits")}>
      <div className="scrollbar-hidden h-full overflow-y-auto overscroll-contain pr-1 text-[10px] leading-4 text-muted-foreground">
        {traits.length > 0 ? (
          <ul>
            {traits.map((key) => (
              <li key={key} className="break-words">• {t(`playerProfile.traits.${key}`)}</li>
            ))}
          </ul>
        ) : (
          <span>{t(scoutingRequired ? "playerProfile.scoutingRequired" : "playerProfile.noPlayerTraits")}</span>
        )}
      </div>
    </div>
  )
}

function ComparisonFootAbility({
  leftAttributes,
  rightAttributes,
}: {
  leftAttributes?: NonNullable<MatchPlayer["attributes"]>
  rightAttributes?: NonNullable<MatchPlayer["attributes"]>
}) {
  return (
    <div className="mt-auto grid h-16 grid-cols-2 border-t pt-2">
      <ComparisonPlayerFeet attributes={leftAttributes} />
      <ComparisonPlayerFeet attributes={rightAttributes} mirrored />
    </div>
  )
}

function ComparisonPlayerFeet({
  attributes,
  mirrored = false,
}: {
  attributes?: NonNullable<MatchPlayer["attributes"]>
  mirrored?: boolean
}) {
  const { t } = useTranslation()
  const feet = [
    { label: t("playerProfile.leftFoot"), mirrored: true, raw: attributes?.technical["Left Foot"] ?? 0 },
    { label: t("playerProfile.rightFoot"), mirrored: false, raw: attributes?.technical["Right Foot"] ?? 0 },
  ]
  return (
    <div className={`grid grid-cols-2 gap-1 px-1 ${mirrored ? "border-l" : ""} border-border/70`}>
      {feet.map((foot) => {
        const value = displayAttributeValue(foot.raw)
        const tier = value ? footAbilityTier(value) : undefined
        return (
          <div key={foot.label} className="flex min-w-0 flex-col items-center justify-center">
            <FootAbilityIcon mirrored={foot.mirrored} className={tier?.className ?? "text-muted-foreground/35"} />
            <span className={`mt-0.5 truncate text-[9px] font-semibold leading-none ${tier?.className ?? "text-muted-foreground"}`}>
              {tier ? t(`playerProfile.footStrength.${tier.description}`) : "-"}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function ComparisonTraitList({
  leftTraits,
  rightTraits,
  leftScoutingRequired,
  rightScoutingRequired,
  leftColor,
  rightColor,
}: {
  leftTraits?: string
  rightTraits?: string
  leftScoutingRequired: boolean
  rightScoutingRequired: boolean
  leftColor: string
  rightColor: string
}) {
  const { t } = useTranslation()
  const sides = [
    { color: leftColor, scoutingRequired: leftScoutingRequired, traits: leftScoutingRequired ? [] : decodePlayerTraits(leftTraits) },
    { color: rightColor, scoutingRequired: rightScoutingRequired, traits: rightScoutingRequired ? [] : decodePlayerTraits(rightTraits) },
  ]
  return (
    <div className="mt-auto grid h-16 grid-cols-2 border-t pt-2" aria-label={t("playerProfile.playerTraits")}>
      {sides.map((side, index) => (
        <div
          key={index}
          className={`scrollbar-hidden overflow-y-auto overscroll-contain px-1 text-[10px] leading-4 ${index === 1 ? "border-l" : ""} border-border/70`}
          style={{ color: side.color }}
        >
          {side.traits.length > 0 ? (
            <ul>
              {side.traits.map((key) => <li key={key} className="break-words">• {t(`playerProfile.traits.${key}`)}</li>)}
            </ul>
          ) : t(side.scoutingRequired ? "playerProfile.scoutingRequired" : "playerProfile.noPlayerTraits")}
        </div>
      ))}
    </div>
  )
}

function PlayerComparisonRadar({
  leftPlayer,
  rightPlayer,
  showRanges,
  isGoalkeeper,
  leftColor,
  rightColor,
}: {
  leftPlayer: MatchPlayer
  rightPlayer: MatchPlayer
  showRanges: boolean
  isGoalkeeper: boolean
  leftColor: string
  rightColor: string
}) {
  const { t } = useTranslation()
  const leftAxes = playerRadarAxes(leftPlayer, isGoalkeeper, showRanges)
  const rightAxes = playerRadarAxes(rightPlayer, isGoalkeeper, showRanges)
  const centerX = 105
  const centerY = 91
  const radius = 55
  const labelRadius = 76
  const point = (index: number, distance: number) => {
    const angle = -Math.PI / 2 + index * Math.PI / 4
    return { x: centerX + Math.cos(angle) * distance, y: centerY + Math.sin(angle) * distance }
  }
  const polygon = (distance: number) => leftAxes
    .map((_, index) => point(index, distance))
    .map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ")
  const valuePolygon = (axes: RadarAxis[]) => axes
    .map((axis, index) => point(index, radius * Math.min(20, Math.max(0, axis.value)) / 20))
    .map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ")

  return (
    <div className="mt-auto border-t pt-2">
      <svg viewBox="0 0 210 182" className="mx-auto block w-full max-w-[13rem] overflow-visible" role="img" aria-label={t("playerProfile.radarLabel")}>
        {[0.25, 0.5, 0.75, 1].map((level) => (
          <polygon key={level} points={polygon(radius * level)} fill="none" className="stroke-border" strokeWidth={level === 1 ? 1.1 : 0.65} />
        ))}
        {leftAxes.map((axis, index) => {
          const edge = point(index, radius)
          const label = point(index, labelRadius)
          const horizontal = Math.cos(-Math.PI / 2 + index * Math.PI / 4)
          const anchor = horizontal > 0.25 ? "start" : horizontal < -0.25 ? "end" : "middle"
          return (
            <g key={axis.label}>
              <line x1={centerX} y1={centerY} x2={edge.x} y2={edge.y} className="stroke-border" strokeWidth="0.65" />
              <text x={label.x} y={label.y - 5} textAnchor={anchor} dominantBaseline="middle" className="fill-muted-foreground text-[10px] font-medium">
                {t(`playerProfile.radarAxes.${axis.label}`)}
              </text>
              <text x={label.x - 2} y={label.y + 7} textAnchor="end" dominantBaseline="middle" className="text-[10px] font-bold" style={{ fill: leftColor }}>
                {radarLabel(axis)}
              </text>
              <text x={label.x + 2} y={label.y + 7} textAnchor="start" dominantBaseline="middle" className="text-[10px] font-bold" style={{ fill: rightColor }}>
                {radarLabel(rightAxes[index])}
              </text>
            </g>
          )
        })}
        {showRanges && <RadarUpperLayers series={[{ axes: leftAxes, color: leftColor }, { axes: rightAxes, color: rightColor }]} point={point} radius={radius} />}
        <polygon points={valuePolygon(leftAxes)} fill={leftColor} fillOpacity="0.12" stroke={leftColor} strokeWidth="2" strokeLinejoin="round" />
        <polygon points={valuePolygon(rightAxes)} fill={rightColor} fillOpacity="0.12" stroke={rightColor} strokeWidth="2" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

type AttributeColumn = {
  title: "goalkeeping" | "technical" | "mental" | "physical"
  names: string[]
}

const outfieldTechnicalOrder = [
  "Passing", "Crossing", "Marking", "Technique", "Dribbling", "Tackling", "Finishing", "First Touch", "Heading", "Long Shots",
  "Penalty Taking", "Corners", "Long Throws", "Free Kicks",
]

const goalkeeperOrder = [
  "Rushing Out", "Passing", "Kicking", "Reflexes", "Command Of Area", "Punching", "Handling", "Throwing", "First Touch",
  "One On Ones", "Eccentricity", "Communication", "Aerial Reach",
]

const mentalOrder = [
  "Flair", "Positioning", "Work Rate", "Concentration", "Decisions", "Leadership", "Aggression", "Vision", "Teamwork",
  "Off The Ball", "Determination", "Bravery", "Anticipation", "Composure",
]

const physicalOrder = [
  "Acceleration", "Jumping Reach", "Agility", "Stamina", "Balance", "Strength", "Pace", "Natural Fitness",
]

const attributeOrders = {
  "zh-CN": {
    technical: outfieldTechnicalOrder,
    goalkeeping: goalkeeperOrder,
    mental: mentalOrder,
    physical: physicalOrder,
  },
  en: {
    technical: [
      "Crossing", "Dribbling", "Finishing", "First Touch", "Heading", "Long Shots",
      "Marking", "Passing", "Tackling", "Technique", "Corners", "Free Kicks",
      "Long Throws", "Penalty Taking",
    ],
    mental: [
      "Aggression", "Anticipation", "Bravery", "Composure", "Concentration", "Decisions",
      "Determination", "Flair", "Leadership", "Off The Ball", "Positioning", "Teamwork",
      "Vision", "Work Rate",
    ],
    physical: [
      "Acceleration", "Agility", "Balance", "Jumping Reach", "Natural Fitness", "Pace",
      "Stamina", "Strength",
    ],
    goalkeeping: [
      "Aerial Reach", "Command Of Area", "Communication", "Eccentricity", "First Touch", "Handling",
      "Kicking", "One On Ones", "Passing", "Punching", "Reflexes", "Rushing Out",
      "Throwing",
    ],
  },
  tr: {
    technical: [
      "Finishing", "Dribbling", "First Touch", "Heading", "Marking", "Crossing",
      "Passing", "Technique", "Tackling", "Long Shots", "Corners", "Penalty Taking",
      "Free Kicks", "Long Throws",
    ],
    mental: [
      "Aggression", "Bravery", "Work Rate", "Decisions", "Determination", "Concentration",
      "Leadership", "Anticipation", "Flair", "Positioning", "Composure", "Teamwork",
      "Off The Ball", "Vision",
    ],
    physical: [
      "Agility", "Stamina", "Balance", "Strength", "Jumping Reach", "Pace",
      "Acceleration", "Natural Fitness",
    ],
    goalkeeping: [
      "Rushing Out", "One On Ones", "Command Of Area", "Kicking", "Eccentricity", "Handling",
      "Throwing", "Aerial Reach", "Communication", "First Touch", "Passing", "Reflexes",
      "Punching",
    ],
  },
}

function buildAttributeColumns(isGoalkeeper: boolean, language: string): AttributeColumn[] {
  const firstColumn = isGoalkeeper ? "goalkeeping" : "technical"
  const order = attributeOrders[language === "tr" || language === "zh-CN" ? language : "en"]
  return [
    { title: firstColumn, names: order[firstColumn] },
    { title: "mental", names: order.mental },
    { title: "physical", names: order.physical },
  ]
}

const scoutableAttributeNames = [...new Set([...outfieldTechnicalOrder, ...goalkeeperOrder, ...mentalOrder, ...physicalOrder])]

function traitsScouted(player: MatchPlayer) {
  return scoutableAttributeNames.filter((name) => {
    const bounds = visiblePlayerAttribute(player, name, "game")
    return bounds?.min == null || bounds.min !== bounds.max
  }).length <= 3
}

function playerRadarAxes(player: MatchPlayer, isGoalkeeper: boolean, showRanges: boolean): RadarAxis[] {
  if (!showRanges) return buildRadarAxes((name) => displayAttributeValue(findAttributeValue(player.attributes, name)), isGoalkeeper)
  const bounds = (name: string) => scoutingBounds(visiblePlayerAttribute(player, name, "game"))
  const lower = buildRadarAxes((name) => bounds(name).min, isGoalkeeper)
  const upper = buildRadarAxes((name) => bounds(name).max, isGoalkeeper)
  return lower.map((axis, index) => ({ ...axis, upper: upper[index].value }))
}

function radarLabel(axis: RadarAxis) {
  return formatAttributeBounds({ min: Math.round(axis.value), max: Math.round(axis.upper ?? axis.value) })
}

function RadarUpperLayers({ series, point, radius }: {
  series: { axes: RadarAxis[]; color: string }[]
  point: (index: number, distance: number) => { x: number; y: number }
  radius: number
}) {
  return series.map(({ axes, color }, seriesIndex) => {
    const vertices = axes.map((axis, index) => point(index, radius * (axis.upper ?? axis.value) / 20))
    return (
      <g key={seriesIndex} opacity="0.4">
        <polygon points={vertices.map(({ x, y }) => [x, y].join(",")).join(" ")} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        {vertices.map(({ x, y }, index) => <circle key={axes[index].label} cx={x} cy={y} r="2" fill={color} />)}
      </g>
    )
  })
}

type RadarAxis = { label: string; value: number; upper?: number }

function PlayerAttributeRadar({
  player,
  showRanges,
  isGoalkeeper,
  color,
}: {
  player: MatchPlayer
  showRanges: boolean
  isGoalkeeper: boolean
  color: string
}) {
  const { t } = useTranslation()
  const axes = playerRadarAxes(player, isGoalkeeper, showRanges)
  const centerX = 105
  const centerY = 91
  const radius = 55
  const labelRadius = 76
  const point = (index: number, distance: number) => {
    const angle = -Math.PI / 2 + index * Math.PI / 4
    return {
      x: centerX + Math.cos(angle) * distance,
      y: centerY + Math.sin(angle) * distance,
    }
  }
  const polygon = (distance: number) => axes
    .map((_, index) => point(index, distance))
    .map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ")
  const valuePolygon = axes
    .map((axis, index) => point(index, radius * Math.min(20, Math.max(0, axis.value)) / 20))
    .map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ")

  return (
    <div className="mt-auto border-t pt-2">
      <svg
        viewBox="0 0 210 182"
        className="mx-auto block w-full max-w-[13rem] overflow-visible"
        role="img"
        aria-label={t("playerProfile.radarLabel")}
      >
        {[0.25, 0.5, 0.75, 1].map((level) => (
          <polygon
            key={level}
            points={polygon(radius * level)}
            fill="none"
            className="stroke-border"
            strokeWidth={level === 1 ? 1.1 : 0.65}
          />
        ))}
        {axes.map((axis, index) => {
          const edge = point(index, radius)
          const label = point(index, labelRadius)
          const horizontal = Math.cos(-Math.PI / 2 + index * Math.PI / 4)
          return (
            <g key={axis.label}>
              <line x1={centerX} y1={centerY} x2={edge.x} y2={edge.y} className="stroke-border" strokeWidth="0.65" />
              <text
                x={label.x}
                y={label.y}
                textAnchor={horizontal > 0.25 ? "start" : horizontal < -0.25 ? "end" : "middle"}
                dominantBaseline="middle"
                className="fill-muted-foreground text-[11px] font-medium"
              >
                <tspan x={label.x} dy="-5">{t(`playerProfile.radarAxes.${axis.label}`)}</tspan>
                <tspan x={label.x} dy="12" className="font-bold" style={{ fill: color }}>{radarLabel(axis)}</tspan>
              </text>
            </g>
          )
        })}
        {showRanges && <RadarUpperLayers series={[{ axes, color }]} point={point} radius={radius} />}
        <polygon points={valuePolygon} fill={color} fillOpacity="0.2" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        {axes.map((axis, index) => {
          const vertex = point(index, radius * Math.min(20, Math.max(0, axis.value)) / 20)
          return <circle key={axis.label} cx={vertex.x} cy={vertex.y} r="2" fill={color} />
        })}
      </svg>
    </div>
  )
}

function buildRadarAxes(
  attribute: (name: string) => number,
  isGoalkeeper: boolean,
): RadarAxis[] {
  const score = (parts: Array<[string, number]>) => parts.reduce(
    (total, [name, weight]) => total + attribute(name) * weight,
    0,
  ) / parts.reduce((total, [, weight]) => total + weight, 0)

  const shared = {
    physical: score([["Strength", 1], ["Stamina", 1], ["Balance", 1], ["Agility", 1]]),
    speed: score([["Acceleration", 1], ["Pace", 1]]),
    mental: score([
      ["Determination", 1], ["Decisions", 1], ["Anticipation", 1],
      ["Teamwork", 1], ["Bravery", 1], ["Concentration", 1],
    ]),
  }

  if (isGoalkeeper) {
    return [
      { label: "shotStopping", value: score([["Reflexes", 1], ["One On Ones", 1]]) },
      { label: "physical", value: shared.physical },
      { label: "speed", value: shared.speed },
      { label: "mental", value: shared.mental },
      { label: "communication", value: score([["Communication", 1], ["Command Of Area", 1]]) },
      { label: "eccentricity", value: score([["Eccentricity", 1]]) },
      { label: "aerial", value: score([["Aerial Reach", 1], ["Handling", 1]]) },
      { label: "distribution", value: score([["Kicking", 1], ["Throwing", 1]]) },
    ]
  }

  return [
    { label: "defending", value: score([["Tackling", 0.5], ["Marking", 0.25], ["Positioning", 0.25]]) },
    { label: "physical", value: shared.physical },
    { label: "speed", value: shared.speed },
    { label: "vision", value: score([["Passing", 0.34], ["Vision", 0.33], ["Flair", 0.33]]) },
    { label: "attacking", value: score([["Finishing", 0.34], ["Off The Ball", 0.33], ["Composure", 0.33]]) },
    { label: "technique", value: score([["Technique", 0.34], ["First Touch", 0.33], ["Dribbling", 0.33]]) },
    { label: "aerial", value: score([["Heading", 0.5], ["Jumping Reach", 0.5]]) },
    { label: "mental", value: shared.mental },
  ]
}

type PlayerDataScope = "match" | keyof PlayerSeasonStats
type SortDirection = "asc" | "desc"
type PlayerSort =
  | { kind: "initial" }
  | { kind: "number"; direction: SortDirection }
  | { kind: "metric"; metricId: string; direction: SortDirection }

const playerDataScopes: PlayerDataScope[] = [
  "match",
  "league",
  "cup",
  "clubTotal",
  "international",
  "internationalTotal",
  "friendly",
  "otherCompetition",
  "unknown",
]

function playerSeasonStatsSlot(player: MatchPlayer, scope: PlayerDataScope) {
  return scope === "match" ? undefined : player.profile?.seasonStats?.[scope]
}

function playerMetricValue(player: MatchPlayer, field: PlayerMetric, scope: PlayerDataScope, possessions?: PossessionSnapshot, packing?: PackingSnapshot, xt?: XtSnapshot) {
  if (scope === "match") return field.value(player, possessions, packing, xt)
  const stats = playerSeasonStatsSlot(player, scope)
  return stats && field.seasonValue ? field.seasonValue(stats, player) : undefined
}

function TeamStatsDrawer({
  open,
  title,
  players,
  pressureStats,
  allPlayers,
  possessions,
  side,
  teamColor,
  rect,
  keyStatSelection,
  onKeyStatSelectionChange,
  keyStatOrder,
  onKeyStatOrderChange,
  onClose,
}: KeyStatPreferencesProps & {
  open: boolean
  title: string
  players: MatchPlayer[]
  pressureStats?: PressureStats
  allPlayers: MatchPlayer[]
  possessions?: PossessionSnapshot
  side: TeamSide
  teamColor: string
  rect: DOMRect
  onClose: () => void
}) {
  const { t } = useTranslation()
  const packing = useContext(PackingContext)
  const xt = useContext(XtContext)
  const [activeGroup, setActiveGroup] = useStoredPreference<StatGroupId | "derived">(
    "squad.group",
    "key",
    (value) => value === "chains" || value === "packing" || value === "xt"
      ? "derived"
      : parseChoice(value, [...playerStatGroups.map((group) => group.id), "derived"], "key"),
  )
  const [dataScope, setDataScope] = useStoredChoice<PlayerDataScope>(
    "squad.scope",
    "match",
    playerDataScopes,
  )
  const [sort, setSort] = useState<PlayerSort>({ kind: "initial" })
  const [isEditingColumns, setIsEditingColumns] = useState(false)
  const columnEditorTriggerId = useId()
  const width = Math.min(window.innerWidth - 24, 1680)
  const availableStatFields = new Set(playerStatColumns
    .filter((field) => allPlayers.some((player) => playerMetricValue(player, field, dataScope, possessions, packing, xt) != null))
    .map((field) => field.id))
  const groups = playerStatGroups.filter((item) => item.id === "key" || item.fields.some((field) => availableStatFields.has(field.id)))
  const group = groups.find((item) => item.id === activeGroup) ?? playerStatGroups[0]
  const isDerivedGroup = dataScope === "match" && activeGroup === "derived"
  const isKeyGroup = !isDerivedGroup && group.id === "key"
  const pressureFields = useMemo<PlayerMetric[]>(() => {
    const pressurePlayers = typeof pressureStats === "object" ? pressureStats.players : undefined
    return pressureStatMetrics.map((metric) => ({
      id: metric.id,
      derived: true,
      value: (player) => {
        const row = pressurePlayers?.get(player.id)
        return row ? metric.value(row) : 0
      },
      format: metric.format,
    }))
  }, [pressureStats])
  const availableFields = dataScope === "match"
    ? new Set([...availableStatFields, ...pressureFields.map((field) => field.id)])
    : availableStatFields
  const fields = isDerivedGroup
    ? [...pressureFields, ...possessionStatMetrics, ...packingStatMetrics, ...xtStatMetrics]
    : isKeyGroup
      ? (dataScope === "match" ? [...keyStatColumns, ...pressureFields] : keyStatColumns.filter((field) => !field.chainMetric && !field.packingMetric && !field.derived))
        .filter((field) => keyStatSelection[field.id])
        .sort((left, right) => keyStatOrder.indexOf(left.id) - keyStatOrder.indexOf(right.id))
      : group.fields.filter((field) => availableFields.has(field.id))
  const groupTabs = groups.map<{ id: string; label: string; content: null; icon?: React.ReactNode }>((item) => ({
    id: item.id,
    label: t(`playerData.groups.${item.id}`),
    content: null,
  }))
  if (dataScope === "match") {
    groupTabs.push({
      id: "derived",
      label: t("derivedStats.title"),
      content: null,
      icon: <BrandIcon className="size-3 text-primary" />,
    })
  }
  const sortMetricId = sort.kind === "metric" ? sort.metricId : undefined
  const sortMetric = sortMetricId && availableFields.has(sortMetricId)
    ? fields.find((field) => field.id === sortMetricId)
    : undefined
  const activeSort: PlayerSort = sort.kind === "metric" && !sortMetric ? { kind: "initial" } : sort
  const sortedPlayers = (() => {
    if (activeSort.kind === "initial") return players
    const direction = activeSort.direction === "desc" ? -1 : 1
    return players
      .map((player, index) => ({ player, index }))
      .sort((left, right) => {
        const leftValue = activeSort.kind === "number"
          ? left.player.shirtNumber
          : sortMetric ? playerMetricValue(left.player, sortMetric, dataScope, possessions, packing, xt) : undefined
        const rightValue = activeSort.kind === "number"
          ? right.player.shirtNumber
          : sortMetric ? playerMetricValue(right.player, sortMetric, dataScope, possessions, packing, xt) : undefined
        if (leftValue == null && rightValue == null) return left.index - right.index
        if (leftValue == null) return 1
        if (rightValue == null) return -1
        return leftValue === rightValue ? left.index - right.index : (leftValue - rightValue) * direction
      })
      .map(({ player }) => player)
  })()

  const selectGroup = (value: string | number) => {
    if (value === "derived" && dataScope === "match") {
      setActiveGroup(value)
    } else {
      const nextGroup = playerStatGroups.find((item) => item.id === value)
      if (!nextGroup) return
      setActiveGroup(nextGroup.id)
    }
    setIsEditingColumns(false)
    setSort({ kind: "initial" })
  }

  const selectDataScope = (value: string) => {
    if (!playerDataScopes.includes(value as PlayerDataScope)) return
    setDataScope(value as PlayerDataScope)
    setIsEditingColumns(false)
    setSort({ kind: "initial" })
  }

  const toggleSort = (metricId: string) => {
    setSort((current) => current.kind === "metric" && current.metricId === metricId
      ? { kind: "metric", metricId, direction: current.direction === "desc" ? "asc" : "desc" }
      : { kind: "metric", metricId, direction: fields.find((field) => field.id === metricId)?.lowerIsBetter ? "asc" : "desc" })
  }

  const changeKeyStatSelection = (metricId: string, checked: boolean) => {
    onKeyStatSelectionChange((current) => ({ ...current, [metricId]: checked }))
    if (!checked && sortMetricId === metricId) setSort({ kind: "initial" })
  }

  const resetKeyStatSelection = () => {
    onKeyStatSelectionChange(defaultKeyStatSelection)
    onKeyStatOrderChange(defaultKeyStatOrder)
    if (sortMetricId && !defaultKeyStatSelection[sortMetricId]) setSort({ kind: "initial" })
  }

  const moveKeyStatColumn = (sourceId: string, targetId: string) => {
    onKeyStatOrderChange((current) => {
      const from = current.indexOf(sourceId)
      const to = current.indexOf(targetId)
      if (from === -1 || to === -1 || from === to) return current

      const next = [...current]
      next.splice(from, 1)
      next.splice(to, 0, sourceId)
      return next
    })
  }

  const toggleNumberSort = () => {
    setSort((current) => current.kind === "number"
      ? { kind: "number", direction: current.direction === "asc" ? "desc" : "asc" }
      : { kind: "number", direction: "asc" })
  }

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) return
        setIsEditingColumns(false)
        onClose()
      }}
      swipeDirection={side === "home" ? "left" : "right"}
    >
      <DrawerContent
        data-tour="player-data-drawer"
        className="scrollbar-hidden !bottom-auto !m-0 gap-0 overflow-hidden !rounded-lg border-0 bg-card py-0 text-card-foreground shadow-none ring-1 ring-foreground/10 [--drawer-inset:0px]"
        style={{
          top: rect.top,
          width,
          height: rect.height,
          maxWidth: "calc(100vw - 24px)",
          "--drawer-content-width": `${width}px`,
        } as React.CSSProperties}
      >
        <DrawerHeader className="relative flex-row items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <DrawerTitle className="truncate text-base font-semibold" style={{ color: teamColor }}>{title}</DrawerTitle>
            <div className="flex min-w-0 items-center gap-3">
              <DrawerDescription className="flex shrink-0 items-center gap-x-3 whitespace-nowrap">
                <span>{t("playerData.summary", { count: players.length })}</span>
                <span className="metric-team-best inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-status-positive" />{t("playerData.teamBest")}</span>
                <span className="metric-match-best inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-important-event" />{t("playerData.matchBest")}</span>
              </DrawerDescription>
              <div className="scrollbar-hidden min-w-0 flex-1 overflow-x-auto">
                <NativeTabs
                  items={playerDataScopes.map((scope) => ({ id: scope, label: t(`playerData.scopes.${scope}`), content: null }))}
                  renderContent={false}
                  value={dataScope}
                  onValueChange={selectDataScope}
                  className="w-max max-w-none"
                  listClassName="h-6 w-max"
                  triggerClassName="h-5 px-2 py-0 text-[10px] whitespace-nowrap"
                />
              </div>
            </div>
          </div>
          <DrawerClose render={<Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t("common.close")} />}>
            <span className="text-lg leading-none">×</span>
          </DrawerClose>
        </DrawerHeader>

        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
          <div className="scrollbar-hidden min-w-0 overflow-x-auto">
            <NativeTabs
              items={groupTabs}
              renderContent={false}
              value={isDerivedGroup ? "derived" : group.id}
              onValueChange={selectGroup}
              className="w-max max-w-none"
              listClassName="h-6 w-max min-w-full"
              triggerClassName="h-5 px-2 py-0 text-[10px]"
            />
          </div>
          {isKeyGroup && (
            <Popover
              open={open && isEditingColumns}
              onOpenChange={setIsEditingColumns}
              triggerId={columnEditorTriggerId}
            >
              <PopoverTrigger
                id={columnEditorTriggerId}
                render={<Button type="button" variant="outline" size="sm" />}
              >
                <HugeiconsIcon icon={SlidersHorizontalIcon} aria-hidden="true" />
                {t("playerData.editColumns")}
              </PopoverTrigger>
              <PlayerStatColumnEditor
                selection={keyStatSelection}
                includeDerived={dataScope === "match"}
                onChange={changeKeyStatSelection}
                onReset={resetKeyStatSelection}
              />
            </Popover>
          )}
        </div>

        <div className="scrollbar-hidden min-h-0 flex-1 overflow-auto">
          <PlayerStatsTable
            players={sortedPlayers}
            allPlayers={allPlayers}
            possessions={possessions}
            packing={packing}
            xt={xt}
            fields={fields}
            availableFields={availableFields}
            scope={dataScope}
            sort={activeSort}
            teamColor={teamColor}
            derived={isDerivedGroup}
            onMoveColumn={isKeyGroup ? moveKeyStatColumn : undefined}
            onResetSort={() => setSort({ kind: "initial" })}
            onNumberSort={toggleNumberSort}
            onMetricSort={toggleSort}
          />
          {availableFields.size === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">{t("playerData.noStats")}</p>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  )
}

function PlayerStatsTable({
  players,
  allPlayers,
  possessions,
  packing,
  xt,
  fields,
  availableFields,
  scope,
  sort,
  teamColor,
  derived,
  onMoveColumn,
  onResetSort,
  onNumberSort,
  onMetricSort,
}: {
  players: MatchPlayer[]
  allPlayers: MatchPlayer[]
  possessions?: PossessionSnapshot
  packing?: PackingSnapshot
  xt?: XtSnapshot
  fields: PlayerMetric[]
  availableFields: ReadonlySet<string>
  scope: PlayerDataScope
  sort: PlayerSort
  teamColor: string
  derived: boolean
  onMoveColumn?: (sourceId: string, targetId: string) => void
  onResetSort: () => void
  onNumberSort: () => void
  onMetricSort: (metricId: string) => void
}) {
  const { t } = useTranslation()
  const [draggedColumn, setDraggedColumn] = useState<string>()
  const [dropTarget, setDropTarget] = useState<string>()
  const clearColumnDrag = () => {
    setDraggedColumn(undefined)
    setDropTarget(undefined)
  }
  const maxima = useMemo(() => {
    const team = new Map<string, number>()
    const match = new Map<string, number>()
    for (const field of fields) {
      if (field.statusIcon) continue
      team.set(field.id, maxMetricValue(players, field, scope, possessions, packing, xt))
      match.set(field.id, maxMetricValue(allPlayers, field, scope, possessions, packing, xt))
    }
    return { team, match }
  }, [allPlayers, fields, players, scope, possessions, packing, xt])

  const header = (
    <thead className="sticky top-0 z-30 bg-card shadow-sm">
      <tr>
        <th className="sticky left-0 z-40 overflow-hidden border-b border-r bg-card p-0 text-center">
          <SortHeaderButton
            label={t("common.number")}
            active={sort.kind === "number"}
            direction={sort.kind === "number" ? sort.direction : undefined}
            onClick={onNumberSort}
          />
        </th>
        <th className="sticky left-11 z-40 overflow-hidden border-b border-r bg-card p-0 text-left">
          <SortHeaderButton label={t("common.player")} active={sort.kind === "initial"} align="left" onClick={onResetSort} />
        </th>
        <th className="sticky left-[172px] z-40 overflow-hidden border-b border-r bg-card px-1.5 py-2 text-center">{t("common.position")}</th>
        {fields.map((field, index) => {
          const active = sort.kind === "metric" && sort.metricId === field.id
          const disabled = !availableFields.has(field.id)
          const label = t(field.derived ? `derivedStats.metrics.${field.id}` : `playerData.metrics.${field.id}`)
          return (
            <th
              key={field.id}
              className={`overflow-hidden border-b border-r bg-card p-0 text-center ${disabled ? "bg-muted/40" : ""} ${dropTarget === field.id ? "ring-1 ring-primary ring-inset" : ""}`}
              onDragOver={onMoveColumn && ((event) => {
                if (!draggedColumn || draggedColumn === field.id) return
                event.preventDefault()
                event.dataTransfer.dropEffect = "move"
                setDropTarget(field.id)
              })}
              onDrop={onMoveColumn && ((event) => {
                if (!draggedColumn) return
                event.preventDefault()
                onMoveColumn(draggedColumn, field.id)
                clearColumnDrag()
              })}
            >
              <div className="flex items-stretch">
                {onMoveColumn && (
                  <HoverCardHint content={t("playerData.moveColumnHint")}>
                    <button
                      type="button"
                      draggable
                      aria-label={t("playerData.moveColumn", { column: label })}
                      aria-keyshortcuts="ArrowLeft ArrowRight"
                      className="flex w-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring active:cursor-grabbing"
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move"
                        event.dataTransfer.setData("text/plain", field.id)
                        setDraggedColumn(field.id)
                      }}
                      onDragEnd={clearColumnDrag}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
                        const target = fields[index + (event.key === "ArrowLeft" ? -1 : 1)]
                        if (!target) return
                        event.preventDefault()
                        onMoveColumn(field.id, target.id)
                        event.currentTarget.focus()
                      }}
                    >
                      <HugeiconsIcon icon={GripVerticalIcon} className="pointer-events-none size-3" aria-hidden="true" />
                    </button>
                  </HoverCardHint>
                )}
                <div className="grid min-w-0 flex-1">
                  <HoverCardHint
                    side={field.packingMetric || field.chainMetric ? "top" : "bottom"}
                    content={field.chainMetric ? t(`playerData.chains.${field.chainMetric}`) : field.packingMetric ? t(`playerData.packing.${field.packingMetric}`) : label}
                  >
                    <SortHeaderButton
                      label={t(field.derived ? `derivedStats.headers.${field.id}` : `playerData.headers.${field.id}`)}
                      accessibleLabel={label}
                      active={active}
                      direction={active ? sort.direction : undefined}
                      disabled={disabled}
                      compact={Boolean(onMoveColumn)}
                      onClick={() => onMetricSort(field.id)}
                    />
                  </HoverCardHint>
                </div>
              </div>
            </th>
          )
        })}
      </tr>
    </thead>
  )

  const metricColumnWidth = derived ? 128 : onMoveColumn ? 96 : 84
  const widthOf = (field: PlayerMetric) => {
    if (field.packingMetric) return onMoveColumn ? 148 : 128
    if (!field.chainMetric) return metricColumnWidth
    if (field.id === "chainsInvolved") return metricColumnWidth
    const wide = field.id === "openPlayXgBuildup" || field.id === "chainShotRate"
    return (wide ? 124 : 108) + (onMoveColumn ? 20 : 0)
  }
  const tableWidth = fields.reduce((sum, field) => sum + widthOf(field), 220)

  return (
    <table className="table-fixed border-separate border-spacing-0 text-xs" style={{ width: tableWidth, minWidth: tableWidth, maxWidth: tableWidth }}>
      <colgroup>
        <col style={{ width: 44 }} />
        <col style={{ width: 128 }} />
        <col style={{ width: 48 }} />
        {fields.map((field) => <col key={field.id} style={{ width: widthOf(field) }} />)}
      </colgroup>
      {header}
      <tbody>
        {players.map((player) => (
          <tr key={player.id} className={!player.isOnPitch ? "text-muted-foreground" : ""}>
            <td className="sticky left-0 z-20 overflow-hidden truncate border-b border-r bg-card px-1.5 py-2 text-center font-bold tabular-nums" style={{ color: teamColor }}>
              {player.shirtNumber ?? "-"}
            </td>
            <td className="sticky left-11 z-20 overflow-hidden border-b border-r bg-card px-2 py-2 font-medium">
              <div className="truncate leading-6">{player.name}</div>
            </td>
            <td className="sticky left-[172px] z-20 overflow-hidden truncate border-b border-r bg-card px-1.5 py-2 text-center">{playerStatPosition(player)}</td>
            {fields.map((field) => {
              const disabled = !availableFields.has(field.id)
              const value = disabled ? undefined : playerMetricValue(player, field, scope, possessions, packing, xt)
              const chainStats = value != null && field.chainXg
                ? possessions?.byPlayer.get(playerKey(player.team, player.id))
                : undefined
              const chainStatus = chainStats?.pending ? "pending" : chainStats?.provisional ? "active" : undefined
              const highlight = field.lowerIsBetter || field.statusIcon ? "" : metricHighlightClass(
                value,
                maxima.team.get(field.id),
                maxima.match.get(field.id),
              )
              return (
                <td key={field.id} className={`overflow-hidden truncate border-b border-r px-1.5 py-2 text-center font-medium tabular-nums ${disabled ? "bg-muted/35 text-muted-foreground/35" : highlight}`}>
                  {field.statusIcon ? (
                    <PlayerProfileStatusIcon status={field.statusIcon} value={value} className="size-4" />
                  ) : value == null ? "-" : field.format ? field.format(value) : String(Math.round(value))}
                  {chainStatus && (
                    <sup>
                      <span aria-hidden="true">{chainStatus === "pending" ? "…" : "*"}</span>
                      <span className="sr-only"> {t(`playerData.chains.${chainStatus}`)}</span>
                    </sup>
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function maxMetricValue(players: MatchPlayer[], field: PlayerMetric, scope: PlayerDataScope, possessions?: PossessionSnapshot, packing?: PackingSnapshot, xt?: XtSnapshot) {
  let maximum = 0
  for (const player of players) {
    const value = playerMetricValue(player, field, scope, possessions, packing, xt)
    if (value != null && Number.isFinite(value) && value > maximum) maximum = value
  }
  return maximum
}

function metricHighlightClass(value: number | undefined, teamMaximum?: number, matchMaximum?: number) {
  if (value == null || value <= 0) return ""
  if (matchMaximum != null && value === matchMaximum) {
    return "metric-match-best bg-important-event/15 text-important-event"
  }
  if (teamMaximum != null && value === teamMaximum) {
    return "metric-team-best bg-status-positive/12 text-status-positive"
  }
  return ""
}

function SortHeaderButton({
  label,
  accessibleLabel,
  active,
  direction,
  disabled = false,
  compact = false,
  align = "center",
  onClick,
}: {
  label: string
  accessibleLabel?: string
  active: boolean
  direction?: SortDirection
  disabled?: boolean
  compact?: boolean
  align?: "left" | "center"
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={accessibleLabel ?? label}
      className={`flex w-full min-w-0 items-center py-2 font-medium transition-colors enabled:hover:bg-muted/60 enabled:hover:text-foreground disabled:cursor-not-allowed disabled:text-muted-foreground/35 ${compact ? "gap-0.5 px-0.5" : "gap-1 px-2"} ${align === "left" ? "justify-start" : "justify-center"} ${active ? "text-foreground" : "text-muted-foreground"}`}
      onClick={onClick}
    >
      <span className="min-w-0 truncate">{label}</span>
      <span className={`shrink-0 text-[9px] ${disabled ? "opacity-0" : active ? "opacity-100" : "opacity-25"}`} aria-hidden="true">
        {direction === "asc" ? "▲" : direction === "desc" ? "▼" : "↕"}
      </span>
    </button>
  )
}

function PlayerStatusStrip({ statuses }: { statuses: PlayerStatus[] }) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [overflow, setOverflow] = useState(0)

  useEffect(() => {
    const viewport = viewportRef.current
    const track = trackRef.current
    if (!viewport || !track) return

    const measure = () => setOverflow(Math.max(0, track.scrollWidth - viewport.clientWidth))
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(track)
    measure()
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={viewportRef}
      className="squad-status-strip relative col-start-4 h-5 min-w-0 overflow-hidden"
      data-overflow={overflow > 0 ? "true" : "false"}
      style={{ "--squad-status-overflow": `${overflow}px` } as React.CSSProperties}
    >
      <div ref={trackRef} className="squad-status-strip-track absolute right-0 top-0 flex h-5 w-max items-center justify-end pr-0.5">
        {statuses.map((status, statusIndex) => (
          <HoverCard key={status.key}>
            <HoverCardTrigger
              render={
                <button
                  type="button"
                  className={`relative flex h-5 min-w-4 shrink-0 items-center justify-center outline-none transition-transform hover:z-10 hover:scale-110 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring ${statusIndex === 0 ? "" : "-ml-1.5"}`}
                  aria-label={status.label}
                />
              }
            >
              <span className="flex h-5 items-center justify-center">
                {Array.from({
                  length: status.icon === "goal" || status.icon === "own-goal" || status.icon === "assist"
                    ? Math.max(1, status.count ?? 1)
                    : 1,
                }).map((_, index) => (
                  <span key={index} className={`flex size-4 items-center justify-center ${index === 0 ? "" : "-ml-1.5"}`}>
                    <StatusGlyph status={status} />
                  </span>
                ))}
              </span>
            </HoverCardTrigger>
            <HoverCardContent
              side="top"
              sideOffset={6}
              className="w-auto max-w-72 whitespace-nowrap px-2.5 py-1.5 font-medium"
            >
              {status.label}
              {status.minutes?.length
                ? ` ${status.minutes.map((minute) => `${minute}'`).join("、")}`
                : ""}
            </HoverCardContent>
          </HoverCard>
        ))}
      </div>
    </div>
  )
}
