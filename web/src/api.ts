import type { ISODate } from './dates'

// Mirrors api/capacity.go. Each person's `weeks` has one cell per entry in
// the top-level `weeks`, in the same order.
export type WeekCell = {
  allocated: number
  capacity: number
  overAllocated: boolean
}

export type PersonCapacity = {
  id: number
  name: string
  weeklyHours: number
  weeks: WeekCell[]
}

export type CapacityResponse = {
  from: ISODate // widened to the Monday of the first week
  to: ISODate // widened to the Sunday of the last week
  weeks: ISODate[] // Monday of each week
  total: number
  limit: number
  offset: number
  people: PersonCapacity[]
}

export type Person = {
  id: number
  name: string
  weeklyHours: number
}

export type CapacityParams = {
  from: ISODate
  to: ISODate
  q: string
  limit: number
  offset: number
}

/** An API failure with a message fit to show a manager. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError("Couldn't reach the server. Check your connection and try again.", 0)
  }
  const body: unknown = await res.json().catch(() => null)
  if (res.status >= 500) {
    // Includes the dev proxy's 502 when the API is down. Server-side details
    // are not useful to a manager; the API logs them.
    throw new ApiError('The server is unavailable right now. Try again in a moment.', res.status)
  }
  if (!res.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `The request was rejected (${res.status}).`
    throw new ApiError(message, res.status)
  }
  return body as T
}

type PeoplePage = { total: number; limit: number; offset: number; people: Person[] }
type CellsResponse = { from: ISODate; to: ISODate; weeks: ISODate[]; people: { id: number; weeks: WeekCell[] }[] }

/**
 * One grid page: who (GET /api/people) then their cells (GET /api/capacity?ids=).
 * The API keeps the two apart so cells can later be cached per week; this
 * joins them into the shape the grid renders.
 */
export async function fetchCapacity(p: CapacityParams, signal?: AbortSignal): Promise<CapacityResponse> {
  const pq = new URLSearchParams({ limit: String(p.limit), offset: String(p.offset) })
  if (p.q) pq.set('q', p.q)
  const page = await request<PeoplePage>(`/api/people?${pq}`, { signal })

  if (page.people.length === 0) {
    // Nobody to show cells for; the grid renders its empty state.
    return { from: p.from, to: p.to, weeks: [], total: page.total, limit: page.limit, offset: page.offset, people: [] }
  }

  const cq = new URLSearchParams({ from: p.from, to: p.to, ids: page.people.map((x) => x.id).join(',') })
  const cells = await request<CellsResponse>(`/api/capacity?${cq}`, { signal })
  const byId = new Map(cells.people.map((c) => [c.id, c.weeks]))
  return {
    from: cells.from,
    to: cells.to,
    weeks: cells.weeks,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    people: page.people.map((person) => ({ ...person, weeks: byId.get(person.id) ?? [] })),
  }
}

/** Saves weekly hours. The API also returns fresh cells when given a range. */
export async function updateWeeklyHours(id: number, weeklyHours: number): Promise<Person> {
  const res = await request<{ person: Person }>(`/api/people/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weeklyHours }),
  })
  return res.person
}
