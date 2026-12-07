import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { Person, WeekCell } from './api'
import { cellTone, describeCell, formatHours } from './cells'
import { formatDate, formatMonthDay, mondayOf, today, type ISODate } from './dates'
import { CellBreakdown } from './components/CellBreakdown'
import { SummaryBar } from './components/SummaryBar'
import { PEOPLE_PAGE_SIZE, pageIds, useChunkCells, usePeople, usePersonProjects, usePrefetchNeighbours, useSummary } from './data/queries'
import { usePendingHours, useUpdateWeeklyHours } from './data/useUpdateWeeklyHours'
import { useVirtualRows } from './data/useVirtualRows'
import { weeksBetween } from './data/weeks'
import { Popover } from './ui/Popover'
import { Toast, type ToastData } from './ui/Toast'
import { saveFailureMessage, WeeklyHoursEditor, type SaveFailure } from './WeeklyHoursEditor'

type Props = {
  from: ISODate
  to: ISODate
  /** People per request; also the size of a cell chunk. */
  pageSize?: number
  /** Name filter, already debounced by the caller (the page's sticky filter bar owns the input). */
  q?: string
  /** Only people over capacity somewhere in the range. */
  overOnly?: boolean
  /** Fixed row height in px (default: the --row-h CSS token); virtualization depends on every row having it. */
  rowHeight?: number
  /** When idle, prefetch what Previous/Next week would show (on by default). */
  prefetchAdjacent?: boolean
}

/** True where the header can follow the body's sideways scroll in CSS (scroll-driven animations). */
const HEADER_FOLLOWS_IN_CSS = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timeline: scroll()')

/**
 * Publish how far the body can scroll sideways as --grid-scroll-max on the
 * grid frame: the header's scroll-driven animation maps 0..100% of the body's
 * scroll to 0..that many px. Changes only on resize or a new range.
 */
function useScrollMax(bodyRef: RefObject<HTMLDivElement | null>, columns: number) {
  useLayoutEffect(() => {
    const body = bodyRef.current
    const frame = body?.parentElement
    if (!body || !frame) return
    const measure = () => frame.style.setProperty('--grid-scroll-max', `${Math.max(0, body.scrollWidth - body.clientWidth)}px`)
    measure()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    ro?.observe(body)
    if (body.firstElementChild) ro?.observe(body.firstElementChild)
    return () => ro?.disconnect()
  }, [bodyRef, columns])
}

/** Fallback when the --row-h token can't be read (e.g. jsdom). */
const ROW_HEIGHT = 56

/** Row height from the --row-h CSS token, so CSS and virtualization agree. */
function cssRowHeight(): number {
  if (typeof document === 'undefined') return ROW_HEIGHT
  const px = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-h'))
  return Number.isFinite(px) && px > 0 ? px : ROW_HEIGHT
}
/** Placeholder rows before the first page, and after the last loaded row while more exist. */
const INITIAL_SKELETON_ROWS = 12
const TAIL_SKELETON_ROWS = 3

type Failure = SaveFailure & { seq: number }

