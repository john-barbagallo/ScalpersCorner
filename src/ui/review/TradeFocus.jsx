// REVIEW DESK V3 — the TRADE-INSPECTION WORKSTATION (it replaces the V2 Trade focus card; same mount point, same models).
// One selected round trip is the centre of the Review desk: a compact navigator of the day's trades on the left, the
// selected trade large in the middle (what it was, how complete its evidence is, a chart, its fills), and beside it what
// the trader can compare it with — the plan, the screenshots, the discipline findings, the trades around it.
// Nothing here is a new analysis: every figure comes from an existing model —
//   review/executionSnapshot.js (the rows + their export-boundary status) · terminal/SessionTape.jsx tapeModel (order, gaps)
//   review/tradeDetail.js (the trade) · execution/insights.js executionIntel (plan, R, how the position was managed)
//   review/dayFindings.js + guard/detect.js guardReview (discipline) · review/ntJournalEvidence.js (NinjaTrader identity)
//   review/candlePack.js (candles, only from a file the trader loaded) · review/chartAttachmentStore.js (screenshots).
// The fills chart draws the trader's OWN fill prices and the position they imply — never a market path between fills, a
// stop order, MAE / MFE or slippage. A plan's stop is drawn only when the plan itself states a stop PRICE.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DayTape from '../terminal/DayTape.jsx'
import { holdText, STATUS_TEXT, tapeModel, placeInDayText } from '../terminal/SessionTape.jsx'
import { tradeDetail } from '../../review/tradeDetail.js'
import { chartSupported, seriesForTrip } from '../../review/candlePack.js'
import { dayFindings } from '../../review/dayFindings.js'
import { createChartStore } from '../../review/chartAttachmentStore.js'
import { attachmentsForTrip, dataUrlOf } from '../../review/chartAttachments.js'
import { ntJournalEvidence } from '../../review/ntJournalEvidence.js'
import { executionIntel } from '../../execution/insights.js'
import { R_LABEL } from '../../execution/rMultiple.js'
import { statusIndex } from '../../execution/evidence.js'
import { guardReview, versionsInScope, rulesInForce, currentVersion } from '../../guard/detect.js'
import { describeRules, anyOn, PRESET_RULES } from '../../guard/rules.js'
import { fmtEtTime, fmtEtDateTime } from '../../review/time.js'
import { fmtTradeDate } from '../../journal/journalView.js'
import { fmtSignedCents, fmtCents } from '../../session/declaration.js'
import { useMeasure, remPx, scale, money, tone, plural } from '../dashboard/chartKit.jsx'
import { fmtFillPrice, fmtAvgPrice, tickDecimals, rootForPrice } from '../priceFormat.js'
import { candleCoverage } from '../../review/chartAttachments.js'
import { ShotViewer } from './ChartAttachments.jsx'
import TradeChart from './chart/TradeChart.jsx'

const MIN = 60000
const dirWord = (d) => (d === 'short' ? 'Short' : 'Long')
const rText = (r) => (r == null ? '—' : `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`)
const usdAbs = (c) => fmtCents(Math.abs(c))
const clockSec = (ms) => fmtEtTime(ms)
const shortDay = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')
// points with the contract's own precision (NG / SI ticks never print 0.00); deltas of averages get 2 more decimals
const ptDigits = (sym, extra = 0) => Math.max(2, (tickDecimals(sym) ?? 2) + extra)
export const fmtPts = (sym, v, { sign = false, extra = 0, trim = false } = {}) => {
  if (v == null || !Number.isFinite(v)) return '—'
  let t = Math.abs(v).toFixed(ptDigits(sym, extra))
  // trim: the extra decimals only when they carry something (an average-based figure), never below the contract's own
  if (trim) { const min = ptDigits(sym); while (t.split('.')[1].length > min && t.endsWith('0')) t = t.slice(0, -1) }
  const zero = Number(t) === 0
  return `${sign && !zero ? (v > 0 ? '+' : '−') : ''}${t}`
}
const stopText = (s) => (s.mode === 'price' ? `stop at ${s.value}` : `${s.value} ${s.mode === 'ticks' ? (s.value === 1 ? 'tick' : 'ticks') : 'point'} stop`)

// narrow screens get the supporting panels as disclosures (one primary visual first)
function useNarrow(q = '(max-width: 899px)') {
  const get = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : false)
  const [n, setN] = useState(get)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const m = window.matchMedia(q)
    const on = () => setN(m.matches)
    if (m.addEventListener) m.addEventListener('change', on); else if (m.addListener) m.addListener(on)
    return () => { if (m.removeEventListener) m.removeEventListener('change', on); else if (m.removeListener) m.removeListener(on) }
  }, [q])
  return n
}

// a panel: a section on wide screens, a disclosure on narrow ones (its summary still says what is inside)
function Panel({ id, title, summary = null, narrow, open = false, children, testid, tone: t = '' }) {
  if (narrow) {
    return (
      <details className={`rv-panel rv-panel--fold ${t ? `rv-panel--${t}` : ''}`} data-testid={testid} open={open || undefined}>
        <summary><span className="rv-panel__t" id={`${id}-h`}>{title}</span>{summary ? <span className="rv-panel__s">{summary}</span> : null}</summary>
        <div className="rv-panel__b">{children}</div>
      </details>
    )
  }
  return (
    <section className={`rv-panel ${t ? `rv-panel--${t}` : ''}`} aria-labelledby={`${id}-h`} data-testid={testid}>
      <h4 className="rv-panel__t" id={`${id}-h`}>{title}{summary ? <span className="rv-panel__s"> {summary}</span> : null}</h4>
      <div className="rv-panel__b">{children}</div>
    </section>
  )
}

// "nice" price ticks on the contract's tick grid, about `n` of them across [lo, hi]
function priceTicks(lo, hi, tick, n = 4) {
  const raw = (hi - lo) / n
  const steps = [1, 2, 4, 5, 10, 20, 40, 50, 100, 200, 400, 500, 1000, 2000, 4000]
  let step = tick
  for (const k of steps) { step = tick * k; if (step >= raw) break }
  const out = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(8)))
  return out
}

