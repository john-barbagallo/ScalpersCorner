// CONFIRM BY TRADE DATE (V1.3) — one pass over one ES trade date's CSV round trips in the Journal. Each trade is one
// compact row: the CSV facts (read-only), the rules answer (REQUIRED, no default — every trade answered on its own, there
// is no "same for all"), and the optional stop and fees (prefilled from the owner's Lab note when it covers that exact
// trip — journal/labHandoff.js). One Save confirms every ANSWERED, valid row through the unchanged writer (the same patch,
// fingerprint and revision checks as the single form); a row without an answer is never saved. Confirmed rows collapse
// to one line. A trip that looks like a manual trade is never confirmed here — it is reviewed on its own (the single
// form resolves "same trade / different trades"). DISPLAY + the owner's writes — no gate, count or size changes.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { csvFacts, validateCsvConfirm, confirmPatch, confirmFingerprint, nextRevision, manualMatchesOf } from '../journal/csvConfirm.js'
import { csvConfirmState } from '../journal/csvConfirmState.js'
import { labPrefillFor, csvTradeDateOf, LAB_SOURCE_TEXT } from '../journal/labHandoff.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { etWall } from '../journal/manualTrade.js'
import { Icon } from './Icon.jsx'

const usd = (x) => `${x < 0 ? '-' : x > 0 ? '+' : ''}$${Math.abs(x).toFixed(2)}`
const hm = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? etWall(t).time.slice(0, 5) : '—' }
const ERR = (e) => (e && e.code === 'stale-confirm' ? 'changed elsewhere after this list opened — reload and confirm it again'
  : e && e.code === 'fingerprint' ? 'the CSV trade reads differently now — reload the Journal'
    : e && e.code === 'missing-entry' ? 'no longer in the Journal'
      : e && (e.code === 'unavailable' || (typeof navigator !== 'undefined' && navigator.onLine === false)) ? 'the journal cannot be reached (no connection) — nothing changed'
        : e && e.code === 'permission-denied' ? 'the database refused it — nothing changed'
          : 'not saved — nothing changed; try again')

// the CSV round trips of the Journal by trade date: { [date]: { open: [records still to confirm], done: [confirmed] } }
export function csvByTradeDate(entries) {
  const out = {}
  for (const e of entries || []) {
    const st = csvConfirmState(e)
    if (st !== 'unconfirmed' && st !== 'confirmed') continue
    const d = csvTradeDateOf(e) || 'undated'
    const g = out[d] || (out[d] = { open: [], done: [] })
    ;(st === 'unconfirmed' ? g.open : g.done).push(e)
  }
  for (const g of Object.values(out)) for (const xs of [g.open, g.done]) xs.sort((a, b) => String((a.roundTrip || {}).entryTs || a.ts).localeCompare(String((b.roundTrip || {}).entryTs || b.ts)))
  return out
}

function DoneRow({ e }) {
  const f = csvFacts(e)
  const c = e.csvConfirm || {}
  return (
    <li className="cdc-row cdc-row--done" data-testid="cdc-done">
      <span className="cdc-done__mark" aria-hidden="true"><Icon name="pass" size={18} /></span>
      <span>{f.direction} {f.qty} × {e.instrument} · {hm(f.entryTs)}→{hm(f.exitTs)} ET · {usd(f.grossCents / 100)}</span>
      <span className="mt-muted"> · rules {c.ruleAdherence ? 'yes' : 'no'}{c.resultR != null ? ` · ${c.resultR}R` : ' · no R'}{c.netPnl != null ? ` · net ${usd(c.netPnl)}` : ' · gross'}</span>
    </li>
  )
}