// CapacityGrid renders one row per person and one column per week, showing
// how allocated each person is and making over-allocation obvious.
//
// Data comes through ./data: people a page at a time (infinite scroll), cells
// cached per (page of people, week) and fetched only for pages on screen.
// Rows are virtualized against the page scroll, so a list of 100k people
// renders ~30 rows and the table is the page (no nested scroll box). The
// header is its own strip, sticky under the page's filter bar and kept in
// step with the body's sideways scroll; a scrollbar pinned to the bottom of
// the screen drives that sideways scroll (the body's own would sit below
// rows that infinite scroll never lets you reach).
// Edits are optimistic; see useUpdateWeeklyHours.
export function CapacityGrid({
  from,
  to,
  pageSize = PEOPLE_PAGE_SIZE,
  q = '',
  overOnly = false,
  rowHeight: rowHeightProp,
  prefetchAdjacent = true,
}: Props) {
  const [rowHeight] = useState(() => rowHeightProp ?? cssRowHeight())
  const [opened, setOpened] = useState<OpenedCell | null>(null)
  const closeBreakdown = useCallback(() => setOpened(null), [])
  const weeks = useMemo(() => weeksBetween(from, to), [from, to])

  const people = usePeople({ q, overOnly, from, to, pageSize })
  const summary = useSummary({ from, to, q })
  const pages = people.data?.pages
  const loaded = useMemo(() => pages?.reduce((n, p) => n + p.people.length, 0) ?? 0, [pages])
  const total = pages?.[0]?.total ?? 0
  const hasMore = !!people.hasNextPage

  const count = pages ? loaded + (hasMore ? TAIL_SKELETON_ROWS : 0) : INITIAL_SKELETON_ROWS
  const v = useVirtualRows({ count, rowHeight })

  // A new filter is a new list: start it at the top.
  const { scrollToTop } = v
  useEffect(() => scrollToTop(), [q, overOnly, scrollToTop])

  // Load the next page while the last loaded row is still ~2 screens away,
  // so scrolling rarely reaches the skeleton rows.
  const { fetchNextPage, isFetching, isPlaceholderData } = people
  useEffect(() => {
    if (hasMore && !isFetching && !isPlaceholderData && loaded - v.visibleEnd < 2 * v.viewportRows) {
      void fetchNextPage()
    }
  }, [hasMore, isFetching, isPlaceholderData, loaded, v.visibleEnd, v.viewportRows, fetchNextPage])

  // Every page is full but the last, so row r lives in page floor(r / size).
  const rowAt = (r: number): { person: Person; chunk: number[] } | undefined => {
    const page = pages?.[Math.floor(r / pageSize)]
    const person = page?.people[r % pageSize]
    return page && person ? { person, chunk: pageIds(page) } : undefined
  }

  // Cells only for the pages that have a rendered row.
  const firstChunk = Math.floor(v.start / pageSize)
  const lastChunk = Math.floor((Math.min(v.end, loaded) - 1) / pageSize)
  const chunks = useMemo(
    () => (pages ?? []).slice(firstChunk, Math.max(firstChunk, lastChunk + 1)).map(pageIds),
    [pages, firstChunk, lastChunk],
  )
  const cells = useChunkCells(chunks, weeks)
  usePrefetchNeighbours({
    people: { q, overOnly, from, to, pageSize },
    chunks,
    weeks,
    // Never compete with what's on screen: only once it has all arrived.
    ready: !!pages && !isFetching && !isPlaceholderData && cells.settled,
    enabled: prefetchAdjacent,
  })

  // ---- editing ----
  const save = useUpdateWeeklyHours({ from, to })
  const pending = usePendingHours()
  const [failures, setFailures] = useState<ReadonlyMap<number, Failure>>(new Map())
  const [toast, setToast] = useState<ToastData | null>(null)
  const seq = useRef(0)
  const { mutateAsync } = save

  const clearFailure = useCallback((id: number) => {
    setFailures((m) => {
      if (!m.has(id)) return m
      const next = new Map(m)
      next.delete(id)
      return next
    })
  }, [])

  const saveHours = useCallback(
    (person: Person, hours: number) => {
      clearFailure(person.id)
      setToast(null) // don't leave an earlier "saved" next to a new attempt
      mutateAsync({ person, hours }).then(
        (res) => {
          const saved = res.person
          setToast({
            id: ++seq.current,
            message: `${saved.name}: ${formatHours(person.weeklyHours)}h → ${formatHours(saved.weeklyHours)}h/week`,
            action: { label: 'Undo', onClick: () => saveHours(saved, person.weeklyHours) },
          })
        },
        (err: unknown) => {
          setFailures((m) =>
            new Map(m).set(person.id, { draft: String(hours), message: saveFailureMessage(err), seq: ++seq.current }),
          )
        },
      )
    },
    [mutateAsync, clearFailure],
  )
  const dismissToast = useCallback(() => setToast(null), [])

  // ---- sideways scroll: body, header strip and the pinned scrollbar move together ----
  //
  // Trackpads and touch scroll the body on the compositor thread; a header
  // that follows via a JS scroll handler trails it by a frame, so mid-scroll
  // the header's columns don't line up with the body's at the pinned column.
  // Where supported, a CSS scroll-driven animation moves the header from the
  // body's scroll position on the compositor instead (styles/grid.css), and
  // JS only publishes how far the body can scroll. Elsewhere, JS syncs it.
  const headRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const syncScroll = useCallback((source: HTMLElement) => {
    const targets = HEADER_FOLLOWS_IN_CSS ? [bodyRef.current, barRef.current] : [headRef.current, bodyRef.current, barRef.current]
    for (const el of targets) {
      if (el && el !== source && el.scrollLeft !== source.scrollLeft) el.scrollLeft = source.scrollLeft
    }
  }, [])
  useScrollMax(bodyRef, weeks.length)
  // Header and body are separate tables; the same columns and minimum width
  // make them lay out identically.
  const tableStyle: CSSProperties = {
    minWidth: `calc(var(--col-name-w) + var(--col-hours-w) + ${weeks.length} * var(--col-week-min))`,
  }

  const thisWeek = mondayOf(today())
  const colSpan = 2 + weeks.length
  const showTable = !pages || loaded > 0

  const rows = []
  for (let r = v.start; r < v.end; r++) {
    const row = r < loaded ? rowAt(r) : undefined
    if (!row) {
      rows.push(<SkeletonRow key={`skeleton-${r}`} weeks={weeks} height={rowHeight} />)
      continue
    }
    const { person, chunk } = row
    const weekCells = weeks.map((w) => cells.get(chunk, w)?.[person.id])
    rows.push(
      <PersonRow
        key={person.id}
        person={person}
        weeks={weeks}
        cells={weekCells}
        thisWeek={thisWeek}
        height={rowHeight}
        pending={pending.has(person.id)}
        failure={failures.get(person.id)}
        onSave={saveHours}
        onCancel={clearFailure}
        onOpenCell={setOpened}
      />,
    )
  }

  // Weeks in the current year don't repeat it; any other year is shown on
  // every column it applies to. If any column shows a year, all keep the
  // year line so month labels stay aligned; if none does, there's no year
  // line and the month sits vertically centred. Row height is fixed either way.
  const currentYear = thisWeek.slice(0, 4)
  const anyYear = weeks.some((w) => showsYear(w, currentYear))
  const headerCells = (
    <tr>
      <th scope="col" className="col-name">
        Person
      </th>
      <th scope="col" className="col-hours">
        Hours / week
      </th>
      {weeks.map((w) => (
        <th key={w} scope="col" className={`col-week${w === thisWeek ? ' is-current' : ''}`} title={`Week of ${formatDate(w)}`}>
          {formatMonthDay(w)}
          {showsYear(w, currentYear) ? (
            <span className="year">{w.slice(0, 4)}</span>
          ) : (
            // Keep the year line's space so every month label sits on the same line.
            anyYear && (
              <span className="year" aria-hidden="true">
                {'\u00a0'}
              </span>
            )
          )}
        </th>
      ))}
    </tr>
  )

  return (
    <section className="capacity">
      <div className="status toast-region" role="status" aria-live="polite">
        <Toast toast={toast} onDismiss={dismissToast} />
      </div>

      {people.isError && (
        <div className="banner" role="alert">
          <span>{pages ? `Showing the last loaded data. ${people.error.message}` : people.error.message}</span>
          <button type="button" onClick={() => void people.refetch()}>
            Retry
          </button>
        </div>
      )}
      {cells.isError && (
        <div className="banner" role="alert">
          <span>Some weeks didn't load. {cells.error?.message}</span>
          <button type="button" onClick={cells.retry}>
            Retry
          </button>
        </div>
      )}

      <SummaryBar summary={summary.data} loading={summary.isFetching} />
      <p className="visually-hidden" aria-live="polite">
        {summaryText(summary.data, q)}
      </p>

      {pages && loaded === 0 && !people.isFetching && (
        <p className="placeholder">
          {overOnly ? 'Nobody is over capacity in these weeks.' : q ? `No one matches “${q}”.` : 'No people to show.'}
        </p>
      )}

      {/* Above the table: with infinite scroll the bottom of the list may never be reached. */}
      {showTable && (
        <div className="grid-caption">
          {pages && total > 0 && (
            <span className="row-count">
              {total} {total === 1 ? 'person' : 'people'}
            </span>
          )}
          <Legend />
        </div>
      )}
      {showTable && (
        <div className={`grid-frame${isPlaceholderData ? ' is-loading' : ''}`} aria-busy={people.isFetching}>
          {/* Visual header: sticky under the page's filter bar. Screen readers use the body table's own header.
              The outer strip is square and page-coloured so nothing shows past the inner card's rounded corners. */}
          <div className="grid-head" aria-hidden="true">
            <div className="grid-head-inner" ref={headRef}>
              <table className="grid" style={tableStyle}>
                <Columns weeks={weeks} />
                <thead>{headerCells}</thead>
              </table>
            </div>
          </div>
          <div className="grid-body" ref={bodyRef} onScroll={(e) => syncScroll(e.currentTarget)}>
            <table className="grid" style={tableStyle} aria-rowcount={pages ? total + 1 : undefined}>
              <Columns weeks={weeks} />
              <thead className="sr-head">{headerCells}</thead>
              <tbody ref={v.ref}>
                {v.padTop > 0 && <SpacerRow height={v.padTop} colSpan={colSpan} />}
                {rows}
                {v.padBottom > 0 && <SpacerRow height={v.padBottom} colSpan={colSpan} />}
              </tbody>
            </table>
          </div>
          <div className="grid-hscroll" ref={barRef} onScroll={(e) => syncScroll(e.currentTarget)} aria-hidden="true">
            <div style={{ ...tableStyle, width: '100%' }} />
          </div>
        </div>
      )}
      {opened && <BreakdownPopover cell={opened} onClose={closeBreakdown} />}
    </section>
  )
}