// THE FILLS CHART: every mark is one of the trader's fills (time × price from the CSV); opening fills are triangles, closing
// fills circles; the average entry and exit are lines; below, the position those fills imply. Nothing joins the fills.
export function FillsChart({ trip, title, planStop = null, big = false }) {
  const [ref, w] = useMeasure(640)
  const rem = remPx()
  const legs = useMemo(() => [...(trip.legs || [])].sort((a, b) => a.ms - b.ms), [trip])
  const long = trip.direction === 'long'
  const sym = trip.symbol
  const t0 = Math.min(...legs.map((l) => l.ms)), t1 = Math.max(...legs.map((l) => l.ms))
  const span = Math.max(MIN, t1 - t0)
  const stopPx = planStop != null && Number.isFinite(planStop) ? planStop : null
  const prices = legs.map((l) => l.price).concat([trip.entryAvg, trip.exitAvg, stopPx]).filter(Number.isFinite)
  const tick = trip.tick || 0.25
  const pMin = Math.min(...prices), pMax = Math.max(...prices)
  const padP = Math.max(tick * 3, (pMax - pMin) * 0.18)
  const lo = pMin - padP, hi = pMax + padP
  const narrowW = w < 520
  const P = { l: Math.round(rem * (narrowW ? 3.9 : 4.6)), r: Math.round(rem * (narrowW ? 0.6 : 6.4)), t: Math.round(rem * 0.9), b: Math.round(rem * 2.1) }
  const priceH = Math.round(rem * (big ? (narrowW ? 12 : 17) : 11))
  const laneH = Math.round(rem * 3.2)
  const h = P.t + priceH + P.b + laneH + Math.round(rem * 1.2)
  const x = scale(t0 - span * 0.06, t1 + span * 0.06, P.l, w - P.r)
  const y = scale(lo, hi, P.t + priceH, P.t)
  const yt = priceTicks(lo, hi, tick, narrowW ? 3 : 4)
  const xt = span >= 3 * MIN ? [t0, t0 + (t1 - t0) / 2, t1] : [t0, t1]
  // the position after each fill (fills in time order; a reversal's other half is not in this trip)
  const steps = []
  let pos = 0
  for (const l of legs) { pos += (l.side === 'buy' ? 1 : -1) * l.qty; steps.push({ ms: l.ms, pos }) }
  const peak = Math.max(1, ...steps.map((s) => Math.abs(s.pos)))
  const laneTop = P.t + priceH + P.b
  const ly = scale(0, peak, laneTop + laneH, laneTop + 4)
  let d = `M${x(t0)},${ly(0)}`
  let prev = 0
  for (const s of steps) { d += ` L${x(s.ms)},${ly(Math.abs(prev))} L${x(s.ms)},${ly(Math.abs(s.pos))}`; prev = s.pos }
  d += ` L${x(t1)},${ly(0)} Z`
  // right-gutter labels for the averages, kept apart
  const avgs = [['avg entry', trip.entryAvg, 'tf-fills__entry'], ['avg exit', trip.exitAvg, 'tf-fills__exit']].filter((a) => Number.isFinite(a[1]))
  const labelY = avgs.map((a) => y(a[1]))
  if (labelY.length === 2 && Math.abs(labelY[0] - labelY[1]) < rem * 1.7) {
    const mid = (labelY[0] + labelY[1]) / 2, off = rem * 0.85
    if (labelY[0] <= labelY[1]) { labelY[0] = mid - off; labelY[1] = mid + off } else { labelY[0] = mid + off; labelY[1] = mid - off }
  }
  const label = `${title}: ${legs.length} fills from ${clockSec(t0)} to ${clockSec(t1)} ET, average entry ${fmtAvgPrice(sym, trip.entryAvg)}, average exit ${fmtAvgPrice(sym, trip.exitAvg)}, largest position ${peak}. Your fill prices only, not the market's path between them.`
  return (
    <div ref={ref} className="db-svgbox rv-chartbox">
      <svg className="tf-fills rv-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} data-testid="tf-fills">
        {yt.map((v) => <g key={v}><line x1={P.l} x2={w - P.r} y1={y(v)} y2={y(v)} className="db-gridline" /><text x={P.l - 6} y={y(v)} dy="0.32em" textAnchor="end" className="db-axis">{fmtFillPrice(sym, v)}</text></g>)}
        {stopPx != null ? <g className="rv-chart__stop"><line x1={P.l} x2={w - P.r} y1={y(stopPx)} y2={y(stopPx)} /><text x={P.l + 6} y={y(stopPx)} dy="-0.45em" className="db-axis db-axis--row">your plan&rsquo;s stop {fmtFillPrice(sym, stopPx)} (a plan, not an order record)</text></g> : null}
        {avgs.map(([k, v, cls], i) => (
          <g key={k}>
            <line x1={P.l} x2={w - P.r} y1={y(v)} y2={y(v)} className={cls} />
            {narrowW ? null : <text x={w - P.r + 6} y={labelY[i]} dy="0.32em" className="db-axis rv-chart__avg"><tspan x={w - P.r + 6}>{k}</tspan><tspan x={w - P.r + 6} dy="1.15em" className="rv-chart__avgv">{fmtAvgPrice(sym, v)}</tspan></text>}
          </g>
        ))}
        {xt.map((v, i) => <text key={i} x={x(v)} y={P.t + priceH + rem * 1.1} textAnchor={i === 0 ? 'start' : i === xt.length - 1 ? 'end' : 'middle'} className="db-axis">{clockSec(v)}</text>)}
        {legs.map((l, i) => {
          const opening = (l.side === 'buy') === long
          const r = Math.max(6, Math.min(11, 5 + l.qty * 1.2))
          const cx = x(l.ms), cy = y(l.price)
          const tip = `${l.side === 'buy' ? 'Buy' : 'Sell'} ${l.qty} @ ${fmtFillPrice(sym, l.price)} · ${clockSec(l.ms)} ET · ${opening ? 'opens / adds' : 'reduces / closes'}`
          return (
            <g key={`${l.id}-${i}`} className="rv-chart__fill">
              {opening
                ? <path d={l.side === 'buy' ? `M${cx},${cy - r} l${r},${r * 1.6} h${-2 * r} z` : `M${cx},${cy + r} l${r},${-r * 1.6} h${-2 * r} z`} className="tf-fills__open"><title>{tip}</title></path>
                : <circle cx={cx} cy={cy} r={r * 0.78} className="tf-fills__close"><title>{tip}</title></circle>}
              {l.qty > 1 ? <text x={cx + r + 3} y={cy} dy="0.32em" className="db-axis rv-chart__q">×{l.qty}</text> : null}
            </g>
          )
        })}
        <path d={d} className="rv-chart__lane" />
        <line x1={P.l} x2={w - P.r} y1={ly(0)} y2={ly(0)} className="db-gridline" />
        <text x={P.l - 6} y={ly(peak)} dy="0.32em" textAnchor="end" className="db-axis">{peak}</text>
        <text x={P.l - 6} y={ly(0)} dy="0.32em" textAnchor="end" className="db-axis">0</text>
        <text x={P.l + 4} y={laneTop + laneH + rem * 1.05} className="db-axis">{narrowW ? 'position, from your fills' : 'position (contracts), from your fills'}</text>
      </svg>
    </div>
  )
}

