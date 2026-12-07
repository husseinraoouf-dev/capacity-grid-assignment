import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays, isISODate, mondayOf, shiftWeeks, today, weeksStarting } from './dates'
import { MAX_WEEKS, weekCount, withFrom, withTo } from './RangeControls'

describe('date helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('finds the Monday of a week, across a year boundary', () => {
    expect(mondayOf('2026-01-01')).toBe('2025-12-29') // Thursday
    expect(mondayOf('2026-01-04')).toBe('2025-12-29') // Sunday belongs to the week before
    expect(mondayOf('2026-01-05')).toBe('2026-01-05') // Monday is its own
  })

  it('does not shift days in a time zone west of UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    expect(mondayOf('2025-12-29')).toBe('2025-12-29')
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08') // US DST starts
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
  })

  it("uses the user's local date for today", () => {
    vi.stubEnv('TZ', 'Pacific/Auckland')
    // 11:00 UTC on 6 Dec is already 7 Dec in Auckland.
    expect(today(new Date('2026-12-06T11:00:00Z'))).toBe('2026-12-07')
  })

  it('rejects things that are not calendar dates', () => {
    expect(isISODate('2026-02-28')).toBe(true)
    expect(isISODate('2026-02-30')).toBe(false)
    expect(isISODate('2026-1-5')).toBe(false)
    expect(isISODate('')).toBe(false)
  })

  it('moves a range by whole weeks', () => {
    expect(shiftWeeks({ from: '2025-12-29', to: '2026-01-16' }, -1)).toEqual({ from: '2025-12-22', to: '2026-01-09' })
    expect(weeksStarting('2026-12-09', 3)).toEqual({ from: '2026-12-07', to: '2026-12-27' })
  })
})

describe('range controls', () => {
  const r = { from: '2025-12-29', to: '2026-01-16' }

  it('counts whole weeks the API will return', () => {
    expect(weekCount(r)).toBe(3)
    expect(weekCount({ from: '2026-01-07', to: '2026-01-07' })).toBe(1)
    // Same widening as the API: two calendar years fit under the cap.
    expect(weekCount({ from: '2025-01-01', to: '2026-12-31' })).toBeLessThanOrEqual(MAX_WEEKS)
  })

  it('drags the other edge along instead of allowing an inverted range', () => {
    expect(withFrom(r, '2026-01-05')).toEqual({ from: '2026-01-05', to: '2026-01-16' })
    expect(withFrom(r, '2026-02-02')).toEqual({ from: '2026-02-02', to: '2026-02-20' })
    expect(withTo(r, '2025-12-01')).toEqual({ from: '2025-11-13', to: '2025-12-01' })
  })

  it('ignores a cleared date input', () => {
    expect(withFrom(r, '')).toBe(r)
    expect(withTo(r, '')).toBe(r)
  })
})
