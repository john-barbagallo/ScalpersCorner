// Trade Review Lab — EXECUTION (Execution Intelligence V1): what was planned, what was executed, how it was managed, what
// it realized against valid initial risk. Built on execution/insights.js; plans live on this device (execution/planStore.js)
// and are attached to a trade ONLY by the trader. Mobile-first, one column; every figure has its definition below.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import GuardReview from '../guard/GuardReview.jsx'
import ChartAttachments from './ChartAttachments.jsx'
import { statusIndex, patternEvidence } from '../../execution/evidence.js'
import { usd, pct } from './format.js'
import { executionIntel, candidatesFor } from '../../execution/insights.js'
import { buildPlan, linkPlan, unlinkPlan, relinkPlan, editPlan, newPlanId } from '../../execution/tradePlan.js'
import { R_LABEL } from '../../execution/rMultiple.js'
import { readDecimal, readWhole, decimalProblem } from '../../session/decimalInput.js'
import { fmtEtDateTime } from '../../review/time.js'
import { fmtFillPrice, fmtAvgPrice, tickDecimals } from '../priceFormat.js'

const rText = (r) => (r == null ? '—' : `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`)
const minText = (m) => (m == null ? '—' : m < 1 ? `${Math.round(m * 60)} s` : m < 60 ? `${m.toFixed(1)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`)
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const stopText = (s, sym = null) => (s.mode === 'price' ? `stop at ${sym ? fmtFillPrice(sym, s.value) : s.value}` : `${s.value} ${s.mode === 'ticks' ? (s.value === 1 ? 'tick' : 'ticks') : 'points'} stop`)
const when = (ms) => fmtEtDateTime(ms)
// the candidate rule (execution/insights.js candidatesFor), said one way everywhere (financial review L3)
export const FIT_RULE = 'same contract and direction (the exact contract when the plan names one), saved before the entry and at most 12 hours before it'
const hhmm = (ms) => fmtEtDateTime(ms).slice(11, 16)

function RBlock({ r }) {
  if (r.status !== 'ok') return <p className="exi-r exi-r--none" data-testid="exi-r">{R_LABEL[r.status]}{r.why ? `: ${r.why}.` : '.'}</p>
  return (
    <div className="exi-r" data-testid="exi-r">
      <p><b>{rText(r.grossR)}</b> gross R{r.retrospective ? ' · retrospective estimate (plan recorded after the trade)' : ''} — {usd(r.grossCents)} realized ÷ {usd(r.riskCents, { sign: false })} planned risk ({r.stopPts} pt stop{r.basis === 'actual-entry' ? ', measured from your actual entry because the plan has a stop price but no single entry' : ''}).</p>
      <p>{r.afterFee.state === 'estimated' ? <><b>{rText(r.afterFee.r)}</b> after estimated fees ({usd(r.afterFee.feeCents, { sign: false })} from your approved per-contract rate).</> : <>After-fee R: not available — {r.afterFee.why}. A fee typed for a whole day is never divided among trades.</>}</p>
      {r.edge ? <p className="mt-muted">This is the first or last trade of this contract in your files: if a position was already open when the export started, or still open when it ended, part of it may be missing.</p> : null}
      {r.oversize ? <p>Peak position {r.oversize.peak} contracts; the plan intended {r.oversize.intended}. R is measured against the planned risk.</p> : null}
      {r.undersize ? <p>Traded {r.undersize.peak} contract{r.undersize.peak === 1 ? '' : 's'} where the plan intended {r.undersize.intended}: R is measured against the risk planned for {r.undersize.intended}.</p> : null}
      {r.overBudget ? <p>Planned risk {usd(r.overBudget.riskCents, { sign: false })} was above the plan’s budget of {usd(r.overBudget.budgetCents, { sign: false })}.</p> : null}
    </div>
  )
}

// a typed stop for a plan: -> { value } (NaN when empty: the plan rules refuse it) | { error }. Ticks are whole, never rounded.
function typedStop(text, mode) {
  if (mode === 'ticks') return { value: readWhole(text) }
  const error = decimalProblem(text)
  if (error) return { error }
  const d = readDecimal(text)
  return { value: d.status === 'ok' ? d.value : NaN }
}

