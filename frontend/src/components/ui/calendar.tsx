import { DayPicker, type DayPickerProps } from "react-day-picker"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
} from "@hugeicons/core-free-icons"
import "react-day-picker/style.css"
import { cn } from "@/lib/utils"
// shadcn Calendar composition uses react-day-picker. Only theme and icon adapters are local.
export function Calendar(props: DayPickerProps) {
  return (
    <DayPicker
      {...props}
      className={cn("calendar", props.className)}
      components={{
        Chevron: ({ orientation, className, size }) => (
          <HugeiconsIcon
            icon={
              orientation === "left"
                ? ArrowLeft01Icon
                : orientation === "right"
                  ? ArrowRight01Icon
                  : orientation === "up"
                    ? ArrowUp01Icon
                    : ArrowDown01Icon
            }
            size={size ?? 16}
            className={className}
          />
        ),
        ...props.components,
      }}
    />
  )
}
