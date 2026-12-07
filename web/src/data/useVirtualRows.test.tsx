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
    <div ref={v.ref} data-testid="scroller">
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

describe('useVirtualRows', () => {
  it('renders only a window and follows scrolling', () => {
    const { getAllByTestId, getByTestId } = render(<List count={10_000} />)
    expect(getAllByTestId('row')).toHaveLength(7) // 5 visible + 2 overscan
    const scroller = getByTestId('scroller')
    act(() => {
      scroller.scrollTop = 20 * 1000
      scroller.dispatchEvent(new Event('scroll'))
    })
    const rows = getAllByTestId('row')
    expect(rows[0]).toHaveTextContent('998')
    expect(rows).toHaveLength(9)
  })
})
