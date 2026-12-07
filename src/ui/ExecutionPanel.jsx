// V1.4 Insights → EXECUTION: what the imported Performance CSV establishes on its own, available as soon as the Trade
// Review Lab's history reconciles — no trade-by-trade confirmation. Reads the Lab's execution snapshot (labBridge;
// review/executionSnapshot.js) and shows each figure with its source and coverage:
//   * GROSS before fees unless typed day fees or a matching broker summary cover every day (then net, with its basis);
//   * the account is the owner's own label, never broker-verified; the boundary status of every round trip is counted;
//   * provisional round trips are listed apart; below the sample size every rate is marked "building".
// Device-local: nothing here is stored in the cloud. Discipline figures (stops, R, rules) stay in the panels below.
// V1.5 (workspace): Level 1 = the scope line + key figures first, the method in a <details>; Level 2 = investigate —
// each trading date opens that date's trades in Journal › CSV trades (onOpenDay), and the boundary card is compact
// (counts and reasons always visible, the long explanations on request). No figure, count or basis changes here.

import { useId, useState } from 'react'
import { fmtSignedCents, fmtCents } from '../session/declaration.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { BOUNDARY_TEXT, boundaryOf } from './executionText.js'
import { REENTRY_METRICS } from '../review/reentryMetrics.js'
import { BOUNDARY_UNAVAILABLE } from './guide/ImportReview.jsx'
import { dayNetState } from '../review/dayNet.js'

const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const short = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')

function Kpi({ label, value, note, building, tone }) {
  return (
    <div className={`ex-kpi${building ? ' ex-kpi--building' : ''}`}>
      <dt className="ex-kpi__label">{label}</dt>
      <dd className={`ex-kpi__v${tone ? ` ex-money ${tone}` : ''}`}>{value}</dd>
      {note || building ? <dd className="ex-kpi__note">{note}{building ? ' · building' : ''}</dd> : null}
    </div>
  )
}
const tone = (c) => (c == null ? '' : c < 0 ? 'neg' : c > 0 ? 'pos' : '')
const DAYS_SHOWN = 7

// no supplied net in the snapshot's own figures: the fee selector's figure for this label, in its own words, or null
const estimateOf = (a) => (a.money.netCents == null && a.feeLedger && a.feeLedger.state !== 'unknown' ? a.feeLedger : null)
const estimateNote = (v) => (v.state === 'estimated' ? `after ${fmtCents(v.feesCents)} estimated fees (${v.rates.map((r) => `${r.root} ${r.text}${r.source === 'manual' ? ', set by you' : ''}`).join('; ')} per contract round trip)`
  : v.state === 'mixed' ? `after ${fmtCents(v.coverage.actualFeesCents)} supplied and ${fmtCents(v.coverage.estimatedFeesCents)} estimated fees`
    : `after ${fmtCents(v.feesCents)} fees you supplied, not confirmed by the broker`)

function netNote(m) {
  const f = m.fees
  if (m.netCents != null) return m.netBasis === 'broker-summary' ? `after ${fmtCents(f.feesCents)} fees from your broker summary` : `after ${fmtCents(f.feesCents)} fees you typed for ${plural(f.days, 'day')}`
  if (f.withheldDays) return `the fee typed for ${plural(f.withheldDays, 'date')} also covers another account's trades — no net for this account`
  if (f.knownDays) return `fees typed for ${f.knownDays} of ${plural(f.days, 'day')} — no net until every day has its fee`
  return 'no fees entered — the CSV has none; add day fees or a broker summary in the Lab'
}

// Why Insights and the Lab's Overview can show different win/loss figures for the same CSV: the Lab counts every rebuilt
// round trip but same-second ones; Insights counts only boundary-proven ones. The gap is counted by reason here (short);
// the notes below say what each reason means. The Lab's Overview opens on the latest import, so its scope is named.
const GAP = [['check', 'waiting for your flat check'], ['edge', 'at a file edge'], ['ineligible', 'with fill ids the CSV cannot tell apart']]
function VsLab({ a }) {
  const b = a.coverage.boundary || {}
  const lab = a.coverage.labSettled
  if (!Number.isInteger(lab)) return null
  const gap = GAP.filter(([k]) => b[k])
  return (
    <p className="ex-note" data-testid="ex-vs-lab">
      <b>Compared with the Lab:</b> the Lab’s Overview, with its scope set to All, counts {plural(lab, 'round trip')} in win/loss; Insights counts <b>{a.coverage.counted}</b>.
      {gap.length
        ? <> Not counted in Insights: {gap.map(([k, why]) => `${b[k]} ${why}`).join(' · ')}. Gross is the same in both.</>
        : <> The same round trips, so the win/loss figures agree.</>}
      {b.provisional ? <> Both leave out {plural(b.provisional, 'round trip')} with fills in the same second.</> : null}
    </p>
  )
}

