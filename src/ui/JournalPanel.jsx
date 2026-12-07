// T4.2 — the journal view. Lists the signed-in user's logged trades (persisted in Firestore), grouped by ES trade
// date, and lets them record the post-trade outcome on each. DISPLAY ONLY: records are shown from the fields they
// already hold (journal/journalView.js) — nothing is rewritten, and no description, P&L or R is invented.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { journalVerdict, journalSize } from '../journal/provenance.js'
import { optionalNumber, outcomeFields } from '../journal/outcome.js'
import { sameOutcome, baseOf } from '../journal/outcomeConflict.js'
import { isBrokerRecord, isUnverifiedBroker, unverifiedReason, isCsvRecord } from '../journal/calibration.js'
import { describe, groupByTradeDate, fmtTradeDate, recordKind, KIND_LABEL, KIND_HELP, STAMP_FMT } from '../journal/journalView.js'
import { InfoTip } from './InfoTip.jsx'
import JournalSessions from './session/JournalSessions.jsx'
import ManualTradeForm from './ManualTradeForm.jsx'
import CsvConfirmForm from './CsvConfirmForm.jsx'
import CsvDayConfirm from './CsvDayConfirm.jsx'
import { csvConfirmState, CSV_STATE_LABEL } from '../journal/csvConfirmState.js'
import { csvConfirmSummary } from '../journal/csvConfirm.js'
import { labPrefillFor } from '../journal/labHandoff.js'
import { etWall, outcomeEditedElsewhere } from '../journal/manualTrade.js'
import { filterJournal, journalFacets, filteredTotals, isFiltered, EMPTY_FILTERS, NO_SETUP } from '../journal/journalFilters.js'
import { fmtAvgPrice, fmtFillPrice } from './priceFormat.js'

const GRADE_CLASS = { 'A+': 'grade--Aplus', A: 'grade--A', B: 'grade--B', none: 'grade--none' }
const HISTORICAL_GRADES = new Set(['A+', 'A', 'B'])

const fmtTs = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  try { return Number.isNaN(d.getTime()) ? iso : STAMP_FMT.format(d) } catch { return iso }
}

// A value the record does not hold starts BLANK, never 0: an unrecorded entry's stored zeros are schema defaults,
// and a missing R (e.g. an imported round trip with no inferable stop) must stay missing when the form is saved.
const initial = (entry, k) => {
  const v = entry.outcomeRecorded && entry.outcome ? entry.outcome[k] : null
  return v == null || v === '' || !Number.isFinite(Number(v)) ? '' : v
}
// the form's field values for a stored outcome (its base)
const fieldsOf = (b) => {
  const o = b.outcome || {}
  // V1.3: no default rules answer. Only a RECORDED outcome has one (an unrecorded snapshot's stored true is the schema's
  // placeholder, not the trader's answer); the trader answers yes or no before the outcome is recorded.
  const adherence = b.outcomeRecorded && (o.ruleAdherence === true || o.ruleAdherence === false) ? o.ruleAdherence : null
  return { resultR: initial(b, 'resultR'), pnl: initial(b, 'pnl'), adherence, notes: o.notes ?? '', tags: Array.isArray(o.tags) ? o.tags.join(', ') : typeof o.tags === 'string' ? o.tags : '' }
}
const showOutcome = (b) => {
  if (!b.outcomeRecorded) return 'no outcome recorded'
  const o = b.outcome || {}
  const r = optionalNumber(o.resultR), p = optionalNumber(o.pnl)
  const src = o.rSource === 'inferred' ? ' (inferred)' : o.rSource === 'manual' ? ' (entered)' : ''
  return [r == null ? 'no R' : `${r}R${src}`, p == null ? 'no P&L' : `$${p}`, o.ruleAdherence === false ? 'rules not followed' : null, o.notes ? `notes “${String(o.notes).slice(0, 60)}”` : null, Array.isArray(o.tags) && o.tags.length ? `tags ${o.tags.join(', ')}` : null].filter(Boolean).join(' · ')
}

// STALE-FORM protection (journal/outcomeConflict.js): the form keeps the stored outcome it opened on (base). When the
// live record differs from it (another tab or device saved meanwhile), saving is held and the trader chooses: load the
// latest (discarding their edits only after a confirmation) or apply THEIR EDITS to the newer outcome — only the fields
// they changed; everything they did not touch keeps the newer value and its provenance. The save itself also checks, in
// a transaction, that the stored outcome is still the one it is based on — a race between two saves is refused.
const FIELD_LABEL = { resultR: 'R', pnl: 'P&L', adherence: 'followed rules', notes: 'notes', tags: 'tags' }
const fieldText = (k, f) => (k === 'resultR' ? (f.resultR === '' ? 'no R' : `${f.resultR}R`) : k === 'pnl' ? (f.pnl === '' ? 'no P&L' : `$${f.pnl}`) : k === 'adherence' ? (f.adherence == null ? 'not answered' : f.adherence ? 'yes' : 'no') : k === 'notes' ? (f.notes ? `“${String(f.notes).slice(0, 40)}”` : 'none') : (f.tags || 'none'))
// draft / onDraft: the Journal keeps a form's UNSAVED edits (with the outcome they are based on) while a filter hides its
// row, and gives them back when the row shows again — a filter change never discards typed work.

// a NinjaTrader record's per-fill identity counts in words (never "broker-verified")
const ID_WORDS = { 'native-id': 'native ID seen in 2+ exports', fingerprint: 'source fingerprint, one export', manual: 'reconciled by you' }
function ntIdentityText(idn) {
  if (!idn || !idn.fills) return 'unverified'
  const parts = ['native-id', 'fingerprint', 'manual'].filter((k) => idn.fills[k]).map((k) => idn.fills[k] + ' ' + ID_WORDS[k])
  return (parts.join(', ') || 'unverified') + ' — not broker-verified'
}

