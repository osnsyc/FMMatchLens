import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react"
import { useTranslation } from "react-i18next"
import { useTheme } from "@/components/theme-provider"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  SquareLock01Icon,
  UserIcon,
  FootballPitchIcon,
  TShirtIcon,
} from "@hugeicons/core-free-icons"
import { CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PitchMarkings } from "@/components/pitch/PitchMarkings"
import { FootAbilityPair } from "@/components/FootAbility"
import { PlayerShirt } from "@/components/PlayerShirt"
import type { MatchKit } from "@/lib/kitRendering"
import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from "@/components/ui/hover-card"
import { IconHint } from "@/components/ui/icon-hint"
import {
  InstructionGrid,
  TacticalInstructionCard,
  TacticalIcon,
} from "./TacticalInstructions"
import { tacticalPitchPoints } from "./formationDecoder"
import {
  focusPlayerPosition,
  focusFormationPositions,
  focusInstructionGrid,
  focusTeamInstructions,
  focusPlayerInstructions,
  focusTacticalTweaks,
  oppositionAgainstPlayer,
  oppositionDimensions,
  oppositionOption,
  type FocusConfiguration,
  type FocusInstruction,
  type FocusPhase,
} from "@/components/formation/focus"
import type {
  MatchPlayer,
  MatchSnapshot,
  PlayerTacticalAssignment,
  TeamSide,
} from "@/types/match"
import { useAppSettings } from "@/lib/appSettings"
import { decodeFormation } from "@/components/formation/tactics"
import "./formation-focus.css"