// entries: the live Journal · labNotes: labBridge trip notes · onConfirm(id, patch, expectedFingerprint) ·
// onReviewOne(id): open that trade's own form in the list (look-alikes)
export default function CsvDayConfirm({ entries, labNotes = null, onConfirm, onReviewOne = null, onClose = null }) {
  const pid = useId()
  const byDate = useMemo(() => csvByTradeDate(entries), [entries])
  const dates = Object.keys(byDate).filter((d) => byDate[d].open.length).sort()
  const [day, setDay] = useState(dates[0] || null)
  // a trade date with nothing left moves on to the next one that has work (never back to a finished one by itself)
  useEffect(() => { if (!day || !(byDate[day] && (byDate[day].open.length || byDate[day].done.length))) setDay(dates[0] || null) }, [dates.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const [forms, setForms] = useState({}) // id -> { ruleAdherence, stop, fees, setupTag, fromLab:Set, hint }
  const [rowErr, setRowErr] = useState({})
  const [shown, setShown] = useState(() => new Set()) // rows whose validation is shown (after a Save, or a field left)
  const headRef = useRef(null)
  const focusHead = () => setTimeout(() => headRef.current && headRef.current.focus(), 0)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const g = day ? byDate[day] || { open: [], done: [] } : { open: [], done: [] }
  const formOf = (e) => {
    if (forms[e.id]) return forms[e.id]
    const p = labPrefillFor(e, labNotes)
    return { ruleAdherence: null, stop: '', fees: '', setupTag: e.setupTag || '', ...(p ? p.form : {}), fromLab: new Set(p ? Object.keys(p.sources) : []), hint: p && p.hint ? p.hint.ruleAdherence : undefined }
  }
  // the first touch pins the record the owner is answering (base): a row that changes elsewhere meanwhile is refused at
  // Save, exactly like the single form's "changed elsewhere" (fin review M2)
  const setField = (e, k, v) => setForms((m) => { const f = m[e.id] || { ...formOf(e), base: confirmFingerprint(e) }; const fromLab = new Set(f.fromLab); fromLab.delete(k); return { ...m, [e.id]: { ...f, [k]: v, fromLab } } })
  const lookAlike = (e) => {
    const told = new Set(e.csvConfirm && Array.isArray(e.csvConfirm.distinctFrom) ? e.csvConfirm.distinctFrom : [])
    return manualMatchesOf(e, entries).some((m) => !told.has(String(m.id)))
  }
  const rows = g.open.map((e) => {
    const f = formOf(e)
    const blocked = lookAlike(e)
    const answered = f.ruleAdherence === true || f.ruleAdherence === false
    const v = answered && !blocked ? validateCsvConfirm(e, { stop: f.stop, fees: f.fees, ruleAdherence: f.ruleAdherence, setupTag: f.setupTag, notes: '', tags: '', resultR: '' }) : null
    return { e, f, blocked, answered, v }
  })
  const ready = rows.filter((r) => r.v && r.v.ok)
  const answeredRows = rows.filter((r) => r.answered && !r.blocked)
  const unanswered = rows.filter((r) => !r.answered && !r.blocked).length
  const save = async () => {
    if (busy || !answeredRows.length) return
    setShown(new Set(answeredRows.map((r) => r.e.id)))
    if (!ready.length) { setSaid('Not saved: fix the trade marked below.'); return }
    setBusy(true); setSaid('Saving…')
    let ok = 0
    const errs = {}
    for (const r of ready) {
      const base = r.f.base || confirmFingerprint(r.e)
      if (base !== confirmFingerprint(r.e)) { errs[r.e.id] = 'changed elsewhere after you started on it — check it and answer again'; continue }
      try {
        await onConfirm(r.e.id, confirmPatch(r.v.value, nextRevision(r.e), []), base)
        ok++
      } catch (err) { errs[r.e.id] = ERR(err) }
    }
    setRowErr(errs)
    // saved rows leave; a row refused as changed elsewhere starts again from the record as it is now
    setForms((m) => Object.fromEntries(Object.entries(m).filter(([id]) => errs[id] && !/changed elsewhere/.test(errs[id]))))
    setBusy(false)
    const failed = Object.keys(errs).length + answeredRows.length - ready.length
    setSaid(`${ok ? `Confirmed ${ok} trade${ok === 1 ? '' : 's'} — ${ok === 1 ? 'it now counts' : 'they now count'} in Insights.` : ''}${failed ? ` ${failed} not saved (see the trade${failed === 1 ? '' : 's'}).` : ''}`.trim())
    focusHead()
  }
  if (!dates.length && !(day && g.done.length)) {
    return (
      <section className="cdc" aria-labelledby={`${pid}-h`} data-testid="cdc">
        <div className="cdc-head"><h3 id={`${pid}-h`} ref={headRef} tabIndex={-1}>Confirm by trade date</h3>{onClose ? <button type="button" className="jr-filters__clear" onClick={onClose}>Close</button> : null}</div>
        <p data-testid="cdc-all-done">All CSV trades are confirmed — they count in Insights.</p>
        <span className="jr-saved" role="status" aria-live="polite">{said}</span>
      </section>
    )
  }
  return (
    <section className="cdc" aria-labelledby={`${pid}-h`} data-testid="cdc">
      <div className="cdc-head">
        <h3 id={`${pid}-h`} ref={headRef} tabIndex={-1}>Confirm by trade date</h3>
        {dates.length > 1 || (day && !dates.includes(day)) ? (
          <>
            <label htmlFor={`${pid}-d`} className="lab-vh">Trade date</label>
            <select id={`${pid}-d`} value={day || ''} onChange={(ev) => { setDay(ev.target.value); setSaid(''); setRowErr({}) }}>
              {[...new Set([...(day ? [day] : []), ...dates])].sort().map((d) => <option key={d} value={d}>{fmtTradeDate(d)} · {byDate[d] ? byDate[d].open.length : 0} to confirm</option>)}
            </select>
          </>
        ) : <span className="cdc-day">{day ? fmtTradeDate(day) : ''}</span>}
        {onClose ? <button type="button" className="jr-filters__clear" onClick={onClose}>Close</button> : null}
      </div>
      <p className="mt-help">Answer “Did you follow your rules?” for each trade (required, one by one — a Lab note&apos;s answer is shown, never filled in). Stop and fees are optional{labNotes ? '; values from your Lab note are filled in and labelled' : ''}. The CSV figures are never retyped.</p>
      <ol className="cdc-list">
        {rows.map(({ e, f, blocked, answered, v }) => {
          const facts = csvFacts(e)
          const id = `${pid}-${e.id}`
          const err = rowErr[e.id] || (shown.has(e.id) && answered && v && !v.ok ? Object.values(v.errors).join(' ') : '')
          const lab = (k) => (f.fromLab.has(k) ? <span className="ss-src ss-src--lab" id={`${id}-lab-${k}`}>{LAB_SOURCE_TEXT}</span> : null)
          const desc = (k) => [f.fromLab.has(k) ? `${id}-lab-${k}` : null, err ? `${id}-err` : null].filter(Boolean).join(' ') || undefined
          const leave = () => setShown((s) => (s.has(e.id) ? s : new Set([...s, e.id])))
          return (
            <li key={e.id} className={`cdc-row${err ? ' cdc-row--err' : ''}`} data-testid="cdc-row" data-entry-id={e.id}>
              <div className="cdc-facts"><b>{facts.direction} {facts.qty} × {e.instrument}</b> · {hm(facts.entryTs)}→{hm(facts.exitTs)} ET · <span className={facts.grossCents < 0 ? 'jr-neg' : 'jr-pos'}>{usd(facts.grossCents / 100)}</span> <span className="mt-muted">gross · {e.accountLabel}</span></div>
              {blocked ? (
                <div className="cdc-blocked" role="note">Looks like a trade you entered by hand — choose “same trade” or “different trades” on its own first.{' '}
                  {onReviewOne ? <button type="button" className="sc-link-btn" onClick={() => onReviewOne(e.id)}>Review it on its own</button> : null}</div>
              ) : (
                <div className="cdc-inputs">
                  <div className="mt-seg cdc-rules" role="radiogroup" aria-label={`Followed your rules: ${facts.direction} ${facts.qty} × ${e.instrument} at ${hm(facts.entryTs)}`}>
                    {[[true, 'Yes'], [false, 'No']].map(([val, l]) => (
                      <label key={l} className={`mt-seg__opt${f.ruleAdherence === val ? ' mt-seg__opt--on' : ''}`}>
                        <input type="radio" name={`${id}-rules`} checked={f.ruleAdherence === val} onChange={() => setField(e, 'ruleAdherence', val)} disabled={busy} />
                        <span>Rules {l.toLowerCase()}</span>
                      </label>
                    ))}
                    {f.hint === true || f.hint === false ? <span className="cdc-hint" data-testid="cdc-lab-rules-hint">Lab note: {f.hint ? 'yes' : 'no'}</span> : null}
                  </div>
                  <label className="cdc-f"><span>Stop {lab('stop')}</span><input type="text" inputMode="decimal" autoComplete="off" value={f.stop} onChange={(ev) => setField(e, 'stop', ev.target.value)} onBlur={leave} disabled={busy} aria-label={`Initial stop price: ${facts.direction} ${facts.qty} × ${e.instrument} at ${hm(facts.entryTs)}`} aria-describedby={desc('stop')} placeholder="none (no R)" /></label>
                  <label className="cdc-f"><span>Fees $ {lab('fees')}</span><input type="text" inputMode="decimal" autoComplete="off" value={f.fees} onChange={(ev) => setField(e, 'fees', ev.target.value)} onBlur={leave} disabled={busy} aria-label={`Fees: ${facts.direction} ${facts.qty} × ${e.instrument} at ${hm(facts.entryTs)}`} aria-describedby={desc('fees')} placeholder="none (stays gross)" /></label>
                  {f.fromLab.has('setupTag') ? <span className="cdc-setup">Setup <b>{f.setupTag}</b> {lab('setupTag')}</span> : null}
                </div>
              )}
              {err ? <div className="mt-err" id={`${id}-err`}>{err}</div> : null}
            </li>
          )
        })}
        {g.done.map((e) => <DoneRow key={e.id} e={e} />)}
      </ol>
      <div className="cdc-actions">
        {g.open.length ? (
          <button type="button" className="primary" onClick={save} disabled={busy || !answeredRows.length} data-testid="cdc-save">
            {busy ? 'Saving…' : answeredRows.length ? `Confirm ${answeredRows.length} answered trade${answeredRows.length === 1 ? '' : 's'}` : 'Answer a trade to confirm it'}
          </button>
        ) : <span className="mt-muted" data-testid="cdc-day-done">Nothing left to confirm for this date.</span>}
        {unanswered && answeredRows.length ? <span className="mt-muted"> {unanswered} without an answer stay to confirm.</span> : null}
        {!g.open.length && dates.length ? <button type="button" onClick={() => { setDay(dates[0]); setSaid(''); focusHead() }}>Next trade date: {fmtTradeDate(dates[0])} ({byDate[dates[0]].open.length})</button> : null}
        <span className="jr-saved" role="status" aria-live="polite">{said}</span>
      </div>
    </section>
  )
}
