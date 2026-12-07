// Session Check — the before-trading workflow, four short steps:
//   1 Readiness (focus, stress, sleep) · 2 Conditions (VIX, ATR, ATR baseline) · 3 Discipline (window, trades,
//   losses) · 4 Risk & size (instrument, balance, sizing context).
// V1.5 hierarchy: the Session status panel (phones: first; wide screens: the sticky column) is the ONE place that states
// the overall status, the next required action (one primary button that jumps to it), the four session checks and the
// limits/risk (RiskCommandCenter). The step strip only navigates the sequence; the step headings carry no status chip.
// Everything here is ADVISORY: the checks describe
// session discipline, they never authorise a trade, and the size is a suggestion to confirm before entry.
// Every value is entered (or confirmed) for ONE ES trade date and expires at the 18:00 ET roll; a value that is
// not entered leaves its check INCOMPLETE, never passed. Pure presentation — all state lives in App; the engine
// (gates + sizing) is untouched.

import { cloneElement, useEffect, useId, useRef, useState } from 'react'
import { coverageStatus } from '../../feed/calendarCoverage.js'
import { flushSync } from 'react-dom'
import { Select, NumberField } from '../controls.jsx'
import { InfoTip } from '../InfoTip.jsx'
import Verdict, { CHECK_STATE_TEXT, ADVISORY_LINE } from '../Verdict.jsx'
import { checkSummary } from '../../session/checkSummary.js'
import { csvCountsOpen } from '../../session/countSources.js'
import GateChecklist from '../GateChecklist.jsx'
import SizeSuggestion from '../SizeSuggestion.jsx'
import SelfReportField from './SelfReportField.jsx'
import { SessionFlow, AfterSession } from './SessionFlow.jsx'
import { CsvCounts, LimitRestriction, CountsInvalid, STATE_LABEL } from '../session/CountAssist.jsx'
import { sizeStepWord, manualRiskWord } from '../../session/sizeStatus.js'
import { STEPS, stepByKey, nextStepKey, prevStepKey, stepStates, initialStep, readinessBlockers, outstandingActions, windowTone, readSavedStep, saveStep } from '../../session/guidedCheck.js'
import { SOURCE_TEXT as COUNT_SOURCE_TEXT } from '../../session/commandCenter.js'
import config from '../../engine/config.js'
import { fmtAge } from '../SizeSuggestion.jsx'
import RiskCommandCenter from '../session/RiskCommandCenter.jsx'
import { commandCenter } from '../../session/commandCenter.js'
import SessionDeclaration from '../session/SessionDeclaration.jsx'
import { fmtTradeDate } from '../../journal/journalView.js'
import { STATUS_TEXT } from '../../session/sessionReconcile.js'
import { declarationStatus } from '../../session/declaration.js'
import { StateIcon } from '../Icon.jsx'
import { lastNoteBefore } from '../../journal/dayNoteStore.js'
import { SCOPE_WORD, TARGET_WORD } from '../ReflectCommit.jsx'
import { fmtCents } from './SessionFlow.jsx'
import { readinessSummary } from '../../session/readinessSummary.js'
import { stopBasis } from '../../session/stopBasis.js'
import { atrFieldError } from '../../session/atrInput.js'
import { ContractPicker, ContractSpec, StopRisk } from '../session/ContractRisk.jsx'
import { sizingSupported } from '../../instruments/registry.js'

const VIX_OPTIONS = [{ value: '', label: '— not set —' }, 'LOW', 'NORMAL', 'HIGH']

export const HINTS = {
  focus: 'Self-rating 1–10 (higher is better). The readiness check fails if Focus ≤ 4 (worst-of).',
  stress: 'Self-rating 1–10 (lower is better). The readiness check fails if Stress ≥ 7 (worst-of ceiling).',
  sleep: 'Self-rating 1–10 (higher is better). The readiness check fails if Sleep ≤ 4 (worst-of).',
  vix: 'Volatility regime from the previous session’s closing VIX. <15 LOW · 15–22 NORMAL · >22 HIGH. Confirm the feed’s close for this session, or choose it yourself (labelled self-reported). HIGH fails the volatility check.',
  atr: 'The current reading of the 5-minute ATR(14) on your ES or MES chart, in points (Wilder smoothing). It must be greater than zero. Use the same instrument, chart session and ATR settings as your baseline. Compared with the baseline for the volatility check.',
  atrBaseline: 'The DSC 20-session reference: the average of the last 20 completed sessions\' session-mean 5-minute ATR(14) — each session\'s mean over its 09:30–16:00 ET bars; today is not included. Not ATR(20) and not a daily ATR. With fewer than 20 completed sessions the DSC marks it provisional. The DSC panel shows how many sessions the baseline holds, not its value, and this app does not calculate or verify the number you enter. It must be greater than zero.',
  atrState: 'ATR ÷ baseline: LOW <0.7× · NORMAL 0.7–1.3× · HIGH 1.3–2.0× · EXTREME >2.0×. EXTREME fails the volatility check.',
  atrPoints: `The same ATR you entered in Step 2 · Market conditions — one ATR feeds both the volatility check and the size suggestion. It is entered in one place only. The volatility reference the size suggestion assumes is NOT the ATR itself: it is ${config.sizing.k} × ATR, rounded to the nearest ${config.sizing.tickSize}-point tick. It is not your planned stop — that is yours, entered in the trade plan.`,
  instrument: 'The contract for this check. Every contract shows its tick, point value and the dollar risk of your planned stop. ES and MES also get an optional size suggestion, which assumes the 1.25 × ATR volatility reference, not your planned stop.',
  window: 'One window: 10:00 AM to 3:00 PM ET (in from 10:00:00, out at 3:00:00), on regular U.S. trading days only — closed on weekends, market holidays and early-close days. Chosen by you on Oct 21, 2026 — not a tested edge. Inside the window is never permission to trade: the counts and the other checks still decide.',
  trades: 'Round trips completed this ES trade date (plus any open positions). From your fills when the broker is connected and its fills are verified per account and contract; otherwise enter it yourself — it is labelled self-reported and expires at the 18:00 ET roll.',
  losses: 'Completed trades this ES trade date that lost money after commission. Enter it yourself while the broker is not connected.',
  sizingAccount: 'The ONE broker account the size is for. Balances are never added together across accounts. Your choice lasts for this ES trade date and expires at the 18:00 ET roll; it is never saved.',
  balance: 'The account balance used for the 1% risk slice. From the broker when connected; otherwise enter it yourself (labelled, expires at the 18:00 ET roll). Never inferred from a CSV.',
  size: 'SUGGESTION only — it assumes the volatility reference (1.25 × ATR, snapped to a tick), not your planned stop, and risk = 1% of the account balance. Confirm before entry; never auto-applied or order-routed.',
}

// The next required action: the FIRST check still waiting for input (session/checkSummary.js, step order), as one
// button that jumps to that input. Display only — which check is incomplete comes from session/check.js.
const MISSING_WORD = { focus: 'focus', stress: 'stress', sleep: 'sleep', vix: 'VIX', atr: 'ATR', atrBaseline: 'ATR baseline' }
const andList = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
export function nextActionOf(check, summary, windowShut = false) {
  const n = summary && summary.next
  if (!n) return null
  const g = (check.gates && check.gates[n.key]) || {}
  const miss = (g.missing || []).map((m) => MISSING_WORD[m] || m)
  // V1.7: with no SW-3 window left today the inputs are offered, not pressed (as the counts already were): the one
  // primary action after the window is the session declaration. Which input is next is unchanged.
  if (n.key === 'readiness') return { key: n.key, label: `Rate ${andList(miss) || 'your readiness'} · Step 1`, primary: !windowShut }
  if (n.key === 'volatility') return { key: n.key, label: `Enter ${andList(miss) || 'the conditions'} · Step 2`, primary: !windowShut }
  if (n.key === 'lossLimit') {
    if ((g.missing || []).includes('counts')) {
      // no SW-3 window left today: counts are optional now (SessionFlow says so) — offered, not pressed
      return windowShut ? { key: n.key, label: 'Enter counts (optional now) · Step 4', primary: false } : { key: n.key, label: 'Enter your trade counts · Step 4', primary: true }
    }
    return { key: n.key, label: 'Resolve the trade counts · Step 4', primary: true }
  }
  return { key: n.key, label: `Go to ${n.label}`, primary: true }
}

const STEP_WORD = { pass: 'passed', fail: 'failed', incomplete: 'not complete', info: '' }

// The chosen ratings in words (session/readinessSummary.js), from the same entries the readiness gate evaluates. Plain
// text, NOT a live region: each select already announces its own change, so this line is read when reached, not
// re-announced. A native select copies every option's text; this line is what makes copied page text unambiguous.
export function ReadinessRatings({ readiness }) {
  const s = readinessSummary(readiness)
  return (
    <p className="sc-ratings" data-testid="readiness-summary">
      <span className="sc-ratings__h">Your ratings:</span>{' '}
      {s.parts.map((p, i) => (
        <span key={p.key}>
          {i ? <span aria-hidden="true">{' · '}</span> : null}
          <span className={p.value == null ? 'sc-ratings__v sc-missing' : 'sc-ratings__v'}>{p.label} {p.value == null ? 'not rated' : <b>{p.value}/10</b>}</span>
        </span>
      ))}
    </p>
  )
}

// Step 3: the volatility reference the size card assumes (V4: never called the trader's stop), and why it differs from the ATR (session/stopBasis.js explains the engine's own
// stop; nothing is recomputed here). No stop width (no usable ATR) -> nothing shown; the size card says why.
export function StopBasisLine({ basis }) {
  if (!basis) return null
  return (
    <div className="sc-note sc-stop-basis" data-testid="stop-basis">
      Volatility reference (not your planned stop): <b>{basis.stopPts} pts</b> — {basis.reason}.
      {basis.riskText ? <> {basis.riskText}.</> : null}
    </div>
  )
}

const money = (x) => (x == null || !Number.isFinite(Number(x)) ? '—' : (x < 0 ? '-$' : '$') + Math.abs(Number(x)).toLocaleString(undefined, Number(x) % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 }))

// the ONE ATR input lives in Step 2; Step 3 only shows it and links to it
export const ATR_INPUT_ID = 'sc-atr-input'
export const ATR_LABEL = 'Current ATR — 5-minute ATR(14), points'
export const ATR_BASELINE_LABEL = 'ATR baseline — 20-session reference'

// Bring a target into view and focus it. 'center' keeps it clear of the phone's fixed bottom navigation and the top
// edge alike; the focus never scrolls again on its own.
// V3: one step is shown at a time. Any way to a target first asks the Session Check to show the step that holds it
// (REVEAL_EVENT, handled in SessionCheckView synchronously), so a jump never lands in a hidden step.
export const REVEAL_EVENT = 'tc:reveal'
export const revealTarget = (id) => { try { document.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: id })) } catch { /* no DOM */ } }
export function goTo(id, focusId = null, block = 'start') {
  revealTarget(focusId || id)
  const el = document.getElementById(id)
  if (!el) return
  // V1.7: a target inside a closed section (the past-session review) opens it first
  const det = el.closest('details')
  if (det && !det.open) det.open = true
  const reduce = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ block, behavior: reduce ? 'auto' : 'smooth' })
  const target = focusId ? document.getElementById(focusId) : el.querySelector('select, input, button')
  target?.focus({ preventScroll: true })
}