function OutcomeForm({ entry, onSave, draft = null, onDraft = null }) {
  const [base, setBase] = useState(() => (draft ? draft.base : baseOf(entry)))
  const [superseded, setSuperseded] = useState(() => (draft ? draft.superseded : [])) // outcomes this form moved past (its own save / a load), until the live record catches up
  const start = draft ? draft.form : fieldsOf(base)
  const [resultR, setResultR] = useState(start.resultR)
  const [pnl, setPnl] = useState(start.pnl)
  const [adherence, setAdherence] = useState(start.adherence)
  const [notes, setNotes] = useState(start.notes)
  const [tags, setTags] = useState(start.tags)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(() => (draft && draft.err) || '')
  const [saved, setSaved] = useState('')
  const [serverLatest, setServerLatest] = useState(() => (draft && draft.serverLatest) || null) // the newer outcome a refused save reported
  const [confirmLoad, setConfirmLoad] = useState(false)
  const keepRef = useRef(null)
  const rRef = useRef(null)
  const form = { resultR, pnl, adherence, notes, tags }
  const sameR = (a, b) => String(a).trim() === String(b).trim() || optionalNumber(a) === optionalNumber(b)
  // which fields the trader changed in this form (relative to the outcome it is based on)
  const now = fieldsOf(base)
  const tagList = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean).join(',')
  const changed = Object.keys(FIELD_LABEL).filter((k) => (k === 'resultR' || k === 'pnl' ? !sameR(form[k], now[k]) : k === 'tags' ? tagList(form.tags) !== tagList(now.tags) : k === 'notes' ? String(form.notes).trim() !== String(now.notes).trim() : form[k] !== now[k]))
  const dirty = changed.length > 0
  useEffect(() => {
    if (onDraft) onDraft(entry.id, dirty ? { base, superseded, form: { resultR, pnl, adherence, notes, tags }, err, serverLatest } : null)
  }, [dirty, base, superseded, resultR, pnl, adherence, notes, tags, err, serverLatest]) // eslint-disable-line react-hooks/exhaustive-deps

  // the live record caught up with this form's own save: forget the superseded base
  useEffect(() => { if (superseded.length && sameOutcome(base, entry)) setSuperseded([]) }, [entry, base, superseded])
  useEffect(() => { if (serverLatest && sameOutcome(serverLatest, entry)) setServerLatest(null) }, [entry, serverLatest])
  // the newer stored outcome, if the record moved on since the form opened. Never while saving, never the form's own
  // save (the live record still showing the superseded base is not a change elsewhere); a live record that differs from
  // both the base and a refused save's report is the newest thing known.
  const liveMoved = !sameOutcome(base, entry) && !superseded.some((x) => sameOutcome(x, entry))
  const latest = busy ? null : liveMoved ? baseOf(entry) : serverLatest && !sameOutcome(base, serverLatest) ? serverLatest : null

  // the values to save on top of outcome b: the fields changed in this form, the rest from b
  const payload = (b, onlyChanged) => {
    const bf = fieldsOf(b)
    const v = onlyChanged ? Object.fromEntries(Object.keys(FIELD_LABEL).map((k) => [k, changed.includes(k) ? form[k] : bf[k]])) : form
    return {
      resultR: v.resultR,
      rEdited: !sameR(v.resultR, bf.resultR), // an R equal to b's keeps b's provenance (journal/outcome.js)
      prevOutcome: b.outcome || null, // the stored outcome this save is based on (provenance never depends on list state)
      base: b, // the write is refused if the stored outcome is no longer this one
      pnl: v.pnl,
      ruleAdherence: v.adherence,
      notes: v.notes,
      tags: String(v.tags).split(',').map((t) => t.trim()).filter(Boolean),
    }
  }
  const send = async (b, onlyChanged = false) => {
    setBusy(true)
    setErr('')
    setSaved('')
    try {
      const sent = payload(b, onlyChanged)
      await onSave(entry.id, sent)
      // saved: no draft is kept — even if a filter hid this row while the save was in flight (this form may be gone)
      if (onDraft) onDraft(entry.id, null)
      // the form's base is now exactly what was stored (the same pure computation the write uses)
      const stored = { outcomeRecorded: true, outcome: outcomeFields(sent, b.outcome || null) }
      setSuperseded((xs) => [...xs, base, b]) // b = the newer outcome it was applied to, until the list shows the save
      setBase(stored)
      const f = fieldsOf(stored)
      setResultR(f.resultR); setPnl(f.pnl); setAdherence(f.adherence); setNotes(f.notes); setTags(f.tags)
      setServerLatest(null)
      setSaved('Outcome saved.')
    } catch (e) {
      const stale = Boolean(e && e.code === 'stale-outcome')
      const m = stale ? 'Not saved: this outcome was changed elsewhere after you opened it. Your changes are still here — choose below.'
        : e && e.code === 'failed-precondition' ? 'Not saved right now (the journal was busy) — nothing was changed and your changes are still here; try again.'
          : e && (e.code === 'unavailable' || (typeof navigator !== 'undefined' && navigator.onLine === false)) ? 'Not saved: the journal cannot be reached right now (no connection). Nothing was changed — your changes are still here; try again when online.'
            : e && e.code === 'missing-entry' ? 'Not saved: this journal entry no longer exists (it was deleted elsewhere).'
              : 'Could not save outcome.'
      if (stale) { setSuperseded([]); setServerLatest(e.latest || null) } // the store says it moved on: nothing may hide that change
      setErr(m)
      // keep the edits, the failure and any newer outcome with the panel, so a row a filter hid meanwhile shows them on return
      // (only edits are kept: a failed save of an unchanged form leaves nothing behind)
      if (onDraft) onDraft(entry.id, dirty ? { base, superseded: stale ? [] : superseded, form: { resultR, pnl, adherence, notes, tags }, err: m, serverLatest: stale ? e.latest || null : serverLatest } : null)
    } finally {
      setBusy(false)
    }
  }
  const answered = adherence === true || adherence === false
  const save = () => { if (!latest && answered) send(base) }
  // explicit: ONLY the fields changed here are applied to the newer outcome; untouched fields keep the newer values
  const saveOver = () => send(latest, true)
  const askLoad = () => { setConfirmLoad(true); setTimeout(() => keepRef.current && keepRef.current.focus(), 0) }
  const loadLatest = () => {
    const b = latest
    const f = fieldsOf(b)
    setSuperseded((xs) => [...xs, base]) // the live list may still show an older one for a moment (when the latest came from a refused save)
    setBase(b); setResultR(f.resultR); setPnl(f.pnl); setAdherence(f.adherence); setNotes(f.notes); setTags(f.tags)
    setServerLatest(null); setConfirmLoad(false); setErr(''); setSaved('Loaded the latest outcome.')
    setTimeout(() => rRef.current && rRef.current.focus(), 0)
  }
  const lf = latest ? fieldsOf(latest) : null

  return (
    <div className="jr-outcome">
      <h4 className="jr-outcome__h">Outcome</h4>
      <div className="jr-outcome__row">
        <label className="jr-mini">
          <span>Result (R)</span>
          <input ref={rRef} type="number" step="0.1" disabled={busy} value={resultR} placeholder="no R" onChange={(e) => setResultR(e.target.value)} />
        </label>
        <label className="jr-mini">
          <span>P&amp;L ($)</span>
          <input type="number" step="1" disabled={busy} value={pnl} placeholder="not entered" onChange={(e) => setPnl(e.target.value)} />
        </label>
        <fieldset className="jr-mini--rules">
          <legend>Followed your rules?</legend>
          <div className="mt-seg">
          {[[true, 'Yes'], [false, 'No']].map(([v, l]) => (
            <label key={l} className={`mt-seg__opt${adherence === v ? ' mt-seg__opt--on' : ''}`}>
              <input type="radio" name={`rules-${entry.id}`} disabled={busy} checked={adherence === v} onChange={() => setAdherence(v)} />
              <span>{l}</span>
            </label>
          ))}
          </div>
        </fieldset>
      </div>
      <label className="jr-field"><span>Notes</span><input className="jr-notes" disabled={busy} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <label className="jr-field"><span>Tags (comma separated)</span><input className="jr-notes" disabled={busy} value={tags} onChange={(e) => setTags(e.target.value)} /></label>
      {err && !latest ? <div className="auth-error" role="alert">{err}</div> : null}
      {latest ? (
        <div className="jr-conflict" role="alert">
          {err ? <div className="auth-error">{err}</div> : null}
          <b>This outcome was changed elsewhere (another tab or device) after you opened it.</b>
          <div>Saved now: {showOutcome(latest)}.</div>
          {dirty ? (
            <div>
              Your unsaved changes are still in the form. “Apply my changes” saves only what you changed here
              ({changed.map((k) => `${FIELD_LABEL[k]}: ${fieldText(k, lf)} → ${fieldText(k, form)}`).join('; ')}); everything else keeps the newer values.
            </div>
          ) : <div>You have not changed anything here.</div>}
          <div className="jr-conflict__actions">
            {confirmLoad ? (
              <>
                <span>Discard your changes and load the latest?</span>
                <button type="button" onClick={loadLatest}>Yes, load the latest</button>
                <button type="button" ref={keepRef} onClick={() => setConfirmLoad(false)}>Keep my changes</button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => (dirty ? askLoad() : loadLatest())}>Load the latest</button>
                {dirty ? <button type="button" onClick={saveOver} disabled={busy}>Apply my changes to it</button> : null}
              </>
            )}
          </div>
        </div>
      ) : null}
      <div className="jr-outcome__actions">
        <button className="primary" onClick={save} disabled={busy || Boolean(latest) || !answered}>
          {busy ? 'Saving…' : entry.outcomeRecorded ? 'Update outcome' : 'Record outcome'}
        </button>
        {!answered && !busy ? <span className="mt-muted" data-testid="jr-rules-needed">Answer “Followed your rules?” (yes or no) to record the outcome.</span> : null}
        <span className="jr-saved" role="status" aria-live="polite">{saved}</span>
      </div>
    </div>
  )
}

