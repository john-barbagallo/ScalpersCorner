// 2026-11-13 guided review: after a CSV import, ONE summary of what was imported and what it still needs, in the natural
// order — confirm export boundaries · review fees · explore analytics · (optional) reflect — each action opening the right
// place. Read-only: every figure comes from review/importReview.js (snapshot statuses, the fee selector's provenance, the
// flat-check groups); nothing is recomputed, nothing is answered for the owner. Shown on Today (compact) and at the top of
// Review (full, with the export-boundaries panel below it). Leaving and returning loses nothing: it is derived from what
// is saved.
// Review V2 (2026-11-15): inside the Review (under its context and save bar) the full variant is a short task list — each
// row its state in words (To do / Done / Not needed / Optional, sentence case; GOV.UK task list) and ONE action; the
// reasons round trips are not counted yet stay one tap away. It is an h3 under the Review's h2.
import { useId } from 'react'
import { FlatCheckGroup, tradeDay, when } from './FlatCheckGroup.jsx'
export { groupHeadingId } from './FlatCheckGroup.jsx'
import { fmtSignedCents, fmtCents } from '../../session/declaration.js'
import { fmtTradeDate } from '../../journal/journalView.js'

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const span = (a, b) => (!a ? '' : a === b ? fmtTradeDate(a) : `${fmtTradeDate(a)} – ${fmtTradeDate(b)}`)

// why the boundary questions cannot be answered from this state, and the way on (App: flatAvailability)
export const BOUNDARY_UNAVAILABLE = Object.freeze({
  'signed-out': 'Sign in to answer: your answers are kept for your sign-in on this device.',
  'sync-paused': 'Paused: the cockpit could not confirm whether your trading data was reset. Reload the page to try again — nothing is assumed meanwhile.',
  'sync-off': 'Not asked after a reset of your trading data. These round trips stay in your gross total; an export whose date range also covers the trading days around them proves them without a flat check.',
})

const FEE_TEXT = {
  typed: (f) => <>fees you typed, {fmtCents(f.feesCents)} <span className="ir-tag">user-supplied</span></>,
  'summary-day': (f) => <>broker summary for this day, {fmtCents(f.feesCents)} <span className="ir-tag">user-supplied</span></>,
  'summary-period': () => <>in a broker summary covering several days <span className="ir-tag">user-supplied</span> <span className="ir-muted">(a period total, not split per day)</span></>,
  estimated: (f) => <>estimated {fmtCents(f.feesCents)} from your fee rate <span className="ir-tag ir-tag--est">estimate</span></>,
  unknown: () => <>no fee source yet <span className="ir-muted">(net not known — never shown as $0)</span></>,
}

function Waiting({ a }) {
  const w = a.waiting
  const rows = []
  if (a.openTrips) rows.push(<li key="check"><b>{plural(a.openTrips, 'round trip')}</b> on the first or last traded day of an export wait for your export-boundary answers.</li>)
  if (w.check > a.openTrips && a.declinedGroups + a.unsureGroups) rows.push(<li key="said">{plural(w.check - a.openTrips, 'round trip')} stay unproven: you answered No or Not sure for {a.declinedGroups + a.unsureGroups === 1 ? 'their check' : 'their checks'}.</li>)
  if (w.edge) rows.push(<li key="edge"><b>{plural(w.edge, 'round trip')}</b> at a file edge a flat check cannot prove — import an export that also covers the days around {w.edge === 1 ? 'it' : 'them'}.</li>)
  if (w.provisional) rows.push(<li key="prov"><b>{plural(w.provisional, 'round trip')}</b> with fills in the same second whose order the CSV does not prove — nothing in the app can resolve {w.provisional === 1 ? 'it' : 'them'}.</li>)
  if (w.ineligible) rows.push(<li key="inel"><b>{plural(w.ineligible, 'round trip')}</b> with unreadable or shared fill ids — {w.ineligible === 1 ? 'it stays' : 'they stay'} out.</li>)
  return rows.length ? <ul className="ir-why" data-testid="ir-why">{rows}</ul> : null
}

