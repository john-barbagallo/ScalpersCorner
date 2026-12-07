// CSV TRADE CONFIRMATION — the Journal form that confirms a CSV round trip in place (V1.1). The CSV's own figures are
// shown, never retyped; the owner adds the stop, the fees, the rules answer and the setup (journal/csvConfirm.js). A CSV
// trip that looks like a manual trade must be resolved first: the same trade (the manual trade stays the record) or two
// different trades. Nothing is merged automatically. DISPLAY + one write (onConfirm) — no gate, count or size changes.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { csvFacts, confirmFormOf, validateCsvConfirm, confirmPatch, duplicatePatch, confirmFingerprint, manualMatchesOf, nextRevision } from '../journal/csvConfirm.js'
import { csvConfirmState, CSV_STATE_HELP } from '../journal/csvConfirmState.js'
import { LIMITS, etWall } from '../journal/manualTrade.js'
import { LAB_SOURCE_TEXT } from '../journal/labHandoff.js'
import { fmtAvgPrice } from './priceFormat.js'

const usd = (x) => `${x < 0 ? '-' : x > 0 ? '+' : ''}$${Math.abs(x).toFixed(2)}`
const etTime = (iso) => { const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return '—'; const w = etWall(t); return `${w.date} ${w.time.slice(0, 5)} ET` }
const FIELD_ORDER = ['stop', 'fees', 'resultR', 'ruleAdherence', 'setupTag', 'tags', 'notes']

