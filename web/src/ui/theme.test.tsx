import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyTheme, readTheme, THEME_SWITCHING_CLASS } from './theme'
import { ThemeSwitcher } from './ThemeSwitcher'

const root = () => document.documentElement

beforeEach(() => {
  window.localStorage.clear()
  root().removeAttribute('data-theme')
})
afterEach(cleanup)

describe('theme', () => {
  it('follows the system by default: no data-theme on <html>', () => {
    render(<ThemeSwitcher />)
    expect(screen.getByRole('radio', { name: /System/ })).toHaveAttribute('aria-checked', 'true')
    expect(root()).not.toHaveAttribute('data-theme')
  })

  it('switches to dark and light, remembers the choice, and back to system clears it', () => {
    render(<ThemeSwitcher />)

    fireEvent.click(screen.getByRole('radio', { name: /Dark/ }))
    expect(root()).toHaveAttribute('data-theme', 'dark')
    expect(readTheme()).toBe('dark')

    fireEvent.click(screen.getByRole('radio', { name: /Light/ }))
    expect(root()).toHaveAttribute('data-theme', 'light')

    fireEvent.click(screen.getByRole('radio', { name: /System/ }))
    expect(root()).not.toHaveAttribute('data-theme')
    expect(window.localStorage.getItem('capacity.theme')).toBeNull()
  })

  it('starts from a saved choice', () => {
    window.localStorage.setItem('capacity.theme', 'dark')
    render(<ThemeSwitcher />)
    expect(screen.getByRole('radio', { name: /Dark/ })).toHaveAttribute('aria-checked', 'true')
    expect(root()).toHaveAttribute('data-theme', 'dark')
  })

  it('ignores a corrupted saved value', () => {
    window.localStorage.setItem('capacity.theme', 'purple')
    expect(readTheme()).toBe('system')
  })

  it('arrow keys move through the choices', () => {
    render(<ThemeSwitcher />)
    fireEvent.keyDown(screen.getByRole('radiogroup', { name: 'Theme' }), { key: 'ArrowRight' })
    expect(root()).toHaveAttribute('data-theme', 'light')
    fireEvent.keyDown(screen.getByRole('radiogroup', { name: 'Theme' }), { key: 'ArrowLeft' })
    expect(root()).not.toHaveAttribute('data-theme')
  })

  it('applyTheme only touches the given root', () => {
    const el = document.createElement('div')
    applyTheme('dark', el)
    expect(el).toHaveAttribute('data-theme', 'dark')
    expect(root()).not.toHaveAttribute('data-theme')
  })
})

describe('switching', () => {
  it('suspends transitions for the frame the theme flips in, then restores them', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    try {
      render(<ThemeSwitcher />)
      fireEvent.click(screen.getByRole('radio', { name: /Dark/ }))
      // Theme already applied, with transitions off, before the next frame.
      expect(root()).toHaveAttribute('data-theme', 'dark')
      expect(root()).toHaveClass(THEME_SWITCHING_CLASS)
      frames.forEach((cb) => cb(0))
      expect(root()).not.toHaveClass(THEME_SWITCHING_CLASS)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