// The record's stored fields, for the expanded view: original identifiers are kept verbatim (contract ids included).
function Details({ entry }) {
  const kind = recordKind(entry)
  const rows = []
  const add = (k, v) => { if (v != null && v !== '') rows.push([k, String(v)]) }
  add('Record type', KIND_LABEL[kind])
  if (isBrokerRecord(entry)) {
    add('Broker account', entry.accountId != null ? entry.accountId : 'not verified')
    add('Account attribution', entry.attribution || 'none stored (older server)')
    add('In calibration', isUnverifiedBroker(entry) ? `no — account not verified (${unverifiedReason(entry)})` : entry.outcomeRecorded ? 'yes' : 'once an outcome is recorded')
  }
  const et = (iso) => { const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return null; const w = etWall(t); return `${w.date} ${w.time} ET` }
  if (kind === 'manual') {
    const m = entry.manual || {}
    const o = entry.outcome || {}
    const usd2 = (x) => (x == null ? null : `${x < 0 ? '-' : x > 0 ? '+' : ''}$${Math.abs(x).toFixed(2)}`)
    const usdAbs = (x) => (x == null ? null : `$${Math.abs(x).toFixed(2)}`)
    if (outcomeEditedElsewhere(entry)) add('Note', 'The outcome (P&L or R) was changed outside this trade form, e.g. by an older version of the cockpit. It is shown as stored; saving the trade form below recomputes P&L and R from the prices.')
    add('Trade date', fmtTradeDate(entry.tradeDate))
    add('Instrument', `${entry.instrument || entry.instrumentRoot || ''}${m.pointValue ? ` ($${m.pointValue} per point)` : ''}`)
    add('Contracts', m.qty)
    add('Entry', m.entryTs ? `${et(m.entryTs)} @ ${fmtAvgPrice(entry.instrument || entry.instrumentRoot, m.entryAvg)}` : null)
    add('Exit', m.exitTs ? `${et(m.exitTs)} @ ${fmtAvgPrice(entry.instrument || entry.instrumentRoot, m.exitAvg)}` : null)
    add('Points', m.points != null ? `${m.points >= 0 ? '+' : ''}${m.points}` : null)
    add('Initial stop', m.stopPrice != null ? `${fmtFillPrice(entry.instrument || entry.instrumentRoot, m.stopPrice)} (risk ${m.riskPts} pts = ${usdAbs(m.riskUsd)})` : 'not entered — no R from a stop')
    add('Gross P&L', usd2(m.grossPnl))
    add('Fees', m.fees != null ? usdAbs(m.fees) : 'not entered — P&L is gross')
    add('Net P&L', m.netPnl != null ? usd2(m.netPnl) : 'not known (no fees entered)')
    add('R', o.resultR != null ? `${o.resultR}${m.rBasis === 'stop' ? ' (from your stop)' : m.rBasis === 'entered' ? ' (typed)' : ''}` : 'none')
    add('Setup', entry.setupTag)
    add('In calibration and charts', 'yes — your own record, like a Log trade outcome')
    return (
      <dl className="jr-dl">
        {rows.map(([k, v]) => <div key={k} className="jr-dl__row"><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
    )
  }
  add(kind === 'roundtrip' || kind === 'csv' ? 'Exit time' : 'Logged', fmtTs(entry.ts))
  if (kind === 'csv') {
    const rt = entry.roundTrip || {}
    const cs = entry.csvSource || {}
    const nt = entry.source === 'ninjatrader-csv'
    // which claims come from the file, which from the trader, and which nobody verified (NinjaTrader activation 2026-11-21)
    add('Source', nt ? 'NinjaTrader Executions CSV — round trip rebuilt from your executions (file-derived)' : 'Tradovate Performance CSV (file-derived)')
    add('Account (CSV label, not broker-verified)', entry.accountLabel)
    if (nt) add('File account', cs.sourceAccount && cs.sourceAccount.statedInExport ? 'stated in the export (NinjaTrader’s Account column) — kept on your device, not in this record; the account above is your destination label' : 'not stated')
    if (nt) add('Execution identity', ntIdentityText(cs.identity))
    add('Instrument (as in the CSV)', entry.instrument)
    add('Contracts (max position)', rt.qty != null ? `${rt.qty}${rt.maxPosition != null && rt.maxPosition !== rt.qty ? ` (max ${rt.maxPosition})` : ''}` : null)
    add('Entry time', fmtTs(rt.entryTs))
    add('Entry avg', rt.entryAvg == null ? null : fmtAvgPrice(entry.instrument, rt.entryAvg)); add('Exit avg', rt.exitAvg == null ? null : fmtAvgPrice(entry.instrument, rt.exitAvg))
    add('Gross P&L ($, from the CSV)', nt && rt.grossPnl != null ? `${rt.grossPnl} — from the fill prices, before fees` : rt.grossPnl)
    const cc = entry.csvConfirm || {}
    const st = csvConfirmState(entry)
    add('Confirmation', CSV_STATE_LABEL[st])
    add('Commission', st === 'confirmed' ? (cc.fees != null ? `fees $${Math.abs(cc.fees).toFixed(2)} (yours) · net ${usd(cc.netPnl)}` : (nt ? 'not in the record' : 'not in the CSV') + ' · fees not entered — counted as gross') : nt ? 'not in the record (NinjaTrader’s per-fill commission stays in the Lab) — add fees when you confirm' : 'not in the CSV')
    add('Stop / R', st === 'confirmed' ? (cc.stopPrice != null ? `${fmtFillPrice(entry.instrument, cc.stopPrice)} (yours; risk ${cc.riskPts} pts = $${Math.abs(cc.riskUsd).toFixed(2)}) · R ${cc.resultR}` : cc.resultR != null ? `R ${cc.resultR} (typed)` : 'no stop — no R') : 'not in the CSV — add them when you confirm')
    add('Known complete by', cs.completeness ? (cs.completeness.basis === 'covered-days' ? 'imported files covering the trading days before and after'
      : cs.completeness.basis === 'source-position' ? 'NinjaTrader’s Position column shows flat before and after it in the export (source-stated, not broker-verified)'
      : cs.completeness.basis === 'owner-flat-check' ? 'owner-confirmed flat check, not broker-verified (same day: ' + [cs.completeness.exportCoverageConfirmedAt ? 'export date range checked' : null, cs.completeness.flatAtStartConfirmedAt ? 'no carried-in position' : null, cs.completeness.flatAtRangeEndConfirmedAt ? 'no remaining position' : null].filter(Boolean).join(', ') + ')' : cs.completeness.basis) : null)
    add('In Insights', st === 'confirmed' ? 'yes — confirmed by you (the account is a CSV label, not broker-verified)' : st === 'duplicate' ? 'no — the same trade as a manual trade (the manual trade counts)' : 'no — confirm it to count it')
    add('Trip key', entry.importedTripKey)
    add('Fill ids', Array.isArray(entry.importedFillIds) ? entry.importedFillIds.join(', ') : null)
    add('Imported from', Array.isArray(cs.sources) && cs.sources.length ? `${[...new Set(cs.sources.map((x) => String(x.importId).slice(0, 12)))].join(', ')} (CSV SHA-256) · lines ${cs.sources.map((x) => x.line).join(', ')}` : null)
  } else if (kind === 'roundtrip') {
    const rt = entry.roundTrip || {}
    add('Instrument (as stored)', entry.instrument)
    add('Entry avg', rt.entryAvg == null ? null : fmtAvgPrice(entry.instrument, rt.entryAvg)); add('Exit avg', rt.exitAvg == null ? null : fmtAvgPrice(entry.instrument, rt.exitAvg))
    add('Gross P&L ($)', rt.grossPnl); add('Commission ($)', rt.commission)
    add('Stop', rt.stopPrice != null ? `${fmtFillPrice(entry.instrument, rt.stopPrice)}${rt.stopInferred ? ' (inferred from orders)' : ''}${rt.stopMoved ? ' · moved' : ''}` : 'not inferred')
    add('R source', entry.outcome && entry.outcome.rSource)
    add('Setup tag', entry.setupTag)
    add('Trip key', entry.importedTripKey)
    add('Fill ids', Array.isArray(entry.importedFillIds) ? entry.importedFillIds.join(', ') : null)
  } else {
    const s = entry.inputsSnapshot || {}
    add('Trade date', s.tradeDate)
    add('Session Check', journalVerdict(entry).label)
    add('Size', journalSize(entry).label)
    add('Balance source', s.balanceProvenance)
    add('Sizing account', s.balanceAccountName ? `${s.balanceAccountName}${s.balanceAccountSelection ? ` (${s.balanceAccountSelection})` : ''}` : s.balanceAccountContext === 'manual-only' ? 'manual-only balance (no broker account)' : null)
    if (kind === 'legacy') { add('Setup (historical)', entry.strategy); add('Gate verdict (historical)', entry.goNoGo) }
  }
  return (
    <dl className="jr-dl">
      {rows.map(([k, v]) => <div key={k} className="jr-dl__row"><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  )
}

function JournalRow({ entry, onSave, onDelete, onDeleted, draft = null, onDraft = null, manualProps = null, csvProps = null, openSignal = null }) {
  // derived once per record (the Journal stays mounted and re-renders with the app)
  const verdict = useMemo(() => journalVerdict(entry), [entry])
  const d = useMemo(() => describe(entry), [entry])
  const [open, setOpen] = useState(() => Boolean(draft)) // a row that comes back with unsaved edits opens on them
  const [everOpened, setEverOpened] = useState(() => Boolean(draft)) // once opened, the outcome form stays mounted (collapsing keeps typed edits)
  useEffect(() => { if (open) setEverOpened(true) }, [open])
  const headBtnRef = useRef(null)
  // "Next trade to confirm": the Journal asks this row to open and take focus
  useEffect(() => {
    if (openSignal && openSignal.id === entry.id) { setOpen(true); setTimeout(() => { const h = headBtnRef.current; if (!h) return; if (typeof h.scrollIntoView === 'function') h.scrollIntoView({ block: 'start' }); h.focus({ preventScroll: true }) }, 0) }
    // V1.3: the trade "Next trade to confirm" moved on FROM collapses (it is done) — the page no longer grows a form per trade
    else if (openSignal && openSignal.from === entry.id) setOpen(false)
  }, [openSignal]) // eslint-disable-line react-hooks/exhaustive-deps
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const bodyId = useId()
  const delRef = useRef(null)
  const cancelRef = useRef(null)
  const returnFocus = useRef(false)

  // keyboard focus follows the confirm: Cancel (the safe default) when it opens, back to ✕ when it closes
  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
    else if (returnFocus.current) { returnFocus.current = false; delRef.current?.focus() }
  }, [confirming])
  const cancel = () => { returnFocus.current = true; setConfirming(false) }

  const doDelete = async () => {
    setBusy(true)
    setErr('')
    try {
      await onDelete(entry.id)
      // No local list update needed — the live subscription drops it (and calibration
      // recomputes from the remaining docs). Focus moves to the journal heading so it is never lost.
      onDeleted && onDeleted()
    } catch {
      setErr('Could not delete.')
      setBusy(false)
      cancel()
    }
  }

  return (
    <li className={`jr jr--${d.kind}${open ? ' jr--open' : ''}`} data-draft={draft ? '1' : undefined} data-entry-id={entry.id}>
      <div className="jr__row">
        <button type="button" ref={headBtnRef} className="jr__head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
          <span className="jr__line1">
            <span className={`jr__kind jr__kind--${d.kind}`}>{KIND_LABEL[d.kind]}</span>
            {/* the systematic grade is retired: only a REAL historical grade (A+/A/B) is still shown, labelled as such */}
            {HISTORICAL_GRADES.has(entry.grade) ? (
              <span className={`jr__grade ${GRADE_CLASS[entry.grade]}`} title="Historical setup grade (retired system)">{entry.grade}<span className="lab-vh"> historical grade</span></span>
            ) : null}
            <span className="jr__strategy">{d.title}</span>
            {d.result ? <span className="jr__result">{d.result}</span> : null}
          </span>
          <span className="jr__line2">
            {/* provenance-aware records show the Session Check state (the engine's GO/NO-GO is diagnostic only);
                legacy records keep their historical gate verdict */}
            {d.kind === 'roundtrip' || d.kind === 'manual' ? null : verdict.kind === 'check' ? (
              <span className={`jr__verdict jr__check--${verdict.state}`}>{verdict.label}</span>
            ) : entry.goNoGo ? (
              <span className={`jr__verdict ${entry.goNoGo === 'GO' ? 'jr__go' : 'jr__nogo'}`}>{entry.goNoGo}</span>
            ) : null}
            <span className="jr__meta">{d.meta.join(' · ')}</span>
            {d.tag ? <span className="jr__tag">#{d.tag}</span> : null}
            {isCsvRecord(entry) ? <span className={`jr__unverified jr__csv jr__csv--${csvConfirmState(entry)}`} data-testid="jr-csv-state">{CSV_STATE_LABEL[csvConfirmState(entry)]}</span> : null}
            {isUnverifiedBroker(entry) ? (
              <span className="jr__unverified" title={`Imported from the broker without a verified account: ${unverifiedReason(entry)}. Kept as recorded; left out of Calibration and the charts.`}>account not verified · not in calibration</span>
            ) : null}
            {isCsvRecord(entry) ? null : <span className="jr__status">{entry.outcomeRecorded ? '✓ outcome recorded' : 'no outcome yet'}</span>}
          </span>
        </button>
        {confirming ? (
          <span className="jr__confirm" role="group" aria-label="Confirm delete" onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); cancel() } }}>
            <span className="jr__confirm-q">Delete this entry?</span>
            <button type="button" className="jr__confirm-yes" onClick={doDelete} disabled={busy}>{busy ? '…' : 'Delete'}</button>
            <button type="button" ref={cancelRef} className="jr__confirm-no" onClick={cancel} disabled={busy}>Cancel</button>
          </span>
        ) : (
          <button type="button" ref={delRef} className="jr__del" title="Delete entry" aria-label={`Delete entry: ${d.title}, ${fmtTs(entry.ts)}`} onClick={() => setConfirming(true)}>✕</button>
        )}
      </div>
      {err ? <div className="auth-error" role="alert">{err}</div> : null}
      {open || everOpened ? (
        <div className="jr__body" id={bodyId} hidden={!open}>
          <p className="jr__help">{KIND_HELP[d.kind]}</p>
          <Details entry={entry} />
          {d.kind === 'manual' && manualProps ? (
            <ManualTradeForm mode="edit" entry={entry} entries={manualProps.entries} tagPool={manualProps.tagPool} onSubmit={manualProps.onSubmit} />
          ) : d.kind === 'csv' ? (
            csvProps ? <CsvConfirmForm entry={entry} entries={csvProps.entries} tagPool={csvProps.tagPool} onConfirm={csvProps.onConfirm} onNext={csvProps.onNext} prefill={labPrefillFor(entry, csvProps.labNotes)} />
              : <p className="jr__help">Confirming CSV round trips is not available here.</p>
          ) : <OutcomeForm entry={entry} onSave={onSave} draft={draft} onDraft={onDraft} />}
        </div>
      ) : null}
    </li>
  )
}