function RetroForm({ trip, root, onSave }) {
  const uid = useId()
  const [mode, setMode] = useState('points'), [val, setVal] = useState(''), [qty, setQty] = useState(String(trip.maxPosition)), [msg, setMsg] = useState(null)
  const save = () => {
    const v = typedStop(val, mode)
    if (v.error) return setMsg(v.error)
    const r = onSave({ root, direction: trip.direction, qty: readWhole(qty), stop: { mode, value: v.value } })
    if (r && !r.ok) setMsg(r.message)
  }
  return (
    <details className="lab-more" data-testid="exi-retro">
      <summary>Record a plan for this trade after the fact (retrospective)</summary>
      <p className="cal-sub">Use this only if you did not save a plan before the trade. It is labelled retrospective everywhere, and its R is an estimate.</p>
      <div className="field-row">
        <label className="mt-field"><span className="mt-label">Stop in</span>
          <select value={mode} onChange={(e) => setMode(e.target.value)}><option value="points">Points</option><option value="ticks">Ticks</option><option value="price">Price</option></select></label>
        <label className="mt-field"><span className="mt-label">Planned initial stop</span><input type="text" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} aria-invalid={msg ? 'true' : undefined} aria-describedby={msg ? `${uid}-err` : undefined} /></label>
        <label className="mt-field"><span className="mt-label">Intended contracts</span><input type="text" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} aria-invalid={msg ? 'true' : undefined} aria-describedby={msg ? `${uid}-err` : undefined} /></label>
      </div>
      <div className="lab-actions"><button type="button" className="lab-btn" onClick={save} disabled={!val}>Save retrospective plan</button></div>
      {msg ? <p className="mt-err" role="alert" id={`${uid}-err`}>{msg}</p> : null}
    </details>
  )
}

function CorrectForm({ plan, onSave }) {
  const uid = useId()
  const [val, setVal] = useState(String(plan.baseline.stop.value)), [qty, setQty] = useState(String(plan.baseline.qty)), [why, setWhy] = useState(''), [msg, setMsg] = useState(null)
  return (
    <details className="lab-more" data-testid="exi-correct">
      <summary>Correct this plan (recorded, with a reason)</summary>
      <p className="cal-sub">A correction changes the plan R is measured against and is kept in its history. Use it only to fix what you actually planned (e.g. a mistyped stop), never to fit the result.</p>
      <div className="field-row">
        <label className="mt-field"><span className="mt-label">Corrected stop ({plan.baseline.stop.mode})</span><input type="text" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} /></label>
        <label className="mt-field"><span className="mt-label">Corrected contracts</span><input type="text" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
        <label className="mt-field"><span className="mt-label">Reason for the correction</span><input type="text" maxLength={120} value={why} onChange={(e) => setWhy(e.target.value)} aria-invalid={msg ? 'true' : undefined} aria-describedby={msg ? `${uid}-err` : undefined} /></label>
      </div>
      <div className="lab-actions"><button type="button" className="lab-btn" onClick={() => { const v = typedStop(val, plan.baseline.stop.mode); if (v.error) return setMsg(v.error); const r = onSave({ stop: { mode: plan.baseline.stop.mode, value: v.value }, qty: readWhole(qty) }, why); if (r && !r.ok) setMsg(r.message) }}>Save correction</button></div>
      {msg ? <p className="mt-err" role="alert" id={`${uid}-err`}>{msg}</p> : null}
    </details>
  )
}

