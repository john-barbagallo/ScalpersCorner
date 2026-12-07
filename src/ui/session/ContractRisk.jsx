// Session Check V3.2 · Risk & size — the contract picker, its economics (from the instrument registry) and the DOLLAR RISK
// of the trader's own stop (V4: the trade plan — planned stop in ticks or points, quantity, optional budget). Presentation only: the arithmetic and every limit live in session/contractRisk.js. Nothing here
// is a size suggestion, reads a balance, or reaches the engine or any check.
// a11y review: a field's error shows once the trader leaves it (or the whole entry is readable) — never an alert on every
// keystroke; the result line is the only live region.

import { useEffect, useId, useState } from 'react'
import { readDecimal, decimalProblem } from '../../session/decimalInput.js'
import { InfoTip } from '../InfoTip.jsx'
import { contractSpec, contractGroups, riskForStop, fmtUsdCents, pointsWord, STOP_UNITS, convertStopText, readBudget, compareBudget, referenceVsPlanned, RISK_LIMITS } from '../../session/contractRisk.js'
import { contractsWithinBudget, budgetSizeText, BUDGET_SIZE_LABEL, BUDGET_SIZE_EXCLUSIONS } from '../../session/budgetSize.js'

export function ContractPicker({ value, onChange, hint = null }) {
  const id = useId()
  return (
    <div className="field sc-contract">
      <span className="field__label"><label htmlFor={id}>Contract</label>{hint ? <InfoTip text={hint} label="Contract" /> : null}</span>
      <select id={id} value={value} onChange={(ev) => onChange(ev.target.value)} aria-describedby={`${id}-help`} data-testid="sc-contract">
        {contractGroups().map((g) => (
          <optgroup key={g.family} label={g.label}>
            {g.roots.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </optgroup>
        ))}
      </select>
      <span className="mt-help" id={`${id}-help`}>Size suggestions: ES and MES only. Every contract: its tick, point value and the dollar risk of your stop.</span>
    </div>
  )
}

export function ContractSpec({ root }) {
  const s = contractSpec(root)
  if (!s) return null
  return (
    <div className="sc-spec" data-testid="sc-contract-spec">
      <b>{s.root} · {s.name}</b> <span className="mt-muted">({s.exchange})</span>
      <dl className="sc-spec__dl">
        <div><dt>Tick size</dt><dd>{s.tickText} {pointsWord(s.tick)}</dd></div>
        <div><dt>Tick value</dt><dd>{s.tickValueText} per contract</dd></div>
        <div><dt>Point value (multiplier)</dt><dd>{s.pointValueText} per 1.00 point, per contract</dd></div>
      </dl>
      {s.pair ? (
        <p className="mt-help">
          {s.size === 'micro'
            ? <>One {s.pair} moves {Number(1 / s.pairRatio).toLocaleString('en-US')} times the dollars of one {s.root}.</>
            : <>One {s.root} moves {Number(s.pairRatio).toLocaleString('en-US')} times the dollars of one {s.pair}.</>}
          {' '}A point is one unit of the quoted price.
        </p>
      ) : null}
    </div>
  )
}

// V4 TRADE PLAN — the trader's own planned stop (ticks or points) and quantity -> the dollar risk; optionally compared with
// a risk budget the trader types. Never defaulted, never derived from the ATR, never compared with a balance, a drawdown
// or margin. refStopPts: the volatility reference (ES / MES 1.25 × ATR stop) when one exists — only to say when the
// optional size suggestion assumes a different stop.
export function StopRisk({ root, stop, qty, unit = 'points', budget = null, refStopPts = null, onChange, savePlan = null, todayPlans = null }) {
  const id = useId()
  const [left, setLeft] = useState({}) // the fields the trader has left at least once (errors show from then on)
  // review M1: the budget panel opens and closes only by the trader's own toggle — clearing the field never collapses it
  // around the focused input; a budget restored from this device opens it
  const hasBudget = budget != null && budget !== ''
  const [budgetOpen, setBudgetOpen] = useState(hasBudget)
  useEffect(() => { if (hasBudget) setBudgetOpen(true) }, [hasBudget])
  const s = contractSpec(root)
  if (!s) return null
  const u = STOP_UNITS.includes(unit) ? unit : 'points'
  const r = riskForStop(root, stop, qty, u)
  const b = readBudget(budget)
  const cmp = compareBudget(r, b)
  const ref = referenceVsPlanned(refStopPts, r)
  const err = (f) => (r.status === 'invalid' && r.field === f && left[f] ? r.error : null)
  const leave = (key) => () => setLeft((l) => (l[key] ? l : { ...l, [key]: true }))
  const field = (key, label, help, value, mode, e = err(key)) => (
    <div className={`mt-field${e ? ' mt-field--err' : ''}`}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} type="text" inputMode={mode} autoComplete="off" maxLength={16} value={value ?? ''}
        onChange={(ev) => onChange(key, ev.target.value)} onBlur={leave(key)}
        aria-invalid={e ? 'true' : undefined} aria-describedby={`${e ? `${id}-${key}-err ` : ''}${id}-${key}-help`} data-testid={`sc-risk-${key}`} />
      <span className="mt-help" id={`${id}-${key}-help`}>{help}</span>
      {e ? <span className="mt-err" id={`${id}-${key}-err`}>{e}</span> : null}
    </div>
  )
  const setUnit = (to) => {
    if (to === u) return
    const next = convertStopText(root, stop, u, to)
    onChange('unit', to)
    if (next !== stop) onChange('stop', next)
  }
  const budgetErr = b.status === 'invalid' && left.budget ? b.error : null
  return (
    <section className="sc-stoprisk" aria-labelledby={`${id}-h`} data-testid="sc-stoprisk">
      <h3 id={`${id}-h`} className="sc-stoprisk__h">Trade plan · {root}</h3>
      <p className="mt-help">Your planned stop and quantity give the dollar risk. The stop is yours — it is not recommended or taken from the ATR, and it is not compared with any balance, drawdown or margin.</p>
      <fieldset className="mt-field sc-unit">
        <legend className="mt-label">Stop in</legend>
        <div className="mt-seg">
          {[['ticks', 'Ticks'], ['points', 'Points']].map(([v, l]) => (
            <label key={v} className={`mt-seg__opt${u === v ? ' mt-seg__opt--on' : ''}`}>
              <input type="radio" name={`${id}-unit`} value={v} checked={u === v} onChange={() => setUnit(v)} data-testid={`sc-risk-unit-${v}`} />
              <span>{l}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field-row">
        {field('stop', u === 'ticks' ? 'Planned stop (ticks)' : 'Planned stop (points)',
          u === 'ticks' ? `Whole ticks. One ${root} tick is ${s.tickText} ${pointsWord(s.tick)} = ${s.tickValueText}.` : `One tick is ${s.tickText} ${pointsWord(s.tick)}.`,
          stop, u === 'ticks' ? 'numeric' : 'decimal')}
        {field('qty', 'Number of contracts', 'A whole number.', qty, 'numeric')}
      </div>
      <p className="sc-stoprisk__out" aria-live="polite" aria-atomic="true" data-testid="sc-risk-out">
        {r.status === 'ok'
          ? <>{u === 'ticks' ? <>{r.stopPts.toLocaleString('en-US', { maximumFractionDigits: 6 })} {pointsWord(r.stopPts)} · </> : null}{r.stopTicks.toLocaleString('en-US')} ticks × {s.tickValueText} = <b>{fmtUsdCents(r.riskPerContractCents)} per contract</b>
            {r.totalCents != null ? <> · × {r.contracts} = <b>{fmtUsdCents(r.totalCents)} at risk</b></> : <> · enter the number of contracts for the total</>}.</>
          : r.status === 'empty' || r.status === 'typing' ? <span className="mt-muted">Enter a planned stop to see its dollar risk.</span> : <span className="mt-muted">No figure until the {r.field === 'qty' ? 'number of contracts' : 'planned stop'} is corrected.</span>}
      </p>
      <p className="mt-help" data-testid="sc-risk-costs">Gross risk at your stop price. Commission, slippage and gaps can make the actual loss larger — a stop order is not guaranteed to fill at its price.</p>
      {ref && !ref.same ? (
        <p className="sc-note" data-testid="sc-risk-ref-differs">
          The optional size suggestion below assumes the <b>{ref.refPts}-pt volatility reference</b>, not your {ref.plannedPts}-pt planned stop — its contract count is not sized for your stop.
        </p>
      ) : null}
      <details className="sc-budget" open={budgetOpen} onToggle={(ev) => setBudgetOpen(ev.currentTarget.open)} data-testid="sc-budget">
        <summary>Risk budget (optional) · compare, and contracts within it{!budgetOpen && cmp ? <span className="mt-muted" data-testid="sc-budget-summary"> · {cmp.within ? 'within' : 'over'} {fmtUsdCents(cmp.budgetCents)}</span> : null}</summary>
        <div className={`mt-field${budgetErr ? ' mt-field--err' : ''}`}>
          <label htmlFor={`${id}-budget`}>Your risk budget for this trade ($)</label>
          <input id={`${id}-budget`} type="text" inputMode="decimal" autoComplete="off" maxLength={16} value={budget ?? ''}
            onChange={(ev) => onChange('budget', ev.target.value)} onBlur={leave('budget')}
            aria-invalid={budgetErr ? 'true' : undefined} aria-describedby={`${budgetErr ? `${id}-budget-err ` : ''}${id}-budget-help`} data-testid="sc-risk-budget" />
          <span className="mt-help" id={`${id}-budget-help`}>A figure you choose, in dollars — use a dot for cents (e.g. 12.50). It is never read from an account balance — an evaluation&apos;s nominal balance is not money available to risk.</span>
          {budgetErr ? <span className="mt-err" id={`${id}-budget-err`}>{budgetErr}</span> : null}
        </div>
        <p className="sc-stoprisk__out" aria-live="polite" aria-atomic="true" data-testid="sc-budget-out">
          {cmp
            ? cmp.within
              ? <>Gross risk is within your {fmtUsdCents(cmp.budgetCents)} budget ({fmtUsdCents(cmp.diffCents)} below it).</>
              : <><b>Gross risk is over your {fmtUsdCents(cmp.budgetCents)} budget by {fmtUsdCents(cmp.diffCents)}.</b> Nothing is changed for you.</>
            : <span className="mt-muted">{b.status === 'ok' ? 'Shown once the planned stop and the number of contracts give a total.' : 'Enter a budget to compare.'}</span>}
        </p>
        <BudgetSize root={root} stop={stop} unit={u} budget={budget} qty={qty} qtyInputId={`${id}-qty`} onUse={(n) => onChange('qty', String(n))} />
      </details>
      {savePlan ? <SavePlan root={root} risk={r} unit={u} budget={b} savePlan={savePlan} todayPlans={todayPlans} /> : null}
      {/* outside the closed "Save" disclosure, so saved plans are seen without opening it (a11y review M5) */}
      {savePlan && todayPlans && todayPlans.length ? (
        <div className="sc-plans-today" data-testid="sc-plans-today">
          <p className="mt-label">Trade plans saved for this trade date ({todayPlans.length})</p>
          <ul>{todayPlans.map((p) => (
            <li key={p.id}>{new Date(p.capturedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · {p.direction} {p.baseline.qty} {p.root}{p.baseline.riskCents != null ? `, ${fmtUsdCents(p.baseline.riskCents)} planned risk` : ''}{p.setup ? ` · ${p.setup}` : ''} — <span className="mt-muted">{p.link ? 'attached to a trade by you' : 'waiting'}</span></li>
          ))}</ul>
          <p className="mt-muted">Plans are not orders and not trades: nothing here says a trade was taken.{todayPlans.some((p) => !p.link) ? ' After you import the day, attach each waiting plan to its trade in Review › Execution.' : ''}</p>
        </div>
      ) : null}
    </section>
  )
}

// UNIVERSAL PLANNED-STOP SIZING (2026-11-20) — the whole contracts of ANY supported root that fit inside the budget the
// trader typed, at the trader's planned stop (session/budgetSize.js; no ATR, no balance). A suggestion — confirm before
// entry: "Use N contracts" fills the contracts field only when pressed, never on its own. Separate from the optional
// ES / MES ATR-based size suggestion. Never reaches the engine, a session check or GO / NO-GO.
// a11y: only a computed result is in the live region (one short sentence); prompts and errors are plain text, so typing
// an amount does not announce a line per keystroke.
function BudgetSize({ root, stop, unit, budget, qty, qtyInputId, onUse }) {
  const res = contractsWithinBudget(root, stop, budget, unit)
  const t = budgetSizeText(res, root)
  const ok = res.status === 'ok'
  const canUse = ok && res.contracts >= 1 && res.contracts <= RISK_LIMITS.maxContracts && String(qty ?? '').trim() !== String(res.contracts)
  const use = () => {
    onUse(res.contracts)
    setTimeout(() => document.getElementById(qtyInputId)?.focus(), 0) // the button goes once used: focus the field it filled
  }
  return (
    <div className="sc-bsize" data-testid="sc-bsize">
      <p className="mt-label sc-bsize__h">Contracts within your budget (planned stop)</p>
      <p className="sc-stoprisk__out" aria-live="polite" aria-atomic="true" data-testid="sc-bsize-out">{ok ? <b>{t.headline}</b> : null}</p>
      {!ok && t ? <p className="mt-muted" data-testid="sc-bsize-wait">{t.headline}</p> : null}
      {ok && t.detail ? <p className="mt-help" data-testid="sc-bsize-detail">{t.detail}</p> : null}
      <p className="mt-help" data-testid="sc-bsize-terms">
        <b>{BUDGET_SIZE_EXCLUSIONS}</b>: your budget ÷ (stop ticks × {root} tick value), rounded down, never above the budget. Commissions, slippage and gaps can make the actual loss larger.
        Only the budget you typed is used — never an account balance. Not the ATR-based size suggestion. Never affects the session checks. <span className="sc-optional">Size: {BUDGET_SIZE_LABEL}.</span>
      </p>
      {canUse ? <button type="button" className="sc-link-btn" onClick={use} data-testid="sc-bsize-use">Use {res.contracts} contract{res.contracts === 1 ? '' : 's'}</button> : null}
    </div>
  )
}

// EXECUTION INTELLIGENCE V1 — save the plan above as a PRE-TRADE trade plan (execution/tradePlan.js). Explicit: nothing is
// saved or attached to a trade on its own; the trader attaches it to the actual trade in Review › Execution after import.
// todayPlans (Daily Trading Workflow V1): the pre-trade plans saved for this trade date, newest first — so a saved plan
// can be seen before any import, and its state (waiting / attached by the trader) is said as it is
function SavePlan({ root, risk, unit, budget, savePlan, todayPlans = null }) {
  const id = useId()
  const [dir, setDir] = useState('')
  const [entry, setEntry] = useState('')
  const [target, setTarget] = useState('')
  const [setup, setSetup] = useState('')
  const [scaling, setScaling] = useState('')
  const [msg, setMsg] = useState(null)
  // a saved plan stays saved: the button waits for a change before saving another (accessibility review L10)
  const [savedSig, setSavedSig] = useState(null)
  const sig = JSON.stringify([root, risk.status === 'ok' ? [risk.stopTicks, risk.contracts] : null, unit, dir, entry, target, setup, scaling, budget.status === 'ok' ? budget.budgetCents : null])
  const ready = risk.status === 'ok' && (dir === 'long' || dir === 'short') && savedSig !== sig
  const save = () => {
    const bad = [['Entry', entry], ['Target', target]].find(([, t]) => decimalProblem(t))
    if (bad) return setMsg({ ok: false, text: `${bad[0]}: ${decimalProblem(bad[1])}` })
    const price = (t) => { const d = readDecimal(t); return d.status === 'ok' ? d.value : null }
    const e = price(entry), tg = price(target)
    const r = savePlan({
      root, direction: dir, qty: risk.contracts,
      stop: unit === 'ticks' ? { mode: 'ticks', value: risk.stopTicks } : { mode: 'points', value: risk.stopPts },
      entry: e != null ? { price: e } : null, target: tg, setup, scaling: scaling || null,
      budgetCents: budget.status === 'ok' ? budget.budgetCents : null,
    })
    if (!r || !r.ok) return setMsg({ ok: false, text: `Not saved: ${(r && r.message) || 'the plan could not be saved'}` })
    const at = new Date(r.plan.capturedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    setSavedSig(sig)
    const short = `${dir} ${risk.contracts} ${root}, ${fmtUsdCents(r.plan.baseline.riskCents)} planned risk, saved at ${at}`
    setMsg({ ok: true, short, text: `Saved as a pre-trade plan at ${at}: ${dir} ${risk.contracts} ${root}, ${fmtUsdCents(r.plan.baseline.riskCents)} planned risk. After you import the trade, attach this plan to it in Review › Execution.` })
  }
  return (
    <details className="sc-budget sc-saveplan" data-testid="sc-saveplan">
      <summary>Save this as a trade plan (optional)</summary>
      <p className="mt-help">Keeps what you plan for ONE trade — direction, stop, contracts and the risk above — with the time you saved it. It is never applied to trades by itself: you attach it to the actual trade after importing it. Kept on this device only.</p>
      <fieldset className="mt-field sc-unit">
        <legend className="mt-label">Direction</legend>
        <div className="mt-seg">
          {[['long', 'Long'], ['short', 'Short']].map(([k, label]) => (
            <label key={k} className="mt-seg__opt"><input type="radio" name={`${id}-dir`} value={k} checked={dir === k} onChange={() => { setDir(k); setMsg(null) }} data-testid={`sc-plan-dir-${k}`} /> {label}</label>
          ))}
        </div>
      </fieldset>
      <div className="field-row">
        <div className="mt-field"><label htmlFor={`${id}-entry`}>Intended entry price (optional)</label>
          <input id={`${id}-entry`} type="text" inputMode="decimal" autoComplete="off" maxLength={16} value={entry} onChange={(ev) => { setEntry(ev.target.value); setMsg(null) }} data-testid="sc-plan-entry" /></div>
        <div className="mt-field"><label htmlFor={`${id}-target`}>Initial target price (optional)</label>
          <input id={`${id}-target`} type="text" inputMode="decimal" autoComplete="off" maxLength={16} value={target} onChange={(ev) => { setTarget(ev.target.value); setMsg(null) }} data-testid="sc-plan-target" /></div>
      </div>
      <div className="field-row">
        <div className="mt-field"><label htmlFor={`${id}-setup`}>Setup (optional)</label>
          <input id={`${id}-setup`} type="text" autoComplete="off" maxLength={120} value={setup} onChange={(ev) => setSetup(ev.target.value)} data-testid="sc-plan-setup" /></div>
        <div className="mt-field"><label htmlFor={`${id}-scaling`}>Adding to the position</label>
          <select id={`${id}-scaling`} value={scaling} onChange={(ev) => setScaling(ev.target.value)} data-testid="sc-plan-scaling">
            <option value="">Not decided</option><option value="allowed">Allowed by my plan</option><option value="not-allowed">Not allowed by my plan</option>
          </select></div>
      </div>
      <div className="lab-actions">
        <button type="button" className="lab-btn lab-btn--go" disabled={!ready} onClick={save} aria-describedby={!ready ? `${id}-why` : undefined} data-testid="sc-plan-save">{savedSig === sig ? 'Saved' : 'Save trade plan'}</button>
        {!ready ? <span className="mt-muted" id={`${id}-why`}>{risk.status !== 'ok' ? 'Enter the planned stop and contracts above first.' : savedSig === sig ? 'This plan is saved. Change something to save another.' : 'Choose long or short.'}</span> : null}
      </div>
      {/* a success message describes the plan that WAS saved: once the form changes it says so (never reads as the form's) */}
      <p className={msg ? (msg.ok ? (savedSig === sig ? 'sc-stoprisk__out' : 'mt-muted') : 'mt-err') : 'lab-vh'} role="status" aria-live="polite" data-testid="sc-plan-msg">{msg ? (msg.ok && savedSig !== sig ? `Last saved: ${msg.short}. The form now holds a different plan — not saved yet.` : msg.text) : ''}</p>
    </details>
  )
}