// the trader's screenshots of this trade: the newest one large, the others as thumbnails; any opens full size
function Shots({ spec, rev, trip, symbol, narrow, onOpenDetail }) {
  const store = useMemo(() => (spec ? createChartStore({ scope: spec.scope }) : null), [spec])
  const [st, setSt] = useState({ phase: 'loading', records: [] })
  const [view, setView] = useState(null) // { rec, from }
  useEffect(() => {
    let live = true
    if (!store || !store.available || !spec.historyId) { setSt({ phase: 'off', records: [] }); return undefined }
    store.list(spec.historyId, spec.evalId).then((r) => { if (live) setSt(r.failed ? { phase: 'failed', records: [] } : { phase: 'ready', records: r.records }) }, () => { if (live) setSt({ phase: 'failed', records: [] }) })
    return () => { live = false }
  }, [store, spec, rev])
  const items = useMemo(() => (st.phase === 'ready' ? attachmentsForTrip(st.records, trip, spec.tripsByKey, spec.trips) : []), [st, trip, spec])
  const close = () => { const from = view && view.from; setView(null); if (from && from.isConnected) from.focus() }
  const n = items.length
  return (
    <Panel id="rv-shots" title="Screenshots" summary={st.phase === 'ready' ? (n ? `· ${n} attached` : '· none') : null} narrow={narrow} open={n > 0} testid="tf-shots">
      {st.phase === 'loading' ? <p className="tdy-muted">Reading this device…</p>
        : st.phase !== 'ready' ? <p className="tdy-muted">Not available on this device.</p>
          : n ? (
            <>
              <button type="button" className="rv-shot" data-testid="rv-shot-open" onClick={(e) => setView({ rec: items[0].rec, from: e.currentTarget })} aria-label={`Enlarge: ${items[0].rec.caption || `screenshot ${items[0].rec.fileName || ''}`}`}>
                <img src={dataUrlOf(items[0].rec)} alt="" className="rv-shot__img" width={items[0].rec.width} height={items[0].rec.height} />
                <span className="rv-shot__cap">{items[0].rec.caption || items[0].rec.fileName || 'Screenshot'}<span className="rv-shot__hint" aria-hidden="true"> · enlarge</span></span>
              </button>
              {n > 1 ? <div className="tf-shots">{items.slice(1, 6).map(({ rec }) => (
                <button key={rec.id} type="button" className="rv-thumb" onClick={(e) => setView({ rec, from: e.currentTarget })} aria-label={`Enlarge: ${rec.caption || `screenshot ${rec.fileName || ''}`}`}>
                  <img src={dataUrlOf(rec)} alt="" className="tf-shot" width={rec.width} height={rec.height} loading="lazy" />
                </button>
              ))}</div> : null}
              <p className="tdy-muted rv-small">Kept on this device. Add or remove them in the <button type="button" className="ex-link" onClick={onOpenDetail}>trade detail</button>.</p>
            </>
          ) : <p className="tdy-muted">None attached. <button type="button" className="ex-link" onClick={onOpenDetail}>Attach one in the trade detail</button></p>}
      {view ? <ShotViewer rec={view.rec} url={dataUrlOf(view.rec)} symbol={symbol} onClose={close} /> : null}
    </Panel>
  )
}

// PLAN VERSUS ACTUAL — only from a plan the trader attached (execution/insights.js); nothing is inferred from account size
export function PlanPanel({ row, trip, narrow, onAttach, candidates }) {
  const sym = trip.symbol
  if (!row || !row.plan) {
    return (
      <Panel id="rv-plan" title="Plan vs actual" summary="· no plan attached" narrow={narrow} testid="tf-plan">
        <p className="tdy-muted" data-testid="rv-noplan">No plan is attached to this trade, so R is not measured. Planned risk is never estimated from your account size.</p>
        {candidates ? <p className="rv-small"><b>{plural(candidates, 'saved pre-trade plan')}</b> could fit it (same contract and direction, saved before the entry).</p> : null}
        {onAttach ? <p><button type="button" className="lab-btn" data-testid="rv-attach-plan" onClick={onAttach}>{candidates ? 'Choose a plan in Execution' : 'Attach or record a plan in Execution'}</button></p> : null}
      </Panel>
    )
  }
  const p = row.plan, r = row.r, m = row.m
  const retro = p.method === 'retrospective'
  // a plan found again only by its first fill after a later import is not counted as valid R until the trader confirms it
  const relinked = row.linkState === 'reimported'
  const corrected = (p.audit || []).some((a) => a.kind === 'corrected')
  const ok = r && r.status === 'ok' && !relinked
  // one scale from the planned risk (−1R) to the result
  const lo = Math.min(-1, ok ? r.grossR : 0, ok && r.afterFee.state === 'estimated' ? r.afterFee.r : 0) - 0.25
  const hi = Math.max(1, ok ? r.grossR : 0, ok && r.afterFee.state === 'estimated' ? r.afterFee.r : 0) + 0.25
  const X = (v) => `${((v - lo) / (hi - lo)) * 100}%`
  const bar = (v, cls) => { const a = Math.min(0, v), b = Math.max(0, v); return <span className={`rv-rbar__bar ${cls}`} style={{ left: X(a), width: `${((b - a) / (hi - lo)) * 100}%` }} /> }
  const planEntry = p.baseline.entry && Number.isFinite(p.baseline.entry.price) ? p.baseline.entry.price : null
  const stopPrice = p.baseline.stop && p.baseline.stop.mode === 'price' ? p.baseline.stop.value : null
  const intended = p.baseline.qty, peakQ = m ? m.peakQty : trip.maxPosition, firstQ = m ? m.initialQty : null
  const sq = (n, cls) => (n > 12 ? <span className={`rv-qty__n ${cls}`}>{n}</span> : Array.from({ length: n }, (_, i) => <span key={i} className={`rv-qty__sq ${cls}`} />))
  return (
    <Panel id="rv-plan" title="Plan vs actual" summary={ok ? `· ${rText(r.grossR)} gross${retro ? ' (retrospective)' : ''}` : `· ${retro ? 'retrospective plan' : 'pre-trade plan'}`} narrow={narrow} open testid="tf-plan">
      <p className={`rv-tag ${retro ? 'rv-tag--warn' : 'rv-tag--ok'}`} data-testid="rv-plan-kind">{retro ? 'Retrospective plan — recorded after the trade; its R is an estimate' : `Pre-trade plan · saved ${clockSec(p.capturedAt)} ET, ${holdText(trip.entryMs - p.capturedAt)} before the entry`}</p>
      {row.editedAfter || corrected ? <p className="rv-tag rv-tag--warn" data-testid="rv-plan-edited">{corrected ? 'Corrected with a reason after it was saved — R uses the corrected plan (its history is in Execution).' : 'Edited after the trade began — R uses the plan as first saved.'}</p> : null}
      {relinked ? <p className="rv-tag rv-tag--warn" data-testid="rv-plan-relinked">This trade’s last fill changed after a later import; the plan was found by its first fill. R is not counted until you confirm it is the same trade in Execution.</p> : null}
      {ok ? (
        <div className="rv-r" data-testid="rv-r">
          <p className="rv-r__big"><span className={tone(r.grossCents)}>{rText(r.grossR)}</span> <span className="rv-r__u">gross R</span></p>
          <div className="rv-rbar" role="img" aria-label={`Planned risk ${usdAbs(r.riskCents)} is 1R. Realized gross ${money(r.grossCents)} is ${rText(r.grossR)}.${r.afterFee.state === 'estimated' ? ` After estimated fees ${rText(r.afterFee.r)}.` : ''}`}>
            <span className="rv-rbar__zero" style={{ left: X(0) }} />
            <span className="rv-rbar__risk" style={{ left: X(-1), width: `${(1 / (hi - lo)) * 100}%` }} />
            {bar(r.grossR, r.grossR >= 0 ? 'pos' : 'neg')}
            {r.afterFee.state === 'estimated' ? <span className="rv-rbar__fee" style={{ left: X(Math.min(0, r.afterFee.r)), width: `${(Math.abs(r.afterFee.r) / (hi - lo)) * 100}%` }} /> : null}
          </div>
          <div className="rv-rbar__ticks" aria-hidden="true"><span style={{ left: X(-1) }}>−1R</span><span style={{ left: X(0) }}>0</span><span style={{ left: X(1) }}>+1R</span></div>
          <p className="rv-small rv-rbar__key"><span className="rv-key rv-key--risk" aria-hidden="true" /> planned risk {usdAbs(r.riskCents)} (1R) <span className="rv-key rv-key--res" aria-hidden="true" /> realized {money(r.grossCents)} gross{r.afterFee.state === 'estimated' ? <> <span className="rv-key rv-key--fee" aria-hidden="true" /> {rText(r.afterFee.r)} after estimated fees ({usdAbs(r.afterFee.feeCents)}, your approved per-contract rate)</> : null}</p>
          {r.afterFee.state !== 'estimated' ? <p className="tdy-muted rv-small">After-fee R: not available — {r.afterFee.why}.</p> : null}
        </div>
      ) : <p className="tdy-muted" data-testid="rv-r">{relinked ? 'R not counted: waiting for your confirmation that this is the same trade' : r ? R_LABEL[r.status] : 'R not measured'}{!relinked && r && r.why ? `: ${r.why}` : ''}.</p>}
      <dl className="rv-pva">
        <div><dt>Contracts</dt><dd><span className="lab-vh">planned {intended}, largest position {peakQ}. </span><span className="rv-qty" aria-hidden="true"><span className="rv-qty__row"><span className="rv-qty__k">plan</span>{sq(intended, 'plan')}</span><span className="rv-qty__row"><span className="rv-qty__k">peak</span>{sq(peakQ, peakQ > intended ? 'over' : 'act')}</span></span>{firstQ != null && firstQ !== peakQ ? <span className="rv-small tdy-muted"> first entry {firstQ}, added to {peakQ}</span> : null}</dd></div>
        <div><dt>Stop</dt><dd>{p.baseline.stop.mode === 'price' ? `stop at ${fmtFillPrice(sym, p.baseline.stop.value)}` : stopText(p.baseline.stop)}{stopPrice != null ? (ok ? ` · ${fmtPts(sym, r.stopPts)} pt to the 1R stop, measured from ${r.basis === 'actual-entry' ? 'your first entry fill' : 'the planned entry'}` : ' · a stop price from your plan') : ' · a distance only: no stop price or stop order is recorded'}</dd></div>
        {planEntry != null ? <div><dt>Entry</dt><dd>planned {fmtFillPrice(sym, planEntry)} · actual average {fmtAvgPrice(sym, trip.entryAvg)} ({fmtPts(sym, trip.entryAvg - planEntry, { sign: true, extra: 2 })} pt)</dd></div> : null}
        {p.setup ? <div><dt>Setup</dt><dd>{p.setup}</dd></div> : null}
        {r && r.overBudget ? <div><dt>Budget</dt><dd>planned risk {usdAbs(r.overBudget.riskCents)} was above the budget of {usdAbs(r.overBudget.budgetCents)}</dd></div> : null}
      </dl>
      {r && r.edge ? <p className="tdy-muted rv-small">First or last trade of this contract in your files: part of a position open at the export&rsquo;s edge may be missing.</p> : null}
    </Panel>
  )
}

