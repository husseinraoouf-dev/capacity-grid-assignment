import type { CellsResponse, WeekCell } from '../api'
import { addDays, type ISODate } from '../dates'
import { contiguousRuns } from './weeks'

/** One week of cells for one chunk of people, by person id. */
export type ChunkCells = Readonly<Record<number, WeekCell>>

export type FetchCells = (ids: readonly number[], from: ISODate, to: ISODate) => Promise<CellsResponse>

/** Mirrors maxWeeks in the API: one request may not span more. */
const MAX_WEEKS_PER_REQUEST = 106

type Waiter = { resolve: (c: ChunkCells) => void; reject: (e: unknown) => void }
type Batch = { ids: readonly number[]; weeks: Map<ISODate, Waiter[]> }

export const chunkKey = (ids: readonly number[]) => ids.join(',')

/**
 * DataLoader-style batching for cells.
 *
 * The cache is per (chunk of people, week), so the grid asks for one week at
 * a time. Asking the API one week at a time would cost a request per column;
 * instead every `load` made in the same tick for the same chunk is held,
 * then sent as one /api/capacity call per run of consecutive missing weeks.
 * Whatever is already cached never reaches the loader at all — the query
 * cache answers it — so moving the range by a week asks for one week.
 */
export function createCellLoader(
  fetchCells: FetchCells,
  schedule: (flush: () => void) => void = queueMicrotask,
) {
  let pending = new Map<string, Batch>()
  let scheduled = false

  function flush() {
    const batches = pending
    pending = new Map()
    scheduled = false
    for (const { ids, weeks } of batches.values()) {
      for (const run of contiguousRuns(weeks.keys(), MAX_WEEKS_PER_REQUEST)) {
        const waiters = (w: ISODate) => weeks.get(w) ?? []
        fetchCells(ids, run[0], addDays(run[run.length - 1], 6)).then(
          (res) => {
            const col = new Map(res.weeks.map((w, i) => [w, i]))
            for (const w of run) {
              const i = col.get(w)
              if (i === undefined) {
                for (const x of waiters(w)) x.reject(new Error(`The server did not return the week of ${w}.`))
                continue
              }
              const cells: Record<number, WeekCell> = {}
              for (const p of res.people) cells[p.id] = p.weeks[i]
              for (const x of waiters(w)) x.resolve(cells)
            }
          },
          (err: unknown) => {
            for (const w of run) for (const x of waiters(w)) x.reject(err)
          },
        )
      }
    }
  }

  return {
    /** Cells for `ids` in the week starting Monday `week`. */
    load(ids: readonly number[], week: ISODate): Promise<ChunkCells> {
      const key = chunkKey(ids)
      let batch = pending.get(key)
      if (!batch) {
        batch = { ids, weeks: new Map() }
        pending.set(key, batch)
      }
      const list = batch.weeks.get(week) ?? []
      batch.weeks.set(week, list)
      const promise = new Promise<ChunkCells>((resolve, reject) => list.push({ resolve, reject }))
      if (!scheduled) {
        scheduled = true
        schedule(flush)
      }
      return promise
    },
  }
}

export type CellLoader = ReturnType<typeof createCellLoader>
