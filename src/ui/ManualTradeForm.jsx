// MANUAL TRADE ENTRY form (Journal & Performance release) — add a completed trade to the Journal, or edit one entered
// by hand. Validation, figures and the stored shape live in journal/manualTrade.js (pure); this file is the form.
//
// Failure recovery: typed values are never discarded by a failed save (offline, refused by the database, changed
// elsewhere). An edit is saved only over the content it opened on (a transaction checks it); when the trade changed
// elsewhere the trader chooses — load the latest, or save theirs over it after a confirmation. A possible double entry
// is a warning the trader answers, never a silent block or a silent save.
//
// Prices are TEXT inputs with a decimal keypad, never type=number (a number input's arrow/wheel stepping changed typed
// values in Chrome — the sizing $0 defect).

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { validateManualTrade, manualTradeDoc, possibleDuplicates, emptyManualForm, formFromRecord, manualFingerprint, LIMITS } from '../journal/manualTrade.js'
import { contractGroups } from '../session/contractRisk.js'
import { fmtTradeDate } from '../journal/journalView.js'

const usd = (x) => (x == null ? '—' : `${x < 0 ? '-' : x > 0 ? '+' : ''}$${Math.abs(x).toFixed(2)}`)
const FIELD_ORDER = ['instrument', 'contract', 'direction', 'qty', 'entryTime', 'exitTime', 'entryAvg', 'exitAvg', 'stop', 'fees', 'resultR', 'setupTag', 'tags', 'ruleAdherence', 'notes']

