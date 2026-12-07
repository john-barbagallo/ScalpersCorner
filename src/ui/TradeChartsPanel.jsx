// Trade charts — HAND-ROLLED SVG, zero charting libraries (this project's value is being small + auditable).
// Three charts, all with honesty guards: n stamped on each, a muted "building" treatment under N<20, and
// NO trend lines / regressions / projections anywhere. Empty and single-point states render sanely. Charts
// COMPLEMENT the calibration tables — they never replace them. Responsive: viewBox + width:100%, no fixed px.

import { useMemo } from 'react'
import { chartTrades, cumulativeR, bySessionWindow, maxDrawdownR, isBuilding, CHART_MIN_SAMPLE } from '../journal/charts.js'
import { trustedEntries, gradedTrades } from '../journal/calibration.js'
import { sourceMix, sourceMixText } from '../journal/sourceMix.js'

const fmtR = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`)

// n-stamp + building badge, shown on every chart (honesty guard — never hidden).
function Stamp({ n }) {
  return (
    <span className="chart-stamp">
      n={n}
      {isBuilding(n) ? <span className="chart-building"> · building · N&lt;{CHART_MIN_SAMPLE}</span> : null}
    </span>
  )
}

function ChartCard({ title, sub, n, children }) {
  return (
    <div className={`chart-card${isBuilding(n) ? ' chart-card--building' : ''}`}>
      <div className="chart-head">
        <h3>{title}</h3>
        <Stamp n={n} />
      </div>
      {sub ? <div className="chart-sub">{sub}</div> : null}
      {children}
    </div>
  )
}

// 1) Cumulative R — the equity curve (running total across graded trades, in trade order).
function CumulativeChart({ trades }) {
  const W = 480, H = 120, padX = 20, padY = 14
  const cum = useMemo(() => cumulativeR(trades), [trades])
  const n = trades.length
  if (!n) return null
  const lo = Math.min(0, ...cum), hi = Math.max(0, ...cum)
  const span = hi - lo || 1 // single-point / flat: avoid divide-by-zero
  const x = (i) => (n === 1 ? W / 2 : padX + (i / (n - 1)) * (W - 2 * padX))
  const y = (v) => padY + (1 - (v - lo) / span) * (H - 2 * padY)
  const last = cum[cum.length - 1]
  const pts = cum.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  return (
    <svg className="trade-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="cumulative R equity curve">
      <line x1={padX} x2={W - padX} y1={y(0)} y2={y(0)} className="chart-zero" />
      {n === 1 ? (
        <circle cx={x(0)} cy={y(cum[0])} r="3.5" className={last >= 0 ? 'chart-dot--pos' : 'chart-dot--neg'} />
      ) : (
        <polyline points={pts} className={`chart-line ${last >= 0 ? 'chart-line--pos' : 'chart-line--neg'}`} />
      )}
      <text x={padX} y={11} className="chart-axis">{fmtR(hi)}</text>
      <text x={padX} y={H - 3} className="chart-axis">{fmtR(lo)}</text>
      <text x={W - padX} y={y(last) - 4} textAnchor="end" className="chart-axis">{fmtR(last)}</text>
    </svg>
  )
}

// 2) R per trade — one bar per graded trade, colored by sign. Shows shape + outliers.
function PerTradeChart({ trades }) {
  const W = 480, H = 120, padX = 20, padY = 14
  const n = trades.length
  if (!n) return null
  const rs = trades.map((t) => t.r)
  const lo = Math.min(0, ...rs), hi = Math.max(0, ...rs)
  const span = hi - lo || 1
  const y = (v) => padY + (1 - (v - lo) / span) * (H - 2 * padY)
  const zeroY = y(0)
  const slot = (W - 2 * padX) / n
  const bw = Math.max(1, Math.min(18, slot * 0.7))
  return (
    <svg className="trade-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="R per trade">
      <line x1={padX} x2={W - padX} y1={zeroY} y2={zeroY} className="chart-zero" />
      {trades.map((t, i) => {
        const cx = padX + slot * (i + 0.5)
        const top = t.r >= 0 ? y(t.r) : zeroY
        const h = Math.max(0.5, Math.abs(zeroY - y(t.r)))
        return (
          <rect
            key={i}
            x={(cx - bw / 2).toFixed(1)} y={top.toFixed(1)} width={bw.toFixed(1)} height={h.toFixed(1)}
            className={t.r >= 0 ? 'chart-bar--pos' : 'chart-bar--neg'}
            opacity={t.manualR ? 0.55 : 1}
          />
        )
      })}
      <text x={padX} y={11} className="chart-axis">{fmtR(hi)}</text>
      <text x={padX} y={H - 3} className="chart-axis">{fmtR(lo)}</text>
    </svg>
  )
}

// 3) By session window — avg R + trade count per window A/B/C + outside. The one only the owner's data answers.
function WindowChart({ buckets }) {
  const W = 480, H = 150, padX = 22, padTop = 14, padBot = 34
  const total = buckets.reduce((a, b) => a + b.n, 0)
  const avgs = buckets.map((b) => b.avgR).filter((v) => v != null)
  const lo = Math.min(0, ...avgs, 0), hi = Math.max(0, ...avgs, 0)
  const span = hi - lo || 1
  const y = (v) => padTop + (1 - (v - lo) / span) * (H - padTop - padBot)
  const zeroY = y(0)
  const slot = (W - 2 * padX) / buckets.length
  const bw = Math.min(60, slot * 0.6)
  return (
    <svg className="trade-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="average R by session window">
      <line x1={padX} x2={W - padX} y1={zeroY} y2={zeroY} className="chart-zero" />
      {buckets.map((b, i) => {
        const cx = padX + slot * (i + 0.5)
        const v = b.avgR == null ? 0 : b.avgR
        const top = v >= 0 ? y(v) : zeroY
        const h = b.n === 0 ? 0 : Math.max(0.5, Math.abs(zeroY - y(v)))
        return (
          <g key={b.key}>
            {b.n > 0 ? (
              <rect x={(cx - bw / 2).toFixed(1)} y={top.toFixed(1)} width={bw.toFixed(1)} height={h.toFixed(1)}
                className={v >= 0 ? 'chart-bar--pos' : 'chart-bar--neg'} />
            ) : null}
            <text x={cx} y={y(v) + (v >= 0 ? -4 : 12)} textAnchor="middle" className="chart-axis">
              {b.n ? fmtR(b.avgR) : '—'}
            </text>
            <text x={cx} y={H - 18} textAnchor="middle" className="chart-wlabel">{b.key === 'outside' ? 'Out' : b.key}</text>
            <text x={cx} y={H - 5} textAnchor="middle" className="chart-axis">n{b.n}</text>
          </g>
        )
      })}
    </svg>
  )
}

export default function TradeChartsPanel({ entries }) {
  // the same trusted records as the calibration tables: unverified broker trades are left out (and counted)
  const split = useMemo(() => trustedEntries(entries || []), [entries])
  const trades = useMemo(() => chartTrades(split.trusted), [split])
  const excluded = useMemo(() => chartTrades(split.unverified).length, [split]) // points that would have been charted
  const csvOut = useMemo(() => chartTrades(split.csvExcluded || []).length, [split]) // CSV round trips (fail closed)
  const buckets = useMemo(() => bySessionWindow(trades), [trades])
  const maxDD = useMemo(() => maxDrawdownR(cumulativeR(trades)), [trades])
  const n = trades.length
  const anyManual = trades.some((t) => t.manualR)
  const mixText = useMemo(() => sourceMixText(sourceMix(gradedTrades(split.trusted))), [split])

  return (
    <div className="panel charts-panel">
      <h2>Trade charts <span className="acct-ro">shape over time · complements the calibration tables</span></h2>

      {excluded > 0 ? (
        <div className="cal-honesty cal-audit" role="note" data-testid="charts-unverified">
          {excluded} broker-imported trade{excluded === 1 ? ' is' : 's are'} not charted: the account was not verified.
          They stay in your Journal unchanged.
        </div>
      ) : null}
      {csvOut > 0 ? (
        <div className="cal-honesty cal-audit" role="note" data-testid="charts-csv">
          {csvOut} CSV round trip{csvOut === 1 ? ' is' : 's are'} not charted: not confirmed yet, or waiting for your same-trade answer, or marked as the same trade as a manual one (see the Journal).
          They stay in your Journal unchanged.
        </div>
      ) : null}

      {n === 0 ? (
        <div className="reads-hint">
          No graded trades yet. Record trade outcomes (or confirm round-trips) and the equity curve, per-trade
          R, and per-session-window shape build here as reps accumulate.
        </div>
      ) : (
        <>
          <div className="cal-honesty">
            Small sample — read shape, not signal. Every chart shows its <b>n</b>; under <b>{CHART_MIN_SAMPLE}</b>
            {' '}reps it is marked <i>building</i> and muted. No trend lines, regressions, or projections — these
            show only what happened.
            {anyManual ? <span> Faded points are <b>manually-entered R</b> (exact for recent trades; older ones use a heuristic).</span> : null}
          </div>
          {mixText ? <div className="cal-honesty" role="note" data-testid="charts-mix">{mixText}</div> : null}
          <div className={`chart-stat${isBuilding(n) ? ' chart-stat--building' : ''}`}>
            <span className="chart-stat__label">Max drawdown</span>
            <span className="chart-stat__v">{maxDD > 0 ? `-${maxDD.toFixed(2)}R` : '0.00R'}</span>
            <span className="chart-stat__note">
              {isBuilding(n) ? <>building · N&lt;{CHART_MIN_SAMPLE} — noise at this sample</> : 'largest peak-to-trough drop of the equity curve'}
            </span>
          </div>
          <div className="charts-grid">
            <ChartCard title="Cumulative R" sub="Running total across graded trades, in order (equity curve)." n={n}>
              <CumulativeChart trades={trades} />
            </ChartCard>
            <ChartCard title="R per trade" sub="One bar per graded trade; green = win, red = loss. Faded = manual R." n={n}>
              <PerTradeChart trades={trades} />
            </ChartCard>
            <ChartCard title="By session window" sub="Avg R + count per window (A/B/C) and outside — which sessions earn." n={n}>
              <WindowChart buckets={buckets} />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  )
}
