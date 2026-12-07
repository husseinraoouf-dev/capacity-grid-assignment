import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ApiError } from './api'
import { formatHours } from './cells'

/** A save that failed: what the manager typed and why it was refused. */
export type SaveFailure = { draft: string; message: string }

type Props = {
  name: string
  weeklyHours: number
  /** Start a save. The editor closes at once; the grid shows the new value optimistically. */
  onSave: (hours: number) => void
  /**
   * A failed save for this person. The editor opens with the typed value and
   * the reason. The caller remounts the editor (via `key`) for each failure.
   */
  failure?: SaveFailure | null
  /** The manager closed the editor without saving. */
  onCancel?: () => void
}

/** "Not saved. <reason>" — the server's message when it gave one fit to show. */
export function saveFailureMessage(err: unknown): string {
  return `Not saved. ${err instanceof ApiError ? err.message : 'Try again.'}`
}

/**
 * A person's weekly hours, editable in place.
 *
 * Saving is optimistic: the editor closes on submit and the grid shows the
 * new hours right away. If the server refuses, the grid rolls back and
 * reopens this editor with the typed value and the reason, to fix or cancel.
 */
export function WeeklyHoursEditor({ name, weeklyHours, onSave, failure, onCancel }: Props) {
  const [editing, setEditing] = useState(!!failure)
  const [draft, setDraft] = useState(failure?.draft ?? '')
  const [error, setError] = useState<string | null>(failure?.message ?? null)
  const errorId = useId()

  function open() {
    setDraft(String(weeklyHours))
    setError(null)
    setEditing(true)
  }

  function cancel() {
    setEditing(false)
    setError(null)
    onCancel?.()
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const hours = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(hours)) {
      setError('Enter a number of hours.')
      return
    }
    if (hours === weeklyHours) {
      cancel()
      return
    }
    setEditing(false)
    setError(null)
    onSave(hours)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') cancel()
  }

  if (!editing) {
    return (
      <button type="button" className="hours-button" onClick={open} aria-label={`Edit weekly hours for ${name}`}>
        {formatHours(weeklyHours)}h <span aria-hidden="true">✎</span>
      </button>
    )
  }

  return (
    <form className="hours-editor" onSubmit={submit} onKeyDown={onKeyDown} noValidate>
      <input
        type="number"
        inputMode="decimal"
        step="0.5"
        min={0}
        max={168}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        autoFocus
        aria-label={`Weekly hours for ${name}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      <button type="submit">Save</button>
      <button type="button" onClick={cancel}>
        Cancel
      </button>
      {error && (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