// DISCIPLINE — the day's findings (dayFindings) and Discipline Guard (guardReview) for this one entry
function DisciplinePanel({ tapeTrip, finds, guardHit, narrow, rapidMin }) {
  const g = tapeTrip && tapeTrip.gap
  const flagged = (g && g.rapid) || finds.length || (guardHit && (guardHit.outside.length || guardHit.whatIf.length))
  const sum = g && g.rapid ? '· rapid re-entry' : finds.length ? `· ${plural(finds.length, 'finding')}` : guardHit && guardHit.outside.length ? '· outside a saved rule' : ''
  return (
    <Panel id="rv-disc" title="Discipline" summary={sum || '· no finding'} narrow={narrow} open={Boolean(flagged)} testid="tf-findings" tone={g && g.rapid ? 'warn' : ''}>
      {g ? (
        <p className={g.rapid ? 'rv-flag' : ''} data-testid="rv-gap">
          {g.rapid ? <><b>Rapid re-entry: </b>entered</> : 'Entered'} {holdText(g.gapMin * MIN)} after the previous {g.afterLoss ? 'losing ' : ''}exit{g.rapid ? ` (within ${rapidMin || 2} minutes of a loss)` : ''}.
        </p>
      ) : <p className="tdy-muted" data-testid="rv-place">{placeInDayText(tapeTrip)}</p>}
      {finds.length ? <ul className="rv-list">{finds.map((f) => <li key={f.key}>{f.title}<span className="tdy-muted"> · {f.detail}</span></li>)}</ul> : null}
      {guardHit && guardHit.outside.length ? <p data-testid="rv-guard-outside"><b>Outside your rule saved before this entry:</b> {guardHit.outside.join('; ')}.</p> : null}
      {guardHit && guardHit.whatIf.length ? <p className="rv-small" data-testid="rv-guard-whatif">{guardHit.mine ? 'Your current Guard rules' : 'The illustrative Guard presets'} would have caught it (a look back, not a broken rule): {guardHit.whatIf.join('; ')}.</p> : null}
      {!flagged ? <p className="tdy-muted">Nothing under the daily review&rsquo;s rules or the Guard involves this trade. That describes it; it is not a verdict.</p> : null}
      <p className="tdy-muted rv-small">From the actual timestamps in your files: when you traded, not why.</p>
    </Panel>
  )
}

// the evidence of ONE trade, said plainly: where it comes from and how complete it is known to be
export function evidenceOf(row, trip, nt) {
  const isNt = trip.platform === 'ninjatrader'
  const dispute = isNt && nt ? nt.disputeOf(trip) : null
  const ident = isNt && nt ? nt.identityOf(trip) : null
  const span = isNt && nt ? nt.spanOf(trip) : null
  const source = isNt ? 'NinjaTrader Executions — rebuilt from your executions' : 'Tradovate Performance CSV — rebuilt from fill pairs'
  const identText = !isNt ? null : !ident ? 'identity not traced to your saved history' : ident.level === 'native-id' ? 'execution IDs seen in 2+ exports' : ident.level === 'manual' ? 'identity reconciled by you' : 'one export so far (source fingerprint)'
  let level = 'ok', text
  if (dispute) { level = 'bad'; text = `Disputed: a newer export (${dispute.fileName}) reads these executions differently — resolve it in Import review` }
  else if (row.status === 'proven') text = isNt && span ? 'Complete: flat before and after in NinjaTrader’s Position column (source-stated, not broker-verified)' : 'Complete: your imported files cover it (not broker-verified)'
  else if (row.status === 'owner') text = 'Complete by your export-boundary answer (owner-confirmed, not broker-verified)'
  else if (row.status === 'check') { level = 'warn'; text = 'Not confirmed yet: waits for your export-boundary answer' }
  else if (row.status === 'edge') { level = 'warn'; text = 'Not counted: held across the edge of an imported file — part of it may be missing' }
  else if (row.status === 'provisional') { level = 'bad'; text = 'Not counted, provisional: same-second fills, their order is not proven' }
  else { level = 'warn'; text = isNt && !span ? 'Not counted: not proven complete from the export (its Position column, execution IDs or a fill shared with another trade — Import review says which)' : 'Not counted in the confirmed figures' }
  return { level, text, source, identText }
}

