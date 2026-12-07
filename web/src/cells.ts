import type { WeekCell } from './api'

/**
 * How loaded a week is, for colouring. Whether a week is *over* comes from
 * the server (overAllocated), so the rule lives in one place; the other bands
 * are presentation only.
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