// variant 'compact' (Today): the headline, what waits, ONE suggested action. 'full' (Review): every row.
// sessionCounts (2026-11-13): { tradeDate, today: the current history's CSV row for the CURRENT trade date or null,
// onOpen } — the Session counts step (import -> boundaries -> fees -> session counts -> analytics)
export function ImportReview({ review, variant = 'full', reason = null, onBoundaries, onFees, onDashboard, onPatterns, onExecution, onPlans = null, onReflect, onOpenLab, sessionCounts = null }) {
  const hid = useId()
  if (!review || review.state === 'none') return null
  if (review.state === 'withheld') {
    return (
      <section className={`panel ir ir--${variant}`} aria-labelledby={hid} data-testid="import-review">
        {variant === 'compact' ? <h4 id={hid} className="ir__h">Import review</h4> : <h3 id={hid} className="ir__h">Import review</h3>}
        <p className="ir__line">The CSV history did not reconcile ({plural(review.failedChecks, 'check')} failed): every figure is withheld until it does.</p>
        {variant === 'compact' && onOpenLab ? <button type="button" className="tdy-act" onClick={onOpenLab}>See what to do in Review</button> : null}
      </section>
    )
  }
  const compact = variant === 'compact'
  const open = review.openGroups
  const needFees = review.accounts.filter((a) => a.feesNeedAttention)
  const multi = review.accounts.length > 1
  const allCounted = review.accounts.every((a) => a.counted === a.trips)
  // the latest trading day across every label (Reflect), never just the first label's
  const latest = review.accounts.reduce((m, a) => (a.lastDay && (!m || a.lastDay > m.day) ? { day: a.lastDay, account: a.account } : m), null)
  const stepProps = { review, reason, needFees, multi, allCounted, latest, sessionCounts, onBoundaries, onFees, onDashboard, onExecution, onPlans, onPatterns, onReflect }
  const countsTodo = Boolean(sessionCounts && sessionCounts.open && !review.archived)
  const todo = (open && !reason ? 1 : 0) + (needFees.length ? 1 : 0) + (countsTodo ? 1 : 0)
  // nothing left to act on (UX review H1): Review keeps ONE line, the detail on request — the Lab stays the page's job
  // Review V2.1 (blind first-time test): CSV counts still to check are a recommendation too — never "Nothing needs you"
  const settled = !compact && !open && !needFees.length && !countsTodo && review.checksKnown !== false
  if (settled) {
    return (
      <section className="panel ir ir--settled" id="ir" aria-labelledby="ir-h" data-testid="import-review">
        <h3 id="ir-h" className="ir__h" tabIndex={-1}>Import review<span className="lab-vh">,</span> <span className="ir-tag ir-tag--done">Nothing needs you</span></h3>
        <p className="ir__line" data-testid="ir-settled-line">{plural(review.trips, 'round trip')} imported · {review.accounts.reduce((x, a) => x + a.counted, 0)} counted{review.archived ? ' · archived evaluation' : ''} · {review.trips - review.accounts.reduce((x, a) => x + a.counted, 0) ? `nothing waits for an answer; ${review.trips - review.accounts.reduce((x, a) => x + a.counted, 0)} stay unproven (see the review)` : 'nothing waits for you'}</p>
        {/* where to go next stays in view once nothing is left to do (blind first-time test) */}
        <p className="ir__line ir-links" data-testid="ir-settled-next">
          <span className="ir-muted">Where next:</span>{' '}
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onDashboard(review.accounts[0].account)}>Dashboard</button>
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onExecution(review.accounts[0].account)}>Execution statistics<span className="lab-vh"> (Insights)</span></button>
          {onPlans ? <button type="button" className="ir-btn ir-btn--link" onClick={() => onPlans(latest ? latest.day : null, review.accounts.length === 1 ? review.accounts[0].account : null)} data-testid="ir-plans">Plans &amp; R<span className="lab-vh"> (Review, Execution tab)</span></button> : null}
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onPatterns(review.accounts[0].account)}>Patterns</button>
        </p>
        <details className="ir-more"><summary>Show the review</summary><Steps {...stepProps} open={0} /></details>
      </section>
    )
  }
  return (
    <section className={`panel ir ir--${variant}`} id={compact ? undefined : 'ir'} aria-labelledby={compact ? hid : 'ir-h'} data-testid={compact ? 'import-review-compact' : 'import-review'}>
      {compact ? <h4 id={hid} className="ir__h">Import review</h4> : <h3 id="ir-h" className="ir__h" tabIndex={-1}>Import review{todo ? <><span className="lab-vh">,</span> <span className="ir-tag ir-tag--todo">{plural(todo, 'thing', 'things')} to do</span></> : null}</h3>}
      {review.archived ? <p className="ex-warn" role="note">From an <b>archived</b> evaluation{review.label ? ` (${review.label})` : ''} — not your current one.</p> : null}
      {compact ? (
        // Today: one line across labels (Today's day review never names a label that did not trade that day); the
        // per-label detail is in Review
        <p className="ir__line" data-testid="ir-compact-line">
          {review.openTrips ? <><b>{plural(review.openTrips, 'imported round trip')}</b> {review.openTrips === 1 ? 'waits' : 'wait'} for your export-boundary answers</> : <>Some imported round trips are not counted yet</>}
          {review.accounts.length > 1 ? ` (${review.accounts.length} account labels)` : ''} — they are in your gross; counted figures (win rate, patterns) use proven round trips only.
        </p>
      ) : review.accounts.map((a) => (
        <div key={a.account} className="ir-acct" data-testid="ir-account">
          {/* Review V2.1: which history, its dates and its gross lead the Review above (the results); here, per label,
              only what is counted and what waits — the label and its gross only when there are several */}
          {multi ? (
            <p className="ir__head">
              <b>{a.account}</b> <span className="ir-muted">(your label, not broker-verified)</span> · {span(a.firstDay, a.lastDay)} · {(a.symbols || []).join(', ')}
              {' '}· gross <b className={a.grossCents > 0 ? 'ir-pos' : a.grossCents < 0 ? 'ir-neg' : undefined}>{a.grossCents == null ? 'Not known' : fmtSignedCents(a.grossCents)}</b>
            </p>
          ) : null}
          <p className="ir__line" data-testid="ir-coverage">
            <b>{a.counted} of {plural(a.trips, 'imported round trip')}</b> proven — Insights, the Dashboard and patterns count only these (the Review's gross includes every round trip in its scope)
            {a.counted < a.trips ? <span className="ir-muted"> — the rest are imported and in the gross; they wait for evidence</span> : null}
          </p>
          {a.counted < a.trips ? (
            <details className="ir-more ir-why-more"><summary>Why {plural(a.trips - a.counted, 'round trip')} {a.trips - a.counted === 1 ? 'is' : 'are'} not counted yet</summary><Waiting a={a} /></details>
          ) : <Waiting a={a} />}
        </div>
      ))}
      {compact ? (
        <div className="ir__acts">
          {open && !reason ? <button type="button" className="tdy-act btn-attn" onClick={() => onBoundaries(null)} data-testid="ir-compact-boundaries">Answer export-boundary questions ({plural(review.openTrips, 'round trip')})</button> : null}
          {open && reason ? <p className="ir-muted">{BOUNDARY_UNAVAILABLE[reason]}</p> : null}
        </div>
      ) : (
        <Steps {...stepProps} open={open} />
      )}
    </section>
  )
}