// collapsible: the step's heading is a disclosure button (aria-expanded); closed, only `summary` is shown. The body
// stays mounted (hidden), so nothing typed is lost by closing it.
// V3: every step stays mounted (nothing typed is lost); only the active one is shown (CSS: .sc-step--inactive).
// stepKey ties the section to the step list (data-sc-step); lead is the one-line purpose under the heading; nav is the
// Back / Continue bar at the foot of the step.
function Step({ n, id, stepKey, active = true, title, lead = null, status, statusText, children, collapsible = false, open = true, onToggle = null, summary = null, nav = null }) {
  const head = (
    <>
      <span className="sc-step__title">Step {n} · {title}</span>
      {/* the step's state is shown once, in the step list; here only for screen readers (and as the edge colour) */}
      {statusText ? <span className="lab-vh"> — {statusText}</span> : null}
    </>
  )
  return (
    <section className={`panel sc-step sc-step--${status}${active ? ' sc-step--active' : ' sc-step--inactive'}${collapsible ? ' sc-step--collapsible' : ''}${collapsible && !open ? ' sc-step--closed' : ''}`} aria-labelledby={`${id}-h`} id={id} data-sc-step={stepKey}>
      {collapsible ? (
        <h2 className="sc-step__h">
          <button type="button" id={`${id}-h`} className="sc-step__toggle" aria-expanded={open} aria-controls={`${id}-body`} aria-describedby={summary ? `${id}-summary` : undefined} onClick={onToggle}>
            {head}
          </button>
        </h2>
      ) : (
        <h2 id={`${id}-h`} className="sc-step__h" tabIndex={-1}>{head}</h2>
      )}
      {lead ? <p className="sc-step__lead">{lead}</p> : null}
      {collapsible && summary ? <p className="sc-step__summary" id={`${id}-summary`}>{summary}</p> : null}
      {collapsible ? <div id={`${id}-body`} hidden={!open}>{children}</div> : children}
      {nav}
    </section>
  )
}

// ---- V3 building blocks (presentation only) ----

// Mindset: a 1–10 rating as ten radio buttons (one tap on a phone; arrow keys on a keyboard). Nothing is chosen until
// the trader chooses — "not rated" is never a number. The rule shown is the engine's own threshold (config.js).
const SCALE = Array.from({ length: 10 }, (_, i) => i + 1)
export function RatingScale({ k, label, rule, hint, value, onChange, blocking = null }) {
  const id = useId()
  const v = value == null || value === '' ? null : Number(value)
  return (
    <fieldset className={`sc-rate${blocking ? ' sc-rate--blocking' : ''}${v == null ? ' sc-rate--empty' : ''}`} data-testid={`rate-${k}`} aria-describedby={`${id}-${k}-foot`}>
      <legend className="sc-rate__legend">
        <span className="sc-rate__name">{label}</span>
        <span className="sc-rate__rule"> · {rule}</span>
      </legend>
      <div className="sc-rate__opts">
        {SCALE.map((n) => (
          <label key={n} className={`sc-rate__opt${v === n ? ' sc-rate__opt--on' : ''}`}>
            <input type="radio" name={`${id}-${k}`} value={n} checked={v === n} onChange={() => onChange(n)} />
            <span aria-hidden="true">{n}</span>
            <span className="lab-vh">{label} {n}</span>
          </label>
        ))}
      </div>
      <div className="sc-rate__foot" id={`${id}-${k}-foot`}>
        <span className={v == null ? 'sc-missing' : 'sc-rate__val'}>{v == null ? 'Not rated' : `${label} ${v}/10`}</span>
        {blocking ? <span className="sc-rate__block" data-testid={`rate-${k}-blocking`}> — {blocking}</span> : null}
        {v != null ? <button type="button" className="sc-link-btn sc-rate__clear" onClick={() => onChange(null)}>Clear<span className="lab-vh"> {label}</span></button> : null}
        {hint ? <InfoTip text={hint} label={label} /> : null}
      </div>
    </fieldset>
  )
}

