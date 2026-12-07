import { useMutation, useMutationState, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { updateWeeklyHours, type Person, type UpdateWeeklyHoursResponse, type WeekCell } from '../api'
import { addDays, type ISODate } from '../dates'
import { weeksBetween } from './weeks'
import type { ChunkCells } from './cellLoader'
import { cellQueriesFor, keys, type PeopleData } from './queries'

export type UpdateWeeklyHoursVars = {
  /** The person as shown when the edit was made; `weeklyHours` is the old value. */
  person: Person
  hours: number
}

type Context = {
  /** The person's own cell in each chunk-week touched, for a targeted rollback. */
  cells: { key: QueryKey; cell: WeekCell }[]
}

const mutationKey = ['weeklyHours'] as const

/**
 * Saves a person's weekly hours, optimistically.
 *
 * On submit every cached copy of the person (in every people list) and every
 * cached cell of theirs (in every week, seen or not) shows the new hours at
 * once, previewed with the same rule the server applies (over = allocated >
 * capacity). The PATCH carries the visible range ±1 week (what the neighbour
 * prefetch holds), and the server's cells for it replace the preview. Weeks outside it, the summary and over-only lists
 * are marked stale and refetched in the background.
 *
 * Rollback is targeted — the person's hours and their own cells, not a whole
 * snapshot — so pages or weeks that loaded during the request survive it.
 */
export function useUpdateWeeklyHours(range: { from: ISODate; to: ISODate }) {
  const qc = useQueryClient()
  return useMutation<UpdateWeeklyHoursResponse, Error, UpdateWeeklyHoursVars, Context>({
    mutationKey,
    mutationFn: ({ person, hours }) => updateWeeklyHours(person.id, hours, withNeighbours(range)),
    onMutate: async ({ person, hours }) => {
      // A people page in flight would land with the old hours on top of ours.
      await qc.cancelQueries({ queryKey: keys.people })
      setPersonHours(qc, person.id, hours)
      const cells: Context['cells'] = []
      for (const q of cellQueriesFor(qc, person.id)) {
        const data = q.state.data as ChunkCells
        const cell = data[person.id]
        cells.push({ key: q.queryKey, cell })
        qc.setQueryData<ChunkCells>(q.queryKey, { ...data, [person.id]: previewCell(cell, hours) })
      }
      return { cells }
    },
    onError: (_err, { person }, ctx) => {
      setPersonHours(qc, person.id, person.weeklyHours)
      for (const { key, cell } of ctx?.cells ?? []) {
        qc.setQueryData<ChunkCells>(key, (d) => (d ? { ...d, [person.id]: cell } : d))
      }
    },
    onSuccess: (res) => {
      const { id } = res.person
      setPersonHours(qc, id, res.person.weeklyHours)
      const fresh = new Map((res.weeks ?? []).map((w, i) => [w, res.cells?.[i]]))
      const stale: QueryKey[] = []
      for (const q of cellQueriesFor(qc, id)) {
        const week = q.queryKey[2] as ISODate
        const cell = fresh.get(week)
        if (cell) qc.setQueryData<ChunkCells>(q.queryKey, (d) => (d ? { ...d, [id]: cell } : d))
        else stale.push(q.queryKey)
      }
      // Background only: invalidation keeps data on screen while refetching.
      void qc.invalidateQueries({ queryKey: ['summary'] })
      void qc.invalidateQueries({
        queryKey: keys.people,
        predicate: (q) => (q.queryKey[1] as { overOnly?: boolean } | undefined)?.overOnly === true,
      })
      for (const key of stale) void qc.invalidateQueries({ queryKey: key, exact: true, refetchType: 'all' })
    },
  })
}

/** Ids of people with a save in flight; their cells show a preview. */
export function usePendingHours(): ReadonlySet<number> {
  const ids = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: (m) => (m.state.variables as UpdateWeeklyHoursVars | undefined)?.person.id,
  })
  return new Set(ids.filter((x): x is number => x !== undefined))
}

/** Mirrors maxWeeks in the API. */
const MAX_WEEKS = 106

/**
 * The visible range plus a week either side — the weeks the neighbour
 * prefetch keeps cached — so one PATCH refreshes them all. Falls back to the
 * visible range when widening would pass the API's limit.
 */
function withNeighbours(r: { from: ISODate; to: ISODate }) {
  const wide = { from: addDays(r.from, -7), to: addDays(r.to, 7) }
  return weeksBetween(wide.from, wide.to).length <= MAX_WEEKS ? wide : r
}

/** What a cell will be under new hours, by the same rule the server applies. */
export function previewCell(cell: WeekCell, hours: number): WeekCell {
  return { allocated: cell.allocated, capacity: hours, overAllocated: cell.allocated > hours }
}

function setPersonHours(qc: QueryClient, id: number, weeklyHours: number) {
  qc.setQueriesData<PeopleData>({ queryKey: keys.people }, (data) => {
    if (!data) return data
    let changed = false
    const pages = data.pages.map((page) => {
      const i = page.people.findIndex((p) => p.id === id)
      if (i < 0 || page.people[i].weeklyHours === weeklyHours) return page
      changed = true
      const people = page.people.slice()
      people[i] = { ...people[i], weeklyHours }
      return { ...page, people }
    })
    return changed ? { ...data, pages } : data
  })
}