// fee rows: every (label, trading day) with its source; the short list = days with no fee source + the latest day
function feeRows(review) {
  const all = review.accounts.flatMap((a) => a.fees.map((f) => ({ ...f, account: a.account, k: `${a.account}|${f.day}` })))
  const last = all.reduce((m, x) => (x.day > m ? x.day : m), '')
  const short = all.filter((x) => x.kind === 'unknown' || x.day === last)
  return { all, short }
}
function feeCounts(review) {
  const all = feeRows(review).all
  const n = (ks) => all.filter((x) => ks.includes(x.kind)).length
  const sup = n(['typed', 'summary-day', 'summary-period'])
  return [sup ? `${plural(sup, 'day')} supplied by you` : null, n(['estimated']) ? `${n(['estimated'])} estimated` : null, n(['unknown']) ? `${n(['unknown'])} with no fee source` : null].filter(Boolean).join(' · ')
}
function FeeRow({ x, multi }) {
  return <li>{tradeDay(x.day)}{multi ? <> · {x.account}</> : null}: {FEE_TEXT[x.kind](x)}{multi && (x.kind === 'summary-day' || x.kind === 'summary-period') ? <span className="ir-muted"> — covers {x.account} only, not the whole session</span> : null}</li>
}

// a task row's state, in words (never colour alone). Review V2.1: what it is FOR is said too —
//   Required     to establish evidence (the export-boundary answers: without them those round trips are not counted)
//   Recommended  the figures are incomplete without it (a day with no fee source: no net; CSV counts not checked)
//   Optional     nothing is missing, it can be made firmer (fees estimated from a rate, not supplied)
//   Completed / Not applicable / Not ready yet
const STATUS = {
  required: ['Required', 'ir-tag--todo'], recommended: ['Recommended', 'ir-tag--todo'], optional: ['Optional', 'ir-tag--opt'],
  done: ['Completed', 'ir-tag--done'], none: ['Not applicable', 'ir-tag--done'], wait: ['Not ready yet', ''],
}
function Status({ s }) { const [t, c] = STATUS[s]; return <span className={`ir-tag ${c}`} data-testid="ir-status">{t}</span> }