// entry: the CSV record · entries: the Journal (manual-trade matching) · tagPool: setup suggestions
// onConfirm(id, patch, expectedFingerprint) · onNext(): go to the next trade to confirm (optional)
// prefill: journal/labHandoff.js labPrefillFor(...) — the owner's Lab note for an UNCONFIRMED trip, shown labelled; or null
export default function CsvConfirmForm({ entry, entries = [], tagPool = [], onConfirm, onNext = null, prefill = null }) {
  const idp = useId()
  const fid = (k) => `${idp}-${k}`
  const facts = useMemo(() => csvFacts(entry), [entry])
  const state = csvConfirmState(entry)
  const [form, setForm] = useState(() => ({ ...confirmFormOf(entry), ...(prefill ? prefill.form : {}) }))
  // which fields still hold the Lab's value (a change by the owner makes the field theirs)
  const [fromLab, setFromLab] = useState(() => new Set(prefill ? Object.keys(prefill.sources) : []))
  const labTag = (k) => (fromLab.has(k) ? <span className="ss-src ss-src--lab" data-testid={`csvc-lab-${k}`}>{LAB_SOURCE_TEXT}</span> : null)
  const rulesHint = prefill && prefill.hint && (prefill.hint.ruleAdherence === true || prefill.hint.ruleAdherence === false) ? prefill.hint.ruleAdherence : null
  const [base, setBase] = useState(() => confirmFingerprint(entry)) // what the form opened on
  const [mine, setMine] = useState(null) // the fingerprint this form's own save will produce, until the list shows it
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [status, setStatus] = useState('')
  const [attempt, setAttempt] = useState(false)
  const [reconfirm, setReconfirm] = useState(false) // a duplicate the owner wants to confirm as its own trade after all
  const [askDup, setAskDup] = useState(null) // a CONFIRMED trip about to be marked "same trade": asked first (it clears the confirmation)
  const saveRef = useRef(null)
  const summaryRef = useRef(null)
  const focusLater = (r) => setTimeout(() => r.current && r.current.focus(), 0)

  const matches = useMemo(() => manualMatchesOf(entry, entries), [entry, entries])
  // look-alikes the owner already called different trades (stored with the confirmation) start resolved
  const told = new Set(entry.csvConfirm && Array.isArray(entry.csvConfirm.distinctFrom) ? entry.csvConfirm.distinctFrom : [])
  useEffect(() => { if (matches.length && matches.every((m) => told.has(String(m.id)))) setForm((x) => (x.differentFromManual ? x : { ...x, differentFromManual: true })) }, [matches]) // eslint-disable-line react-hooks/exhaustive-deps
  const check = useMemo(() => validateCsvConfirm(entry, form), [entry, form])
  const errors = attempt ? check.errors || {} : {}
  const live = confirmFingerprint(entry)
  const movedElsewhere = !busy && live !== base && live !== mine
  useEffect(() => { if (mine && live === mine) { setBase(mine); setMine(null) } }, [live, mine])

  const set = (k) => (ev) => { const v = ev.target.value; setForm((x) => ({ ...x, [k]: v })); setStatus(''); setFromLab((s) => { if (!s.has(k)) return s; const n = new Set(s); n.delete(k); return n }) }
  const loadLatest = () => { setForm(confirmFormOf(entry)); setFromLab(new Set()); setBase(live); setMine(null); setErr(''); setAttempt(false); setStatus('Loaded the latest version.'); focusLater(saveRef) }

  const write = async (patch, done) => {
    setBusy(true); setErr(''); setStatus('')
    try {
      const expect = base
      await onConfirm(entry.id, patch, expect)
      // the record this save produces (revision and server time are set by the writer; the content is the patch)
      setMine(confirmFingerprint({ ...entry, ...patch, csvConfirm: { ...patch.csvConfirm, revision: nextRevision(entry) } }))
      setStatus(done)
      setAttempt(false)
    } catch (e) {
      setErr(e && e.code === 'stale-confirm' ? 'Not saved: this trade was changed elsewhere (another tab or device) after you opened it. Load the latest, then confirm again.'
        : e && e.code === 'fingerprint' ? 'Not saved: this CSV trade reads differently now. Reload the Journal and confirm again.'
          : e && e.code === 'missing-entry' ? 'Not saved: this journal entry no longer exists (it was deleted elsewhere).'
            : e && (e.code === 'unavailable' || (typeof navigator !== 'undefined' && navigator.onLine === false)) ? 'Not saved: the journal cannot be reached right now (no connection). Nothing was changed — try again when online.'
              : e && e.code === 'permission-denied' ? 'Not saved: the database refused this change (its rules may not be published yet). Nothing was changed.'
                : 'Not saved: something went wrong. Nothing was changed — try again.')
    } finally { setBusy(false) }
  }

  const blockedByMatch = matches.length > 0 && !form.differentFromManual
  const submit = (ev) => {
    ev.preventDefault()
    if (movedElsewhere || busy) return
    setAttempt(true)
    if (blockedByMatch) { setErr('First choose below: is this the same trade as your manual trade, or a different trade?'); return }
    if (!check.ok) { focusLater(summaryRef); return }
    write(confirmPatch(check.value, nextRevision(entry), form.differentFromManual ? matches.map((m) => m.id) : []), 'Confirmed — this trade now counts in Insights.')
  }
  const markDuplicate = (m) => { setAskDup(null); write(duplicatePatch(entry, m.id, nextRevision(entry)), 'Marked as the same trade as your manual trade — the manual trade stays the record.') }
  // marking a CONFIRMED trip clears its stop, fees, rules answer and notes: one more tap, never by accident (sec M1)
  const sameTrade = (m) => (state === 'confirmed' ? setAskDup(m) : markDuplicate(m))

  if (facts.error) return <div className="csvc"><p className="mt-err" role="note">{facts.error}</p></div>

  const pv = check.ok ? check.value : null
  const attemptErrors = attempt ? FIELD_ORDER.filter((k) => errors[k]) : []
  const field = (k, label, input, help) => (
    <div className={`mt-field mt-field--${k}${errors[k] ? ' mt-field--err' : ''}`}>
      <label htmlFor={fid(k)}>{label} {labTag(k)}</label>
      {input}
      {help ? <span className="mt-help" id={`${fid(k)}-help`}>{help}</span> : null}
      {errors[k] ? <span className="mt-err" id={`${fid(k)}-err`}>{errors[k]}</span> : null}
    </div>
  )
  const aria = (k, help) => ({ id: fid(k), 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': [help ? `${fid(k)}-help` : null, errors[k] ? `${fid(k)}-err` : null].filter(Boolean).join(' ') || undefined, disabled: busy })
  const text = (k, extra = {}) => <input type="text" autoComplete="off" value={form[k]} onChange={set(k)} {...aria(k, extra.help)} inputMode={extra.inputMode} maxLength={extra.maxLength} />

  if (state === 'duplicate' && !reconfirm) {
    const m = entries.find((x) => x && x.id === entry.csvConfirm.duplicateOf)
    return (
      <div className="csvc" data-testid="csvc-duplicate">
        <h4 className="jr-outcome__h">Same trade as a manual trade</h4>
        <p className="mt-help">{CSV_STATE_HELP.duplicate}</p>
        <p className="mt-help">Manual trade: {m ? `${m.direction || ''} ${m.instrument || ''} · entry ${etTime(m.manual && m.manual.entryTs)}` : 'no longer in the Journal — confirm this CSV trip as its own trade if it is the record now.'}</p>
        {m ? <p className="mt-help">Marked by mistake? If they are two different trades, confirm this one too — then both count. To keep this CSV trip as the record instead of your manual trade, delete the manual trade first.</p> : null}
        <div className="mt-actions">
          <button type="button" onClick={() => { setReconfirm(true); setForm((x) => ({ ...x, differentFromManual: true })) }}>{m ? 'They are different trades — confirm this one too' : 'Confirm it as its own trade'}</button>
        </div>
        <span className="jr-saved" role="status" aria-live="polite">{status}</span>
      </div>
    )
  }

  return (
    <form className="mt-form csvc" noValidate onSubmit={submit} aria-labelledby={`${idp}-h`} data-testid="csvc-form">
      <h4 id={`${idp}-h`} className="jr-outcome__h">{state === 'confirmed' ? 'Your confirmation' : 'Confirm this trade'}</h4>
      <p className="mt-help">{state === 'confirmed' ? CSV_STATE_HELP.confirmed : state === 'unconfirmed' ? 'From your imported CSV — nothing to retype. Add what the CSV cannot know, then confirm. It then counts in Insights.' : CSV_STATE_HELP[state]}</p>
      {fromLab.size && state === 'unconfirmed' ? <p className="mt-help" data-testid="csvc-lab-note">Filled in from your Lab note for this trade (same account and trade date) — check it, change anything, answer the rules question, then confirm. Nothing is saved until you do.</p> : null}

      <dl className="csvc__facts" aria-label="From the CSV (not editable)">
        <div><dt>Trade</dt><dd>{facts.direction} {facts.qty} × {entry.instrument}</dd></div>
        <div><dt>Entry</dt><dd>{etTime(facts.entryTs)} @ {fmtAvgPrice(entry.instrument, facts.entryAvg)}</dd></div>
        <div><dt>Exit</dt><dd>{etTime(facts.exitTs)} @ {fmtAvgPrice(entry.instrument, facts.exitAvg)}</dd></div>
        <div><dt>Gross</dt><dd>{usd(facts.grossCents / 100)} <span className="mt-muted">(from the CSV)</span></dd></div>
        <div><dt>Account</dt><dd>{entry.accountLabel || '—'} <span className="mt-muted">(label you typed, not broker-verified)</span></dd></div>
      </dl>

      {matches.length ? (
        <div className={`mt-dupe${form.differentFromManual ? ' mt-dupe--resolved' : ''}`} role={form.differentFromManual ? 'note' : 'alert'} data-testid="csvc-match">
          <b>This looks like a trade you entered by hand.</b> {matches.length === 1 ? 'A manual trade' : `${matches.length} manual trades`} with the same instrument and direction {matches.length === 1 ? 'starts' : 'start'} within 2 minutes of this one or {matches.length === 1 ? 'overlaps' : 'overlap'} it. Counting both would count the trade twice, so until you choose, this trip is left out of Insights.
          <ul className="csvc__matches">
            {matches.map((m) => (
              <li key={m.id}>
                <span>{m.direction} {m.instrument} · entry {etTime(m.manual && m.manual.entryTs)}{m.outcome && m.outcome.pnl != null ? ` · ${usd(m.outcome.pnl)}` : ''}</span>
                <button type="button" onClick={() => sameTrade(m)} disabled={busy || movedElsewhere}>Same trade — keep the manual one</button>
              </li>
            ))}
          </ul>
          {askDup ? (
            <div className="jr-conflict" role="alert" data-testid="csvc-ask-dup">
              <b>Mark it as the same trade?</b> Your stop, fees, rules answer and notes on this CSV trip are cleared; your manual trade stays the record and this trip stops counting.
              <div className="mt-actions">
                <button type="button" className="primary" onClick={() => markDuplicate(askDup)} disabled={busy || movedElsewhere}>Yes, it is the same trade</button>
                <button type="button" onClick={() => setAskDup(null)}>Cancel</button>
              </div>
            </div>
          ) : null}
          <label className="csvc__diff">
            <input type="checkbox" checked={form.differentFromManual} onChange={(ev) => { setForm((x) => ({ ...x, differentFromManual: ev.target.checked })); setErr('') }} disabled={busy} />
            <span>They are different trades — confirm this one too</span>
          </label>
        </div>
      ) : null}

      {attemptErrors.length ? (
        <div className="mt-summary" tabIndex={-1} ref={summaryRef}>
          <span role="alert">Not confirmed — {attemptErrors.length === 1 ? '1 field needs' : `${attemptErrors.length} fields need`} a fix.</span>
        </div>
      ) : null}

      <fieldset className="mt-group">
        <legend>What the CSV cannot know</legend>
        <div className="mt-row">
          {field('stop', 'Initial stop price', text('stop', { inputMode: 'decimal', help: 'Gives the R. Blank = no R.' }), 'Gives the R. Blank = no R.')}
          {field('fees', 'Fees ($, total)', text('fees', { inputMode: 'decimal', help: 'Blank = P&L counted as gross.' }), 'Blank = P&L counted as gross.')}
          {field('resultR', 'R (only without a stop)', text('resultR', { inputMode: 'decimal', help: 'If you know the R but not the stop.' }), 'If you know the R but not the stop.')}
        </div>
        <div className={`mt-field mt-field--ruleAdherence${errors.ruleAdherence ? ' mt-field--err' : ''}`} role="radiogroup" aria-labelledby={`${fid('ruleAdherence')}-l`} aria-describedby={errors.ruleAdherence ? `${fid('ruleAdherence')}-err` : undefined} aria-invalid={errors.ruleAdherence ? true : undefined}>
          <span id={`${fid('ruleAdherence')}-l`} className="mt-label">Did you follow your rules on this trade?</span>
          {rulesHint != null && form.ruleAdherence == null ? <span className="mt-help" data-testid="csvc-lab-rules-hint">Your Lab note says: <b>{rulesHint ? 'yes' : 'no'}</b> — answer here to confirm.</span> : null}
          <div className="mt-seg">
            {[[true, 'Yes'], [false, 'No']].map(([v, l]) => (
              <label key={l} className={`mt-seg__opt${form.ruleAdherence === v ? ' mt-seg__opt--on' : ''}`}>
                <input type="radio" name={`${idp}-rules`} checked={form.ruleAdherence === v} onChange={() => { setForm((x) => ({ ...x, ruleAdherence: v })); setStatus('') }} disabled={busy} id={v ? fid('ruleAdherence') : undefined} />
                <span>{l}</span>
              </label>
            ))}
          </div>
          {errors.ruleAdherence ? <span className="mt-err" id={`${fid('ruleAdherence')}-err`}>{errors.ruleAdherence}</span> : null}
        </div>
        <div className="mt-row">
          {field('setupTag', 'Setup', <><input type="text" autoComplete="off" list={`${idp}-setup-list`} value={form.setupTag} onChange={set('setupTag')} {...aria('setupTag')} maxLength={LIMITS.tag} /><datalist id={`${idp}-setup-list`}>{tagPool.map((t) => <option key={t} value={t} />)}</datalist></>)}
          {field('tags', 'Tags (comma separated)', text('tags', { maxLength: LIMITS.tags * (LIMITS.tag + 2) }))}
        </div>
        {field('notes', 'Notes', <textarea rows={2} value={form.notes} onChange={set('notes')} {...aria('notes')} maxLength={LIMITS.notes} />)}
      </fieldset>

      <div className="mt-preview" data-testid="csvc-preview">
        {pv ? (
          <>
            <span><b>{pv.points >= 0 ? '+' : ''}{pv.points}</b> pts (average prices)</span>
            <span>Gross <b>{usd(pv.grossPnl)}</b> <span className="mt-muted">CSV</span></span>
            <span>{pv.netPnl == null ? 'Net: fees not entered — counted as gross' : <>Net <b>{usd(pv.netPnl)}</b></>}</span>
            <span>{pv.resultR == null ? 'No R (no stop)' : <>R <b>{pv.resultR}</b>{pv.rBasis === 'stop' ? ` (risk ${pv.riskPts} pts = ${usd(pv.riskUsd).replace('+', '')})` : ' (typed)'}</>}</span>
          </>
        ) : <span className="mt-muted">Answer “Did you follow your rules?” to see what will be counted.</span>}
      </div>

      {movedElsewhere ? (
        <div className="jr-conflict" role="alert">
          <b>This trade was changed elsewhere (another tab or device) after you opened it.</b>
          <div className="mt-actions"><button type="button" onClick={loadLatest}>Load the latest (discard my changes)</button></div>
        </div>
      ) : err ? <div className="auth-error" role="alert">{err}</div> : null}

      <div className="mt-actions mt-actions--main">
        <button type="submit" ref={saveRef} className="primary" disabled={busy || movedElsewhere}>{busy ? 'Saving…' : state === 'confirmed' ? 'Update confirmation' : 'Confirm trade'}</button>
        {reconfirm && state === 'duplicate' ? <button type="button" onClick={() => { setReconfirm(false); setErr(''); setAttempt(false) }}>Cancel — keep it as the same trade</button> : null}
        {onNext && status ? <button type="button" onClick={() => onNext(entry.id)}>Next trade to confirm</button> : null}
        <span className="jr-saved" role="status" aria-live="polite">{status}</span>
      </div>
    </form>
  )
}
