// Trade Review Lab — TRADE DETAIL panel. READ-ONLY: it shows one reconstructed round trip as the Lab already knows it
// (review/tradeDetail.js) and changes nothing. Notes are edited under Trade ideas, fees in Daily review. A modal
// dialog: focus moves into it and stays inside (a tap on its text included), everything behind it is inert and does
// not scroll, Escape or Close returns focus to the button that opened it.

import { Component, useEffect, useMemo, useRef } from 'react'
import TradeChart from './chart/TradeChart.jsx'
import ChartAttachments from './ChartAttachments.jsx'
import { candleCoverage } from '../../review/chartAttachments.js'
import { seriesForTrip, chartSupported } from '../../review/candlePack.js'
import { priceDigitsOfSymbol } from '../../instruments/registry.js'
import { fillContradictions } from '../../review/candles.js'
import { fmtEtDateTime, fmtEtTime } from '../../review/time.js'
import { usd, mins, tone } from './format.js'
import { plural } from './copy.js'
import { fmtFillPrice, fmtAvgPrice } from '../priceFormat.js'

const pts = (v, digits = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)} pt`)

function Facts({ items }) {
  return (
    <dl className="td-facts">
      {items.filter(Boolean).map(([k, v, cls]) => <div key={k}><dt>{k}</dt><dd className={cls || ''}>{v}</dd></div>)}
    </dl>
  )
}

function NetLine({ net }) {
  if (net.state === 'only-trade') return <>{usd(net.netCents)} <span className="td-muted">({usd(-net.feesCents)} fees typed for the day; {net.text})</span></>
  if (net.state === 'shared') return <span className="td-muted">not per trade: {net.text}{net.crossAccount ? '' : <> (day net {net.dayNetCents == null ? '—' : usd(net.dayNetCents)})</>}</span>
  return <span className="td-muted">not shown: {net.text}</span>
}

// A chart that cannot be drawn from a loaded file says so; it never takes the page down with it (S8 security review:
// defence in depth behind validateSeries). Keyed by the file, so a new file gets a fresh attempt.
export class ChartBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { /* no console output: nothing about the trade or the file is logged */ }
  render() {
    return this.state.failed
      ? <div className="td-chart" role="alert"><b>Unavailable:</b> the chart could not be drawn from this candle file. Load another file; nothing was fetched or stored.</div>
      : this.props.children
  }
}

// Historical chart: candles only from a candle file the trader loaded this session (exact contract, covering the trade's
// entry to exit — review/candlePack.js seriesForTrip), else "Unavailable" with the reason. Nothing is fetched, drawn
// from another contract, estimated or stored.
function ChartSection({ d, trip, candles, onLoadCandles, onCandleRequest }) {
  const charted = chartSupported(d.symbol)
  const pick = useMemo(() => (trip && charted && candles.series.length ? seriesForTrip(candles.series, trip) : null), [trip, charted, candles.series])
  const bad = useMemo(() => (pick && pick.series ? fillContradictions(pick.series, trip) : []), [pick, trip])
  // ES / MES quarterly only (candlePack.js); every other root says so and points to the trader's own screenshot below
  const reason = !charted ? candleCoverage(d.symbol).text
    : !trip ? 'this trade is not in the current history'
    : !candles.series.length ? 'no candle file is loaded. This app has no market-data connection: candles come only from a candle file you load, kept in memory for this session'
      : pick.reason
  return (
    <section className="td-sec" aria-labelledby="td-h-chart">
      <h4 id="td-h-chart" className="perf-h4">Historical chart</h4>
      {bad.length ? (
        <p className="td-chart-err" role="alert">
          <b>These candles do not match this trade:</b> checked over the whole trade, exit included (not limited by replay), {bad.length === 1 ? 'a fill lies' : `${bad.length} fills lie`} outside the high–low of {bad.length === 1 ? 'its' : 'their'} 1-minute candle. The candles may be from another contract or not market data, or the time zone chosen when the CSV was imported may be wrong — read the chart with care.
        </p>
      ) : null}
      {pick && pick.series ? <ChartBoundary key={candles.fileName || ''}><TradeChart series={pick.series} trip={trip} title={`${d.symbol} around this trade`} /></ChartBoundary>
        : <div className="td-chart" role="note"><b>Unavailable:</b> {reason}. No candles are drawn, estimated or fetched.</div>}
      {charted ? <><div className="td-chart-tools">
        <label className="lab-btn td-chart-load">Load candle file
          <input type="file" accept=".json,application/json" className="lab-vh" aria-describedby="td-chart-note" onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; onLoadCandles(f) }} />
        </label>
        {trip ? <button type="button" className="lab-btn" onClick={() => onCandleRequest(trip)}>Download candle request</button> : null}
      </div>
      <p id="td-chart-note" className="cal-sub" role="status">
        {candles.fileName ? `Candle file: ${candles.fileName} (${candles.series.length} series, ${[...new Set(candles.series.map((s) => s.instrument.contract))].join(', ')}) — in memory for this session only. ` : ''}
        The candle request names only the exact contract ({d.symbol}) and the minutes around this trade — no prices, P&amp;L, account or fills.
      </p>
      {candles.error ? <p className="cal-sub td-chart-err" role="alert">Candle file refused: {candles.error}. Nothing from it was loaded{candles.fileName ? ` — ${candles.fileName} is still the file in use` : ''}.</p> : null}
      </> : null}
    </section>
  )
}

// WebKit (iOS Safari) does not focus a button when it is TAPPED, so document.activeElement is <body> when the dialog mounts
// and closing it would leave focus nowhere (acceptance 2026-11-20). The last pressed control is remembered (capture phase,
// document level) and used as the opener when nothing else holds focus.
let lastPressed = null
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => { const t = e.target && e.target.closest ? e.target.closest('button, a[href], [tabindex], summary, input, select') : null; lastPressed = t || null }, true)
}
function openerNow() {
  if (typeof document === 'undefined') return null
  const a = document.activeElement
  if (a && a !== document.body) return a
  return lastPressed && lastPressed.isConnected ? lastPressed : null
}

// attachments: { scope, historyId, evalId, readOnly, trips, tripsByKey, idb? } — where this trade's chart screenshots are kept
// (ChartAttachments.jsx); null = none offered (no signed-in device storage)
export default function TradeDetail({ detail, trip = null, candles = { series: [], fileName: null, error: null }, onLoadCandles = () => {}, onCandleRequest = () => {}, onClose, onShowIdea, attachments = null }) {
  const pd = priceDigitsOfSymbol(detail && detail.symbol) // the contract's own decimals (SI / NG: 3)
  const boxRef = useRef(null)
  const opener = useRef(openerNow())
  const keepFocus = useRef(false) // the idea link moves focus elsewhere on purpose: do not pull it back to the opener
  const keyRef = useRef(null)
  useEffect(() => {
    const box = boxRef.current
    const title = () => document.getElementById('td-title')
    // inert = everything that is not on the dialog's own ancestor path (no tab stops, no screen-reader browsing)
    const made = []
    for (let node = box.parentElement; node && node !== document.body; node = node.parentElement) {
      for (const sib of node.parentElement ? node.parentElement.children : []) {
        if (sib !== node && !sib.hasAttribute('inert')) { sib.setAttribute('inert', ''); made.push(sib) }
      }
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden' // the page behind does not scroll
    const onKey = (e) => keyRef.current && keyRef.current(e)
    const onFocusIn = (e) => { if (!box.contains(e.target) && title()) title().focus() }
    document.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocusIn)
    if (title()) title().focus()
    const back = opener.current
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocusIn)
      for (const el of made) el.removeAttribute('inert')
      document.body.style.overflow = overflow
      if (!keepFocus.current && back && back.isConnected && back.focus) back.focus()
    }
  }, [])
  // keys are handled at the DOCUMENT, so they still work after a tap on plain text inside the dialog
  keyRef.current = (e) => {
    const box = boxRef.current
    if (!box) return
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    if (e.key !== 'Tab') return
    const f = [...boxRef.current.querySelectorAll('button, [href], summary, [tabindex]:not([tabindex="-1"]), input:not([type=hidden]), select')].filter((x) => !x.disabled)
    if (!f.length) return
    const first = f[0], last = f[f.length - 1]
    const inside = box.contains(document.activeElement)
    if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
    if (e.shiftKey && (document.activeElement === first || document.activeElement === document.getElementById('td-title') || document.activeElement === box)) { e.preventDefault(); last.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }
  const d = detail
  return (
    <div className="td-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="td" role="dialog" aria-modal="true" aria-labelledby="td-title" ref={boxRef} tabIndex={-1}>
        <div className="td-head">
          <h3 id="td-title" tabIndex={-1} className="sl-h3">
            {d ? <><span className={`sl-dir sl-dir--${d.direction}`}>{d.direction}</span> {d.qty} {d.symbol} <span className="cal-n">trade detail · read-only</span></> : 'Trade detail'}
          </h3>
          <button type="button" className="lab-btn td-close" onClick={onClose}>Close</button>
        </div>
        {!d ? <div className="lab-notice lab-notice--info" role="status">This trade is not in this account history any more (a restore or a new import changed it). Nothing was changed.</div> : (
          <div className="td-body">
            {d.provisional ? <div className="lab-notice lab-notice--warn">{d.flags.some((f) => /contradict each other/.test(f)) ? <>Not reliable: {d.flags.join('; ')}. Its figures rest on executions counted twice.</> : <>Provisional: {d.flags.join('; ')}. Its gross is exact; the order of its fills is not proven.</>}</div> : null}
            <section className="td-sec" aria-labelledby="td-h-trade">
              <h4 id="td-h-trade" className="perf-h4">The trade</h4>
              <Facts items={[
                ['Account', d.account],
                ['Contract', <>{d.symbol}{d.contract ? <span className="td-muted"> · {d.contract.root} {d.contract.month} {d.contract.year}</span> : null}</>],
                ['Direction', d.direction],
                ['Contracts', `${d.qty}${d.maxPosition !== d.qty ? ` (largest position ${d.maxPosition})` : ''}`],
                ['Entry', <>{fmtEtDateTime(d.entryMs)} ET{d.entryTradingDay !== fmtEtDateTime(d.entryMs).slice(0, 10) ? <span className="td-muted"> · trading day {d.entryTradingDay}</span> : null}</>],
                ['Exit', <>{fmtEtDateTime(d.exitMs)} ET{d.exitTradingDay !== fmtEtDateTime(d.exitMs).slice(0, 10) ? <span className="td-muted"> · trading day {d.exitTradingDay}</span> : null}</>],
                ['Held', mins(d.durationMin)],
                ['Average entry / exit', `${fmtAvgPrice(d.symbol, d.entryAvg)} / ${fmtAvgPrice(d.symbol, d.exitAvg)}`],
                ['Points per contract', pts(d.pointsPerContract, pd), d.pointsPerContract > 0 ? 'lab-pos' : d.pointsPerContract < 0 ? 'lab-neg' : ''],
                ['Gross P&L', d.flags.some((f) => /contradict each other/.test(f)) ? 'Not reliable' : usd(d.grossCents), tone(d.grossCents)],
                ['Fees / net', <NetLine net={d.net} />],
                ['Trade idea', d.idea ? <><button type="button" className="lab-btn perf-chip" onClick={() => { keepFocus.current = true; onClose(); onShowIdea && onShowIdea(d.idea.id) }}>{d.idea.id}</button>{d.idea.attempt ? <span className="td-muted"> attempt {d.idea.attempt} of {d.idea.attempts}</span> : d.idea.sequenceUnavailable ? <span className="td-muted"> attempt order unproven</span> : null}</> : <span className="td-muted">not in a confirmed idea</span>],
              ]} />
              <div className="cal-sub">Gross from your fill prices, before fees.{d.pointsPerContract != null ? <> Points per contract = gross ÷ (contracts × point value: {usd(Math.round(d.tickValueCents / d.tick), { sign: false })} for {d.root || d.symbol}).</> : ' Points per contract need the contract tick size from the CSV.'}</div>
            </section>

            <section className="td-sec" aria-labelledby="td-h-fills">
              <h4 id="td-h-fills" className="perf-h4">Fills <span className="cal-n">{plural(d.openingFills, 'entry fill')} · {plural(d.closingFills, 'exit fill')}</span></h4>
              <div className="cal-table-wrap">
                <table className="cal-table lab-table lab-cards td-fills" role="table" aria-label="Fills of this trade">
                  <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Time (ET)</th><th role="columnheader" scope="col">Side</th><th role="columnheader" scope="col">Qty</th><th role="columnheader" scope="col">Price</th><th role="columnheader" scope="col">Role</th><th role="columnheader" scope="col">Fill id</th></tr></thead>
                  <tbody role="rowgroup">
                    {d.fills.map((f, i) => (
                      <tr key={`${f.id}:${i}`} role="row">
                        <td role="cell" data-label="Time (ET)" className="cal-bucket lab-cell--title">{fmtEtTime(f.ms)}<span className="lab-vh"> ET</span></td>
                        <td role="cell" data-label="Side">{f.side}</td>
                        <td role="cell" data-label="Qty">{f.qty}</td>
                        <td role="cell" data-label="Price">{fmtFillPrice(d.symbol, f.price)}</td>
                        <td role="cell" data-label="Role">{f.opening ? 'entry' : 'exit'}</td>
                        <td role="cell" data-label="Fill id" className="sl-mono">{f.id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="td-sec" aria-labelledby="td-h-notes">
              <h4 id="td-h-notes" className="perf-h4">Your notes</h4>
              {d.notes.length ? <Facts items={d.notes.map((n) => [n.label, String(n.value)])} /> : <div className="cal-sub">No notes on this trade. Notes and planned stops are added under Trade ideas.</div>}
            </section>

            <ChartSection d={d} trip={trip} candles={candles} onLoadCandles={onLoadCandles} onCandleRequest={onCandleRequest} />

            <ChartAttachments {...(attachments || {})} trip={trip} symbol={d.symbol} />

            <section className="td-sec" aria-labelledby="td-h-src">
              <h4 id="td-h-src" className="perf-h4">Where this comes from</h4>
              <ul className="td-src">
                {d.files.map((f) => <li key={f.importId}>{f.fileName}{f.timeZone ? ` (times read as ${f.timeZone})` : ''}: CSV {f.lines.length === 1 ? 'line' : 'lines'} {f.lines.join(', ')}</li>)}
                <li>Rebuilt from {plural(d.rows, 'CSV row')} (matched buy/sell pairs) by first-in, first-out pairing; {d.reportedPnlCents == null ? <>the report states no P&amp;L (an executions export); gross from prices {usd(d.grossCents)}</> : <>CSV P&amp;L on those rows {usd(d.reportedPnlCents)}{d.reportedPnlCents === d.grossCents ? ', the same as the gross from prices' : `, gross from prices ${usd(d.grossCents)}`}</>}.</li>
                {d.reversalIn ? <li>Opened by the fill that closed the previous trade (a reversal).</li> : null}
                {d.reversalOut ? <li>Its last fill also opened the next trade (a reversal).</li> : null}
                {d.crossesSession ? <li>Crosses the 18:00 ET trading-day roll: counted on the exit day in Daily review.</li> : null}
                {d.disclosures.map((x) => <li key={x}>{x.charAt(0).toUpperCase() + x.slice(1)}.</li>)}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
