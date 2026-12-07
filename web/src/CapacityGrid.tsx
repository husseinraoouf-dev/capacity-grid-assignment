import { useEffect, useState } from 'react'
import { updateWeeklyHours, type PersonCapacity } from './api'
import { cellTone, describeCell, formatHours } from './cells'
import { formatDate, formatMonthDay, mondayOf, today, type ISODate } from './dates'
import { useCapacity } from './useCapacity'
import { WeeklyHoursEditor } from './WeeklyHoursEditor'

type Props = {
  from: ISODate
  to: ISODate
  pageSize?: number
}

// CapacityGrid renders one row per person and one column per week, showing
// how allocated each person is and making over-allocation obvious.
//
// After a weekly-hours edit it refetches the page it is showing rather than
// patching cells locally: capacity feeds every cell's over-allocation flag,
// and the server owns that rule. A page is ~50 people, so the refetch is cheap.
export function CapacityGrid({ from, to, pageSize = 50 }: Props) {
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim(), 250)
  // The page belongs to the search it was chosen for; a new search starts at
  // the first page without an extra request for the old offset.
  const [paging, setPaging] = useState({ q, offset: 0 })
  const offset = paging.q === q ? paging.offset : 0
  const setOffset = (next: number) => setPaging({ q, offset: next })
  const [notice, setNotice] = useState('')

  const { data, error, loading, reload } = useCapacity({ from, to, q, limit: pageSize, offset })

  async function saveHours(person: PersonCapacity, hours: number) {
    setNotice('') // don't leave an earlier "Saved" next to a new attempt
    await updateWeeklyHours(person.id, hours) // throws ApiError; the editor shows it
    const refreshed = await reload()
    setNotice(
      refreshed
        ? `Saved ${person.name}: ${formatHours(hours)}h per week.`
        : `Saved ${person.name}: ${formatHours(hours)}h per week, but the grid could not refresh.`,
    )
  }

  const thisWeek = mondayOf(today())
  const overOnPage = data?.people.filter((p) => p.weeks.some((w) => w.overAllocated)).length ?? 0

  return (
    <section className="capacity">
      <div className="toolbar">
        <input
          type="search"
          placeholder="Filter people by name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Filter people by name"
        />
        {data && data.total > 0 && (
          <Pager total={data.total} offset={data.offset} limit={data.limit} onChange={setOffset} />
        )}
      </div>

      <p className="status" role="status" aria-live="polite">
        {notice}
      </p>

      {error && (
        <div className="banner" role="alert">
          <span>{data ? `Showing the last loaded data. ${error}` : error}</span>
          <button type="button" onClick={() => void reload()}>
            Retry
          </button>
        </div>
      )}

      {!data && loading && <p className="placeholder">Loading capacity…</p>}

      {data && data.people.length === 0 && (
        <p className="placeholder">{q ? `No one matches “${q}”.` : 'No people to show.'}</p>
      )}

      {data && data.people.length > 0 && (
        <>
          <p className="summary">
            {overOnPage === 0
              ? 'Nobody on this page is over capacity in these weeks.'
              : `${overOnPage} of ${data.people.length} people on this page are over capacity in at least one week.`}
          </p>
          <div className={`grid-scroll${loading ? ' is-loading' : ''}`} aria-busy={loading}>
            <table className="grid">
              <thead>
                <tr>
                  <th scope="col" className="col-name">
                    Person
                  </th>
                  <th scope="col" className="col-hours">
                    Hours / week
                  </th>
                  {data.weeks.map((w, i) => (
                    <th
                      key={w}
                      scope="col"
                      className={`col-week${w === thisWeek ? ' is-current' : ''}`}
                      title={`Week of ${formatDate(w)}`}
                    >
                      {formatMonthDay(w)}
                      {(i === 0 || w.slice(0, 4) !== data.weeks[i - 1].slice(0, 4)) && (
                        <span className="year">{w.slice(0, 4)}</span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.people.map((p) => (
                  <tr key={p.id}>
                    <th scope="row" className="col-name" dir="auto">
                      {p.name}
                    </th>
                    <td className="col-hours">
                      <WeeklyHoursEditor
                        name={p.name}
                        weeklyHours={p.weeklyHours}
                        onSave={(h) => saveHours(p, h)}
                      />
                    </td>
                    {p.weeks.map((cell, i) => (
                      <td
                        key={data.weeks[i]}
                        className={`cell tone-${cellTone(cell)}${data.weeks[i] === thisWeek ? ' is-current' : ''}`}
                        title={describeCell(cell)}
                      >
                        {cell.overAllocated && (
                          <span className="over-mark" aria-hidden="true">
                            ▲
                          </span>
                        )}
                        <span className="alloc">{formatHours(cell.allocated)}</span>
                        <span className="cap">/{formatHours(cell.capacity)}</span>
                        <span className="visually-hidden">{cell.overAllocated ? ' hours, over capacity' : ' hours'}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Legend />
        </>
      )}
    </section>
  )
}

function Pager({
  total,
  offset,
  limit,
  onChange,
}: {
  total: number
  offset: number
  limit: number
  onChange: (offset: number) => void
}) {
  const last = Math.min(offset + limit, total)
  return (
    <nav className="pager" aria-label="People pages">
      <button type="button" onClick={() => onChange(Math.max(0, offset - limit))} disabled={offset === 0}>
        ← Prev
      </button>
      <span>
        {offset + 1}–{last} of {total}
      </span>
      <button type="button" onClick={() => onChange(offset + limit)} disabled={last >= total}>
        Next →
      </button>
    </nav>
  )
}

function Legend() {
  return (
    <ul className="legend" aria-label="Legend">
      <li>
        <span className="swatch tone-over">▲</span> Over capacity
      </li>
      <li>
        <span className="swatch tone-full" /> Fully booked
      </li>
      <li>
        <span className="swatch tone-busy" /> 75% or more
      </li>
      <li>
        <span className="swatch tone-light" /> Under 75%
      </li>
      <li>
        <span className="swatch tone-empty" /> Nothing allocated
      </li>
      <li className="legend-note">Cells show allocated / capacity hours, Monday–Friday.</li>
    </ul>
  )
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}
