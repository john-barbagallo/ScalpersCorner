// Today — the command overview. V1.5 parts, reordered in V1.6.1 (owner finding 2026-11-02: Patterns and the day note
// were too small to find, and Journal administration sat above the daily workflow):
//   Current state         — ES trade date, ET time, session window, broker import (context strip);
//   Daily trading review  — the daily workflow in three stages, read from what exists (the CSV's latest trading day, the
//                           owner's day notes, the days opened this visit): 1 Import trades · 2 Review performance ·
//                           3 Record discipline; then the next session. ONE stage carries the primary action — the next
//                           step suggested by the state; any stage can be entered directly. Opening a day is never
//                           called "reviewed", and the note stays optional;
//   Session Check         — its state (from the `check` prop ONLY), the one requirement blocking it and its action. After
//                           today's window (or on a day with none) the review comes first, before it the check;
//   Data maintenance      — Journal sync, flat checks, broker round trips: real counts, compact rows, below the workflow.
//                           Unsaved review work stays a visible warning at the top (it can be lost);
//   Journal & review      — the tools.
// Advisory only: nothing here says a session is "ready" because a figure looks good. No calculation is done here
// beyond picking the latest day out of execSnap; a missing figure reads "Not known", never $0.

import { useEffect, useState } from 'react'
import { CHECK_STATE_TEXT } from '../Verdict.jsx'
import { checkSummary } from '../../session/checkSummary.js'
import { fmtSignedCents, fmtCents } from '../../session/declaration.js'
import { dayFindings } from '../../review/dayFindings.js'
import { fmtAge } from '../SizeSuggestion.jsx'
import { InfoTip } from '../InfoTip.jsx'
import { StateIcon } from '../Icon.jsx'
import { noteId, lastNoteBefore } from '../../journal/dayNoteStore.js'
import { fmtTradeDate } from '../../journal/journalView.js'
import { DisciplineNext } from '../DisciplineNext.jsx'
import { ImportReview } from '../guide/ImportReview.jsx'
import { dayNetState, UNKNOWN_WHY } from '../../review/dayNet.js'
import { DeskHeader, DeskCustomize, DeskFlags, SessionBand, PanelHead, useDeskLayout } from '../desk/DeskKit.jsx'
import { Icon } from '../Icon.jsx'
import DayTape from '../terminal/DayTape.jsx'
import RiskPanel from '../terminal/RiskPanel.jsx'
import { useSyncedHistory } from '../review/syncedHistory.js'

const STATE_WORD = { pass: 'passed', fail: 'failed', incomplete: 'not complete' }
const ADVISORY = 'Advisory only — a completed checklist does not mean a trade is suitable.'
const LAB_HELP = 'After the session: export the Performance CSV from Tradovate (Reports → Performance), import it in Review, then open the day. The CSV is read in this browser only — nothing is uploaded.'
const LAB_HELP_SYNCED = LAB_HELP.replace('The CSV is read in this browser only — nothing is uploaded.', 'The CSV is read in this browser; cloud sync sends its trades to your cloud copy while it runs.')
const LOG_HELP = 'Log trade saves a snapshot of the current Session Check to your journal.'
const PROVENANCE = 'From your CSV · this device · not broker-verified'
const PLAN_WORD = { yes: 'Yes', partly: 'Partly', no: 'No' }

