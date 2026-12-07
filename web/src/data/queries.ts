import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import {
  FIRST_PAGE,
  fetchCells,
  fetchPeoplePage,
  fetchPersonProjects,
  fetchSummary,
  type PageParam,
  type PeoplePage,
} from '../api'
import { addDays, type ISODate } from '../dates'
import { chunkKey, createCellLoader, type ChunkCells } from './cellLoader'

/** People per page and per cell chunk: one page of people is one chunk of cells. */
export const PEOPLE_PAGE_SIZE = 100

/** People and cells only change through edits, which update the cache directly. */
const LONG_STALE = 5 * 60_000

export const keys = {
  people: ['people'] as const,
  peopleList: (f: { q: string; overOnly: boolean; from?: ISODate; to?: ISODate; pageSize: number }) =>
    ['people', f] as const,
  cells: ['cells'] as const,
  cell: (ids: readonly number[], week: ISODate) => ['cells', chunkKey(ids), week] as const,
  summary: (p: { from: ISODate; to: ISODate; q: string }) => ['summary', p] as const,
  projects: (id: number, week: ISODate) => ['projects', id, week] as const,
}

export type PeopleData = InfiniteData<PeoplePage, PageParam>

// ---- people ---------------------------------------------------------------

export type PeopleOptions = {
  q: string
  /** Only people over capacity somewhere in [from, to]; the range joins the key only then. */
  overOnly?: boolean
  from: ISODate
  to: ISODate
  pageSize?: number
}