// the four steps in their natural order; every one can be opened directly (no wizard)
// 3 · Session counts: the CSV's round trips for the CURRENT trade date can fill the Session Check's counts — the trader
// confirms each one there (session/countSources.js). An earlier trade date is the session declaration's, never a live count;
// an archived evaluation never feeds today's counts.
function SessionCountsStep({ sc, review }) {
  const t = sc.today
  const seen = t ? t.trades + (t.provisional || 0) : 0
  return (
    <li className="ir-step" data-testid="ir-step-counts">
      <span className="ir-step__t">3 · Session counts <Status s={review.archived || !seen ? 'none' : sc.open ? 'recommended' : 'done'} /></span>
      <span className="ir-step__s">
        {review.archived ? 'An archived evaluation: its trades never feed the current Session Check.'
          : seen ? `Your files include the current trade date ${sc.tradeDate}: ${plural(seen, 'round trip')}. The Session Check can use them for your counts — you confirm each one; a later trade or another account is not in the file.`
            : `Nothing for the current trade date ${sc.tradeDate}. Earlier dates are recorded by your session declaration (Session Check), never as today's counts.`}
      </span>
      {!review.archived && sc.onOpen ? <button type="button" className="ir-btn" onClick={() => sc.onOpen(seen ? 'counts' : 'declare')} data-testid="ir-counts">{seen ? 'Review session counts' : 'Session declarations'}</button> : null}
    </li>
  )
}

