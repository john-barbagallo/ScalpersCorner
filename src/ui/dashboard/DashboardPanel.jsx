// V2.0 Insights › DASHBOARD: a graphically rich, interactive overview of ONE account label's imported trading, every figure
// from the execution snapshot through src/dashboard/model.js (no second engine), every chart leading to the records behind
// it through the shell's existing openDay / openTrades. Device-local and read-only: nothing here writes anything. The
// owner's self-reported commitments sit in their own card, with no money in it. Execution, Patterns and Discipline stay
// the deeper reports. The panel stays mounted, so label, range and selections are as they were on the way back.
import { Fragment, useMemo, useState } from 'react'
import { DeskCustomize, useDeskLayout } from '../desk/DeskKit.jsx'
import { Icon } from '../Icon.jsx'
import { fmtTradeDate } from '../../journal/journalView.js'
import { fmtSignedCents, fmtCents } from '../../session/declaration.js'
import { dashboardModel } from '../../dashboard/model.js'
import { disciplineSummary } from '../../dashboard/discipline.js'
import { PRESETS, customRange, describeRange, clampBounds } from '../../dashboard/range.js'
import { dayFindings } from '../../review/dayFindings.js'
import { MIN_SAMPLE } from '../../review/analytics.js'
import { PERF_RULES } from '../../review/perfConfig.js'
import { CumulativeChart, DailyBars, GroupBars, Histogram, GivebackChart, ActivityChart, DisciplineCard } from './charts.jsx'
import { MonthGrid } from './MonthGrid.jsx'
import { patternsEvidence } from '../../review/patternsEvidence.js'
import { BOUNDARY_UNAVAILABLE } from '../guide/ImportReview.jsx'
import { money, moneyAbs, axisMoney, pct, plural, tone } from './chartKit.jsx'

const ALL = Object.freeze({ preset: 'all' })
// the one short reason a total does not exist; the selector's own words for each limitation are in the fee line
const whyUnknown = (net) => {
  const has = (c) => net.limitations.some((l) => l.code === c)
  if (has('crosses-range-edge')) return 'a trade crosses the edge of this range'
  if (has('rate-evidence-changed')) return 'a rate waits for you: its rows changed'
  if (has('partial')) return `no fee source for ${net.coverage.unknownDays} of ${plural(net.coverage.days, 'day')}`
  if (has('typed-not-split')) return 'a typed fee also covers trades outside this view'
  return 'no fee source: the CSV has no fees'
}
const netNote = (net) => {
  if (net.state === 'unknown') return whyUnknown(net)
  if (net.state === 'estimated') return `after estimated fees · ${net.rates.map((r) => `${r.root} ${r.text}`).join(', ')} per contract round trip`
  if (net.state === 'mixed') return `${fmtCents(net.coverage.actualFeesCents)} supplied by you + ${fmtCents(net.coverage.estimatedFeesCents)} estimated`
  return `after ${BASIS[net.basis] || 'typed fees'}`
}
const estimatedKind = (net) => net.state === 'estimated' || net.state === 'mixed'
const SHORT = { all: 'All', month: 'Month', '30d': '30 days', custom: 'Custom' }
// on a phone the five secondary charts fold behind one line; the overview, the two primary charts and the month stay open
const isPhone = () => { try { return window.matchMedia('(max-width: 599px)').matches } catch { return false } }
// Premium Cockpit V1: the secondary charts that fold on a phone (in the trader's order)
const FOLDS = new Set(['hour', 'dir', 'dist', 'give', 'act'])
const FOLD_NAME = { hour: 'hour', dir: 'long vs short', dist: 'outcomes', give: 'giveback', act: 'activity' }
function Fold({ children, ids = Object.keys(FOLD_NAME) }) {
  const [phone] = useState(isPhone)
  if (!phone) return children
  if (!children || (Array.isArray(children) && !children.length)) return null
  // the summary names only the charts behind it, in their order (review L10)
  return <details className="db-fold" data-testid="db-fold"><summary>More charts: {ids.map((id) => FOLD_NAME[id]).join(', ')}</summary><div className="db-more">{children}</div></details>
}
const BASIS = { 'day-fees': 'fees you typed per day', 'broker-summary': 'the broker summary you typed, not confirmed by the broker', supplied: 'a broker summary and day fees you typed, not confirmed by the broker' }

