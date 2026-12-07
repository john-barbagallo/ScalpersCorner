import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import AuthGate from './ui/AuthGate.jsx'
import AppBoundary from './ui/AppBoundary.jsx'
import { installErrorListeners } from './diag/errorLog.js'
import './ui/theme/tokens.css'
import './index.css'
import './ui/theme/components.css'
import './ui/theme/screens/workspace.css'
import './ui/theme/screens/today.css'
import './ui/theme/screens/check.css'
import './ui/theme/screens/review.css'
import './ui/theme/screens/journal.css'
import './ui/theme/screens/guide.css'
import './ui/theme/screens/insights.css'
import './ui/theme/screens/desk.css'
import './ui/theme/screens/discipline.css'
import './ui/theme/screens/dashboard.css'
import './ui/theme/screens/terminal.css'
import { applyTheme, readTheme } from './ui/theme/theme.js'

applyTheme(readTheme())
installErrorListeners(window)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {/* T4.1 — the whole cockpit sits behind the auth gate. */}
    {/* keyed by the signed-in user: another user always gets a fresh cockpit (no state carried across sign-ins) */}
    {/* SC-R1.5: an error anywhere below shows a recovery page, never a blank one */}
    <AppBoundary><AuthGate>{(auth) => <App key={(auth && auth.user && auth.user.uid) || 'signed-out'} auth={auth} />}</AuthGate></AppBoundary>
  </StrictMode>,
)
