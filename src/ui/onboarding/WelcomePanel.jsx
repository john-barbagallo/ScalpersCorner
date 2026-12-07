// First run on Today (src/onboarding/onboardingState.js): three steps to the first results, skippable at any point and
// brought back with one tap while the workspace is still empty. Shows nothing for a workspace that holds a history.
import { useSyncedHistory } from '../review/syncedHistory.js'
export default function WelcomePanel({ mode, onImport, onSkip, onResume, onOpenDashboard, onDone }) {
  const synced = useSyncedHistory()
  if (mode === 'resume') {
    return (
      <p className="welcome-resume" data-testid="welcome-resume">
        New here? <button type="button" className="tdy-act tdy-act--quiet" id="welcome-resume-btn" onClick={onResume}>Show the getting-started steps</button>
      </p>
    )
  }
  if (mode === 'ready') {
    return (
      <section className="panel welcome" aria-labelledby="welcome-h" data-testid="welcome-ready">
        <h2 id="welcome-h" className="welcome__title" tabIndex={-1}>Your first results are ready</h2>
        <p className="welcome__line">Your CSV is imported. The Dashboard shows your results; Today shows the latest day.</p>
        <div className="welcome__acts">
          <button type="button" className="primary" onClick={onOpenDashboard}>Open the Dashboard</button>
          <button type="button" className="tdy-act tdy-act--quiet" onClick={onDone}>Done</button>
        </div>
      </section>
    )
  }
  if (mode !== 'welcome') return null
  return (
    <section className="panel welcome" aria-labelledby="welcome-h" data-testid="welcome">
      <h2 id="welcome-h" className="welcome__title" tabIndex={-1}>Welcome to Scalpers Corner</h2>
      <p className="welcome__line">This workspace is yours alone and starts empty. Three steps to your first results:</p>
      <ol className="welcome__steps">
        <li><b>Export your trades from Tradovate.</b> Reports → Performance, then download the CSV.</li>
        <li><b>Import the CSV here.</b> Give the account a name you will recognise. The file is read in this browser; {synced ? 'cloud sync sends its trades to your cloud copy while it runs' : 'it is not uploaded'}.</li>
        <li><b>See your results</b> on the Dashboard and Today.</li>
      </ol>
      <div className="welcome__acts">
        <button type="button" className="tdy-act welcome__lead" onClick={onImport} data-testid="welcome-import">Import your first CSV</button>
        <button type="button" className="tdy-act tdy-act--quiet" onClick={onSkip}>Skip for now</button>
      </div>
    </section>
  )
}
