import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Person } from './api'
import { CapacityGrid } from './CapacityGrid'
import { createQueryClient } from './data/queryClient'
import { weeksBetween } from './data/weeks'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type PatchHandler = (id: number, hours: number) => Response | Promise<Response>

/**
 * A fake of the split API over an in-memory team. Ana is booked 40h in the
 * week of 2025-12-29 and 30h the week after; everyone else is free.
 */
function fakeServer({ total = 1 }: { total?: number } = {}) {
  const people: Person[] = [{ id: 1, name: 'Ana Ferreira', weeklyHours: 40 }]
  for (let i = 2; i <= total; i++) people.push({ id: i, name: `Person ${String(i).padStart(5, '0')}`, weeklyHours: 40 })
  const byId = new Map(people.map((p) => [p.id, p]))
  const allocated = (id: number, week: string) => (id !== 1 ? 0 : week === '2025-12-29' ? 40 : week === '2026-01-05' ? 30 : 0)
  const cell = (id: number, week: string) => {
    const a = allocated(id, week)
    const cap = byId.get(id)!.weeklyHours
    return { allocated: a, capacity: cap, overAllocated: a > cap }
  }
  const server = {
    people,
    /** Override to fail or delay saves. Default: store and answer. */
    patch: null as PatchHandler | null,
    /** When set, cell requests wait for it. */
    cellsGate: null as Promise<void> | null,
    async handle(url: string, init?: RequestInit): Promise<Response> {
      const u = new URL(url, 'http://test')
      const qs = u.searchParams
      if (init?.method === 'PATCH') {
        const id = Number(u.pathname.split('/').pop())
        const hours = JSON.parse(String(init.body)).weeklyHours as number
        if (server.patch) return server.patch(id, hours)
        return server.store(id, hours, qs.get('from')!, qs.get('to')!)
      }
      if (u.pathname === '/api/people') {
        // Keyset paging like the API: an opaque cursor naming the last person shown.
        if (qs.has('offset')) return json(400, { error: 'the client pages by cursor' })
        const after = qs.get('after')
        const start = after === null ? 0 : people.findIndex((p) => `c${p.id}` === after) + 1
        const limit = Number(qs.get('limit') ?? 50)
        const page = people.slice(start, start + limit)
        const more = start + limit < people.length
        return json(200, { total: people.length, people: page, nextCursor: more ? `c${page[page.length - 1].id}` : null })
      }
      if (u.pathname === '/api/capacity/summary') {
        return json(200, { from: qs.get('from'), to: qs.get('to'), people: people.length, overPeople: 0, allocatedHours: 0, capacityHours: 0 })
      }
      if (u.pathname === '/api/capacity') {
        if (server.cellsGate) await server.cellsGate
        const weeks = weeksBetween(qs.get('from')!, qs.get('to')!)
        const ids = qs.get('ids')!.split(',').map(Number)
        return json(200, {
          from: weeks[0],
          to: qs.get('to'),
          weeks,
          people: ids.map((id) => ({ id, weeks: weeks.map((w) => cell(id, w)) })),
        })
      }
      const projects = u.pathname.match(/^\/api\/people\/(\d+)\/projects$/)
      if (projects) {
        const id = Number(projects[1])
        const week = weeksBetween(qs.get('week')!, qs.get('week')!)[0]
        const hours = allocated(id, week)
        return json(200, { week, allocatedHours: hours, projects: hours ? [{ id: 1, name: 'Atlas', hours }] : [] })
      }
      return json(404, { error: 'not found' })
    },
    store(id: number, hours: number, from: string, to: string): Response {
      const p = byId.get(id)!
      p.weeklyHours = hours
      const weeks = weeksBetween(from, to)
      return json(200, { person: { ...p }, from, to, weeks, cells: weeks.map((w) => cell(id, w)) })
    },
  }
  return server
}

let fetchMock: ReturnType<typeof vi.fn>
let server: ReturnType<typeof fakeServer>

