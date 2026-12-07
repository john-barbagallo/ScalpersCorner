// Trade Review Lab · Journal sync line. Presentation only: the counts come from the shell through labBridge (counts
// only), and the button asks the shell to open its review. This file imports nothing from the Journal or the cloud
// (src/test/review-privacy.test.js); a trade reaches the Journal only after the trader reviews and confirms it there.

import { useSyncExternalStore } from 'react'
import { getJournalSyncStatus, subscribeJournalSyncStatus, openJournalSync } from './labBridge.js'
import { useSyncedHistory } from './syncedHistory.js'

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

export default function JournalSyncLine({ reconciled, readOnly }) {
  const synced = useSyncedHistory()
  const st = useSyncExternalStore(subscribeJournalSyncStatus, getJournalSyncStatus, getJournalSyncStatus)
  if (!st) return null
  let line
  // §25 (UX H1): after a reset CSV sync to the Journal is off (or paused while the reset state is unknown) — no offer
  if (st.csvOff === 'unknown') line = <>Journal sync is paused — the cockpit could not confirm whether your trading data was reset. Reload to try again.</>
  else if (st.csvOff) line = <>Journal sync is off after a reset — this CSV is for review {synced ? 'in this history' : 'on this device'} only. Enter your trades in the Journal yourself (More → Journal → Add a trade).</>
  else if (!reconciled) line = <>Journal sync is not available until this history reconciles — nothing is offered from a failed reconciliation.</>
  else if (!st.signedIn) line = <>Sign in to add these trades to your Journal.</>
  else if (!st.loaded) line = <>Checking your Journal…</>
  else if (st.ready) line = <><b>{plural(st.ready, 'trade')} ready to add to Journal.</b></>
  else if (st.check) line = <><b>{plural(st.check, 'same-day trade')} ready after your flat check.</b></>
  else line = <>No new trades to add to the Journal.</>
  const extra = st.loaded && reconciled && !st.csvOff ? [
    st.ready && st.check ? `${st.check} more after a flat check` : null,
    st.recorded ? `${st.recorded} already recorded` : null,
    st.conflicts ? `${plural(st.conflicts, 'conflict')} to review` : null,
    st.ineligible ? `${st.ineligible} not eligible` : null,
  ].filter(Boolean) : []
  // V1.5: one row — heading, the state line, the action; the policy sentence is folded behind "How Journal sync works"
  // (the off-after-reset sentence is a state, so it stays visible)
  return (
    <section className="lab-section lab-jsync" aria-labelledby="lab-jsync-h">
      <div className="lab-jsync__row">
        <h3 id="lab-jsync-h">Journal sync</h3>
        <p className="lab-jsync__line" role="status" aria-live="polite">
          {line}{extra.length ? <span className="lab-jsync__more"> {extra.join(' · ')}.</span> : null}
        </p>
        {!st.csvOff && st.signedIn && reconciled && st.loaded && (st.ready || st.check || st.conflicts) ? (
          <button type="button" className="lab-btn lab-jsync__btn" onClick={() => openJournalSync()}>
            {st.ready || st.check ? 'Review trades for the Journal' : 'View conflicts'}
          </button>
        ) : null}
      </div>
      {readOnly && !st.csvOff ? <p className="lab-note">This history is archived: it stays read-only — reviewing it for the Journal changes nothing in it.</p> : null}
      {st.csvOff ? <p className="lab-note">Nothing from this CSV can be sent to the Journal now.</p> : (
        <details className="lab-jsync__how">
          <summary>How Journal sync works</summary>
          <p className="lab-note">Nothing is sent to the Journal until you review and confirm it. Automatic sync is off.</p>
        </details>
      )}
    </section>
  )
}
