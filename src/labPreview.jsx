// DEV-ONLY entry for lab-preview.html: the Trade Review Lab on its own, without the auth gate or Firebase.
// Not referenced by index.html, so it is not in the production build.
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import TradeReviewLab from './ui/review/TradeReviewLab.jsx'
import { PREVIEW_SCOPE, labStorageScope } from './review/storageScope.js'
import './ui/theme/tokens.css'
import './index.css'
import './ui/theme/components.css'
import './ui/theme/screens/workspace.css'
import './ui/theme/screens/today.css'
import './ui/theme/screens/check.css'
import './ui/theme/screens/review.css'
import './ui/theme/screens/journal.css'
import './ui/theme/screens/insights.css'
import './ui/theme/screens/guide.css'
import './ui/theme/screens/desk.css'
import './ui/theme/screens/discipline.css'
import './ui/theme/screens/dashboard.css'
import './ui/theme/screens/terminal.css'

// The preview has its OWN device-copy partition (never a signed-in user's). With ?harness=1 a dev-only switcher stands
// in for signing in as two synthetic test users, so the per-user separation can be checked in a real browser: the
// Lab is keyed by the scope exactly as App keys it, so switching unmounts one user's Lab and mounts the other's.
const HARNESS = new URLSearchParams(window.location.search).get('harness') === '1'
const SCOPES = { preview: PREVIEW_SCOPE, 'test-user-a': labStorageScope('synthetic-test-user-a'), 'test-user-b': labStorageScope('synthetic-test-user-b') }

function Preview() {
  const [who, setWho] = useState('preview')
  const scope = SCOPES[who]
  return (
    <div className="app">
      {HARNESS ? (
        <label className="field" style={{ margin: '8px 0' }}>
          <span className="field__label">Dev harness — signed in as</span>
          <select aria-label="Harness identity" value={who} onChange={(e) => setWho(e.target.value)}>
            {Object.keys(SCOPES).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
      ) : null}
      <TradeReviewLab key={scope} defaultOpen storageScope={scope} />
    </div>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
)
