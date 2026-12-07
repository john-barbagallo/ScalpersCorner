// Shadow Ledger V2 — paper trades on any of the 16 registry contracts (docs/cockpit2/SHADOW_LEDGER_V2.md).
// Separate from the frozen paper EXAM (ShadowLedger.jsx, unchanged): nothing here enters the exam's grade, kill-switch or
// verdict. Each trade shows its PAPER-TRADE OUTCOME in its own contract's economics, and — separately — the scored
// evaluations, which for any contract other than ES / MES are UNAVAILABLE and say what evidence they would need.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { INSTRUMENTS as REGISTRY, pointValueText } from '../instruments/registry.js'
import { assemblePaperTrades, paperTotals, validatePaperForm, validatePaperExit, centsText, PAPER_ROOTS, MAX_PAPER_SIZE } from '../shadow/paper.js'
import { setupTagLabel } from '../shadow/schema.js'
import { TagInput } from './controls.jsx'

const EMPTY = { instrument: 'ES', direction: 'long', entry: '', stop: '', target: '', size: '1', setupTag: '', reason: '' }
const fmtTs = (ts) => {
  const ms = ts == null ? null : typeof ts === 'number' ? ts : typeof ts.toMillis === 'function' ? ts.toMillis() : typeof ts.seconds === 'number' ? ts.seconds * 1000 : Date.parse(ts)
  if (!ms || !isFinite(ms)) return 'pending…'
  try { return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return '—' }
}
const signed = (n, d = 2) => (n == null || !isFinite(n) ? '—' : (n > 0 ? '+' : '') + n.toFixed(d))
const ticksText = (n) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n} tick${Math.abs(n) === 1 ? '' : 's'}`)

function Field({ label, error, children, wide }) {
  const id = useId()
  const errId = `${id}-err`
  return (
    <div className={`sl-f pt-f${wide ? ' sl-f--full' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? errId : undefined })}
      {error ? <em className="sl-err" id={errId}>{error}</em> : null}
    </div>
  )
}

function PaperForm({ onSubmit, tagSuggestions }) {
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState('')
  const formRef = useRef(null)
  const [invalidTick, setInvalidTick] = useState(0)
  // a refused submit: focus the first invalid field (in the order it is shown)
  useEffect(() => { if (invalidTick && formRef.current) { const el = formRef.current.querySelector('[aria-invalid="true"]'); if (el) el.focus() } }, [invalidTick])
  const upd = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setSaved('') }
  const spec = REGISTRY[form.instrument]

  const submit = async (ev) => {
    ev.preventDefault()
    const v = validatePaperForm(form)
    setErrors(v.errors)
    if (!v.ok) { setInvalidTick((t) => t + 1); return }
    if (!onSubmit) { setErr('Sign in to save paper trades.'); return }
    setBusy(true); setErr('')
    try {
      await onSubmit({ ...form })
      setForm({ ...EMPTY, instrument: form.instrument }); setErrors({}); setSaved(`Paper trade on ${form.instrument} saved.`)
    } catch { setErr('Could not save the paper trade — check your connection and try again.') } finally { setBusy(false) }
  }

  const price = (k, label) => (
    <Field label={label} error={errors[k]}>
      {(a) => <input {...a} type="text" inputMode="decimal" autoComplete="off" value={form[k]} onChange={(e) => upd(k, e.target.value)} />}
    </Field>
  )

  return (
    <form className="sl-form pt-form" onSubmit={submit} noValidate aria-label="New paper trade" ref={formRef}>
      <div className="sl-form__row pt-row">
        <Field label="Contract" error={errors.instrument}>
          {(a) => (
            <select {...a} value={form.instrument} onChange={(e) => upd('instrument', e.target.value)}>
              {PAPER_ROOTS.map((r) => <option key={r} value={r}>{r} — {REGISTRY[r].name}</option>)}
            </select>
          )}
        </Field>
        <Field label="Direction">
          {(a) => (
            <select {...a} value={form.direction} onChange={(e) => upd('direction', e.target.value)}>
              <option value="long">Long</option>
              <option value="short">Short</option>
            </select>
          )}
        </Field>
        <Field label="Size (contracts)" error={errors.size}>
          {(a) => <input {...a} type="text" inputMode="numeric" autoComplete="off" value={form.size} onChange={(e) => upd('size', e.target.value)} />}
        </Field>
      </div>
      <p className="pt-econ" data-testid="pt-econ">
        {spec ? <>{spec.root}: tick {spec.tick} = {centsText(spec.tickValueCents).replace('+', '')} per contract · 1 point = {pointValueText(spec.root)}</> : null}
      </p>
      <div className="sl-form__row pt-row">
        {price('entry', 'Entry')}
        {price('stop', 'Stop (= 1R)')}
        {price('target', 'Target (optional)')}
      </div>
      <Field label="Setup tag (optional)" wide>
        {(a) => <TagInput {...a} value={form.setupTag} onChange={(v) => upd('setupTag', v)} suggestions={tagSuggestions || []} placeholder="your setup name" />}
      </Field>
      <Field label="One-line reason" error={errors.reason} wide>
        {(a) => <input {...a} type="text" value={form.reason} onChange={(e) => upd('reason', e.target.value)} placeholder="why this trade, in one line" />}
      </Field>
      {err ? <div className="auth-error" role="alert">{err}</div> : null}
      <p className="pt-live" role="status" aria-live="polite">{saved}</p>
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save paper trade (cannot be edited)'}</button>
    </form>
  )
}

