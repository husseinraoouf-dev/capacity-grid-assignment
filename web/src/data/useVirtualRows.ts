import { useCallback, useLayoutEffect, useState } from 'react'

export type VirtualWindow = {
  /** First row to render (inclusive), overscan included. */
  start: number
  /** Last row to render (exclusive), overscan included. */
  end: number
  /** One past the last row actually inside the viewport. */
  visibleEnd: number
  /** Rows that fit in the viewport. */
  viewportRows: number
  /** Heights of the spacers above and below the rendered rows. */
  padTop: number
  padBottom: number
}

export type WindowInput = {
  count: number
  rowHeight: number
  scrollTop: number
  viewportHeight: number
  overscan: number
}

/** Pure window maths, separate from the DOM so it can be tested directly. */
export function computeWindow({ count, rowHeight, scrollTop, viewportHeight, overscan }: WindowInput): VirtualWindow {
  const viewportRows = Math.max(1, Math.ceil(viewportHeight / rowHeight))
  const first = Math.min(count, Math.max(0, Math.floor(scrollTop / rowHeight)))
  const visibleEnd = Math.min(count, first + viewportRows)
  const start = Math.max(0, first - overscan)
  const end = Math.min(count, visibleEnd + overscan)
  return { start, end, visibleEnd, viewportRows, padTop: start * rowHeight, padBottom: (count - end) * rowHeight }
}

const sameWindow = (a: VirtualWindow, b: VirtualWindow) =>
  a.start === b.start && a.end === b.end && a.visibleEnd === b.visibleEnd && a.padBottom === b.padBottom

/**
 * Fixed-height row virtualization against the page scroll.
 *
 * Attach `ref` to the element whose top edge is row 0 (the table body);
 * render rows [start, end) between two spacers of padTop and padBottom. The
 * window follows window scrolling and resizing, so the table can be the page
 * (no nested scroll box). Rows hidden under sticky headers simply count as
 * rendered; the overscan covers them. Re-renders only when the window moves
 * by a row. Before layout (or in jsdom) the viewport is `fallbackHeight`.
 */
export function useVirtualRows({
  count,
  rowHeight,
  overscan = 8,
  fallbackHeight = 600,
}: {
  count: number
  rowHeight: number
  overscan?: number
  fallbackHeight?: number
}) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [metrics, setMetrics] = useState({ scrollTop: 0, viewportHeight: fallbackHeight })

  const win = computeWindow({ count, rowHeight, overscan, ...metrics })

  useLayoutEffect(() => {
    if (!el) return
    const measure = () => {
      // How far row 0 has scrolled above the top of the viewport.
      const next = {
        scrollTop: Math.max(0, -el.getBoundingClientRect().top),
        viewportHeight: window.innerHeight || fallbackHeight,
      }
      setMetrics((prev) => {
        const a = computeWindow({ count, rowHeight, overscan, ...prev })
        const b = computeWindow({ count, rowHeight, overscan, ...next })
        return sameWindow(a, b) && prev.viewportHeight === next.viewportHeight ? prev : next
      })
    }
    measure()
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [el, count, rowHeight, overscan, fallbackHeight])

  /** Bring row 0 back into view if the page has scrolled past it (respects scroll-margin-top). */
  const scrollToTop = useCallback(() => {
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView?.({ block: 'start' })
  }, [el])

  return { ...win, ref: setEl, scrollToTop }
}