function Boundary({ a, ownerFlat }) {
  const counts = { proven: 0, owner: 0, check: 0, edge: 0, provisional: 0, ineligible: 0 }
  const ap = a.apart
  for (const t of a.list) counts[boundaryOf(t, ownerFlat)]++
  const rows = Object.entries(counts).filter(([, n]) => n)
  return (
    <div className="ex-card" data-testid="ex-boundary">
      <h3 className="ex-card__h">How sure are these trades?</h3>
      <ul className="ex-chips">
        {rows.map(([k, n]) => <li key={k} className={`ex-chip ex-chip--${k}`}>{n} · {BOUNDARY_TEXT[k].short}</li>)}
      </ul>
      <p className="ex-note">
        Win/loss, time and sequence figures count the <b>{a.coverage.counted}</b> round trip{a.coverage.counted === 1 ? '' : 's'} whose start and end are proven
        (by your files, or by your flat check — owner-confirmed, not broker-verified).
        {ap.n ? <> The other {ap.n} are described apart: gross {fmtSignedCents(ap.grossCents)} ({ap.wins} up, {ap.losses} down) — in the gross total, never as complete round trips.</> : null}
      </p>
      <VsLab a={a} />
      {counts.check || counts.edge || counts.provisional || counts.ineligible ? (
        <details className="ex-more">
          <summary>What each status means</summary>
          {counts.check ? (
            <p className="ex-note">
              {plural(counts.check, 'round trip')} on the first or last trading day of a file: a Performance CSV cannot show a position
              open before it or still open after it. One flat check (were you flat before and after?) per account, contract and file
              proves them; until then they are not counted in the win/loss figures.
            </p>
          ) : null}
          {counts.edge ? <p className="ex-note">{plural(counts.edge, 'round trip')} at a file edge the files cannot resolve (a position carried in or still open): gross counted, grouping not proven.</p> : null}
          {counts.provisional ? <p className="ex-note">{plural(counts.provisional, 'round trip')} with fills in the same second (order not proven).</p> : null}
          {counts.ineligible ? <p className="ex-note">{plural(counts.ineligible, 'round trip')} whose fill ids are unreadable or shared.</p> : null}
        </details>
      ) : null}
    </div>
  )
}

function Days({ a, onOpenDay }) {
  const netBasis = a.money.netBasis
  const feeOf = (day) => (a.feeLedger ? a.feeLedger.days.find((x) => x.day === day) || null : null)
  const [all, setAll] = useState(false)
  const days = [...a.days].reverse()
  const shown = all ? days : days.slice(0, DAYS_SHOWN)
  return (
    <div className="ex-card">
      <h3 className="ex-card__h">By trading date <span className="ex-sub">(a trading day starts 6 pm ET)</span></h3>
      <ul className="ex-days" id="ex-days-list">
        {shown.map((d) => (
          <li key={d.day} className="ex-day">
            <div className="ex-day__top">
              <b>{fmtTradeDate(d.day)}</b>
              <span className={`ex-money ${d.grossCents < 0 ? 'neg' : d.grossCents > 0 ? 'pos' : ''}`}>{fmtSignedCents(d.grossCents)} <span className="ex-sub">gross</span></span>
              {onOpenDay ? (
                <button type="button" className="ex-link ex-day__open" onClick={() => onOpenDay(d.day, a.account)} aria-label={`Open the ${plural(d.trips, 'trade')} of ${fmtTradeDate(d.day)} in Journal, CSV trades`}>
                  {plural(d.trips, 'trade')} <span aria-hidden="true">→</span>
                </button>
              ) : null}
            </div>
            <div className="ex-day__meta">
              {plural(d.trips, 'round trip')} · {d.wins} won · {d.losses} lost{d.scratches ? ` · ${d.scratches} break-even` : ''}{d.notCounted ? ` · ${d.notCounted} not counted (start or end not proven)` : ''}
            </div>
            <div className="ex-day__meta">
              {((n) => n.kind === 'net' ? <>Net {fmtSignedCents(n.netCents)} after {fmtCents(n.feesCents)} fees</> : n.kind === 'estimated' ? <>Estimated net {fmtSignedCents(n.netCents)} after {fmtCents(n.feesCents)} estimated fees</> : n.kind === 'summary-day' ? <>Net {fmtSignedCents(n.netCents)} after {fmtCents(n.feesCents)} fees from your broker summary for this day (user-supplied)</> : n.kind === 'period' ? 'In your broker summary total (whole period, not per day)' : n.why === 'withheld' ? 'Fee typed for this date also covers another account: no net' : n.why === 'summary-range' ? 'Fees come from your broker summary (whole range, not per day)' : 'Fees not entered: no net')(dayNetState(d, feeOf(d.day), netBasis))}
              {d.givebackCents != null && d.givebackCents > 0 ? <> · gave back {fmtCents(d.givebackCents)} from the best closed point</> : null}
              {d.pathUnavailable ? ' · drop and giveback not known (a trade not counted)' : ''}
            </div>
          </li>
        ))}
      </ul>
      {days.length > DAYS_SHOWN ? (
        <button type="button" className="ex-link" aria-expanded={all} aria-controls="ex-days-list" onClick={() => setAll((v) => !v)}>
          {all ? `Show the latest ${DAYS_SHOWN} dates only` : `Show all ${days.length} dates`}
        </button>
      ) : null}
    </div>
  )
}