// The step list: direct access to every step, each with its state in words. aria-current marks the step shown.
function Stepper({ active, states, onGo, summaryWord = '' }) {
  return (
    <nav className="sc-stepper" aria-label="Session Check steps" data-testid="sc-stepper">
      <ol>
        {STEPS.map((s) => {
          const st = states[s.key]
          const cur = active === s.key
          const word = s.key === 'summary' ? '' : st.word
          const sumWord = s.key === 'summary' ? summaryWord : ''
          return (
            <li key={s.key} className={`sc-stepper__item sc-stepper__item--${st.tone}${cur ? ' sc-stepper__item--current' : ''}`}>
              <button type="button" aria-current={cur ? 'step' : undefined} onClick={() => onGo(s.key)} data-testid={`sc-goto-${s.key}`}>
                <span className="sc-stepper__n" aria-hidden="true">{s.n ? s.n : '✓'}</span>
                <span className="sc-stepper__text">
                  <span className="sc-stepper__full">{s.n ? <span className="lab-vh">Step {s.n}: </span> : null}{s.title}</span>
                  <span className="sc-stepper__short" aria-hidden="true">{s.short}</span>
                  {word ? <span className="sc-stepper__word"><span className="lab-vh"> — </span>{word}</span> : null}
                  {sumWord ? <span className="lab-vh"> — {sumWord}</span> : null}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

// The safety strip: shown above EVERY step and the summary — the window, the counts against the limits, and an active
// restriction. Read from the same state the checks use; it decides nothing. Not a live region (the overall status is).
// own: the trader's own entries ({ trades, losses }) — shown when the check does not hold a pair yet (one count entered)
function SessionStrip({ headline = null, check, windowView, windowGate, discipline, ca, limits, onGo, own = null }) {
  const tone = windowGate ? (windowGate.pass ? 'pass' : windowTone(windowGate.status)) : 'incomplete'
  const winText = windowView ? `${windowView.headline}${windowView.countdown ? ` · ${windowView.countdown}` : ''}` : windowGate ? windowGate.detail : 'not known'
  const latched = Boolean(ca && ca.latch)
  const d = discipline
  const part = (v, max) => (v == null ? <span className="sc-missing">not entered</span> : <b>{v} of {max}</b>)
  const tv = d && d.trades != null ? d.trades : own ? own.trades : null
  const lv = d && d.losses != null ? d.losses : own ? own.losses : null
  const leftT = tv != null && tv < limits.maxTrades ? limits.maxTrades - tv : null
  const leftL = lv != null && lv < limits.maxLosses ? limits.maxLosses - lv : null
  const close = (leftT === 1 || leftL === 1) && Boolean(d) && (d.phase === 'trading' || d.phase === 'not-started')
  const counts = tv != null || lv != null
    ? <>Trades {part(tv, limits.maxTrades)} · Losing {part(lv, limits.maxLosses)}{close ? <b className="sc-strip__close" data-testid="sc-strip-close"> · {leftL === 1 ? '1 losing trade' : '1 trade'} left before the limit</b> : null}</>
    : <>Limits {limits.maxTrades} trades · {limits.maxLosses} losing — <span className="sc-missing">counts not entered</span></>
  const attention = d && (d.phase === 'conflict' || d.phase === 'invalid')
  const overall = headline || (CHECK_STATE_TEXT[check.state] || CHECK_STATE_TEXT.incomplete).value
  return (
    <div className="sc-strip" role="group" aria-label="Session status at a glance" data-testid="sc-strip">
      <span className={`sc-strip__item sc-strip__item--${check.state === 'complete' ? 'pass' : check.state === 'failed' && !headline ? 'fail' : 'incomplete'}`}><span className="sc-strip__k">Status</span> {overall}</span>
      <span className={`sc-strip__item sc-strip__item--${tone}`} data-testid="sc-strip-window"><span className="sc-strip__k">Window</span> {winText}{tone === 'wait' ? <span className="lab-vh"> — not open yet; no trade until it opens</span> : null}</span>
      <span className={`sc-strip__item sc-strip__item--${d && d.phase === 'limit' ? 'fail' : attention || close ? 'incomplete' : 'plain'}`} data-testid="sc-strip-counts">{counts}</span>
      {/* an active restriction / reached limit is NOT here: RestrictionAlert leads the whole check (see below) */}
      {latched || (d && d.phase === 'limit') ? null : attention ? (
        <button type="button" className="sc-strip__warn" onClick={() => onGo('discipline')}>Counts need attention — see Discipline</button>
      ) : null}
    </div>
  )
}

// 2026-11-14 (restriction-visibility gate): an ACTIVE restriction / reached limit leads the whole check — first thing under
// the header, on every step, above "How this check works" and the post-session import line. Measured: inside the strip
// (below the step list) it fell out of the first screen at 320 px and at 390 px with 200 % text. Same words, same
// target (the limit in Discipline) and same state as before; only its place moved. It decides nothing.
function RestrictionAlert({ discipline: d, ca, onGo }) {
  const latched = Boolean(ca && ca.latch)
  if (latched) {
    return (
      <button type="button" className="sc-strip__alert sc-restrict-top" data-testid="sc-strip-restriction" onClick={() => onGo('discipline', 'ca-limit-h')}>
        Restriction {STATE_LABEL[ca.restriction && ca.restriction.state] || 'ACTIVE'} — no more trades until the 18:00 ET roll
      </button>
    )
  }
  if (d && d.phase === 'limit') return <button type="button" className="sc-strip__alert sc-restrict-top" data-testid="sc-strip-restriction" onClick={() => onGo('discipline')}>Limit reached — no more trades until the 18:00 ET roll</button>
  return null
}

// Back / Continue at the foot of a step. Continue never decides anything: it only shows the next step.
function StepNav({ step, onGo, nextLabel = null, sizeOpen = false }) {
  const prev = step === 'mindset' ? null : prevStepKey(step)
  const next = step === 'summary' ? null : nextStepKey(step)
  const nextTitle = next ? stepByKey(next).title : ''
  const label = nextLabel || (step === 'size' ? (sizeOpen ? `Continue to ${nextTitle}` : `Skip sizing — go to ${nextTitle}`) : `Continue to ${nextTitle}`)
  return (
    <div className="sc-stepnav" data-testid={`sc-nav-${step}`}>
      {prev ? <button type="button" className="sc-stepnav__back" onClick={() => onGo(prev)}><span aria-hidden="true">← </span>Back<span className="lab-vh"> to {stepByKey(prev).title}</span></button> : <span />}
      {next ? <button type="button" className="sc-stepnav__next" onClick={() => onGo(next, null, 'continue')}>{label}<span aria-hidden="true"> →</span></button> : null}
    </div>
  )
}

const ROW_TONE_WORD = { pass: 'Passed', fail: 'Failed', incomplete: 'Not complete', wait: 'Not open yet', info: 'Optional' }
// The end-of-check summary: the existing check states only (session/check.js, the engine's gates, the window status,
// the restriction). It is not a second readiness engine, and it is not a session declaration.
function FinalSummary({ headline = null, check, result, summary, ratings, vix, atrReady, reads, e, windowView, discipline, ca, limits, sizeState, onGo, onOpenLab, declareState, active, own = null }) {
  const g = check.gates
  const blockers = readinessBlockers(result.gates.readiness)
  const win = result.gates.window
  const winTone = win.pass ? 'pass' : windowTone(win.status)
  const vixWhat = vix.bucket ? `${vix.bucket} — ${vix.source === 'feed' ? 'the previous close, confirmed by you' : vix.source === 'user' ? 'self-reported' : 'set'}` : 'not set'
  const atrWhat = atrReady ? `ATR state ${reads.atrState} (ATR ${e.val('atr')} pts vs baseline ${e.val('atrBaseline')} pts, entered by you)` : 'ATR state not classified — ATR and baseline needed'
  const d = discipline
  const restr = ca && ca.latch ? (STATE_LABEL[ca.restriction && ca.restriction.state] || 'ACTIVE') : null
  const cnt = (v, max, unit) => (v == null ? `${unit} not entered` : `${v} of ${max} ${unit}`)
  const tv = d && d.trades != null ? d.trades : own ? own.trades : null
  const lv = d && d.losses != null ? d.losses : own ? own.losses : null
  const countsWhat = tv != null || lv != null
    ? `${cnt(tv, limits.maxTrades, 'trades')} · ${cnt(lv, limits.maxLosses, 'losing')} — ${tv == null || lv == null ? `${d && d.source === 'broker' ? 'from your broker' : 'self-reported by you'} — the other count is not entered yet` : COUNT_SOURCE_TEXT[d && d.source] || 'source not known'}`
    : `Not entered — limits ${limits.maxTrades} trades · ${limits.maxLosses} losing trades`
  const acts = outstandingActions({ check, result, windowStatus: win.status, restrictionActive: Boolean(ca && ca.latch) })
  const t = headline ? { value: headline } : (CHECK_STATE_TEXT[check.state] || CHECK_STATE_TEXT.incomplete)
  const rows = [
    { step: 'mindset', name: 'Mindset', tone: g.readiness.state, lines: [ratings, blockers.length ? `Blocking: ${blockers.map((b) => b.text).join('; ')}. Worst-of — the other ratings cannot offset it.` : null] },
    { step: 'conditions', name: 'Market conditions', tone: g.volatility.state, lines: [`VIX ${vixWhat}`, atrWhat] },
    { step: 'size', name: 'Risk & size', tone: 'info', lines: [sizeState] },
    { step: 'discipline', name: 'Trading window', tone: winTone, lines: [windowView ? `${windowView.headline}${windowView.countdown ? ` · ${windowView.countdown}` : ''}` : win.detail, winTone === 'wait' ? 'Not open yet — the check stays NO-GO until it opens; nothing you entered caused this.' : null] },
    { step: 'discipline', name: 'Discipline', tone: g.lossLimit.state, lines: [countsWhat, restr ? `Restriction ${restr} — no more trades until the 18:00 ET roll.` : null, ca && ca.restriction && ca.restriction.correction ? 'Correction on record — the restriction stays in force.' : null] },
  ]
  return (
    <section className={`panel sc-step sc-final${active ? ' sc-step--active' : ' sc-step--inactive'}`} id="sc-final" aria-labelledby="sc-final-h" data-sc-step="summary" data-testid="sc-final">
      <h2 id="sc-final-h" className="sc-step__h" tabIndex={-1}>Summary</h2>
      <p className="sc-step__lead">Where this session&apos;s check stands. Advisory only — a complete check is not permission or a recommendation to trade.</p>
      <div className={`sc-final__overall sc-final__overall--${check.state}`} data-testid="sc-final-overall">
        <b>{t.value}</b>{summary.line ? <span> · {summary.line}</span> : null}
        {summary.failedNames.length ? <span className="sc-final__failed"> — Failed: {summary.failedNames.join(', ')}</span> : null}
      </div>
      <ul className="sc-final__rows">
        {rows.map((r) => (
          <li key={r.name} className={`sc-final__row sc-final__row--${r.tone}`}>
            <span className="sc-final__icon" aria-hidden="true"><StateIcon state={r.tone === 'wait' ? 'incomplete' : r.tone} size={16} /></span>
            <div className="sc-final__body">
              <p className="sc-final__name"><b>{r.name}</b> <span className="sc-final__word">{ROW_TONE_WORD[r.tone]}</span></p>
              {r.lines.filter(Boolean).map((x, i) => <p key={i} className="sc-final__line">{x}</p>)}
            </div>
            <button type="button" className="sc-link-btn sc-final__edit" onClick={() => onGo(r.step)}>{r.step === 'size' ? 'Open' : 'Review'}<span className="lab-vh"> {r.name}</span></button>
          </li>
        ))}
      </ul>
      <h3 className="sc-final__h">Outstanding</h3>
      {acts.length ? (
        <ul className="sc-final__acts" data-testid="sc-final-actions">
          {acts.map((a, i) => (
            <li key={i} className={`sc-final__act sc-final__act--${a.kind}`}>
              <span>{a.text}</span>{' '}
              <button type="button" className="sc-link-btn" onClick={() => onGo(a.step)}>Go to {stepByKey(a.step).title}</button>
            </li>
          ))}
        </ul>
      ) : <p className="sc-final__none" data-testid="sc-final-actions">Nothing outstanding — every check passed for this session. Your trading decisions remain yours.</p>}
      <h3 className="sc-final__h">After the session</h3>
      <p className="sc-final__after">
        This check is not a session declaration. When you are done for the day:{' '}
        {onOpenLab ? <><button type="button" id="sc-final-import-btn" className="sc-link-btn" onClick={() => onOpenLab('sc-final-import-btn')}>import and review your Performance CSV</button>, then </> : null}
        <button type="button" className="sc-link-btn" onClick={() => onGo('discipline', 'sc-declare-start')}>go to the session declaration</button> (Discipline · After trading)
        {declareState ? <> (now: {declareState})</> : null}.
      </p>
      <p className="sc-final__advisory">{ADVISORY_LINE}</p>
    </section>
  )
}

const ET_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
const etTime = (ms) => (ms == null ? null : ET_TIME.format(new Date(ms)).toLowerCase() + ' ET')
// 'YYYY-MM-DD' -> 'Fri Oct 16, 2026' (a calendar date, no time zone involved)
export const closeDay = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '')

const KIND_TEXT = {
  regular: 'Close',
  'early-close': 'Close (early-close day: regular hours ended early)',
  'holiday-gth': 'Holiday-session value (regular hours closed; overnight session to 11:30 am ET)',
}
const VIX_CHIP = {
  latest: ['ok', 'Previous close'], 'not-updated': ['warn', 'Not updated'], early: ['muted', 'Next session’s close'], invalid: ['bad', 'Unreadable'],
  mismatch: ['bad', 'Calendar mismatch'], unverifiable: ['warn', 'Reference unknown'],
  unavailable: ['bad', 'Unavailable'], checking: ['muted', 'Checking…'], off: ['muted', 'Feed off'],
}
const UNAVAILABLE_WHY = {
  'rate-limited': 'the source asked us to slow down (rate limited)',
  'source-error': 'the source did not answer correctly',
  'bad-response': 'the answer could not be read',
  network: 'the request did not get through (offline or blocked)',
  off: 'the feed is not set up in this build',
}

// The VIX reading for this trade date: Cboe's daily close, judged by vixStatus.js. Never a live quote, never a
// previous session's reading shown in place of a missing one. The bucket counts only once confirmed (feed) or chosen
// (self-reported) for this session.
function VixCard({ vix, vixFeed }) {
  const r = vix.reading || { status: 'off' }
  const status = r.status
  let [tone, chip] = VIX_CHIP[status] || VIX_CHIP.off
  // a holiday-session value is not a regular close: the chip and the button never call it one
  const holiday = r.kind === 'holiday-gth'
  if (status === 'latest' && holiday) chip = 'Previous value (holiday session)'
  const noun = holiday ? 'value' : 'close'
  const showValue = ['latest', 'not-updated', 'early', 'mismatch', 'unverifiable'].includes(status)
  const busy = status === 'checking'
  const last = vixFeed && vixFeed.lastCheck
  // "Use this close" disappears once used: keep keyboard focus on the line that now says what is used
  const usedRef = useRef(null)
  const confirmed = useRef(false)
  useEffect(() => {
    if (confirmed.current && vix.source === 'feed') { confirmed.current = false; usedRef.current?.focus() }
  }, [vix.source])
  const used = vix.source === 'feed'
    ? <>Used for this session: <b>{vix.bucket}</b> — the {vix.confirmedClose ? `${closeDay(vix.confirmedClose.closeDate)} ${vix.confirmedClose.kind === 'holiday-gth' ? 'holiday-session value' : 'close'} (VIX ${vix.confirmedClose.value})` : 'previous close'}, confirmed by you for trade date {closeDay(vix.tradeDate)}.</>
    : vix.source === 'user'
      ? <>Used for this session: <b>{vix.bucket}</b> — <b>self-reported</b> by you for trade date {closeDay(vix.tradeDate)}; not from the feed.</>
      : <>Not set for this session — the Conditions check stays <b>incomplete</b> until you confirm the close or choose a bucket.</>
  return (
    <div className={`vix-card vix-card--${vix.source === 'user' && tone === 'bad' ? 'muted' : tone}`}>
      <div className="vix-card__top">
        {showValue ? <span className="vix-card__value">VIX {r.value}</span> : <span className="vix-card__value vix-card__value--none">VIX —</span>}
        {showValue && vix.readingBucket ? <span className="vix-card__bucket">{vix.readingBucket}</span> : null}
        <span className={`vix-chip vix-chip--${tone}`}>{chip}</span>
      </div>
      {showValue ? (
        <dl className="vix-card__times">
          <dt>Observation</dt><dd>{KIND_TEXT[r.kind] || 'Daily value'} of <b>{closeDay(r.closeDate)}</b> · Cboe daily VIX history</dd>
          <dt>Published</dt><dd>time not provided by the feed (Cboe usually updates the file in the evening, about 9 pm ET)</dd>
          <dt>Fetched</dt><dd>{r.fetchedAtMs != null ? `source read by Scalpers Corner at ${etTime(r.fetchedAtMs)}${r.fetchedAtMs > Date.now() + 5 * 60000 ? ' (later than this device’s clock — check the device time)' : ''}` : 'fetch time not provided'}</dd>
          <dt>Reference</dt><dd>{r.expected ? <>trade date {closeDay(vix.today)} uses the {closeDay(r.expected)} value</> : 'not determinable for this trade date'}</dd>
        </dl>
      ) : <div className="vix-card__meta">Cboe daily VIX history</div>}
      <p className="vix-card__why">
        {status === 'latest' ? <>This is the reference value for trade date {closeDay(vix.today)}: the last daily VIX value before it began — not a live quote. VIX can move a lot intraday.</>
          : status === 'not-updated' ? <>This trade date ({closeDay(vix.today)}) needs the close of <b>{closeDay(r.expected)}</b>; the source still ends at {closeDay(r.closeDate)}{r.behind > 1 ? ` (${r.behind} sessions behind)` : ''}. Cboe usually publishes a close in the evening (about 9 pm ET), so from the 18:00 ET roll until then no reference value is available; after a no-session holiday there is no new close. It cannot be used — choose the bucket yourself if you know it (self-reported), or press Refresh after about 9:15 pm ET.</>
            : status === 'early' ? <>This is the close of trade date {closeDay(vix.today)} itself — it applies to the next trade date, from the 18:00 ET roll. This session needs the close of <b>{closeDay(r.expected)}</b>; choose the bucket yourself if you need it now.</>
            : status === 'mismatch' ? <>The source has a value for {closeDay(r.closeDate)}, which the app&apos;s market calendar says has no VIX session — the calendar may be wrong, so this reading is not used. Choose the bucket yourself.</>
            : status === 'unverifiable' ? <>The app&apos;s Cboe market calendar does not cover trade date {closeDay(vix.today)} yet, so which close applies cannot be checked — the reading is shown but not used. Choose the bucket yourself.</>
            : status === 'invalid' ? <>The feed answered, but the reading {r.reason === 'value' ? 'is not a believable VIX value' : r.reason === 'future' ? 'is dated after this trade date began' : 'has no readable date'} — it is not shown or used.</>
              : status === 'unavailable' ? <>No VIX reading: {UNAVAILABLE_WHY[r.reason] || UNAVAILABLE_WHY.network}. Nothing older is shown in its place.</>
                : status === 'checking' ? <>Asking the source…</>
                  : <>The VIX feed is off in this build — choose the bucket yourself.</>}
      </p>
      <div className="vix-card__used" ref={usedRef} tabIndex={-1}>{used}</div>
      <div className="vix-card__actions">
        {vix.source !== 'feed' && vix.feedBucket ? <button type="button" className="vix-feed__btn vix-feed__btn--go" onClick={() => { confirmed.current = true; vix.confirmFeed() }}>Use this {noun} ({vix.feedBucket}) for this session</button> : null}
        {vixFeed && status !== 'off' ? <button type="button" className="vix-feed__btn" onClick={() => { if (!busy) vixFeed.refresh() }} aria-disabled={busy}>{busy ? 'Checking…' : 'Refresh'}</button> : null}
      </div>
      <div className="vix-card__check" role="status" aria-live="polite">
        {last && !busy ? (last.ok
          ? (last.changed ? `Checked at ${etTime(last.atMs)}: reading updated.` : `Checked at ${etTime(last.atMs)}: no newer close yet (the source is re-read at most once an hour).`)
          : `Checked at ${etTime(last.atMs)}: the VIX source could not be read — no reading.`) : ''}
      </div>
    </div>
  )
}

// The session window (policy SW-3): ONE status — opens at / open now / closed for today / market closed / unavailable —
// built from the window check itself (session/windowStatus.js), so the words, the countdown and the check agree.
// Only "Session window: <headline>" is a live region (it changes at a state change, not every minute with the countdown).
function SessionWindow({ w }) {
  return (
    <div className={`sc-win sc-win--${w.state}`}>
      <p className="sc-win__head"><span aria-live="polite" aria-atomic="true">Session window: <b>{w.headline}</b></span>{w.countdown ? <span className="sc-win__count"> · {w.countdown}</span> : null}</p>
      <p className="sc-win__detail">{w.detail} <InfoTip label="Session window" text={HINTS.window} /></p>
    </div>
  )
}

// Step 3's one-line state while closed. Only what is actually known: a typed balance with its entry time, an explicit
// $0, an expired entry, the broker's value (with STALE) — never a value or a time that was not entered.
export function balanceSummary(sizing, e, typedBalanceNotUsed = null, refused = false) {
  const typed = e.val('balance')
  const at = e.enteredAt ? e.enteredAt('balance') : null
  const atText = at != null ? ` · entered at ${etTime(at)}` : ''
  if (typed != null && !typedBalanceNotUsed) {
    if (Number(typed) === 0) return `You entered $0${at != null ? ` at ${etTime(at)}` : ''} — size suggestion unavailable.`
    return `Manual balance: ${money(typed)}${atText} · not broker verified.`
  }
  if (sizing && sizing.source === 'live' && sizing.balance != null) {
    const unused = typed != null && typedBalanceNotUsed ? ` Your typed ${money(typed)} is not used (it was entered for another account).` : ''
    return `Broker balance: ${money(sizing.balance)}${sizing.account ? ` · ${sizing.account.name}` : ''}${sizing.status === 'stale' ? ` · STALE (${fmtAge(sizing.ageMs)} old) — not current` : ''}.${unused}`
  }
  if (typed == null && refused) return 'Balance not used — the text typed was refused; no balance is entered.'
  if (typed == null && e.expiredFrom('balance')) return 'Balance expired — confirm a current value to calculate sizing.'
  if (sizing && sizing.status === 'invalid' && sizing.source === 'live') return `Broker balance not usable — ${sizing.reason}.`
  if (sizing && sizing.status === 'suspended' && sizing.accountProblem && sizing.accountProblem !== 'no-account') return `${sizing.reason.charAt(0).toUpperCase()}${sizing.reason.slice(1)}.`
  return 'No balance entered — size suggestion unavailable.'
}

// D3: a value the trader confirmed on an earlier trade date, OFFERED (dated) — never used until tapped. Too old: shown,
// not offered.
function Suggestion({ s, what, show, onUse }) {
  if (!s) return null
  const day = closeDay(s.tradeDate)
  return s.tooOld ? (
    <div className="sc-suggest sc-suggest--old" data-testid={`sc-suggest-${what.replace(/\W+/g, '-')}`}>Your last {what} ({show(s.value)}, {day}) is too old to suggest — enter today&apos;s.</div>
  ) : (
    <div className="sc-suggest" data-testid={`sc-suggest-${what.replace(/\W+/g, '-')}`}>
      Last {what} you entered: <b>{show(s.value)}</b> on {day}.{' '}
      <button type="button" className="sc-link-btn" onClick={() => onUse(s.value)}>Use {show(s.value)} for today</button>
      <span className="sc-note"> Only if it is still right — it is not a broker reading.</span>
    </div>
  )
}

// e: { val(key), enter(key, value), expiredFrom(key), enteredAt(key) } — session-scoped entries held by App.
// the headroom against the frozen limits, at the decision point (display only: the same counts the meters below show)
// V1.7: the owner's most recent discipline note, shown while preparing the next session — the owner's own words,
// never a rule the cockpit checks or enforces
const PLAN_WORD = { yes: 'Yes', partly: 'Partly', no: 'No' }
function LastLesson({ notes }) {
  const n = lastNoteBefore(notes, null)
  if (!n || (!n.text && !n.plan)) return null
  return (
    <p className="sc-lesson" data-testid="sc-last-note">
      <span className="sc-lesson__k">Your last note · {fmtTradeDate(n.day)} · {n.account}</span>{' '}
      {n.plan ? <>Plan followed: {PLAN_WORD[n.plan]}. </> : null}{n.text ? <q>{n.text.length > 180 ? `${n.text.slice(0, 179)}…` : n.text}</q> : null}
      <span className="sc-lesson__src"> Your words — not a rule this check uses.</span>
    </p>
  )
}

// V1.9: the owner's commitment for THIS session (discipline/select.js commitmentsForSession) — the owner's own words,
// shown while preparing; never a gate, never a condition this check reads, never a size or a verdict input
function CommitmentCard({ commitments, onOpen = null }) {
  if (!commitments || !commitments.length) return null
  return (
    <div className="sc-commit" data-testid="sc-commitment" role="group" aria-labelledby="sc-commit-h">
      <p className="sc-lesson sc-commit__p">
        <b className="sc-lesson__k sc-commit__k" id="sc-commit-h">Your commitment for this session</b>{' '}
        {commitments.map((c) => <span key={c.id} className="sc-commit__one"><q>{c.text}</q> <span className="sc-lesson__src">({SCOPE_WORD(c)} · {TARGET_WORD(c)})</span> </span>)}
        <span className="sc-lesson__src">Your words — not a rule this check uses or enforces.</span>
        {onOpen ? <> <button type="button" className="sc-link-btn" onClick={onOpen}>View or edit</button></> : null}
      </p>
    </div>
  )
}

// V1.7: the past session from the CSV, after the steps and closed by default — review only, never part of the check
function pastLine(a, tradeDate) {
  const r = a.today || a.previous
  const day = a.today ? tradeDate : a.prevTradeDate
  if (!r) return null
  const g = r.grossCents == null || !r.csvTrades || r.accounts > 1 ? null : fmtCents(r.grossCents) // never a gross added across labels
  return `${fmtTradeDate(day)}: ${r.csvTrades} reconstructed round trip${r.csvTrades === 1 ? '' : 's'}${r.accounts > 1 ? ` across ${r.accounts} account labels` : ''}${g ? ` · ${g} before fees` : ''}`
}

function LimitsLine({ d }) {
  const cc = commandCenter({ d, limits: config.gates.lossLimit, riskPct: 0 })
  // 2026-11-13 acceptance: the limits themselves are always stated, not only after counts exist
  const part = (c, unit) => c.used == null ? `${unit} — limit ${c.max}, count not entered` : `${unit} ${c.used} of ${c.max}${c.used >= c.max ? ' · limit reached' : ''}`
  return <p className="sc-limits" data-testid="sc-limits">Limits today: {part(cc.trades, 'trades')} · {part(cc.losses, 'losing trades')}</p>
}

export default function SessionCheckView({
  check, result, ctx, set, risk = null, e, tradeDate, windowView = null, reads, atrReady, vix, vixFeed, counts, sizing, sizingAccounts = [], typedBalanceNotUsed = null,
  onLogTrade, logStatus, journalCount, discipline = null, afterSession = null, recordCounts = null, onOpenLab = null, onOpenImport = null,
  sessionMgmt = null, dayNotes = null, commitments = null, onOpenCommitments = null, countAssist = null, stepStoreKey = null,
  guardRules = null, // Discipline Guard V1: the optional, advisory personal rules (never a session check)
}) {
  const ca = countAssist
  const coverage = coverageStatus(tradeDate)
  const sizedRoot = sizingSupported(ctx.instrument) // V3.2: ES / MES get the size suggestion; every other contract, dollar risk only
  // the import links go straight to the importer when the shell offers that (onOpenImport), else to the Review
  const importCsv = onOpenImport || onOpenLab
  // V3: the step shown. Opens on the step last shown in this tab for this trade date, else the first step still
  // waiting for input, else the summary. Every step stays mounted, so nothing entered depends on which is shown.
  const [active, setActive] = useState(() => readSavedStep(tradeDate, stepStoreKey) || initialStep(check))
  const activeRef = useRef(active)
  activeRef.current = active
  const dateRef = useRef(tradeDate)
  useEffect(() => {
    if (dateRef.current === tradeDate) return
    dateRef.current = tradeDate
    setActive(readSavedStep(tradeDate, stepStoreKey) || initialStep(check)) // a new trade date (18:00 ET roll) starts its own check
  }, [tradeDate]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { saveStep(tradeDate, active, stepStoreKey) }, [tradeDate, active, stepStoreKey])
  // show the step that holds an element (synchronously, so the caller's focus lands on a visible element)
  const revealEl = (el) => {
    const host = el && el.closest ? el.closest('[data-sc-step]') : null
    const k = host ? host.dataset.scStep : null
    if (k && k !== activeRef.current) { flushSync(() => setActive(k)); activeRef.current = k }
  }
  useEffect(() => {
    const on = (ev) => revealEl(document.getElementById(ev.detail))
    document.addEventListener(REVEAL_EVENT, on)
    return () => document.removeEventListener(REVEAL_EVENT, on)
  }, [])
  // a step change from the step list, Back / Continue or the summary: show it, put focus on its heading (or a target)
  // Review V2 (V3 finding 2): today's CSV round trips still to check against the counts (display only; the offer decides)
  const csvTodo = (() => {
    const o = ca && ca.offer
    // tradesSeen counts a position still open at the end of the file as a trade taken (Step 4's own definition)
    return csvCountsOpen(o) ? `${o.tradesSeen} trade${o.tradesSeen === 1 ? '' : 's'}` : null
  })()
  // via: 'continue' only from the Continue button. Risk & size reached by Continue is OFFERED closed (with "Skip sizing");
  // reached any other way — the step list, Back, a link — it opens (review V3.1 M1: never inferred from the step shown)
  const goStep = (k, focusId = null, via = null) => {
    if (k === 'size' && via !== 'continue') setSizeOpen(true)
    flushSync(() => setActive(k)); activeRef.current = k
    const s = stepByKey(k)
    const reduce = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // a11y review H1: the page height changes as the step swaps, which cancelled a smooth scroll started in the same
    // task (the strip ended above the viewport). Jump first, then animate on the next frame. With a target (focusId) the
    // target itself is brought into view (H2); otherwise the top of the step column (where-line + safety strip).
    setTimeout(() => {
      const target = (focusId && document.getElementById(focusId)) || document.getElementById(`${s.id}-h`)
      if (focusId && target && target.tagName === 'DETAILS' && !target.open) target.open = true
      const into = focusId && target ? target : document.getElementById('sc-top')
      target?.focus?.({ preventScroll: true })
      const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f) => setTimeout(f, 16)
      raf(() => into?.scrollIntoView?.({ block: focusId ? 'center' : 'start', behavior: reduce ? 'auto' : 'smooth' }))
    }, 0)
  }
  // 2026-11-13: the count fields show the trader's OWN entry (never the latch floor — see App sessionEntries.typed); the
  // floor in force is said beside them
  const typedVal = (k) => (e.typed ? e.typed(k) : e.val(k))
  const floorOf = (k) => (ca && ca.latch && Number.isInteger(ca.latch[k]) && (typedVal(k) == null || Number(typedVal(k)) < ca.latch[k]) ? ca.latch[k] : null)
  // the corrected counts (a correction on record) or today's counts when they are possible — never an impossible pair
  const liveForDeclaration = !discipline ? null
    : ca && ca.restriction && ca.restriction.correction ? { ...ca.restriction.correction.corrected, corrected: true }
      : ca && ca.integrity && !ca.integrity.valid ? null : { trades: discipline.trades, losses: discipline.losses }
  const correctionRef = useRef(null)
  // the way to correct counts: the correction form while a limit is latched, else the count editor
  const goCorrect = () => {
    if (ca && ca.latch && correctionRef.current) {
      const det = correctionRef.current.closest('details')
      if (det && !det.open) det.open = true
      setTimeout(() => { const input = det ? det.querySelector('input') : null; input?.focus(); det?.scrollIntoView({ block: 'center' }) }, 0)
      return
    }
    goCounts()
  }
  // Session Management V1: the command center (top) and the end-of-session declaration (Step 4). Review only — the
  // loss-limit check below is computed exactly as before; a declaration never feeds a count back into it.
  // see the After trading line below: buttons (no dot separators between them) once the window is shut
  // (the CSV-count cue is ATTENTION only then too: during the session the status strip carries that signal)
  const afterShut = Boolean(afterSession && afterSession.windowShut)
  const afterBtn = afterShut ? 'lab-btn' : 'sc-link-btn'
  const afterSep = afterShut ? ' ' : ' · '
  const sm = sessionMgmt
  // from the command center: open Step 4's count editor and put the cursor in the first count
  const goCounts = () => {
    const det = document.querySelector('#sc-discipline details.sflow__edit')
    if (det && !det.open) det.open = true
    setTimeout(() => { const input = det ? det.querySelector('input') : null; goTo('sc-discipline', input && input.id ? input.id : null) }, 0)
  }
  const declaration = sm ? (
    <div className="sc-declare" id="sc-declare" role="region" aria-label="Session declaration — after trading">
      {/* V3.2 (WebKit journey): the region is never focusable — a focusable ANCESTOR of "Declare this session" spent WebKit's
          first tap on itself (as in FlatCheckGroup / JournalSync). The way here focuses the "After trading" line beside it. */}
      {/* V3.1: an AFTER-trading activity, placed after the counts — not something to complete before a trade */}
      <p className="sc-declare__after" id="sc-declare-start" tabIndex={-1} data-testid="sc-declare-after"><span className="sc-after-import__k">After trading</span> · Not part of the pre-trade check — declare the session when you are done for the day.</p>
      {/* V1.7: outlined while the session can still trade; the one primary once the window is shut or a limit is hit */}
      <SessionDeclaration emphasize={Boolean(afterSession && afterSession.windowShut) || Boolean(discipline && discipline.hit)} tradeDate={tradeDate} session={sm.session} journal={sm.journalToday} csvRow={sm.csvToday} csvSource={sm.csvSource || null}
        live={liveForDeclaration}
        onConfirm={sm.onConfirm ? (v, x, rev) => sm.onConfirm(tradeDate, v, x, rev) : null} onReopen={sm.onReopen ? (rev) => sm.onReopen(tradeDate, rev) : null}
        idPrefix="scd" intro="When you are done for this trade date, declare it: how many trades you took and how many lost, across every account. Only your confirmation makes a session complete — this never changes the counts above or any check." />
      {sm.prev ? (
        <details className="sc-declare__prev">
          <summary>Previous session · {fmtTradeDate(sm.prev.date)} · {STATUS_TEXT[sm.prev.status] || sm.prev.status}</summary>
          {/* V1.7: correcting a past session is offered, never a second solid action beside today's */}
          <SessionDeclaration emphasize={false} tradeDate={sm.prev.date} session={sm.prev.session} journal={sm.prev.journal} csvRow={sm.prevCsv} csvSource={sm.csvSource || null}
            onConfirm={sm.onConfirm ? (v, x, rev) => sm.onConfirm(sm.prev.date, v, x, rev) : null} onReopen={sm.onReopen ? (rev) => sm.onReopen(sm.prev.date, rev) : null} idPrefix="scp" />
        </details>
      ) : null}
    </div>
  ) : null
  const word = (s) => s.text || STEP_WORD[s.state]
  // after the SW-3 window is over for today (closed, or no window today) the CSV review leads the page
  // V1.7: the CSV review of a past session is a closed section after the steps (no longer on top after the window):
  // the current check comes first on every screen; opening the review is one tap
  const pastAvailable = Boolean(afterSession && (afterSession.today || afterSession.previous))
  const [pastOpen, setPastOpen] = useState(false)
  const [guardOpen, setGuardOpen] = useState(false) // Discipline Guard V1: the optional rules are rendered only once opened
  const summary = checkSummary(check)
  // V3: the step list's words, and the summary's failed names — a window that has not opened yet is named as such (the
  // check still fails: NO-GO until it opens). Display only.
  const toneBase = stepStates(check, result.gates.window.status)
  // Daily Trading Workflow V1: saved trade plans are named in Step 3's state (sizing stays optional; a plan is not a trade)
  const nPlans = risk && risk.todayPlans ? risk.todayPlans.length : 0
  // Workflow Polish V1.1: Step 3's state names the manual planned-stop risk and the optional ATR-based suggestion APART —
  // "unavailable" is said of the suggestion only, never of the calculator (display only; no figure is computed here)
  const sugAvailable = Boolean(check.steps.size && check.steps.size.available)
  const stepTone = { ...toneBase, size: { ...toneBase.size, word: sizeStepWord({ root: ctx.instrument, stop: risk ? risk.stop : null, qty: risk ? risk.qty : null, unit: risk ? risk.unit : 'points', available: sugAvailable, nPlans }) } }
  const winBefore = !result.gates.window.pass && windowTone(result.gates.window.status) === 'wait'
  const summaryView = winBefore ? { ...summary, failedNames: summary.failedNames.map((n) => (n === 'Session window' ? 'Session window (not open yet)' : n)) } : summary
  // the ONLY failed check is a window that has not opened: say "not open yet" (amber), not a red "Check failed" the
  // trader did not cause. The state is unchanged (failed = NO-GO until it opens) and the failed line still names it.
  const waitOnly = winBefore && summary.failedNames.length === 1
  const headline = waitOnly ? 'Window not open yet — NO-GO until it opens' : null
  const next = nextActionOf(check, summary, Boolean(afterSession && afterSession.windowShut))
  // V3 Mindset: which rating fails readiness, from the engine's own reason (never re-evaluated)
  const readyBlockers = readinessBlockers(result.gates.readiness)
  const blockOf = (k) => { const b = readyBlockers.find((x) => x.key === k); return b ? 'this fails readiness' : null }
  const expiredReadiness = ['focus', 'stress', 'sleep'].map(e.expiredFrom).find(Boolean)
  const expiredConditions = ['vix', 'atr', 'atrBaseline'].map(e.expiredFrom).find(Boolean)
  // Step 3 is optional: closed by default (this tab only, never saved); every way to it opens it first
  const [sizeOpen, setSizeOpen] = useState(false)
  const [balanceRefused, setBalanceRefused] = useState(false) // typed balance text refused at the field (closed summary)
  // Workflow Polish V1.1: the optional ATR-based suggestion is its own disclosure. It OPENS whenever a size becomes
  // available (so a new size and its evaluation-account note are seen), and it is NEVER closed by the app — only by the
  // trader (closing it under a focused field would drop focus to <body>: a11y review H1). The ATR link opens it first.
  const [sugOpen, setSugOpen] = useState(sugAvailable)
  const sugWas = useRef(sugAvailable)
  useEffect(() => { if (sugAvailable && !sugWas.current) setSugOpen(true); sugWas.current = sugAvailable }, [sugAvailable])
  // already open: go now; closed: open it, then go once the body is shown (focus cannot land in a hidden element)
  const openSize = (then) => { if (sizeOpen) { then(); return } setSizeOpen(true); setTimeout(then, 0) }
  // Step 3 -> Step 2's ATR field, and a way straight back (shown in Step 2 until used or Step 3 is reached again)
  const [backToSize, setBackToSize] = useState(false)
  const toAtr = () => { setBackToSize(true); goTo(ATR_INPUT_ID, ATR_INPUT_ID, 'center') }
  // the ATR link lives in the optional suggestion's disclosure: open it in this same update (focus cannot land in a closed one)
  const toSize = () => { setBackToSize(false); flushSync(() => setSugOpen(true)); openSize(() => goTo('sc-size', 'sc-size-atr', 'start')) }
  // the one next-action button: straight to the first missing input of the first incomplete check
  const goNext = () => {
    if (!next) return
    if (next.key === 'lossLimit') { goCounts(); return }
    if (next.key === 'readiness') { // the first rating not yet given (focus, stress, sleep — in that order)
      // V3: ratings are radio groups — focus the first radio of the first rating not given yet
      const empty = document.querySelector('#sc-readiness .sc-rate--empty input[type=radio]')
      if (empty && !empty.id) empty.id = `sc-rate-first-${empty.name}`
      goTo('sc-readiness', empty ? empty.id : null)
      return
    }
    if (next.key === 'volatility') {
      const miss = (check.gates.volatility && check.gates.volatility.missing) || []
      const vixSel = document.querySelector('#sc-conditions .sc-vix select')
      const focusId = miss.includes('vix') && vixSel ? vixSel.id : miss.includes('atr') ? ATR_INPUT_ID : miss.includes('atrBaseline') ? 'sc-atr-base-input' : null
      goTo('sc-conditions', focusId)
      return
    }
    goTo('sc-summary')
  }
  const off = (b) => (b && counts.importOff ? { ...b, importOff: true } : b)
  const restoredInfo = e.restoredInfo ? e.restoredInfo() : null
  const atrBaseSuggest = e.suggestion ? e.suggestion('atrBaseline') : null
  const balanceSuggest = e.suggestion ? e.suggestion('balance') : null
  const countFields = (
    <>
      <SelfReportField integer label="Trades taken this session" hint={HINTS.trades} value={typedVal('trades')} onChange={(v) => e.enter('trades', v)} broker={off(counts.trades)} tradeDate={tradeDate} expiredFrom={e.expiredFrom('trades')} />
      <SelfReportField integer label="Losing trades this session" hint={HINTS.losses} value={typedVal('losses')} onChange={(v) => e.enter('losses', v)} broker={off(counts.losses)} tradeDate={tradeDate} expiredFrom={e.expiredFrom('losses')} />
      {floorOf('trades') != null || floorOf('losses') != null ? (
        <div className="sc-note ca-floor" data-testid="ca-floor">
          In use for the limit: <b>{[floorOf('trades') != null ? `${floorOf('trades')} trades` : null, floorOf('losses') != null ? `${floorOf('losses')} losing trades` : null].filter(Boolean).join(' · ')}</b> — the counts when the limit was reached on this trade date. Until 18:00 ET.
        </div>
      ) : null}
      {counts.needSelfReport && (e.val('trades') == null || e.val('losses') == null) ? (
        <div className="sc-note sc-need">
          {counts.unverifiedReason
            ? <>The broker&apos;s counts are not used: {counts.unverifiedReason}. Enter <b>both</b> counts yourself for this session to complete this step.</>
            : counts.importOff
              ? <>Broker import is off — the cockpit does not read your account. Enter <b>both</b> counts yourself for this session to complete this step.</>
              : <>The broker is not connected: enter <b>both</b> counts for this session to complete this step.</>}{' '}
          A previous day&apos;s CSV is never used as evidence for today.
        </div>
      ) : null}
    </>
  )
  return (
    <div className="sc sc--v3">
      <RestrictionAlert discipline={discipline} ca={ca} onGo={goStep} />
      {/* the long rules live here, closed by default (the status panel says what is needed now) */}
      <details className="sc-how">
        <summary>How this check works</summary>
        <p>
          Every value you enter is for <b>trade date {tradeDate}</b> only and expires at the 18:00 ET roll. Anything not
          entered stays <b>incomplete</b> — never passed.
        </p>
        <p>
          Entries are kept on this device (this browser, your sign-in) for this trade date — never uploaded — so a reload
          brings them back; they stop counting at the 18:00 ET roll. A reached limit stays reached for the trade date. A
          check is passed only when every input it needs was entered or confirmed for this session; a missing value never
          counts as a pass.
        </p>
        <p>
          The overall status comes from the four session checks alone; sizing (Step 3) is optional and never affects them.
          Advisory only: the checks never authorise a trade, and the limits are kept on this device — not by your broker.
        </p>
      </details>
      {/* 2026-11-14 (Session Check V3 gate): a first-time trader could not see where the day's CSV goes without reaching
          Step 4 or the summary. One quiet line at the top: a post-session action, never a step of this pre-trade check
          (it opens the importer; nothing is read until a file is chosen there). Not an alert, so it never competes with
          the status strip's restriction warning. */}
      {/* 2026-11-20 action audit: once the window is shut these ARE the next actions — recognizable (secondary) buttons
          then; before and during the window they stay quiet so they never compete with the pre-trade steps */}
      {importCsv || sm ? (
        <p className={`sc-after-import${afterSession && afterSession.windowShut ? ' sc-after-import--acts' : ''}`} data-testid="sc-after-import">
          <span className="sc-after-import__k">After trading</span>
          {importCsv ? <>{afterSep}<button type="button" id="sc-after-import-btn" className={afterBtn} onClick={() => importCsv('sc-after-import-btn')} aria-describedby={afterShut ? undefined : 'sc-after-import-note'}>Import your CSV</button>
            {afterShut ? null : <span className="sc-after-import__note" id="sc-after-import-note"> — not needed before you trade</span>}</> : null}
          {sm ? <>{afterSep}<button type="button" id="sc-after-declare-btn" className={afterBtn} data-testid="sc-after-declare" aria-describedby="sc-after-declare-note" onClick={() => goStep('discipline', 'sc-declare-start')}>Go to the session declaration</button>
            <span className="lab-vh" id="sc-after-declare-note"> (after trading — not part of the pre-trade check)</span></> : null}
          {/* Review V2 (V3 finding 2): an imported CSV that covers TODAY's trade date and differs from (or fills) the
              counts is said here too, with the way to Step 4's "From your imported CSV" — nothing is used until the
              trader chooses there */}
          {importCsv && csvTodo ? (
            <span className="sc-after-import__csv" data-testid="sc-csv-counts-cue">
              {afterSep}Your CSV shows {csvTodo} for trade date {tradeDate}:{' '}
              <button type="button" id="sc-csv-counts-btn" className={afterSession && afterSession.windowShut ? 'lab-btn btn-attn' : 'sc-link-btn'} onClick={() => goStep('discipline', 'ca-csv-h')}>check them in Discipline</button>
            </span>
          ) : null}
        </p>
      ) : null}
      {restoredInfo ? (
        <p className="sc-restored" role="status" data-testid="sc-restored">
          Restored from this device: {restoredInfo.n === 1 ? '1 entry' : `${restoredInfo.n} entries`} you made for trade date {tradeDate} (last at {etTime(restoredInfo.atMs)}). Check them — they are your own, not new readings.
        </p>
      ) : null}
      {e.storeStatus === 'invalid' ? (
        <p className="sc-restored sc-restored--bad" role="alert" data-testid="sc-restore-invalid">
          Today&apos;s saved entries on this device could not be read, so none were restored. Enter them again — the one-tap start is not offered today.
        </p>
      ) : e.storeStatus === 'unavailable' || e.storeStatus === 'unwritable' ? (
        <p className="sc-restored sc-restored--bad" role="note" data-testid="sc-store-off">
          This browser is not keeping your Session Check entries (storage is blocked or full): a reload clears them — enter your counts again after one.
        </p>
      ) : null}

      {afterSession && afterSession.previous ? (
        <p className="sc-review-link">
          <a href="#sc-review" onClick={(ev) => { ev.preventDefault(); goTo('sc-review', 'aftr-h') }}>Review of trade date {afterSession.prevTradeDate} from your CSV</a> — below the steps · review only
        </p>
      ) : null}
      <div className="sc-grid sc-grid--v3">
        <Stepper active={active} states={stepTone} onGo={(k) => goStep(k)} summaryWord={headline || (CHECK_STATE_TEXT[check.state] || CHECK_STATE_TEXT.incomplete).value} />
        {/* never focusable (no tabIndex): a focusable ancestor of the rating radios lost WebKit's first tap (as in FlatCheckGroup) */}
        <div className="sc-steps" id="sc-top">
          <p className="sc-where" data-testid="sc-where">{active === 'summary' ? <>Summary · <b>{headline || (CHECK_STATE_TEXT[check.state] || CHECK_STATE_TEXT.incomplete).value}</b></> : <>Step {stepByKey(active).n} of 4 · <b>{stepByKey(active).title}</b> — {stepTone[active].word}</>}</p>
          <SessionStrip headline={waitOnly ? 'Window not open yet' : null} check={check} windowView={windowView} windowGate={result.gates.window} discipline={discipline} ca={ca} limits={config.gates.lossLimit} onGo={goStep} own={{ trades: e.val('trades'), losses: e.val('losses') }} />
          {coverage.state === 'warn' ? <p className="sflow__window" data-testid="calendar-coverage">The market calendar ends on {coverage.to} ({coverage.daysLeft} day{coverage.daysLeft === 1 ? '' : 's'} left). After it every day is NO-GO until an updated calendar is released.</p> : null}
          <Step n={1} id="sc-readiness" stepKey="mindset" active={active === 'mindset'} title="Mindset" status={check.steps.readiness.state} statusText={word(check.steps.readiness)}
            lead="How ready are you to trade right now? Rate each honestly — one rating past its limit fails readiness (worst-of)."
            nav={<StepNav step="mindset" onGo={goStep} />}>
            <div className="sc-rates">
              <RatingScale k="focus" label="Focus" rule={`higher is better · ${config.gates.readiness.factorFloor} or lower fails`} hint={HINTS.focus} value={e.val('focus')} onChange={(v) => e.enter('focus', v)} blocking={blockOf('focus')} />
              <RatingScale k="stress" label="Stress" rule={`lower is better · ${config.gates.readiness.stressCeiling} or higher fails`} hint={HINTS.stress} value={e.val('stress')} onChange={(v) => e.enter('stress', v)} blocking={blockOf('stress')} />
              <RatingScale k="sleep" label="Sleep" rule={`higher is better · ${config.gates.readiness.factorFloor} or lower fails`} hint={HINTS.sleep} value={e.val('sleep')} onChange={(v) => e.enter('sleep', v)} blocking={blockOf('sleep')} />
            </div>
            <ReadinessRatings readiness={{ focus: e.val('focus'), stress: e.val('stress'), sleep: e.val('sleep') }} />
            {readyBlockers.length ? (
              <p className="sc-blocking" data-testid="sc-readiness-blocking"><b>Readiness failed:</b> {readyBlockers.map((x) => x.text).join('; ')}. Worst-of — {readyBlockers.length === 1 ? 'this one rating fails it' : 'these ratings fail it'}, whatever the others are.</p>
            ) : null}
            {expiredReadiness ? <div className="srf__expired">Your ratings for trade date {expiredReadiness} expired at the 18:00 ET roll — rate this session.</div> : null}
            <div className="sc-note">Worst-of: any one factor past its limit fails the readiness check — never averaged.</div>
          </Step>

          <Step n={2} id="sc-conditions" stepKey="conditions" active={active === 'conditions'} title="Market conditions" status={check.steps.conditions.state} statusText={word(check.steps.conditions)}
            lead="The volatility check: the VIX regime from the previous close, and your 5-minute ATR(14) against its 20-session baseline. HIGH VIX or an EXTREME ATR fails it."
            nav={<StepNav step="conditions" onGo={goStep} />}>
            <div className="sc-vix">
              <VixCard vix={vix} vixFeed={vixFeed} />
              <Select label="VIX bucket — or choose it yourself (self-reported)" hint={HINTS.vix} value={vix.bucket || ''} onChange={(v) => vix.choose(v === '' ? null : v)} options={VIX_OPTIONS} />
            </div>
            <p className="sc-note sc-atr-legend" data-testid="sc-atr-legend">
              Three different numbers: <b>ATR</b> — today&apos;s reading, you enter it · <b>baseline</b> — its usual level over
              20 sessions, you enter it · <b>volatility reference</b> — {config.sizing.k} × your ATR, calculated for the optional ES / MES size
              suggestion. None of them is your planned stop: you enter that in Step 3 · Risk &amp; size.
            </p>
            <div className="field-row">
              <NumberField label={ATR_LABEL} inputId={ATR_INPUT_ID} hint={HINTS.atr} value={e.val('atr') ?? ''} min={0} step={0.25} placeholder="not entered" error={atrFieldError('atr', e.val('atr'))} onChange={(v) => e.enter('atr', v === '' ? null : v)} />
              <NumberField label={ATR_BASELINE_LABEL} inputId="sc-atr-base-input" hint={HINTS.atrBaseline} value={e.val('atrBaseline') ?? ''} min={0} step={0.25} placeholder="not entered" error={atrFieldError('atrBaseline', e.val('atrBaseline'))} onChange={(v) => e.enter('atrBaseline', v === '' ? null : v)} />
            </div>
            <Suggestion s={atrBaseSuggest} what="ATR baseline" show={(v) => `${v} pts`} onUse={(v) => { e.enter('atrBaseline', v); setTimeout(() => document.getElementById('sc-atr-base-input')?.focus(), 0) }} />
            <div className="sc-readout">
              ATR state <InfoTip text={HINTS.atrState} label="ATR state" />:{' '}
              {atrReady
                ? <><b>{reads.atrState}</b><span className="sc-note"> · from your entries</span></>
                : atrFieldError('atr', e.val('atr')) || atrFieldError('atrBaseline', e.val('atrBaseline'))
                  ? <span className="sc-missing" data-testid="sc-atr-state-invalid">not classified — ATR and baseline must both be greater than zero</span>
                  : <span className="sc-missing">not entered</span>}
            </div>
            {(() => {
              // V3: the ATR you entered is not the stop. The stop optional sizing would use is the engine's own (stopBasis)
              const sb = stopBasis(e.val('atr'), result.sizeSuggestion)
              if (sb) return <p className="sc-note sc-stop-from-atr" data-testid="sc-cond-stop">Your ATR is a reading, not a stop. Volatility reference: <b>{sb.stopPts} pts</b> — {sb.reason}. The optional size suggestion (Step 3) assumes it; it is not your planned stop.</p>
              // Review V2 (V3 finding 1): before it can be calculated, the stop still has a place that says what it waits for
              const haveAtr = e.val('atr') != null && e.val('atr') !== '' && !atrFieldError('atr', e.val('atr'))
              const sized = Boolean(result.sizeSuggestion) && !result.sizeSuggestion.unsupported
              // V3.2 (review L4): a contract the size suggestion does not cover has no ATR stop at all — say so, never "see Step 3"
              if (!sizedRoot) {
                return (
                  <p className="sc-note sc-stop-from-atr" data-testid="sc-cond-stop-none">
                    Your ATR is an ES / MES reading. {ctx.instrument} is chosen in Risk &amp; size: no stop is calculated from this ATR.{' '}
                    <button type="button" className="sc-link-btn" onClick={() => openSize(() => goTo('sc-size', 'sc-size-h', 'start'))}>Open Risk &amp; size (Step 3)</button>
                  </p>
                )
              }
              return (
                <p className="sc-note sc-stop-from-atr" data-testid="sc-cond-stop-pending">
                  Volatility reference ({config.sizing.k} × ATR): {!haveAtr ? 'calculated once you enter your ATR' : sized ? 'see Step 3 · Risk & size' : 'not calculated yet — Step 3 · Risk & size needs its own inputs first'}.{' '}
                  <button type="button" className="sc-link-btn" onClick={() => openSize(() => goTo('sc-size', 'sc-size-h', 'start'))}>Open Risk &amp; size (Step 3)</button>
                </p>
              )
            })()}
            {expiredConditions ? <div className="srf__expired">Your conditions for trade date {expiredConditions} expired at the 18:00 ET roll.</div> : null}
            {backToSize ? (
              <div className="sc-back">
                <button type="button" className="sc-link-btn" onClick={toSize}>Back to Step 3 · Risk &amp; size <span aria-hidden="true">↓</span></button>
              </div>
            ) : null}
          </Step>

          <Step n={3} id="sc-size" stepKey="size" active={active === 'size'} title="Risk & size" status={check.steps.size.state} statusText={nPlans ? `${nPlans} trade plan${nPlans === 1 ? '' : 's'} saved` : null /* the summary (aria-describedby) says the risk and the suggestion: said once (a11y M2) */}
            nav={<StepNav step="size" onGo={goStep} sizeOpen={sizeOpen} />}
            collapsible open={sizeOpen} onToggle={() => setSizeOpen((o) => !o)}
            summary={<><span data-testid="sc-size-manual">{ctx.instrument} · {(() => { const w = manualRiskWord(ctx.instrument, risk ? risk.stop : null, risk ? risk.qty : null, risk ? risk.unit : 'points'); return w.charAt(0).toUpperCase() + w.slice(1) })()}.</span>{' '}{sizedRoot ? <span data-testid="sc-size-sugg-state"><span className="sc-size-k">ATR-based size suggestion (optional):</span> {balanceSummary(sizing, e, typedBalanceNotUsed, balanceRefused)}</span> : `No ATR-based size suggestion for ${ctx.instrument} (ES / MES only).`}{sizeOpen ? null : <> <span className="sc-optional">Optional — never affects the session checks.</span></>}</>}>
            <div className="sc-note" data-testid="sc-size-scope"><b>Planned-stop risk</b> works for every supported contract: your stop × contracts × the tick value — and, with a risk budget you type, the whole contracts that fit within it. Separate and optional: the <b>ATR-based size suggestion</b> (ES and MES only), which assumes a volatility reference — not your planned stop. Neither affects the session checks.</div>
            <ContractPicker value={ctx.instrument} onChange={(v) => set('instrument', v)} hint={HINTS.instrument} />
            <ContractSpec root={ctx.instrument} />
            {/* V4: the trade plan comes first — instrument, planned stop, quantity, dollar risk (the quick scalp path) */}
            {risk ? <StopRisk root={ctx.instrument} stop={risk.stop} qty={risk.qty} unit={risk.unit} budget={risk.budget} onChange={risk.set} savePlan={risk.savePlan || null} todayPlans={risk.todayPlans || null}
              refStopPts={sizedRoot ? stopBasis(e.val('atr'), result.sizeSuggestion)?.stopPts ?? null : null} /> : null}
            {sizedRoot ? (
            <>
            <h3 className="sc-ref__h" id="sc-ref-h" data-testid="sc-ref-h">Optional ATR-based size suggestion (ES / MES)</h3>
            <details className="sc-sugg" data-testid="sc-sugg" open={sugOpen} onToggle={(ev) => { const o = ev.currentTarget.open; if (o !== sugOpen) setSugOpen(o) }}>
            <summary data-testid="sc-sugg-summary" aria-describedby="sc-ref-h"><span data-testid="sc-sugg-state">{sugAvailable
              ? 'Size suggestion shown — illustrative on an evaluation account, not an approved size; confirm before entry'
              : 'Unavailable — open to see what it needs'}</span></summary>
            <div className="field-row">
              <div className="field">
                <span className="field__label">ATR <InfoTip text={HINTS.atrPoints} label="ATR and the volatility reference" /></span>
                <div className="sc-derived">
                  {e.val('atr') != null ? (
                    <>
                      <b className="sc-derived__v">{e.val('atr')} pts</b><span className="lab-vh"> (the ATR entered in Step 2 · Market conditions)</span>
                      <button type="button" id="sc-size-atr" className="sc-link-btn" onClick={toAtr}>Change in Step 2 · Market conditions <span aria-hidden="true">↑</span></button>
                    </>
                  ) : (
                    <>
                      <span className="sc-missing">not entered yet</span>
                      <button type="button" id="sc-size-atr" className="lab-btn" onClick={toAtr}>Go to Market conditions · enter ATR <span aria-hidden="true">↑</span></button>
                    </>
                  )}
                </div>
              </div>
            </div>
            <StopBasisLine basis={stopBasis(e.val('atr'), result.sizeSuggestion)} />
            {sizingAccounts.length > 1 || sizing?.accountProblem === 'not-found' ? (
              <div className="sc-account">
                <Select
                  label="Account for sizing"
                  hint={HINTS.sizingAccount}
                  value={e.val('sizingAccount') ?? ''}
                  onChange={(v) => e.enter('sizingAccount', v === '' ? null : v)}
                  options={[{ value: '', label: '— choose an account —' }, ...sizingAccounts.map((a) => ({ value: String(a.id), label: `${a.name} · ${a.balance == null ? 'balance unreadable' : money(a.balance)}` }))]}
                />
                {sizing?.accountProblem === 'needs-selection' ? <div className="sc-note sc-need">You have {sizingAccounts.length} active broker accounts. Choose the one this trade is for — no size is suggested until you do.</div> : null}
                {sizing?.accountProblem === 'not-found' ? <div className="sc-note sc-need">The account you chose is no longer an active broker account. Choose again — no size is suggested until you do.</div> : null}
                {e.val('sizingAccount') == null && e.expiredFrom('sizingAccount') ? <div className="sc-note">Your account choice for trade date {e.expiredFrom('sizingAccount')} expired at the 18:00 ET roll.</div> : null}
              </div>
            ) : null}
            <><SelfReportField money label="Account balance ($)" hint={HINTS.balance} value={e.val('balance')} onChange={(v) => e.enter('balance', v)} broker={counts.balance} format={money} tradeDate={tradeDate} expiredFrom={e.expiredFrom('balance')} notUsed={typedBalanceNotUsed} enteredAt={e.enteredAt ? etTime(e.enteredAt('balance')) : null}
              emptyNote={counts.balance && counts.balance.value != null && sizing && sizing.source === 'live' && sizing.balance != null
                ? 'No manual balance — the broker balance above is used.'
                : counts.balance && counts.balance.value != null ? null : 'No balance entered — optional ATR-based size suggestion unavailable.'}
              activeText={(v, at) => `Manual balance: ${money(v)}${at ? ` · entered at ${at}` : ''} · not broker verified · trade date ${tradeDate} · expires 18:00 ET`}
              zeroText={(at) => `You entered $0${at ? ` at ${at}` : ''} — optional ATR-based size suggestion unavailable (it needs a balance above $0). Clear returns this to not entered.`}
              expiredText={(d) => (sizing && sizing.source === 'live' && sizing.balance != null
                ? `Your manual balance for trade date ${d} expired at the 18:00 ET roll — the broker balance above is used.`
                : `Balance expired — your entry for trade date ${d} expired at the 18:00 ET roll. Confirm a current value to calculate sizing.`)}
              badText="type a balance of 0 or more in dollars, e.g. 50000 or $50,000." onRefused={setBalanceRefused} />
            <Suggestion s={balanceSuggest} what="manual balance" show={money} onUse={(v) => { e.enter('balance', v); setTimeout(() => document.querySelector('#sc-size .sc-sugg .srf input')?.focus(), 0) }} />
            </>
            <SizeSuggestion size={result.sizeSuggestion} sizing={sizing} atr={e.val('atr')} instrument={ctx.instrument} />
            {/* review ruling 4: directly under a shown size — the disclosure is open whenever a size is shown */}
            <div className="sc-note sc-eval" role="note">
              <b>Evaluation account: any size shown here is illustrative only — not an approved position size.</b> Its nominal size
              (for example $50,000) is not money available to risk — the firm&apos;s drawdown allowance is usually much smaller, and
              this app does not know it. The suggestion is 1% of the balance shown here; it does not check a drawdown limit, contract
              limits or margin. Check those in your firm&apos;s rules before sizing.
            </div>
            </details>
            </>
            ) : <>
              <div className="sc-note" data-testid="sc-size-atr-scope">Your Step 2 ATR is an ES / MES reading. It is not applied to {ctx.instrument}: no ATR stop, no size.</div>
              <div className="sc-note" data-testid="sc-size-balance-scope">No balance is asked for {ctx.instrument}: no size is suggested, and the dollar risk above is never compared with a balance.</div>
              <SizeSuggestion size={result.sizeSuggestion} sizing={sizing} atr={e.val('atr')} instrument={ctx.instrument} />
            </>}
            <div className="sc-note">The CSV is never used to infer equity or remaining drawdown.</div>
          </Step>

          <Step n={4} id="sc-discipline" stepKey="discipline" active={active === 'discipline'} title="Discipline" status={stepTone.discipline.tone === 'wait' ? 'incomplete' : stepTone.discipline.tone} statusText={stepTone.discipline.word.toLowerCase()}
            lead={`The trading window and your counts against today's limits: ${config.gates.lossLimit.maxTrades} trades or ${config.gates.lossLimit.maxLosses} losing trades per ES trade date, reset at 18:00 ET.`}
            nav={<StepNav step="discipline" onGo={goStep} />}>
            {windowView ? <SessionWindow w={windowView} /> : <div className={`sc-window ${result.gates.window.pass ? 'sc-window--in' : ''}`}>
              <b>Session window:</b> {result.gates.window.detail}
            </div>}
            {ca && ca.offer ? <CsvCounts offer={ca.offer} tradeDate={tradeDate} adopt={ca.adopt} adopted={ca.adopted} importOff={ca.importOff} latched={Boolean(ca.latch)} onCorrect={goCorrect} /> : null}
            {ca && ca.back ? <p className="sc-back"><button type="button" className="sc-link-btn" onClick={ca.back} data-testid="ca-back"><span aria-hidden="true">←</span> Back to the import review</button></p> : null}
            {/* below a limit the flow card says "Counts need correcting" itself; at a reached limit this names the impossible pair */}
            {ca && discipline && discipline.invalid && discipline.phase === 'limit' && !(ca.restriction && ca.restriction.correction) ? <CountsInvalid trades={discipline.trades} losses={discipline.losses} onCorrect={goCorrect} /> : null}
            {/* V3: an ACTIVE restriction leads the step; without one, past limit history sits below the counts (returning-trader review) */}
            {ca && ca.restriction && ca.latch ? <LimitRestriction restriction={ca.restriction} latch={ca.latch} tradeDate={tradeDate} limits={config.gates.lossLimit} submitCorrection={ca.submitCorrection} auditInvalid={ca.auditInvalid} formRef={correctionRef} /> : null}
            {discipline && recordCounts ? (
              <SessionFlow
                d={discipline}
                limits={config.gates.lossLimit}
                tradeDate={tradeDate}
                recordCounts={recordCounts}
                brokerStale={counts.trades && counts.trades.status === 'stale' && counts.trades.ageMs != null ? `${fmtAge(counts.trades.ageMs)} old` : null}
                window={result.gates.window}
                windowShut={Boolean(afterSession && afterSession.windowShut)}
                csvWarn={afterSession && afterSession.today && afterSession.today.tradesMatch === false && afterSession.today.csvTrades > afterSession.today.sessionTrades ? 'trades' : afterSession && afterSession.today && afterSession.today.lossesUnderRecorded ? 'losing trades' : null}
                editOpen={discipline.attention === 'conflict' || discipline.phase === 'invalid' || Boolean(afterSession && !afterSession.windowShut && afterSession.today && ((afterSession.today.tradesMatch === false && afterSession.today.csvTrades > afterSession.today.sessionTrades) || afterSession.today.lossesUnderRecorded)) || (e.val('trades') == null) !== (e.val('losses') == null) || Boolean(e.expiredFrom('trades') || e.expiredFrom('losses'))}
              >
                {countFields}
              </SessionFlow>
            ) : countFields}
            {ca && ca.restriction && !ca.latch ? <LimitRestriction restriction={ca.restriction} latch={ca.latch} tradeDate={tradeDate} limits={config.gates.lossLimit} submitCorrection={ca.submitCorrection} auditInvalid={ca.auditInvalid} formRef={correctionRef} /> : null}
            {!(ca && ca.offer) && importCsv ? (
              <p className="sc-note sc-import-hint" data-testid="sc-import-hint">Traded already today? <button type="button" id="sc-import-hint-btn" className="sc-link-btn" onClick={() => importCsv('sc-import-hint-btn')}>Import your Performance CSV</button> (Review › Import CSV) — its round trips are then offered here as a count you can check and use. Nothing changes until you choose.</p>
            ) : null}
            {discipline && recordCounts ? null : <div className="sc-note">Limits: {config.gates.lossLimit.maxTrades} trades or {config.gates.lossLimit.maxLosses} losing trades per ES trade date (rolls at 18:00 ET).</div>}
            {pastAvailable ? <p className="sc-note sc-review-back"><a href="#sc-review" onClick={(ev) => { ev.preventDefault(); goTo('sc-review', 'aftr-h') }}>Session review from your CSV</a> — below the steps, review only.</p> : null}
            {guardRules ? (
              <details className="lab-more sc-guard" data-testid="sc-guard" onToggle={(ev) => setGuardOpen(ev.currentTarget.open)}>
                <summary id="gd-summary">Optional · discipline guard rules <span className="mt-muted">— advisory, never a session check</span></summary>
                {guardOpen ? cloneElement(guardRules, { lead: !(afterShut || Boolean(discipline && discipline.hit)) }) : null}
              </details>
            ) : null}
            {declaration}
          </Step>

          <FinalSummary headline={headline} active={active === 'summary'} check={check} result={result} summary={summaryView} ratings={readinessSummary({ focus: e.val('focus'), stress: e.val('stress'), sleep: e.val('sleep') }).text}
            vix={vix} atrReady={atrReady} reads={reads} e={e} windowView={windowView} discipline={discipline} ca={ca} limits={config.gates.lossLimit}
            sizeState={sizedRoot ? balanceSummary(sizing, e, typedBalanceNotUsed, balanceRefused) : `${ctx.instrument}: dollar risk of your own stop only — no size suggestion.`} onGo={goStep} onOpenLab={importCsv}
            declareState={sm ? (STATUS_TEXT[declarationStatus(sm.session)] || null) : null} own={{ trades: e.val('trades'), losses: e.val('losses') }} />
          <div data-sc-step="summary" className={active === 'summary' ? 'sc-past-wrap sc-step--active' : 'sc-past-wrap sc-step--inactive'}>
          {pastAvailable ? (
            <details className="panel sc-past" data-testid="sc-past" open={pastOpen} onToggle={(ev) => setPastOpen(ev.currentTarget.open)}>
              <summary className="sc-past__sum">
                <h2 className="sc-past__t">Past session from your CSV</h2>
                <span className="sc-past__line">{pastLine(afterSession, tradeDate)}</span>
                <span className="sc-past__badge">Review only — never part of this check</span>
              </summary>
              <AfterSession a={afterSession} tradeDate={tradeDate} onOpenLab={onOpenLab} limits={config.gates.lossLimit} />
            </details>
          ) : null}
          </div>
        </div>
        {/* the ONE overall status column: wide screens the sticky right column; phones after the step (the strip above every step carries the essentials) */}
        {/* never focusable (no tabIndex): a focusable ancestor of "Prepare the session", Next and Log trade lost WebKit's
            first tap — the tap focused the aside, which moved the page, and the click never fired (as .sc-steps 64f6c0e and
            #sc-declare V3.2). A way back focuses the control-free status block below instead. */}
        <aside className="sc-summary" id="sc-summary" aria-label="Session status">
          <div className="panel sc-summary__panel">
            <div className="sc-summary__status" id="sc-summary-status" tabIndex={-1}>
              <Verdict state={check.state} summary={summaryView} compact headline={headline} tone={waitOnly ? 'incomplete' : null} />
            </div>
            {next ? (
              <div className="sc-next">
                <button type="button" className={next.primary ? 'primary sc-next__btn' : 'sc-next__btn'} onClick={goNext} data-testid="sc-next">
                  Next: {next.label}
                </button>
              </div>
            ) : null}
            {discipline ? <LimitsLine d={discipline} /> : null}
            <CommitmentCard commitments={commitments} onOpen={onOpenCommitments} />
            <LastLesson notes={dayNotes} />
            <h3 className="sc-summary__h">Session checks</h3>
            <GateChecklist gates={result.gates} states={check.gates} />
            <div className="actions sc-actions">
              {/* V1.7: after the window the declaration is the one primary; Log trade stays available, outlined */}
              <button type="button" className={(next && next.primary) || (afterSession && afterSession.windowShut) ? '' : 'primary'} onClick={onLogTrade}>Log trade</button>
              <span className="journal-count">{journalCount} in the journal</span>
            </div>
            {/* 2026-11-13 acceptance HIGH-1: what Log trade saves, said where it is pressed */}
            <p className="sc-note" data-testid="sc-log-help">Log trade saves a snapshot of this check to your Journal (a record without a result). It does not count a trade — use Step 4 for that — and a CSV adds the same trade separately.</p>
            <div className={`today-log__status ${/^Could not|^Sign in|^The clock moved on/.test(logStatus) ? 'today-log__status--error' : ''}`} role="status" aria-live="polite">{logStatus}</div>
          </div>
          {sm ? (
            <RiskCommandCenter tradeDate={tradeDate} d={discipline} limits={config.gates.lossLimit} riskPct={sm.riskPct} sizing={sizing}
              session={sm.session} journal={sm.journalToday} check={check} onSavePlan={sm.onSavePlan} sessionsError={sm.error || null}
              onGoStep={(id) => goTo(id)} onGoCounts={goCounts} onGoDeclare={() => goTo('sc-declare', 'sc-declare-start', 'start')} />
          ) : null}
        </aside>
      </div>
    </div>
  )
}
