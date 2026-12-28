/** Keep space for a readable list as the pane, text size and side panels change. */
export function homeLayout(width: number, unit: number, showColumn: boolean) {
  const column = 13 * unit
  const list = 27 * unit
  const details = 21 * unit
  const compact = width < column + list
  const remaining = width - (showColumn && !compact ? column : 0)
  return { compact, stacked: remaining < list + details, column, details }
}

/** The toolbar must leave enough room for browsing, even in a short split pane. */
export function canPinFilters(height: number, toolbar: number) {
  return height > 0 && toolbar > 0 && toolbar <= height * 0.35
}

/** One dot per post while they fit in a narrow calendar cell. */
export function calendarMark(count: number) {
  return count > 3 ? String(count) : '•'.repeat(count)
}
