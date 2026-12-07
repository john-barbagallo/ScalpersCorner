// NinjaTrader Executions — identity confidence, held executions and "replace this imported report" (import card).
//   IdentityLine      how the identity of a saved import's fills is known: native ID (2+ exports) / source fingerprint
//                     (one export) / reconciled by you. Never "broker-verified".
//   HeldExecutions    round trips the identity check held, with the reason and the answers the span allows
//   ReplaceReport     a deliberate, previewed replacement of one saved NinjaTrader report; the replaced file is kept
//                     (download it, or put it back)
// Every change goes through the Lab's reducer (review/identityOps.js): nothing is decided here.
import { useId, useMemo, useRef, useState } from 'react'
import { usd } from './format.js'
import { plural } from './copy.js'
import { deriveLab } from '../../review/index.js'
import { heldExecutions, fillProvenance, lotProvenance, isExecutionImport, PROVENANCE_LABEL } from '../../import/executionIdentity.js'
import { replaceImport, replacedReportsOf } from '../../review/identityOps.js'
import { ninjatraderExecutions } from '../../import/adapters/ninjatraderExecutions.js'
import { sha256Hex } from '../../review/sha256.js'
import { downloadText } from '../../export/download.js'
import { useFocusAfter } from './useFocusAfter.js'

const LEVELS = ['native-id', 'fingerprint', 'manual']
const STATUS_TEXT = {
  conflict: 'Conflict: same execution ID, different values',
  'id-changed': 'Execution ID changed?',
  ambiguous: 'Ambiguous: identical fills, counts differ',
  partial: 'Export and history disagree',
}
const FILL_TEXT = { new: 'new', saved: 'already saved', linked: 'linked by you', conflict: 'conflict', 'id-changed': 'ID changed?', ambiguous: 'ambiguous' }

// lots of one import (or all NinjaTrader lots) by identity confidence
export function provenanceCounts(state, importId = null) {
  const prov = fillProvenance(state)
  const out = { 'native-id': 0, fingerprint: 0, manual: 0 }
  for (const lot of Object.values(state.lots)) {
    if (importId && !(state.lotImports[`${lot.accountLabel}::${lot.lotKey}`] || []).includes(importId)) continue
    const l = lotProvenance(prov, lot)
    if (l) out[l]++
  }
  return out
}

export function IdentityLine({ state, importId }) {
  const c = useMemo(() => provenanceCounts(state, importId), [state, importId])
  const held = useMemo(() => heldExecutions(state).filter((h) => h.importId === importId), [state, importId])
  const total = LEVELS.reduce((a, k) => a + c[k], 0)
  if (!total && !held.length) return null
  return (
    <span className="lab-import-result__identity" data-testid="import-identity">
      Identity of these matched lots: {LEVELS.filter((k) => c[k]).map((k) => `${c[k]} ${PROVENANCE_LABEL[k]}`).join(' · ') || 'none saved'}
      {held.length ? <b> · {plural(held.reduce((a, h) => a + h.segment.fills.length, 0), 'fill')} held for your decision</b> : null}
      <span className="cal-sub"> (from the export itself — not broker-verified)</span>
    </span>
  )
}