function serve(s: ReturnType<typeof fakeServer>) {
  server = s
  fetchMock.mockImplementation((url: string, init?: RequestInit) => server.handle(url, init))
}

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  serve(fakeServer())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const RANGE = { from: '2025-12-29', to: '2026-01-11' }

function renderGrid(props: Partial<ComponentProps<typeof CapacityGrid>> = {}) {
  const client = createQueryClient()
  const ui = (p: Partial<ComponentProps<typeof CapacityGrid>>) => (
    <QueryClientProvider client={client}>
      <CapacityGrid {...RANGE} prefetchAdjacent={false} {...props} {...p} />
    </QueryClientProvider>
  )
  const r = render(ui({}))
  return { rerender: (p: Partial<ComponentProps<typeof CapacityGrid>>) => r.rerender(ui(p)), client }
}

const urls = () => fetchMock.mock.calls.map(([url]) => String(url))
const patchCalls = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
const getCalls = () => fetchMock.mock.calls.filter(([, init]) => !init?.method)
const cellCalls = () => urls().filter((u) => u.startsWith('/api/capacity?'))
const summaryCalls = () => urls().filter((u) => u.startsWith('/api/capacity/summary'))
const peopleCalls = () => urls().filter((u) => u.startsWith('/api/people?'))

/** Resolves when a function is called; lets a test hold a PATCH open. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

async function editHours(value: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit weekly hours for Ana Ferreira' }))
  fireEvent.change(screen.getByLabelText('Weekly hours for Ana Ferreira'), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
}

const anaRow = () => screen.getByRole('row', { name: /Ana Ferreira/ })
const anaCells = () => within(anaRow()).getAllByRole('cell').slice(1) // [0] is the hours editor

async function loaded() {
  await waitFor(() => expect(anaCells()[0]).toHaveTextContent('40/40'))
}

describe('CapacityGrid loading', () => {
  it('first load: one request each for people, cells and summary', async () => {
    renderGrid()
    await loaded()
    await waitFor(() => expect(summaryCalls()).toHaveLength(1))
    expect(peopleCalls()).toHaveLength(1)
    expect(cellCalls()).toEqual(['/api/capacity?from=2025-12-29&to=2026-01-11&ids=1'])
    expect(anaCells()[1]).toHaveTextContent('30/40')
  })

  it('next week fetches only the new week; going back costs nothing', async () => {
    const { rerender } = renderGrid()
    await loaded()
    await waitFor(() => expect(summaryCalls()).toHaveLength(1))

    rerender({ from: '2026-01-05', to: '2026-01-18' })
    await waitFor(() => expect(anaCells()[1]).toHaveTextContent('0/40'))
    expect(cellCalls()).toHaveLength(2)
    expect(cellCalls()[1]).toBe('/api/capacity?from=2026-01-12&to=2026-01-18&ids=1')
    expect(peopleCalls()).toHaveLength(1) // the list doesn't depend on the range
    await waitFor(() => expect(summaryCalls()).toHaveLength(2))

    const before = fetchMock.mock.calls.length
    rerender(RANGE)
    await loaded()
    expect(fetchMock.mock.calls.length).toBe(before)
  })

  it('prefetches what Previous/Next week would show, only after the visible data has arrived', async () => {
    const visible = deferred<void>()
    server.cellsGate = visible.promise
    const { rerender } = renderGrid({ prefetchAdjacent: true })
    await waitFor(() => expect(cellCalls()).toHaveLength(1))
    // Well past the idle fallback (200 ms): nothing else goes out while the visible cells are in flight.
    await new Promise((r) => setTimeout(r, 400))
    expect(cellCalls()).toHaveLength(1)

    server.cellsGate = null
    visible.resolve()
    await loaded()
    // One request per neighbour, each just the newly exposed week, separate from the visible one.
    await waitFor(() => expect(cellCalls()).toHaveLength(3))
    expect(cellCalls().slice(1).sort()).toEqual([
      '/api/capacity?from=2025-12-22&to=2025-12-28&ids=1',
      '/api/capacity?from=2026-01-12&to=2026-01-18&ids=1',
    ])
    expect(peopleCalls()).toHaveLength(1) // the list doesn't depend on the range

    // Next week renders from cache: no request for its cells or people...
    rerender({ prefetchAdjacent: true, from: '2026-01-05', to: '2026-01-18' })
    expect(anaCells()[1]).toHaveTextContent('0/40')
    expect(cellCalls()).toHaveLength(3)
    // ...and once settled, prefetches its own next neighbour (the previous one is cached).
    await waitFor(() => expect(cellCalls()).toHaveLength(4))
    expect(cellCalls()[3]).toBe('/api/capacity?from=2026-01-19&to=2026-01-25&ids=1')
    await new Promise((r) => setTimeout(r, 400))
    expect(cellCalls()).toHaveLength(4)
    expect(peopleCalls()).toHaveLength(1)
  })

  it('with the over-only filter, also prefetches the shifted first page of people', async () => {
    const { rerender } = renderGrid({ prefetchAdjacent: true, overOnly: true })
    await loaded()
    await waitFor(() => expect(peopleCalls()).toHaveLength(3))
    expect(peopleCalls()).toContain('/api/people?limit=100&over=true&from=2025-12-22&to=2026-01-04')
    expect(peopleCalls()).toContain('/api/people?limit=100&over=true&from=2026-01-05&to=2026-01-18')
    await waitFor(() => expect(cellCalls()).toHaveLength(3))

    const before = { people: peopleCalls().length, cells: cellCalls().length }
    rerender({ prefetchAdjacent: false, overOnly: true, from: '2026-01-05', to: '2026-01-18' })
    expect(anaCells()[1]).toHaveTextContent('0/40')
    expect(peopleCalls()).toHaveLength(before.people)
    expect(cellCalls()).toHaveLength(before.cells)
  })

  it('renders only a window of rows for a long list, and loads more ahead of the scroll', async () => {
    serve(fakeServer({ total: 10_000 }))
    const { container } = render(
      <QueryClientProvider client={createQueryClient()}>
        <CapacityGrid {...RANGE} prefetchAdjacent={false} rowHeight={40} />
      </QueryClientProvider>,
    )
    await loaded()
    const personRows = () => container.querySelectorAll('tbody tr:not(.spacer-row):not(.skeleton-row)')
    expect(personRows().length).toBeGreaterThan(10)
    expect(personRows().length).toBeLessThan(40)
    expect(screen.getByText('10000 people')).toBeInTheDocument()
    expect(peopleCalls()).toHaveLength(1)
    expect(cellCalls()).toHaveLength(1) // one chunk of 100 people, both weeks

    // Scroll to row ~80 of the 100 loaded: the next page loads before the end.
    // The table is part of the page scroll: put row 0 80 rows above the viewport.
    const body = container.querySelector('.grid-body tbody') as HTMLElement
    const top = -80 * 40
    body.getBoundingClientRect = () => ({ top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) })
    act(() => {
      window.dispatchEvent(new Event('scroll'))
    })
    await waitFor(() => expect(peopleCalls()).toHaveLength(2))
    expect(peopleCalls()[1]).toContain('after=c100') // the cursor of the 100th person
    expect(await screen.findByText('Person 00081')).toBeInTheDocument()
    expect(screen.queryByText('Ana Ferreira')).not.toBeInTheDocument() // scrolled out, not rendered
    // Rows 72–103 span two chunks, so the second chunk's cells load too.
    await waitFor(() => expect(cellCalls()).toHaveLength(2))
  })
})

describe('CapacityGrid editing', () => {
  it('shows the new hours before the server answers, then the server’s numbers', async () => {
    const held = deferred<Response>()
    renderGrid()
    await loaded()
    await waitFor(() => expect(summaryCalls()).toHaveLength(1))
    server.patch = () => held.promise

    await editHours('32')

    // Optimistic: 40h against 32h is over, 30h is not, and the row is pending.
    await waitFor(() =>
      expect(within(anaRow()).getByRole('button', { name: /Edit weekly hours/ })).toHaveTextContent('32h'),
    )
    expect(anaCells()[0]).toHaveTextContent('40/32 hours, over capacity')
    expect(anaCells()[0]).toHaveClass('is-pending')
    expect(anaCells()[1]).toHaveTextContent('30/32 hours')
    expect(anaCells()[1]).not.toHaveTextContent('over')

    held.resolve(server.store(1, 32, RANGE.from, RANGE.to))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Ana Ferreira: 40h → 32h/week'))
    expect(anaCells()[0]).not.toHaveClass('is-pending')
    expect(anaCells()[0]).toHaveTextContent('40/32 hours, over capacity')

    // One PATCH carrying the visible range ±1 week (the prefetched neighbours);
    // its cells replace the preview, so no cell refetch. The summary refreshes
    // in the background.
    expect(patchCalls()).toHaveLength(1)
    expect(patchCalls()[0][0]).toBe('/api/people/1?from=2025-12-22&to=2026-01-18')
    await waitFor(() => expect(summaryCalls()).toHaveLength(2))
    expect(cellCalls()).toHaveLength(1)
    expect(peopleCalls()).toHaveLength(1)
  })

  it('refetches cached weeks that are off screen, in the background', async () => {
    const { rerender } = renderGrid()
    await loaded()
    rerender({ from: '2026-02-02', to: '2026-02-15' })
    await waitFor(() => expect(cellCalls()).toHaveLength(2))

    await editHours('32')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('40h → 32h/week'))
    // The two weeks seen earlier were not in the PATCH's range: one batched refetch.
    await waitFor(() => expect(cellCalls()).toHaveLength(3))
    expect(cellCalls()[2]).toBe('/api/capacity?from=2025-12-29&to=2026-01-11&ids=1')

    rerender(RANGE)
    expect(anaCells()[0]).toHaveTextContent('40/32 hours, over capacity')
  })

  it('rolls back and reopens the editor with the reason when a save fails', async () => {
    const held = deferred<Response>()
    renderGrid()
    await loaded()
    server.patch = () => held.promise

    await editHours('200')
    await waitFor(() =>
      expect(within(anaRow()).getByRole('button', { name: /Edit weekly hours/ })).toHaveTextContent('200h'),
    )
    const gets = getCalls().length

    held.resolve(json(400, { error: 'weeklyHours must be between 0 and 168' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. weeklyHours must be between 0 and 168')
    // The editor is open again with what the manager typed, ready to fix.
    expect(screen.getByLabelText('Weekly hours for Ana Ferreira')).toHaveValue(200)
    // The numbers are back as they were, nothing was refetched, nothing claims success.
    expect(anaCells()[0]).toHaveTextContent('40/40 hours')
    expect(anaCells()[0]).not.toHaveTextContent('over')
    expect(anaCells()[0]).not.toHaveClass('is-pending')
    expect(getCalls()).toHaveLength(gets)
    expect(screen.getByRole('status')).toHaveTextContent('')

    // Cancel closes it and shows the stored value.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(within(anaRow()).getByRole('button', { name: /Edit weekly hours/ })).toHaveTextContent('40h')
  })

  it('reports an unreachable server as such', async () => {
    renderGrid()
    server.patch = () => {
      throw new TypeError('Failed to fetch')
    }
    await editHours('32')
    expect(await screen.findByRole('alert')).toHaveTextContent("Not saved. Couldn't reach the server")
  })

  it('does not show server internals when the API is down', async () => {
    renderGrid()
    server.patch = () => json(502, { error: 'connect ECONNREFUSED' })
    await editHours('32')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not saved. The server is unavailable right now.')
    expect(alert).not.toHaveTextContent('ECONNREFUSED')
  })

  it('undoes a save with the same edit back to the old value', async () => {
    renderGrid()
    await loaded()
    await editHours('32')
    await waitFor(() => expect(anaCells()[0]).toHaveTextContent('40/32 hours, over capacity'))

    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))

    // Previewed before the server answers, then confirmed.
    await waitFor(() => expect(anaCells()[0]).toHaveTextContent('40/40 hours'))
    expect(patchCalls()).toHaveLength(2)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Ana Ferreira: 32h → 40h/week'))
    expect(patchCalls()).toHaveLength(2)
    expect(JSON.parse(String(patchCalls()[1][1].body))).toEqual({ weeklyHours: 40 })
    expect(server.people[0].weeklyHours).toBe(40)
    expect(anaCells()[0]).not.toHaveTextContent('over')
  })
})

const projectCalls = () => urls().filter((u) => /^\/api\/people\/\d+\/projects/.test(u))

describe('CapacityGrid manager tools', () => {
  it('opens a cell’s project breakdown, fetched once and then cached', async () => {
    renderGrid()
    const openWeek = async () =>
      fireEvent.click(await screen.findByRole('button', { name: /Ana Ferreira, week of .*29.*Show projects/ }))

    await openWeek()
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Atlas')).toBeInTheDocument()
    expect(projectCalls()).toEqual(['/api/people/1/projects?week=2025-12-29'])

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await openWeek()
    expect(await within(await screen.findByRole('dialog')).findByText('Atlas')).toBeInTheDocument()
    expect(projectCalls()).toHaveLength(1)
  })

  it('“Only over capacity” asks the API for the over-filtered list of this range', async () => {
    const { rerender } = renderGrid()
    await screen.findByText('Ana Ferreira')
    rerender({ overOnly: true }) // the switch lives in the page's filter bar
    await waitFor(() =>
      expect(peopleCalls().some((u) => /over=true/.test(u) && /from=2025-12-29/.test(u) && /to=2026-01-11/.test(u))).toBe(true),
    )
  })

  it('a quick pick saves straight away', async () => {
    renderGrid()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit weekly hours for Ana Ferreira' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Quick weekly hours for Ana Ferreira' })).getByRole('button', { name: '32h' }))
    await waitFor(() => expect(patchCalls()).toHaveLength(1))
    expect(JSON.parse(String(patchCalls()[0][1]!.body))).toEqual({ weeklyHours: 32 })
    expect(await within(anaRow()).findByRole('button', { name: 'Edit weekly hours for Ana Ferreira' })).toHaveTextContent('32h')
  })
})

describe('CapacityGrid header', () => {
  // "Current year" comes from today; pin it so the test doesn't depend on when it runs.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-10T12:00:00'))
  })
  afterEach(() => vi.useRealTimers())

  async function yearLines(from: string, to: string) {
    const { container } = render(
      <QueryClientProvider client={createQueryClient()}>
        <CapacityGrid from={from} to={to} prefetchAdjacent={false} />
      </QueryClientProvider>,
    )
    await screen.findByText('Ana Ferreira')
    return [...container.querySelectorAll('.grid-head th.col-week')].map((th) => th.querySelector('.year')?.textContent ?? null)
  }

  it('shows the year on every week outside the current year, keeping the line on the rest', async () => {
    // Two weeks in 2025, two in 2026 (the current year).
    expect(await yearLines('2025-12-22', '2026-01-18')).toEqual(['2025', '2025', '\u00a0', '\u00a0'])
  })

  it('drops the year line entirely when every week is in the current year', async () => {
    expect(await yearLines('2026-03-02', '2026-03-29')).toEqual([null, null, null, null])
  })

  it('shows the year on every column when the whole range is another year, not just the first', async () => {
    expect(await yearLines('2027-02-01', '2027-02-28')).toEqual(['2027', '2027', '2027', '2027'])
  })
})
