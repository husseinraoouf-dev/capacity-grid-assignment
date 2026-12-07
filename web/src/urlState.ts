import { isISODate, type Range } from './dates'

/**
 * Everything that decides what the page shows, mirrored to the URL so any
 * view can be reloaded, bookmarked or shared:
 *   ?from=2025-12-29&to=2026-01-16&q=ana&over=1
 * Defaults are left out of the URL to keep it short.
 */
export type ViewState = {
  range: Range
  /** Name filter, as typed (trimmed when applied). */
  q: string
  /** Only people over capacity somewhere in the range. */
  over: boolean
}

// Opens on the weeks the seed's hand-written people are booked in.
export const DEFAULT_RANGE: Range = { from: '2025-12-29', to: '2026-01-16' }

/** Read the view from a query string; anything missing or invalid falls back to the default. */
export function readViewState(search: string): ViewState {
  const p = new URLSearchParams(search)
  const from = p.get('from') ?? ''
  const to = p.get('to') ?? ''
  const over = p.get('over')
  return {
    range: isISODate(from) && isISODate(to) && from <= to ? { from, to } : DEFAULT_RANGE,
    q: (p.get('q') ?? '').slice(0, 200),
    over: over === '1' || over === 'true',
  }
}

/**
 * The URL for a view, keeping any unrelated parameters and the hash.
 * Range is always written (it's what the page is about); q and over only
 * when set.
 */
export function viewUrl(href: string, view: ViewState): string {
  const url = new URL(href)
  const p = url.searchParams
  p.set('from', view.range.from)
  p.set('to', view.range.to)
  const q = view.q.trim()
  if (q) p.set('q', q)
  else p.delete('q')
  if (view.over) p.set('over', '1')
  else p.delete('over')
  return url.toString()
}
