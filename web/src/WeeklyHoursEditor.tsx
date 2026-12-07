import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ApiError } from './api'
import { formatHours } from './cells'

type Props = {
  name: string
  weeklyHours: number
  /** Persist the new value. Rejecting keeps the editor open with the error. */
  onSave: (hours: number) => Promise<void>
}

/**
 * A person's weekly hours, editable in place.
 *
 * Saving is pessimistic: the editor stays open and disabled until the server
 * has accepted the value and the grid has refetched, so the manager never sees
 * new hours next to old over-allocation flags. If the save fails the typed
 * value and the server's reason stay on screen to fix or cancel.
 */
export function WeeklyHoursEditor({ name, weeklyHours, onSave }: Props) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()

  function open() {
    setDraft(String(weeklyHours))
    setError(null)
    setEditing(true)
  }

  function cancel() {
    setEditing(false)
    setError(null)
  }

  async function submit(e: FormEvent) {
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
    setSaving(true)
    setError(null)
    try {
      await onSave(hours)
      setEditing(false)
    } catch (err) {
      setError(`Not saved. ${err instanceof ApiError ? err.message : 'Try again.'}`)
    } finally {
      setSaving(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !saving) cancel()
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
        disabled={saving}
        autoFocus
        aria-label={`Weekly hours for ${name}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      <button type="submit" disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
      <button type="button" onClick={cancel} disabled={saving}>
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