function Steps({ review, open, reason, needFees, multi, allCounted, latest, sessionCounts = null, onBoundaries, onFees, onDashboard, onExecution, onPlans = null, onPatterns, onReflect }) {
  return (
    <ol className="ir-steps">
      <li className={`ir-step${open ? ' ir-step--now' : review.groups.length && review.checksKnown !== false ? ' ir-step--done' : ''}`} data-testid="ir-step-boundaries">
        <span className="ir-step__t">1 · Export boundaries <Status s={review.checksKnown === false || (open && reason) ? 'wait' : !review.groups.length ? 'none' : open ? 'required' : 'done'} /></span>
        <span className="ir-step__s">
          {review.checksKnown === false ? 'Not ready yet — Review is still reading this history.'
            : !review.groups.length ? 'None needed — every round trip lies inside a period your files cover.'
            : open ? `${plural(open, 'check')} waiting (${plural(review.openTrips, 'round trip')}).`
              : `${review.groups.length === 1 ? 'The check is' : `All ${review.groups.length} checks`} answered${review.accounts.some((a) => a.declinedGroups + a.unsureGroups) ? ' (some No or Not sure: those round trips stay unproven)' : ''}.`}
        </span>
        {review.groups.length ? <button type="button" className={`ir-btn${open && !reason ? ' btn-attn' : ''}`} onClick={() => onBoundaries(null)} data-testid="ir-boundaries">{open ? 'Answer export-boundary questions' : 'Review your answers'}</button> : null}
        {open && reason ? <span className="ir-muted" data-testid="ir-boundaries-unavailable">{BOUNDARY_UNAVAILABLE[reason]}</span> : null}
      </li>
      <li className={`ir-step${!open && needFees.length ? ' ir-step--now' : !needFees.length ? ' ir-step--done' : ''}`} data-testid="ir-step-fees">
        <span className="ir-step__t">2 · Fees <Status s={needFees.length ? 'recommended' : feeRows(review).all.some((x) => x.kind === 'estimated') ? 'optional' : 'done'} /></span>
        {/* one count line; the days with no fee source and the latest day listed; every day on request (UX review H1) */}
        <span className="ir-step__s" data-testid="ir-fee-counts">{feeCounts(review)}</span>
        {/* Review V2: up to two days up front (the latest, a day with no fee source); a longer list folds — the count line
            above already says how many days have no fee source */}
        {feeRows(review).short.length <= 2 ? (
          <ul className="ir-fees">
            {feeRows(review).short.map((x) => <FeeRow key={x.k} x={x} multi={multi} />)}
          </ul>
        ) : null}
        {feeRows(review).all.length > feeRows(review).short.length || feeRows(review).short.length > 2 ? (
          <details className="ir-more"><summary>Every trading day ({feeRows(review).all.length})</summary>
            <ul className="ir-fees">{feeRows(review).all.map((x) => <FeeRow key={x.k} x={x} multi={multi} />)}</ul>
          </details>
        ) : null}
        {needFees.length && onFees ? <button type="button" className={`ir-btn${!open || reason ? ' btn-attn' : ''}`} onClick={() => onFees(needFees[0].account)} data-testid="ir-fees">Set up fees for {needFees[0].account}</button> : null}
      </li>
      {sessionCounts ? <SessionCountsStep sc={sessionCounts} review={review} /> : null}
      <li className={`ir-step${!open && !needFees.length ? ' ir-step--now' : ''}`} data-testid="ir-step-analytics">
        <span className="ir-step__t">{sessionCounts ? '4' : '3'} · Analytics <span className="ir-muted">· where to go next</span></span>
        <span className="ir-step__s">{allCounted ? 'Every round trip is counted.' : 'Gross and the trade list include every round trip; counted figures use proven ones only.'}</span>
        <span className="ir-links">
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onDashboard(review.accounts[0].account)}>Dashboard</button>
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onExecution(review.accounts[0].account)}>Execution statistics<span className="lab-vh"> (Insights)</span></button>
          {onPlans ? <button type="button" className="ir-btn ir-btn--link" onClick={() => onPlans(latest ? latest.day : null, review.accounts.length === 1 ? review.accounts[0].account : null)} data-testid="ir-plans">Plans &amp; R<span className="lab-vh"> (Review, Execution tab)</span></button> : null}
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onPatterns(review.accounts[0].account)}>Patterns</button>
        </span>
      </li>
      {onReflect && latest ? (
        <li className="ir-step ir-step--optional" data-testid="ir-step-reflect">
          <span className="ir-step__t">Optional · Reflect</span>
          <span className="ir-step__s">A note for your latest trading day, kept on this device.</span>
          <button type="button" className="ir-btn ir-btn--link" onClick={() => onReflect(latest.day, latest.account)}>Write a note for {fmtTradeDate(latest.day)}{multi ? ` (${latest.account})` : ''}</button>
        </li>
      ) : null}
    </ol>
  )
}

