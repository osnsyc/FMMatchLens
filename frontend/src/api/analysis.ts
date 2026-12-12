import type { Frame } from "./v1.types"

type Value = Record<string, unknown>
function container(x: unknown): x is Value {
  return typeof x === "object" && x !== null
}

/** Copy just the ancestors touched in this row. Never mutate a previously delivered frame. */
function apply(base: Value, patches: unknown[]): Value {
  const root = { ...base }
  const copies = new WeakSet<object>([root])
  for (const entry of patches) {
    if (!Array.isArray(entry) || entry.length < 1 || entry.length > 2 ||
        !Array.isArray(entry[0]) || !entry[0].length || entry[0].length > 64)
      throw new Error("Invalid analysis patch")
    const path: unknown[] = entry[0]
    let parent = root
    for (let i = 0; i < path.length; ++i) {
      const key = path[i]
      if (Array.isArray(parent)
        ? typeof key !== "number" || !Number.isInteger(key) || key < 0 || key >= parent.length
        : typeof key !== "string" || ["__proto__", "prototype", "constructor"].includes(key))
        throw new Error("Invalid analysis path")
      const name = String(key)
      if (i === path.length - 1) {
        if (entry.length === 2) parent[name] = entry[1]
        else if (!Array.isArray(parent)) delete parent[name]
        else throw new Error("Invalid array removal")
        continue
      }
      const child = parent[name]
      if (!Object.hasOwn(parent, name) || !container(child))
        throw new Error("Missing analysis ancestor")
      if (!copies.has(child)) {
        const copy = Array.isArray(child) ? child.slice() : { ...child }
        parent[name] = copy
        copies.add(copy)
      }
      parent = parent[name] as Value
    }
  }
  return root
}

export function decodeFramePage(rows: Frame[]) {
  let previous: Value | undefined
  let revision: string | undefined
  return rows.map((item) => {
    const frame = item.frame
    if (!frame || !item.frameRevision) throw new Error("Incomplete frame")
    if ("patch" in frame) {
      if (!previous || frame.baseRevision !== revision || !Array.isArray(frame.patch))
        throw new Error("Missing analysis baseline")
      previous = apply(previous, frame.patch)
    } else previous = frame
    revision = item.frameRevision
    return previous
  })
}
