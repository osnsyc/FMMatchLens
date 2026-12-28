export function ratingBadgeClass(rating?: number) {
  if (rating == null) return "bg-muted text-muted-foreground"
  if (rating >= 7.5) return `bg-status-positive text-background ${ratingFillClass(rating)}`
  if (rating < 6.5) return `bg-status-negative text-background ${ratingFillClass(rating)}`
  return `bg-foreground text-background ${ratingFillClass(rating)}`
}

export function ratingFillClass(rating?: number) {
  if (rating == null) return ""
  if (rating >= 7) return "match-rating-positive"
  if (rating < 6.5) return "match-rating-negative"
  return "match-rating-neutral"
}
