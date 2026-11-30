import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <table
      className={cn(
        "w-full border-separate border-spacing-0 text-xs",
        className
      )}
      {...props}
    />
  )
}
export function TableHeader(props: ComponentProps<"thead">) {
  return <thead {...props} />
}
export function TableBody(props: ComponentProps<"tbody">) {
  return <tbody {...props} />
}
export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("group", className)} {...props} />
}
export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      className={cn(
        "sticky top-0 z-10 border-b bg-background px-2 py-2 text-left text-[11px] font-medium whitespace-nowrap text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}
export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return (
    <td
      className={cn(
        "border-b border-border/50 px-2 py-1.5 align-middle",
        className
      )}
      {...props}
    />
  )
}
