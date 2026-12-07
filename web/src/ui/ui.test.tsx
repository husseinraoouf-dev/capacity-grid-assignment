import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Popover, placePanel } from './Popover'
import { fitWeeks } from './useFitWeeks'
import { shortcutFor, useShortcuts, type ShortcutHandlers } from './useShortcuts'

afterEach(cleanup)

describe('fitWeeks', () => {
  const cols = { nameWidth: 224, hoursWidth: 152, minWeekWidth: 76 }

  it('fits as many whole week columns as the space allows', () => {
    // 1400 - 2 chrome - 224 - 152 = 1022 → 13 columns of 76
    expect(fitWeeks(1400, cols)).toBe(13)
    expect(fitWeeks(2 + 224 + 152 + 76 * 4, cols)).toBe(4)
    expect(fitWeeks(2 + 224 + 152 + 76 * 4 - 1, cols)).toBe(3)
  })

  it('never returns fewer than min or more than max', () => {
    expect(fitWeeks(300, cols)).toBe(1)
    expect(fitWeeks(300, { ...cols, min: 2 })).toBe(2)
    expect(fitWeeks(100_000, cols)).toBe(106)
    expect(fitWeeks(100_000, { ...cols, max: 12 })).toBe(12)
  })

  it('falls back to min for unmeasured or zero sizes', () => {
    expect(fitWeeks(0, cols)).toBe(1)
    expect(fitWeeks(Number.NaN, cols)).toBe(1)
    expect(fitWeeks(1000, { ...cols, minWeekWidth: 0 })).toBe(1)
  })
})

describe('shortcuts', () => {
  const key = (k: string, target: EventTarget | null = document.body, mods = {}) =>
    shortcutFor({ key: k, altKey: false, ctrlKey: false, metaKey: false, target, ...mods })

  it('maps keys to actions', () => {
    expect(key('ArrowLeft')).toBe('previous')
    expect(key('ArrowRight')).toBe('next')
    expect(key('t')).toBe('today')
    expect(key('/')).toBe('focusSearch')
    expect(key('x')).toBeNull()
  })

  it('ignores keys while typing and with modifiers held', () => {
    const input = document.createElement('input')
    expect(key('ArrowLeft', input)).toBeNull()
    expect(key('t', document.createElement('textarea'))).toBeNull()
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    expect(key('t', checkbox)).toBe('today')
    expect(key('ArrowLeft', document.body, { metaKey: true })).toBeNull()
    expect(key('t', document.body, { ctrlKey: true })).toBeNull()
  })

  it('runs the latest handler and prevents the default action', () => {
    const handlers: ShortcutHandlers = { previous: vi.fn(), next: vi.fn(), today: vi.fn() }
    function Harness() {
      useShortcuts(handlers)
      return <input aria-label="field" />
    }
    render(<Harness />)
    const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    window.dispatchEvent(ev)
    expect(handlers.next).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)

    fireEvent.keyDown(screen.getByLabelText('field'), { key: 't' })
    expect(handlers.today).not.toHaveBeenCalled()
  })
})

describe('placePanel', () => {
  const vp = { width: 1000, height: 800 }
  const panel = { width: 300, height: 200 }

  it('goes below the anchor when it fits', () => {
    expect(placePanel({ top: 100, bottom: 130, left: 50 }, panel, vp)).toEqual({ top: 136, left: 50, side: 'below' })
  })

  it('flips above near the bottom and clamps to the right edge', () => {
    expect(placePanel({ top: 700, bottom: 730, left: 900 }, panel, vp)).toEqual({ top: 494, left: 692, side: 'above' })
  })
})

describe('Popover', () => {
  function Harness() {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null)
    return (
      <>
        <button type="button" onClick={(e) => setAnchor(e.currentTarget)}>
          Open
        </button>
        <p>Outside</p>
        <Popover anchor={anchor} onClose={() => setAnchor(null)} label="Details">
          <button type="button">Inside</button>
        </Popover>
      </>
    )
  }

  it('opens as a dialog, takes focus, and returns it to the anchor on Escape', () => {
    render(<Harness />)
    const open = screen.getByRole('button', { name: 'Open' })
    open.focus()
    fireEvent.click(open)
    expect(screen.getByRole('dialog', { name: 'Details' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Inside' })).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(open).toHaveFocus()
  })

  it('closes on an outside click but not an inside one', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Inside' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('Outside'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('focuses the panel when its content has no controls', () => {
    function Plain() {
      const [anchor, setAnchor] = useState<HTMLElement | null>(null)
      return (
        <>
          <button type="button" onClick={(e) => setAnchor(e.currentTarget)}>
            Open
          </button>
          <Popover anchor={anchor} onClose={() => setAnchor(null)} label="Plain">
            <p>Just text</p>
          </Popover>
        </>
      )
    }
    render(<Plain />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('dialog', { name: 'Plain' })).toHaveFocus()
  })

  it('closes from its close button', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
