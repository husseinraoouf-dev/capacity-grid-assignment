import type { WeekCell } from './api'

/**
 * How loaded a week is, for colouring. Whether a week is *over* comes from
 * the server (overAllocated); the other bands are presentation only.
 */
export type CellTone = 'over' | 'full' | 'busy' | 'light' | 'empty'

export function cellTone(cell: WeekCell): CellTone {
  if (cell.overAllocated) return 'over'
  if (cell.allocated === 0) return 'empty'
  if (cell.allocated === cell.capacity) return 'full'
  return cell.allocated / cell.capacity >= 0.75 ? 'busy' : 'light'
}

const hoursFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

export function formatHours(h: number): string {
  return hoursFormat.format(h)
}

export function describeCell(cell: WeekCell): string {
  const alloc = `${formatHours(cell.allocated)}h allocated of ${formatHours(cell.capacity)}h capacity`
  if (!cell.overAllocated) return alloc
  return `${alloc} — ${formatHours(cell.allocated - cell.capacity)}h over`
}

/**
 * What a cell will look like under new weekly hours, shown while a save is
 * in flight. This is the one place the browser repeats the server's
 * over-capacity rule (`NewCell` in api/internal/capacity/capacity.go):
 * strictly more than capacity is over. It is only a preview; the PATCH
 * answer replaces it with the server's cells. cells.test.ts checks it
 * against the same cases as the Go test, so the two can't drift silently.
 */
export function previewCell(cell: WeekCell, weeklyHours: number): WeekCell {
  return { allocated: cell.allocated, capacity: weeklyHours, overAllocated: cell.allocated > weeklyHours }
}
