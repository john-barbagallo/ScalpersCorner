// V2.2 EVALUATION WORKSPACES — Tools & accounts › "Evaluation workspaces". Set up, see, link and assign.
//   legacy mode   explains workspaces and offers SET UP: one evaluation per history on this device; the Journal entries
//                 whose fills match one history's rows are proposed for its evaluation (evidence.js), every other record
//                 stays in "Unassigned historical records"; the before/after totals are shown and must balance.
//   workspace     the evaluations (current / archived), which history on this device holds each, the unassigned records
//                 (assign them, explicitly, to an evaluation), and the histories on this device not linked yet.
// Nothing here deletes, moves or rewrites a record: assignments are added (and can be pointed elsewhere, with a trail);
// notes are copied.
import { useEffect, useMemo, useState } from 'react'
import { UNASSIGNED, evalById, recordsFor, EVAL_TYPES } from '../workspace/evaluations.js'
import { proposeCloud, proposeLocalDays, migrationTotals, totalsBalance } from '../workspace/evidence.js'
import { readLegacyLocal, readLedger, ledgerKey, unassignedLocal } from '../workspace/localScope.js'
import { setupWorkspaces, finishSetup, readPending, pendingKey, assignMany, linkDevice } from '../workspace/actions.js'
import { copyLegacyLocal } from '../workspace/localScope.js'
import { typeLabel } from '../review/histories.js'
import './workspace.css'

const usd = (c) => (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '' } }
const plural = (n, w) => `${n} ${n === 1 ? w : w.endsWith('y') ? w.slice(0, -1) + 'ies' : w + 's'}`
const TYPE_OPTS = EVAL_TYPES.map((t) => ({ value: t, label: typeLabel(t) }))
const histName = (h) => (h && h.label) || 'Your trading history (unnamed)'

function Totals({ totals, registry, names }) {
  const rows = [...totals.after.entries()]
  const nameOf = (k) => (k === UNASSIGNED ? 'Unassigned historical records' : (names && names[k]) || (evalById(registry, k) || {}).label || k)
  const ok = totalsBalance(totals.before, totals.total) && totalsBalance(totals.after, totals.total)
  return (
    <div className="ws-totals" data-testid="ws-totals">
      <table className="ws-table">
        <caption>Journal entries per workspace</caption>
        <thead><tr><th scope="col">Workspace</th><th scope="col">Entries</th><th scope="col">Gross</th><th scope="col">Net recorded</th></tr></thead>
        <tbody>
          {rows.map(([k, x]) => <tr key={k}><th scope="row">{nameOf(k)}</th><td>{x.records}</td><td>{usd(x.grossCents)}</td><td>{usd(x.netCents)}</td></tr>)}
        </tbody>
        <tfoot><tr><th scope="row">All entries (unchanged)</th><td>{totals.total.records}</td><td>{usd(totals.total.grossCents)}</td><td>{usd(totals.total.netCents)}</td></tr></tfoot>
      </table>
      <p className={ok ? 'ws-ok' : 'ws-bad'} role="status">{ok ? 'Every entry is counted once and the workspaces add up to your unchanged totals.' : 'The workspaces do not add up to your totals — do not continue; reload the page.'}</p>
    </div>
  )
}