function TradeDetail({ row, plans, act, readOnly, onClose, status, attachments = null }) {
  const t = row.trip, m = row.m
  const cands = row.plan ? [] : candidatesFor(t, plans.filter((p) => !p.link))
  const [confirmDetach, setConfirmDetach] = useState(false)
  const detachRef = useRef(null), askRef = useRef(null)
  const asked = useRef(false)
  useEffect(() => { if (confirmDetach) { asked.current = true; askRef.current && askRef.current.focus() } else if (asked.current) { asked.current = false; detachRef.current && detachRef.current.focus() } }, [confirmDetach])
  const uid = useId()
  return (
    <section className="lab-section exi-detail" aria-labelledby="exi-detail-h" data-testid="exi-detail">
      <h4 id="exi-detail-h" tabIndex={-1}>{t.direction === 'long' ? 'Long' : 'Short'} {t.symbol} · {when(t.entryMs)}</h4>
      {status}
      <h5>Plan</h5>
      {row.plan ? (
        <div data-testid="exi-plan">
          <p>{row.plan.method === 'retrospective' ? <b>Retrospective plan · </b> : <b>Pre-trade plan · </b>}saved {when(row.plan.capturedAt)}{row.plan.method === 'pre-trade' ? ` (${minText((t.entryMs - row.plan.capturedAt) / 60000)} before entry)` : ''}: {row.plan.direction} {row.plan.baseline.qty} {row.plan.root}, {stopText(row.plan.baseline.stop, t.symbol)}{row.plan.baseline.entry && row.plan.baseline.entry.price ? `, entry ${fmtFillPrice(t.symbol, row.plan.baseline.entry.price)}` : ''}{row.plan.baseline.riskCents != null ? `, ${usd(row.plan.baseline.riskCents, { sign: false })} planned risk` : ''}{row.plan.budgetCents != null ? `, budget ${usd(row.plan.budgetCents, { sign: false })}` : ''}{row.plan.target != null ? `, target ${fmtFillPrice(t.symbol, row.plan.target)}` : ''}{row.plan.scaling ? `, adding ${row.plan.scaling === 'allowed' ? 'allowed' : 'not allowed'}` : ''}{row.plan.setup ? ` · ${row.plan.setup}` : ''}.</p>
          {row.linkState === 'reimported' ? <p className="lab-notice lab-notice--warn">This trade’s last fill changed after a later import; the plan was found by its first fill. {readOnly ? null : <button type="button" className="lab-btn btn-attn" onClick={() => act.relink(row.plan, t)}>Confirm it is the same trade</button>}</p> : null}
          {row.editedAfter ? <p className="mt-muted">Edited after the trade began — R uses the plan as first saved unless it was corrected with a reason.</p> : null}
          {row.plan.audit.length > 1 ? <details className="lab-more"><summary>Plan history ({row.plan.audit.length})</summary><ul>{row.plan.audit.map((a, i) => <li key={i}>{when(a.at)} · {a.kind}{a.fields ? ` (${a.fields.join(', ')})` : ''}{a.reason ? ` — ${a.reason}` : ''}</li>)}</ul></details> : null}
          {readOnly ? null : <><CorrectForm plan={row.plan} onSave={(patch, why) => act.correct(row.plan, patch, why)} />
            {confirmDetach ? <span className="lab-actions" role="group" aria-label="Confirm detaching"><span className="cal-sub">Detach the plan from this trade? The plan is kept.</span><button type="button" className="lab-btn" ref={askRef} onClick={() => act.unlink(row.plan)}>Detach</button><button type="button" className="lab-btn" onClick={() => setConfirmDetach(false)}>Keep</button></span>
              : <div className="lab-actions"><button type="button" className="lab-btn" ref={detachRef} onClick={() => setConfirmDetach(true)}>Detach plan…</button></div>}</>}
        </div>
      ) : (
        <div data-testid="exi-noplan">
          <p>No plan attached, so R cannot be measured for this trade.</p>
          {cands.length > 1 ? <p className="cal-sub" data-testid="exi-cands-many">{cands.length} saved plans could fit this trade ({FIT_RULE}). Choose the one you made for it — nothing is attached on its own.</p> : null}
          {cands.length ? <ul className="exi-cands">{cands.map((p) => (
            <li key={p.id} id={`${uid}-${p.id}`}>Pre-trade plan saved {when(p.capturedAt)} ({minText((t.entryMs - p.capturedAt) / 60000)} before entry): {p.baseline.qty} {p.root}, {stopText(p.baseline.stop)}{p.baseline.riskCents != null ? `, ${usd(p.baseline.riskCents, { sign: false })} risk` : ''}{p.setup ? ` · ${p.setup}` : ''}
              {readOnly ? null : <> <button type="button" className="lab-btn" onClick={() => act.link(p, t)} aria-label={`Attach to this trade: plan saved ${hhmm(p.capturedAt)}, ${p.baseline.qty} ${p.root}, ${stopText(p.baseline.stop)}${p.setup ? `, ${p.setup}` : ''}`} data-testid="exi-attach">Attach to this trade</button></>}</li>
          ))}</ul> : <p className="cal-sub">No unattached pre-trade plan fits this trade ({FIT_RULE}).</p>}
          {readOnly ? null : <RetroForm trip={t} root={row.root} onSave={(input) => act.retro(input, t)} />}
        </div>
      )}
      {/* Premium Cockpit V1: the screenshots you attached to this trade (the same device records the Lab's trade detail
          shows; adding one here is the same action as there). No market-price chart is drawn here: Review › Daily review
          draws one only from a candle file you load. */}
      {attachments ? <ChartAttachments {...attachments} readOnly={readOnly || attachments.readOnly} trip={t} symbol={t.symbol} /> : null}
      <h5>Result</h5>
      <RBlock r={row.r} />
      <h5>How the position was managed</h5>
      <dl className="imp-facts" data-testid="exi-mgmt">
        <div><dt>First entry</dt><dd>{m.initialQty} contract{m.initialQty === 1 ? '' : 's'}</dd></div>
        <div><dt>Peak position</dt><dd>{m.peakQty}{row.plan ? ` (plan: ${row.plan.baseline.qty})` : ''}</dd></div>
        <div><dt>Added</dt><dd>{m.scaleIns.length ? m.scaleIns.map((s) => `${s.qty} at +${minText(s.atMin)}`).join(', ') : 'no'}</dd></div>
        <div><dt>Counting</dt><dd>same-side fills in the same second are grouped as one execution — an inference, because the report has no broker order ids; it is not a verified single order</dd></div>
        <div><dt>Partial exits</dt><dd>{m.partialExits.length ? m.partialExits.map((s) => `${s.qty} at +${minText(s.atMin)}`).join(', ') : 'no'}</dd></div>
        <div><dt>Average entry</dt><dd>{fmtAvgPrice(t.symbol, t.entryAvg)}</dd></div>
        <div><dt>Held</dt><dd>{minText(m.holdMin)}</dd></div>
        <div><dt>Result per contract</dt><dd>{m.pointsPerContract.toFixed(Math.max(2, tickDecimals(t.symbol) ?? 2))} pts ({m.ticksPerContract.toFixed(1)} ticks)</dd></div>
        <div><dt>Gross P&amp;L</dt><dd>{usd(t.grossCents)}</dd></div>
      </dl>
      <div className="aps-table-wrap" tabIndex={0} role="region" aria-label="Fills of this trade">
        <table className="aps-table" data-testid="exi-timeline">
          <caption className="cal-sub">Fills, timed from the first entry. Position after each fill.</caption>
          <thead><tr><th scope="col">Time</th><th scope="col">Fill</th><th scope="col">Price</th><th scope="col">Position</th><th scope="col">Realized</th></tr></thead>
          <tbody>{m.path.map((p, i) => {
            const rz = m.realizedByExit && !p.opening ? m.realizedByExit.find((x) => x.fillId === String(p.id)) : null
            return <tr key={i}><td>+{minText(p.atMin)}</td><td>{p.side === 'buy' ? 'Buy' : 'Sell'} {p.qty}{p.fills > 1 ? <span className="mt-muted"> ({p.fills} fills in one second)</span> : null}</td><td>{p.fills > 1 ? <>{fmtAvgPrice(t.symbol, p.price)} <span className="mt-muted">avg</span></> : fmtFillPrice(t.symbol, p.price)}</td><td>{p.position}</td><td>{rz ? usd(rz.grossCents) : ''}</td></tr>
          })}</tbody>
        </table>
      </div>
      <p className="cal-sub">How far the position went for or against you while open is not shown: that needs price data between the fills, which this history does not have.</p>
      <div className="lab-actions"><button type="button" className="lab-btn" onClick={onClose}>Back to the trades</button></div>
    </section>
  )
}

