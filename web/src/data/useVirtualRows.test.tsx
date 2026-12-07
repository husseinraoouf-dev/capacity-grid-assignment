import '@testing-library/jest-dom/vitest'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { computeWindow, useVirtualRows } from './useVirtualRows'

afterEach(cleanup)

describe('computeWindow', () => {
  const base = { count: 100_000, rowHeight: 40, viewportHeight: 400, overscan: 5 }

  it('renders the viewport plus overscan at the top', () => {
    expect(computeWindow({ ...base, scrollTop: 0 })).toEqual({
      start: 0,
      end: 15,
      visibleEnd: 10,
      viewportRows: 10,
      padTop: 0,
      padBottom: (100_000 - 15) * 40,
    })
  })

  it('keeps the total height constant deep in a long list', () => {
    const w = computeWindow({ ...base, scrollTop: 40 * 50_000 + 13 })
    expect([w.start, w.end]).toEqual([49_995, 50_015])
    expect(w.padTop + (w.end - w.start) * 40 + w.padBottom).toBe(100_000 * 40)
  })

  it('clamps when scrolled past the end (e.g. the list just shrank)', () => {
    const w = computeWindow({ ...base, count: 3, scrollTop: 9_999 })
    expect(w.end).toBe(3)
    expect(w.padBottom).toBe(0)
    expect(w.start).toBeGreaterThanOrEqual(0)
  })
})

function List({ count }: { count: number }) {
  const v = useVirtualRows({ count, rowHeight: 20, overscan: 2, fallbackHeight: 100 })
  return (
    <div ref={v.ref} data-testid="list">
      <div style={{ height: v.padTop }} />
      {Array.from({ length: v.end - v.start }, (_, i) => (
        <div key={v.start + i} data-testid="row">
          {v.start + i}
        </div>
      ))}
      <div style={{ height: v.padBottom }} />
    </div>
  )
}

/** jsdom has no layout: place the list's top edge and the viewport by hand. */
function layout(el: HTMLElement, top: number, viewportHeight: number) {
  el.getBoundingClientRect = () => ({ top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewportHeight })
}

describe('useVirtualRows', () => {
  const initialInnerHeight = window.innerHeight
  afterEach(() => Object.defineProperty(window, 'innerHeight', { configurable: true, value: initialInnerHeight }))

  it('renders only a window and follows the page scroll', () => {
    const { getAllByTestId, getByTestId } = render(<List count={10_000} />)
    const list = getByTestId('list')
    act(() => {
      layout(list, 0, 100)
      window.dispatchEvent(new Event('resize'))
    })
    expect(getAllByTestId('row')).toHaveLength(7) // 5 visible + 2 overscan

    // The page has scrolled so row 0 is 20,000px above the viewport.
    act(() => {
      layout(list, -20 * 1000, 100)
      window.dispatchEvent(new Event('scroll'))
    })
    const rows = getAllByTestId('row')
    expect(rows[0]).toHaveTextContent('998')
    expect(rows).toHaveLength(9)
  })

  it('renders from row 0 while the list is still below the fold', () => {
    const { getAllByTestId, getByTestId } = render(<List count={10_000} />)
    act(() => {
      layout(getByTestId('list'), 500, 100)
      window.dispatchEvent(new Event('scroll'))
    })
    expect(getAllByTestId('row')[0]).toHaveTextContent('0')
  })
})
