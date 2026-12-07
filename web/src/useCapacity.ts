import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, fetchCapacity, type CapacityParams, type CapacityResponse } from './api'

type State = {
  data: CapacityResponse | null
  error: string | null
  loading: boolean
}

/**
 * Loads the capacity view for `params` and reloads when they change.
 *
 * Previous data stays on screen while a new request is in flight, so paging
 * and week navigation don't flash an empty table. Only the newest request may
 * write state: older ones are aborted, and a sequence number guards the rest.
 *
 * `reload()` refetches the current view and resolves to whether it succeeded;
 * it is what keeps the grid honest after an edit.
 */
export function useCapacity(params: CapacityParams) {
  const [state, setState] = useState<State>({ data: null, error: null, loading: true })
  const latest = useRef(0)
  const { from, to, q, limit, offset } = params

  const load = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      const seq = ++latest.current
      setState((s) => ({ ...s, loading: true, error: null }))
      try {
        const data = await fetchCapacity({ from, to, q, limit, offset }, signal)
        if (seq === latest.current) setState({ data, error: null, loading: false })
        return true
      } catch (err) {
        if (signal?.aborted) return false
        if (seq === latest.current) {
          const error = err instanceof ApiError ? err.message : 'Something went wrong loading capacity.'
          setState((s) => ({ ...s, error, loading: false }))
        }
        return false
      }
    },
    [from, to, q, limit, offset],
  )

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load])

  const reload = useCallback(() => load(), [load])

  return { ...state, reload }
}
