import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CapacityResponse } from './api'
import { CapacityGrid } from './CapacityGrid'

function view(weeklyHours: number): CapacityResponse {
  const week = (allocated: number) => ({ allocated, capacity: weeklyHours, overAllocated: allocated > weeklyHours })
  return {
    from: '2025-12-29',
    to: '2026-01-11',
    weeks: ['2025-12-29', '2026-01-05'],
    total: 1,
    limit: 50,
    offset: 0,
    people: [{ id: 1, name: 'Ana Ferreira', weeklyHours, weeks: [week(40), week(30)] }],
  }
}

/** Serves the split API from one combined view: /api/people then /api/capacity?ids=. */
function serveView(url: string, v: CapacityResponse): Response {
  if (url.startsWith('/api/people')) {
    return json(200, { total: v.total, limit: v.limit, offset: v.offset, people: v.people.map(({ weeks: _w, ...p }) => p) })
  }
  return json(200, { from: v.from, to: v.to, weeks: v.weeks, people: v.people.map((p) => ({ id: p.id, weeks: p.weeks })) })
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const patchCalls = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
const getCalls = () => fetchMock.mock.calls.filter(([, init]) => !init?.method)

async function editHours(value: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit weekly hours for Ana Ferreira' }))
  fireEvent.change(screen.getByLabelText('Weekly hours for Ana Ferreira'), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
}

function anaRow() {
  return screen.getByRole('row', { name: /Ana Ferreira/ })
}

describe('CapacityGrid editing', () => {
  it('shows why a save failed and leaves the numbers alone', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'PATCH' ? json(400, { error: 'weeklyHours must be between 0 and 168' }) : serveView(_url, view(40)),
    )
    render(<CapacityGrid from="2025-12-29" to="2026-01-11" />)

    await editHours('200')

    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. weeklyHours must be between 0 and 168')
    // The editor stays open with what the manager typed, ready to fix.
    expect(screen.getByLabelText('Weekly hours for Ana Ferreira')).toHaveValue(200)
    // Nothing was refetched, and nothing on screen claims the save happened.
    expect(getCalls()).toHaveLength(2)
    expect(within(anaRow()).queryByText(/over capacity/)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  it('reports an unreachable server as such', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') throw new TypeError('Failed to fetch')
      return serveView(_url, view(40))
    })
    render(<CapacityGrid from="2025-12-29" to="2026-01-11" />)

    await editHours('32')

    expect(await screen.findByRole('alert')).toHaveTextContent("Not saved. Couldn't reach the server")
  })

  it('does not show server internals when the API is down', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'PATCH' ? json(502, { error: 'connect ECONNREFUSED' }) : serveView(_url, view(40)),
    )
    render(<CapacityGrid from="2025-12-29" to="2026-01-11" />)

    await editHours('32')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not saved. The server is unavailable right now.')
    expect(alert).not.toHaveTextContent('ECONNREFUSED')
  })

  it('refetches after a save so dependent numbers are right', async () => {
    let hours = 40
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        hours = JSON.parse(String(init.body)).weeklyHours
        return json(200, { person: { id: 1, name: 'Ana Ferreira', weeklyHours: hours } })
      }
      return serveView(_url, view(hours))
    })
    render(<CapacityGrid from="2025-12-29" to="2026-01-11" />)

    await editHours('32')

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved Ana Ferreira: 32h per week.'))
    expect(patchCalls()).toHaveLength(1)
    expect(patchCalls()[0][0]).toBe('/api/people/1')
    expect(getCalls()).toHaveLength(4)
    // 40h against the new 32h capacity is now over; 30h is not.
    const cells = within(anaRow()).getAllByRole('cell')
    expect(cells[1]).toHaveTextContent('40/32 hours, over capacity')
    expect(cells[2]).toHaveTextContent('30/32 hours')
    expect(cells[2]).not.toHaveTextContent('over')
    expect(within(anaRow()).getByRole('button', { name: /Edit weekly hours/ })).toHaveTextContent('32h')
  })
})
