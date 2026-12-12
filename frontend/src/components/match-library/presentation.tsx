import { AssetImage } from "@/components/AssetImage"
import { useState } from "react"
import type { MatchArchive, Competition } from "./types"
export function Logo({
  name,
  src,
  color,
  size = 25,
}: {
  name: string
  src?: string
  color?: string
  size?: number
}) {
  const [failedSrc, setFailedSrc] = useState<string>()
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden font-bold"
      style={{
        width: size,
        height: size,
        color: color ?? "var(--text-secondary)",
        fontSize: size < 24 ? 8 : 10,
      }}
      aria-label={name}
    >
      {(!src || failedSrc === src) &&
        (/^[A-Z-]{1,5}$/.test(name)
          ? name.slice(0, 4)
          : name
              .split(/\s+/)
              .map((s) => s[0])
              .join("")
              .slice(0, 3))}
      {src && failedSrc !== src && (
        <AssetImage
          src={src}
          alt=""
          className="absolute inset-0 size-full object-contain"
          loading="lazy"
          key={src}
          onError={() => setFailedSrc(src)}
        />
      )}
    </span>
  )
}
export function CompetitionLogo({
  competition,
  match,
  size = 25,
}: {
  competition?: Competition
  match?: MatchArchive
  size?: number
}) {
  return (
    <Logo
      name={competition?.short ?? match?.competitionName ?? "–"}
      src={competition?.logo ?? match?.competitionLogoPath}
      color={competition?.color}
      size={size}
    />
  )
}
