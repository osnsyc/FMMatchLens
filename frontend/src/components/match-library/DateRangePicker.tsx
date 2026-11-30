import { useState } from "react"
import type { DateRange } from "react-day-picker"
import { zhCN, enUS } from "react-day-picker/locale"
import { useTranslation } from "react-i18next"
import { HugeiconsIcon } from "@hugeicons/react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
function parse(value: string) {
  return value ? new Date(`${value}T00:00:00`) : undefined
}
function iso(date?: Date) {
  return date
    ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
    : ""
}
export function DateRangePicker({
  from,
  to,
  onChange,
}: {
  from: string
  to: string
  onChange: (from: string, to: string) => void
}) {
  const { t } = useTranslation()
  const { i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<DateRange | undefined>()
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        if (v) setDraft(from ? { from: parse(from), to: parse(to) } : undefined)
        setOpen(v)
      }}
    >
      <PopoverTrigger render={<Button variant="outline" size="lg" />}>
        <HugeiconsIcon icon={Calendar03Icon} />
        {from ? `${from}${to ? " – " + to : ""}` : t("matchLibrary.dateRange")}
      </PopoverTrigger>
      <PopoverContent className="w-auto max-w-[95vw]" align="start">
        <Calendar
          locale={
            (i18n.resolvedLanguage ?? i18n.language).startsWith("zh")
              ? zhCN
              : enUS
          }
          mode="range"
          numberOfMonths={2}
          defaultMonth={parse(from) ?? new Date()}
          selected={draft}
          onSelect={setDraft}
        />
        <div className="flex items-center justify-end gap-2 border-t pt-2">
          <Button
            variant="ghost"
            onClick={() => {
              onChange("", "")
              setOpen(false)
            }}
          >
            {t("matchLibrary.clear")}
          </Button>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("matchLibrary.cancel")}
          </Button>
          <Button
            disabled={!draft?.from}
            onClick={() => {
              onChange(iso(draft?.from), iso(draft?.to ?? draft?.from))
              setOpen(false)
            }}
          >
            {t("matchLibrary.apply")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
