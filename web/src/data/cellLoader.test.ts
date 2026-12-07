import { describe, expect, it, vi } from 'vitest'
import type { CellsResponse } from '../api'
import { addDays, type ISODate } from '../dates'
import { createCellLoader } from './cellLoader'
import { contiguousRuns, weeksBetween } from './weeks'

/** A fake API: allocated encodes person and week so routing mistakes show. */
function fakeApi() {
  return vi.fn(async (ids: readonly number[], from: ISODate, to: ISODate): Promise<CellsResponse> => {
    const weeks = weeksBetween(from, to)
    return {
      from,
      to,
      weeks,
      people: ids.map((id) => ({
        id,
        weeks: weeks.map((w) => ({ allocated: id * 1000 + Number(w.slice(8)), capacity: 40, overAllocated: false })),
      })),
    }
  })
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('createCellLoader', () => {
  it('coalesces weeks asked for in the same tick into one request', async () => {
    const api = fakeApi()
    const loader = createCellLoader(api)
    const ids = [1, 2]
    const [a, b, c] = await Promise.all([
      loader.load(ids, '2026-01-12'),
      loader.load(ids, '2025-12-29'), // order doesn't matter
      loader.load(ids, '2026-01-05'),
    ])
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith(ids, '2025-12-29', '2026-01-18')
    // Each caller gets its own week, for every person.
    expect(a[1].allocated).toBe(1012)
    expect(b[2].allocated).toBe(2029)
    expect(c[1].allocated).toBe(1005)
  })

  it('splits non-contiguous weeks into one request per run', async () => {
    const api = fakeApi()
    const loader = createCellLoader(api)
    const ids = [7]
    const results = await Promise.all(
      ['2026-01-05', '2026-01-12', '2026-02-02'].map((w) => loader.load(ids, w)),
    )
    expect(api).toHaveBeenCalledTimes(2)
    expect(api).toHaveBeenCalledWith(ids, '2026-01-05', '2026-01-18')
    expect(api).toHaveBeenCalledWith(ids, '2026-02-02', '2026-02-08')
    expect(results.map((r) => r[7].allocated)).toEqual([7005, 7012, 7002])
  })

  it('keeps chunks apart and shares one fetch between duplicate asks', async () => {
    const api = fakeApi()
    const loader = createCellLoader(api)
    const [x, y, z] = await Promise.all([
      loader.load([1], '2026-01-05'),
      loader.load([1], '2026-01-05'),
      loader.load([2], '2026-01-05'),
    ])
    expect(api).toHaveBeenCalledTimes(2)
    expect(x).toBe(y)
    expect(z[2].allocated).toBe(2005)
  })

  it('asks again in a later tick', async () => {
    const api = fakeApi()
    const loader = createCellLoader(api)
    await loader.load([1], '2026-01-05')
    await flush()
    await loader.load([1], '2026-01-12')
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('rejects every week of a failed run, and only those', async () => {
    const api = fakeApi()
    api.mockImplementationOnce(async () => {
      throw new Error('boom')
    })
    const loader = createCellLoader(api)
    const a = loader.load([1], '2026-01-05')
    const b = loader.load([1], '2026-01-12')
    const c = loader.load([1], '2026-03-02')
    await expect(a).rejects.toThrow('boom')
    await expect(b).rejects.toThrow('boom')
    await expect(c).resolves.toBeDefined()
  })
})

describe('contiguousRuns', () => {
  it('caps a run at the API limit', () => {
    const weeks = Array.from({ length: 5 }, (_, i) => addDays('2026-01-05', 7 * i))
    expect(contiguousRuns(weeks, 2).map((r) => r.length)).toEqual([2, 2, 1])
  })
})
