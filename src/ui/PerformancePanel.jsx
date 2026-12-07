// Insights → PERFORMANCE (Journal & Performance release): what the recorded trades add up to, over a chosen range of
// trade dates. Figures come from journal/performance.js (pure) over the same trusted records as the calibration tables.
// Hand-rolled SVG like the trade charts; every block shows its n and the "building" treatment under MIN_SAMPLE. No
// trend lines, projections or advice — counts and sums of what happened.

import { useId, useMemo, useState } from 'react'
import { performanceSummary, RANGES } from '../journal/performance.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { sourceMixText } from '../journal/sourceMix.js'
import { declaredNetByDate } from '../journal/declaredNet.js'
import { fmtSignedCents, fmtCents } from '../session/declaration.js'

const fmtR = (v, d = 2) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}R`)
const fmtUsd = (v) => (v == null ? '—' : `${v < 0 ? '-' : v > 0 ? '+' : ''}$${Math.abs(v).toFixed(2)}`)
const fmtPct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)

function Stat({ label, value, note, building }) {
  return (
    <div className={`pf-stat${building ? ' pf-stat--building' : ''}`}>
      <span className="pf-stat__label">{label}</span>
      <span className="pf-stat__v">{value}</span>
      {note ? <span className="pf-stat__note">{note}</span> : null}
    </div>
  )
}

function EquityChart({ points }) {
  const W = 480, H = 130, padX = 22, padY = 16
  const n = points.length
  if (!n) return <div className="reads-hint">No P&amp;L recorded in this range.</div>
  const vals = points.map((p) => p.cum)
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals)
  const span = hi - lo || 1
  const x = (i) => (n === 1 ? W / 2 : padX + (i / (n - 1)) * (W - 2 * padX))
  const y = (v) => padY + (1 - (v - lo) / span) * (H - 2 * padY)
  const last = vals[n - 1]
  return (
    <svg className="trade-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cumulative P&L over ${n} trades, ending at ${fmtUsd(last)}`}>
      <line x1={padX} x2={W - padX} y1={y(0)} y2={y(0)} className="chart-zero" />
      {n === 1 ? <circle cx={x(0)} cy={y(last)} r="3.5" className={last >= 0 ? 'chart-dot--pos' : 'chart-dot--neg'} />
        : <polyline points={vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} className={`chart-line ${last >= 0 ? 'chart-line--pos' : 'chart-line--neg'}`} />}
      <text x={padX} y={11} className="chart-axis">{fmtUsd(hi)}</text>
      <text x={padX} y={H - 3} className="chart-axis">{fmtUsd(lo)}</text>
      <text x={W - padX} y={Math.max(11, y(last) - 4)} textAnchor="end" className="chart-axis">{fmtUsd(last)}</text>
    </svg>
  )
}

function Histogram({ bins }) {
  const W = 480, H = 130, padX = 10, padTop = 12, padBot = 26
  const max = Math.max(1, ...bins.map((b) => b.n))
  const slot = (W - 2 * padX) / bins.length
  const total = bins.reduce((a, b) => a + b.n, 0)
  if (!total) return <div className="reads-hint">No R recorded in this range.</div>
  return (
    <svg className="trade-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`R distribution: ${bins.filter((b) => b.n).map((b) => `${b.n} in ${b.label}`).join(', ')}`}>
      {bins.map((b, i) => {
        const h = (b.n / max) * (H - padTop - padBot)
        const cx = padX + slot * (i + 0.5)
        return (
          <g key={b.key}>
            {b.n ? <rect x={(cx - slot * 0.38).toFixed(1)} y={(H - padBot - h).toFixed(1)} width={(slot * 0.76).toFixed(1)} height={h.toFixed(1)} className={b.sign < 0 ? 'chart-bar--neg' : b.sign > 0 ? 'chart-bar--pos' : 'chart-bar--zero'} /> : null}
            {b.n ? <text x={cx} y={H - padBot - h - 3} textAnchor="middle" className="chart-axis">{b.n}</text> : null}
            {b.zero || i === 0 || i === bins.length - 1 || (!b.zero && b.lo % 1 === 0 && b.lo !== 0 && b.lo !== -3) ? <text x={cx} y={H - 10} textAnchor="middle" className="chart-axis">{i === 0 ? '≤−3' : i === bins.length - 1 ? '>3' : b.zero ? '0' : String(b.lo)}</text> : null}
          </g>
        )
      })}
    </svg>
  )
}

