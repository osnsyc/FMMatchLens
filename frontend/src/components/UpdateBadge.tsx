import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { checkForUpdate } from "@/api/versionCheck"
import { Badge } from "@/components/ui/badge"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"

export function UpdateBadge({ placement = "top-right" }: {
  placement?: "top-right" | "above-text"
}) {
  const { t } = useTranslation()
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    let active = true
    void checkForUpdate().then((result) => {
      if (active) setAvailable(result)
    })
    return () => { active = false }
  }, [])

  if (!available) return null

  return (
    <HoverCard>
      <HoverCardTrigger
        render={
          <a
            href="https://github.com/osnsyc/FMMatchLens/releases"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("common.updateAvailable")}
            className={`absolute z-10 rounded-[var(--radius-control)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              placement === "above-text"
                ? "bottom-full left-0"
                : "top-0 left-full ml-1"
            }`}
          />
        }
      >
        <Badge className={`rounded-[var(--radius-control)] ${placement === "above-text" ? "px-1 py-0 text-[8px] leading-3" : ""}`}>
          {t("common.newVersion")}
        </Badge>
      </HoverCardTrigger>
      <HoverCardContent className="w-auto max-w-72">
        {t("common.updateAvailable")}
      </HoverCardContent>
    </HoverCard>
  )
}