function Buckets({ title, rows, caption }) {
  const id = useId()
  if (!rows.length) return null
  return (
    <div className="ex-card">
      <h3 className="ex-card__h" id={id}>{title}</h3>
      <ul className="ex-buckets" aria-labelledby={id}>
        {rows.map((b) => (
          <li key={b.key} className="ex-bucket">
            <span className="ex-bucket__label">{b.label}</span>
            <span className="ex-bucket__n">{plural(b.n, 'trip')}</span>
            {b.status === 'hidden' ? <span className="ex-sub">too few to show</span>
              : <span className={`ex-money ${b.totalCents < 0 ? 'neg' : b.totalCents > 0 ? 'pos' : ''}`}>{fmtSignedCents(b.totalCents)} · {pct(b.winRate)} won{b.status === 'building' ? ' · building' : ''}</span>}
          </li>
        ))}
      </ul>
      {caption ? <p className="ex-note">{caption}</p> : null}
    </div>
  )
}

function Sequence({ a }) {
  const s = a.sequence
  const g = s.giveback
  return (
    <div className="ex-card">
      <h3 className="ex-card__h">Sequence within each session</h3>
      <ul className="ex-facts">
        <li>Longest run: <b>{plural(s.streaks.win, 'winning trip')}</b> · <b>{plural(s.streaks.loss, 'losing trip')}</b> in a row</li>
        <li>Sessions that were up on closed trades: <b>{g.peakedAboveZero}</b> of {g.sessions - g.pathUnavailable}{g.givebackCents ? <> · gave back {fmtCents(g.givebackCents)} in total from those peaks</> : null}{g.peakedThenRed ? <> · {g.peakedThenRed} finished below 0</> : null}{g.pathUnavailable ? <> · {plural(g.pathUnavailable, 'session')} left out (a trade not counted)</> : null}</li>
        {s.reentry.pairs ? (
          <li data-testid="ex-reentry-metric">{REENTRY_METRICS['next-trade'].name}: <b>{plural(s.reentry.pairs, 'pair')}</b> of consecutive trades{s.reentry.enteredBeforePrevClosed ? <> · {s.reentry.enteredBeforePrevClosed} entered before the previous one closed</> : null}</li>
        ) : null}
        {s.reentry.groups.filter((x) => x.n).map((x) => (
          <li key={x.key}>{x.label}: <b>{plural(x.n, 'next trade')}</b>, {fmtSignedCents(x.totalCents)} together{x.sizedUp ? `, ${x.sizedUp} sized up` : ''}</li>
        ))}
      </ul>
      <p className="ex-note" data-testid="ex-reentry-note">{REENTRY_METRICS['next-trade'].definition} Patterns › Sequence counts a different figure ({REENTRY_METRICS['after-close'].name.toLowerCase()}, proven sessions only), so its numbers can differ. From the fill timestamps only. Whether a re-entry was part of the same trading idea is yours to say (Trade Ideas in the Lab).</p>
    </div>
  )
}

