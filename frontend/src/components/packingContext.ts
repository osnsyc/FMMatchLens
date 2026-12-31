import type { PackingSnapshot } from "@/api/packing/packing"
import { createContext } from "react"

export const PackingContext = createContext<PackingSnapshot | undefined>(undefined)