export function FormationFocus({
  match,
  kits,
  fallbackEntries,
}: {
  match: MatchSnapshot
  kits?: readonly (MatchKit | undefined)[]
  fallbackEntries?: Partial<
    Record<
      string,
      readonly { player: MatchPlayer; assignment: PlayerTacticalAssignment }[]
    >
  >
}) {
  const { t } = useTranslation()
  const { dataCompleteness } = useAppSettings()
  const [side, setSide] = useState<TeamSide>("home")
  const [playerId, setPlayerId] = useState<number | null>(null)
  const showInstructions = (teamSide: TeamSide) =>
    dataCompleteness === "all" ||
    match[teamSide].manager?.isHumanControlled === true
  const instructionsVisible = showInstructions(side)
  const team = match.tactics?.[side]
  const config = team?.processing
  const selected =
    playerId === null
      ? undefined
      : match.players.find(
          (p) => p.team === side && (p.id === playerId || p.uid === playerId)
        )
  const phases = ["inPossession", "outOfPossession"] as const
  const counts = phases.map((phase) => {
    if (!config) return 0
    if (!selected)
      return focusTeamInstructions(config, phase).filter(instructionVisible)
        .length
    const position = focusPlayerPosition(config, phase, selected.id)
    return position
      ? focusPlayerInstructions(position, phase).filter(instructionVisible).length
      : 0
  })
  const instructionPanes = useRef<HTMLDivElement>(null)
  const instructionLayout = useInstructionGridLayout(
    instructionPanes,
    phases.map((phase, index) => ({
      count: counts[index],
      maxColumns: phase === "inPossession" ? 7 : 3,
    })),
    instructionsVisible
  )
  return (
    <section
      className="formation-focus flex h-full min-h-0 flex-col overflow-hidden"
      data-formation-focus
      data-side={side}
      data-player-mode={!!selected}
    >
      <CardHeader className="shrink-0 grid-cols-[1fr_auto] items-center px-4 py-2">
        <CardTitle className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          {t("panels.formation")}
          {selected && (
            <Button size="xs" variant="ghost" onClick={() => setPlayerId(null)}>
              {t("teamTactics.exitPlayer")}
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <div className="formation-focus-rows">
        <div className="formation-focus-pitches">
          {(
            [
              { teamSide: "home", phase: "inPossession" },
              { teamSide: "home", phase: "outOfPossession" },
              { teamSide: "away", phase: "inPossession" },
              { teamSide: "away", phase: "outOfPossession" },
            ] as const
          ).map(({ teamSide, phase }) => (
            <FocusRow
              key={`${teamSide}-${phase}`}
              mode="pitch"
              hidden={!showInstructions(teamSide)}
              phase={phase}
              outfieldKit={kits?.[teamSide === "home" ? 0 : 2]}
              goalkeeperKit={kits?.[teamSide === "home" ? 1 : 3]}
              fallback={fallbackEntries?.[
                `${teamSide}-${phase === "inPossession" ? "ip" : "oop"}`
              ]?.map(({ player, assignment }) => ({
                playerId: player.id,
                position: assignment.position,
                positionMask: assignment.positionMask,
              }))}
              config={match.tactics?.[teamSide].processing ?? null}
              match={match}
              side={teamSide}
              selected={teamSide === side ? selected : undefined}
              onSelect={(id) => {
                setSide(teamSide)
                setPlayerId(id)
              }}
              onClear={() => {
                setSide(teamSide)
                setPlayerId(null)
              }}
            />
          ))}
        </div>
        <div className="formation-focus-commands">
          <TacticalSummary
            config={config ?? null}
            hidden={!instructionsVisible}
            color={match[side].color}
            teamName={match[side].name}
          />
          <div
            ref={instructionPanes}
            className="formation-focus-command-panes"
            style={instructionLayout?.paneStyle}
          >
            {phases.map((phase, index) => (
              <FocusRow
                key={phase}
                instructionGridStyle={instructionLayout?.gridStyles[index]}
                mode="instructions"
                hidden={!instructionsVisible}
                phase={phase}
                config={config ?? null}
                match={match}
                side={side}
                selected={selected}
                onSelect={setPlayerId}
                onClear={() => setPlayerId(null)}
              />
            ))}
            <TacticalTweaksPane
              hidden={!instructionsVisible}
              tweaks={
                instructionsVisible
                  ? focusTacticalTweaks(team, selected?.id)
                  : null
              }
            />
          </div>
        </div>
      </div>
    </section>
  )
}

function useInstructionGridLayout(
  ref: RefObject<HTMLDivElement | null>,
  panes: readonly { count: number; maxColumns?: number }[],
  visible: boolean
) {
  const [size, setSize] = useState<{
    width: number
    grids: { inset: number; height: number; gap: number }[]
  }>()
  useLayoutEffect(() => {
    const container = ref.current
    if (!visible || !container) return
    const grids = Array.from(
      container.querySelectorAll<HTMLElement>("[data-compact-instructions]")
    )
    const observer = new ResizeObserver(() => {
      const style = getComputedStyle(container)
      const width = Number.parseFloat(style.width)
      const gap = Number.parseFloat(style.columnGap)
      const next = {
        // Reserve a readable minimum for tweaks. Its track receives all spare space.
        width: width - grids.length * gap - Math.max(88, width * 0.18),
        grids: grids.map((grid) => {
          const { height, columnGap } = getComputedStyle(grid)
          const panel = getComputedStyle(grid.parentElement!)
          const inset = [
            panel.paddingLeft,
            panel.paddingRight,
            panel.borderLeftWidth,
            panel.borderRightWidth,
          ].reduce((sum, value) => sum + Number.parseFloat(value), 0)
          return {
            inset,
            height: Number.parseFloat(height),
            gap: Number.parseFloat(columnGap),
          }
        }),
      }
      setSize((previous) =>
        previous?.width === next.width &&
        previous.grids?.length === next.grids.length &&
        next.grids.every(
          (grid, i) =>
            grid.inset === previous.grids[i]?.inset &&
            grid.height === previous.grids[i]?.height &&
            grid.gap === previous.grids[i]?.gap
        )
          ? previous
          : next
      )
    })
    observer.observe(container)
    grids.forEach((grid) => observer.observe(grid))
    return () => observer.disconnect()
  }, [ref, visible])
  if (!visible || size?.grids?.length !== panes.length) return
  const layout = focusInstructionGrid(
    size.width,
    size.grids.map((grid, index) => ({ ...grid, ...panes[index] }))
  )
  if (!layout) return
  return {
    paneStyle: {
      gridTemplateColumns: `${layout.widths.map((width) => `${width}px`).join(" ")} minmax(0, 1fr)`,
    },
    gridStyles: layout.columns.map((columns): CSSProperties => ({
      gridTemplateColumns: `repeat(${columns}, ${layout.cardWidth}px)`,
      gridTemplateRows: `repeat(${layout.rows}, ${layout.cardHeight}px)`,
    })),
  }
}

function TacticalTweaksPane({
  hidden,
  tweaks,
}: {
  hidden: boolean
  tweaks: ReturnType<typeof focusTacticalTweaks>
}) {
  const { t } = useTranslation()
  return (
    <section
      className="formation-focus-tweaks"
      aria-label={t("teamTactics.tacticalTweaks")}
      data-tactical-tweaks
      data-instructions-hidden={hidden || undefined}
    >
      {hidden ? (
        <TacticalInstructionsLock />
      ) : tweaks?.length ? (
        <ul>
          {tweaks.map(({ id }, index) => (
            <li key={`${id}-${index}`}>
              {tacticalTweakIcons[id] && (
                <TacticalTweakIcon file={tacticalTweakIcons[id]} size={16} />
              )}
              <span>
                {t(`teamTactics.tweakNames.${id}`, {
                  defaultValue: t("teamTactics.value", { value: id }),
                })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t(tweaks ? "teamTactics.noTacticalTweaks" : "teamTactics.notRead")}</p>
      )}
    </section>
  )
}

function TacticalInstructionsLock() {
  const { t } = useTranslation()
  const label = t("settings.instructionsHidden")
  return (
    <HoverCard>
      <HoverCardTrigger
        render={<span tabIndex={0} className="inline-flex" aria-label={label} />}
      >
        <HugeiconsIcon icon={SquareLock01Icon} size={28} strokeWidth={1.5} />
      </HoverCardTrigger>
      <HoverCardContent side="top" className="w-auto max-w-72">
        {label}
      </HoverCardContent>
    </HoverCard>
  )
}

function TacticalSummary({
  config,
  hidden,
  color,
  teamName,
}: {
  config: FocusConfiguration | null
  hidden: boolean
  color?: string
  teamName: string
}) {
  const { t } = useTranslation()
  const style = config
    ? config.style.type === undefined
      ? t("teamTactics.unknown")
      : t(`teamTactics.styles.${config.style.type}`)
    : t("teamTactics.notRead")
  return (
    <section
      className="formation-focus-summary"
      style={
        { "--tactical-team-color": color ?? "var(--primary)" } as CSSProperties
      }
      data-tactical-summary
      aria-label={t("teamTactics.overall")}
    >
      <p className="formation-focus-summary-team" title={teamName}>
        {teamName}
      </p>
      {!hidden && (
        <dl>
          <div>
            <dt>{t("teamTactics.style")}</dt>
            <dd title={style}>{style}</dd>
          </div>
          <div>
            <dt>{t("teamTactics.mentality")}</dt>
            <dd>
              {config
                ? t(`teamTactics.mentalities.${config.mentality.value}`, {
                    defaultValue: t("teamTactics.unknown"),
                  })
                : t("teamTactics.notRead")}
            </dd>
          </div>
        </dl>
      )}
    </section>
  )
}

// Keep unresolved values available to diagnostics without rendering placeholder cards.
function instructionVisible(instruction: FocusInstruction) {
  return (
    instruction.id !== undefined &&
    instruction.level.selected >= 0 &&
    instruction.rawBit === undefined
  )
}

function FocusRow({
  mode,
  hidden = false,
  instructionGridStyle,
  outfieldKit,
  goalkeeperKit,
  fallback,
  phase,
  config,
  match,
  side,
  selected,
  onSelect,
  onClear,
}: {
  mode: "pitch" | "instructions"
  hidden?: boolean
  instructionGridStyle?: CSSProperties
  outfieldKit?: MatchKit
  goalkeeperKit?: MatchKit
  fallback?: readonly {
    playerId: number
    position: string
    positionMask: number
  }[]
  phase: FocusPhase
  config: FocusConfiguration | null
  match: MatchSnapshot
  side: TeamSide
  selected?: MatchPlayer
  onSelect: (id: number) => void
  onClear: () => void
}) {
  const { t } = useTranslation()
  const data = config?.[phase]
  const positions = focusFormationPositions(match, side, phase, fallback)
  const points = tacticalPitchPoints(positions.map((p) => p.positionMask))
  const formation =
    data?.formation ?? decodeFormation(positions.map((p) => p.positionMask))
  const selectedPosition =
    config && selected
      ? focusPlayerPosition(config, phase, selected.id)
      : undefined
  const personalNote =
    data?.personalOverrides === null
      ? t("teamTactics.personalUnavailable")
      : data?.personalOverrides.some((record) =>
            record.positions.some(
              (position) =>
                position.enabled &&
                position.raw.positionMask === selectedPosition?.raw.positionMask
            )
          )
        ? t("teamTactics.personalUnlinked")
        : undefined
  const players = match.players.filter((p) => p.team === side)
  const aspect =
    (match.pitchDimensions?.width ?? 68) /
    (match.pitchDimensions?.length ?? 105)
  const instructions = (
    mode === "instructions" && config
      ? selected
        ? selectedPosition
          ? focusPlayerInstructions(selectedPosition, phase)
          : []
        : focusTeamInstructions(config, phase)
      : []
  ).filter(instructionVisible)
  const readStatus =
    !config ||
    (selected &&
      (!selectedPosition || selectedPosition.explicit.status === "unavailable"))
      ? "notRead"
      : "none"
  return (
    <article
      className={
        mode === "pitch" ? "formation-focus-pitch" : "formation-focus-command"
      }
      data-phase={phase}
      data-side={side}
    >
      {mode === "pitch" && (
        <div className="formation-focus-pitch-pane">
          <div className="formation-focus-pitch-area" onClick={onClear}>
            <div
              className="formation-focus-field player-pitch"
              style={{ "--focus-pitch-aspect": aspect } as CSSProperties}
            >
              <div
                className="formation-focus-caption"
                title={t("teamTactics.formationDescription", {
                  team: match[side].name,
                  phase: t(`teamTactics.${phase}`),
                  formation: formation.matched
                    ? t(`teamTactics.formationNames.${formation.name}`)
                    : t("teamTactics.customFormation"),
                })}
              >
                <span>
                  {t(`teamTactics.${phase}`)}{" "}
                  {formation.matched
                    ? t(`teamTactics.formationNames.${formation.name}`)
                    : t("teamTactics.customFormation")}
                </span>
              </div>
              <PitchMarkings
                dimensions={match.pitchDimensions}
                orientation="vertical"
                lineClassName="text-[var(--pitch-line)]"
              />
              {positions.map((position, index) => {
                const point = points[index]
                if (!point) return null
                const assignedId = position.playerIds[0]
                const player =
                  assignedId === undefined
                    ? undefined
                    : players.find(
                        (p) => p.id === assignedId || p.uid === assignedId
                      )
                const label =
                  player?.name ?? t("teamTactics.slot", { slot: position.slot })
                const role =
                  player?.[phase]?.roleAbbreviation ?? position.position
                const kit =
                  (position.positionMask & 1) !== 0
                    ? goalkeeperKit
                    : outfieldKit
                const tweakIcons =
                  !hidden && player
                    ? focusTacticalTweaks(
                        match.tactics?.[side],
                        player.id
                      )?.flatMap(({ id }) => {
                        const file = tacticalTweakIcons[id]
                        return file
                          ? [{ file, label: t(`teamTactics.tweakNames.${id}`) }]
                          : []
                      })
                    : undefined
                return (
                  <button
                    type="button"
                    key={position.slot}
                    className="formation-focus-marker"
                    style={{
                      left: `${point.x}%`,
                      top: `${point.y}%`,
                    }}
                    aria-label={t("teamTactics.playerMarker", {
                      phase: t(`teamTactics.${phase}`),
                      player: label,
                      position: position.position,
                    })}
                    aria-pressed={!!player && selected?.id === player.id}
                    aria-description={
                      tweakIcons?.map(({ label }) => label).join(", ") ||
                      undefined
                    }
                    disabled={!player}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (player) onSelect(player.id)
                    }}
                  >
                    <FormationPlayerMarker
                      attributes={player?.attributes}
                      tweakIcons={tweakIcons}
                    >
                      <FormationPlayerShirt
                        kit={kit}
                        number={player?.shirtNumber}
                        shirtName={player?.shirtName}
                      />
                    </FormationPlayerMarker>
                    <span className="formation-focus-name">
                      <span>{role}</span>
                      <span className="opacity-40">|</span>
                      <span className="truncate">{label}</span>
                    </span>
                    <OppositionStrip
                      match={match}
                      side={side}
                      playerId={player?.id}
                    />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
      {mode === "instructions" &&
        (hidden ? (
          <div className="formation-focus-instructions" data-instructions-hidden>
            <TacticalInstructionsLock />
          </div>
        ) : (
          <div
            className="formation-focus-instructions"
            data-instruction-mode={selected ? "player" : "team"}
          >
            {selected && (
              <p className="formation-focus-note" title={personalNote}>
                {personalNote}
              </p>
            )}
            <InstructionGrid style={instructionGridStyle}>
              {instructions.map((instruction) => (
                <TacticalInstructionCard
                  key={instruction.key}
                  instruction={instruction}
                />
              ))}
              {!instructions.length && (
                <p className="self-center text-xs text-muted-foreground">
                  {t(`teamTactics.${readStatus}`)}
                </p>
              )}
            </InstructionGrid>
          </div>
        ))}
    </article>
  )
}

export function FormationPlayerShirt({
  kit,
  number,
  shirtName,
}: {
  kit?: MatchKit
  number?: number
  shirtName?: string
}) {
  return (
    <span className="formation-focus-shirt">
      {kit ? (
        <PlayerShirt
          kit={kit}
          number={number}
          shirtName={shirtName}
          className="size-7"
          numberClassName="text-[9px]"
        />
      ) : (
        <span className="formation-focus-shirt-fallback">
          <HugeiconsIcon icon={TShirtIcon} size={28} />
          <span>{number ?? ""}</span>
        </span>
      )}
    </span>
  )
}

function oppositionRow(
  match: MatchSnapshot,
  side: TeamSide,
  playerId?: number,
  available = true
) {
  return available && playerId !== undefined
    ? oppositionAgainstPlayer(match.tactics, side, playerId)
    : undefined
}

type OppositionRow = ReturnType<typeof oppositionRow>
function OppositionSource({ row }: { row: OppositionRow }) {
  const { t } = useTranslation()
  const source = row?.source ?? "unavailable"
  const label = t("teamTactics.describedValue", {
    label: t("teamTactics.opponentInstructions"),
    value: t(`teamTactics.${source === "unavailable" ? "notRead" : source}`),
  })
  return (
    <IconHint
      className="formation-opposition-source"
      label={label}
      data-opposition-source={source}
    >
      {source === "personal" || source === "position" ? (
        <HugeiconsIcon
          icon={source === "personal" ? UserIcon : FootballPitchIcon}
          data-active="true"
          size={10}
        />
      ) : (
        <span className="formation-opposition-unknown">
          {t(
            source === "default"
              ? "teamTactics.defaultIndicator"
              : "teamTactics.unknownIndicator"
          )}
        </span>
      )}
    </IconHint>
  )
}
function OppositionSetting({
  row,
  dimension,
}: {
  row: OppositionRow
  dimension: (typeof oppositionDimensions)[number]
}) {
  const { t } = useTranslation()
  const option =
    row && row.source !== "unavailable"
      ? oppositionOption(dimension, row[dimension])
      : undefined
  const label = t("teamTactics.describedValue", {
    label: t(`teamTactics.${dimension}`),
    value: option
      ? t(`teamTactics.oiStates.${option.state}`, {
          defaultValue: t("teamTactics.value", { value: option.value }),
        })
      : t("teamTactics.notRead"),
  })
  return (
    <IconHint
      className={`formation-opposition-setting formation-setting-${dimension}`}
      data-opposition-dimension={dimension}
      label={label}
    >
      {option?.icon ? (
        <TacticalIcon name={option.icon} />
      ) : (
        <span className="formation-opposition-unknown">
          {t("teamTactics.unknownIndicator")}
        </span>
      )}
    </IconHint>
  )
}

const tacticalTweakIcons: readonly (string | undefined)[] = [
  "00-TakeABreather.webp",
  "01-PlayOutTheBack.webp",
  "02-ThrowTheKitchenSink.webp",
  "03-LockItDown.webp",
  "04-GkUpForSetPieces.webp",
  "05-GoLong.webp",
  "06-PlayWithMoreUrgency.webp",
  "07-PlayWithMorePatience.webp",
  "08-GetPhysical.webp",
  "09-ExploitTheWidth.webp",
  "10-GoNarrower.webp",
  "11-Disrupt.webp",
  "12-PressLessAggressively.webp",
  "13-PressAggressively.webp",
  "14-KeepItSimple.webp",
  "15-MakeSomethingHappen.webp",
  "16-ExpressYourself.webp",
  "17-StickToThePlan.webp",
  "18-EngageYourOpponent.webp",
  "19-EaseOff.webp",
  "20-SwapWings.webp",
]

function TacticalTweakIcon({
  file,
  size,
}: {
  file: string
  size: number
}) {
  const { resolvedScheme } = useTheme()
  return (
    <img
      className="formation-focus-tweak-icon"
      src={`${import.meta.env.BASE_URL}tactical-tweak/${resolvedScheme}/${file}`}
      alt=""
      width={size}
      height={size}
      draggable={false}
    />
  )
}

function FormationPlayerMarker({
  attributes,
  tweakIcons,
  children,
}: {
  attributes?: MatchPlayer["attributes"]
  tweakIcons?: readonly { file: string; label: string }[]
  children: ReactNode
}) {
  return (
    <span className="formation-player-marker formation-player-marker-focus">
      <span className="formation-player-kit">{children}</span>
      <span className="formation-focus-marker-feet">
        {tweakIcons?.length ? (
          <span className="formation-focus-marker-tweaks">
            {tweakIcons.map(({ file }, index) => (
              <TacticalTweakIcon
                key={`${file}-${index}`}
                file={file}
                size={12}
              />
            ))}
          </span>
        ) : null}
        <FootAbilityPair attributes={attributes} />
      </span>
    </span>
  )
}

export function OppositionStrip({
  match,
  side,
  playerId,
  available = true,
  showSource = true,
}: {
  match: MatchSnapshot
  side: TeamSide
  playerId?: number
  available?: boolean
  showSource?: boolean
}) {
  const { dataCompleteness } = useAppSettings()
  const owner = side === "home" ? "away" : "home"
  const row = oppositionRow(match, side, playerId, available)
  if (
    dataCompleteness === "game" &&
    match[owner].manager?.isHumanControlled !== true
  )
    return null
  return (
    <span
      className="formation-opposition-strip"
      data-opposition-source={row?.source ?? "unavailable"}
    >
      {showSource && <OppositionSource row={row} />}
      {oppositionDimensions.map((dimension) => (
        <OppositionSetting key={dimension} row={row} dimension={dimension} />
      ))}
    </span>
  )
}
