import { enUS, zhCN } from "react-day-picker/locale"

import englishNationNames from "./locales/en/nations.json"
import chineseNationNames from "./locales/zh-CN/nations.json"

export const languages = {
  "zh-CN": {
    label: "简体中文",
    calendarLocale: zhCN,
    nationNames: chineseNationNames,
    load: () => import("./locales/zh-CN"),
  },
  en: {
    label: "English",
    calendarLocale: enUS,
    nationNames: englishNationNames,
    load: () => import("./locales/en"),
  },
}

export type SupportedLanguage = keyof typeof languages

export const supportedLanguages = Object.keys(languages) as SupportedLanguage[]
export const defaultLanguage: SupportedLanguage = "en"

export function isSupportedLanguage(value: string | null | undefined): value is SupportedLanguage {
  return typeof value === "string" && Object.hasOwn(languages, value)
}

export function getLanguage(value: string | null | undefined): SupportedLanguage {
  return isSupportedLanguage(value) ? value : defaultLanguage
}
