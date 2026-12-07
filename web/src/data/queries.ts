import {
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

/** People matching a search, a page at a time. `fetchNextPage` loads more. */
export function usePeople({ q, overOnly = false, from, to, pageSize = PEOPLE_PAGE_SIZE }: PeopleOptions) {
  const filter = { q, overOnly, from, to }
  return useInfiniteQuery({
    queryKey: keys.peopleList(overOnly ? { q, overOnly, from, to, pageSize } : { q, overOnly, pageSize }),
    queryFn: ({ pageParam, signal }) => fetchPeoplePage(filter, pageParam, pageSize, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: LONG_STALE,
    // A focus refetch of an infinite query refetches every loaded page in
    // sequence — hundreds after a long scroll. Edits patch this cache instead.
    refetchOnWindowFocus: false,
  })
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
        error: failed[0]?.error ?? null,
        retry: () => failed.forEach((r) => void r.refetch()),
      }
    },
    [chunks, weeks],
  )
  return useQueries({ queries: chunks.flatMap((ids) => weeks.map((w) => cellQuery(ids, w))), combine })
}

/**
 * When the browser is idle, loads the week before and after the range for
 * the chunks on screen, so the next "Previous/Next week" is instant.
 */
export function usePrefetchAdjacentWeeks(
  chunks: readonly (readonly number[])[],
  weeks: readonly ISODate[],
  enabled = true,
) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!enabled || chunks.length === 0 || weeks.length === 0) return
    const around = [addDays(weeks[0], -7), addDays(weeks[weeks.length - 1], 7)]
    return whenIdle(() => {
      for (const ids of chunks) for (const w of around) void qc.prefetchQuery(cellQuery(ids, w))
    })
  }, [qc, chunks, weeks, enabled])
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
