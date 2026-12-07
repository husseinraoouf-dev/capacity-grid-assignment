import { useCallback, useEffect, useState } from 'react'

/** "system" follows the OS; light/dark override it via data-theme on <html> (see styles/tokens.css). */
export type ThemeChoice = 'system' | 'light' | 'dark'

export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark']

const STORAGE_KEY = 'capacity.theme'

function isChoice(v: unknown): v is ThemeChoice {
  return v === 'system' || v === 'light' || v === 'dark'
}

/** The saved choice, or "system". Storage can be unavailable (private mode, blocked). */
export function readTheme(): ThemeChoice {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    return isChoice(v) ? v : 'system'
  } catch {
    return 'system'
  }
}

function storeTheme(choice: ThemeChoice) {
  try {
    if (choice === 'system') window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, choice)
  } catch {
    // Not persisted; the choice still applies for this visit.
  }
}

/** Reflect a choice on <html>. No attribute means "follow the OS". */
export function applyTheme(choice: ThemeChoice, root: HTMLElement = document.documentElement) {
  if (choice === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', choice)
}

/**
 * The current theme choice and a setter that applies and remembers it.
 *
 * Applied client-side, so a refresh with a non-system choice can briefly
 * paint the OS theme first. Storing the choice in a cookie and rendering
 * data-theme on the server would remove that flash.
 */
export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme)

  useEffect(() => applyTheme(choice), [choice])

  const set = useCallback((c: ThemeChoice) => {
    storeTheme(c)
    setChoice(c)
  }, [])

  return [choice, set]
}