export function HeldExecutions({ state, dispatch, readOnly = false }) {
  const held = useMemo(() => heldExecutions(state), [state])
  const rootRef = useRef(null)
  const focusAfter = useFocusAfter()
  const offId = useId()
  if (!held.length) return null
  // after an answer: the next held span (the previous one when it was the last), else the section heading, else Import
  const decide = (h, choice, at) => {
    focusAfter(() => {
      const root = rootRef.current
      if (!root) return null
      const spans = root.querySelectorAll('[data-testid="held-span"]')
      return spans.length ? spans[Math.min(at, spans.length - 1)] : root.querySelector('#nt-held-h')
    })
    dispatch({ type: 'identityResolve', importId: h.importId, segmentKey: h.segment.key, choice, at: new Date().toISOString() })
  }
  return (
    <section className="lab-section" aria-labelledby="nt-held-h" data-testid="held-executions" ref={rootRef}>
      <h4 id="nt-held-h" tabIndex={-1}>Held executions ({held.length} round trip{held.length === 1 ? '' : 's'})</h4>
      <p className="cal-sub">These NinjaTrader fills were not added: their execution IDs and their values (account, contract, side, time, price, size) do not agree with what is already saved. Nothing else in those files was held. Saved fills are never replaced.</p>
      <ul className="lab-checks">
        {held.map((h, i) => {
          const s = h.segment
          const posWarn = s.fills.some((f) => f.status === 'id-changed' && f.positionMatches)
          return (
            <li key={h.importId + s.key} className="lab-check lab-check--warn" data-testid="held-span" tabIndex={-1}>
              <b>{STATUS_TEXT[s.status] || s.status}</b> — {s.symbol} · {h.fileName} · {h.accountLabel}
              <div className="cal-sub">{s.reason}.</div>
              <ul>{s.fills.map((f) => <li key={f.fillId}><span className="sl-mono">line {f.line}: {f.nativeId}</span> — {FILL_TEXT[f.status] || f.status}</li>)}</ul>
              {s.choices.length ? (
                <div className="lab-actions">
                  {s.choices.includes('same') ? <button type="button" className="lab-btn" disabled={readOnly} aria-describedby={readOnly ? offId : undefined} onClick={() => decide(h, 'same', i)}>Same execution — keep the saved fill, link the new ID</button> : null}
                  {s.choices.includes('different') ? <button type="button" className="lab-btn" disabled={readOnly} aria-describedby={readOnly ? offId : undefined} onClick={() => decide(h, 'different', i)}>Different execution — add it</button> : null}
                  {s.choices.includes('different') && posWarn ? <div className="cal-sub">NinjaTrader&apos;s Position column is the same for both, which points to the same execution: two different fills would have moved the position twice.</div> : null}
                </div>
              ) : <div className="cal-sub">No answer fits this one. If the newer export is the correct one, replace the imported report below.</div>}
            </li>
          )
        })}
      </ul>
      {readOnly ? <p className="cal-sub" id={offId}>This account history is archived: held executions can be read here, not answered.</p> : null}
    </section>
  )
}