function AccountExecution({ a, history, ownerFlat, onFlatCheck, flatReason, boundaryKeys, onOpenDay }) {
  const c = a.coverage, m = a.money, t = a.trips
  const building = t.building
  const needCheck = a.list.filter((x) => boundaryOf(x, ownerFlat) === 'check').length
  // of those, the ones whose questions are still waiting (not answered No / Not sure): only these are asked for again
  const known = !boundaryKeys || boundaryKeys.known !== false
  const waitingIn = (keys) => (keys ? a.list.filter((x) => boundaryOf(x, ownerFlat) === 'check' && x.checkKey && keys.has(x.checkKey)).length : 0)
  const askable = !boundaryKeys ? needCheck : known ? waitingIn(boundaryKeys.liveKeys) : 0
  // "you answered No / Not sure" only for trips whose check the owner really answered that way (re-review N2/N3)
  const saidNo = boundaryKeys && known ? waitingIn(boundaryKeys.answeredKeys) : 0
  return (
    <div className="ex-account" data-testid="ex-account">
      <p className="ex-scope" data-testid="ex-coverage">
        {history && history.label ? <>History “{history.label}” · </> : null}<b>{a.account}</b> <span className="ex-sub">(your label — not broker-verified)</span> · {plural(c.rows, 'platform row')} → {plural(c.trips, 'round trip')} ·{' '}
        {plural(c.days, 'trading date')}{c.firstDay ? ` (${short(c.firstDay)}${c.lastDay !== c.firstDay ? ` – ${short(c.lastDay)}` : ''})` : ''} · {plural(c.files, 'file')} · {c.symbols.join(', ')}
      </p>
      <dl className="ex-kpis">
        <Kpi label="Gross P&L" value={fmtSignedCents(m.grossCents)} tone={tone(m.grossCents)} note="before fees" />
        {estimateOf(a) ? ((v) => <Kpi label={v.labels.net} value={fmtSignedCents(v.state === 'actual' ? v.actualNetCents : v.estimatedNetCents)} tone={tone(v.state === 'actual' ? v.actualNetCents : v.estimatedNetCents)} note={estimateNote(v)} />)(estimateOf(a))
          : <Kpi label="Net P&L" value={m.netCents == null ? 'Not known' : fmtSignedCents(m.netCents)} tone={tone(m.netCents)} note={netNote(m)} />}
        <Kpi label="Won (gross)" value={pct(t.winRate)} note={`${t.wins} of ${plural(t.n, 'counted trip')}${t.scratches ? ` · ${t.scratches} break-even` : ''}${needCheck ? ` · ${needCheck} not counted yet (export-boundary questions)` : ''}`} building={building} />
        <Kpi label="Gross per trip" value={t.avgCents == null ? '—' : fmtSignedCents(Math.round(t.avgCents))} tone={tone(t.avgCents)} note="average of counted trips, before fees" building={building} />
        <Kpi label="Biggest drop within a day" value={a.sequence.drawdownCents == null ? 'Not known' : a.sequence.drawdownCents ? fmtSignedCents(-a.sequence.drawdownCents) : fmtCents(0)} tone={a.sequence.drawdownCents ? 'neg' : ''}
          note={`peak to low of closed trades, gross${a.sequence.drawdownDaysUnavailable ? ` · ${plural(a.sequence.drawdownDaysUnavailable, 'day')} left out (a trade not counted)` : ''}`} />
        <Kpi label="Avg win / loss" value={`${t.avgWinCents == null ? '—' : fmtCents(Math.round(t.avgWinCents))} / ${t.avgLossCents == null ? '—' : fmtCents(Math.round(Math.abs(t.avgLossCents)))}`} note={t.profitFactor == null ? 'no losing trip yet' : `profit factor ${t.profitFactor.toFixed(2)}`} building={building} />
      </dl>
      {building ? <p className="ex-note ex-note--building">Building: fewer than 20 counted round trips — these are counts of what happened, not a verdict.</p> : null}
      {onOpenDay || (askable && onFlatCheck && !flatReason) ? (
        <div className="ex-actions">
          {onOpenDay ? <button type="button" className="primary" onClick={() => onOpenDay(null, a.account)}>Review the {plural(a.list.length, 'trade')}</button> : null}
          {askable && onFlatCheck && !flatReason ? <button type="button" className="lab-btn" onClick={() => onFlatCheck(a.account)} data-testid="ex-flat-check">Answer export-boundary questions ({askable})</button> : null}
        </div>
      ) : null}
      {/* 2026-11-13: never a button into a check that cannot be answered from this state — say why instead */}
      {needCheck && flatReason ? <p className="ex-note" data-testid="ex-flat-unavailable">{needCheck} not counted until the export-boundary questions are answered. {BOUNDARY_UNAVAILABLE[flatReason]}</p> : null}
      {saidNo && !flatReason && onFlatCheck ? <p className="ex-note" data-testid="ex-flat-answered">{saidNo} stay unproven: you answered No or Not sure. <button type="button" className="ex-link" onClick={() => onFlatCheck(a.account)}>Review your answers</button></p> : null}
      {needCheck && !known && !flatReason && onFlatCheck ? <p className="ex-note" data-testid="ex-flat-not-ready">The export-boundary questions for these appear in Review once it has finished reading this history.</p> : null}
      <Boundary a={a} ownerFlat={ownerFlat} />
      <Days a={a} onOpenDay={onOpenDay} />
      <Buckets title="By session window (entry time, ET)" rows={a.time.sessions} />
      <Buckets title="By hour of entry (ET)" rows={a.time.hourly} caption="A group with too few trips shows its count only." />
      <Sequence a={a} />
    </div>
  )
}

