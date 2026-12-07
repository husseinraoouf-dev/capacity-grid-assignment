export type Summary = {
  /** People matching the current search, across all pages. */
  people: number
  /** Of those, how many are over capacity in at least one week of the range. */
  overPeople: number
  allocatedHours: number
  capacityHours: number
}

type Props = {
  summary: Summary | undefined
  loading: boolean
  overOnly: boolean
  onOverOnlyChange: (overOnly: boolean) => void
}

const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 })

/** Hours formatted for a chip: whole hours, grouped ("40,879"). */
export function formatWholeHours(h: number): string {
  return count.format(Math.round(h))
}

/**
 * Range-wide headline numbers as chips, plus the "only over capacity" filter.
 *
 * Presentational: the caller fetches the summary. While a new summary loads
 * the previous one stays visible (dimmed) so the bar doesn't jump.
 */
export function SummaryBar({ summary, loading, overOnly, onOverOnlyChange }: Props) {
  return (
    <div className={`summary-bar${loading ? ' is-loading' : ''}`} aria-busy={loading}>
      <ul className="summary-chips" aria-label="Summary for this range" aria-live="polite">
        {summary ? <Chips summary={summary} /> : <SkeletonChips />}
      </ul>
      <label className="switch">
        <input
          type="checkbox"
          role="switch"
          checked={overOnly}
          onChange={(e) => onOverOnlyChange(e.target.checked)}
        />
        <span className="switch-track" aria-hidden="true" />
        Only over capacity
      </label>
    </div>
  )
}

function Chips({ summary: s }: { summary: Summary }) {
  const free = s.capacityHours - s.allocatedHours
  const booked = s.capacityHours > 0 ? percent.format(s.allocatedHours / s.capacityHours) : '—'
  return (
    <>
      <li className={`chip${s.overPeople > 0 ? ' chip-over' : ' chip-ok'}`}>
        {s.overPeople > 0 && (
          <span className="over-mark" aria-hidden="true">
            ▲
          </span>
        )}
        <strong>{count.format(s.overPeople)}</strong> over capacity
      </li>
      <li className="chip">
        <strong>{count.format(s.people)}</strong> {s.people === 1 ? 'person' : 'people'}
      </li>
      <li className="chip">
        <strong>{booked}</strong> booked
      </li>
      <li className="chip">
        {free >= 0 ? (
          <>
            <strong>{formatWholeHours(free)} h</strong> free
          </>
        ) : (
          <>
            <strong>{formatWholeHours(-free)} h</strong> over in total
          </>
        )}
      </li>
    </>
  )
}

function SkeletonChips() {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="chip chip-skeleton" aria-hidden="true" />
      ))}
      <li className="visually-hidden">Loading summary…</li>
    </>
  )
}
