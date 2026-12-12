import type { ComponentProps } from "react"
import { useAsset } from "@/api/assets"

export function AssetImage({ src, ...props }: ComponentProps<"img">) {
  const url = useAsset(src)
  return url ? <img {...props} src={url} /> : null
}
