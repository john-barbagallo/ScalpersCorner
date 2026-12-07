// Trade Review Lab — V1.2 "Check against your broker summary": the trader types what Tradovate's own summary says for
// one account and date range; the Lab compares each typed figure with its saved rows (review/brokerSummary.js).
// Typing, editing or removing a summary never changes a saved row; a difference never blocks the Lab's figures.

import { useEffect, useMemo, useRef, useState } from 'react'
import { reconcileSummary, newSummaryId, summaryError, MAX_SUMMARIES } from '../../review/brokerSummary.js'
import { parseMoneyCents } from '../../review/performance.js'
import { usd } from './format.js'
import { plural } from './copy.js'

const STATUS = { match: ['Matches', 'lab-pos'], differs: ['Differs', 'lab-neg'], 'not-supplied': ['Not typed', ''], 'not-comparable': ['Needs fees', ''], typed: ['Typed by you', ''] }
const ROWS = [
  ['rows', 'Platform trade rows', (v) => String(v)],
  ['winners', 'Winning rows', (v) => String(v)],
  ['losers', 'Losing rows', (v) => String(v)],
  ['grossCents', 'Gross P&L', (v) => usd(v)],
  ['feesCents', 'Fees', (v) => usd(v, { sign: false })],
  ['netCents', 'Net P&L', (v) => usd(v)],
]
const VERDICT = {
  matches: ['Matches your broker summary', 'lab-notice--ok'],
  differs: ['Does not match your broker summary', 'lab-notice--warn'],
  'nothing-to-compare': ['Nothing typed to compare yet', 'lab-notice--info'],
}
const byDayText = (list) => list.map((d) => `${d.day}: ${plural(d.rows, 'row')} (${d.files.join(', ')})`).join('; ')

// "Differs: Lab has 9 more" / "Lab has $1,500.00 more" — the Lab minus the summary, in words
function differs(k, x) {
  if (x.status !== 'differs') return ''
  const amount = k === 'grossCents' || k === 'netCents' ? usd(Math.abs(x.diff), { sign: false }) : String(Math.abs(x.diff))
  return `: Lab has ${amount} ${x.diff > 0 ? 'more' : 'less'}`
}