// A previewed replacement of ONE saved NinjaTrader Executions report (same account). confirmCurrent: the Lab's check that
// the destination is still the current account.
export function ReplaceReport({ state, dispatch, readOnly = false, confirmCurrent = null, readFile }) {
  const imports = state.imports.filter(isExecutionImport)
  const kept = replacedReportsOf(state)
  const [target, setTarget] = useState('')
  const [plan, setPlan] = useState(null)
  const summaryRef = useRef(null)
  const fileRef = useRef(null)
  const previewRef = useRef(null)
  const focusAfter = useFocusAfter()
  const offId = useId()
  if (!imports.length && !kept.length) return null
  const toSummary = () => focusAfter(() => summaryRef.current)
  const showPlan = (p) => { setPlan(p); if (!p.error) focusAfter(() => previewRef.current) }
  const old = imports.find((i) => i.importId === target) || null
  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file || !old) return
    let text
    try { text = await readFile(file) } catch { text = null }
    if (text == null) return showPlan({ error: 'the file could not be read' })
    const meta = { importId: sha256Hex(text), fileName: file.name, accountLabel: old.accountLabel, timeZone: old.timeZone }
    const parsed = ninjatraderExecutions.parse(text, meta)
    if (!parsed.ok) return showPlan({ error: parsed.errors[0] ? parsed.errors[0].message : 'not a NinjaTrader Executions export' })
    const r = replaceImport(state, old.importId, parsed, meta, 'preview')
    if (r.error) return showPlan({ error: r.error })
    const a = deriveLab(state), b = deriveLab(r.state)
    const gross = (lab) => lab.trips.reduce((x, t) => x + t.grossCents, 0)
    showPlan({ parsed, meta, before: { trips: a.trips.length, lots: Object.keys(state.lots).length, gross: gross(a) }, after: { trips: b.trips.length, lots: Object.keys(r.state.lots).length, gross: gross(b), held: heldExecutions(r.state).filter((h) => h.importId === meta.importId).length, recon: b.recon.ok } })
  }
  const apply = async () => {
    if (confirmCurrent && !(await confirmCurrent())) return dispatch({ type: 'feedback', level: 'error', text: 'Nothing changed: this history is no longer your current account.' })
    dispatch({ type: 'replaceImport', oldImportId: old.importId, parsed: plan.parsed, meta: plan.meta, at: new Date().toISOString() })
    toSummary()
    setPlan(null); setTarget('')
  }
  const cancel = () => { setPlan(null); focusAfter(() => fileRef.current || summaryRef.current) }
  return (
    <details className="lab-more" data-testid="replace-report">
      <summary ref={summaryRef}>Replace an imported NinjaTrader report{kept.length ? ` · ${kept.length} replaced kept` : ''}</summary>
      {readOnly ? <p className="cal-sub" id={offId}>This account history is archived: its reports can be downloaded, not replaced or put back.</p> : null}
      {imports.length ? (
        <div className="sl-form">
          <label className="sl-f sl-f--wide">
            <span>Report to replace</span>
            <select aria-label="Report to replace" value={target} onChange={(e) => { setTarget(e.target.value); setPlan(null) }}>
              <option value="">Choose…</option>
              {imports.map((i) => <option key={i.importId} value={i.importId}>{i.fileName} · {i.accountLabel}</option>)}
            </select>
          </label>
          {old ? (
            <label className={`lab-file${readOnly ? ' lab-file--off' : ''}`}>
              <span>Select the replacement Executions CSV (same account)</span>
              <input type="file" accept=".csv,text/csv" aria-label="Replacement Executions CSV" disabled={readOnly} aria-describedby={readOnly ? offId : undefined} onChange={onFile} ref={fileRef} />
            </label>
          ) : null}
        </div>
      ) : null}
      {plan && plan.error ? <p className="lab-notice lab-notice--error" role="alert">Not replaced: {plan.error}.</p> : null}
      {plan && !plan.error ? (
        <div className="lab-notice lab-notice--warn" data-testid="replace-preview">
          <h5 className="lab-preview-h" tabIndex={-1} ref={previewRef}>Preview — nothing changed yet.</h5>
          <p>{old.fileName} → {plan.meta.fileName}</p>
          <dl className="imp-facts">
            <div><dt>Round trips</dt><dd>{plan.before.trips} → {plan.after.trips}</dd></div>
            <div><dt>Matched lots</dt><dd>{plan.before.lots} → {plan.after.lots}</dd></div>
            <div><dt>Gross</dt><dd>{usd(plan.before.gross)} → {usd(plan.after.gross)}</dd></div>
            <div><dt>Held in the new file</dt><dd>{plan.after.held}</dd></div>
            <div><dt>Reconciliation after</dt><dd>{plan.after.recon ? 'passes' : 'fails'}</dd></div>
          </dl>
          <p className="cal-sub">The replaced file is kept in this history (device copy and backup file): you can download it or put it back.</p>
          <div className="lab-actions">
            <button type="button" className="lab-btn lab-btn--primary" disabled={readOnly} onClick={apply}>Replace the report</button>
            <button type="button" className="lab-btn" onClick={cancel}>Cancel</button>
          </div>
        </div>
      ) : null}
      {kept.length ? (
        <ul data-testid="replaced-kept">
          {kept.map((k) => (
            <li key={k.importId}>
              Replaced: {k.fileName} · {k.accountLabel}{k.replacedAt ? ` · ${k.replacedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}{' '}
              <button type="button" className="lab-btn" onClick={() => downloadText(k.sourceText, k.fileName, 'text/csv')}>Download it</button>{' '}
              <button type="button" className="lab-btn" disabled={readOnly} aria-describedby={readOnly ? offId : undefined} onClick={() => { toSummary(); dispatch({ type: 'putBack', keptImportId: k.importId, at: new Date().toISOString() }) }}>Put it back</button>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  )
}
