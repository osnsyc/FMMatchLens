import { useTranslation } from "react-i18next"
import { changeLanguage } from "@/i18n"
import { getLanguage, languages, supportedLanguages } from "@/i18n/languages"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export function LanguageSelect({
  className,
  size,
  positionerClassName,
}: {
  className?: string
  size?: "sm" | "default"
  positionerClassName?: string
}) {
  const { i18n, t } = useTranslation()

  return (
    <Select
      value={getLanguage(i18n.language)}
      onValueChange={(value) => {
        void changeLanguage(value).catch((error: unknown) => {
          console.error("Failed to change interface language", error)
        })
      }}
    >
      <SelectTrigger size={size} className={className} aria-label={t("common.language")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent positionerClassName={positionerClassName}>
        {supportedLanguages.map((language) => (
          <SelectItem key={language} value={language} lang={language}>
            {languages[language].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