function Reconciled({ r, onShow, onRemove, readOnly, headRef }) {
  const [confirm, setConfirm] = useState(false)
  const keepRef = useRef(null)
  useEffect(() => { if (confirm && keepRef.current) keepRef.current.focus() }, [confirm])
  const s = r.summary
  const [title, cls] = VERDICT[r.status]
  return (
    <article className="lab-bs" data-testid="lab-bs" aria-labelledby={`lab-bs-${s.id}`}>
      <h4 className="lab-bs__h" id={`lab-bs-${s.id}`} tabIndex={-1} ref={headRef}>{s.account} · {s.from === s.to ? s.from : `${s.from} – ${s.to}`}</h4>
      <div className={`lab-notice ${cls}`} data-testid="lab-bs-verdict">{title}</div>
      <table className="cal-table lab-table lab-cards lab-bs__t" role="table">
        <caption className="lab-vh">Broker summary compared with the Lab&apos;s saved rows</caption>
        <thead><tr role="row"><th role="columnheader" scope="col">Figure</th><th role="columnheader" scope="col">Broker summary</th><th role="columnheader" scope="col">Lab</th><th role="columnheader" scope="col">Check</th></tr></thead>
        <tbody>
          {ROWS.map(([k, label, f]) => {
            const x = r.figures[k]
            const [st, tone] = STATUS[x.status]
            return (
              <tr key={k} role="row" data-testid={`lab-bs-${k}`}>
                <td role="cell" className="cal-bucket lab-cell--title">{label}</td>
                <td role="cell" data-label="Broker summary">{x.supplied == null ? 'not typed' : f(x.supplied)}</td>
                <td role="cell" data-label="Lab">{x.lab == null ? (k === 'feesCents' ? 'not in the CSV' : k === 'netCents' ? 'needs fees' : '—') : f(x.lab)}</td>
                <td role="cell" data-label="Check" className={tone}>{st}{differs(k, x)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="cal-sub">
        Tradovate counts <b>platform trade rows</b> (one buy fill against one sell fill). The Lab rebuilds them into
        {' '}<b>{plural(r.lab.roundTrips, 'round trip')}</b> ({r.lab.tripWinners} won, {r.lab.tripLosers} lost{r.lab.provisionalTrips ? `, ${r.lab.provisionalTrips} provisional` : ''}) from flat to flat — a different count, not compared.
        {r.lab.contracts ? ` ${plural(r.lab.contracts, 'contract')} closed.` : ''}
      </p>
      <ul className="lab-scope__notes">
        <li>Lab rows in these dates: {r.coverage.rowsByDay.length ? byDayText(r.coverage.rowsByDay) : 'none'}.</li>
        {r.coverage.emptyWeekdays.length ? <li>No rows on {r.coverage.emptyWeekdays.join(', ')} — no trading, or an export not imported (the CSV cannot tell which).</li> : null}
        {r.coverage.outsideByDay.length ? <li>Also saved for this account, outside these dates (kept, not part of this check): {byDayText(r.coverage.outsideByDay)}.</li> : null}
        {r.explain.map((x) => <li key={x}>{x}</li>)}
        {r.consistency.map((x) => <li key={x} className="lab-neg">In the typed figures: {x}.</li>)}
        {s.note ? <li>Your note: {s.note}</li> : null}
      </ul>
      <div className="mt-actions lab-bs__actions">
        <button type="button" className="lab-btn" onClick={() => onShow(s)}>Show this period</button>
        {readOnly ? null : confirm ? (
          <span className="lab-confirm" role="group" aria-label="Confirm removing this broker summary">
            <span className="cal-sub">Remove these typed figures? Your saved trades are not affected.</span>
            <button type="button" className="lab-btn lab-btn--danger" onClick={() => { setConfirm(false); onRemove(s.id) }}>Yes, remove</button>
            <button type="button" className="lab-btn" ref={keepRef} onClick={() => setConfirm(false)}>Keep</button>
          </span>
        ) : <button type="button" className="lab-btn" onClick={() => setConfirm(true)}>Remove</button>}
      </div>
    </article>
  )
}

const empty = (account, from, to) => ({ account, from: from || '', to: to || '', rows: '', winners: '', losers: '', gross: '', fees: '', net: '', note: '' })
const FIELD_ID = { account: 'lab-bs-f-account', from: 'lab-bs-f-from', to: 'lab-bs-f-to', rows: 'lab-bs-f-rows', winners: 'lab-bs-f-winners', losers: 'lab-bs-f-losers', gross: 'lab-bs-f-gross', fees: 'lab-bs-f-fees', net: 'lab-bs-f-net' }

// form text -> { summary } | { error, field }
export function summaryFromForm(f, id, nowIso) {
  if (!f.account) return { error: 'Choose the account the summary is for.', field: 'account' }
  if (!f.from) return { error: 'Type the first trading day the summary covers.', field: 'from' }
  if (!f.to) return { error: 'Type the last trading day the summary covers.', field: 'to' }
  if (f.from > f.to) return { error: 'The first trading day is after the last one.', field: 'from' }
  const out = { id, account: f.account, from: f.from, to: f.to, note: String(f.note || '').trim(), enteredAt: nowIso }
  for (const [k, label] of [['rows', 'Trade rows'], ['winners', 'Winners'], ['losers', 'Losers']]) {
    const v = String(f[k]).trim()
    if (v === '') { out[k] = null; continue }
    if (!/^\d+$/.test(v)) return { error: `${label}: type a whole number, like 55.`, field: k }
    out[k] = Number(v)
  }
  for (const [k, src, label] of [['grossCents', 'gross', 'Gross P&L'], ['feesCents', 'fees', 'Fees'], ['netCents', 'net', 'Net P&L']]) {
    const v = String(f[src]).trim().replace(/^\+\s*/, '') // "+$1,250.00" as Tradovate shows a gain
    if (v === '') { out[k] = null; continue }
    const m = parseMoneyCents(v)
    if (m.error) return { error: `${label}: type an amount like 1,250.00, -250 or $(250.00).`, field: src }
    out[k] = m.value
  }
  if (out.feesCents != null && out.feesCents < 0) return { error: 'Fees: type them as a positive amount, like 120.00.', field: 'fees' }
  const e = summaryError(out)
  return e ? { error: e } : { summary: out }
}

// prefill: { n, values } — open the add form with these values (V1.3: re-entering old whole-history figures)
export default function BrokerSummarySection({ lab, summaries, accounts, defaultAccount, defaultFrom, defaultTo, readOnly, onSave, onShow, onDraft, prefill = null }) {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState(() => empty(defaultAccount, defaultFrom, defaultTo))
  const [err, setErr] = useState(null) // { error, field }
  const [focusAfter, setFocusAfter] = useState(null) // 'form' | 'new' | 'add' | 'section'
  const recon = useMemo(() => summaries.map((s) => reconcileSummary(s, lab)), [summaries, lab])
  const newHead = useRef(null)
  const sectionHead = useRef(null)
  const addBtn = useRef(null)
  useEffect(() => {
    if (!focusAfter) return
    const el = focusAfter === 'form' ? document.getElementById(FIELD_ID.from) : focusAfter === 'new' ? newHead.current : focusAfter === 'add' ? addBtn.current : sectionHead.current
    if (el) el.focus()
    setFocusAfter(null)
  }, [focusAfter, summaries])
  useEffect(() => { if (err && err.field) { const el = document.getElementById(FIELD_ID[err.field]); if (el) el.focus() } }, [err])
  useEffect(() => {
    if (!prefill || readOnly) return
    setF({ ...empty(defaultAccount, defaultFrom, defaultTo), ...prefill.values }); setErr(null); setOpen(true); setFocusAfter('form')
  }, [prefill && prefill.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const put = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); onDraft && onDraft() }
  const add = () => {
    if (summaries.length >= MAX_SUMMARIES) return setErr({ error: `At most ${MAX_SUMMARIES} summaries can be kept.` })
    const r = summaryFromForm(f, newSummaryId(), new Date().toISOString())
    if (r.error) return setErr(r)
    setErr(null)
    onSave([...summaries, r.summary], `Broker summary added for ${r.summary.account}, ${r.summary.from} – ${r.summary.to}.`)
    setOpen(false)
    setF(empty(defaultAccount, defaultFrom, defaultTo))
    setFocusAfter('new')
  }
  const field = (k, label, extra = {}) => ({
    id: FIELD_ID[k], 'aria-label': label, value: f[k], onChange: put(k),
    'aria-invalid': err && err.field === k ? true : undefined,
    'aria-describedby': err && err.field === k ? 'lab-bs-err' : undefined,
    ...extra,
  })
  return (
    <section className="lab-section" id="lab-bsum" aria-labelledby="lab-bsum-h">
      <h3 className="sl-h3" id="lab-bsum-h" tabIndex={-1} ref={sectionHead}>Check against your broker summary <span className="cal-n">{plural(summaries.length, 'summary', 'summaries')}</span></h3>
      <div className="cal-sub">
        Type what Tradovate&apos;s summary shows for one account and date range — only the figures you have. Each one is
        compared with the Lab&apos;s saved rows for those trading days. Nothing is changed or removed, and fees and net
        are never guessed.
      </div>
      {recon.map((r, i) => <Reconciled key={r.summary.id} r={r} readOnly={readOnly} headRef={i === recon.length - 1 ? newHead : undefined} onShow={onShow} onRemove={(id) => { onSave(summaries.filter((s) => s.id !== id), 'Broker summary removed. Your saved trades are unchanged.'); setFocusAfter('section') }} />)}
      {readOnly ? null : open ? (
        <div className="sl-form lab-ref" data-testid="lab-bs-form">
          <div className="sl-form__row">
            {accounts.length > 1 ? (
              <label className="sl-f"><span>Account</span><select {...field('account', 'Summary account')}>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
            ) : null}
            <label className="sl-f"><span>First trading day</span><input type="date" {...field('from', 'Summary first trading day')} /></label>
            <label className="sl-f"><span>Last trading day</span><input type="date" {...field('to', 'Summary last trading day')} /></label>
          </div>
          <div className="sl-form__row">
            <label className="sl-f"><span>Trade rows</span><input {...field('rows', 'Summary trade rows', { inputMode: 'numeric' })} /></label>
            <label className="sl-f"><span>Winners</span><input {...field('winners', 'Summary winners', { inputMode: 'numeric' })} /></label>
            <label className="sl-f"><span>Losers</span><input {...field('losers', 'Summary losers', { inputMode: 'numeric' })} /></label>
          </div>
          <div className="sl-form__row">
            <label className="sl-f"><span>Gross P&amp;L ($)</span><input {...field('gross', 'Summary gross P&L', { inputMode: 'decimal' })} /></label>
            <label className="sl-f"><span>Fees ($)</span><input {...field('fees', 'Summary fees', { inputMode: 'decimal' })} /></label>
            <label className="sl-f"><span>Net P&amp;L ($)</span><input {...field('net', 'Summary net P&L', { inputMode: 'decimal' })} /></label>
          </div>
          <label className="sl-f sl-f--wide"><span>Note (optional)</span><input aria-label="Summary note" maxLength={500} value={f.note} onChange={put('note')} placeholder="e.g. Tradovate Performance summary" /></label>
          <div className="cal-sub">Trading days roll at 18:00 ET (an evening trade belongs to the next day). Leave a figure empty if the summary does not show it.</div>
          {err ? <p className="sl-err" role="alert" id="lab-bs-err">{err.error}</p> : null}
          <div className="mt-actions lab-bs__actions">
            <button type="button" className="primary" onClick={add}>Save and compare</button>
            <button type="button" className="lab-btn" onClick={() => { setOpen(false); setErr(null); setFocusAfter('add') }}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className="lab-btn lab-bs__add" ref={addBtn} onClick={() => { setF(empty(defaultAccount, defaultFrom, defaultTo)); setErr(null); setOpen(true); setFocusAfter('form') }}>Add a broker summary</button>
      )}
    </section>
  )
}
