import { Checkbox as Primitive } from "@base-ui/react/checkbox"
import { HugeiconsIcon } from "@hugeicons/react"
import { Tick02Icon, MinusSignIcon } from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"
export function Checkbox({
  className,
  indeterminate,
  ...props
}: Primitive.Root.Props) {
  return (
    <Primitive.Root
      data-slot="checkbox"
      indeterminate={indeterminate}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/30 data-indeterminate:bg-primary data-indeterminate:text-primary-foreground data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground",
        className
      )}
      {...props}
    >
      <Primitive.Indicator>
        <HugeiconsIcon
          icon={indeterminate ? MinusSignIcon : Tick02Icon}
          className="size-3"
        />
      </Primitive.Indicator>
    </Primitive.Root>
  )
}