// Review V2 flat-boundary fix: why an answer was kept, or why this check is asked again (importReview answerTrail)
const list = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
function trailText(t, g) {
  if (t.kind === 'kept') return <>Your answers apply to this check as it stands: {list(t.middle)} {t.middle.length === 1 ? 'holds' : 'hold'} only round trips already in {list(t.boundary)}, so the first entry, the last exit and the files at the start and end are unchanged.</>
  const why = []
  if (t.start === 'earlier') why.push(<>an export now starts this period earlier (first entry {when(g.firstEntryMs)})</>)
  if (t.start === 'later') why.push(<>its first trade changed (first entry now {when(g.firstEntryMs)})</>)
  if (t.end === 'later') why.push(<>an export now extends it to {when(g.lastCloseMs)}</>)
  if (t.end === 'earlier') why.push(<>its last trade changed (last exit now {when(g.lastCloseMs)})</>)
  if (!why.length && t.added.length) why.push(<>it is now also read from {list(t.added)}</>)
  if (!why.length && t.removed.length) why.push(<>it is no longer read from {list(t.removed)}</>)
  if (!why.length) why.push(<>the trades it covers changed</>)
  return <><b>Asked again:</b> you confirmed an earlier version of this check, but {why.map((w, i) => <span key={i}>{i ? '; ' : ''}{w}</span>)}. An answer is kept only while what it confirms stays the same.</>
}

const STATE_TEXT = {
  answered: 'Confirmed by you — owner-confirmed, not broker-verified',
  partial: 'Partly answered',
  open: 'Not answered',
  unsure: 'You answered Not sure to a question',
  declined: 'You answered No to a question',
}

