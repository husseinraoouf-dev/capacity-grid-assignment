import type { ISODate } from './dates'

// Raw HTTP calls, one function per endpoint. Caching, batching and optimistic
// updates live in ./data; nothing here knows about React.

/** One person-week. Mirrors capacity.Cell in the API. */
export type WeekCell = {
  allocated: number
  capacity: number
  overAllocated: boolean
}

export type Person = {
  id: number
  name: string
  weeklyHours: number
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

// ---- people ---------------------------------------------------------------

export type PeopleFilter = {
  q: string
  /** Only people over capacity in [from, to]. */
  overOnly: boolean
  from: ISODate
  to: ISODate
}

export type PeoplePage = {
  total: number
  people: Person[]
  /** What to pass back for the page after this one; null on the last page. */
  next: PageParam | null
}

/**
 * Where a page starts. Offsets today; switching to the API's keyset cursor is
 * a change to this type and to fetchPeoplePage only.
 */
export type PageParam = number
export const FIRST_PAGE: PageParam = 0

/** GET /api/people — one page of people, sorted by name. */
export async function fetchPeoplePage(
  f: PeopleFilter,
  page: PageParam,
  limit: number,
  signal?: AbortSignal,
): Promise<PeoplePage> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(page) })
  if (f.q) qs.set('q', f.q)
  if (f.overOnly) {
    qs.set('over', 'true')
    qs.set('from', f.from)
    qs.set('to', f.to)
  }
  const res = await request<{ total: number; limit: number; offset: number; people: Person[] }>(`/api/people?${qs}`, {
    signal,
  })
  const end = res.offset + res.people.length
  return { total: res.total, people: res.people, next: end < res.total && res.people.length > 0 ? end : null }
}

// ---- cells ----------------------------------------------------------------

export type CellsResponse = {
  from: ISODate
  to: ISODate
  weeks: ISODate[]
  people: { id: number; weeks: WeekCell[] }[]
}

/** GET /api/capacity — cells for `ids` (at most 500) across whole weeks. */
export function fetchCells(ids: readonly number[], from: ISODate, to: ISODate, signal?: AbortSignal) {
  const qs = new URLSearchParams({ from, to, ids: ids.join(',') })
  return request<CellsResponse>(`/api/capacity?${qs}`, { signal })
}

// ---- summary --------------------------------------------------------------

export type Summary = {
  from: ISODate
  to: ISODate
  people: number
  overPeople: number
  allocatedHours: number
  capacityHours: number
}

/** GET /api/capacity/summary — totals for everyone matching q. */
export function fetchSummary(p: { from: ISODate; to: ISODate; q: string }, signal?: AbortSignal) {
  const qs = new URLSearchParams({ from: p.from, to: p.to })
  if (p.q) qs.set('q', p.q)
  return request<Summary>(`/api/capacity/summary?${qs}`, { signal })
}

// ---- breakdown ------------------------------------------------------------

export type PersonProjects = {
  week: ISODate
  allocatedHours: number
  projects: { id: number; name: string; hours: number }[]
}

/** GET /api/people/{id}/projects — the projects behind one cell. */
export function fetchPersonProjects(id: number, week: ISODate, signal?: AbortSignal) {
  return request<PersonProjects>(`/api/people/${id}/projects?week=${encodeURIComponent(week)}`, { signal })
}

// ---- edits ----------------------------------------------------------------

export type UpdateWeeklyHoursResponse = {
  person: Person
  /** Present when a range was sent: the person's cells under the new hours. */
  weeks?: ISODate[]
  cells?: WeekCell[]
}

/** PATCH /api/people/{id}; with a range, the response carries fresh cells for it. */
export function updateWeeklyHours(id: number, weeklyHours: number, range?: { from: ISODate; to: ISODate }) {
  const qs = range ? `?${new URLSearchParams({ from: range.from, to: range.to })}` : ''
  return request<UpdateWeeklyHoursResponse>(`/api/people/${id}${qs}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weeklyHours }),
  })
}

// ---- legacy (removed once the grid reads through ./data) -------------------

export type PersonCapacity = Person & { weeks: WeekCell[] }
export type CapacityParams = { from: ISODate; to: ISODate; q: string; limit: number; offset: number }
export type CapacityResponse = {
  from: ISODate
  to: ISODate
  weeks: ISODate[]
  total: number
  limit: number
  offset: number
  people: PersonCapacity[]
}

export async function fetchCapacity(p: CapacityParams, signal?: AbortSignal): Promise<CapacityResponse> {
  const page = await fetchPeoplePage({ q: p.q, overOnly: false, from: p.from, to: p.to }, p.offset, p.limit, signal)
  const base = { total: page.total, limit: p.limit, offset: p.offset }
  if (page.people.length === 0) return { from: p.from, to: p.to, weeks: [], ...base, people: [] }
  const cells = await fetchCells(page.people.map((x) => x.id), p.from, p.to, signal)
  const byId = new Map(cells.people.map((c) => [c.id, c.weeks]))
  return {
    from: cells.from,
    to: cells.to,
    weeks: cells.weeks,
    ...base,
    people: page.people.map((person) => ({ ...person, weeks: byId.get(person.id) ?? [] })),
  }
}
