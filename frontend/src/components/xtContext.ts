import type { XtSnapshot } from "@/api/xt/expectedThreat"
import { createContext } from "react"

export const XtContext = createContext<XtSnapshot | undefined>(undefined)
