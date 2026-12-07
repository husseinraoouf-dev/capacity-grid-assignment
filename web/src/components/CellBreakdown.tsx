import type { CSSProperties } from 'react'
import { formatHours } from '../cells'
import { formatDate, type ISODate } from '../dates'

export type ProjectHours = { id: number; name: string; hours: number }

export type Breakdown = {
  allocatedHours: number
  /** Optional: when given, bars are scaled to capacity and an over line is drawn. */
  capacityHours?: number
  projects: ProjectHours[]
}

type Props = {
  personName: string
  /** Monday of the week. */
  week: ISODate
  data?: Breakdown
  loading: boolean
  error?: string | null
}

/**
 * Where a person's hours go in one week, project by project. Presentational:
 * the caller fetches and passes data / loading / error. Meant to sit inside
 * a <Popover>.
 */
export function CellBreakdown({ personName, week, data, loading, error }: Props) {
  return (
    <div className="breakdown">
      <header className="breakdown-head">
        <h2 className="breakdown-title" dir="auto">
          {personName}
        </h2>
        <p className="breakdown-week">Week of {formatDate(week)}</p>
      </header>
      <Body data={data} loading={loading} error={error} />
    </div>
  )
}

function Body({ data, loading, error }: Pick<Props, 'data' | 'loading' | 'error'>) {
  if (error) {
    return (
      <p className="field-error" role="alert">
        {error}
      </p>
    )
  }
  if (!data) {
    return loading ? (
      <ul className="breakdown-list is-skeleton" aria-busy="true" aria-label="Loading projects">
        {[0, 1, 2].map((i) => (
          <li key={i} className="breakdown-row">
            <span className="breakdown-skel" />
          </li>
        ))}
      </ul>
    ) : null
  }

  const { allocatedHours, capacityHours, projects } = data
  const over = capacityHours !== undefined && allocatedHours > capacityHours
  // Bars share one scale: the larger of capacity and the total, so an
  // over-allocated week visibly runs past the capacity line.
  const scale = Math.max(allocatedHours, capacityHours ?? 0, 1)
  const sorted = [...projects].sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name))

  return (
    <>
      <p className={`breakdown-total${over ? ' is-over' : ''}`}>
        {over && (
          <span className="over-mark" aria-hidden="true">
            ▲
          </span>
        )}
        <strong>{formatHours(allocatedHours)} h</strong> allocated
        {capacityHours !== undefined && (
          <>
            {' '}
            of {formatHours(capacityHours)} h
            {over && <> — {formatHours(allocatedHours - capacityHours)} h over</>}
          </>
        )}
      </p>
      {sorted.length === 0 ? (
        <p className="breakdown-empty">Nothing allocated this week.</p>
      ) : (
        <ul
          className="breakdown-list"
          aria-busy={loading || undefined}
          style={
            capacityHours !== undefined
              ? ({ '--cap-at': `${(capacityHours / scale) * 100}%` } as CSSProperties)
              : undefined
          }
        >
          {sorted.map((p) => (
            <li key={p.id} className="breakdown-row">
              <span className="breakdown-name" dir="auto" title={p.name}>
                {p.name}
              </span>
              <span className="breakdown-hours">{formatHours(p.hours)} h</span>
              <span className="breakdown-bar" aria-hidden="true">
                <span style={{ width: `${(p.hours / scale) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