// onLogging(id | null): the trade whose exit is being logged (its row moves to Closed; focus follows it there)
function ExitForm({ trade, onLogExit, onLogging = () => {} }) {
  const id = useId()
  const priceRef = useRef(null)
  const [exitPrice, setExitPrice] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async (ev) => {
    ev.preventDefault()
    const v = validatePaperExit(trade, { exitPrice })
    if (!v.ok) { setErr(v.error); priceRef.current?.focus(); return }
    if (!onLogExit) { setErr('Sign in to log the exit.'); return }
    setBusy(true); setErr('')
    onLogging(trade.id)
    try { await onLogExit(trade.id, { exitPrice, note }); setExitPrice(''); setNote('') } catch { onLogging(null); setErr('Could not log the exit.') } finally { setBusy(false) }
  }
  return (
    <form className="sl-exit pt-exit" onSubmit={save} noValidate aria-label={`Exit for ${trade.instrument} paper trade`}>
      <label className="pt-sr" htmlFor={`${id}-x`}>Exit price</label>
      <input id={`${id}-x`} ref={priceRef} type="text" inputMode="decimal" placeholder="exit price" value={exitPrice} onChange={(e) => setExitPrice(e.target.value)} aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-e` : undefined} />
      <label className="pt-sr" htmlFor={`${id}-n`}>Exit note</label>
      <input id={`${id}-n`} type="text" placeholder="note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="primary" type="submit" disabled={busy}>{busy ? '…' : 'Log exit'}</button>
      {err ? <em className="sl-err" id={`${id}-e`}>{err}</em> : null}
    </form>
  )
}

const UNREADABLE = {
  'unknown-instrument': 'Unknown contract — shown as stored; no outcome is computed.',
  'newer-version': 'Saved by a newer version — shown as stored; update the app to see its outcome.',
  'invalid-plan': 'The stored plan is not readable — shown as stored; no outcome is computed.',
  'invalid-exit': 'The stored exit is not a valid price — no outcome is computed.',
}

function Outcome({ t }) {
  const o = t.outcome
  if (o.status === 'unreadable') return <p className="pt-outcome pt-outcome--na">{UNREADABLE[o.reason] || 'Shown as stored.'}</p>
  const risk = `risk ${o.riskTicks} ticks = ${centsText(o.riskCents).replace('+', '')}${o.plannedRR != null ? ` · planned ${o.plannedRR.toFixed(2)}R` : ''}`
  if (o.status === 'open') return <p className="pt-outcome">Open · {risk}</p>
  return (
    <p className="pt-outcome">
      <b className={o.cents >= 0 ? 'sl-r--pos' : 'sl-r--neg'}>{centsText(o.cents)}</b> · {ticksText(o.ticks)} · {o.ticks > 0 ? '+' : ''}{o.points} pts · {signed(o.grossR)}R gross · {risk}
      {o.economicsChanged ? ' · computed with the economics saved at entry' : ''}
    </p>
  )
}

function Components({ t }) {
  const scored = t.components.filter((c) => c.key !== 'paper-outcome')
  return (
    <ul className="pt-comps" aria-label={`Scored evaluations for ${t.instrument}`}>
      {scored.map((c) => (
        <li key={c.key} className={`pt-comp pt-comp--${c.status}`}>
          <span className="pt-comp__l">{c.label}</span>{' '}
          {c.status === 'available'
            ? <span className="pt-comp__v">{signed(c.value)}R net{c.note ? ` — ${c.note}` : ''}</span>
            : <span className="pt-comp__v">{c.status === 'pending' ? 'Pending' : 'Unavailable'} — {c.needs}</span>}
        </li>
      ))}
    </ul>
  )
}

export default function PaperTrades({ events, error, onSubmit, onLogExit, tagSuggestions }) {
  const trades = useMemo(() => assemblePaperTrades(events || []), [events])
  const totals = useMemo(() => paperTotals(trades), [trades])
  const open = trades.filter((t) => t.open)
  const rest = trades.filter((t) => !t.open)
  // after "Log exit" the open row (and its form) leaves: focus the trade's row under Closed paper trades once it is there
  const rootRef = useRef(null)
  const exiting = useRef(null)
  useEffect(() => {
    const tid = exiting.current
    if (!tid || !rootRef.current) return
    const row = [...rootRef.current.querySelectorAll('[data-closed-id]')].find((li) => li.dataset.closedId === tid)
    if (!row) return
    exiting.current = null
    const a = document.activeElement
    if (!a || a === document.body || !a.isConnected) row.focus()
  })
  return (
    <section className="panel sl-panel pt-panel" aria-labelledby="pt-h" ref={rootRef}>
      <h3 id="pt-h" className="pt-h">Paper trades — all 16 contracts <span className="sl-paper">paper only · no trading connectivity</span></h3>
      <div className="sl-law pt-scope" role="note" aria-label="About paper trades">
        <p><b>Paper-trade outcome</b>: what the trade made or lost in its own contract's ticks, points and dollars (gross, before
          fees). <b>ES/MES scored evaluation</b>: the frozen exam arithmetic (MES cost model) — it exists for ES and MES only; for every
          other contract it shows as unavailable with the evidence it would need.</p>
        <p>These trades are <b>not</b> exam calls: they never count toward the Paper exam's grade, kill-switch or verdict.</p>
      </div>
      {error ? <div className="auth-error">{error}</div> : null}
      <h4 className="sl-h3">New paper trade</h4>
      <PaperForm onSubmit={onSubmit} tagSuggestions={tagSuggestions} />

      {totals.rows.length ? (
        <div className="sl-tags pt-totals" aria-label="Closed paper trades by contract">
          {totals.rows.map((r) => <span key={r.root} className="sl-tagchip"><b>{r.root}</b> · n{r.n} · {ticksText(r.ticks)} · {centsText(r.cents)}</span>)}
        </div>
      ) : null}

      <h4 className="sl-h3">Open paper trades · {open.length}</h4>
      {open.length === 0 ? <div className="reads-hint">No open paper trades.</div> : (
        <ul className="sl-list pt-list">
          {open.map((t) => (
            <li key={t.id} className="sl-call sl-call--open pt-trade">
              <TradeHead t={t} />
              <Outcome t={t} />
              <Components t={t} />
              <ExitForm trade={t} onLogExit={onLogExit} onLogging={(tid) => { exiting.current = tid }} />
            </li>
          ))}
        </ul>
      )}

      <h4 className="sl-h3" id="pt-closed-h" tabIndex={-1}>Closed paper trades · {rest.length}</h4>
      {rest.length === 0 ? <div className="reads-hint">No closed paper trades yet.</div> : (
        <ul className="sl-list pt-list">
          {rest.map((t) => (
            <li key={t.id} className="sl-call pt-trade" data-closed-id={t.id} tabIndex={-1}>
              <TradeHead t={t} />
              <Outcome t={t} />
              <Components t={t} />
            </li>
          ))}
        </ul>
      )}
      <p className="rl-note__small">Size limit {MAX_PAPER_SIZE} contracts per paper trade. Saved trades cannot be edited or deleted; a later exit is kept as a correction and the first exit stands.</p>
    </section>
  )
}

function TradeHead({ t }) {
  return (
    <div className="sl-call__head pt-head">
      <span className={`sl-dir sl-dir--${t.direction === 'short' ? 'short' : 'long'}`}>{t.direction === 'short' ? 'short' : 'long'}</span>
      <span className="sl-call__px">{String(t.instrument ?? '?')} ×{String(t.size ?? '?')} {String(t.entry)}{t.exit != null ? `→${t.exit}` : ''} (stop {String(t.stop)}{t.target != null ? ` / tgt ${t.target}` : ''})</span>
      {t.setupTag ? <span className="sl-call__tag">{setupTagLabel(t.setupTag)}</span> : null}
      <span className="sl-call__ts">{fmtTs(t.createdAt)}</span>
      {t.corrected ? <span className="sl-corrected" title="a later exit was logged; the first exit stands">corrected · first stands</span> : null}
      {t.reason ? <span className="sl-call__reason pt-reason">{t.reason}</span> : null}
    </div>
  )
}
