import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import CrashSign from './components/CrashSign'
import { startAnalytics } from './analytics'
import { watchErrors } from './feedback'
import './styles.css'

startAnalytics()
// From the first moment, so a report sent later can say what went wrong before it.
watchErrors()

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary fallback={(error) => <CrashSign error={error} />}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