function PatternTable({ title, groups, minSample, extra = null }) {
  if (!groups.length) return null
  return (
    <div className="aps-table-wrap" tabIndex={0} role="region" aria-label={title}>
      <table className="aps-table">
        <caption><b>{title}</b></caption>
        <thead><tr><th scope="col">Group</th><th scope="col">Trades</th><th scope="col">Winning</th><th scope="col">Avg gross</th><th scope="col">With R</th><th scope="col">Avg R</th>{extra ? <th scope="col">{extra[0]}</th> : null}</tr></thead>
        <tbody>{groups.map((g) => (
          <tr key={g.id}><th scope="row">{g.label}{g.building ? <span className="mt-muted"> (building: under {minSample})</span> : null}</th>
            <td>{g.n}</td><td>{pct(g.n ? g.winners / g.n : null)}</td><td>{usd(g.avgGrossCents)}</td><td>{g.rN}</td><td>{g.rN ? rText(g.avgR) : '—'}</td>{extra ? <td>{extra[1](g)}</td> : null}</tr>
        ))}</tbody>
      </table>
    </div>
  )
}

// lab (deriveLab), state (the history), exec: { plans, invalid, update, historyId, evalId, mode, obs }, readOnly
// focus (Daily Trading Workflow V1): { day, account, seq } from Today / the import result — opens on that day's trades
// evidence (Workflow Polish V1.1): the Lab's execution snapshot — only its per-trip export-boundary statuses are read, to say
// how many of the trades described here are confirmed (execution/evidence.js); it never changes which trades are described
export default function ExecutionSection({ lab, state, exec, readOnly = false, focus = null, evidence = null, attachments = null }) {
  const accounts = useMemo(() => [...new Set((lab.trips || []).map((t) => t.accountLabel))].sort(), [lab])
  const [account, setAccount] = useState(() => (focus && focus.account && (lab.trips || []).some((t) => t.accountLabel === focus.account) ? focus.account : ''))
  const [day, setDay] = useState(() => (focus && focus.day ? focus.day : ''))
  const [show, setShow] = useState('all') // all | attach | noplan
  const [open, setOpenRaw] = useState(() => (focus && focus.tripKey && (lab.trips || []).some((t) => t.tripKey === focus.tripKey) ? focus.tripKey : null)) // tripKey
  const [guardUi, setGuardUi] = useState({ use: null, all: {} }) // Discipline Guard V1: kept while a trade is open (a11y M2)
  const [msg, setMsg] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(null) // plan id
  // accessibility review H1: focus follows the view — the detail's heading when it opens or after an action in it, the
  // trade's own row when it closes
  const lastKey = useRef(null)
  const opener = useRef(null) // the id of the control that opened the detail, when it was not the trade's own row
  const [focusSeq, setFocusSeq] = useState(0)
  const setOpen = (k, from = null) => { if (k) { lastKey.current = k; opener.current = from } setMsg(null); setConfirmDelete(null); setOpenRaw(k); setFocusSeq((n) => n + 1) }
  // a filter change closes an open detail WITHOUT moving focus (a11y review H1: focus stays on the select)
  const closeQuiet = () => { lastKey.current = null; opener.current = null; setOpenRaw(null) }
  useEffect(() => {
    if (!focusSeq) return
    if (open) { const h = document.getElementById('exi-detail-h'); if (h) h.focus(); return }
    const esc = (v) => (CSS && CSS.escape ? CSS.escape(v) : v)
    const back = (opener.current && document.getElementById(opener.current)) || (lastKey.current && document.querySelector(`[data-key="${esc(lastKey.current)}"]`)) || document.getElementById('exi-tr-h')
    if (back) back.focus()
  }, [focusSeq]) // eslint-disable-line react-hooks/exhaustive-deps
  const x = useMemo(() => executionIntel(lab, state, exec.plans, { account: account || null, historyId: exec.historyId, evalId: exec.evalId, mode: exec.mode, obs: exec.obs, linkSession: exec.linkSession || null, readinessFields: exec.readinessFields || [] }), [lab, state, exec.plans, account, exec.historyId, exec.evalId, exec.mode, exec.obs, exec.linkSession, exec.readinessFields])
  const rowOf = (k) => x.rows.find((r) => r.tripKey === k)
  const statusIdx = useMemo(() => statusIndex(evidence), [evidence])
  const ev = patternEvidence(x.rows, statusIdx, exec.boundaryLive || null, exec.boundaryAnswered || null)
  const nTables = Object.values(x.patterns).filter((g) => g.length).length
  // under MIN_SAMPLE trades every group is building: the tables stay one tap away, closed (nothing is removed)
  const fewTrades = ev.n < x.minSample
  // a later request from Today / the import (the section stays mounted while its tab is open)
  const seenFocus = useRef(focus ? focus.seq : null)
  useEffect(() => {
    if (!focus || focus.seq === seenFocus.current) return
    seenFocus.current = focus.seq
    setAccount(focus.account && accounts.includes(focus.account) ? focus.account : '')
    setDay(focus.day || ''); setShow('all'); closeQuiet(); setMsg(null)
    // Review Desk V3: the workstation's "attach a plan" opens that very trade (its plan choices are there)
    if (focus.tripKey && (lab.trips || []).some((t) => t.tripKey === focus.tripKey)) setOpen(focus.tripKey)
  }, [focus, accounts]) // eslint-disable-line react-hooks/exhaustive-deps
  const days = useMemo(() => [...new Set(x.rows.map((r) => r.trip.entryTradingDay))].sort().reverse(), [x.rows])
  const dayOn = day && days.includes(day) ? day : ''
  const dayMissing = Boolean(day) && !dayOn // asked for a day with no trade in this history: said, never silently widened
  const shown = x.rows.filter((r) => (!dayOn || r.trip.entryTradingDay === dayOn) && (show === 'all' || (show === 'attach' ? r.candidates.length > 0 : !r.plan)))
  const toAttach = x.rows.filter((r) => (!dayOn || r.trip.entryTradingDay === dayOn) && r.candidates.length > 0).length
  const tripLabel = (r) => `${when(r.trip.entryMs)} · ${r.trip.direction === 'long' ? 'Long' : 'Short'} ${r.m.peakQty} ${r.trip.symbol}`
  const done = (r, text) => { setMsg(r.ok ? { ok: true, text } : { ok: false, text: `Not saved: ${r.message}.` }); if (open) setFocusSeq((n) => n + 1) }
  const act = {
    link: (p, t) => done(exec.update((list) => list.map((q) => (q.id === p.id ? linkPlan(q, t, Date.now()) : q))), 'Plan attached to this trade.'),
    unlink: (p) => done(exec.update((list) => list.map((q) => (q.id === p.id ? unlinkPlan(q, Date.now()) : q))), 'Plan detached; it is kept.'),
    relink: (p, t) => done(exec.update((list) => list.map((q) => (q.id === p.id ? relinkPlan(q, t, Date.now()) : q))), 'Confirmed: the plan stays attached to this trade.'),
    correct: (p, patch, why) => { const r = exec.update((list) => list.map((q) => { if (q.id !== p.id) return q; const e = editPlan(q, patch, { now: Date.now(), correction: { reason: why } }); return e.error ? q : e.plan })); const e = editPlan(p, patch, { now: Date.now(), correction: { reason: why } }); if (e.error) { setMsg({ ok: false, text: `Not saved: ${e.error}` }); return { ok: false, message: e.error } } done(r, 'Correction saved with its reason.'); return r },
    retro: (input, t) => {
      const b = buildPlan(input, { id: newPlanId(), now: Date.now(), method: 'retrospective', source: 'review', h: exec.historyId, e: exec.evalId })
      if (b.error) return { ok: false, message: b.error }
      const r = exec.update((list) => [...list, linkPlan(b.plan, t, Date.now())])
      done(r, 'Retrospective plan saved and attached (labelled as recorded after the trade).')
      return r
    },
    // the focused Delete button goes with its plan: focus moves to the list's heading (or the Trades heading), never <body>
    remove: (p) => { setConfirmDelete(null); done(exec.update((list) => list.filter((q) => q.id !== p.id)), 'Plan deleted.'); lastKey.current = null; opener.current = x.unattached.length > 1 ? 'exi-un-h' : null; setFocusSeq((n) => n + 1) },
  }
  const o = x.overview
  const detail = open ? rowOf(open) : null
  return (
    <div className="exi" data-testid="exi">
      <h3 className="sl-h3" id="exi-h" tabIndex={-1}>Execution</h3>
      <p className="cal-sub">What you planned, what you executed, how you managed it, and what it realized against the risk you planned. Plans are kept on this device and attached to a trade only by you.</p>
      {exec.invalid ? <p className="lab-notice lab-notice--error" role="alert">The trade plans on this device cannot be read, so they are not shown and nothing is saved over them.</p> : null}
      {/* one always-mounted live region (accessibility review M4): shown inside the trade detail when one is open */}
      {!open ? <div role="status" aria-live="polite" className={msg ? `lab-notice lab-notice--${msg.ok ? 'ok' : 'error'}` : 'lab-vh'} data-testid="exi-msg">{msg ? msg.text : ''}</div> : null}
      <p className="cal-sub exi-r-def"><b>R</b> = a trade’s result as a multiple of the risk you planned for it (+1R = you made what you planned to risk). <b>Retrospective</b> = a plan recorded after the trade.</p>
      {accounts.length > 1 ? <label className="sl-f"><span>Account</span><select value={account} onChange={(e) => { setAccount(e.target.value); closeQuiet() }}><option value="">All accounts</option>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}</select></label> : null}
      {detail ? <TradeDetail row={detail} plans={x.unattached} act={act} readOnly={readOnly} onClose={() => setOpen(null)} attachments={attachments}
        status={<div role="status" aria-live="polite" className={msg ? `lab-notice lab-notice--${msg.ok ? 'ok' : 'error'}` : 'lab-vh'} data-testid="exi-msg">{msg ? msg.text : ''}</div>} /> : (
        <>
          <section className="lab-section" aria-labelledby="exi-ov-h" data-testid="exi-overview">
            <h4 id="exi-ov-h">Overview</h4>
            {dayOn ? <p className="cal-sub" data-testid="exi-ov-scope">Overview, attention items and patterns cover every day{account ? ` of ${account}` : ''}; the trade list below shows {dayOn}.</p> : null}
            <dl className="imp-facts">
              <div><dt>Trades</dt><dd>{o.trades}{o.provisional ? ` (+${o.provisional} left out: the order of their fills could not be confirmed from your file)` : ''}</dd></div>
              <div><dt>Gross P&amp;L</dt><dd>{usd(o.grossCents)}</dd></div>
              <div><dt>Plans attached</dt><dd>{o.withPlan} of {o.trades}</dd></div>
              <div><dt>Trades with valid R</dt><dd>{o.validR} of {o.trades}{o.retrospectiveR ? ` (${o.retrospectiveR} retrospective)` : ''}</dd></div>
              <div><dt>Average gross R</dt><dd data-testid="exi-avg-r">{o.avgGrossR == null ? '—' : rText(o.avgGrossR)}</dd></div>
              <div><dt>Average R after estimated fees</dt><dd>{o.afterFee.n ? `${rText(o.afterFee.avgR)} (${o.afterFee.n} trades)` : 'not available'}</dd></div>
              <div><dt>Size versus plan</dt><dd>{o.withPlan ? `${o.sizing.asPlanned} as planned, ${o.sizing.more} larger, ${o.sizing.less} smaller` : '—'}</dd></div>
              <div><dt>Median hold</dt><dd>{minText(o.medianHoldMin)}</dd></div>
              <div><dt>Added to position</dt><dd>{o.scaled} of {o.trades}</dd></div>
              <div><dt>Partial exits</dt><dd>{o.partial} of {o.trades}</dd></div>
              {x.readiness ? <div><dt>Readiness before trading</dt><dd>{x.readiness.covered} of {x.readiness.of} trades had a focus, stress or sleep reading entered before the day’s first trade (comparisons: Insights › Trading Intelligence)</dd></div> : null}
            </dl>
          </section>
          <section className="lab-section" aria-labelledby="exi-is-h" data-testid="exi-issues">
            <h4 id="exi-is-h">Needs attention</h4>
            {x.issues.length ? <ul className="exi-issues">{x.issues.map((i) => (
              <li key={i.kind} data-testid={`exi-issue-${i.kind}`}><span id={`exi-issue-t-${i.kind}`}><b>{i.level === 'rule' ? (i.inferred ? 'Plan (inferred): ' : 'Plan: ') : 'Evidence: '}</b>{i.text} — {plural(i.tripKeys.length, 'trade')}.</span> <button type="button" className="lab-btn" aria-describedby={`exi-issue-t-${i.kind}`} onClick={() => setOpen(i.tripKeys[0])}>Open the {i.tripKeys.length > 1 ? 'latest' : 'trade'}</button></li>
            ))}</ul> : <p className="cal-sub">Nothing to review.</p>}
            <p className="cal-sub">A losing trade is never listed as a plan issue on its own.</p>
          </section>
          {x.unattached.length ? (
            <section className="lab-section" aria-labelledby="exi-un-h" data-testid="exi-unattached">
              <h4 id="exi-un-h" tabIndex={-1}>Plans waiting for a trade ({x.unattached.length})</h4>
              <ul className="exi-cands">{x.unattached.slice(0, 20).map((p) => (
                <li key={p.id} data-testid="exi-waiting">{when(p.capturedAt)} · {p.direction} {p.baseline.qty} {p.root}, {stopText(p.baseline.stop)}{p.baseline.riskCents != null ? `, ${usd(p.baseline.riskCents, { sign: false })} risk` : ''}{p.setup ? ` · ${p.setup}` : ''}
                  {(() => {
                    const all = x.planMatches[p.id] || []
                    const ks = all.map(rowOf).filter(Boolean)
                    const elsewhere = all.length - ks.length
                    return all.length ? (
                      <span className="exi-match" data-testid="exi-match"> · could fit {all.length === 1 ? '1 trade' : `${all.length} trades`}{ks.length ? ': ' : ''}{ks.slice(0, 3).map((r, i) => (
                        <button key={r.tripKey} id={`exi-fit-${p.id}-${i}`} type="button" className="lab-btn" aria-label={`${tripLabel(r)} — open it to decide whether to attach this plan`} onClick={() => setOpen(r.tripKey, `exi-fit-${p.id}-${i}`)}>{tripLabel(r)}</button>
                      ))}{ks.length > 3 ? ` and ${ks.length - 3} more (Show: with a saved plan that could fit)` : ''}{elsewhere ? ` ${ks.length ? 'and ' : ''}${elsewhere} under another account label (choose All accounts)` : ''}</span>
                    ) : <span className="cal-sub"> · no imported trade fits it yet ({FIT_RULE})</span>
                  })()}
                  {readOnly ? null : confirmDelete === p.id
                  ? <span className="lab-actions" role="group" aria-label="Confirm deleting"><span className="cal-sub">Delete this plan? It cannot be recovered.</span><button type="button" className="lab-btn" autoFocus onClick={() => act.remove(p)}>Delete</button><button type="button" className="lab-btn" onClick={() => setConfirmDelete(null)}>Keep</button></span>
                  : <> <button type="button" className="lab-btn" aria-label={`Delete the plan saved ${when(p.capturedAt)}…`} onClick={() => setConfirmDelete(p.id)}>Delete…</button></>}</li>
              ))}</ul>
              <p className="cal-sub">“Could fit” means only: {FIT_RULE}. Open the trade and decide — a plan is never attached on its own.</p>
            </section>
          ) : null}
          {x.orphanPlans.length ? (
            <section className="lab-section" aria-labelledby="exi-or-h" data-testid="exi-orphans">
              <h4 id="exi-or-h">Plans attached to a trade that is not in this history ({x.orphanPlans.length})</h4>
              <p className="cal-sub">The trade may have been removed or belongs to another account history. Detach the plan to use it again, or delete it.</p>
              <ul className="exi-cands">{x.orphanPlans.map((p) => (
                <li key={p.id}>{when(p.capturedAt)} · {p.direction} {p.baseline.qty} {p.root}, {stopText(p.baseline.stop)}{readOnly ? null : <> <button type="button" className="lab-btn" aria-label={`Detach the plan saved ${when(p.capturedAt)}`} onClick={() => act.unlink(p)}>Detach</button></>}</li>
              ))}</ul>
            </section>
          ) : null}
          <section className="lab-section" aria-labelledby="exi-tr-h" data-testid="exi-trades">
            <h4 id="exi-tr-h" tabIndex={-1}>Trades</h4>
            <div className="exi-filters">
              {days.length > 1 ? <label className="sl-f"><span>Trading day</span><select value={dayOn} onChange={(e) => { setDay(e.target.value); closeQuiet() }} data-testid="exi-day"><option value="">All days</option>{days.map((d) => <option key={d} value={d}>{d}</option>)}</select></label> : null}
              <label className="sl-f"><span>Show</span><select value={show} onChange={(e) => setShow(e.target.value)} data-testid="exi-show"><option value="all">All trades</option><option value="attach">With a saved plan that could fit ({toAttach})</option><option value="noplan">Without an attached plan</option></select></label>
            </div>
            <p className="cal-sub" data-testid="exi-shown" aria-live="polite">{shown.length} of {x.rows.length} trades{dayOn ? ` · ${dayOn}` : ''}{shown.length > 200 ? ' · the first 200 are listed' : ''}{dayMissing ? ` · no trade on ${day} in this history yet, so every day is listed` : ''}</p>
            <ul className="exi-list">{shown.slice(0, 200).map((r) => (
              <li key={r.tripKey}>
                <button type="button" className="exi-row" data-key={r.tripKey} onClick={() => setOpen(r.tripKey)}>
                  <span>{when(r.trip.entryMs)}</span><span className="lab-vh">, </span><span>{r.trip.direction === 'long' ? 'Long' : 'Short'} {r.m.peakQty} {r.trip.symbol}</span><span className="lab-vh">, </span>
                  <span>{usd(r.trip.grossCents)}</span><span className="lab-vh">, </span><span>{r.r.status === 'ok' ? rText(r.r.grossR) : r.plan ? 'no R' : r.candidates.length ? <>no plan · <span className="exi-tag" data-testid="exi-row-fit">a saved plan could fit</span></> : 'no plan'}</span>
                </button>
              </li>
            ))}</ul>
          </section>
          <section className="lab-section" aria-labelledby="exi-pt-h" data-testid="exi-patterns">
            <h4 id="exi-pt-h">Patterns <span className="exi-pt-kind">· descriptive, from imported trades</span></h4>
            <p className="exi-evidence" data-testid="exi-pt-evidence">
              <b>{plural(ev.n, 'imported trade')}</b> described here{ev.known
                ? <> · <b>{ev.confirmed} export-boundary confirmed</b>{ev.confirmed ? ` (${[ev.byFiles ? `${ev.byFiles} by your files` : null, ev.byOwner ? `${ev.byOwner} by your flat check — not broker-verified` : null].filter(Boolean).join(', ')})` : ''}{ev.unconfirmed ? <> · <b>{ev.unconfirmed} not yet confirmed</b>{ev.waiting == null ? ' (export-boundary questions)' : ` (${[ev.waiting ? `${ev.waiting} waiting for your export-boundary answers` : null, ev.answered ? `${ev.answered} you answered No or Not sure — they stay unconfirmed` : null].filter(Boolean).join('; ')})`}</> : null}{ev.notConfirmable ? ` · ${ev.notConfirmable} not confirmable from your files` : ''}</>
                : ' · export-boundary confirmation is not known here until the history reconciles'}
              {ev.notCountedHere ? ` · ${ev.notCountedHere} not counted by this screen (the order of their fills could not be confirmed)` : ''}.
            </p>
            <p className="cal-sub" data-testid="exi-pt-population">Every trade described here is included, confirmed or not. Insights and the Dashboard use only export-boundary confirmed trades for win rate and averages (their gross includes every trade), so those can differ from these.{ev.known && ev.waiting && exec.onBoundaries ? <>{' '}<button type="button" className="lab-btn btn-attn" data-testid="exi-pt-boundaries" onClick={() => exec.onBoundaries(account || null)}>Answer export-boundary questions ({ev.waiting})</button></> : null}</p>
            <p className="cal-sub" data-testid="exi-pt-sample">Each trade counts once in each table. {fewTrades ? <b>{plural(ev.n, 'trade')} in all: descriptive only, too few for a reliable comparison.</b> : null} A group under {x.minSample} trades is still building — compare nothing yet. These describe your own records; they do not show why a result happened.</p>
            {(() => {
              const tables = (
                <>
                  <PatternTable title="Adding to the position" groups={x.patterns.scaling} minSample={x.minSample} />
                  <PatternTable title="Exits" groups={x.patterns.exits} minSample={x.minSample} />
                  <PatternTable title="Trade of the day" groups={x.patterns.sequence} minSample={x.minSample} />
                  <PatternTable title="After the previous trade" groups={x.patterns.after} minSample={x.minSample} />
                  <PatternTable title="Holding time" groups={x.patterns.hold} minSample={x.minSample} />
                  <PatternTable title="Market (points compared only within one market)" groups={x.patterns.family} minSample={x.minSample} extra={['Avg points / contract', (g) => (g.avgPoints == null ? '—' : g.avgPoints.toFixed(2))]} />
                </>
              )
              if (!nTables) return null
              return fewTrades ? (
                <details className="lab-more exi-pt-more" data-testid="exi-pt-tables">
                  <summary>Show the {nTables} pattern tables <span className="mt-muted">({plural(ev.n, 'trade')} — descriptive only)</span></summary>
                  {tables}
                </details>
              ) : tables
            })()}
          </section>
          {/* Discipline Guard V1: rapid re-entries and post-loss entries (descriptive; the trader's rules are advisory) */}
          {exec.guard ? <GuardReview trips={lab.trips || []} index={statusIdx} account={account || null} guard={exec.guard.state} scope={{ historyId: exec.historyId, evalId: exec.evalId, mode: exec.mode }} onOpen={(k, from) => setOpen(k, from)} ui={guardUi} setUi={setGuardUi} /> : null}
          <details className="lab-more" data-testid="exi-defs">
            <summary>How these figures are defined</summary>
            <ul>
              <li><b>Planned risk</b>: the plan’s initial stop distance (in ticks) × the contract’s tick value × the contracts you intended, as first saved (changed only by a correction with a reason).</li>
              <li><b>Gross R</b>: the trade’s realized gross P&amp;L (prices × point value, from your CSV) ÷ planned risk. Only with an attached plan; never for a trade whose fill order is unproven.</li>
              <li><b>After-fee R</b>: (gross − this trade’s contracts × the per-contract fee rate you approved for that account and contract) ÷ planned risk. Fees typed for a whole day are never divided among trades.</li>
              <li><b>Peak position</b>, <b>added</b>, <b>partial exits</b>, <b>held</b>: from the trade’s own fills, in the order the report proves. A trade runs from flat to flat; a reversal is two trades.</li>
              <li><b>Not measured</b>: how far a position went against or for you while open (needs price data between fills), stop-order placement or changes (needs order history).</li>
            </ul>
          </details>
        </>
      )}
    </div>
  )
}
