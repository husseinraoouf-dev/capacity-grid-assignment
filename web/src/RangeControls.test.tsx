import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fitRange, RangeControls } from './RangeControls'

afterEach(cleanup)

const range = { from: '2025-12-29', to: '2026-01-18' } // 3 weeks

describe('RangeControls', () => {
  it('fits the range to the number of weeks that fit, from the current start', () => {
    const onChange = vi.fn()
    render(<RangeControls range={range} onChange={onChange} fitWeeks={8} />)
    fireEvent.click(screen.getByRole('button', { name: /Fit/ }))
    expect(onChange).toHaveBeenCalledWith({ from: '2025-12-29', to: '2026-02-22' })
  })

  it('disables fit when the range already fits, and hides it when unknown', () => {
    const { rerender } = render(<RangeControls range={range} onChange={() => {}} fitWeeks={3} />)
    expect(screen.getByRole('button', { name: /Fit/ })).toBeDisabled()
    rerender(<RangeControls range={range} onChange={() => {}} fitWeeks={null} />)
    expect(screen.queryByRole('button', { name: /Fit/ })).not.toBeInTheDocument()
  })

  it('moves by a week with the arrow keys, but not while typing in a date', () => {
    const onChange = vi.fn()
    render(<RangeControls range={range} onChange={onChange} />)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith({ from: '2026-01-05', to: '2026-01-25' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith({ from: '2025-12-22', to: '2026-01-11' })

    onChange.mockClear()
    fireEvent.keyDown(screen.getByLabelText('From'), { key: 'ArrowLeft' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the two-year cap', () => {
    const onChange = vi.fn()
    render(<RangeControls range={range} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2029-01-01' } })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at most 106 weeks')
  })
})

describe('fitRange', () => {
  it('clamps to at least one week and at most the cap', () => {
    expect(fitRange(range, 0)).toEqual({ from: '2025-12-29', to: '2026-01-04' })
    expect(fitRange({ from: '2026-01-01', to: '2026-01-01' }, 2)).toEqual({ from: '2025-12-29', to: '2026-01-11' })
  })
})
