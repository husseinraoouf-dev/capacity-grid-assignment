import { useLayoutEffect, type RefObject } from 'react'

/**
 * Keep CSS custom properties on <html> equal to elements' heights, e.g.
 * { '--app-bar-h': appBarRef }. Pinned bars wrap differently per screen
 * width, so the offsets of whatever sticks below them have to be measured,
 * not hard-coded.
 */
export function useStickyHeights(vars: Record<string, RefObject<HTMLElement | null>>, root: HTMLElement = document.documentElement) {
  useLayoutEffect(() => {
    const entries = Object.entries(vars)
    const measure = () => {
      for (const [name, ref] of entries) {
        if (ref.current) root.style.setProperty(name, `${Math.round(ref.current.getBoundingClientRect().height)}px`)
      }
    }
    measure()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    for (const [, ref] of entries) if (ref.current) ro?.observe(ref.current)
    window.addEventListener('resize', measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
    // Refs are stable objects, so `vars` is read once per mount; the observer
    // and the resize listener catch every later change in height.
  }, [root])
}