export default function ExecutionPanel({ snap, ownerFlat = new Set(), onFlatCheck, flatReason = null, boundaryKeys = null, onOpenLab, onOpenDay = null }) {
  const [pick, setPick] = useState(null)
  const accounts = snap && snap.status === 'ready' ? snap.accounts : []
  const a = accounts.find((x) => x.account === pick) || accounts[0] || null
  return (
    <section className="panel ex-panel" aria-labelledby="ex-h">
      <h2 id="ex-h" tabIndex={-1}>Execution <span className="ex-sub">— from your Performance CSV</span></h2>
      <p className="ex-source">From your CSV · <b>this device</b> · not broker-verified, not stored in the cloud.</p>
      {!snap ? (
        <div className="ex-empty">
          <p>No CSV history on this device yet. Import a Tradovate Performance CSV in the Trade Review Lab and its results appear here at once.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>Open the Trade Review Lab</button> : null}
        </div>
      ) : snap.status === 'withheld' ? (
        <div className="ex-empty" role="status">
          <p>Execution figures are withheld: {plural(snap.failedChecks, 'reconciliation check')} failed in the Lab. Nothing is shown until the history reconciles.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>See what to do in the Lab</button> : null}
        </div>
      ) : (
        <>
          {accounts.length > 1 ? (
            <div className="ex-accounts" role="group" aria-label="Account label">
              {accounts.map((x) => (
                <button key={x.account} type="button" className={`ex-acct${x === a ? ' ex-acct--on' : ''}`} aria-pressed={x === a} onClick={() => setPick(x.account)}>{x.account}</button>
              ))}
              <span className="ex-sub">One account label at a time — never combined.</span>
            </div>
          ) : null}
          {snap.history && snap.history.archived ? <p className="ex-warn" role="note" data-testid="ex-archived">This is an <b>archived</b> history{snap.history.label ? ` (${snap.history.label})` : ''} opened in the Lab — not your current account.</p> : null}
          {a ? <AccountExecution a={a} history={snap.history} ownerFlat={ownerFlat} onFlatCheck={onFlatCheck} flatReason={flatReason} boundaryKeys={boundaryKeys} onOpenDay={onOpenDay} /> : null}
          {a ? (
            <details className="ex-more ex-method">
              <summary>How these figures are made</summary>
              <p className="ex-note">
                Calculated from the CSV history open on this device (Trade Review Lab), as soon as it reconciles — no trade-by-trade
                confirmation. Gross is prices × point value, before fees; net appears only when typed day fees or a matching broker
                summary cover every day. The account is your own label. Win/loss, time and sequence figures count only round trips whose
                start and end are proven; the rest stay in the gross total and are counted by reason in “How sure are these trades?”.
              </p>
            </details>
          ) : null}
        </>
      )}
    </section>
  )
}
