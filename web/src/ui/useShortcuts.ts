import { useEffect, useRef } from 'react'

export type ShortcutHandlers = {
  /** ← */
  previous?: () => void
  /** → */
  next?: () => void
  /** t */
  today?: () => void
  /** / */
  focusSearch?: () => void
}

/** True when a key press belongs to whatever the user is typing in. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag !== 'INPUT') return false
  // Checkboxes, radios and buttons don't take text; arrows on them are fine to steal.
  const type = (target as HTMLInputElement).type
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(type)
}

/** Which handler a keydown maps to, or null. Pure, for testing. */
export function shortcutFor(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'target'>): keyof ShortcutHandlers | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null
  if (isTypingTarget(e.target)) return null
  // Don't fight a dialog (e.g. an open Popover) for the keyboard.
  if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return null
  switch (e.key) {
    case 'ArrowLeft':
      return 'previous'
    case 'ArrowRight':
      return 'next'
    case 't':
    case 'T':
      return 'today'
    case '/':
      return 'focusSearch'
    default:
      return null
  }
}

/**
 * Page-level keyboard shortcuts: ←/→ previous/next week, t this week,
 * / focus search. Ignored while typing in a field or with a modifier held.
 * Handlers may change every render; the listener is attached once.
 */
export function useShortcuts(handlers: ShortcutHandlers, enabled = true): void {
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })

  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const name = shortcutFor(e)
      const fn = name && ref.current[name]
      if (!fn) return
      e.preventDefault()
      fn()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}

/** Focuses the first search box on the page; a default for `focusSearch`. */
export function focusFirstSearch(): void {
  const el = document.querySelector<HTMLInputElement>('input[type="search"]')
  if (!el) return
  el.focus()
  el.select()
}