// desktop: every visible card in the trader's order; phone: the open cards first, the secondary charts behind one fold
function OrderedFold({ ids, slot }) {
  const [phone] = useState(isPhone)
  if (!phone) return <>{ids.map(slot)}</>
  const folded = ids.filter((id) => FOLDS.has(id))
  return <>{ids.filter((id) => !FOLDS.has(id)).map(slot)}<Fold ids={folded}>{folded.map((id) => <Fragment key={id}>{slot(id)}</Fragment>)}</Fold></>
}

// Final polish (2026-11-20): while round trips exist but NONE is counted, the charts built only from counted round trips
// (hour, direction, outcomes, giveback) would each be an empty "0 counted" card — they sit behind one disclosure that
// names them and says why, at every width (still one tap away, in the trader's order). The rest stays open.
const NEEDS_COUNTED = new Set(['hour', 'dir', 'dist', 'give'])
function WaitingFold({ ids, slot, imported }) {
  if (!ids.length) return null
  return (
    <details className="db-fold db-wait" data-testid="db-wait-fold">
      <summary>Charts that need counted round trips ({ids.length}): {ids.map((id) => FOLD_NAME[id]).join(', ')} — none of {plural(imported, 'round trip')} counted yet</summary>
      <div className="db-more">{ids.map((id) => <Fragment key={id}>{slot(id)}</Fragment>)}</div>
    </details>
  )
}

function Kpi({ label, value, note, toneOf = null, building = false, estimated = false, testid, na = false, noteHidden = false }) {
  return (
    <div className={`db-kpi${building ? ' db-kpi--building' : ''}${estimated ? ' db-kpi--est' : ''}${na ? ' db-kpi--na' : ''}`} data-testid={testid}>
      <dt className="db-kpi__l">{label}</dt>
      <dd className={`db-kpi__v${toneOf ? ` ex-money ${toneOf}` : ''}`}>{value}</dd>
      {note ? <dd className={noteHidden ? 'lab-vh' : 'db-kpi__n'}>{noteHidden ? ` — ${note}` : note}</dd> : null}
    </div>
  )
}

