import { afterEach, beforeEach, expect, it, vi } from "vitest"

const loaders = vi.hoisted(() => ({
  en: vi.fn<() => Promise<{ default: Record<string, string> }>>(),
  "zh-CN": vi.fn<() => Promise<{ default: Record<string, string> }>>(),
}))

vi.mock("i18next", async (importOriginal) => {
  const { createInstance } = await importOriginal<typeof import("i18next")>()
  return { default: createInstance() }
})

vi.mock("@/i18n/languages", () => ({
  languages: {
    en: { load: loaders.en },
    "zh-CN": { load: loaders["zh-CN"] },
  },
  supportedLanguages: ["en", "zh-CN"],
  getLanguage: (value: string) => value === "zh-CN" ? value : "en",
}))

const storedLanguage = vi.fn<() => string>()

beforeEach(() => {
  vi.resetModules()
  loaders.en.mockReset()
  loaders["zh-CN"].mockReset()
  storedLanguage.mockReturnValue("en")
  vi.stubGlobal("localStorage", { getItem: storedLanguage })
  vi.stubGlobal("document", { documentElement: { lang: "" } })
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it("starts with the requested language while another bundle is pending", async () => {
  loaders.en.mockResolvedValue({ default: { greeting: "Hello" } })
  const chinese = Promise.withResolvers<{ default: Record<string, string> }>()
  loaders["zh-CN"].mockReturnValue(chinese.promise)
  const { default: i18n, i18nReady } = await import("@/i18n")

  await i18nReady
  expect(i18n.t("greeting")).toBe("Hello")
  expect(document.documentElement.lang).toBe("en")
  expect(i18n.hasResourceBundle("zh-CN", "translation")).toBe(false)

  chinese.resolve({ default: { anotherGreeting: "你好" } })
  await vi.waitFor(() => expect(i18n.t("anotherGreeting")).toBe("你好"))
})

it("starts with the requested language when a fallback bundle fails", async () => {
  loaders.en.mockResolvedValue({ default: { greeting: "Hello" } })
  loaders["zh-CN"].mockRejectedValue(new Error("Chinese bundle unavailable"))
  const { default: i18n, i18nReady } = await import("@/i18n")

  await i18nReady
  expect(i18n.t("greeting")).toBe("Hello")
  expect(document.documentElement.lang).toBe("en")
})

it("starts in a fallback language when the requested bundle fails", async () => {
  storedLanguage.mockReturnValue("zh-CN")
  loaders["zh-CN"].mockRejectedValue(new Error("Chinese bundle unavailable"))
  loaders.en.mockResolvedValue({ default: { greeting: "Hello" } })
  const { default: i18n, i18nReady } = await import("@/i18n")

  await i18nReady
  expect(i18n.language).toBe("en")
  expect(i18n.t("greeting")).toBe("Hello")
  expect(document.documentElement.lang).toBe("en")
})
