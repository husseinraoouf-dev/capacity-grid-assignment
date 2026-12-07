import type { KeyboardEvent } from 'react'
import { THEME_CHOICES, useTheme, type ThemeChoice } from './theme'

const LABELS: Record<ThemeChoice, { text: string; icon: string }> = {
  system: { text: 'System', icon: '◐' },
  light: { text: 'Light', icon: '☀' },
  dark: { text: 'Dark', icon: '☾' },
}

/**
 * System / Light / Dark as one radio group (arrow keys move between them).
 * Icons only on narrow screens; the accessible name is always the word.
 */
export function ThemeSwitcher() {
  const [choice, setChoice] = useTheme()

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const i = THEME_CHOICES.indexOf(choice)
    const next = THEME_CHOICES[(i + step + THEME_CHOICES.length) % THEME_CHOICES.length]
    setChoice(next)
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-choice="${next}"]`)?.focus()
  }

  return (
    <div className="theme-switch" role="radiogroup" aria-label="Theme" onKeyDown={onKeyDown}>
      {THEME_CHOICES.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          data-choice={c}
          aria-checked={choice === c}
          tabIndex={choice === c ? 0 : -1}
          onClick={() => setChoice(c)}
          title={`${LABELS[c].text} theme`}
        >
          <span aria-hidden="true" className="theme-switch-icon">
            {LABELS[c].icon}
          </span>
          <span className="theme-switch-text">{LABELS[c].text}</span>
        </button>
      ))}
    </div>
  )
}