// Final polish (2026-11-20): the figures in three tiers, the same model values and words as before —
//   results   — gross, net (or why it is not known) and the round trips: the large figures;
//   measures  — fees, win rate, profit factor, averages, gross per trip, largest drop: a quieter strip;
//   not known — while NO round trip is counted, the four outcome measures are one compact group with the one reason and
//               the count behind it (never four repeated "Not known" tiles, never read as no trading).
function Kpis({ m }) {
  const k = m.kpis, s = k.stats
  const none = !s || s.n === 0
  // 2026-11-13: round trips exist but none is counted yet -> waiting for evidence (never read as no activity, never 0)
  const noneNote = k.roundTrips.n ? 'none counted yet — waiting for evidence (see above)' : 'no round trips in this range'
  const building = !none && s.building
  const guard = building ? ` · building, ${s.n} of ${MIN_SAMPLE}` : ''
  const net = k.net
  const netUnknown = net.cents == null
  const outcome = [
    <Kpi key="won" testid="db-kpi-won" label="Won (gross)" value={none ? 'Not known' : pct(s.winRate)} building={building} na={none} noteHidden={none} note={none ? noneNote : `${s.wins} of ${s.n} counted${s.scratches ? ` · ${s.scratches} flat` : ''}${guard}`} />,
    <Kpi key="pf" testid="db-kpi-pf" label="Profit factor" value={none ? 'Not known' : s.profitFactor == null ? 'None' : s.profitFactor.toFixed(2)} building={building} na={none} noteHidden={none} note={none ? null : s.profitFactor == null ? `no losing trips in ${s.n}: not defined` : `gross won ÷ gross lost${guard}`} />,
    <Kpi key="avg" testid="db-kpi-avg" label="Avg win / loss" value={none ? 'Not known' : `${s.avgWinCents == null ? '—' : fmtCents(Math.round(s.avgWinCents))} / ${s.avgLossCents == null ? '—' : fmtCents(Math.round(Math.abs(s.avgLossCents)))}`} building={building} na={none} noteHidden={none} note={none ? null : `counted trips, gross${guard}`} />,
    <Kpi key="exp" testid="db-kpi-exp" label="Gross per trip" value={none ? 'Not known' : fmtSignedCents(Math.round(s.avgCents))} toneOf={none ? null : tone(s.avgCents)} building={building} na={none} noteHidden={none} note={none ? null : `average of counted trips, before fees${guard}`} />,
  ]
  return (
    <div className="db-figs" data-testid="db-kpis">
      <div role="group" aria-label="Results"><dl className="db-kpis db-kpis--hero">
        <Kpi testid="db-kpi-gross" label="Gross P&L" value={money(k.grossCents)} toneOf={tone(k.grossCents)} note={`before fees · ${plural(k.roundTrips.n, 'round trip')}`} />
        <Kpi testid="db-kpi-net" label={net.labels.net} estimated={estimatedKind(net)} na={netUnknown} value={netUnknown ? 'Not known' : money(net.cents)} toneOf={tone(net.cents)} note={netNote(net)} />
        <Kpi testid="db-kpi-trips" label="Round trips" value={String(k.roundTrips.n)} note={`${k.roundTrips.counted} counted${k.roundTrips.notProven ? ` · ${k.roundTrips.notProven} not proven` : ''} · rebuilt from your CSV, not official`} />
      </dl></div>
      <div role="group" aria-label="Measures"><dl className={`db-kpis db-kpis--sec${none ? ' db-kpis--few' : ''}`}>
        <Kpi testid="db-kpi-fees" label={net.labels.fees} estimated={estimatedKind(net)} na={net.feesCents == null} value={net.feesCents == null ? 'Not known' : fmtCents(net.feesCents)} note={net.state === 'unknown' ? 'no fee source for this range' : `${net.coverage.actualDays} of ${plural(net.coverage.days, 'day')} supplied by you · ${net.coverage.estimatedDays} estimated${net.coverage.contractsEstimated ? ` on ${plural(net.coverage.contractsEstimated, 'contract round trip')}` : ''}`} />
        {none ? null : outcome}
        <Kpi testid="db-kpi-drop" label="Largest drop, day closes" value={k.drawdown ? `−${moneyAbs(k.drawdown.cents)}` : 'None'} toneOf={k.drawdown ? 'neg' : null} note={`cumulative gross, not an account drawdown · within one day ${k.dayDrop.cents == null ? 'not known' : k.dayDrop.cents ? `−${axisMoney(k.dayDrop.cents)}` : 'none'}${k.dayDrop.unknownDays && k.dayDrop.cents != null ? ` (${plural(k.dayDrop.unknownDays, 'day')} not known)` : ''}`} />
      </dl></div>
      {none ? (
        <div className="db-na" role="group" aria-labelledby="db-na-h" data-testid="db-kpi-waiting">
          <p id="db-na-h" className="db-na__h">Not known yet: {k.roundTrips.n ? `none of ${plural(k.roundTrips.n, 'round trip')} in this range is counted` : 'no round trips in this range'}</p>
          <dl className="db-na__list">{outcome}</dl>
          <p className="db-na__why">{k.roundTrips.n ? 'These need counted round trips (proven boundaries). The note above says why and what resolves it; gross and the round-trip count already include every trip.' : 'Choose another range or import a CSV that covers it.'}</p>
        </div>
      ) : null}
    </div>
  )
}