const TYPE_OPTIONS = [['all', 'All record types'], ['manual', 'Manual trades'], ['roundtrip', 'Broker round trips'], ['csv', 'CSV round trips'], ['snapshot', 'Log trade snapshots'], ['legacy', 'Legacy snapshots']]

const usd = (x) => `${x < 0 ? '-' : x > 0 ? '+' : ''}$${Math.abs(x).toFixed(2)}`

// entries: the live Journal. onAddManual(doc) / onUpdateManual(id, doc, expectedFingerprint): the manual-trade writers
// (absent = the add/edit controls are not offered). tagPool: setup names already used, for the setup field's suggestions.
export default function JournalPanel({ openReq = null, entries, error, onRecordOutcome, onDelete, onAddManual = null, onUpdateManual = null, onConfirmCsv = null, labNotes = null, tagPool = [], sessions = null, sessionsError = '', csvDays = null, onConfirmSession = null, onReopenSession = null }) {
  const [f, setF] = useState(EMPTY_FILTERS)
  const [adding, setAdding] = useState(false)
  const [everAdding, setEverAdding] = useState(false) // once opened, the add form stays mounted (closing keeps typed values)
  const typeId = useId(), dayId = useId(), headId = useId(), instId = useId(), dirId = useId(), setupId = useId(), statusId = useId(), qId = useId(), addId = useId()
  const headRef = useRef(null)
  const typeRef = useRef(null)
  const addBtnRef = useRef(null)
  const setFilter = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const facets = useMemo(() => journalFacets(entries), [entries])
  // a CSV trade confirmed under a filter it no longer matches ("CSV trades to confirm") stays shown until the filter
  // changes, so its result, its "Next trade to confirm" and the keyboard focus are not lost (UX review M1)
  const [stickyId, setStickyId] = useState(null)
  useEffect(() => { setStickyId(null) }, [f])
  const shown = useMemo(() => {
    const s = filterJournal(entries, f)
    const keep = stickyId != null && !s.some((e) => e.id === stickyId) ? entries.find((e) => e.id === stickyId) : null
    return keep ? [...s, keep] : s
  }, [entries, f, stickyId])
  const groups = useMemo(() => groupByTradeDate(shown), [shown])
  const totals = useMemo(() => filteredTotals(shown, entries), [shown, entries])
  const filtered = isFiltered(f)
  // unsaved outcome edits by entry id, kept while their row is hidden (a ref, so typing re-renders only the form).
  // In memory only: like any unsaved form, they do not survive a reload or a sign-out (the list then empties);
  // `draftIds` is the list of ids with edits, for the "hidden by the filter" notice
  const draftsRef = useRef(new Map())
  const [draftIds, setDraftIds] = useState([])
  const onDraft = useCallback((id, d) => {
    if (d) draftsRef.current.set(id, d)
    else draftsRef.current.delete(id)
    setDraftIds((ids) => { const has = ids.includes(id); return d ? (has ? ids : [...ids, id]) : has ? ids.filter((x) => x !== id) : ids })
  }, [])
  // an entry deleted meanwhile takes its draft with it
  useEffect(() => {
    const live = new Set(entries.map((e) => e.id))
    for (const id of [...draftsRef.current.keys()]) if (!live.has(id)) onDraft(id, null)
  }, [entries, onDraft])
  const shownIds = new Set(shown.map((e) => e.id))
  const hiddenDrafts = draftIds.filter((id) => !shownIds.has(id) && entries.some((e) => e.id === id))
  const showAll = () => { setF(EMPTY_FILTERS); typeRef.current?.focus() }
  // Sessions: show one trade date's records (the list's own day filter), then bring the filters into view
  const showDay = (day) => { setF((x) => (x.day === day ? EMPTY_FILTERS : { ...EMPTY_FILTERS, day })); setTimeout(() => typeRef.current?.closest('.jr-filters')?.scrollIntoView({ block: 'nearest' }), 0) }
  // from the notice: show everything and take focus to the first row that holds kept edits
  const showDrafts = () => {
    const first = hiddenDrafts[0]
    setF(EMPTY_FILTERS)
    setTimeout(() => {
      const row = first != null ? [...document.querySelectorAll('.journal-panel li.jr')].find((li) => li.getAttribute('data-entry-id') === String(first)) : null
      ;(row ? row.querySelector('.jr__head') : headRef.current)?.focus() // never left on the page body
    }, 0)
  }
  const openAdd = () => { setAdding(true); setEverAdding(true) }
  const closeAdd = () => { setAdding(false); setTimeout(() => addBtnRef.current?.focus(), 0) }
  const canManual = typeof onAddManual === 'function'
  const manualProps = useMemo(() => (typeof onUpdateManual === 'function'
    ? { entries, tagPool, onSubmit: (doc, ctx) => onUpdateManual(ctx.id, doc, ctx.expected) }
    : null), [entries, tagPool, onUpdateManual])
  // CSV round trips: what still needs the owner, and "next trade to confirm" (V1.1)
  const csvSum = useMemo(() => csvConfirmSummary(entries), [entries])
  const [openSignal, setOpenSignal] = useState(null)
  const nextToConfirm = useCallback((afterId = null) => {
    const waiting = [...new Set([...csvSum.unconfirmed, ...csvSum.edited, ...csvSum.mismatch, ...csvSum.doubleCounted, ...csvSum.orphaned])].filter((e) => e.id !== afterId)
      .sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))
    if (!waiting.length) { headRef.current?.focus(); return }
    setF((x) => (filterJournal([waiting[0]], x).length ? x : EMPTY_FILTERS))
    setOpenSignal({ id: waiting[0].id, from: afterId, n: Date.now() })
  }, [csvSum])
  const csvProps = useMemo(() => (typeof onConfirmCsv === 'function'
    ? { entries, tagPool, labNotes, onConfirm: (id, ...rest) => { setStickyId(id); return onConfirmCsv(id, ...rest) }, onNext: (fromId) => nextToConfirm(fromId) }
    : null), [entries, tagPool, onConfirmCsv, nextToConfirm, labNotes])
  // V1.3: confirm a whole trade date in one pass (the primary way); one at a time stays for look-alikes and edits
  const [byDay, setByDay] = useState(false)
  const [everByDay, setEverByDay] = useState(false) // once opened it stays mounted (hidden): typed answers are never dropped
  useEffect(() => { if (byDay) setEverByDay(true) }, [byDay])
  const reviewOne = useCallback((id) => { setByDay(false); setF((x) => (filterJournal(entries.filter((e) => e.id === id), x).length ? x : EMPTY_FILTERS)); setOpenSignal({ id, n: Date.now() }) }, [entries])
  // V1.4: "Enrich" from the CSV trade list (src/ui/CsvExecutions.jsx) opens that record's confirmation here
  useEffect(() => { if (openReq && openReq.id && entries.some((e) => e.id === openReq.id)) reviewOne(openReq.id) }, [openReq]) // eslint-disable-line react-hooks/exhaustive-deps
  const csvWaiting = csvSum.unconfirmed.length + csvSum.edited.length + csvSum.mismatch.length
  const csvQueue = csvWaiting + csvSum.doubleCounted.length + csvSum.orphaned.length
  return (
    <div className="panel journal-panel">
      <div className="jr-title">
        <h2 id={headId} ref={headRef} tabIndex={-1}>Journal — {entries.length} record{entries.length === 1 ? '' : 's'}{csvSum.unconfirmed.length ? ` · ${csvSum.unconfirmed.length} CSV to enrich` : ''} (your account)</h2>
        <InfoTip label="Journal record types" text={`${KIND_LABEL.manual}: ${KIND_HELP.manual} ${KIND_LABEL.roundtrip}: ${KIND_HELP.roundtrip} ${KIND_LABEL.csv}: ${KIND_HELP.csv} ${KIND_LABEL.snapshot}: ${KIND_HELP.snapshot} ${KIND_LABEL.legacy}: ${KIND_HELP.legacy}`} />
      </div>
      {canManual ? (
        <div className="jr-add">
          <button type="button" ref={addBtnRef} className={adding ? 'jr-add__btn' : 'jr-add__btn primary'} aria-expanded={adding} aria-controls={addId} onClick={() => (adding ? closeAdd() : openAdd())}>
            {adding ? 'Hide the add form' : '+ Add a trade'}
          </button>
          {everAdding ? (
            <div id={addId} hidden={!adding}>
              <ManualTradeForm mode="add" entries={entries} tagPool={tagPool} onSubmit={(doc) => onAddManual(doc)} onCancel={closeAdd} />
            </div>
          ) : null}
        </div>
      ) : null}
      {csvWaiting || csvSum.doubleCounted.length || csvSum.orphaned.length ? (
        <div className="jr-csvtodo" data-testid="jr-csv-todo">
          {csvWaiting ? (
            <div className="jr-csvtodo__bar">
              <p className="jr-csvtodo__lead">
                <b>{csvWaiting} CSV round trip{csvWaiting === 1 ? '' : 's'} to enrich (optional).</b>{' '}
                <span className="jr-csvtodo__why">Already in Insights › Execution; add stop, fees and rules answer (nothing to retype) to count them in Discipline too.</span>
              </p>
              <div className="jr-csvtodo__actions">
                {csvProps && csvSum.unconfirmed.length ? <button type="button" className="primary" aria-expanded={byDay} onClick={() => setByDay((v) => !v)}>{byDay ? 'Hide enrich by trade date' : 'Enrich by trade date'}</button> : null}
                {csvProps ? <button type="button" className={csvSum.unconfirmed.length ? undefined : 'primary'} onClick={() => nextToConfirm(null)}>Enrich the first one</button> : null}
                <button type="button" onClick={() => setF({ ...EMPTY_FILTERS, status: 'toconfirm' })}>Show only these</button>
              </div>
            </div>
          ) : csvProps && csvQueue ? (
            <p><button type="button" className="primary" onClick={() => nextToConfirm(null)}>Review the first one</button></p>
          ) : null}
          {csvSum.doubleCounted.length ? (
            <p className="jr-csvtodo__warn" role="alert">
              <b>{csvSum.doubleCounted.length} confirmed CSV round trip{csvSum.doubleCounted.length === 1 ? ' looks' : 's look'} like a manual trade you also entered</b> — left out of Insights so the trade is not counted twice.
              Open {csvSum.doubleCounted.length === 1 ? 'it' : 'each'} and choose “Same trade — keep the manual one” or “They are different trades”.
            </p>
          ) : null}
          {csvSum.orphaned.length ? (
            <p className="jr-csvtodo__warn" role="alert" data-testid="jr-csv-orphaned">
              <b>{csvSum.orphaned.length} CSV round trip{csvSum.orphaned.length === 1 ? ' was' : 's were'} marked as the same trade as a manual trade that is no longer in the Journal</b> — {csvSum.orphaned.length === 1 ? 'it is' : 'they are'} counted nowhere now.
              Open {csvSum.orphaned.length === 1 ? 'it' : 'each'} and choose “Confirm it as its own trade instead” if it is the record.
            </p>
          ) : null}
        </div>
      ) : null}
      {everByDay && csvProps ? (
        <div hidden={!byDay}>
          <CsvDayConfirm entries={entries} labNotes={labNotes} onConfirm={csvProps.onConfirm} onReviewOne={reviewOne} onClose={() => setByDay(false)} />
        </div>
      ) : null}
      {sessions ? (
        <JournalSessions entries={entries} sessions={sessions} csvDays={csvDays} error={sessionsError || null} activeDay={f.day}
          onShowDay={showDay} onConfirm={onConfirmSession} onReopen={onReopenSession} />
      ) : null}
      {error ? (
        <div className="auth-error">{error}</div>
      ) : entries.length === 0 ? (
        <div className="reads-hint">
          No trades in the Journal yet. {canManual ? <>Use <b>Add a trade</b> to enter a completed trade by hand, or press</> : 'Press'} <b>Log trade</b> (Today or Session Check) to save a
          snapshot of the Session Check. Entries are kept with your sign-in.
        </div>
      ) : (
        <>
          <div className="jr-filters" role="group" aria-label="Filter the Journal">
            <label htmlFor={qId} className="lab-vh">Search notes, setups and tags</label>
            <input id={qId} type="search" className="jr-filters__q" placeholder="Search notes, setups, tags" value={f.q} onChange={setFilter('q')} />
            <label htmlFor={typeId} className="lab-vh">Record type</label>
            <select id={typeId} ref={typeRef} value={f.type} onChange={setFilter('type')}>
              {TYPE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label htmlFor={dayId} className="lab-vh">Trade date</label>
            <select id={dayId} value={f.day} onChange={setFilter('day')}>
              <option value="all">All trade dates</option>
              {facets.days.map((d) => <option key={d} value={d}>{fmtTradeDate(d)}</option>)}
            </select>
            <label htmlFor={instId} className="lab-vh">Instrument</label>
            <select id={instId} value={f.instrument} onChange={setFilter('instrument')}>
              <option value="all">All instruments</option>
              {facets.instruments.map((i) => <option key={i} value={i}>{i}</option>)}
            </select>
            <label htmlFor={dirId} className="lab-vh">Direction</label>
            <select id={dirId} value={f.direction} onChange={setFilter('direction')}>
              <option value="all">Long and short</option>
              <option value="long">Long</option>
              <option value="short">Short</option>
            </select>
            <label htmlFor={setupId} className="lab-vh">Setup</label>
            <select id={setupId} value={f.setup} onChange={setFilter('setup')}>
              <option value="all">All setups</option>
              {facets.setups.map((s) => <option key={s} value={s}>{s}</option>)}
              {facets.noSetup ? <option value={NO_SETUP}>No setup recorded</option> : null}
            </select>
            <label htmlFor={statusId} className="lab-vh">Outcome</label>
            <select id={statusId} value={f.status} onChange={setFilter('status')}>
              <option value="all">With or without outcome</option>
              <option value="recorded">Outcome recorded</option>
              <option value="open">No outcome yet</option>
              <option value="toconfirm">CSV trades to confirm</option>
            </select>
            {filtered ? <button type="button" className="jr-filters__clear" onClick={showAll}>Show all</button> : null}
            <span className="jr-filters__n" role="status" aria-live="polite">{filtered ? `${shown.length} of ${entries.length} shown` : ''}</span>
          </div>
          {shown.length ? (
            <p className="jr-totals" data-testid="journal-totals">
              {filtered ? 'Shown' : 'All records'}: {totals.recorded} with an outcome
              {totals.pnl != null ? <> · P&amp;L <b className={totals.pnl < 0 ? 'jr-neg' : 'jr-pos'}>{usd(totals.pnl)}</b> over {totals.nPnl}{totals.nGross ? ` (${totals.nGross} gross — fees not entered)` : ''}</> : ' · no P&L recorded'}
              {totals.rSum != null ? <> · <b>{totals.rSum >= 0 ? '+' : ''}{totals.rSum}R</b> over {totals.nR}</> : null}
              {totals.recorded > totals.nR ? <span className="jr-muted"> · {totals.recorded - totals.nR} without an R (not counted as 0)</span> : null}
              {totals.notInInsights ? <span className="jr-muted"> · includes {totals.notInInsights} unconfirmed-CSV / unverified-account record{totals.notInInsights === 1 ? '' : 's'} that Insights leaves out</span> : null}
            </p>
          ) : null}
          {/* a persistent live region (filled when needed) so screen readers announce it */}
          <div className={hiddenDrafts.length ? 'jr-hidden-drafts' : 'jr-hidden-drafts jr-hidden-drafts--empty'} role="status">
            {hiddenDrafts.length ? (
              <>
                <b>Unsaved outcome changes in {hiddenDrafts.length === 1 ? 'one entry are' : `${hiddenDrafts.length} entries are`} hidden by this filter.</b>{' '}
                They are kept, not discarded. <button type="button" className="jr-filters__clear" onClick={showDrafts} aria-label="Show all and go to the unsaved changes">Show all</button>
              </>
            ) : null}
          </div>
          {shown.length === 0 ? <div className="reads-hint">No records match these filters.</div> : null}
          {groups.map((g) => {
            const hid = `${headId}-${g.date || 'undated'}`
            return (
              <section key={g.date || 'undated'} className="jr-day" aria-labelledby={hid}>
                <h3 id={hid} className="jr-day__h">{fmtTradeDate(g.date)} <span className="jr-day__n">{g.entries.length} {g.entries.length === 1 ? 'record' : 'records'}</span></h3>
                <ul className="jr-list">
                  {g.entries.map((e) => <JournalRow key={e.id} entry={e} onSave={onRecordOutcome} onDelete={onDelete} onDeleted={() => headRef.current?.focus()} draft={draftsRef.current.get(e.id) || null} onDraft={onDraft} manualProps={manualProps} csvProps={csvProps} openSignal={openSignal} />)}
                </ul>
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
