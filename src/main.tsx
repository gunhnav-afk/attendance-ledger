import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/app.css'
import App from './App.tsx'
import { ConfirmProvider } from './components/ConfirmProvider'
import { ErrorBoundary } from './components/ErrorBoundary'
import { I18nProvider } from './components/I18nProvider'
import { ToastProvider } from './components/ToastProvider'
import { UpdateWatcher } from './components/UpdateWatcher'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ToastProvider>
        <ConfirmProvider>
          <BrowserRouter>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
            <UpdateWatcher />
          </BrowserRouter>
        </ConfirmProvider>
      </ToastProvider>
    </I18nProvider>
  </StrictMode>,
)