// TradeFocus — props: lab, view (the Lab state its figures use), state (the history), execSnap, candles, attachments
// (spec), shotsRev (bumps when the trade detail closes), execution (the Lab's Execution spec, or null), onOpenDetail(key),
// onShowIdea(id), onOpenExecution({ day, account, tripKey }), onBoundaries(account)
export default function TradeFocus({ lab, view, state = null, execSnap, candles, attachments = null, shotsRev = 0, execution = null, onOpenDetail, onShowIdea = null, onOpenExecution = null, onBoundaries = null, tradeSet = null }) {
  const narrow = useNarrow()
  const [focus, setFocus] = useState(null) // { tripKey, account, day }
  const [said, setSaid] = useState('') // the live announcement of a NEW selection
  const ready = execSnap && execSnap.status === 'ready'
  const blocks = useMemo(() => (ready ? execSnap.accounts.filter((a) => a.list && a.list.length) : []), [ready, execSnap])
  // until the trader picks one, the latest trade of the latest day is in focus
  const fallback = useMemo(() => {
    let best = null
    for (const b of blocks) for (const r of b.list) if (!best || r.exitMs > best.r.exitMs) best = { r, account: b.account }
    return best ? { tripKey: best.r.tripKey, account: best.account, day: best.r.day } : null
  }, [blocks])
  // a selection that is not in THIS history (another account history or evaluation, a restore) is never carried over
  const valid = focus && blocks.some((b) => b.account === focus.account && b.list.some((r) => r.tripKey === focus.tripKey))
  const cur = valid ? focus : fallback
  const block = cur ? blocks.find((b) => b.account === cur.account) : null
  const row = block ? block.list.find((r) => r.tripKey === cur.tripKey) : null
  const trip = row ? lab.tripsByKey[row.tripKey] || null : null
  const day = row ? row.day : null
  const model = useMemo(() => (block && day ? tapeModel(block, day) : null), [block, day])
  const dayTrips = model ? model.trips : []
  const idx = row ? dayTrips.findIndex((t) => t.tripKey === row.tripKey) : -1
  const tapeTrip = idx >= 0 ? dayTrips[idx] : null
  const days = useMemo(() => (block ? [...new Set(block.list.map((r) => r.day))].sort() : []), [block])
  const di = day ? days.indexOf(day) : -1
  const d = useMemo(() => (trip ? tradeDetail(lab, view, trip.tripKey) : null), [lab, view, trip])
  const pick = useMemo(() => (trip && chartSupported(trip.symbol) && candles && candles.series.length ? seriesForTrip(candles.series, trip) : null), [trip, candles])
  const finds = useMemo(() => (block && row ? dayFindings(block.account, block.list, row.day, { fmt: fmtSignedCents, fmtAbs: fmtCents }).findings.filter((f) => f.tripKeys && f.tripKeys.includes(row.tripKey)) : []), [block, row])
  const nt = useMemo(() => (state && (lab.trips || []).some((t) => t.platform === 'ninjatrader') ? ntJournalEvidence(state, lab.trips) : null), [state, lab])
  // plans, R and how each position was managed — computed once per history, not per selection
  const intel = useMemo(() => {
    if (!execution || !state || !execution.plans) return null
    try { return executionIntel(lab, state, execution.plans, { account: null, historyId: execution.historyId, evalId: execution.evalId, mode: execution.mode, obs: execution.obs, linkSession: execution.linkSession || null, readinessFields: execution.readinessFields || [] }) } catch { return null }
  }, [lab, state, execution])
  const intelRow = intel && row ? intel.rows.find((x) => x.tripKey === row.tripKey) || null : null
  const candidates = intelRow && !intelRow.plan ? (intelRow.candidates || []).length : 0
  // Discipline Guard: the trader's own rules when saved (else the presets, said as such); adherence only against rules saved BEFORE the entry
  const guard = useMemo(() => {
    if (!execution || !execution.guard || !execution.guard.state || execution.guard.state.invalid) return null
    const scoped = versionsInScope(execution.guard.state.versions, { historyId: execution.historyId, evalId: execution.evalId, mode: execution.mode })
    const c = currentVersion(scoped)
    const mine = c && anyOn(c.rules) ? c.rules : null
    if (!mine && !scoped.length) return null
    try {
      const res = guardReview(lab.trips || [], statusIndex(execSnap), { rules: mine || undefined, rulesAt: scoped.length ? (ms) => rulesInForce(scoped, ms) : null })
      return { res, mine: Boolean(mine), names: Object.fromEntries(describeRules(mine || PRESET_RULES).map((x) => [x.key, x.title])) }
    } catch { return null }
  }, [execution, lab, execSnap])
  const guardHit = useMemo(() => {
    if (!guard || !row) return null
    const nm = (k) => (guard.names && guard.names[k]) || k
    const whatIf = guard.mine ? Object.entries(guard.res.whatIf).filter(([, w]) => w.on && w.keys.includes(row.tripKey)).map(([k]) => nm(k)) : []
    const outside = guard.res.adherence ? Object.entries(guard.res.adherence.outside).filter(([, w]) => w.keys.includes(row.tripKey)).map(([k]) => nm(k)) : []
    return { whatIf, outside, mine: guard.mine }
  }, [guard, row])
  const spec = useMemo(() => (attachments ? { ...attachments } : null), [attachments && attachments.scope, attachments && attachments.historyId, attachments && attachments.evalId, attachments && attachments.readOnly, attachments && attachments.trips]) // eslint-disable-line react-hooks/exhaustive-deps

  const select = useCallback((t, how = 'pick') => {
    if (!t || !block) return
    setFocus({ tripKey: t.tripKey, account: block.account, day: t.day })
    const n = block.list.filter((r) => r.day === t.day).length
    setSaid(`${how === 'pick' ? 'Selected' : how}: ${dirWord(t.direction)} ${t.qty} ${t.symbol}, ${fmtEtTime(t.entryMs)} to ${fmtEtTime(t.exitMs)} ET, ${money(t.grossCents)} gross${n ? `, on ${shortDay(t.day)}` : ''}.`)
  }, [block])
  const dayPrevRef = useRef(null), dayNextRef = useRef(null)
  const goDay = (k) => {
    const nd = days[di + k]
    if (!nd || !block) return
    const first = block.list.filter((r) => r.day === nd).sort((a, b) => a.entryMs - b.entryMs)
    select(k < 0 ? first[first.length - 1] : first[0], k < 0 ? 'Previous day' : 'Next day')
    // the day button that runs out hands keyboard focus to the other one (never to <body>)
    const atEnd = k < 0 ? di + k === 0 : di + k === days.length - 1
    if (atEnd) requestAnimationFrame(() => { const o = k < 0 ? dayNextRef.current : dayPrevRef.current; if (o) o.focus() })
  }
  // Trading Intelligence V1: a finding opened its exact trades here — tradeSet = { label, keys, start, seq, onBack }.
  // The set is walked in its own order; the day navigator still shows the selected trade's whole day around it.
  const where = useCallback((k) => { for (const b of blocks) { const r = b.list.find((x) => x.tripKey === k); if (r) return { tripKey: k, account: b.account, day: r.day, r } } return null }, [blocks])
  const setSeq = tradeSet ? tradeSet.seq : null
  useEffect(() => {
    if (!tradeSet) return
    const w = where(tradeSet.start || tradeSet.keys[0])
    if (!w) return
    setFocus({ tripKey: w.tripKey, account: w.account, day: w.day })
    // a11y L1: the strip heading (focused below) already says the finding and the position: only the trade is announced
    setSaid(`${dirWord(w.r.direction)} ${w.r.qty} ${w.r.symbol}, ${fmtEtTime(w.r.entryMs)} ET, ${money(w.r.grossCents)} gross.`)
    requestAnimationFrame(() => { const h = document.getElementById('rv-set-h'); if (h) h.focus({ preventScroll: false }) })
  }, [setSeq]) // eslint-disable-line react-hooks/exhaustive-deps
  const setKeys = tradeSet ? tradeSet.keys.filter((k) => where(k)) : []
  const setPos = row ? setKeys.indexOf(row.tripKey) : -1
  const setPrevRef = useRef(null), setNextRef = useRef(null)
  const setStep = (k) => {
    const to = setKeys[setPos < 0 ? 0 : setPos + k]
    const w = to ? where(to) : null
    if (!w) return
    setFocus({ tripKey: w.tripKey, account: w.account, day: w.day })
    setSaid(`${tradeSet.label}: trade ${setKeys.indexOf(to) + 1} of ${setKeys.length}, ${dirWord(w.r.direction)} ${w.r.qty} ${w.r.symbol}, ${fmtEtTime(w.r.entryMs)} ET, ${money(w.r.grossCents)} gross.`)
    const p = setKeys.indexOf(to)
    const atEnd = k < 0 ? p === 0 : p === setKeys.length - 1
    if (atEnd) requestAnimationFrame(() => { const o = k < 0 ? setNextRef.current : setPrevRef.current; if (o) o.focus() })
  }
  const toHero = () => requestAnimationFrame(() => { const h = document.getElementById('tf-card-h'); if (h) h.focus() })
  const prevT = idx > 0 ? dayTrips[idx - 1] : null
  const nextT = idx >= 0 && idx < dayTrips.length - 1 ? dayTrips[idx + 1] : null
  // keep keyboard focus on a usable control when a step button runs out (the other one takes it)
  const prevRef = useRef(null), nextRef = useRef(null)
  const step = (k) => {
    const t = k < 0 ? prevT : nextT
    if (!t) return
    select(t, k < 0 ? 'Previous trade' : 'Next trade')
    const atEnd = k < 0 ? idx - 1 === 0 : idx + 1 === dayTrips.length - 1
    if (atEnd) requestAnimationFrame(() => { const o = k < 0 ? nextRef.current : prevRef.current; if (o && document.activeElement && document.activeElement.disabled !== false) o.focus() })
  }
  // the navigator: a roving list — arrows move the selection, Home / End jump
  const navRef = useRef(null)
  const selKey = row ? row.tripKey : null
  useEffect(() => {
    const list = navRef.current
    if (!list || !selKey) return
    const b = [...list.querySelectorAll('button[data-trip]')].find((x) => x.getAttribute('data-trip') === selKey)
    if (!b) return
    const li = b.parentElement
    if (list.scrollHeight > list.clientHeight + 1) {
      const top = li.offsetTop, bot = top + li.offsetHeight
      if (top < list.scrollTop) list.scrollTop = top - 4; else if (bot > list.scrollTop + list.clientHeight) list.scrollTop = bot - list.clientHeight + 4
    }
    if (list.scrollWidth > list.clientWidth + 1) {
      const left = li.offsetLeft, right = left + li.offsetWidth
      if (left < list.scrollLeft) list.scrollLeft = left - 4; else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 4
    }
  }, [selKey, narrow])
  const onNavKey = (e) => {
    const k = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
    let to = null
    if (k) to = dayTrips[idx + k]
    else if (e.key === 'Home') to = dayTrips[0]
    else if (e.key === 'End') to = dayTrips[dayTrips.length - 1]
    if (!to) return
    e.preventDefault()
    select(to)
    requestAnimationFrame(() => { const b = navRef.current && navRef.current.querySelector(`[data-trip="${CSS && CSS.escape ? CSS.escape(to.tripKey) : to.tripKey}"]`); if (b) b.focus() })
  }

  if (!ready || !blocks.length) return null

  // the evidence strip: this account's trades by what is known about their completeness
  const counts = { proven: 0, owner: 0, check: 0, other: 0 }
  for (const r of block ? block.list : []) { if (r.status === 'proven') counts.proven++; else if (r.status === 'owner') counts.owner++; else if (r.status === 'check') counts.check++; else counts.other++ }
  const isDisputed = (r) => { const t = nt ? lab.tripsByKey[r.tripKey] : null; return Boolean(t && t.platform === 'ninjatrader' && nt.disputeOf(t)) }
  const disputed = nt && block ? block.list.filter(isDisputed).length : 0
  const completeN = block ? block.list.filter((r) => (r.status === 'proven' || r.status === 'owner') && !isDisputed(r)).length : 0
  const ev = row && trip ? evidenceOf(row, trip, nt) : null
  const unreliable = d && d.flags && d.flags.some((f) => /contradict each other/.test(f))
  const planStop = intelRow && intelRow.plan && intelRow.plan.baseline.stop && intelRow.plan.baseline.stop.mode === 'price' ? intelRow.plan.baseline.stop.value : null
  // the trade's own fills in order (tradeDetail: one row per leg, never a same-second merge), with the position after each
  const seq = []
  { let pos = 0; for (const f of d ? [...d.fills].sort((a, b) => a.ms - b.ms) : []) { pos += (f.side === 'buy' ? 1 : -1) * f.qty; seq.push({ ...f, position: Math.abs(pos) }) } }

  const strip = (
    <div className="rv-strip" data-testid="rv-evidence" role="group" aria-label="Evidence for this account history">
      {blocks.length > 1 ? (
        <label className="rv-strip__acct"><span className="lab-vh">Account label</span>
          <select value={block.account} onChange={(e) => { const b = blocks.find((x) => x.account === e.target.value); if (b) { const last = [...b.list].sort((a, c) => a.exitMs - c.exitMs).pop(); setFocus({ tripKey: last.tripKey, account: b.account, day: last.day }); setSaid(`Account ${b.account}: its latest trade, ${dirWord(last.direction)} ${last.qty} ${last.symbol}, ${fmtEtTime(last.entryMs)} ET.`) } }}>{blocks.map((b) => <option key={b.account} value={b.account}>{b.account}</option>)}</select>
        </label>
      ) : <span className="rv-strip__acct"><b>{block.account}</b></span>}
      <span className="rv-chip rv-chip--ok"><b>{completeN}</b> of {block.list.length} complete{counts.owner ? ` (${counts.owner} by your answer)` : ''}</span>
      {counts.check ? <span className="rv-chip rv-chip--warn" data-testid="rv-ev-waiting"><b>{counts.check}</b> waiting for an export-boundary answer</span> : null}
      {counts.other ? <span className="rv-chip rv-chip--muted"><b>{counts.other}</b> not counted</span> : null}
      {disputed ? <span className="rv-chip rv-chip--bad"><b>{disputed}</b> disputed by a newer export</span> : null}
      <span className="rv-chip rv-chip--muted">gross before fees · not broker-verified</span>
      {counts.check && onBoundaries ? <button type="button" className="lab-btn btn-attn rv-strip__act" data-testid="rv-ev-answer" onClick={() => onBoundaries(block.account)}>Answer the export-boundary questions</button> : null}
    </div>
  )

  const nav = (
    <div className="rv-nav" data-testid="rv-nav">
      <div className="rv-nav__day">
        <button type="button" className="db-navbtn" ref={dayPrevRef} aria-label="Previous trading day" disabled={di <= 0} onClick={() => goDay(-1)}>‹</button>
        <span className="rv-nav__d"><b>{day ? shortDay(day) : '—'}</b><span className="tdy-muted"> · {plural(dayTrips.length, 'trade')}</span></span>
        <button type="button" className="db-navbtn" ref={dayNextRef} aria-label="Next trading day" disabled={di < 0 || di >= days.length - 1} onClick={() => goDay(1)}>›</button>
      </div>
      <ul className="rv-nav__list" ref={navRef} aria-label={`Trades on ${day ? fmtTradeDate(day) : ''}`} onKeyDown={onNavKey}>
        {dayTrips.map((t) => {
          const on = row && t.tripKey === row.tripKey
          const ir = intel ? intel.rows.find((x) => x.tripKey === t.tripKey) : null
          const eve = fmtEtDateTime(t.entryMs).slice(0, 10) < t.day // the session opened the evening before its trading day
          const unsure = !t.counted || isDisputed(t)
          return (
            <li key={t.tripKey}>
              <button type="button" className={`rv-nav__t${on ? ' rv-nav__t--on' : ''} rv-nav__t--${unsure ? 'unsure' : tone(t.grossCents)}`} data-trip={t.tripKey} aria-current={on ? 'true' : undefined} tabIndex={on || (idx < 0 && t === dayTrips[0]) ? 0 : -1} onClick={() => select(t)}>
                <span className="rv-nav__time">{eve ? <span className="rv-nav__eve">eve </span> : null}{fmtEtTime(t.entryMs).slice(0, 5)}{eve ? <span className="lab-vh"> the evening before</span> : null}</span>
                <span className="rv-nav__what"><span className={`rv-dir rv-dir--${t.direction}`} aria-hidden="true">{t.direction === 'short' ? '▼' : '▲'}</span>{dirWord(t.direction)} {t.qty}</span>
                <span className={`rv-nav__g ${unsure ? 'rv-unsure' : tone(t.grossCents)}`}>{money(t.grossCents)}</span>
                <span className="rv-nav__flags">
                  {isDisputed(t) ? <span className="rv-mini rv-mini--bad">disputed</span> : t.counted ? null : <span className="rv-mini rv-mini--warn" title={STATUS_TEXT[t.status]}>{t.status === 'provisional' ? 'provisional' : t.status === 'check' ? 'unconfirmed' : 'not counted'}<span className="lab-vh"> — {STATUS_TEXT[t.status]}</span></span>}
                  {t.gap && t.gap.rapid ? <span className="rv-mini rv-mini--warn">re-entry</span> : null}
                  {ir && ir.r && ir.r.status === 'ok' && ir.linkState !== 'reimported' ? <span className="rv-mini">{rText(ir.r.grossR)}{ir.r.retrospective ? ' retro' : ''}</span> : null}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <p className="tdy-muted rv-small rv-nav__hint">Arrow keys move between trades.</p>
    </div>
  )

  return (
    <section className="tf rv" aria-labelledby="tf-h" data-testid="trade-focus">
      <h3 id="tf-h" className="lab-vh">Trade inspection</h3>
      {tradeSet && !setKeys.length ? (
        <div className="rv-set" role="group" aria-labelledby="rv-set-h" data-testid="rv-set">
          <p className="rv-set__t" id="rv-set-h" tabIndex={-1}><span className="rv-set__k">From {tradeSet.from || 'Findings'}</span> <b>{tradeSet.label}</b>
            <span className="rv-set__n" data-testid="rv-set-missing">none of its {plural(tradeSet.keys.length, 'trade')} {tradeSet.keys.length === 1 ? 'is' : 'are'} in this history any more</span></p>
          {tradeSet.onBack ? <div className="rv-set__act"><button type="button" className="lab-btn" onClick={tradeSet.onBack} data-testid="rv-set-back">Back to {tradeSet.from || 'Findings'}</button></div> : null}
        </div>
      ) : null}
      {tradeSet && setKeys.length ? (
        <div className="rv-set" role="group" aria-labelledby="rv-set-h" data-testid="rv-set">
          <p className="rv-set__t" id="rv-set-h" tabIndex={-1}><span className="rv-set__k">From {tradeSet.from || 'Findings'}</span> <b>{tradeSet.label}</b>
            <span className="rv-set__n" data-testid="rv-set-pos">{setPos >= 0 ? `trade ${setPos + 1} of ${setKeys.length}${tradeSet.unit === 'list' ? ' in this list' : ''}` : `${plural(setKeys.length, 'trade')} — the selected one is not among them`}</span>
            {setKeys.length < tradeSet.keys.length ? <span className="rv-set__n" data-testid="rv-set-missing">{tradeSet.keys.length - setKeys.length} of {tradeSet.keys.length} are no longer in this history</span> : null}</p>
          <div className="rv-set__act">
            <button type="button" className="lab-btn" ref={setPrevRef} disabled={setPos <= 0} onClick={() => setStep(-1)} data-testid="rv-set-prev">Previous in {tradeSet.unit || 'finding'}</button>
            <button type="button" className="lab-btn" ref={setNextRef} disabled={setPos >= setKeys.length - 1} onClick={() => setStep(1)} data-testid="rv-set-next">Next in {tradeSet.unit || 'finding'}</button>
            {tradeSet.onBack ? <button type="button" className="lab-btn" onClick={tradeSet.onBack} data-testid="rv-set-back">Back to {tradeSet.from || 'Findings'}</button> : null}
          </div>
        </div>
      ) : null}
      {strip}
      <p className="lab-vh" role="status" aria-live="polite" data-testid="rv-said">{said}</p>
      {row && trip && d && ev ? (
        <div className={`rv-ws${narrow ? ' rv-ws--narrow' : ''}`} data-testid="tf-selected">
          {narrow ? null : nav}
          <article className={`rv-hero rv-hero--${row.direction}`} aria-labelledby="tf-card-h">
            <header className="rv-hero__head">
              <div className="rv-hero__id">
                <span className={`rv-side rv-side--${row.direction}`}>{row.direction === 'short' ? 'Short' : 'Long'}</span>
                <h4 id="tf-card-h" className="rv-hero__t" tabIndex={-1}>{d.maxPosition !== row.qty ? `${row.qty}–${d.maxPosition}` : row.qty} {row.symbol}<span className="rv-hero__sub"> · {fmtTradeDate(row.day)} · trade {idx + 1} of {dayTrips.length}</span></h4>
              </div>
              <div className="rv-hero__g">
                <span className={`rv-hero__money ${unreliable ? '' : ev.level !== 'ok' ? 'rv-unsure' : tone(row.grossCents)}`} data-testid="rv-gross">{unreliable ? 'Not reliable' : money(row.grossCents)}</span>
                <span className="rv-hero__u">gross, before fees{ev.level !== 'ok' && !unreliable ? <b className="rv-hero__unsure"> · {row.status === 'check' ? 'not confirmed' : ev.level === 'bad' ? (row.status === 'provisional' ? 'provisional' : 'disputed') : 'not counted'}</b> : null}</span>
              </div>
            </header>
            <dl className="rv-facts">
              <div><dt>Entry → exit (ET)</dt><dd>{fmtEtTime(row.entryMs)} → {fmtEtTime(row.exitMs)}</dd></div>
              <div><dt>Held</dt><dd>{holdText(row.exitMs - row.entryMs)}</dd></div>
              <div><dt>Avg entry → exit</dt><dd>{fmtAvgPrice(row.symbol, row.entryAvg)} → {fmtAvgPrice(row.symbol, row.exitAvg)}</dd></div>
              <div><dt>Points / contract</dt><dd className={ev.level !== 'ok' ? 'rv-unsure' : tone(d.pointsPerContract)}>{fmtPts(row.symbol, d.pointsPerContract, { sign: true, extra: 2, trim: true })}</dd></div>
            </dl>
            <p className={`rv-ev rv-ev--${ev.level}`} data-testid="rv-ev">
              <span className="rv-ev__k">{ev.level === 'ok' ? 'Evidence' : ev.level === 'warn' ? 'Check' : 'Warning'}</span>
              <span>{ev.text}. <span className="tdy-muted">{ev.source}{ev.identText ? ` · ${ev.identText}` : ''}.</span></span>
              {row.status === 'check' && onBoundaries ? <button type="button" className="lab-btn btn-attn" onClick={() => onBoundaries(block.account)}>Answer</button> : null}
            </p>
            <div className={`rv-hero__chart${ev.level === 'ok' ? '' : ' rv-hero__chart--caution'}`}>
              {pick && pick.series
                ? <TradeChart series={pick.series} trip={trip} title={`${row.symbol} around this trade`} />
                : <FillsChart trip={trip} title={`Your fills, ${row.symbol}`} planStop={planStop} big />}
              <p className="tf-prov">{pick && pick.series ? 'Market candles from the candle file you loaded, with your fills.' : <>Your fill prices from the CSV, not the market&rsquo;s path between them. ▲▼ opening fills, ○ closing fills.{chartSupported(row.symbol) ? (candles && candles.series.length ? ` The candle file loaded does not cover this trade (${pick ? pick.reason : 'no match'}).` : ' Load a candle file in the trade detail to see 1-minute bars.') : (['ES', 'MES'].includes(rootForPrice(row.symbol)) ? ` No market candles: this app cannot match a candle file to the contract ${row.symbol}.` : ` No market candles: ${candleCoverage(row.symbol).text}.`)}</>}</p>
            </div>
            <div className="rv-seq" tabIndex={0} role="region" aria-label={`Fills of this trade (${seq.length}), scrollable`}>
              <table className="rv-seq__t">
                <caption className="lab-vh">Fills of this trade, in order</caption>
                <thead><tr><th scope="col">Time (ET)</th><th scope="col">Fill</th><th scope="col">Price</th><th scope="col">Position after</th><th scope="col">Role</th></tr></thead>
                <tbody>{seq.map((f, i) => <tr key={`${f.id}:${i}`}><td>{fmtEtTime(f.ms)}</td><td>{f.side === 'buy' ? 'Buy' : 'Sell'} {f.qty}</td><td>{fmtFillPrice(row.symbol, f.price)}</td><td>{f.position}</td><td>{f.opening ? 'entry' : 'exit'}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="rv-hero__nav">
              <button type="button" className="lab-btn" ref={prevRef} data-testid="rv-prev" disabled={!prevT} onClick={() => step(-1)} aria-label={prevT ? `Previous trade: ${fmtEtTime(prevT.entryMs)}, ${dirWord(prevT.direction)} ${prevT.qty}` : 'Previous trade, none earlier this day'}>‹ Previous</button>
              <span className="tdy-muted rv-small">{idx + 1} / {dayTrips.length}</span>
              <button type="button" className="lab-btn" ref={nextRef} data-testid="rv-next" disabled={!nextT} onClick={() => step(1)} aria-label={nextT ? `Next trade: ${fmtEtTime(nextT.entryMs)}, ${dirWord(nextT.direction)} ${nextT.qty}` : 'Next trade, none later this day'}>Next ›</button>
              <button type="button" className="lab-btn rv-hero__detail" onClick={() => onOpenDetail(row.tripKey)}>Full trade detail</button>
            </div>
          </article>
          {narrow ? <details className="rv-panel rv-panel--fold" data-testid="rv-nav-fold"><summary><span className="rv-panel__t">All trades on {day ? shortDay(day) : ''}</span><span className="rv-panel__s">· {dayTrips.length}</span></summary><div className="rv-panel__b">{nav}</div></details> : null}
          <div className="rv-insp">
            <PlanPanel row={intelRow} trip={trip} narrow={narrow} candidates={candidates}
              onAttach={onOpenExecution && intel ? () => onOpenExecution({ day: row.day, account: block.account, tripKey: row.tripKey }) : null} />
            {spec ? <Shots spec={spec} rev={shotsRev} trip={trip} symbol={row.symbol} narrow={narrow} onOpenDetail={() => onOpenDetail(row.tripKey)} /> : null}
            <DisciplinePanel tapeTrip={tapeTrip} finds={finds} guardHit={guardHit} narrow={narrow} rapidMin={model ? model.rapidMin : null} />
            <Panel id="rv-around" title="Around it" summary={`· ${plural(dayTrips.length, 'trade')} that day`} narrow={narrow} testid="tf-around">
              {prevT || nextT ? (
                <ul className="tf-rel">
                  {prevT ? <li><button type="button" className="ex-link" onClick={() => { select(prevT, 'Previous trade'); toHero() }}>Previous: {fmtEtTime(prevT.entryMs).slice(0, 5)} {dirWord(prevT.direction)} {prevT.qty} {money(prevT.grossCents)}</button><span className="tdy-muted"> — this one entered {holdText(row.entryMs - prevT.exitMs)} after its exit</span></li> : null}
                  {nextT ? <li><button type="button" className="ex-link" onClick={() => { select(nextT, 'Next trade'); toHero() }}>Next: {fmtEtTime(nextT.entryMs).slice(0, 5)} {dirWord(nextT.direction)} {nextT.qty} {money(nextT.grossCents)}</button><span className="tdy-muted"> — entered {holdText(nextT.entryMs - row.exitMs)} after this exit</span></li> : null}
                </ul>
              ) : <p className="tdy-muted">The only trade of {fmtTradeDate(row.day)}.</p>}
            </Panel>
            {d.idea || (d.notes && d.notes.length) ? (
              <Panel id="rv-notes" title="Setup & notes" narrow={narrow} testid="tf-notes">
                {d.idea ? <p>Setup: confirmed{d.idea.attempt ? `, attempt ${d.idea.attempt} of ${d.idea.attempts}` : ''}. {onShowIdea ? <button type="button" className="ex-link" onClick={() => onShowIdea(d.idea.id)}>Open the setup</button> : null}</p> : null}
                {d.notes && d.notes.length ? <ul className="rv-list">{d.notes.slice(0, 4).map((n) => <li key={n.field}><b>{n.label}:</b> {String(n.value)}</li>)}</ul> : null}
              </Panel>
            ) : null}
          </div>
        </div>
      ) : null}
      <details className="rv-tape" data-testid="rv-tape" open={!narrow || undefined}>
        <summary>The day on the ET clock (session tape)</summary>
        <DayTape key={cur ? `${cur.account}|${cur.day}` : 'none'} execSnap={execSnap} id="lab-tape" title="Session tape · pick a trade" initialDay={cur ? cur.day : null} initialAccount={cur ? cur.account : null}
          onSelect={(t) => { if (t) { setFocus({ tripKey: t.tripKey, account: t.account, day: t.day }); setSaid(`Selected on the tape: ${dirWord(t.direction)} ${t.qty} ${t.symbol}, ${fmtEtTime(t.entryMs)} ET.`) } }}
          onOpenTrip={(t) => onOpenDetail(t.tripKey)} />
      </details>
    </section>
  )
}