// props: ws (useWorkspace), hs + histories (the device's histories), uid, journalAll, sessionsAll (raw lists), scope (the
// user's storage scope), get/set (device storage; set(k, null) removes), onOpenHistory(id), onNotesChanged()
export default function EvaluationWorkspaces({ ws, hs, histories, uid, journalAll, sessionsAll, journalLoaded, scope, get, set, onOpenHistory, onNotesChanged }) {
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [names, setNames] = useState({})
  const [types, setTypes] = useState({})
  const [evidence, setEvidence] = useState(null) // [{ evalId|historyId, fills, labelDays }] read from this device
  const [setupOpen, setSetupOpen] = useState(false)
  const [picked, setPicked] = useState({}) // assignment tool: { 'journal~id': true }
  const [target, setTarget] = useState('')
  const [linkPicks, setLinkPicks] = useState({})
  const [localTarget, setLocalTarget] = useState('')
  const say = (level, text) => setMsg({ level, text })
  const localReg = hs && hs.phase === 'ready' ? hs.registry : null
  const links = (hs && hs.links) || {}
  const pending = readPending(get(pendingKey(scope)))

  // the device's evidence (fills + label days of each history), read once the panel is used
  const loadEvidence = async (linkMap) => {
    if (!localReg) return []
    const out = []
    for (const h of localReg.histories) {
      const key = linkMap[h.id]
      if (!key) continue
      const e = await histories.evidenceOf(h.id)
      if (e) out.push({ evalId: key, fills: e.fills, labelDays: e.labelDays })
    }
    return out
  }

  // ---- legacy: the setup preview -------------------------------------------------------------------------------------
  // during the preview the "evaluations" are the device's histories (their ids stand in for the evaluations to come)
  const previewLinks = useMemo(() => (localReg ? Object.fromEntries(localReg.histories.map((h) => [h.id, 'e-' + (h.id === 'h-primary' ? '0'.repeat(16) : h.id.slice(2))])) : {}), [localReg])
  useEffect(() => {
    if (!setupOpen || evidence) return
    let live = true
    loadEvidence(previewLinks).then((e) => { if (live) setEvidence(e) })
    return () => { live = false }
  }, [setupOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  const records = useMemo(() => ({ journal: journalAll || [], sessions: Object.values(sessionsAll || {}) }), [journalAll, sessionsAll])
  const preview = useMemo(() => {
    if (!evidence) return null
    const cloud = proposeCloud(records, evidence, ws.assignments)
    const legacy = readLegacyLocal(get, scope)
    const notes = proposeLocalDays(Object.keys(legacy.notes), evidence)
    const refl = proposeLocalDays(Object.keys(legacy.discipline.reflections), evidence)
    return { cloud, notes, refl, legacy, totals: migrationTotals(records.journal, ws.assignments, cloud.proposals) }
  }, [evidence, records, ws.assignments]) // eslint-disable-line react-hooks/exhaustive-deps
  const previewNames = useMemo(() => (localReg ? Object.fromEntries(localReg.histories.map((h) => [previewLinks[h.id], h.label || names[h.id] || histName(h)])) : {}), [localReg, previewLinks, names])

  const balanced = preview ? totalsBalance(preview.totals.before, preview.totals.total) && totalsBalance(preview.totals.after, preview.totals.total) : false
  const runSetup = async () => {
    if (!preview || busy || !balanced) return
    setBusy(true)
    setMsg(null)
    const r = await setupWorkspaces({ uid, histories, scope, get, set, input: { names, types }, proposals: [], localPicks: null })
    if (!r.ok) { setBusy(false); return say('error', `Not set up: ${r.message}.`) }
    // EXACTLY the set the owner was shown: the preview's stand-in evaluation of each history -> that history's real one
    const realLinks = histories.state.links
    const real = Object.fromEntries(Object.entries(previewLinks).map(([h, fake]) => [fake, realLinks[h]]))
    const to = (e) => real[e] || null
    const items = preview.cloud.proposals.filter((p) => to(p.evalId)).map((p) => ({ collection: p.collection, docId: p.docId, evalId: to(p.evalId), basis: 'evidence', evidence: p.evidence }))
    const picks = { notes: preview.notes.proposals.filter((p) => to(p.evalId)).map((p) => ({ id: p.id, evalId: to(p.evalId) })), reflections: preview.refl.proposals.filter((p) => to(p.evalId)).map((p) => ({ id: p.id, evalId: to(p.evalId) })) }
    const a = await assignMany(uid, items)
    const c = copyLegacyLocal(get, set, scope, picks)
    setBusy(false)
    setSetupOpen(false)
    setEvidence(null)
    if (onNotesChanged) onNotesChanged()
    const extra = a.failed || c.error ? ` Some steps did not finish (${[a.failed ? plural(a.failed, 'assignment') + ' not saved' : '', c.error || ''].filter(Boolean).join('; ')}) — they can be applied again below.` : ''
    say(a.failed || c.error ? 'error' : 'ok', `Evaluation workspaces are set up. ${plural(a.done, 'Journal entry')} attributed on evidence, ${plural(c.copied, 'note')} copied; everything else is in “Unassigned historical records”. Nothing was deleted or changed.${extra}`)
  }
  const resume = async () => {
    setBusy(true)
    const r = await finishSetup({ uid, histories, scope, get, set, pending })
    setBusy(false)
    say(r.ok ? 'ok' : 'error', r.ok ? 'Setup finished on this device.' : `Not finished: ${r.message}.`)
  }

  // ---- workspace: unassigned records -----------------------------------------------------------------------------------
  const unassigned = useMemo(() => {
    if (ws.mode !== 'workspace') return null
    const sc = { mode: 'workspace', evalId: UNASSIGNED, assignments: ws.assignments }
    return { journal: recordsFor('journal', journalAll || [], sc), sessions: recordsFor('sessions', Object.values(sessionsAll || {}), sc) }
  }, [ws.mode, ws.assignments, journalAll, sessionsAll])
  const localLeft = ws.mode === 'workspace' ? unassignedLocal(readLegacyLocal(get, scope), readLedger(get(ledgerKey(scope)))) : null
  const pickedItems = Object.keys(picked).filter((k) => picked[k])
  const assignPicked = async () => {
    if (!target || !pickedItems.length || busy) return
    setBusy(true)
    const items = pickedItems.map((k) => { const i = k.indexOf('~'); return { collection: k.slice(0, i), docId: k.slice(i + 1), evalId: target, basis: 'owner', evidence: 'owner-assigned' } })
    const r = await assignMany(uid, items)
    setBusy(false)
    setPicked({})
    const name = (evalById(ws.registry, target) || {}).label
    say(r.failed ? 'error' : 'ok', `${plural(r.done, 'record')} assigned to “${name}”.${r.failed ? ` ${r.failed} could not be saved — try again.` : ''} The records themselves are unchanged.`)
  }
  const copyLocal = (kind) => {
    if (!localTarget) return
    const ids = localLeft[kind]
    const r = copyLegacyLocal(get, set, scope, { [kind]: ids.map((id) => ({ id, evalId: localTarget })) })
    if (onNotesChanged) onNotesChanged()
    say(r.error ? 'error' : 'ok', r.error ? `Not copied: ${r.error}.` : `${plural(r.copied, 'item')} copied to “${(evalById(ws.registry, localTarget) || {}).label}”${r.kept ? ` (${r.kept} it already had were kept as they were)` : ''}. The originals are unchanged.`)
  }
  const unlinked = localReg && ws.mode === 'workspace' ? localReg.histories.filter((h) => !links[h.id]) : []
  // workspace mode: evidence matches available from this device's linked histories (a resumed or second-device setup)
  const [wsEvidence, setWsEvidence] = useState(null)
  const checkEvidence = async () => {
    setBusy(true)
    const real = await loadEvidence(links)
    const legacy = readLegacyLocal(get, scope)
    const led = readLedger(get(ledgerKey(scope)))
    const cloud = proposeCloud(records, real, ws.assignments)
    const notes = proposeLocalDays(Object.keys(legacy.notes).filter((k) => !led.notes[k]), real).proposals
    const refl = proposeLocalDays(Object.keys(legacy.discipline.reflections).filter((k) => !led.reflections[k]), real).proposals
    setWsEvidence({ cloud, notes, refl, totals: migrationTotals(records.journal, ws.assignments, cloud.proposals) })
    setBusy(false)
  }
  const applyEvidence = async () => {
    if (!wsEvidence || busy) return
    setBusy(true)
    const a = await assignMany(uid, wsEvidence.cloud.proposals.map((p) => ({ collection: p.collection, docId: p.docId, evalId: p.evalId, basis: 'evidence', evidence: p.evidence })))
    const c = copyLegacyLocal(get, set, scope, { notes: wsEvidence.notes, reflections: wsEvidence.refl })
    setBusy(false)
    setWsEvidence(null)
    if (onNotesChanged) onNotesChanged()
    say(a.failed || c.error ? 'error' : 'ok', `${plural(a.done, 'Journal entry')} attributed on evidence, ${plural(c.copied, 'note')} copied.${a.failed ? ` ${a.failed} not saved — check again.` : ''}${c.error ? ` ${c.error}.` : ''}`)
  }
  const resumeWs = async () => {
    setBusy(true)
    const r = await finishSetup({ uid, histories, scope, get, set, pending })
    setBusy(false)
    if (!r.ok) return say('error', `Not finished: ${r.message}.`)
    say('ok', 'This device is linked. Check for evidence matches below to finish attributing your records.')
  }
  const liveTotals = ws.mode === 'workspace' ? migrationTotals(records.journal, ws.assignments, []) : null
  const liveNames = ws.mode === 'workspace' ? Object.fromEntries(ws.registry.evaluations.map((e) => [e.id, e.label])) : {}
  const doLink = async () => {
    const p = Object.fromEntries(Object.entries(linkPicks).filter(([, e]) => e))
    if (!Object.keys(p).length) return
    setBusy(true)
    const r = await linkDevice({ histories, ws, picks: p })
    setBusy(false)
    setLinkPicks({})
    say(r.ok ? 'ok' : 'error', r.ok ? 'Linked. Each history on this device now shows its evaluation.' : `Not linked: ${r.message}.`)
  }

  const Msg = msg ? <div className={`lab-notice lab-notice--${msg.level === 'ok' ? 'ok' : 'error'} ah-msg`} role={msg.level === 'ok' ? 'status' : 'alert'} data-testid="ws-msg">{msg.text}</div> : null

  if (ws.mode === 'loading') return <section className="ws-panel" aria-labelledby="ws-h"><h3 id="ws-h" tabIndex={-1}>Evaluation workspaces</h3><p>Reading your evaluation list…</p></section>
  if (ws.mode === 'blocked') return <section className="ws-panel" aria-labelledby="ws-h"><h3 id="ws-h" tabIndex={-1}>Evaluation workspaces</h3><p className="ws-bad" role="alert">Your evaluation list could not be read ({ws.cloud.message || ws.cloud.code || 'unknown problem'}). Nothing new is saved until it can be — reload the page, or check your connection.</p></section>

  if (ws.mode === 'legacy') {
    return (
      <section className="ws-panel" aria-labelledby="ws-h" data-testid="ws-legacy">
        <h3 id="ws-h" tabIndex={-1}>Evaluation workspaces</h3>
        <p>Keep each evaluation’s Journal, sessions, notes and commitments apart, so a new evaluation starts clean and an old one stays exactly as it was.</p>
        {pending ? <p className="ws-bad" role="alert">A setup started earlier on this device did not finish. <button type="button" className="lab-btn" disabled={busy} onClick={resume}>Finish setup</button></p> : null}
        {!setupOpen ? <button type="button" className="lab-btn" disabled={!localReg || !journalLoaded} onClick={() => { setMsg(null); setSetupOpen(true) }}>Set up evaluation workspaces…</button> : (
          <div className="ws-setup" data-testid="ws-setup">
            <h4>What setup will do</h4>
            <ul>
              <li>Matches to an archived evaluation are final once applied (an archived evaluation never changes afterwards) — check the counts below first.</li>
              <li>Each account history on this device becomes an evaluation with the same name; your current one stays current, archived ones stay archived (read-only).</li>
              <li>A Journal entry is placed in an evaluation only when its broker fills are in that history’s imported rows. Manual entries, session declarations and anything without that evidence go to <b>Unassigned historical records</b>, where you can assign them yourself.</li>
              <li>Nothing is deleted, moved or rewritten. Your entries keep every figure; only a separate note of which evaluation each belongs to is added.</li>
            </ul>
            {localReg ? localReg.histories.map((h) => (
              <div key={h.id} className="ws-row">
                <b>{histName(h)}</b> <span>{h.status === 'active' ? 'Current' : 'Archived'}</span>
                {!h.label ? <label className="sl-f"><span>Name for this evaluation</span><input value={names[h.id] || ''} maxLength={60} onChange={(e) => setNames({ ...names, [h.id]: e.target.value })} /></label> : null}
                {!h.type ? <label className="sl-f"><span>Type</span><select value={types[h.id] || ''} onChange={(e) => setTypes({ ...types, [h.id]: e.target.value })}><option value="">Choose…</option>{TYPE_OPTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label> : null}
              </div>
            )) : null}
            {!preview ? <p>Checking your records against the histories on this device…</p> : (
              <>
                <p data-testid="ws-preview">{plural(preview.cloud.proposals.length, 'Journal entry')} matched to an evaluation by their fills; {plural(preview.cloud.unassigned.length, 'record')} will be unassigned ({preview.cloud.unassigned.filter((u) => u.reason === 'ambiguous').length} because their fills are in more than one history). Device notes: {preview.notes.proposals.length + preview.refl.proposals.length} matched, {preview.notes.unassigned.length + preview.refl.unassigned.length} unassigned; commitments ({Object.keys(preview.legacy.discipline.commitments).length}) stay unassigned until you choose.</p>
                <Totals totals={preview.totals} names={previewNames} />
              </>
            )}
            <span className="ah-actions">
              <button type="button" className="lab-btn" disabled={!preview || busy || !balanced} onClick={runSetup}>Set up — nothing is deleted</button>
              <button type="button" className="lab-btn" disabled={busy} onClick={() => { setSetupOpen(false); setEvidence(null) }}>Cancel</button>
            </span>
          </div>
        )}
        {Msg}
      </section>
    )
  }

  // ---- workspace mode -------------------------------------------------------------------------------------------------
  const evals = ws.registry.evaluations
  const histOf = (evalId) => (localReg ? localReg.histories.find((h) => links[h.id] === evalId) : null)
  return (
    <section className="ws-panel" aria-labelledby="ws-h" data-testid="ws-panel">
      <h3 id="ws-h" tabIndex={-1}>Evaluation workspaces</h3>
      {pending ? <div className="lab-notice lab-notice--error" role="alert" data-testid="ws-resume">The setup started on this device did not finish linking its histories. <button type="button" className="lab-btn" disabled={busy} onClick={resumeWs}>Finish setup</button></div> : null}
      <ul className="ws-list">
        {[...evals].reverse().map((e) => {
          const h = histOf(e.id)
          const open = ws.viewEvalId === e.id
          return (
            <li key={e.id} className={`ws-eval${e.status === 'active' ? ' ws-eval--current' : ''}`} data-testid="ws-eval">
              <b>{e.label}</b> <span className="ws-state">{e.status === 'active' ? 'Current' : `Archived ${day(e.archivedAt)}`}</span> <span>{typeLabel(e.type)}</span>
              {open ? <span className="ws-open">Open now</span> : h ? <button type="button" className="lab-btn" onClick={() => { ws.closeUnassigned(); onOpenHistory(h.id) }}>{e.status === 'active' ? 'Open current' : 'Look back'}</button> : <span className="ws-note">No history of it on this device</span>}
            </li>
          )
        })}
      </ul>
      {unassigned ? (
        <div className="ws-unassigned" data-testid="ws-unassigned">
          <h4>Unassigned historical records</h4>
          <p>{plural(unassigned.journal.length, 'Journal entry')}, {plural(unassigned.sessions.length, 'session')} and, on this device, {plural(localLeft.notes.length, 'day note')}, {plural(localLeft.reflections.length, 'reflection')} and {plural(localLeft.commitments.length, 'commitment')} from before workspaces, with no evidence tying them to one evaluation. They are kept, unchanged and read-only, and are not counted in any evaluation until you assign them.</p>
          {ws.unassignedOpen ? <button type="button" className="lab-btn" onClick={ws.closeUnassigned}>Back to current evaluation</button> : <button type="button" className="lab-btn" onClick={ws.openUnassigned}>Look at them</button>}
          {unassigned.journal.length + unassigned.sessions.length ? (
            <details className="ws-assign">
              <summary>Assign records to an evaluation…</summary>
              <fieldset>
                <legend>Records</legend>
                {unassigned.journal.slice(0, 200).map((r) => (
                  <label key={r.id} className="ws-check"><input type="checkbox" checked={!!picked['journal~' + r.id]} onChange={(e) => setPicked({ ...picked, ['journal~' + r.id]: e.target.checked })} />
                    {String(r.ts || '').slice(0, 10)} · {r.instrument || r.strategy || 'trade'} · {r.source === 'manual-entry' ? 'manual' : r.source === 'tradovate-csv' || r.source === 'ninjatrader-csv' ? 'CSV' : r.source || 'logged'}{r.outcome && typeof r.outcome.pnl === 'number' ? ` · ${usd(Math.round(r.outcome.pnl * 100))}` : ''}</label>
                ))}
                {unassigned.sessions.slice(0, 200).map((d) => (
                  <label key={d.id} className="ws-check"><input type="checkbox" checked={!!picked['sessions~' + d.id]} onChange={(e) => setPicked({ ...picked, ['sessions~' + d.id]: e.target.checked })} />Session {d.tradeDate}{d.declaration ? ' · declared' : ''}</label>
                ))}
              </fieldset>
              <label className="sl-f"><span>Assign to</span><select value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose an evaluation…</option>{evals.map((e) => <option key={e.id} value={e.id}>{e.label}{e.status === 'active' ? ' (current)' : ''}</option>)}</select></label>
              {target && (evalById(ws.registry, target) || {}).status === 'archived' ? <p className="ws-bad">Assigning to an archived evaluation is final: it cannot be undone in the app.</p> : null}
              <button type="button" className="lab-btn" disabled={!target || !pickedItems.length || busy} onClick={assignPicked}>Assign {plural(pickedItems.length, 'record')}</button>
            </details>
          ) : null}
          {localLeft.notes.length + localLeft.reflections.length + localLeft.commitments.length ? (
            <details className="ws-assign">
              <summary>Copy this device’s unassigned notes to an evaluation…</summary>
              <label className="sl-f"><span>Copy to</span><select value={localTarget} onChange={(e) => setLocalTarget(e.target.value)}><option value="">Choose an evaluation…</option>{evals.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</select></label>
              <span className="ah-actions">
                {localLeft.notes.length ? <button type="button" className="lab-btn" disabled={!localTarget} onClick={() => copyLocal('notes')}>Copy {plural(localLeft.notes.length, 'day note')}</button> : null}
                {localLeft.reflections.length ? <button type="button" className="lab-btn" disabled={!localTarget} onClick={() => copyLocal('reflections')}>Copy {plural(localLeft.reflections.length, 'reflection')}</button> : null}
                {localLeft.commitments.length ? <button type="button" className="lab-btn" disabled={!localTarget} onClick={() => copyLocal('commitments')}>Copy {plural(localLeft.commitments.length, 'commitment')}</button> : null}
              </span>
            </details>
          ) : null}
        </div>
      ) : null}
      {liveTotals ? (
        <details className="ws-assign" data-testid="ws-live-totals">
          <summary>Journal totals per evaluation, as stored now</summary>
          <Totals totals={liveTotals} registry={ws.registry} names={liveNames} />
        </details>
      ) : null}
      {journalLoaded && !unlinked.length && Object.keys(links).length ? (
        <div className="ws-link" data-testid="ws-evidence">
          <h4>Evidence from this device</h4>
          {!wsEvidence ? <button type="button" className="lab-btn" disabled={busy} onClick={checkEvidence}>Check for evidence matches</button> : (
            <>
              <p>{plural(wsEvidence.cloud.proposals.length, 'Journal entry')} and {plural(wsEvidence.notes.length + wsEvidence.refl.length, 'note')} can be attributed by their fills or trades on this device. Matches to an archived evaluation are final.</p>
              <Totals totals={wsEvidence.totals} registry={ws.registry} names={liveNames} />
              <span className="ah-actions">
                <button type="button" className="lab-btn" disabled={busy || !(wsEvidence.cloud.proposals.length + wsEvidence.notes.length + wsEvidence.refl.length) || !totalsBalance(wsEvidence.totals.after, wsEvidence.totals.total)} onClick={applyEvidence}>Apply these matches</button>
                <button type="button" className="lab-btn" onClick={() => setWsEvidence(null)}>Cancel</button>
              </span>
            </>
          )}
        </div>
      ) : null}
      {unlinked.length ? (
        <div className="ws-link" data-testid="ws-link">
          <h4>Histories on this device not linked to an evaluation</h4>
          <p>Choose the evaluation each one belongs to: this device’s current history can only belong to the current evaluation, an archived one only to an archived evaluation. Until then it is shown with nothing from the cloud.</p>
          {unlinked.map((h) => (
            <label key={h.id} className="sl-f"><span>{histName(h)} ({h.status === 'active' ? 'current on this device' : 'archived'})</span>
              <select value={linkPicks[h.id] || ''} onChange={(e) => setLinkPicks({ ...linkPicks, [h.id]: e.target.value })}><option value="">Not linked</option>{evals.filter((e) => (e.status === 'active') === (h.status === 'active')).map((e) => <option key={e.id} value={e.id}>{e.label}{e.status === 'active' ? ' (current)' : ''}</option>)}</select></label>
          ))}
          <button type="button" className="lab-btn" disabled={busy || !Object.values(linkPicks).some(Boolean)} onClick={doLink}>Link</button>
        </div>
      ) : null}
      {Msg}
    </section>
  )
}
