import { useState } from 'react'
import { addDays, formatDate, isISODate, mondayOf, shiftWeeks, today, weeksStarting, type Range } from './dates'

type Props = {
  range: Range
  onChange: (r: Range) => void
}

/** Mirrors maxWeeks in api/weeks.go; the API enforces it, this just says so up front. */
export const MAX_WEEKS = 106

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
  const [rejected, setRejected] = useState<string | null>(null)
  const weeks = weekCount(range)
  const first = mondayOf(range.from)
  const last = mondayOf(range.to)

  // Inputs are controlled, so a rejected pick snaps back to the current range.
  function apply(next: Range) {
    if (weekCount(next) > MAX_WEEKS) {
      setRejected(`Pick at most ${MAX_WEEKS} weeks (about two years).`)
      return
    }
    setRejected(null)
    onChange(next)
  }

  return (
    <div className="range-controls" role="group" aria-label="Date range">
      <div className="range-nav">
        <div className="segmented">
          <button type="button" onClick={() => apply(shiftWeeks(range, -1))} aria-label="Previous week" title="Previous week">
            <span aria-hidden="true">←</span>
            <span className="label-long">Previous week</span>
          </button>
          <button type="button" onClick={() => apply(weeksStarting(today(), weeks))} title="Jump to this week">
            This week
          </button>
          <button type="button" onClick={() => apply(shiftWeeks(range, 1))} aria-label="Next week" title="Next week">
            <span className="label-long">Next week</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
      <div className="range-dates">
        <label>
          From
          <input type="date" value={range.from} onChange={(e) => apply(withFrom(range, e.target.value))} />
        </label>
        <label>
          To
          <input type="date" value={range.to} onChange={(e) => apply(withTo(range, e.target.value))} />
        </label>
      </div>
      <span className="range">
        <strong>
          {weeks} {weeks === 1 ? 'week' : 'weeks'}
        </strong>
        : {formatDate(first)} – {formatDate(addDays(last, 6))}
      </span>
      {rejected && (
        <span className="field-error range-error" role="alert">
          {rejected}
        </span>
      )}
    </div>
  )
}
