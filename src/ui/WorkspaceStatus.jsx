// V2.2 EVALUATION WORKSPACES — which evaluation is open, on every screen (presentation + the device catch-up action).
//   WorkspaceChip  the header's "<evaluation> · Current | Archived | Unassigned"; opens Tools & accounts
//   WorkspaceBar   under the header while the open workspace is read-only (an archived evaluation, the unassigned
//                  records), while this device is behind (started fresh elsewhere) or not linked, or while the list
//                  cannot be read: what it means and the way back
import { useState } from 'react'

const fmtDay = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '' } }

export function WorkspaceChip({ ws, onManage }) {
  if (ws.mode !== 'workspace') return null
  const state = ws.unassignedOpen ? 'Unassigned' : ws.viewEval ? (ws.viewEval.status === 'active' && ws.device === 'ok' ? 'Current' : 'Archived') : 'Not linked'
  const name = ws.unassignedOpen ? 'Historical records' : ws.viewEval ? ws.viewEval.label : 'This device'
  return (
    <button type="button" className={`hist-chip${state === 'Current' ? '' : ' hist-chip--archived'}`} onClick={onManage} title={`Evaluation: ${name} · ${state}. Open Tools & accounts.`} data-testid="ws-chip">
      <span className="sr-only">Evaluation: </span><span className="hist-chip__name">{name}</span><span className="hist-chip__state">{state}</span>
    </button>
  )
}

// onBack(): back to the current evaluation; onCatchUp(): start this device's history for the current evaluation;
// onManage(): open Evaluation workspaces
export function WorkspaceBar({ ws, onBack, onCatchUp, onManage }) {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  if (ws.mode === 'blocked') {
    return (
      <section className="hist-bar" role="region" aria-labelledby="ws-bar-h" data-testid="ws-bar">
        <p className="hist-bar__text"><b id="ws-bar-h">Your evaluation list could not be read</b> — nothing new is saved until it can be. Reload the page, or check your connection.</p>
      </section>
    )
  }
  if (ws.mode !== 'workspace') return null
  const run = async (fn) => {
    if (busy) return
    setMsg('')
    setBusy(true)
    const r = await fn()
    setBusy(false)
    if (r && r.ok === false) setMsg(`${r.message || 'try again'}.`)
  }
  const cur = ws.activeEval
  let head, more, actions
  if (ws.device === 'behind') {
    head = <><b id="ws-bar-h">“{cur ? cur.label : 'A new evaluation'}” was started on another device</b> — this device still holds the previous one, read-only.</>
    more = <>Bring this device up to date: its history of the previous evaluation is archived here too (nothing is deleted) and an empty history is started for “{cur ? cur.label : 'the current evaluation'}”, where your next CSV imports go.</>
    actions = <button type="button" className="lab-btn hist-bar__btn" disabled={busy} onClick={() => run(onCatchUp)}>Bring this device up to date</button>
  } else if (ws.device === 'unlinked') {
    head = <><b id="ws-bar-h">This device’s history is not linked to an evaluation yet</b> — read-only until it is.</>
    more = <>Choose which evaluation it belongs to under Evaluation workspaces. Nothing from the cloud is shown with it until then.</>
    actions = <button type="button" className="lab-btn hist-bar__btn" onClick={onManage}>Link this device</button>
  } else if (ws.unassignedOpen) {
    head = <><b id="ws-bar-h">Unassigned historical records</b> — read-only.</>
    more = <>Records from before evaluation workspaces with no evidence tying them to one evaluation. They are counted in no evaluation until you assign them under Evaluation workspaces.</>
    actions = <button type="button" className="lab-btn hist-bar__btn" onClick={onBack}>Back to current evaluation</button>
  } else if (ws.viewEval && ws.viewEval.status !== 'active') {
    head = <><b id="ws-bar-h">Looking back at an archived evaluation: “{ws.viewEval.label}”</b> — read-only.</>
    more = <>Archived {fmtDay(ws.viewEval.archivedAt)}. Its trades, fees, Journal entries, sessions, notes and commitments are shown exactly as they were and cannot be changed. Session Check and the day counts come from your current evaluation{cur ? <> “{cur.label}”</> : null}.</>
    actions = <button type="button" className="lab-btn hist-bar__btn" onClick={() => run(onBack)}>Back to current evaluation</button>
  } else if (!ws.viewEval) {
    head = <><b id="ws-bar-h">This history is not linked to an evaluation</b> — read-only, shown with nothing from the cloud.</>
    more = <>Link it under Evaluation workspaces, or go back to your current evaluation.</>
    actions = <><button type="button" className="lab-btn hist-bar__btn" onClick={() => run(onBack)}>Back to current evaluation</button> <button type="button" className="lab-btn hist-bar__btn" onClick={onManage}>Evaluation workspaces</button></>
  } else return null
  return (
    <section className="hist-bar" role="region" aria-labelledby="ws-bar-h" data-testid="ws-bar">
      <p className="hist-bar__text">{head}</p>
      <details className="hist-bar__more"><summary>What does this mean?</summary><p>{more}</p></details>
      {actions}
      {msg ? <span className="hist-bar__msg" role="alert">{msg}</span> : null}
    </section>
  )
}