// Review › Export boundaries: every flat-check group of the open history, asked with Yes / No / Not sure and no default.
// candidates: journalCandidates; review: importReview(); flat / other: the device answers; onAnswer(key, fact, value)
export function BoundaryPanel({ review, candidates, flat, other, onAnswer, reason = null, onClose, back = null }) {
  if (!review || review.state !== 'ready') return null
  const pending = (candidates && candidates.pending) || []
  const raw = new Map(((candidates && candidates.checks) || []).map((g) => [g.key, g]))
  const groups = review.accounts.flatMap((a) => a.groups.map((g) => ({ ...g, account: a.account })))
  return (
    <section className="panel bc" aria-labelledby="bc-h" data-testid="boundary-panel">
      <h3 id="bc-h" className="bc__h" tabIndex={-1}>Export boundaries · flat check</h3>
      {back ? <p className="ir__line"><button type="button" className="ex-link" onClick={back[1]} data-testid="bc-back">{back[0]}</button></p> : null}
      <p className="bc__lead" id="bc-lead">Export boundaries: were you flat (no open position) at the start and end of each export? Answer only from your Tradovate records — <b>Not sure</b> and <b>No</b> are fine.</p>
      <details className="bc__intro">
        <summary>Why this is asked, and what your answer changes</summary>
        <p><b>Why this is asked.</b> A Tradovate Performance CSV lists closed round trips but does not record the date range you exported. It cannot show a position you already held when that range starts, or still held when it ends — so the round trips on the first and last traded day of each export are not proven by the file.</p>
        <p><b>What “flat” means here.</b> No open position in that contract on that account label: <i>before</i> the first trade of the export (nothing carried in), and <i>after</i> its last trade up to the end of the range you exported (no runner left).</p>
        <p><b>What your answer changes.</b> A round trip is counted for win rate, averages, time of day and patterns when every question it depends on is answered <b>Yes</b> (a trade on the export's first day needs coverage and “no carried-in position”; one on its last day, coverage and “no remaining position”). Sessions in which every trade is then proven can be used for sequence and giveback. Gross, fees and the trade list include them either way. <b>No</b> and <b>Not sure</b> leave them unproven, and changing a Yes to No or Not sure removes that confirmation. Check the Performance report's date range and the Fills or Orders history around these times.</p>
      </details>
      {reason ? <p className="ex-warn" role="note" data-testid="bc-unavailable">{BOUNDARY_UNAVAILABLE[reason]}</p> : null}
      {review.checksKnown === false ? <p className="ir__line" data-testid="bc-not-ready">Not ready yet — Review is still reading this history; the questions appear here when it has.</p> : null}
      {review.checksKnown !== false && !groups.length ? <p className="ir__line" data-testid="bc-none">No flat check is needed: every round trip of this history lies inside a period your files cover.</p> : null}
      {review.archived ? <p className="ex-warn" role="note">These answers belong to the <b>archived</b> evaluation{review.label ? ` ${review.label}` : ''} open in Review; they are never applied to another history or file.</p> : null}
      {reason ? null : groups.map((g) => {
        const rg = raw.get(g.key)
        if (!rg) return null
        const mine = pending.filter((c) => c.check && c.check.key === g.key)
        const sessions = g.sessionsIfConfirmed || []
        return (
          <div key={g.key} className={`bc-group bc-group--${g.state}`} data-testid="bc-group">
            <p className={`bc-state bc-state--${g.state}`} data-testid="bc-state" aria-live="polite">{STATE_TEXT[g.state]} · {g.countedNow} of {plural(g.trips, 'round trip')} counted now{g.waitingNow ? `, ${g.waitingNow} still unproven` : ''}</p>
            {g.trail ? <p className="ir-muted bc-trail" data-testid="bc-trail" data-kind={g.trail.kind}>{trailText(g.trail, rg)}</p> : null}
            <FlatCheckGroup g={rg} mine={mine} f={flat[g.key] || {}} other={other[g.key] || {}} needsStart={g.needsStart} needsEnd={g.needsEnd} mode="choice" headingLevel="h4" idSuffix="bc" describedBy="bc-lead"
              onChoice={(fact, value) => onAnswer(g.key, fact, value)}>
              <p className="bc-eligible" data-testid="bc-eligible">
                If every answer is Yes: {plural(g.trips, 'round trip')} ({g.tripDays.map(tradeDay).join(', ')}) {g.trips === 1 ? 'is' : 'are'} counted
                {sessions.length ? <>, and {sessions.map(tradeDay).join(', ')} can be used for sequence and giveback</> : <>; sessions holding another unproven round trip stay out of sequence and giveback</>}.
              </p>
            </FlatCheckGroup>
            {g.state === 'declined' || g.state === 'unsure' ? (
              <p className="ir-muted bc-resolve" data-testid="bc-resolve">To prove {g.trips === 1 ? 'it' : 'them'} without your answer, import an export whose date range also covers the trading day before {tradeDay(g.firstDay)} and the day after {tradeDay(g.lastDay)}.</p>
            ) : null}
          </div>
        )
      })}
      <p className="ir-muted bc-foot">Kept on this device for your sign-in; owner-confirmed, never broker-verified. Adding trades to your cloud Journal is separate (Journal › Journal sync) and uses these same answers.</p>
      {onClose ? <p className="ir__acts"><button type="button" className="ir-btn" onClick={onClose} data-testid="bc-skip">{groups.some((g) => g.state === 'open' || g.state === 'partial') ? 'Skip for now' : 'Close'}</button></p> : null}
    </section>
  )
}
