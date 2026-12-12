import { useContext } from "react"
import { useTranslation } from "react-i18next"
import { ConnectionContext } from "@/api/useConnection"
import { Button } from "./ui/button"

export function ApiConnection() {
  const state = useContext(ConnectionContext)
  const { i18n } = useTranslation()
  const label = (en: string, zh: string) =>
    i18n.language.startsWith("zh") ? zh : en
  if (!state?.enabled) return null
  const { mode, error, client, connection } = state
  return (
    <section className="space-y-2 rounded-xl border border-border/60 p-3 text-left text-xs">
      <div className="flex items-center justify-between gap-2">
        <strong>
          {state.legacy ? label("Legacy API", "旧版 API") : "API v1"}
        </strong>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={state.legacy ? connection.enable : connection.legacy}
        >
          {state.legacy
            ? label("Try v1", "试用 v1")
            : label("Use legacy", "使用旧版")}
        </Button>
      </div>
      {mode === "checking" && (
        <p role="status">
          {label("Checking capabilities…", "正在检查插件能力…")}
        </p>
      )}
      {mode === "ready" && (
        <p className="text-muted-foreground">
          {label("Connected", "已连接")} ·{" "}
          {client?.caps.webSocket ? "WS + HTTP" : "HTTP"}
        </p>
      )}
      {mode === "absent" && (
        <p>
          {label(
            "v1 unavailable. Using the legacy API.",
            "未发现 v1，已使用旧版接口。"
          )}
        </p>
      )}
      {mode === "error" && (
        <Button size="sm" onClick={connection.enable}>
          {label("Retry", "重试")}
        </Button>
      )}
      {error !== undefined && mode !== "absent" && (
        <p role="alert" className="text-destructive">
          {error === 426
            ? label("Incompatible API version", "API 版本不兼容")
            : error === 0
              ? label("Invalid backend URL", "后端地址无效")
              : label("Connection failed", "连接失败")}{" "}
          {error > 0 ? error : ""}
        </p>
      )}
      {client?.caps.profiles.includes("analysis") && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={state.analysis}
            onChange={connection.toggle}
          />
          {label("Compact analysis frames", "使用精简分析帧")}
        </label>
      )}
    </section>
  )
}
