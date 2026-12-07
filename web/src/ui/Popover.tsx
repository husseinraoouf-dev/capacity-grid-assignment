import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Props = {
  /** The element the panel points at; focus returns here on close. Null = closed. */
  anchor: HTMLElement | null
  onClose: () => void
  /** Accessible name for the dialog. */
  label: string
  children: ReactNode
  className?: string
}

/** Below this width the panel is a bottom sheet instead of an anchored card. */
export const SHEET_QUERY = '(max-width: 639.98px)'

const GAP = 6
const MARGIN = 8

/**
 * Where to put a panel of `panel` size next to `anchor` inside `viewport`:
 * below the anchor if it fits, otherwise above; left-aligned with it but
 * clamped so it never leaves the viewport. Pure, for testing.
 */
export function placePanel(
  anchor: { top: number; bottom: number; left: number },
  panel: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number; side: 'below' | 'above' } {
  const below = anchor.bottom + GAP
  const fitsBelow = below + panel.height <= viewport.height - MARGIN
  const fitsAbove = anchor.top - GAP - panel.height >= MARGIN
  const side = fitsBelow || !fitsAbove ? 'below' : 'above'
  const top = side === 'below' ? below : anchor.top - GAP - panel.height
  const maxLeft = Math.max(MARGIN, viewport.width - panel.width - MARGIN)
  const left = Math.min(Math.max(anchor.left, MARGIN), maxLeft)
  return { top, left, side }
}

function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [matches, setMatches] = useState(get)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(query)
    const onChange = () => setMatches(mql.matches)
    onChange()
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [query])
  return matches
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * A small dialog anchored to an element on desktop and a bottom sheet on
 * phones. Escape, a click outside, or the close button dismiss it. Focus moves
 * into the panel on open and back to the anchor on close.
 *
 * Usage: keep the clicked element in state, render
 *   <Popover anchor={el} onClose={() => setEl(null)} label="…">…</Popover>
 */
export function Popover({ anchor, onClose, label, children, className }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const sheet = useMediaQuery(SHEET_QUERY)
  const [pos, setPos] = useState<{ top: number; left: number; side: 'below' | 'above' } | null>(null)
  const onCloseRef = useRef(onClose)
  useLayoutEffect(() => {
    onCloseRef.current = onClose
  })

  // Position next to the anchor; follow it on scroll/resize.
  useLayoutEffect(() => {
    if (!anchor || sheet) return
    const update = () => {
      const panel = panelRef.current
      if (!panel) return
      const a = anchor.getBoundingClientRect()
      const p = panel.getBoundingClientRect()
      setPos(placePanel(a, p, { width: window.innerWidth, height: window.innerHeight }))
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, sheet])

  // Focus in on open, back to the anchor on close.
  useEffect(() => {
    if (!anchor) return
    const panel = panelRef.current
    // The content's first control, else the panel itself (not the close button).
    const first = [...(panel?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find(
      (el) => !el.classList.contains('popover-close'),
    )
    ;(first ?? panel)?.focus()
    return () => {
      if (anchor.isConnected) anchor.focus()
    }
  }, [anchor])

  // Escape and outside clicks.
  useEffect(() => {
    if (!anchor) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    const onPointer = (e: PointerEvent | MouseEvent) => {
      const t = e.target as Node | null
      if (!t || panelRef.current?.contains(t) || anchor.contains(t)) return
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointer)
    }
  }, [anchor])

  if (!anchor) return null

  const style: CSSProperties | undefined =
    sheet || !pos
      ? undefined
      : ({ '--popover-top': `${pos.top}px`, '--popover-left': `${pos.left}px` } as CSSProperties)

  return createPortal(
    <>
      {sheet && <div className="popover-backdrop" aria-hidden="true" />}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal={sheet || undefined}
        aria-label={label}
        tabIndex={-1}
        className={[
          'popover',
          sheet ? 'is-sheet' : 'is-anchored',
          !sheet && pos ? `is-${pos.side}` : '',
          !sheet && !pos ? 'is-measuring' : '',
          className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={style}
      >
        {sheet && <div className="popover-grip" aria-hidden="true" />}
        {children}
        {/* After the content so focus lands on the content's first control. */}
        <button type="button" className="popover-close is-ghost" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
    </>,
    document.body,
  )
}
