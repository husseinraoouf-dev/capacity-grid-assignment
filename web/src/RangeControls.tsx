import { addDays, formatDate, isISODate, mondayOf, shiftWeeks, today, weeksStarting, type Range } from './dates'

type Props = {
  range: Range
  onChange: (r: Range) => void
}

/** Number of whole weeks the range covers once widened to Monday..Sunday. */
export function weekCount(r: Range): number {
  const first = Date.parse(mondayOf(r.from))
  const last = Date.parse(mondayOf(r.to))
  return Math.round((last - first) / (7 * 86_400_000)) + 1
}

/**
 * Picking a start after the end (or an end before the start) drags the other
 * edge along, keeping the range's length, instead of producing an invalid range.
 */
export function withFrom(r: Range, from: string): Range {
  if (!isISODate(from)) return r
  if (from <= r.to) return { from, to: r.to }
  const span = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000)
  return { from, to: addDays(from, span) }
}

export function withTo(r: Range, to: string): Range {
  if (!isISODate(to)) return r
  if (to >= r.from) return { from: r.from, to }
  const span = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000)
  return { from: addDays(to, -span), to }
}

export function RangeControls({ range, onChange }: Props) {
  const weeks = weekCount(range)
  const first = mondayOf(range.from)
  const last = mondayOf(range.to)

  return (
    <div className="range-controls" role="group" aria-label="Date range">
      <button type="button" onClick={() => onChange(shiftWeeks(range, -1))}>
        ← Previous week
      </button>
      <button type="button" onClick={() => onChange(weeksStarting(today(), weeks))}>
        This week
      </button>
      <button type="button" onClick={() => onChange(shiftWeeks(range, 1))}>
        Next week →
      </button>
      <label>
        From
        <input type="date" value={range.from} onChange={(e) => onChange(withFrom(range, e.target.value))} />
      </label>
      <label>
        To
        <input type="date" value={range.to} onChange={(e) => onChange(withTo(range, e.target.value))} />
      </label>
      <span className="range">
        {weeks} {weeks === 1 ? 'week' : 'weeks'}: {formatDate(first)} – {formatDate(addDays(last, 6))}
      </span>
    </div>
  )
}