/** A week header shows its year when it isn't the current year. */
function showsYear(week: ISODate, currentYear: string): boolean {
  return week.slice(0, 4) !== currentYear
}

/** Shared column widths for the header and body tables (table-layout: fixed). */
function Columns({ weeks }: { weeks: readonly ISODate[] }) {
  return (
    <colgroup>
      <col className="col-name" />
      <col className="col-hours" />
      {weeks.map((w) => (
        <col key={w} className="col-week" />
      ))}
    </colgroup>
  )
}

function summaryText(s: { people: number; overPeople: number } | undefined, q: string): string {
  if (!s) return ' ' // hold the line's height until it arrives
  if (s.people === 0) return ' '
  const who = q ? ` matching “${q}”` : ''
  if (s.overPeople === 0) return `Nobody${who} is over capacity in these weeks.`
  return `${s.overPeople} of ${s.people} people${who} are over capacity in at least one week.`
}

type RowProps = {
  person: Person
  weeks: ISODate[]
  cells: (WeekCell | undefined)[]
  thisWeek: ISODate
  height: number
  pending: boolean
  failure: Failure | undefined
  onSave: (person: Person, hours: number) => void
  onCancel: (id: number) => void
  onOpenCell: (cell: OpenedCell) => void
}

/** A grid cell whose project breakdown is open, and the element to anchor it to. */
type OpenedCell = { person: Person; week: ISODate; cell: WeekCell; anchor: HTMLElement }

