import { addDays, mondayOf, type ISODate } from '../dates'

/** Mondays of every week the API will return for [from, to] (it widens to whole weeks). */
export function weeksBetween(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = []
  const last = mondayOf(to)
  for (let w = mondayOf(from); w <= last; w = addDays(w, 7)) out.push(w)
  return out
}

/**
 * Splits weeks (Mondays, any order, duplicates allowed) into runs of
 * consecutive weeks, each at most `max` long. Each run is one request.
 */
export function contiguousRuns(weeks: Iterable<ISODate>, max = Infinity): ISODate[][] {
  const sorted = [...new Set(weeks)].sort()
  const runs: ISODate[][] = []
  for (const w of sorted) {
    const run = runs[runs.length - 1]
    if (run && run.length < max && addDays(run[run.length - 1], 7) === w) run.push(w)
    else runs.push([w])
  }
  return runs
}