function errorMessage(e) {
  const code = e && e.code
  if (code === 'stale-manual') return 'Not saved: this trade was changed elsewhere (another tab or device) after you opened it. Your changes are still here — choose below.'
  if (code === 'missing-entry') return 'Not saved: this trade no longer exists in the Journal (it was deleted elsewhere). Your values are still here — add it again if you meant to keep it.'
  if (code === 'permission-denied') return 'Not saved: the Journal refused the write. If your trading data was reset from another tab or device, reload the cockpit and try again. Your values are still here.'
  if (code === 'erased') return 'Not saved: a reset of your trading data is in progress or finished in another tab. Reload the cockpit. Your values are still here.'
  if (code === 'unavailable' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'Not saved: the Journal cannot be reached (no connection). Nothing was written — your values are still here; try again when online.'
  if (code === 'failed-precondition' || code === 'aborted') return 'Not saved right now (the Journal was busy). Nothing was written — try again.'
  return 'Could not save the trade. Nothing was changed — your values are still here; try again.'
}

export default function ManualTradeForm({ mode = 'add', entry = null, entries = [], tagPool = [], onSubmit, onCancel, onSaved, now }) {
  const editing = mode === 'edit' && entry
  const [form, setForm] = useState(() => (editing ? formFromRecord(entry) : emptyManualForm()))
  const [base, setBase] = useState(() => (editing ? manualFingerprint(entry) : null)) // the content an edit is based on
  const [superseded, setSuperseded] = useState([]) // versions this form moved past (its own save / a load), until the live record catches up
  const [touched, setTouched] = useState(false) // errors show after the first save attempt
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [latest, setLatest] = useState(null) // the newer stored trade (changed elsewhere)
  const [confirmOver, setConfirmOver] = useState(false)
  const [dupes, setDupes] = useState(null) // possible double entries the trader has not answered yet
  const [status, setStatus] = useState('')
  const [attempt, setAttempt] = useState([]) // the fields that needed a fix at the last save attempt (the summary is announced once per attempt)
  const idp = useId()
  const summaryRef = useRef(null)
  const firstRef = useRef(null)
  // focus targets when a confirmation or warning removes the button that had focus (never left on the page body)
  const saveRef = useRef(null), overRef = useRef(null), yesOverRef = useRef(null)
  const focusLater = (r) => setTimeout(() => r.current && r.current.focus(), 0)
  const set = (k) => (e) => { const v = e && e.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e; setForm((f) => ({ ...f, [k]: v })); setDupes(null); setStatus('') }

  const nowMs = typeof now === 'function' ? now() : undefined
  const check = useMemo(() => validateManualTrade(form, nowMs != null ? { now: nowMs } : {}), [form, nowMs])
  const errors = touched ? check.errors : {}
  const errList = FIELD_ORDER.filter((k) => errors[k])
  const fid = (k) => `${idp}-${k}`

  // the live record moved on (another tab/device saved) since this edit opened — said before the trader saves. The
  // form's own save (or a load) is not a change elsewhere while the live list still shows the version it replaced.
  const liveFp = editing && entry ? manualFingerprint(entry) : null
  const liveMoved = Boolean(editing && entry && base != null && liveFp !== base && !superseded.includes(liveFp) && !busy)
  useEffect(() => { if (superseded.length && liveFp === base) setSuperseded([]) }, [liveFp, base, superseded])

  // expected: the stored version an edit is based on (the form's base, or the newer one the trader chose to save over)
  const submit = async (overDupes = false, expected = base) => {
    setTouched(true)
    setErr(''); setStatus('')
    if (!check.ok) {
      setAttempt(FIELD_ORDER.filter((k) => check.errors[k]))
      setTimeout(() => summaryRef.current && summaryRef.current.focus(), 0)
      return
    }
    setAttempt([])
    if (!overDupes) {
      const d = possibleDuplicates(check.value, entries, editing ? entry.id : null)
      if (d.length) { setDupes(d); return }
    }
    setDupes(null)
    setBusy(true)
    try {
      await onSubmit(manualTradeDoc(check.value), editing ? { id: entry.id, expected } : null)
      if (editing) {
        setSuperseded((xs) => [...xs, base, expected])
        setBase(manualFingerprint(manualTradeDoc(check.value)))
        setLatest(null); setConfirmOver(false)
        setStatus('Trade updated.')
        focusLater(saveRef)
      } else {
        // keep the instrument, direction-free: the next trade of the session usually shares the instrument and date
        setForm((f) => emptyManualForm({ instrument: f.instrument, contract: f.contract, entryDate: f.entryDate, exitDate: f.exitDate || f.entryDate }))
        setTouched(false)
        setStatus(`Trade saved to the Journal (${fmtTradeDate(check.value.tradeDate)}).`)
        setTimeout(() => firstRef.current && firstRef.current.focus(), 0)
      }
      if (onSaved) onSaved()
    } catch (e) {
      if (e && e.code === 'stale-manual') { setLatest(e.latest || null); focusLater(overRef) } else focusLater(saveRef)
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const loadLatest = () => {
    const l = latest || entry
    setSuperseded((xs) => [...xs, base])
    setForm(formFromRecord(l)); setBase(manualFingerprint(l))
    setLatest(null); setConfirmOver(false); setErr(''); setTouched(false); setAttempt([]); setStatus('Loaded the latest version of this trade.')
    focusLater(saveRef)
  }
  // save the trader's values over the newer version: re-base on it, then save (only after an explicit confirmation)
  const saveOver = () => {
    const l = latest || entry
    setLatest(null); setConfirmOver(false)
    submit(true, manualFingerprint(l))
  }

  const field = (k, label, input, help) => (
    <div className={`mt-field mt-field--${k}${errors[k] ? ' mt-field--err' : ''}`}>
      <label htmlFor={fid(k)}>{label}</label>
      {input}
      {help ? <span className="mt-help" id={`${fid(k)}-help`}>{help}</span> : null}
      {errors[k] ? <span className="mt-err" id={`${fid(k)}-err`}>{errors[k]}</span> : null}
    </div>
  )
  const aria = (k, help) => ({ id: fid(k), 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': [help ? `${fid(k)}-help` : null, errors[k] ? `${fid(k)}-err` : null].filter(Boolean).join(' ') || undefined, disabled: busy })
  const text = (k, extra = {}) => <input type="text" autoComplete="off" value={form[k]} onChange={set(k)} {...aria(k, extra.help)} inputMode={extra.inputMode} placeholder={extra.placeholder} ref={extra.ref} maxLength={extra.maxLength} />
  const pv = check.ok ? check.value : null
  const showLatest = latest || (liveMoved ? entry : null)

  return (
    <form className={`mt-form${editing ? ' mt-form--edit' : ''}`} noValidate onSubmit={(e) => { e.preventDefault(); if (!showLatest) submit(false) }} aria-labelledby={`${idp}-h`}>
      <h3 id={`${idp}-h`} className="mt-form__h">{editing ? 'Edit this trade' : 'Add a trade'}</h3>
      {!editing ? <p className="mt-intro">A completed trade, as you traded it. Dates and times are US Eastern (ET), the exchange’s clock. Nothing is sent to or read from your broker.</p> : null}
      {touched && attempt.length && errList.length ? (
        <div className="mt-summary" tabIndex={-1} ref={summaryRef}>
          {/* announced once per save attempt (its text changes only then); the visible count and list follow the fixes */}
          <span className="lab-vh" role="alert">Not saved — {attempt.length === 1 ? '1 field needs' : `${attempt.length} fields need`} a fix.</span>
          <b aria-hidden="true">Not saved — {errList.length === 1 ? '1 field needs' : `${errList.length} fields need`} a fix:</b>
          <ul>{errList.map((k) => <li key={k}><a href={`#${fid(k)}`} onClick={(e) => { e.preventDefault(); document.getElementById(fid(k))?.focus() }}>{errors[k]}</a></li>)}</ul>
        </div>
      ) : null}

      <fieldset className="mt-group">
        <legend>Instrument and side</legend>
        <div className="mt-row">
          {field('instrument', 'Instrument',
            <select value={form.instrument} onChange={set('instrument')} {...aria('instrument')} ref={firstRef}>
              {contractGroups().map((g) => (
                <optgroup key={g.family} label={g.label}>
                  {g.roots.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </optgroup>
              ))}
            </select>)}
          {field('contract', 'Contract (optional)', text('contract', { placeholder: 'e.g. MESZ6', maxLength: 12 }))}
          {field('qty', 'Contracts', text('qty', { inputMode: 'numeric' }))}
        </div>
        <div className={`mt-field mt-field--direction${errors.direction ? ' mt-field--err' : ''}`} role="radiogroup" aria-labelledby={`${fid('direction')}-l`} aria-describedby={errors.direction ? `${fid('direction')}-err` : undefined} aria-invalid={errors.direction ? true : undefined}>
          <span id={`${fid('direction')}-l`} className="mt-label">Direction</span>
          <div className="mt-seg">
            {['long', 'short'].map((d) => (
              <label key={d} className={`mt-seg__opt${form.direction === d ? ' mt-seg__opt--on' : ''}`}>
                <input type="radio" name={`${idp}-dir`} value={d} checked={form.direction === d} onChange={set('direction')} disabled={busy} id={d === 'long' ? fid('direction') : undefined} />
                <span>{d === 'long' ? 'Long' : 'Short'}</span>
              </label>
            ))}
          </div>
          {errors.direction ? <span className="mt-err" id={`${fid('direction')}-err`}>{errors.direction}</span> : null}
        </div>
      </fieldset>

      <fieldset className="mt-group">
        <legend>Entry and exit (ET)</legend>
        <div className="mt-row">
          <div className={`mt-field mt-field--entryTime${errors.entryTime ? ' mt-field--err' : ''}`}>
            <span className="mt-label" id={`${fid('entryTime')}-l`}>Entry</span>
            <div className="mt-dt">
              <input type="date" aria-label="Entry date (ET)" value={form.entryDate} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, entryDate: v, exitDate: !f.exitDate || f.exitDate === f.entryDate ? v : f.exitDate })); setDupes(null) }} disabled={busy} aria-invalid={errors.entryTime ? true : undefined} aria-describedby={errors.entryTime ? `${fid('entryTime')}-err` : undefined} />
              <input type="time" step="1" aria-label="Entry time (ET)" id={fid('entryTime')} value={form.entryTime} onChange={set('entryTime')} disabled={busy} aria-invalid={errors.entryTime ? true : undefined} aria-describedby={errors.entryTime ? `${fid('entryTime')}-err` : undefined} />
            </div>
            {errors.entryTime ? <span className="mt-err" id={`${fid('entryTime')}-err`}>{errors.entryTime}</span> : null}
          </div>
          <div className={`mt-field mt-field--exitTime${errors.exitTime ? ' mt-field--err' : ''}`}>
            <span className="mt-label">Exit</span>
            <div className="mt-dt">
              <input type="date" aria-label="Exit date (ET)" value={form.exitDate} onChange={set('exitDate')} disabled={busy} aria-invalid={errors.exitTime ? true : undefined} aria-describedby={errors.exitTime ? `${fid('exitTime')}-err` : undefined} />
              <input type="time" step="1" aria-label="Exit time (ET)" id={fid('exitTime')} value={form.exitTime} onChange={set('exitTime')} disabled={busy} aria-invalid={errors.exitTime ? true : undefined} aria-describedby={errors.exitTime ? `${fid('exitTime')}-err` : undefined} />
            </div>
            {errors.exitTime ? <span className="mt-err" id={`${fid('exitTime')}-err`}>{errors.exitTime}</span> : null}
          </div>
        </div>
        <div className="mt-row">
          {field('entryAvg', 'Average entry price', text('entryAvg', { inputMode: 'decimal' }))}
          {field('exitAvg', 'Average exit price', text('exitAvg', { inputMode: 'decimal' }))}
        </div>
      </fieldset>

      <fieldset className="mt-group">
        <legend>Risk and costs (optional)</legend>
        <div className="mt-row">
          {field('stop', 'Initial stop price', text('stop', { inputMode: 'decimal', help: 'Gives the R. Blank = no R.' }), 'Gives the R. Blank = no R.')}
          {field('fees', 'Fees ($, total)', text('fees', { inputMode: 'decimal', help: 'Blank = P&L shown as gross.' }), 'Blank = P&L shown as gross.')}
          {field('resultR', 'R (only without a stop)', text('resultR', { inputMode: 'decimal', help: 'If you know the R but not the stop.' }), 'If you know the R but not the stop.')}
        </div>
      </fieldset>

      <fieldset className="mt-group">
        <legend>Review</legend>
        <div className="mt-row">
          {field('setupTag', 'Setup', <><input type="text" autoComplete="off" list={`${idp}-setup-list`} value={form.setupTag} onChange={set('setupTag')} {...aria('setupTag')} maxLength={LIMITS.tag} /><datalist id={`${idp}-setup-list`}>{tagPool.map((t) => <option key={t} value={t} />)}</datalist></>)}
          {field('tags', 'Tags (comma separated)', text('tags', { maxLength: LIMITS.tags * (LIMITS.tag + 2) }))}
        </div>
        <div className={`mt-field mt-field--ruleAdherence${errors.ruleAdherence ? ' mt-field--err' : ''}`} role="radiogroup" aria-labelledby={`${fid('ruleAdherence')}-l`} aria-describedby={errors.ruleAdherence ? `${fid('ruleAdherence')}-err` : undefined} aria-invalid={errors.ruleAdherence ? true : undefined}>
          <span id={`${fid('ruleAdherence')}-l`} className="mt-label">Did you follow your rules on this trade?</span>
          <div className="mt-seg">
            {[[true, 'Yes'], [false, 'No']].map(([v, l]) => (
              <label key={l} className={`mt-seg__opt${form.ruleAdherence === v ? ' mt-seg__opt--on' : ''}`}>
                <input type="radio" name={`${idp}-rules`} checked={form.ruleAdherence === v} onChange={() => { setForm((x) => ({ ...x, ruleAdherence: v })); setDupes(null); setStatus('') }} disabled={busy} id={v ? fid('ruleAdherence') : undefined} />
                <span>{l}</span>
              </label>
            ))}
          </div>
          {errors.ruleAdherence ? <span className="mt-err" id={`${fid('ruleAdherence')}-err`}>{errors.ruleAdherence}</span> : null}
        </div>
        {field('notes', 'Notes', <textarea rows={3} value={form.notes} onChange={set('notes')} {...aria('notes')} maxLength={LIMITS.notes} />)}
      </fieldset>

      <div className="mt-preview">
        {pv ? (
          <>
            <span><b>{pv.points >= 0 ? '+' : ''}{pv.points}</b> pts × {pv.qty} × ${pv.pointValue}</span>
            <span>Gross <b>{usd(pv.grossPnl)}</b></span>
            <span>{pv.netPnl == null ? 'Net: fees not entered' : <>Net <b>{usd(pv.netPnl)}</b></>}</span>
            <span>{pv.resultR == null ? 'No R (no stop)' : <>R <b>{pv.resultR}</b>{pv.rBasis === 'stop' ? ` (risk ${pv.riskPts} pts = ${usd(pv.riskUsd).replace('+', '')})` : ' (typed)'}</>}</span>
            <span>Trade date {fmtTradeDate(pv.tradeDate)} <span className="mt-muted">(the ES session of the entry; it rolls at 18:00 ET)</span></span>
          </>
        ) : <span className="mt-muted">The P&amp;L and R appear here once the trade is complete.</span>}
      </div>

      {dupes ? (
        <div className="mt-dupe" role="alert">
          <b>This may already be in your Journal.</b> {dupes.length === 1 ? 'A record' : `${dupes.length} records`} with the same instrument and direction {dupes.length === 1 ? 'starts' : 'start'} within a minute of this one.
          <div className="mt-actions">
            <button type="button" onClick={() => submit(true)} disabled={busy}>Save anyway</button>
            <button type="button" onClick={() => { setDupes(null); focusLater(saveRef) }} disabled={busy}>Go back</button>
          </div>
        </div>
      ) : null}
      {showLatest ? (
        <div className="jr-conflict" role="alert">
          {err ? <div className="auth-error">{err}</div> : <b>This trade was changed elsewhere (another tab or device) after you opened it.</b>}
          <div className="mt-actions">
            {confirmOver ? (
              <>
                <span>Replace the newer version with your values?</span>
                <button type="button" ref={yesOverRef} onClick={saveOver} disabled={busy}>Yes, save mine</button>
                <button type="button" onClick={() => { setConfirmOver(false); focusLater(overRef) }}>No</button>
              </>
            ) : (
              <>
                <button type="button" onClick={loadLatest}>Load the latest (discard my changes)</button>
                <button type="button" ref={overRef} onClick={() => { setConfirmOver(true); focusLater(yesOverRef) }} disabled={busy}>Save mine over it…</button>
              </>
            )}
          </div>
        </div>
      ) : err ? <div className="auth-error" role="alert">{err}</div> : null}

      <div className="mt-actions mt-actions--main">
        <button type="submit" ref={saveRef} className="primary" disabled={busy || Boolean(showLatest)}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Save trade'}</button>
        {onCancel ? <button type="button" onClick={onCancel} disabled={busy}>{editing ? 'Close' : 'Cancel'}</button> : null}
        <span className="jr-saved" role="status" aria-live="polite">{status}</span>
      </div>
    </form>
  )
}