// 2026-11-13 guided review: imported round trips that are not counted yet, said ONCE above the figures with the reason
// and the one action that can resolve it (the same statuses as Patterns; review/patternsEvidence.js) — so an empty chart
// or a "Not known" tile never reads as no trading.
function EvidenceNote({ a, onFlatCheck, flatReason, boundaryKeys }) {
  const e = patternsEvidence(a)
  const known = !boundaryKeys || boundaryKeys.known !== false
  const waitingIn = (keys) => (keys ? (a.list || []).filter((t) => t.status === 'check' && t.checkKey && keys.has(t.checkKey)).length : 0)
  const askable = !boundaryKeys ? e.waiting.check : known ? waitingIn(boundaryKeys.liveKeys) : 0
  const saidNo = boundaryKeys && known ? waitingIn(boundaryKeys.answeredKeys) : 0
  if (!e.notCounted) return null
  const w = e.waiting
  const why = [
    w.check ? `${plural(w.check, 'round trip')} on the first or last traded day of an export (the export-boundary questions)` : null,
    w.edge ? `${plural(w.edge, 'round trip')} at a file edge (a wider export resolves ${w.edge === 1 ? 'it' : 'them'})` : null,
    w.provisional ? `${plural(w.provisional, 'round trip')} with same-second fills the CSV cannot order` : null,
    w.ineligible ? `${plural(w.ineligible, 'round trip')} with unreadable or shared fill ids` : null,
  ].filter(Boolean)
  return (
    <div className="ex-card db-evidence" role="note" data-testid="db-evidence">
      <p className="ex-note"><b className="db-evidence__h">{e.notCounted} of {plural(e.imported, 'imported round trip')} {e.notCounted === 1 ? 'is' : 'are'} not counted yet</b> <span className="ex-sub">(all imported days of this label, whatever the range)</span><b>.</b> Gross, fees and the daily bars include every round trip; win rate, averages, groups and the charts that need trade outcomes use counted round trips only. Not counted: {why.join('; ')}.</p>
      {/* final polish: counted against imported, drawn and said (an imported trip is never read as no trade) */}
      <div className="db-evidence__meter" data-testid="db-evidence-meter">
        <span className="db-evidence__bar" aria-hidden="true"><span style={{ width: `${e.imported ? Math.round(((e.imported - e.notCounted) / e.imported) * 100) : 0}%` }} /></span>
        <span className="db-evidence__count"><b>{e.imported - e.notCounted}</b> counted · <b>{e.notCounted}</b> waiting · {plural(e.imported, 'imported round trip')}</span>
      </div>
      {askable && onFlatCheck && !flatReason ? <p className="ex-actions"><button type="button" className="lab-btn" onClick={() => onFlatCheck(a.account)} data-testid="db-flat-check">Answer export-boundary questions ({askable})</button></p> : null}
      {saidNo && onFlatCheck && !flatReason ? <p className="ex-note" data-testid="db-flat-answered">You answered No or Not sure for {saidNo === 1 ? 'one of them' : `${saidNo} of them`}, so {saidNo === 1 ? 'it stays' : 'they stay'} unproven. <button type="button" className="ex-link" onClick={() => onFlatCheck(a.account)}>Review your answers</button></p> : null}
      {w.check && !known && onFlatCheck && !flatReason ? <p className="ex-note" data-testid="db-flat-not-ready">The export-boundary questions for these appear in Review once it has finished reading this history.</p> : null}
      {w.check && flatReason ? <p className="ex-note" data-testid="db-flat-unavailable">{BOUNDARY_UNAVAILABLE[flatReason]}</p> : null}
    </div>
  )
}

