import { useState } from 'react'
import { addDays, formatDate, isISODate, mondayOf, shiftWeeks, today, weeksStarting, type Range } from './dates'
import { focusFirstSearch, useShortcuts } from './ui/useShortcuts'

type Props = {
  range: Range
  onChange: (r: Range) => void
  /**
   * How many week columns fit on screen right now (see ui/useFitWeeks).
   * When given, a "Fit to screen" button resizes the range to that many
   * weeks from the current start. Null/undefined hides the button.
   */
  fitWeeks?: number | null
  /** Page-level keyboard shortcuts (←/→, t, /). On by default. */
  shortcuts?: boolean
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

/** The range of `weeks` whole weeks starting with the range's first week. */
export function fitRange(r: Range, weeks: number): Range {
  return weeksStarting(r.from, Math.max(1, Math.min(MAX_WEEKS, Math.floor(weeks))))
}

export function RangeControls({ range, onChange, fitWeeks, shortcuts = true }: Props) {
  const [rejected, setRejected] = useState<string | null>(null)
  // Phones only: the date pickers fold away so the pinned filter bar stays short.
  const [datesOpen, setDatesOpen] = useState(false)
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

  const previous = () => apply(shiftWeeks(range, -1))
  const next = () => apply(shiftWeeks(range, 1))
  const thisWeek = () => apply(weeksStarting(today(), weeks))
  useShortcuts({ previous, next, today: thisWeek, focusSearch: focusFirstSearch }, shortcuts)

  const fitted = fitWeeks ? fitRange(range, fitWeeks) : null
  const alreadyFits = fitted !== null && fitted.from === mondayOf(range.from) && fitted.to === addDays(mondayOf(range.to), 6)

  return (
    <div className={`range-controls${datesOpen ? ' dates-open' : ''}`} role="group" aria-label="Date range">
      <div className="range-nav">
        <div className="segmented">
          <button type="button" onClick={previous} aria-label="Previous week" title="Previous week (←)" aria-keyshortcuts="ArrowLeft">
            <span aria-hidden="true">←</span>
            <span className="label-long">Previous week</span>
          </button>
          <button type="button" onClick={thisWeek} title="Jump to this week (T)" aria-keyshortcuts="T">
            This week
          </button>
          <button type="button" onClick={next} aria-label="Next week" title="Next week (→)" aria-keyshortcuts="ArrowRight">
            <span className="label-long">Next week</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
        {fitted && (
          <button
            type="button"
            className="fit-button"
            onClick={() => apply(fitted)}
            disabled={alreadyFits}
            title={`Show ${weekCount(fitted)} weeks — as many as fit on screen`}
          >
            <span aria-hidden="true">⇔</span>
            <span className="label-long">Fit to screen</span>
            <span className="label-short">Fit</span>
          </button>
        )}
        <button
          type="button"
          className="dates-toggle"
          aria-expanded={datesOpen}
          aria-controls="range-dates"
          onClick={() => setDatesOpen((o) => !o)}
          title={`${weeks} ${weeks === 1 ? 'week' : 'weeks'}: ${formatDate(first)} – ${formatDate(addDays(last, 6))}`}
        >
          <span aria-hidden="true">📅</span> Dates
        </button>
      </div>
      <div className="range-dates" id="range-dates">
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
