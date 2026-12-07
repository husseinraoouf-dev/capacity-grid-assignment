import { describe, expect, it } from 'vitest'
import { DEFAULT_RANGE, readViewState, viewUrl } from './urlState'

describe('readViewState', () => {
  it('reads range, search and the over-capacity filter', () => {
    expect(readViewState('?from=2026-01-05&to=2026-02-01&q=ana%20f&over=1')).toEqual({
      range: { from: '2026-01-05', to: '2026-02-01' },
      q: 'ana f',
      over: true,
    })
  })

  it('falls back to defaults for missing or invalid values', () => {
    expect(readViewState('')).toEqual({ range: DEFAULT_RANGE, q: '', over: false })
    expect(readViewState('?from=2026-02-30&to=2026-03-01&over=maybe')).toEqual({ range: DEFAULT_RANGE, q: '', over: false })
    expect(readViewState('?from=2026-03-01&to=2026-02-01').range).toEqual(DEFAULT_RANGE) // inverted
  })

  it('accepts over=true as well as over=1', () => {
    expect(readViewState('?over=true').over).toBe(true)
  })
})

describe('viewUrl', () => {
  const base = 'http://localhost:3000/?utm=x#top'

  it('writes the view, keeping unrelated params and the hash', () => {
    const url = new URL(viewUrl(base, { range: { from: '2026-01-05', to: '2026-02-01' }, q: '  Ana  ', over: true }))
    expect(url.searchParams.get('from')).toBe('2026-01-05')
    expect(url.searchParams.get('to')).toBe('2026-02-01')
    expect(url.searchParams.get('q')).toBe('Ana')
    expect(url.searchParams.get('over')).toBe('1')
    expect(url.searchParams.get('utm')).toBe('x')
    expect(url.hash).toBe('#top')
  })

  it('leaves out empty search and an off filter', () => {
    const url = new URL(viewUrl('http://localhost/?q=old&over=1', { range: DEFAULT_RANGE, q: '   ', over: false }))
    expect(url.searchParams.has('q')).toBe(false)
    expect(url.searchParams.has('over')).toBe(false)
  })

  it('round-trips through readViewState', () => {
    const view = { range: { from: '2026-01-05', to: '2026-02-01' }, q: 'Søren & co', over: true }
    expect(readViewState(new URL(viewUrl('http://localhost/', view)).search)).toEqual(view)
  })
})
