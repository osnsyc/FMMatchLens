import { useState, type CSSProperties, type ReactNode } from "react"
import { FootballPitchIcon } from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"
import {
  tacticalIcon,
  type TacticalIconName,
} from "@/components/formation/data/tacticIcons"
import { HugeiconsIcon } from "@hugeicons/react"
import { SquareLock01Icon } from "@hugeicons/core-free-icons"
import { useTranslation } from "react-i18next"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import type { FocusInstruction } from "@/components/formation/focus"

export function TacticalInstructionCard({
  instruction,
}: {
  instruction: FocusInstruction
}) {
  const { t } = useTranslation()
  return (
    <HoverCard>
      <HoverCardTrigger
        render={<div tabIndex={0} />}
        className="formation-focus-instruction"
        data-instruction-state={instruction.state}
        data-locked={instruction.locked || undefined}
        aria-label={t("teamTactics.instructionDescription", {
          group: t(instruction.groupKey),
          value: t(instruction.labelKey),
          state: t(`teamTactics.${instruction.state}`),
        })}
      >
        <span className="formation-focus-instruction-group">
          {t(instruction.groupKey)}
        </span>
        <span className="formation-focus-instruction-visual">
          <TacticalIcon name={instruction.icon} />
          {instruction.locked && (
            <HugeiconsIcon
              className="formation-focus-instruction-lock"
              icon={SquareLock01Icon}
              size={11}
              aria-label={t(`teamTactics.${instruction.state}`)}
            />
          )}
        </span>
        <LevelBar
          count={instruction.level.count}
          selected={instruction.level.selected}
        />
        <span className="formation-focus-instruction-label">
          {t(instruction.labelKey)}
        </span>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        sideOffset={8}
        className="tactical-instruction-preview w-max max-w-[calc(100vw-2rem)] overflow-x-auto border border-border bg-popover p-2 text-popover-foreground shadow-lg ring-0"
      >
        <div className="flex flex-col items-center gap-1 text-center">
          <span className="whitespace-nowrap font-semibold">{t(instruction.groupKey)}</span>
        </div>
        <div className="tactical-instruction-choices">
          {instruction.choices.map((choice, index) => (
            <div
              key={choice.id}
              className="tactical-instruction-choice"
              data-selected={index === instruction.level.selected}
            >
              <TacticalIcon name={choice.icon} />
              <span className="font-medium">{t(choice.labelKey)}</span>
            </div>
          ))}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

function LevelBar({ count, selected }: { count: number; selected: number }) {
  const { t } = useTranslation()
  return (
    <span
      className="tactics-level-bar"
      role="img"
      aria-label={
        selected < 0
          ? t("teamTactics.levelUnknown")
          : t("teamTactics.level", { value: selected + 1, count })
      }
    >
      {Array.from({ length: count }, (_, index) => (
        <span key={index} data-selected={selected === index} />
      ))}
    </span>
  )
}

export function InstructionGrid({
  style,
  children,
}: {
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <div
      className="formation-focus-instruction-grid"
      data-compact-instructions
      style={style}
    >
      {children}
    </div>
  )
}

export function TacticalIcon({
  name,
  className,
}: {
  name?: TacticalIconName | null
  className?: string
}) {
  const [failedUrl, setFailedUrl] = useState<string>()
  const icon = name ? tacticalIcon(name) : undefined
  return (
    <span aria-hidden="true" className={cn("tactics-icon", className)}>
      {icon && failedUrl !== icon.url ? (
        <img
          src={icon.url}
          width={icon.width}
          height={icon.height}
          alt=""
          draggable={false}
          onError={() => setFailedUrl(icon.url)}
        />
      ) : (
        <HugeiconsIcon icon={FootballPitchIcon} size={24} strokeWidth={1.3} />
      )}
    </span>
  )
}
