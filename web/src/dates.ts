// Calendar dates as plain "YYYY-MM-DD" strings.
//
// The API speaks in dates, not instants. Doing the arithmetic in UTC keeps a
// day from shifting when the browser is west of Greenwich (new Date('2025-12-29')
// is UTC midnight, which is still the 28th in New York).

export type ISODate = string

const DAY_MS = 86_400_000

function toUTC(d: ISODate): number {
  const [y, m, day] = d.split('-').map(Number)
  return Date.UTC(y, m - 1, day)
}

function fromUTC(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10)
}

export function isISODate(s: string): s is ISODate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  return fromUTC(toUTC(s)) === s // rejects 2026-02-30
}

export function addDays(d: ISODate, n: number): ISODate {
  return fromUTC(toUTC(d) + n * DAY_MS)
}

/** Monday of the ISO week containing d. */
export function mondayOf(d: ISODate): ISODate {
  const weekday = new Date(toUTC(d)).getUTCDay() // 0 = Sunday
  return addDays(d, -((weekday + 6) % 7))
}

/** The user's local calendar date, which is what "this week" means to them. */
export function today(now: Date = new Date()): ISODate {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export type Range = { from: ISODate; to: ISODate }

/** Move a range by whole weeks, keeping its length. */
export function shiftWeeks(r: Range, weeks: number): Range {
  return { from: addDays(r.from, 7 * weeks), to: addDays(r.to, 7 * weeks) }
}

/** A range of `weeks` whole weeks starting with the week containing d. */
export function weeksStarting(d: ISODate, weeks: number): Range {
  const from = mondayOf(d)
  return { from, to: addDays(from, 7 * weeks - 1) }
}

const monthDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

export function formatMonthDay(d: ISODate): string {
  return monthDay.format(toUTC(d))
}

export function formatDate(d: ISODate): string {
  return full.format(toUTC(d))
}
