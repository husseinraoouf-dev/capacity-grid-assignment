import { QueryClient } from '@tanstack/react-query'

/**
 * Defaults for every query in the app. Individual queries override where
 * their data has a different shelf life (people and cells change only through
 * edits we apply ourselves, so they stay fresh longer).
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        retry: 1,
      },
      mutations: {
        // A failed save goes back to the manager, who decides whether to retry.
        retry: false,
      },
    },
  })
}
