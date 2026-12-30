export function formatDisplayTick(displayTick: number) {
  const seconds = Math.floor(Math.max(0, displayTick) / 4)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
