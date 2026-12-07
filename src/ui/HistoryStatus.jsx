// V2.1 ACCOUNT LIFECYCLE — which account history is open, on every screen (review/histories.js). Presentation only.
//   HistoryChip: the header's "Account: <name> · Current|Archived" — shown once the trader has an account list worth naming
//                (more than one history, or a named one); opens Tools & accounts.
//   ArchivedBar: while an ARCHIVED history is open in the Lab, a bar under the header on every screen: what is read-only,
//                which account Today / Session Check / Journal / Risk use, and the way back to the current account.
import { useState } from 'react'

const nameOf = (h) => (h && h.label) || 'Your trading history (unnamed)'
const fmtDay = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '' } }

// worth naming in the header: more than one history, or the one history has a name
export const showHistoryChip = (reg) => Boolean(reg && (reg.histories.length > 1 || reg.histories.some((h) => h.label)))

export function HistoryChip({ viewH, onManage }) {
  if (!viewH) return null
  const archived = viewH.status === 'archived'
  const text = `${nameOf(viewH)} · ${archived ? 'Archived' : 'Current'}`
  return (
    <button type="button" className={`hist-chip${archived ? ' hist-chip--archived' : ''}`} onClick={onManage} title={`Account history: ${text}. Open Tools & accounts.`} data-testid="hist-chip">
      <span className="sr-only">Account history: </span><span className="hist-chip__name">{nameOf(viewH)}</span><span className="hist-chip__state">{archived ? 'Archived' : 'Current'}</span>
    </button>
  )
}

export function ArchivedBar({ viewH, activeH, onBack }) {
  const [msg, setMsg] = useState('')
  if (!viewH || viewH.status !== 'archived') return null
  const back = async () => {
    setMsg('')
    const r = await onBack()
    if (r && r.ok === false) setMsg(`Could not switch: ${r.message || 'try again'}.`)
  }
  return (
    <section className="hist-bar" role="region" aria-labelledby="hist-bar-h" data-testid="archived-bar">
      <p className="hist-bar__text">
        <b id="hist-bar-h">Looking back at an archived account: “{nameOf(viewH)}”</b> — read-only.
      </p>
      <details className="hist-bar__more">
        <summary>What does this mean?</summary>
        <p>
          {viewH.archivedAt ? (viewH.createdAt && viewH.createdAt === viewH.archivedAt ? <>Restored from a backup {fmtDay(viewH.archivedAt)}. </> : <>Archived {fmtDay(viewH.archivedAt)}. </>) : null}
          Its trades, fees and figures are read-only: the Review Lab, Dashboard, Execution, Patterns and Today&apos;s review cards show it.
          Session Check and the day counts in Journal sessions and Risk still come from your current account{activeH ? <> “{nameOf(activeH)}”</> : null}.
          Your cloud Journal, commitments and notes are not split by account history.
        </p>
      </details>
      <button type="button" className="lab-btn hist-bar__btn" onClick={back}>Back to current account</button>
      {msg ? <span className="hist-bar__msg" role="alert">{msg}</span> : null}
    </section>
  )
}