const fmtWhen = (iso) => {
  if (!iso) return null
  try { return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return null }
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const tone = (c) => (c == null ? '' : c > 0 ? ' tdy-pos' : c < 0 ? ' tdy-neg' : '')
const clip = (s, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// the latest trading day across every account of the CSV history -> null | { withheld } | { day, rows: [{account, ...day}] }
function latestResult(snap) {
  if (!snap) return null
  if (snap.status !== 'ready') return { withheld: true }
  const accounts = snap.accounts || []
  let day = null
  for (const a of accounts) for (const d of a.days || []) if (d && d.day && (!day || d.day > day)) day = d.day
  if (!day) return null
  return { day, rows: accounts.flatMap((a) => (a.days || []).filter((d) => d.day === day).map((d) => ({ ...d, account: a.account, netBasis: a.netBasis || null, fee: a.feeLedger ? a.feeLedger.days.find((x) => x.day === d.day) || null : null }))) }
}

// net as the CSV can state it: a figure, or "Not known" with the reason (never $0)
function NetState({ r }) {
  const n = dayNetState(r, r.fee, r.netBasis) // the one rule (review/dayNet.js)
  if (n.kind === 'net') return <>Net <b className={tone(n.netCents).trim() || undefined}>{fmtSignedCents(n.netCents)}</b></>
  if (n.kind === 'estimated') return <>Estimated net <b className={tone(n.netCents).trim() || undefined}>{fmtSignedCents(n.netCents)}</b> <span className="tdy-muted">(after {fmtCents(n.feesCents)} estimated fees)</span></>
  if (n.kind === 'summary-day') return <>Net <b className={tone(n.netCents).trim() || undefined}>{fmtSignedCents(n.netCents)}</b> <span className="tdy-muted">(fees {fmtCents(n.feesCents)} from your broker summary for this day — user-supplied)</span></>
  if (n.kind === 'period') return <>Net <b>Whole period only</b> <span className="tdy-muted">(in your broker summary total, not per day)</span></>
  return <>Net <b>Not known</b> <span className="tdy-muted">({UNKNOWN_WHY[n.why]})</span></>
}

// One stage of the daily review: number (or a check when its fact is there), title, what is true now, its actions.
function Stage({ n, title, state, stateText = null, current, children, testId }) {
  return (
    <li className={`tdy-stage${current ? ' tdy-stage--now' : ''}${state === 'done' ? ' tdy-stage--done' : ''}`} aria-current={current ? 'step' : undefined} data-testid={testId}>
      <span className="tdy-stage__n" aria-hidden="true">{state === 'done' ? <StateIcon state="pass" /> : n}</span>
      <h3 className="tdy-stage__t">{title}{stateText ? <span className="lab-vh"> ({stateText})</span> : null}{current ? <span className="lab-vh"> (suggested next)</span> : null}</h3>
      <div className="tdy-stage__body">{children}</div>
    </li>
  )
}

// Workflow Polish V1.1: Today's plan line when no plan was saved for the trade date (the store was read for the current
// history). Nothing to attach, so no attach button; earlier waiting plans (if any) are still said.
// PREMIUM COCKPIT V1: the recent trading days of the CSV history, newest first — each day's gross as the CSV states it, a
// bar drawn to scale against the largest day shown (0 is the centre line), and the not-counted trips said beside it. A
// figure the CSV does not have reads "Not known", never $0; a day without rows is simply not listed (not a $0 day).
function RecentDays({ execSnap, onOpenDashboard }) {
  const ready = execSnap && execSnap.status === 'ready'
  const accounts = ready ? execSnap.accounts || [] : []
  const rows = accounts.flatMap((a) => (a.days || []).map((d) => ({ ...d, account: a.account }))).filter((d) => d && d.day)
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.account < b.account ? -1 : 1)).slice(0, 6)
  const max = rows.reduce((m, r) => Math.max(m, Math.abs(r.grossCents || 0)), 0)
  const multi = accounts.length > 1
  return (
    <section className="panel tdy-sec tdy-recent" aria-labelledby="today-recent-h" data-testid="today-recent">
      <PanelHead icon="calendar" id="today-recent-h" title="Recent trading days" meta={rows.length ? `latest ${fmtTradeDate(rows[0].day)}` : null} />
      {!execSnap ? <p className="tdy-muted">No CSV on this device yet. Your recent trading days appear here after you import one.</p>
        : !ready ? <p className="tdy-muted">Withheld until the CSV history reconciles in Review.</p>
          : !rows.length ? <p className="tdy-muted">This history holds no trading days yet.</p> : (
            <>
              {/* a data table may scroll inside its own named region at large text sizes (WCAG 1.4.10), never the page */}
              <div className="tdy-recent__wrap" role="region" aria-label="Recent trading days table" tabIndex={0}>
              <table className="tdy-recent__t">
                <caption className="lab-vh">Recent trading days, gross before fees, from your CSV</caption>
                <thead><tr><th scope="col">Trading day</th>{multi ? <th scope="col">Label</th> : null}<th scope="col" className="tdy-recent__num">Gross</th><th scope="col" className="tdy-recent__bar" aria-hidden="true" /><th scope="col" className="tdy-recent__num">Trips</th></tr></thead>
                <tbody>{rows.map((r) => {
                  const w = max && r.grossCents != null ? Math.max(2, Math.round((Math.abs(r.grossCents) / max) * 50)) : 0
                  const acct = accounts.find((a) => a.account === r.account)
                  const n = dayNetState(r, acct && acct.feeLedger ? acct.feeLedger.days.find((x) => x.day === r.day) || null : null, (acct && acct.netBasis) || null)
                  const net = n.kind === 'net' || n.kind === 'summary-day' ? `net ${fmtSignedCents(n.netCents)}` : n.kind === 'estimated' ? `est. net ${fmtSignedCents(n.netCents)}` : 'net not known'
                  const pale = r.trips > 0 && r.notCounted >= r.trips
                  return (
                    <tr key={`${r.account}|${r.day}`}>
                      <th scope="row">{fmtTradeDate(r.day)}</th>{multi ? <td className="tdy-recent__acct">{r.account}</td> : null}
                      <td className={`tdy-recent__num${tone(r.grossCents)}`}>{r.grossCents == null ? 'Not known' : fmtSignedCents(r.grossCents)}<span className="tdy-recent__net">{net}</span></td>
                      <td className="tdy-recent__bar" aria-hidden="true"><span className="tdy-recent__axis"><span className={`tdy-recent__fill${r.grossCents < 0 ? ' tdy-recent__fill--neg' : ''}${pale ? ' tdy-recent__fill--pale' : ''}`} style={{ width: `${w}%`, [r.grossCents < 0 ? 'right' : 'left']: '50%' }} /></span></td>
                      <td className="tdy-recent__num">{r.trips}{r.notCounted ? <span className="tdy-muted tdy-recent__nc"><span className="lab-vh"> · </span>{r.notCounted} not counted</span> : null}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
              </div>
              <p className="tdy-prov"><span className="tdy-prov__dot" aria-hidden="true" />Gross before fees; net only where a fee source covers the day · {PROVENANCE}{multi ? ' · labels never combined' : ''}{rows.some((r) => r.notCounted) ? ' · a pale bar: no trip of that day is counted yet' : ''}</p>
              {onOpenDashboard ? <p className="tdy-recent__go"><button type="button" className="sc-link-btn tdy-link" onClick={() => onOpenDashboard()}>Open the Performance desk</button></p> : null}
            </>
          )}
    </section>
  )
}

function PlansNone({ planStatus, tradeDate }) {
  return (
    <p className="tdy-stage__line" data-testid="today-plans-none">
      <b>Trade plans</b> · none saved for {fmtTradeDate(tradeDate)}
      {planStatus.waitingEarlier ? <> · {planStatus.waitingEarlier} from earlier days still waiting</> : null}
      <span className="tdy-muted"> — plans are optional; save one in Session Check › Risk &amp; size before a trade.</span>
    </p>
  )
}
function PlansUnreadable() {
  return (
    <p className="tdy-stage__line tdy-stage__line--warn" role="note" data-testid="today-plans-unreadable">
      <b>Trade plans</b> · the plans on this device cannot be read, so none are counted or shown here. Nothing is saved over them.
    </p>
  )
}

export default function TodayView({
  clock, tradeDate, windowStatus: ws = null, windowOpen, broker, check, onOpenCheck, onOpenLab, onLogTrade, logStatus,
  journalCount, latestJournalTs = null, onOpenJournal, pending, onOpenBroker, reviewUnsaved, labSummary = null, onOpenPerformance = null,
  execSnap = null, syncWaiting = 0, syncFlatWaiting = 0, onOpenInsights = null, onOpenJournalSync = null,
  dayNotes = null, onOpenPatterns = null, onNoteDay = null, onReviewDay = null, openedDays = null,
  disciplineDue = null, disciplineNext = null, disciplineEvidence = null, nextSessionDay = null, onAssess = null, onOpenCommitments = null, onOpenReflect = null, disciplineSaveFailed = false,
  importReview = null, flatReason = null, onBoundaries = null, onOpenDashboard = null, declaredToday = null,
  // Daily Trading Workflow V1: whose records these are, the day's trade plans (execution/dailyStatus.js), the way to
  // Review > Execution (day, account) and straight to the declaration
  accountName = null, accountArchived = false, planStatus = null, onOpenExecution = null, onDeclare = null,
  // Workflow Polish V1.1: the plan store of the current history cannot be read (never shown as "no plans")
  plansUnreadable = false,
  // Discipline Guard V1: the optional guard card (rules in force, the voluntary pause), built by the shell
  guardCard = null,
  // Premium Cockpit V1: the desk layout (kept per signed-in scope on this device), the window gate and the ET minute for the
  // session band
  layoutScope = null, windowGate = null, nowMin = null,
  // final polish: a running voluntary pause, said once at the top ({ label, until } from guard/pause.js; display only —
  // the guard card below keeps the control, its countdown and its "not a GO" wording)
  pause = null,
  // Visual-First Terminal V2: the trader's own planned stop / contracts / budget for today (Session Check › Risk & size)
  // with its contract root, the guarded engine size suggestion, the guard's rules in force, and the way to one trip
  risk = null, riskRoot = null, size = null, guardSummary = null, onOpenTrip = null,
}) {
  const synced = useSyncedHistory()
  const layout = useDeskLayout(layoutScope, 'scalper')
  // the pause flag goes at the pause's saved end instant, not at the shell's next minute (the guard card says the end)
  const [, bump] = useState(0)
  const pauseEnd = pause ? pause.endAt : null
  useEffect(() => {
    if (pauseEnd == null) return undefined
    const ms = pauseEnd - Date.now()
    if (!(ms > 0)) return undefined
    const id = setTimeout(() => bump((n) => n + 1), Math.min(ms + 50, 2147483000))
    return () => clearTimeout(id)
  }, [pauseEnd])
  const pauseOn = Boolean(pause && (pause.endAt == null || Date.now() < pause.endAt))
  const t = CHECK_STATE_TEXT[check.state] || CHECK_STATE_TEXT.incomplete
  const summary = checkSummary(check)
  // V1.3: after today's window (or on a day with none) the card leads with that — no trade is permitted either way;
  // the Session Check's own state still shows beneath it, unchanged
  const closed = Boolean(ws && (ws.state === 'after' || ws.state === 'market-closed'))
  const age = broker && broker.ageMs != null ? fmtAge(broker.ageMs) : null
  const latest = fmtWhen(latestJournalTs)
  const result = latestResult(execSnap)

  // the ONLY failed check is a window that has not opened yet: said as Session Check says it (display only — the check
  // still fails, NO-GO until it opens; nothing the trader entered caused it)
  const waitOnly = Boolean(ws && ws.state === 'before') && summary.failedNames.length === 1 && summary.failedNames[0] === 'Session window'
  const nextLine = summary.next ? `Next: ${summary.next.label}${summary.next.text ? ` — ${summary.next.text}` : ''}` : null
  const blocker = closed
    ? (ws.state === 'after' ? `${ws.detail} ${declaredToday === 'complete' || declaredToday === 'attention' ? (declaredToday === 'attention' ? "Today's session is declared — it needs attention (see Session Check)." : "Today's session is declared.") : "Declare today's session when you are done."}` : ws.detail)
    : waitOnly ? `Session window not open yet — the check stays NO-GO until it opens; nothing you entered caused this.${nextLine ? ` ${nextLine}` : ''}`
      : summary.failedNames.length ? `Failed: ${summary.failedNames.join(', ')}`
        : nextLine
  const toDeclare = closed && ws.state === 'after' && declaredToday !== 'complete' && declaredToday !== 'attention'
  const cta = check.state === 'complete' ? 'Review Session Check'
    : toDeclare ? (onDeclare ? "Declare today's session · Session Check" : 'Declare today · Open Session Check')
      : closed ? 'Open Session Check' : 'Continue Session Check'
  // the broker line: a warning (stale / not connected / simulated) stays in full; import-off is one short line
  const brokerNote = broker.importOff ? 'You enter counts yourself.' : broker.state === 'connected' && !broker.simulated ? null : broker.detail

  // ── Data maintenance: real counts, the same split Journal sync shows (ready to add vs. waiting for the flat check) ──
  const upkeep = []
  if (syncWaiting > 0 && onOpenJournalSync) {
    const flat = Math.min(syncFlatWaiting || 0, syncWaiting)
    if (syncWaiting - flat > 0) upkeep.push({ key: 'sync', text: `${plural(syncWaiting - flat, 'CSV trade')} ready to add to the Journal`, btn: 'Add to Journal', on: onOpenJournalSync })
    // 2026-11-13: trades waiting for the export-boundary check are said in the Import review above (the check is about
    // what your figures can count, not Journal upkeep), with its own action — not repeated here
  }
  if (pending > 0) upkeep.push({ key: 'broker', text: `${plural(pending, 'broker round trip')} to confirm${broker.state === 'stale' ? ' (from a stale broker read)' : ''}`, btn: 'Confirm round trips', on: onOpenBroker })

  // ── Daily trading review: the stage that carries the primary action, from what exists ──
  const ready = Boolean(result && !result.withheld && result.rows)
  const noteOf = (r) => (dayNotes && dayNotes[noteId(r.account, result.day)]) || null
  const opened = (r) => Boolean(openedDays && openedDays.has(`${r.account}|${result.day}`))
  // a new CSV is the likely next step only after today's session, while the CSV stops before today
  const staleAfterSession = ready && ws && ws.state === 'after' && result.day < tradeDate
  const toReview = ready ? result.rows.find((r) => !opened(r) && !noteOf(r)) : null
  const toNote = ready ? result.rows.find((r) => !noteOf(r)) : null
  const stage = !ready || staleAfterSession ? 1 : toReview ? 2 : toNote ? 3 : 0
  const primaryRow = stage === 2 ? toReview : stage === 3 ? toNote : null
  const last = lastNoteBefore(dayNotes, ready ? result.day : tradeDate)
  // ONE primary on the page. Before / during the session it is the Session Check's; after the session (or on a day with
  // none) the review comes first and its suggested step carries it — the Session Check button is then outlined, unless
  // the review has no next step left. The suggested stage is always marked (its number filled).
  const reviewFirst = closed
  const checkPrimary = !(reviewFirst && stage)
  const act = (lead) => (lead && reviewFirst ? 'primary tdy-act' : 'tdy-act')

  const review = (
    <section className="panel tdy-sec tdy-review" aria-labelledby="today-review-h" data-testid="today-review">
      <div className="tdy-review__head">
        <h2 id="today-review-h" className="tdy-review__title" tabIndex={-1}><span className="pnl-h__icon" aria-hidden="true"><Icon name="review" size={20} /></span>Daily trading review</h2>
        <p className="tdy-muted tdy-review__sub">Import trades → review performance → reflect &amp; commit. Open any step directly.</p>
      </div>
      <ol className="tdy-stages">
        {/* 1 ── Import trades */}
        <Stage n={1} title="Import trades" state={ready && !staleAfterSession ? 'done' : null} stateText={ready ? 'CSV imported' : null} current={stage === 1} testId="today-stage-import">
          {!result ? (
            <p className="tdy-stage__line">No CSV on this device yet. Export the Performance CSV from Tradovate (Reports → Performance).</p>
          ) : result.withheld ? (
            <p className="tdy-stage__line tdy-stage__line--warn">The CSV history did not reconcile — figures are withheld until it does.</p>
          ) : (
            <p className="tdy-stage__line">
              Latest day in your CSV: <b>{fmtTradeDate(result.day)}</b>{result.day === tradeDate ? ' (today)' : ''} · {result.rows.length > 1 ? `${result.rows.length} account labels (each below)` : plural(result.rows[0].trips || 0, 'round trip')}
              {staleAfterSession ? <span className="tdy-stage__hint"> · nothing from today yet (if you traded today, import its CSV)</span> : null}
            </p>
          )}
          {planStatus && planStatus.savedToday && !ready ? (
            <p className="tdy-stage__line" data-testid="today-plans-waiting">{plural(planStatus.savedToday, 'trade plan')} saved for {fmtTradeDate(tradeDate)} <span className="tdy-muted">(plans, not trades)</span> — import the day's CSV after trading, then attach each plan to its trade.</p>
          ) : null}
          {/* Workflow Polish V1.1: a truthful zero (the store was read, the account and trade date are known) — or "cannot
              be read", never a false zero */}
          {planStatus && !planStatus.savedToday && !ready ? <PlansNone planStatus={planStatus} tradeDate={tradeDate} /> : null}
          {plansUnreadable && !ready ? <PlansUnreadable /> : null}
          {/* 2026-11-13 guided review: what the import still needs, and the one suggested action */}
          {importReview && importReview.state === 'ready' && importReview.openGroups > 0 && onBoundaries
            ? <ImportReview review={importReview} variant="compact" reason={flatReason} onBoundaries={onBoundaries} onDashboard={onOpenDashboard} /> : null}
          {onOpenLab ? (
            <div className="tdy-stage__acts">
              {result && result.withheld
                ? <button type="button" className={act(stage === 1)} onClick={onOpenLab}>Open Review to check the import</button>
                : <button type="button" className={stage === 1 ? act(true) : 'tdy-act tdy-act--quiet'} onClick={onOpenLab}>{ready ? 'Import another CSV' : 'Import CSV'}</button>}
            </div>
          ) : null}
        </Stage>

        {/* 2 ── Review performance: per account label, the day's result as the CSV states it */}
        <Stage n={2} title="Review performance" current={stage === 2} testId="today-stage-review">
          {!ready ? (
            <p className="tdy-stage__line tdy-muted">{result && result.withheld ? 'Not available until the CSV history reconciles.' : 'Available once a CSV is imported.'}</p>
          ) : (
            <>
              {execSnap.history && execSnap.history.archived ? <p className="tdy-result__warn" role="note" data-testid="today-archived">From an <b>archived</b> history{execSnap.history.label ? ` (${execSnap.history.label})` : ''} — not your current account.</p> : null}
              {result.rows.map((r) => (
                <div key={r.account} className="tdy-day" data-testid="today-day">
                  <div className="tdy-day__head"><b>{fmtTradeDate(result.day)}</b> <span className="tdy-muted">· {r.account}</span></div>
                  <div className="tdy-day__figs">
                    <span className={`tdy-day__gross${tone(r.grossCents)}`}>{r.grossCents == null ? 'Not known' : fmtSignedCents(r.grossCents)}</span>
                    <span className="tdy-muted"> gross</span>
                  </div>
                  <div className="tdy-day__meta">
                    <NetState r={r} /> · {plural(r.trips, 'round trip')}{r.wins != null && !r.notCounted ? <> · {r.wins} won · {r.losses} lost</> : null}{r.notCounted ? <> · {r.notCounted} not counted yet (export-boundary questions)</> : null}
                    {opened(r) ? <span className="tdy-muted"> · opened this visit</span> : null}
                  </div>
                  {/* V1.7: the one observation worth a look first (review/dayFindings.js), its trades one tap away */}
                  {(() => {
                    const acc = (execSnap.accounts || []).find((x) => x.account === r.account)
                    const f = acc ? dayFindings(r.account, acc.list, result.day, { fmt: fmtSignedCents, fmtAbs: fmtCents }).findings[0] : null
                    return f ? <p className="tdy-day__find" data-testid="today-finding"><span className="tdy-day__find-k">Worth a look:</span> {f.title}. <span className="tdy-muted">{f.detail}{f.unchecked ? ` · ${f.unchecked} of ${f.n} not proven yet` : ''}.</span></p> : null
                  })()}
                  {onReviewDay ? (
                    <div className="tdy-stage__acts">
                      <button type="button" className={act(primaryRow === r && stage === 2)} onClick={() => onReviewDay(result.day, r.account)}>
                        Review my trading<span className="lab-vh"> — {fmtTradeDate(result.day)}, {r.account}</span>
                      </button>
                      {onOpenExecution ? (
                        <button type="button" className="tdy-act" onClick={() => onOpenExecution(result.day, r.account)} data-testid="today-day-exec">
                          Plans &amp; R<span className="lab-vh"> — {fmtTradeDate(result.day)}, {r.account}, in Review › Execution</span>
                        </button>
                      ) : null}
                      {onOpenPatterns ? (
                        <button type="button" className="tdy-act" onClick={() => onOpenPatterns(r.account)}>
                          Explore patterns<span className="lab-vh"> — {r.account}, all imported days</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
              {planStatus && onOpenExecution && (planStatus.savedToday || planStatus.waitingEarlier) ? (() => {
                // today's waiting plans -> that day; only earlier ones -> every day (their trades may be on any day)
                const planDay = planStatus.waitingToday ? (result.day >= tradeDate ? tradeDate : result.day) : planStatus.waitingEarlier ? null : result.day
                return (
                  <div className="tdy-day tdy-plans" data-testid="today-plans">
                    <p className="tdy-stage__line">
                      <b>Trade plans</b>
                      {planStatus.savedToday ? <> · {fmtTradeDate(tradeDate)}: {plural(planStatus.savedToday, 'saved', 'saved')}{planStatus.waitingToday ? <>, <b>{planStatus.waitingToday} waiting for a trade</b></> : null}{planStatus.attachedToday ? <>, {planStatus.attachedToday} attached by you</> : null}</> : null}
                      {planStatus.waitingEarlier ? <> · {planStatus.waitingEarlier} from earlier days still waiting</> : null}
                    </p>
                    <p className="tdy-muted">You attach each plan to its trade yourself; R needs an attached plan.{result.day < tradeDate && planStatus.waitingToday ? ` Your CSV ends ${fmtTradeDate(result.day)}: today's trades appear after you import today's CSV.` : ''}</p>
                    <div className="tdy-stage__acts">
                      <button type="button" className="tdy-act" onClick={() => onOpenExecution(planDay, result.rows.length === 1 ? result.rows[0].account : null)} data-testid="today-plans-open">
                        {planStatus.waitingToday || planStatus.waitingEarlier ? 'Attach plans' : 'Plans & R'} · Review › Execution<span className="lab-vh"> — {planDay ? fmtTradeDate(planDay) : 'all days'}</span>
                      </button>
                    </div>
                  </div>
                )
              })() : null}
              {planStatus && !planStatus.savedToday && !planStatus.waitingEarlier ? <div className="tdy-day tdy-plans" data-testid="today-plans"><PlansNone planStatus={planStatus} tradeDate={tradeDate} /></div> : null}
              {plansUnreadable ? <div className="tdy-day tdy-plans" data-testid="today-plans"><PlansUnreadable /></div> : null}
              <p className="tdy-prov"><span className="tdy-prov__dot" aria-hidden="true" />{PROVENANCE}{onOpenPatterns ? ' · Patterns cover every imported day of the label, not only this one' : ''}</p>
            </>
          )}
        </Stage>

        {/* 3 ── Record discipline: the owner's own words, optional; nothing here infers a rule break from P&L */}
        <Stage n={3} title="Reflect & commit" stateText={ready && !toNote ? 'note saved' : null} current={stage === 3} testId="today-stage-note">
          {!ready ? (
            <p className="tdy-stage__line tdy-muted">Your own note for a trading day — optional, kept on this device.</p>
          ) : result.rows.map((r) => {
            const note = noteOf(r)
            return (
              <div key={r.account} className="tdy-note" data-testid="today-note">
                <p className="tdy-stage__line">
                  {result.rows.length > 1 ? <b>{r.account}: </b> : null}
                  {note ? <>Note saved for {fmtTradeDate(result.day)}{note.plan ? <> · Plan followed: {PLAN_WORD[note.plan]}</> : null}</> : <>No note for {fmtTradeDate(result.day)} yet <span className="tdy-muted">(optional)</span></>}
                </p>
                {note && note.text ? <p className="tdy-note__text"><q>{clip(note.text)}</q></p> : null}
                {onNoteDay ? (
                  <div className="tdy-stage__acts">
                    <button type="button" className={act(primaryRow === r && stage === 3)} onClick={() => onNoteDay(result.day, r.account)}>
                      {note ? 'View/edit discipline note' : 'Record discipline'}<span className="lab-vh"> — {fmtTradeDate(result.day)}, {r.account}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })}
          {/* V1.9: the loop's next step — the ONE session waiting for "did I follow it?", else the commitment for the next
              session, else where to set one. The owner's own answer; the CSV figures beside it are context, not proof. */}
          {onAssess ? (
            <>
              {ready ? <p className="tdy-muted tdy-note__two" data-testid="today-two-kinds">Two things, both yours: a note for a CSV day above (any words, and whether you followed your plan), and below, the one commitment you set for a session and your answer to it.</p> : null}
              <DisciplineNext due={disciplineDue} active={disciplineNext} evidence={disciplineEvidence} nextDay={nextSessionDay} onAssess={onAssess}
                onOpenCommitments={onOpenCommitments} onOpenReflect={ready ? onOpenReflect : null} reflectTargets={ready ? result.rows.map((r) => ({ day: result.day, account: r.account })) : []} saveFailed={disciplineSaveFailed} />
            </>
          ) : null}
          {last ? (
            <p className="tdy-note__last" data-testid="today-last-note">
              <span className="tdy-muted">Your last note before · {fmtTradeDate(last.day)} · {last.account}:</span>{' '}
              {last.plan ? <>Plan followed: {PLAN_WORD[last.plan]}. </> : null}{last.text ? <q>{clip(last.text, 160)}</q> : null}
            </p>
          ) : null}
        </Stage>
      </ol>
      {/* the next session: the Session Check's own next requirement, never a verdict from the review */}
      {reviewFirst ? (
        <div className="tdy-next" data-testid="today-next-session">
          <span className="tdy-next__text"><b>Next session</b> · prepare it in the Session Check before the next window opens</span>
          <button type="button" className="sc-link-btn tdy-link" onClick={onOpenCheck}>Prepare in Session Check</button>
        </div>
      ) : null}
    </section>
  )

  const checkCard = (
    <section className={`panel tdy-sec tdy-check tdy-check--${waitOnly ? 'incomplete' : check.state}`} aria-labelledby="today-check-h">
      <div className="pnl-h pnl-h--quiet" aria-hidden="true"><span className="pnl-h__icon"><Icon name="check" size={18} /></span><span className="pnl-h__t">Session Check</span></div>
      <h2 id="today-check-h" className="tdy-check__state" data-testid="today-check-state">
        <span className="lab-vh">Session Check: </span>
        {closed ? (ws.state === 'after' ? 'No more trading today' : 'No ES session today') : waitOnly ? 'Window not open yet — NO-GO until it opens' : t.value}
      </h2>
      {blocker ? <p className="tdy-check__blocker" data-testid={closed ? 'today-closed-next' : undefined}>{blocker}</p> : null}
      <button type="button" className={`${checkPrimary ? 'primary ' : ''}tdy-cta`} onClick={toDeclare && onDeclare && check.state !== 'complete' ? onDeclare : onOpenCheck}>{cta}</button>
      <ul className="tdy-steps" aria-label="Session checks">
        {check.items.map((it) => (
          <li key={it.key} className={`tdy-step tdy-step--${waitOnly && it.state === 'fail' ? 'incomplete' : it.state}`}>
            <span className="tdy-step__icon" aria-hidden="true"><StateIcon state={waitOnly && it.state === 'fail' ? 'incomplete' : it.state} /></span>
            {it.label}{waitOnly && it.state === 'fail' ? <span className="tdy-muted"> · not open yet</span> : <span className="lab-vh"> {STATE_WORD[it.state]}</span>}
          </li>
        ))}
      </ul>
      <p className="tdy-muted tdy-check__counts">
        {closed ? <>{t.value} · </> : null}<span>{summary.line}</span>
      </p>
      <p className="tdy-muted tdy-advisory">{ADVISORY}</p>
    </section>
  )

  const upkeepCard = (
  <section className="panel tdy-sec tdy-upkeep" aria-labelledby="today-upkeep-h" data-testid="today-upkeep">
    <PanelHead icon="upkeep" id="today-upkeep-h" title="Data maintenance" />
    {upkeep.length ? (
      <ul className="tdy-upkeep__list">
        {upkeep.map((n) => (
          <li key={n.key} className="tdy-upkeep__row">
            <span className="tdy-upkeep__text">{n.text}</span>
            <button type="button" className="tdy-act tdy-act--quiet" onClick={n.on}>{n.btn}</button>
          </li>
        ))}
      </ul>
    ) : <p className="tdy-muted">{importReview && importReview.state === 'ready' && importReview.openGroups > 0 ? 'Nothing waiting here. Export-boundary questions are under Import trades above.' : 'Nothing waiting.'}</p>}
    <p className="tdy-muted tdy-upkeep__note">Not needed to see your results or write a note.</p>
  </section>
  )
  const toolsCard = (
  <section className="panel tdy-sec tdy-tools" aria-labelledby="today-tools-h">
    <PanelHead icon="journal" id="today-tools-h" title="Journal & review" />
    <div className="tdy-tools__row">
      <span className="tdy-tools__label">
        Journal · {plural(journalCount, 'entry', 'entries')}{latest ? <span className="tdy-muted"> · latest {latest}</span> : null}
      </span>
      <span className="tdy-tools__btns">
        <button type="button" onClick={onOpenJournal}>Open Journal</button>
        <button type="button" onClick={onLogTrade}>Log trade</button>
        <InfoTip label="What Log trade saves" text={LOG_HELP} />
      </span>
    </div>
    <div className={`tdy-log__status ${/^Could not|^Sign in|^The clock moved on/.test(logStatus) ? 'tdy-log__status--error' : ''}`} role="status" aria-live="polite">{logStatus}</div>
    <div className="tdy-tools__row">
      <span className="tdy-tools__label">Review (Trade Review Lab)</span>
      <span className="tdy-tools__btns">
        <button type="button" onClick={onOpenLab}>Open Review</button>
        <InfoTip label="How the daily review works" text={synced ? LAB_HELP_SYNCED : LAB_HELP} />
      </span>
    </div>
    {labSummary && onOpenPerformance ? (
      <div className="today-perf tdy-tools__row">
        <span>Performance · {labSummary.trades} {labSummary.trades === 1 ? 'trade' : 'trades'} · {labSummary.firstDay === labSummary.lastDay ? labSummary.firstDay : `${labSummary.firstDay} – ${labSummary.lastDay}`}</span>{' '}
        <button type="button" className="sc-link-btn tdy-link" onClick={onOpenPerformance}>Open Review › Performance</button>
      </div>
    ) : null}
    {onOpenInsights ? (
      <div className="tdy-tools__row">
        <span className="tdy-tools__label">Insights · execution, patterns, discipline</span>
        <span className="tdy-tools__btns"><button type="button" onClick={onOpenInsights}>Open Insights</button></span>
      </div>
    ) : null}
  </section>
  )
  // the OPTIONAL panels in the trader's order (desk/deskLayout.js); a running pause is a safety notice: never hidden, and
  // the guard always renders in its one slot (never hidden, never moved by a pause starting or ending: its focus and
  // messages survive — reviews 2026-11-20 HIGH); Recent trading days appears once a CSV exists (Import trades says the rest)
  const optional = { recent: execSnap ? <RecentDays key="recent" execSnap={execSnap} onOpenDashboard={onOpenDashboard} /> : null, guard: guardCard, tools: toolsCard }
  const optNodes = layout.visible.map((id) => (optional[id] ? <div key={id} className="desk-slot" data-panel={id}>{optional[id]}</div> : null)).filter(Boolean)

  // what needs the trader now, said once at the top (final polish 2026-11-20): a running pause (their own, never a broker
  // lock) and imported round trips that wait for their answer (in the gross, not counted) — each with the way to it
  const waitingTrips = importReview && importReview.state === 'ready' && importReview.openGroups > 0 ? importReview.openTrips || 0 : 0
  const toGuard = () => {
    const el = document.getElementById('guard-state') || document.getElementById('tdy-guard-h')
    if (!el) return
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
    try { el.scrollIntoView({ block: 'center' }) } catch { /* no layout */ }
    el.focus({ preventScroll: true })
  }
  const flags = [
    pauseOn ? { key: 'pause', kind: 'pause', icon: 'shield', text: <><b>{pause.label}</b> until {pause.until} · your own, it does not block orders; its end is not a GO.</>, action: { label: 'Show the guard', onClick: toGuard } } : null,
    waitingTrips ? { key: 'evidence', kind: 'evidence', icon: 'warn', text: <><b>{plural(waitingTrips, 'round trip')} not counted yet</b> · in your gross; {waitingTrips === 1 ? 'it waits' : 'they wait'} for your export-boundary answers.</>, action: onBoundaries && !flatReason ? { label: 'Answer', name: `Answer export-boundary questions (${waitingTrips})`, onClick: () => onBoundaries(null) } : null } : null,
  ]
  const brokerWarn = broker.state === 'stale' || broker.simulated
  const riskPanel = risk && riskRoot ? <RiskPanel root={riskRoot} risk={risk} size={size} guard={pauseOn && guardSummary ? { ...guardSummary, pause } : guardSummary} onOpenCheck={onOpenCheck} onShowGuard={guardCard ? toGuard : null} /> : null

  return (
    <div className="tdy desk desk--scalper">
      {/* ── the desk header: what needs you, where now sits in today's window, and the current state as one status strip ── */}
      <DeskHeader icon="desk" title="Scalper desk" headingId="desk-scalper-h"
        sub={`${closed ? 'After the close: review the day, then prepare the next session.' : 'The check, your plan and your guard.'} Advisory only — nothing here places, blocks or confirms an order.`}
        flags={<DeskFlags items={flags} />}
        advisory="Advisory only — nothing here places, blocks or confirms an order."
        note={brokerNote && !brokerWarn ? brokerNote : null}
        band={windowGate ? <SessionBand gate={windowGate} nowMin={nowMin} headline={ws ? ws.headline : 'Market status unavailable'} countdown={ws ? ws.countdown : null} /> : null}
        customize={<DeskCustomize desk="scalper" layout={layout} fixedNote="Always shown: Session Check, the daily trading review, data maintenance and the Discipline guard (your voluntary pause lives there)." />}>
        <section className="today-session tdy-ctx" aria-labelledby="today-session-h">
          <h3 id="today-session-h" className="lab-vh">Current state</h3>
          <div className="tdy-ctx__chips desk-stat">
            <span className="desk-stat__i tdy-ctx__line"><span className="tdy-ctx__clock">{clock} · </span>ES trade date <b>{tradeDate}</b></span>
            {accountName ? <span className="today-pill desk-stat__i" data-testid="today-account">Account: <b>{accountName}</b>{accountArchived ? <span className="tdy-muted"> · archived, read-only</span> : null}</span> : null}
            <span className={`today-pill desk-stat__i ${windowOpen ? 'today-pill--open' : 'today-pill--closed'}`}>
              <span aria-hidden="true">{windowOpen ? '●' : '○'} </span>Session window: <b>{ws ? ws.headline : '—'}</b>{ws && ws.countdown ? <span className="tdy-muted"> · {ws.countdown}</span> : null}
            </span>
            <span className={`today-pill desk-stat__i broker-chip broker-chip--${broker.state}${broker.simulated ? ' broker-chip--sim' : ''}`} title={broker.detail}>
              {broker.label}{age ? <span className="tdy-muted"> · {age} old</span> : null}
            </span>
          </div>
          {brokerNote && brokerWarn ? <p className="tdy-ctx__note tdy-ctx__note--warn">{brokerNote}</p> : null}
        </section>
      </DeskHeader>

      {/* review work that is not saved anywhere can be lost: it stays at the top, never folded into maintenance */}
      {reviewUnsaved ? (
        <div className="tdy-alert" role="note" data-testid="today-unsaved">
          <span className="tdy-alert__text">Review has work that is not saved yet.</span>
          <button type="button" className="tdy-act" onClick={onOpenLab}>Open Review to save</button>
        </div>
      ) : null}

      {/* Visual-First Terminal V2: the centerpiece row — the session tape (your round trips on the ET clock) and beside it
          whatever carries the page's one primary: before / during the session the Session Check (with risk & guard), after
          the close the daily trading review (owner-approved order: review, then the check). On a phone that rail comes first. */}
      <div className={`term-row${reviewFirst ? ' term-row--after' : ''}`} data-testid="term-row">
        <div className="term-row__lead">
          <DayTape execSnap={execSnap} tradeDate={tradeDate} id="tdy-tape" title="Session tape"
            window={windowGate && Number.isFinite(windowGate.opensAt) ? { opensAt: windowGate.opensAt, closesAt: windowGate.closesAt } : null}
            onOpenTrip={onOpenTrip ? (t) => onOpenTrip(t) : null} onImport={onOpenLab} />
        </div>
        <div className="term-row__rail">
          {reviewFirst ? review : checkCard}
          {!reviewFirst && riskPanel}
        </div>
      </div>

      <div className={`desk-grid desk-grid--scalper${optNodes.length ? '' : ' desk-grid--two'}`}>
        <div className="desk-col desk-col--lead">{reviewFirst ? checkCard : review}</div>
        <div className="desk-col desk-col--side">
          {reviewFirst && riskPanel}
          {upkeepCard}
        </div>
        {optNodes.length ? <div className="desk-col desk-col--opt" data-testid="desk-optional">{optNodes}</div> : null}
      </div>
    </div>
  )
}