// the fee state in words: what the figures rest on, what is unavailable and why, and the way to set a rate
function FeeLine({ net, account, onOpenCalibration }) {
  return (
    <div className="db-fee" data-testid="db-fee-line">
      <p className="db-fee__t"><b>{net.labels.fees}.</b> {net.state === 'unknown' ? 'Charts stay gross; no fee is shown as $0.' : net.state === 'actual' ? (net.typedOnly ? 'From the fees you typed. Charts stay gross.' : 'From the figures you typed, compared with your CSV and not confirmed by the broker. Charts stay gross.') : <>{net.state === 'mixed' ? 'Part supplied by you, part an estimate from ' : 'An estimate from '}{net.rates.length ? net.rates.map((r) => `${r.root} ${r.text} per contract round trip${r.source === 'manual' ? ' (set by you)' : ' (your calibrated rate)'}`).join(', ') : 'your approved rate'}, not your broker's figure. Charts stay gross.</>}
        {onOpenCalibration && net.state !== 'actual' ? <> <button type="button" className="ex-link" onClick={() => onOpenCalibration(account)}>Commission calibration</button></> : null}</p>
      {net.limitations.length ? <details className="db-fee__more"><summary>What limits this ({net.limitations.length})</summary><ul>{net.limitations.map((l) => <li key={l.code}>{l.text}</li>)}</ul></details> : null}
    </div>
  )
}

function Findings({ block, day, onOpenDay, onOpenTrades }) {
  const f = useMemo(() => dayFindings(block.account, block.list, day, { fmt: fmtSignedCents, fmtAbs: fmtCents }), [block, day])
  return (
    <section className="db-chart db-find" aria-labelledby="db-find-h" data-testid="db-find">
      <div className="db-chart__head"><h3 id="db-find-h" className="db-chart__t" tabIndex={-1}>Latest session in this range</h3><span className="db-chart__stamp">{fmtTradeDate(day)}</span></div>
      {f.findings.length ? (
        <ul className="db-find__list">{f.findings.map((x) => (
          <li key={x.key}><b>{x.title}</b><span className="db-find__d"> {x.detail}{x.unchecked ? <> · <span className="ex-find__warn">{x.unchecked} of {plural(x.n, 'trade')} not proven yet</span></> : null}</span> {x.tripKeys && x.tripKeys.length ? <button type="button" className="ex-link" onClick={() => onOpenTrades({ label: `${x.title} (${fmtTradeDate(day)})`, tripKeys: x.tripKeys, n: x.tripKeys.length })}>Show these trades</button> : null}</li>
        ))}</ul>
      ) : <p className="ex-sub">Nothing stood out under the Daily review’s rules. That describes the session; it is not a verdict on it.</p>}
      <p className="dn__row"><button type="button" className="ex-link" onClick={() => onOpenDay(day)}>Review this day, reflect and set a commitment</button></p>
    </section>
  )
}

function Method() {
  return (
    <details className="ex-more ex-method db-method" data-testid="db-method">
      <summary>How these figures are worked out</summary>
      <ul className="db-method__list">
        <li><b>Source.</b> Your imported CSV (Tradovate Performance or NinjaTrader Executions) for this label, on this device: the figures Insights › Execution shows, cut to the range. The label is yours and is not broker-verified.</li>
        <li><b>Trading date.</b> A trading day starts at 18:00 ET and takes the next date; a round trip belongs to the trading date of its exit. Ranges compare trading dates.</li>
        <li><b>Gross.</b> Every round trip in the range, including those not proven, before fees. Daily bars add up to it and the curve ends at it.</li>
        <li><b>Fees and net.</b> Four states, from Commission calibration, named on the tiles. User-supplied: every day has a broker summary you typed that matches your CSV, or a fee you typed; the app never confirms these with the broker. Estimated: every day has your approved rate, contract round trips × rate, one figure per day and instrument. Mixed: both, so the total is part estimated. Unknown: any day has no source, so there is no total and no net. A fee typed for a day with a trade open past the edge of the range is not used. Every chart here stays gross.</li>
        <li><b>Counted.</b> Round trips whose flat-to-flat boundary is proven by your files or your own flat check. Win rate, averages, profit factor and every group use these only.</li>
        <li><b>Sample guards.</b> A group under {PERF_RULES.SHOW_MIN_N} round trips shows its count and no figures; under {PERF_RULES.RANK_MIN_N} it is marked building. These are counts of what happened, never a prediction.</li>
        <li><b>Largest drop.</b> The biggest fall of the cumulative gross from an earlier high, measured at day closes and starting from $0 at the start of the range. Execution’s “Biggest drop within a day” measures inside single days.</li>
        <li><b>Giveback.</b> The session’s best cumulative closed-trade point minus its close. A session holding a round trip not counted has no known path and is counted as not known.</li>
        <li><b>Fees, mixed contracts.</b> Fees are never split across trades. Dollars of different contracts (ES and MES, or NQ and MNQ) add up as dollars; a label holding more than one is named above.</li>
      </ul>
    </details>
  )
}

export default function DashboardPanel({ snap, tradeDate, onFlatCheck = null, flatReason = null, boundaryKeys = null, discipline = null, historyArchived = false, onOpenCalibration = null, onOpenLab, onOpenDay, onOpenTrades, onOpenCommitments, onOpenTab, layoutScope = null }) {
  // Premium Cockpit V1 (Performance desk): the optional cards in the trader's order, hidden ones never mounted; the
  // filters, the evidence note, the KPI tiles, the fee line and the two primary charts are fixed (desk/deskLayout.js)
  const layout = useDeskLayout(layoutScope, 'performance')
  const accounts = snap && snap.status === 'ready' ? snap.accounts : []
  const [pick, setPick] = useState(null)
  const [range, setRange] = useState(ALL)
  const a = accounts.find((x) => x.account === pick) || accounts[0] || null
  const m = useMemo(() => (a ? dashboardModel(a, range, { tradeDate }) : null), [a, range, tradeDate])
  // V2.1: the discipline rows stay inside this history's own evaluation period (dashboard/range.js clampBounds)
  const disc = useMemo(() => (m ? disciplineSummary(discipline, clampBounds(m.bounds, a.coverage, historyArchived), m.account) : null), [discipline, m, a, historyArchived])
  const scoped = (chart) => ({
    day: (day) => onOpenDay && onOpenDay(day, a.account, chart),
    trades: (g) => onOpenTrades && onOpenTrades({ account: a.account, keys: g.tripKeys, label: g.label, from: chart }),
  })
  const changed = range.preset !== 'all' || (pick != null && accounts[0] && pick !== accounts[0].account)
  const reset = () => { setRange(ALL); setPick(null); setTimeout(() => { const h = document.getElementById('db-h'); if (h) h.focus() }, 0) } // the button goes away: focus must not fall to the page
  // new data under the same bounds (a flat check, a re-import) resets selections too: an index must not land on another item
  const stateKey = m ? `${m.account}|${m.bounds.from}|${m.bounds.to}|${m.kpis.grossCents}|${m.kpis.roundTrips.n}|${m.kpis.roundTrips.counted}` : 'none'
  const symbols = m ? [...new Set(m.trips.map((t) => t.symbol))].sort() : []
  const roots = new Set(symbols.map((x) => x.replace(/[FGHJKMNQUVXZ]\d+$/, '')))
  return (
    <section className="panel db" aria-labelledby="db-h" data-testid="dashboard">
      <p className="desk-tag"><Icon name="desk" size={16} />Performance desk · understand the results</p>
      <h2 id="db-h" tabIndex={-1}>Dashboard <span className="ex-sub">— from your imported CSV</span></h2>
      {!snap ? (
        <div className="ex-empty db-empty--art" data-testid="db-empty">
          {/* Visual-First Terminal V2: the shape of the desk to come, dashed and said to be a placeholder (no data drawn) */}
          <svg className="db-empty__art" viewBox="0 0 400 120" aria-hidden="true" preserveAspectRatio="none"><path d="M10 100 L70 84 L130 92 L190 60 L250 70 L310 38 L390 30" /><line x1="10" x2="390" y1="104" y2="104" /></svg>
          <p>No CSV history on this device yet. Import a Tradovate Performance or NinjaTrader Executions CSV in the Trade Review Lab and your cumulative P&amp;L, its drawdowns, daily bars and calendar appear here at once. The outline above is a placeholder, not data.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>Open the Trade Review Lab</button> : null}
        </div>
      ) : snap.status === 'withheld' ? (
        <div className="ex-empty" role="status" data-testid="db-withheld">
          <p>Dashboard figures are withheld: {plural(snap.failedChecks, 'reconciliation check')} failed in the Lab. Nothing is shown until the history reconciles.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>See what to do in the Lab</button> : null}
        </div>
      ) : !a ? (
        <div className="ex-empty" data-testid="db-empty"><p>This history holds no round trips yet.</p></div>
      ) : (
        <>
          <div className="db-bar-top" role="group" aria-label="Dashboard filters" data-testid="db-toolbar">
            {accounts.length > 1 ? (
              <div className="db-seg" role="group" aria-label="Account label">
                {accounts.map((x) => <button key={x.account} type="button" className={`db-segbtn${x === a ? ' db-segbtn--on' : ''}`} aria-pressed={x === a} onClick={() => setPick(x.account)}>{x.account}</button>)}
              </div>
            ) : null}
            <div className="db-seg" role="group" aria-label="Date range">
              {PRESETS.map((p) => <button key={p.key} type="button" className={`db-segbtn${range.preset === p.key ? ' db-segbtn--on' : ''}`} aria-pressed={range.preset === p.key} aria-label={p.label} onClick={() => setRange(p.key === 'custom' ? customRange(m.bounds.from, m.bounds.to) : { preset: p.key })}><span className="db-seg__l">{p.label}</span><span className="db-seg__s" aria-hidden="true">{SHORT[p.key]}</span></button>)}
            </div>
            {range.preset === 'custom' ? (
              <div className="db-dates">
                <label><span>From</span><input type="date" value={range.from} max={range.to || undefined} onChange={(e) => setRange(customRange(e.target.value, range.to))} /></label>
                <label><span>To</span><input type="date" value={range.to} min={range.from || undefined} onChange={(e) => setRange(customRange(range.from, e.target.value))} /></label>
              </div>
            ) : null}
            {changed ? <button type="button" className="ex-link db-reset" onClick={reset}>Reset filters</button> : null}
            <div className="db-cust"><DeskCustomize desk="performance" layout={layout} label="Customize charts" fixedNote="Always shown: the filters, what is not counted yet, the figures with their fee state, and the cumulative and daily charts. On a phone, the hour, direction, outcome, giveback and activity charts sit behind one More charts fold, in this order." /></div>
          </div>
          <p className="db-ctx" data-testid="db-context" role="status">
            <b>{a.account}</b> <span className="ex-sub">(your label, not broker-verified)</span> · {describeRange(m.bounds)} · {plural(m.kpis.tradingDays, 'trading day')} · {plural(m.kpis.roundTrips.n, 'round trip')}{m.kpis.roundTrips.notProven ? ` (${m.kpis.roundTrips.notProven} not proven)` : ''} {symbols.length ? ` · ${symbols.join(', ')}` : ''}{roots.size > 1 ? ' · mixed contracts' : ''}
            {accounts.length > 1 ? <span className="ex-sub"> · one label at a time, never combined</span> : null}
          </p>
          {snap.history && snap.history.archived ? <p className="ex-warn" role="note" data-testid="db-archived">This is an <b>archived</b> history{snap.history.label ? ` (${snap.history.label})` : ''} opened in the Lab, not your current account.</p> : null}
          {m.empty ? (
            <div className="ex-empty" data-testid="db-range-empty">
              <p>No rows in {describeRange(m.bounds)} for this label. Your exports cover {a.coverage.firstDay ? describeRange({ from: a.coverage.firstDay, to: a.coverage.lastDay }) : 'no dates'}. That does not mean $0: it may be no trading or a missing export.</p>
              <button type="button" className="lab-btn" onClick={reset}>Show all history</button>
            </div>
          ) : (
            <>
              <EvidenceNote a={a} onFlatCheck={onFlatCheck} flatReason={flatReason} boundaryKeys={boundaryKeys} />
              {/* Visual-First Terminal V2: the cumulative chart leads (with its underwater pane and readout); the figures sit
                  beside it as a rail on a wide screen, below it on a narrower one */}
              <div className="db-term" data-testid="db-term">
                <div className="db-term__lead"><CumulativeChart key={`c${stateKey}`} model={m} onOpenDay={scoped('db-cum-h').day} /></div>
                <div className="db-term__rail">
                  <Kpis m={m} />
                  <FeeLine net={m.kpis.net} account={a.account} onOpenCalibration={onOpenCalibration} />
                </div>
              </div>
              {(() => {
                const card = {
                  month: () => <MonthGrid key={`m${stateKey}`} days={a.days} coverage={a.coverage} bounds={m.bounds} tradeDate={tradeDate} onOpenDay={scoped('db-month-h').day} />,
                  hour: () => <GroupBars key={`h${stateKey}`} id="db-hour" title="By hour of entry (ET)" sub={`Total gross of counted round trips by the hour they were entered. Under ${PERF_RULES.SHOW_MIN_N} trips a row shows only its count; under ${PERF_RULES.RANK_MIN_N} it says building.`} groups={m.hours.map((h) => ({ ...h, rowLabel: `${h.key}:00` }))} model={m} onOpenTrades={scoped('db-hour-h').trades} />,
                  dir: () => <GroupBars key={`l${stateKey}`} id="db-dir" title="Long vs short" sub="Total gross, count, wins and losses of counted round trips by direction. An observation, not a recommendation." groups={m.direction} model={m} onOpenTrades={scoped('db-dir-h').trades} />,
                  dist: () => <Histogram key={`b${stateKey}`} model={m} onOpenTrades={scoped('db-dist-h').trades} />,
                  give: () => <GivebackChart key={`g${stateKey}`} model={m} onOpenDay={scoped('db-give-h').day} />,
                  act: () => <ActivityChart key={`a${stateKey}`} model={m} onOpenDay={scoped('db-act-h').day} onOpenTrades={scoped('db-act-h').trades} />,
                  find: () => <Findings key={`f${stateKey}`} block={a} day={m.days[m.days.length - 1].day} onOpenDay={scoped('db-find-h').day} onOpenTrades={scoped('db-find-h').trades} />,
                  disc: () => <DisciplineCard key={`s${stateKey}`} summary={disc} onOpenCommitments={onOpenCommitments} />,
                }
                const slot = (id) => <div key={id} className="db-slot" data-panel={id}>{card[id]()}</div>
                const shown = layout.visible
                const noneCounted = m.kpis.roundTrips.n > 0 && m.kpis.roundTrips.counted === 0
                const waiting = noneCounted ? shown.filter((id) => NEEDS_COUNTED.has(id)) : []
                const vis = noneCounted ? shown.filter((id) => !NEEDS_COUNTED.has(id)) : shown
                // the daily bars are fixed (always shown) and open the grid; the optional cards follow in the trader's order
                return (
                  <>
                    <div className="db-more" data-testid="db-cards">
                      <div className="db-slot" data-panel="daily"><DailyBars key={`d${stateKey}`} model={m} onOpenDay={scoped('db-daily-h').day} /></div>
                      {vis.filter((id) => !FOLDS.has(id)).length === vis.length ? vis.map(slot) : (
                        <OrderedFold ids={vis} slot={slot} />
                      )}
                      <WaitingFold ids={waiting} slot={slot} imported={m.kpis.roundTrips.n} />
                    </div>
                    {shown.length ? null : <p className="ex-sub db-allhidden" data-testid="db-all-hidden">Every optional chart is hidden. Customize charts brings them back.</p>}
                  </>
                )
              })()}
              <p className="db-links" data-testid="db-links">Go deeper: <button type="button" className="ex-link" onClick={() => onOpenTab('execution')}>Execution</button> · <button type="button" className="ex-link" onClick={() => onOpenTab('patterns', a.account)}>Patterns</button> · <button type="button" className="ex-link" onClick={() => onOpenTab('discipline')}>Discipline</button></p>
              <Method />
            </>
          )}
        </>
      )}
    </section>
  )
}
