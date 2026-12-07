import { useEffect } from 'react'

export type ToastData = {
  /** Changes for every new toast, so the timer restarts. */
  id: number
  message: string
  action?: { label: string; onClick: () => void }
}

type Props = {
  toast: ToastData | null
  onDismiss: () => void
  /** Milliseconds before it goes away on its own. */
  timeout?: number
}

/**
 * A single transient message with an optional action (e.g. Undo).
 *
 * Renders inside a live region the caller owns, so screen readers announce it
 * without the region itself appearing and disappearing.
 */
export function Toast({ toast, onDismiss, timeout = 8000 }: Props) {
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(onDismiss, timeout)
    return () => clearTimeout(t)
  }, [toast, onDismiss, timeout])

  if (!toast) return null
  return (
    <div className="toast">
      <span className="toast-message">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            toast.action?.onClick()
            onDismiss()
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className="toast-dismiss" onClick={onDismiss} aria-label="Dismiss">
        ×
      </button>
    </div>
  )
}
