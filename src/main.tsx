import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import CrashSign from './components/CrashSign'
import { startAnalytics } from './analytics'
import './styles.css'

startAnalytics()

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary fallback={(error) => <CrashSign error={error} />}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
