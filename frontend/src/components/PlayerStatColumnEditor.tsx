import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { PopoverClose, PopoverContent } from "@/components/ui/popover"
import { playerStatColumnGroups } from "@/lib/playerStatMetrics"
import { pressureStatMetrics } from "@/lib/pressureStatMetrics"

export function PlayerStatColumnEditor({
  selection,
  includeDerived,
  onChange,
  onReset,
}: {
  selection: Readonly<Record<string, boolean>>
  includeDerived: boolean
  onChange: (metricId: string, checked: boolean) => void
  onReset: () => void
}) {
  const { t } = useTranslation()
  const groups = includeDerived
    ? [...playerStatColumnGroups, { id: "derived" as const, fields: pressureStatMetrics }]
    : playerStatColumnGroups

  return (
    <PopoverContent
      align="end"
      aria-label={t("playerData.customizeKeyStats")}
      className="max-h-(--available-height) w-[70rem] max-w-[calc(100vw-3rem)] gap-1.5 p-1.5"
    >
      <div className="min-h-0 overflow-auto overscroll-contain">
        <div className="grid grid-flow-col auto-cols-[minmax(8.5rem,1fr)] divide-x divide-border/70">
          {groups.map(({ id, fields }) => (
            <div key={id} role="group" aria-label={t(id === "derived" ? "derivedStats.title" : `playerData.groups.${id}`)} className="min-w-0 px-1">
              {id === "derived" && (
                <p className="px-1.5 py-0.5 text-[11px] font-semibold">{t("derivedStats.title")}</p>
              )}
              {fields.map((field) => (
                <label key={field.id} className="flex min-h-5 min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] leading-tight hover:bg-accent hover:text-accent-foreground">
                  <input
                    type="checkbox"
                    checked={selection[field.id] === true}
                    onChange={(event) => onChange(field.id, event.target.checked)}
                    className="size-3 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  />
                  <span>{t(id === "derived" ? `derivedStats.headers.${field.id}` : `playerData.metrics.${field.id}`)}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 justify-end gap-1 border-t pt-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={onReset}>
          {t("playerData.resetColumns")}
        </Button>
        <PopoverClose render={<Button type="button" size="sm" />}>
          {t("playerData.doneEditingColumns")}
        </PopoverClose>
      </div>
    </PopoverContent>
  )
}
