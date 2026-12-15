import i18n from "i18next"
import { initReactI18next } from "react-i18next"
import { getLanguage, isSupportedLanguage, languages, supportedLanguages } from "./languages"

const languageStorageKey = "fmmatchlens-language"
const fallbackLanguages: (keyof typeof languages)[] = ["en", "zh-CN"]
const initialLanguage = getLanguage(localStorage.getItem(languageStorageKey))

async function loadTranslations(language: keyof typeof languages) {
  const { default: translation } = await languages[language].load()
  return translation
}

async function initialize() {
  const initialLanguages = [...new Set([initialLanguage, ...fallbackLanguages])]
  const loads = initialLanguages.map(async (language) => {
    try {
      return { language, translation: await loadTranslations(language) }
    } catch (error) {
      console.error(`Failed to load interface language "${language}"`, error)
      return undefined
    }
  })

  for (const load of loads) {
    const initial = await load
    if (!initial) continue

    await i18n.use(initReactI18next).init({
      resources: { [initial.language]: { translation: initial.translation } },
      lng: initial.language,
      fallbackLng: fallbackLanguages,
      supportedLngs: supportedLanguages,
      interpolation: { escapeValue: false },
      react: { bindI18nStore: "added" },
    })
    document.documentElement.lang = initial.language

    for (const pending of loads) {
      void pending.then((bundle) => {
        if (bundle && !i18n.hasResourceBundle(bundle.language, "translation")) {
          i18n.addResourceBundle(bundle.language, "translation", bundle.translation)
        }
      })
    }
    return
  }

  throw new Error("No interface language could be loaded")
}

export const i18nReady = initialize()

let latestLanguageRequest = 0

export async function changeLanguage(value: string | null) {
  if (!isSupportedLanguage(value)) return
  const request = ++latestLanguageRequest
  await i18nReady
  if (!i18n.hasResourceBundle(value, "translation")) {
    const translation = await loadTranslations(value)
    if (request !== latestLanguageRequest) return
    i18n.addResourceBundle(value, "translation", translation)
  }
  if (request !== latestLanguageRequest) return
  await i18n.changeLanguage(value)
  if (request !== latestLanguageRequest) return
  document.documentElement.lang = value
  localStorage.setItem(languageStorageKey, value)
}

export default i18n
