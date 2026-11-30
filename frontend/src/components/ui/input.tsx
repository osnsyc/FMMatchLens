import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-8 min-w-0 rounded-[var(--radius-control)] border border-border bg-card px-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
        className
      )}
      {...props}
    />
  )
}
