import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { createQueryClient } from './data/queryClient'
import './styles.css'
import { applyTheme, readTheme } from './ui/theme'

// Apply a saved light/dark choice before the first render to keep the flash short.
applyTheme(readTheme())

const queryClient = createQueryClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