/** Fill of the cell's utilisation bar: share of capacity used (capped by CSS at 1). */
function loadOf(cell: WeekCell): number {
  if (cell.capacity > 0) return cell.allocated / cell.capacity
  return cell.allocated > 0 ? 1 : 0
}

/** Per-project hours for one cell, fetched only while open (and cached after). */
function BreakdownPopover({ cell, onClose }: { cell: OpenedCell; onClose: () => void }) {
  const projects = usePersonProjects(cell.person.id, cell.week, true)
  return (
    <Popover anchor={cell.anchor} onClose={onClose} label={`${cell.person.name}, week breakdown`}>
      <CellBreakdown
        personName={cell.person.name}
        week={cell.week}
        data={
          projects.data && {
            allocatedHours: projects.data.allocatedHours,
            capacityHours: cell.cell.capacity,
            projects: projects.data.projects,
          }
        }
        loading={projects.isPending}
        error={projects.isError ? projects.error.message : null}
      />
    </Popover>
  )
}

function PersonRow({
  person,
  weeks,
  cells,
  thisWeek,
  height,
  pending,
  failure,
  onSave,
  onCancel,
  onOpenCell,
}: RowProps) {
  return (
    <tr style={{ height }} className={pending ? 'is-pending' : undefined}>
      <th scope="row" className="col-name" dir="auto">
        {person.name}
      </th>
      <td className="col-hours">
        <WeeklyHoursEditor
          key={failure ? `failed-${failure.seq}` : 'idle'}
          name={person.name}
          weeklyHours={person.weeklyHours}
          failure={failure}
          onSave={(h) => onSave(person, h)}
          onCancel={() => onCancel(person.id)}
        />
      </td>
      {weeks.map((w, i) => {
        const cell = cells[i]
        const current = w === thisWeek ? ' is-current' : ''
        if (!cell) {
          return (
            <td key={w} className={`cell cell-loading${current}`}>
              <span className="cell-skeleton" aria-hidden="true" />
              <span className="visually-hidden">Loading</span>
            </td>
          )
        }
        return (
          <td
            key={w}
            className={`cell tone-${cellTone(cell)}${current}${pending ? ' is-pending' : ''}`}
            title={pending ? `${describeCell(cell)} (saving…)` : describeCell(cell)}
            style={{ '--load': loadOf(cell) } as CSSProperties}
          >
            <button
              type="button"
              className="cell-button"
              onClick={(e) => onOpenCell({ person, week: w, cell, anchor: e.currentTarget })}
              aria-label={`${person.name}, week of ${formatDate(w)}: ${describeCell(cell)}. Show projects`}
            >
              {cell.overAllocated && (
                <span className="over-mark" aria-hidden="true">
                  ▲
                </span>
              )}
              <span className="alloc">{formatHours(cell.allocated)}</span>
              <span className="cap">/{formatHours(cell.capacity)}</span>
              <span className="visually-hidden">{cell.overAllocated ? ' hours, over capacity' : ' hours'}</span>
            </button>
          </td>
        )
      })}
    </tr>
  )
}

function SkeletonRow({ weeks, height }: { weeks: ISODate[]; height: number }) {
  return (
    <tr className="skeleton-row" style={{ height }} aria-hidden="true">
      <th className="col-name">
        <span className="skeleton-bar" />
      </th>
      <td className="col-hours">
        <span className="skeleton-bar" />
      </td>
      {weeks.map((w) => (
        <td key={w} className="cell cell-loading">
          <span className="cell-skeleton" />
        </td>
      ))}
    </tr>
  )
}

function SpacerRow({ height, colSpan }: { height: number; colSpan: number }) {
  return (
    <tr className="spacer-row" aria-hidden="true" style={{ height }}>
      <td colSpan={colSpan} style={{ padding: 0, border: 0 }} />
    </tr>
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