/** The people list as query options, shared by the grid and the neighbour prefetch. */
export function peopleQuery({ q, overOnly = false, from, to, pageSize = PEOPLE_PAGE_SIZE }: PeopleOptions) {
  const filter = { q, overOnly, from, to }
  return infiniteQueryOptions({
    queryKey: keys.peopleList(overOnly ? { q, overOnly, from, to, pageSize } : { q, overOnly, pageSize }),
    queryFn: ({ pageParam, signal }) => fetchPeoplePage(filter, pageParam, pageSize, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (last: PeoplePage) => last.next ?? undefined,
    staleTime: LONG_STALE,
  })
}

/** People matching a search, a page at a time. `fetchNextPage` loads more. */
export function usePeople(opts: PeopleOptions) {
  return useInfiniteQuery({
    ...peopleQuery(opts),
    placeholderData: keepPreviousData,
    // A focus refetch of an infinite query refetches every loaded page in
    // sequence — hundreds after a long scroll. Edits patch this cache instead.
    refetchOnWindowFocus: false,
  })
}

/** Stable id list per page object, so query inputs don't change on every render. */
const idsOfPage = new WeakMap<PeoplePage, number[]>()
export function pageIds(page: PeoplePage): number[] {
  let ids = idsOfPage.get(page)
  if (!ids) idsOfPage.set(page, (ids = page.people.map((p) => p.id)))
  return ids
}

// ---- cells ----------------------------------------------------------------

/** Shared by every component in the app, so their loads batch together. */
export const cellLoader = createCellLoader((ids, from, to) => fetchCells(ids, from, to))

export function cellQuery(ids: readonly number[], week: ISODate) {
  return queryOptions({
    queryKey: keys.cell(ids, week),
    queryFn: () => cellLoader.load(ids, week),
    staleTime: LONG_STALE,
  })
}

export type CellsView = {
  /** Cells for a chunk in a week, once loaded. */
  get: (ids: readonly number[], week: ISODate) => ChunkCells | undefined
  isError: boolean
  error: Error | null
  /** Every requested chunk-week has loaded or failed, and none is fetching. */
  settled: boolean
  /** Refetches only the chunk-weeks that failed. */
  retry: () => void
}

/**
 * Cells for each (chunk, week). Each pair is its own cached query, so a week
 * seen before costs nothing and a new week costs one request per chunk.
 */
export function useChunkCells(chunks: readonly (readonly number[])[], weeks: readonly ISODate[]): CellsView {
  const combine = useCallback(
    (results: UseQueryResult<ChunkCells, Error>[]): CellsView => {
      const byKey = new Map<string, ChunkCells>()
      let i = 0
      for (const ids of chunks) {
        const k = chunkKey(ids)
        for (const w of weeks) {
          const d = results[i++].data
          if (d) byKey.set(`${k}|${w}`, d)
        }
      }
      const failed = results.filter((r) => r.isError)
      return {
        get: (ids, week) => byKey.get(`${chunkKey(ids)}|${week}`),
        isError: failed.length > 0,
        settled: results.every((r) => r.status !== 'pending' && !r.isFetching),
        error: failed[0]?.error ?? null,
        retry: () => failed.forEach((r) => void r.refetch()),
      }
    },
    [chunks, weeks],
  )
  return useQueries({ queries: chunks.flatMap((ids) => weeks.map((w) => cellQuery(ids, w))), combine })
}

/**
 * Makes "Previous week" and "Next week" instant: prefetches exactly what the
 * screen would show after either press, without scrolling.
 *
 * - Only the one newly exposed week each way, for the chunks on screen; the
 *   other weeks are the visible ones, already cached. An over-only list
 *   depends on the range, so there the shifted first page of people (and its
 *   cells) is prefetched instead.
 * - Waits until the visible queries have settled (`ready`), then runs in an
 *   idle callback — a later tick than the visible load, so the loader sends
 *   it as its own low-priority request(s) instead of widening the visible one.
 * - prefetchQuery respects staleTime, so fresh neighbours cost nothing. A
 *   range or search change before the callback runs cancels it.
 */
export function usePrefetchNeighbours({
  people,
  chunks,
  weeks,
  ready,
  enabled = true,
}: {
  people: PeopleOptions
  chunks: readonly (readonly number[])[]
  weeks: readonly ISODate[]
  ready: boolean
  enabled?: boolean
}) {
  const qc = useQueryClient()
  const { q, overOnly = false, from, to, pageSize } = people
  useEffect(() => {
    if (!enabled || !ready || weeks.length === 0) return
    return whenIdle(() => {
      for (const shift of [-1, 1]) {
        if (!overOnly) {
          const exposed = addDays(shift < 0 ? weeks[0] : weeks[weeks.length - 1], 7 * shift)
          for (const ids of chunks) void qc.prefetchQuery(cellQuery(ids, exposed))
          continue
        }
        const list = peopleQuery({ q, overOnly, pageSize, from: addDays(from, 7 * shift), to: addDays(to, 7 * shift) })
        const shifted = weeks.map((w) => addDays(w, 7 * shift))
        void qc.prefetchInfiniteQuery(list).then(() => {
          const first = qc.getQueryData(list.queryKey)?.pages[0]
          if (first?.people.length) for (const w of shifted) void qc.prefetchQuery(cellQuery(pageIds(first), w))
        })
      }
    })
  }, [qc, enabled, ready, chunks, weeks, q, overOnly, from, to, pageSize])
}

function whenIdle(fn: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const h = window.requestIdleCallback(fn, { timeout: 2000 })
    return () => window.cancelIdleCallback(h)
  }
  const t = setTimeout(fn, 200)
  return () => clearTimeout(t)
}

/** Every cached chunk-week that contains this person. */
export function cellQueriesFor(qc: QueryClient, id: number) {
  return qc
    .getQueryCache()
    .findAll({ queryKey: keys.cells, predicate: (q) => hasPerson(q.state.data, id) })
}

function hasPerson(data: unknown, id: number): data is ChunkCells {
  return !!data && typeof data === 'object' && id in data
}

// ---- summary and breakdown ------------------------------------------------

/** Totals for everyone matching q over [from, to]: headcount, over-capacity count, hours. */
export function useSummary({ from, to, q }: { from: ISODate; to: ISODate; q: string }) {
  return useQuery({
    queryKey: keys.summary({ from, to, q }),
    queryFn: ({ signal }) => fetchSummary({ from, to, q }, signal),
    placeholderData: keepPreviousData,
  })
}

/** Projects behind one person's week. Fetches only while `enabled` (e.g. a popover is open). */
export function usePersonProjects(id: number, week: ISODate, enabled: boolean) {
  return useQuery({
    queryKey: keys.projects(id, week),
    queryFn: ({ signal }) => fetchPersonProjects(id, week, signal),
    enabled,
  })
}
