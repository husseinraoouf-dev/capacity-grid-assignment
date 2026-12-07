import { useEffect, useState, type RefObject } from 'react'

export type FitOptions = {
  /** Width of the sticky name column, px. */
  nameWidth: number
  /** Width of the weekly-hours column, px. */
  hoursWidth: number
  /** Smallest comfortable week column, px. */
  minWeekWidth: number
  /** Never return fewer than this (default 1). */
  min?: number
  /** Never return more than this (default 106, the API's cap). */
  max?: number
  /** Borders/scrollbar allowance subtracted from the container, px (default 2). */
  chrome?: number
}

/** How many week columns of at least `minWeekWidth` fit beside the fixed columns. Pure. */
export function fitWeeks(containerWidth: number, o: FitOptions): number {
  const min = o.min ?? 1
  const max = o.max ?? 106
  if (!(containerWidth > 0) || !(o.minWeekWidth > 0)) return min
  const free = containerWidth - (o.chrome ?? 2) - o.nameWidth - o.hoursWidth
  const n = Math.floor(free / o.minWeekWidth)
  return Math.min(max, Math.max(min, n))
}

/**
 * Watches `ref`'s width and returns how many week columns fit (see fitWeeks).
 * Returns null until the element has been measured.
 *
 * Column widths come from the CSS tokens --col-name-w, --col-hours-w and
 * --col-week-min; pass `readCssWidths(el)` if you want those to stay the source.
 */
export function useFitWeeks(ref: RefObject<HTMLElement | null>, options: FitOptions): number | null {
  const [width, setWidth] = useState<number | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w !== undefined) setWidth(Math.round(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])

  return width === null ? null : fitWeeks(width, options)
}

/**
 * Reads the grid's column-width tokens off an element, in px. Lets the fit
 * follow the CSS (including the narrower phone values) instead of duplicating it.
 */
export function readCssWidths(el: Element): Pick<FitOptions, 'nameWidth' | 'hoursWidth' | 'minWeekWidth'> {
  const cs = getComputedStyle(el)
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const px = (name: string, fallbackRem: number) => {
    const v = cs.getPropertyValue(name).trim()
    if (v.endsWith('rem')) return parseFloat(v) * rem
    if (v.endsWith('px')) return parseFloat(v)
    return fallbackRem * rem
  }
  // box-sizing is border-box, so these widths already include cell padding.
  return {
    nameWidth: px('--col-name-w', 14),
    hoursWidth: px('--col-hours-w', 9.5),
    minWeekWidth: px('--col-week-min', 4.75),
  }
}