function GroupTable({ caption, rows }) {
  if (!rows.length) return null
  return (
    <div className="pf-table-wrap">
      <table className="pf-table">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">Group</th><th scope="col">Trades</th><th scope="col">Win rate (R)</th><th scope="col">Avg R</th><th scope="col">P&amp;L</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.building ? 'pf-row--building' : undefined}>
              <th scope="row">{r.label}{r.building ? <span className="pf-building"> building</span> : null}</th>
              <td>{r.n}</td>
              <td>{r.nR ? `${fmtPct(r.winRate)} of ${r.nR}` : 'no R'}</td>
              <td>{fmtR(r.avgR)}</td>
              <td>{r.nUsd ? <>{fmtUsd(r.net)}{r.nGross ? <span className="pf-muted"> ({r.nGross} gross)</span> : null}</> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// V1.3: net per trade date as the owner DECLARED it (fees are per trade date, never split into trades) — beside the
// per-trade figures, never added to them. Only complete declarations in the chosen range.
function DeclaredNet({ d }) {
  if (!d.days && !d.reopened) return null
  return (
    <div className="pf-declared" data-testid="pf-declared">
      <h3>Net by trade date <span className="acct-ro">from your session declarations</span></h3>
      <p className="cal-honesty">
        {d.netDays ? <>Declared net over <b>{d.netDays}</b> trade date{d.netDays === 1 ? '' : 's'}: <b className={d.netCents < 0 ? 'jr-neg' : 'jr-pos'}>{fmtSignedCents(d.netCents)}</b>{d.feesCents != null ? <> after <b>{fmtCents(d.feesCents)}</b> of fees</> : null}{d.grossCents != null ? <> on {fmtSignedCents(d.grossCents)} gross</> : null}.</> : 'No declared net in this range yet.'}
        {d.days > d.netDays ? ` ${d.days - d.netDays} declared trade date${d.days - d.netDays === 1 ? ' has' : 's have'} no money figures.` : ''}
        {d.reopened ? ` ${d.reopened} reopened (not complete) left out.` : ''}
        {' '}Fees are stated per trade date in your declaration — the per-trade P&amp;L below stays gross where a trade has no fee of its own.
      </p>
      {d.rows.length ? (
        <div className="pf-table-wrap">
          <table className="pf-table">
            <caption className="lab-vh">Declared figures by trade date</caption>
            <thead><tr><th scope="col">Trade date</th><th scope="col">Trades</th><th scope="col">Gross</th><th scope="col">Fees</th><th scope="col">Net</th></tr></thead>
            <tbody>{d.rows.map((r) => <tr key={r.date}><th scope="row">{fmtTradeDate(r.date)}</th><td>{r.trades}</td><td>{fmtSignedCents(r.grossCents)}</td><td>{fmtCents(r.feesCents)}</td><td>{fmtSignedCents(r.netCents)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}

// today: today's ES trade date ('YYYY-MM-DD') for the ranges · sessions: the owner's session documents (declarations)
export default function PerformancePanel({ entries, today, sessions = null }) {
  const [range, setRange] = useState({ preset: 'all', from: '', to: '' })
  const rid = useId()
  const s = useMemo(() => performanceSummary(entries || [], { range, today }), [entries, range, today])
  const { r, usd, scope } = s
  const n = scope.inRange
  const building = n < s.minSample
  const declared = useMemo(() => declaredNetByDate(sessions, s.bounds), [sessions, s.bounds])
  const rangeText = s.bounds.from || s.bounds.to ? `${s.bounds.from ? fmtTradeDate(s.bounds.from) : 'start'} – ${s.bounds.to ? fmtTradeDate(s.bounds.to) : 'today'}` : 'all trade dates'
  return (
    <div className="panel pf-panel">
      <h2>Performance <span className="acct-ro">your recorded trades · what happened, not a forecast</span></h2>
      <div className="pf-range" role="group" aria-label="Range of trade dates">
        <label htmlFor={`${rid}-p`}>Trade dates</label>
        <select id={`${rid}-p`} value={range.preset} onChange={(e) => setRange((x) => ({ ...x, preset: e.target.value }))}>
          {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {range.preset === 'custom' ? (
          <>
            <label htmlFor={`${rid}-f`}>From</label>
            <input id={`${rid}-f`} type="date" value={range.from} onChange={(e) => setRange((x) => ({ ...x, from: e.target.value }))} />
            <label htmlFor={`${rid}-t`}>To</label>
            <input id={`${rid}-t`} type="date" value={range.to} onChange={(e) => setRange((x) => ({ ...x, to: e.target.value }))} />
          </>
        ) : null}
        <span className="pf-range__n" role="status" aria-live="polite">{n} trade{n === 1 ? '' : 's'} with an outcome · {rangeText}</span>
      </div>
      {scope.unverified || scope.csvExcluded || scope.pending || scope.undatedOut ? (
        <div className="cal-honesty cal-audit" role="note" data-testid="pf-scope">
          {[scope.pending ? `${scope.pending} record${scope.pending === 1 ? '' : 's'} without an outcome yet` : null,
            scope.unverified ? `${scope.unverified} broker trade${scope.unverified === 1 ? '' : 's'} with an unverified account` : null,
            scope.csvExcluded ? `${scope.csvExcluded} CSV round trip${scope.csvExcluded === 1 ? '' : 's'} waiting for you in the Journal (to confirm, or to say whether it is the same trade as a manual one)` : null,
            scope.undatedOut ? `${scope.undatedOut} trade${scope.undatedOut === 1 ? '' : 's'} without a readable date (only in “All time”)` : null,
          ].filter(Boolean).join(' · ')} — not counted here. They stay in your Journal unchanged.
        </div>
      ) : null}
      <DeclaredNet d={declared} />
      {n === 0 ? (
        <div className="reads-hint">No trades with a recorded outcome in this range. Add trades in the Journal (Add a trade) or record outcomes, and the figures build here.</div>
      ) : (
        <>
          <div className="cal-honesty" role="note" data-testid="pf-mix">{sourceMixText(scope.mix)}</div>
          <div className="cal-honesty">
            {building ? <><b>Building — {n} of {s.minSample}.</b> Small sample: these are counts of what happened, not a verdict on any setup, time or habit. </> : null}
            A trade without an R is left out of the R figures and one without a P&amp;L out of the $ figures — never counted as 0.
            {' '}<span data-testid="pf-sign-rule">Won or lost is decided by the trade&rsquo;s P&amp;L (a small gain in R can still lose money after fees); $0 is neither.{r.signFromR ? <> {r.signFromR} trade{r.signFromR === 1 ? ' has' : 's have'} no P&amp;L and {r.signFromR === 1 ? 'takes its result' : 'take their result'} from R.</> : null}</span>
            {usd.nGross ? <> {usd.nGross} P&amp;L{usd.nGross === 1 ? ' is' : 's are'} <b>gross</b> (fees not entered).</> : null}
          </div>
          <div className="pf-grid">
            <Stat label="Trades with an R" value={r.n} note={r.n ? `${r.wins} won · ${r.losses} lost${r.scratches ? ` · ${r.scratches} scratch` : ''}` : 'no R recorded'} building={r.building} />
            <Stat label="Win rate" value={fmtPct(r.winRate)} note={r.n ? `of ${r.n} with an R` : null} building={r.building} />
            <Stat label="Average R per trade" value={fmtR(r.expectancy)} note={r.n ? `total ${fmtR(r.total)}` : null} building={r.building} />
            <Stat label="Average win / loss" value={`${fmtR(r.avgWin)} / ${fmtR(r.avgLoss)}`} building={r.building} />
            <Stat label="Largest win / loss" value={`${fmtR(r.largestWin)} / ${fmtR(r.largestLoss)}`} building={r.building} />
            <Stat label={usd.nGross ? 'P&L (net + gross-only)' : 'P&L'} value={fmtUsd(usd.net)} note={usd.n ? `${usd.n} trade${usd.n === 1 ? '' : 's'} with a P&L${usd.nGross ? ` · ${usd.nGross} gross — fees not entered` : ''}` : 'no P&L recorded'} building={usd.building} />
            <Stat label="Profit factor" value={usd.profitFactor == null ? '—' : usd.profitFactor.toFixed(2)} note={usd.n && usd.profitFactor == null ? 'no losing trade yet' : usd.n ? `${fmtUsd(usd.grossProfit)} won / ${fmtUsd(-usd.grossLoss)} lost` : null} building={usd.building} />
            <Stat label="Max drawdown ($)" value={!usd.n ? '—' : usd.maxDrawdown ? fmtUsd(-usd.maxDrawdown) : '$0.00'} note={usd.n ? 'largest drop from a high of the P&L path' : 'no P&L recorded'} building={usd.building} />
            <Stat label="Longest streaks" value={`${s.streaks.longestWin} won · ${s.streaks.longestLoss} lost`} note={s.streaks.current.kind ? `now: ${s.streaks.current.len} ${s.streaks.current.kind === 'win' ? 'won' : 'lost'} in a row` : null} building={building} />
          </div>
          <div className="charts-grid">
            <div className={`chart-card${usd.building ? ' chart-card--building' : ''}`}>
              <div className="chart-head"><h3>Cumulative P&amp;L</h3><span className="chart-stamp">n={usd.n}{usd.building ? <span className="chart-building"> · building · N&lt;{s.minSample}</span> : null}</span></div>
              <div className="chart-sub">Running total of recorded P&amp;L, in trade order.{usd.nGross ? ' Includes gross-only amounts.' : ''}</div>
              <EquityChart points={s.equity} />
            </div>
            <div className={`chart-card${r.building ? ' chart-card--building' : ''}`}>
              <div className="chart-head"><h3>R distribution</h3><span className="chart-stamp">n={r.n}{r.building ? <span className="chart-building"> · building · N&lt;{s.minSample}</span> : null}</span></div>
              <div className="chart-sub">How many trades ended in each half-R band: red = losing bands, green = winning bands, grey = exactly 0R (scratch).</div>
              <Histogram bins={s.rHistogram} />
            </div>
          </div>
          <GroupTable caption="By weekday (of the trade date)" rows={s.byWeekday} />
          <GroupTable caption="By instrument" rows={s.byInstrument} />
          <GroupTable caption="By direction" rows={s.byDirection} />
        </>
      )}
    </div>
  )
}
