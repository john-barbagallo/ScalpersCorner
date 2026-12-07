// Trade chart (V1.1 workstream E, PROTOTYPE). Draws a CandleSeries (review/candles.js) around one round trip with its
// exact fills, the trader's own levels and every data gap. Hand-rolled SVG: no chart dependency (the Lab's privacy
// boundary admits React only — src/test/review-privacy.test.js). Mounted in the Lab's Trade detail with candles from a
// candle file the trader loads (no provider is connected — docs/cockpit2/HISTORICAL_DATA_IMPORT.md); the dev-only
// chart-preview page uses it with synthetic candles.
//
// Interaction: drag or ← / → to pan, mouse wheel or + / − to zoom, Home to reset; 1-minute / 5-minute; REPLAY hides every
// bar that had not closed at the chosen decision time (no future price action shown as if it were known).

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { validateSeries, contractMismatch, aggregate, tradeWindow, windowBars, fillMarkers, replayAt, etClock } from '../../../review/candles.js'
import { fmtEtTime } from '../../../review/time.js'
import { fmtFillPrice, fmtAvgPrice } from '../../priceFormat.js'

const etClockSec = (ms) => fmtEtTime(ms)

const PAD = { l: 8, r: 64, t: 14, b: 28 }
const MIN = 60000

function niceStep(range, target) {
  const raw = range / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * pow) return m * pow
  return 10 * pow
}

export default function TradeChart({ series, trip, levels = [], title = 'Trade chart' }) {
  // Review Desk V3: the contract's own tick precision for prices, bounded extra decimals for averages (display only)
  const fmtPx = (p) => fmtFillPrice(trip.symbol, p)
  const fmtAvg = (p) => fmtAvgPrice(trip.symbol, p)
  const hintId = useId()
  const check = useMemo(() => validateSeries(series), [series])
  const mismatch = series && trip ? contractMismatch(series, trip) : null
  const [interval, setBarMinutes] = useState(1)
  const win = useMemo(() => (trip ? tradeWindow(trip, { interval }) : null), [trip, interval])
  const [view, setView] = useState(null) // { from, to } while zoomed / panned
  const [replay, setReplay] = useState(false)
  const [decision, setDecision] = useState(trip ? trip.entryMs : 0) // replay starts at the exact entry instant
  const drag = useRef(null)
  const check5 = useMemo(() => (check.ok ? aggregate(series, 5) : null), [series, check.ok]) // computed once per series
  // wheel zoom needs a NON-passive native listener: React's onWheel is passive, so the dialog would scroll as well
  const svgRef = useRef(null)
  const wheelRef = useRef(null)
  useEffect(() => {
    const el = svgRef.current
    if (!el) return undefined
    const fn = (e) => { e.preventDefault(); if (wheelRef.current) wheelRef.current(e) }
    el.addEventListener('wheel', fn, { passive: false })
    return () => el.removeEventListener('wheel', fn)
  })
  // the drawing is sized to its container in CSS pixels, so axis text stays readable on a phone (taller, fewer ticks)
  const box = useRef(null)
  const [cw, setCw] = useState(760)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((es) => { const w = Math.round(es[0].contentRect.width); if (w > 0) setCw(w) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const W = Math.max(280, Math.min(1100, cw))
  const narrow = W < 520
  const H = narrow ? Math.round(W * 0.9) : Math.round(W * 0.5)

  if (!check.ok || mismatch) {
    return (
      <figure className="tc tc--off">
        <figcaption><b>{title}</b>: candles not shown — {mismatch || check.errors.slice(0, 3).join('; ')}.</figcaption>
      </figure>
    )
  }
  const s = interval === 5 ? check5 : series
  const step = s.interval * MIN
  // decision times: the exact entry instant, then every bar boundary up to a FIXED horizon of 6 h after the entry —
  // never the exit and never the end of the candles (a candle file built from the request ends 20 minutes after the
  // exit, so its end would tell when the trade ended; UX review 2026-10-20). Past the data, no new candles appear.
  const horizon = trip.entryMs + 6 * 3600000
  const decisionOptions = [trip.entryMs]
  for (let t = Math.floor(trip.entryMs / step) * step + step; t <= horizon; t += step) decisionOptions.push(t)
  const decisionNow = decisionOptions.includes(decision) ? decision : (decisionOptions.filter((t) => t <= decision).pop() ?? decisionOptions[0])
  // in replay the window's right edge follows the decision time (15 minutes past it), never the real exit — the empty
  // space to the right would otherwise tell how long the trade lasted
  const replaySpan = replay ? { from: win.from, to: Math.ceil((Math.max(decisionNow, trip.entryMs) + 15 * MIN) / step) * step } : null
  const span = view || replaySpan || win
  // in replay, gaps and completeness are computed only up to the decision (a later provider gap or holiday is future
  // information too); the number of hidden candles is not shown
  const known = replay ? windowBars(s, span.from, Math.max(span.from, Math.min(span.to, Math.floor(decisionNow / step) * step))) : windowBars(s, span.from, span.to)
  const { gaps, completeness, expectedBars } = known
  const allBars = windowBars(s, span.from, span.to).bars
  const markersAll = fillMarkers(trip)
  const shown = replay ? replayAt({ ...s, bars: allBars }, markersAll, decisionNow) : { bars: allBars, markers: markersAll, hiddenBars: 0 }
  const bars = shown.bars
  const markers = shown.markers.filter((m) => m.t >= span.from && m.t < span.to)

  // y range from what is VISIBLE (in replay: never from hidden bars, so the scale leaks nothing either)
  const ys = [...bars.flatMap((b) => [b.h, b.l]), ...markers.map((m) => m.price), ...levels.map((l) => l.price)]
  if (!replay || decisionNow >= trip.exitMs) ys.push(trip.entryAvg, trip.exitAvg)
  // nothing visible yet: a neutral scale (never centred on the trade's own prices, which would be future information)
  const emptyScale = !ys.length
  const lo0 = emptyScale ? 0 : Math.min(...ys), hi0 = emptyScale ? 1 : Math.max(...ys)
  const padY = Math.max((hi0 - lo0) * 0.08, 0.5)
  const lo = lo0 - padY, hi = hi0 + padY
  const x = (t) => PAD.l + ((t - span.from) / (span.to - span.from)) * (W - PAD.l - PAD.r)
  const y = (p) => PAD.t + ((hi - p) / (hi - lo)) * (H - PAD.t - PAD.b)
  const bw = Math.max(1, ((W - PAD.l - PAD.r) * step) / (span.to - span.from) * 0.7)
  const pStep = niceStep(hi - lo, narrow ? 4 : 6)
  const pTicks = []
  for (let p = Math.ceil(lo / pStep) * pStep; p <= hi; p += pStep) pTicks.push(p)
  const tStepMin = niceStep((span.to - span.from) / MIN, narrow ? 3 : 6)
  const tTicks = []
  for (let t = Math.ceil(span.from / (tStepMin * MIN)) * tStepMin * MIN; t < span.to; t += tStepMin * MIN) tTicks.push(t)

  // zoom / pan limits. In REPLAY they come from the entry and the fixed 6 h horizon only: the end of the candles and the
  // default window both follow the exit, so a limit taken from them would reveal when the trade ended (UX review)
  const maxW = replay ? 6 * 3600000 : Math.max(6 * 3600000, win.to - win.from)
  const dataFrom = s.bars.length ? s.bars[0].t : win.from, dataTo = s.bars.length ? s.bars[s.bars.length - 1].t + step : win.to
  const rightEnd = replay ? horizon : Math.max(dataTo, win.to)
  const clampSpan = (a, b) => { const w = b - a, lo = Math.min(dataFrom, win.from) - w / 2, hi = rightEnd + w / 2; const a2 = Math.min(Math.max(a, lo), hi - w); return { from: a2, to: a2 + w } }
  const zoom = (f, centre = (span.from + span.to) / 2) => {
    const w = Math.min(Math.max((span.to - span.from) * f, 10 * step), maxW)
    const a = Math.round((centre - (centre - span.from) * (w / (span.to - span.from))) / step) * step
    setView(clampSpan(a, a + Math.round(w / step) * step))
  }
  const pan = (frac) => { const d = Math.round(((span.to - span.from) * frac) / step) * step; setView(clampSpan(span.from + d, span.to + d)) }
  const onKey = (e) => {
    const act = { ArrowLeft: () => pan(-0.2), ArrowRight: () => pan(0.2), '+': () => zoom(0.7), '=': () => zoom(0.7), '-': () => zoom(1 / 0.7), Home: () => setView(null) }[e.key]
    if (act) { e.preventDefault(); act() }
  }
  const tAtClientX = (svg, clientX) => { const r = svg.getBoundingClientRect(); return span.from + ((clientX - r.left) / r.width * W - PAD.l) / (W - PAD.l - PAD.r) * (span.to - span.from) }
  wheelRef.current = (e) => zoom(e.deltaY < 0 ? 0.85 : 1 / 0.85, tAtClientX(e.currentTarget, e.clientX))
  // at 5-minute a fill is drawn at the centre of ITS candle (its exact second stays in the tooltip and the table), so it
  // never looks like part of the previous candle
  // (in replay never to the right of the decision line: a known fill must not look like a future one)
  const mx = (t) => (s.interval > 1 ? x(replay ? Math.min(Math.floor(t / step) * step + step / 2, decisionNow) : Math.floor(t / step) * step + step / 2) : x(t))

  // in replay, nothing after the decision time may appear anywhere: not in the summary, the legend or the fills table
  const exitKnown = !replay || decisionNow >= trip.exitMs
  const entryKnown = !replay || decisionNow >= trip.entryMs
  const knownFills = replay ? markersAll.filter((m) => m.t <= decisionNow) : markersAll
  const summary = `${entryKnown ? `${trip.direction} ${trip.symbol}, first entry at ${etClock(trip.entryMs)} ET` : `${trip.symbol}, before the entry`}${exitKnown ? `, ${trip.qty} contracts, avg entry ${fmtAvg(trip.entryAvg)}, exit ${fmtAvg(trip.exitAvg)} at ${etClock(trip.exitMs)} ET` : ''}; ${bars.length} ${s.interval}-minute candles shown${gaps.length ? `, ${gaps.length} gap${gaps.length === 1 ? '' : 's'} marked` : ''}${replay ? `, replay at ${etClock(decisionNow)} ET, later candles hidden` : ''}`

  return (
    <figure className="tc">
      <figcaption className="tc__cap">
        <b>{title}</b> <span className="tc__src">{s.instrument.contract} · {s.interval}-minute · {s.provider.name}{s.entitlement === 'synthetic' ? ' · SYNTHETIC prices' : ''}</span>
      </figcaption>
      <div className="tc__controls" role="toolbar" aria-label="Chart controls">
        <span className="perf-seg" role="group" aria-label="Candle interval">
          {[1, 5].map((m) => <button key={m} type="button" aria-pressed={interval === m} className={`lab-btn ${interval === m ? 'perf-seg--on' : ''}`} onClick={() => { setBarMinutes(m); setView(null) }}>{m} min</button>)}
        </span>
        <button type="button" className="lab-btn" onClick={() => zoom(0.7)} aria-label="Zoom in">+</button>
        <button type="button" className="lab-btn" onClick={() => zoom(1 / 0.7)} aria-label="Zoom out">−</button>
        <button type="button" className="lab-btn" onClick={() => pan(-0.2)} aria-label="Pan earlier">◀</button>
        <button type="button" className="lab-btn" onClick={() => pan(0.2)} aria-label="Pan later">▶</button>
        {/* aria-disabled, not disabled: a disabled button drops keyboard focus to the page (S8 UX review) */}
        <button type="button" className="lab-btn" onClick={() => { if (view) setView(null) }} aria-disabled={!view}>Reset view</button>
        <label className="tc__replay"><input type="checkbox" checked={replay} onChange={(e) => { setReplay(e.target.checked); setDecision(trip.entryMs); setView(null) }} /> Replay</label>
        {replay ? (
          <>
            <label className="tc__decision"><span className="lab-vh">Decision time</span>
              <select value={decisionNow} onChange={(e) => setDecision(Number(e.target.value))} aria-label="Decision time (ET)">
                {decisionOptions.map((t) => <option key={t} value={t}>{t === trip.entryMs ? `${etClockSec(t)} ET (entry)` : `${etClock(t)} ET`}</option>)}
              </select>
            </label>
            <button type="button" className="lab-btn" disabled={decisionNow >= decisionOptions[decisionOptions.length - 1]} onClick={() => setDecision(decisionOptions.find((t) => t > decisionNow) ?? decisionNow)} aria-label="Reveal the next candle">Next candle</button>
          </>
        ) : null}
      </div>
      <div ref={box} className="tc__box">
      <svg
        ref={svgRef} className="tc__svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} aria-describedby={hintId} tabIndex={0} onKeyDown={onKey}
        onPointerDown={(e) => { drag.current = { x: e.clientX, span }; e.currentTarget.setPointerCapture?.(e.pointerId) }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const r = e.currentTarget.getBoundingClientRect()
          const dt = -((e.clientX - drag.current.x) / r.width) * W / (W - PAD.l - PAD.r) * (drag.current.span.to - drag.current.span.from)
          const d = Math.round(dt / step) * step
          setView(clampSpan(drag.current.span.from + d, drag.current.span.to + d)) // same limits as the buttons (replay: exit-independent)
        }}
        onPointerUp={() => { drag.current = null }}
      >
        {gaps.map((g) => (
          <g key={g.from} className={`tc__gap tc__gap--${g.kind}`}>
            <rect x={x(g.from)} y={PAD.t} width={Math.max(1, x(g.to) - x(g.from))} height={H - PAD.t - PAD.b} />
            {x(g.to) - x(g.from) >= 18 || g.kind !== 'no-trades' ? <text x={(x(g.from) + x(g.to)) / 2} y={PAD.t + 12} textAnchor="middle">{g.kind === 'closed' ? 'market closed' : g.kind === 'no-trades' ? 'no trades' : 'no data'}</text> : null}
            <title>{g.kind === 'closed' ? 'Market closed (scheduled halt or weekend)' : g.kind === 'no-trades' ? 'No trades in these minutes: the provider prints a bar only when something traded' : 'No data: the provider returned nothing for these minutes (gap, holiday or not requested)'}</title>
          </g>
        ))}
        {replay ? <rect className="tc__future" x={x(decisionNow)} y={PAD.t} width={Math.max(0, x(span.to) - x(decisionNow))} height={H - PAD.t - PAD.b} /> : null}
        {emptyScale ? <text className="tc__axis" x={W / 2} y={H / 2} textAnchor="middle">no candles closed before this time</text> : null}
        {emptyScale ? null : pTicks.map((p) => <g key={p}><line className="tc__grid" x1={PAD.l} x2={W - PAD.r} y1={y(p)} y2={y(p)} /><text className="tc__axis" x={W - PAD.r + 4} y={y(p) + 4}>{fmtPx(p)}</text></g>)}
        {tTicks.map((t) => { const tx = x(t); const anchor = tx < PAD.l + 18 ? 'start' : tx > W - PAD.r - 18 ? 'end' : 'middle'; return <text key={t} className="tc__axis" x={tx} y={H - 8} textAnchor={anchor}>{etClock(t)}</text> })}
        {levels.map((l) => (
          <g key={`${l.label}${l.price}`} className="tc__level">
            <line x1={PAD.l} x2={W - PAD.r} y1={y(l.price)} y2={y(l.price)} />
            <text x={PAD.l + 4} y={y(l.price) - 3}>{l.label} {fmtPx(l.price)} (yours)</text>
          </g>
        ))}
        {bars.map((b) => {
          const up = b.c >= b.o
          const cx = x(b.t + step / 2)
          return (
            <g key={b.t} className={`tc__bar ${up ? 'tc__bar--up' : 'tc__bar--down'} ${b.partial ? 'tc__bar--partial' : ''}`}>
              <line x1={cx} x2={cx} y1={y(b.h)} y2={y(b.l)} />
              <rect x={cx - bw / 2} y={y(Math.max(b.o, b.c))} width={bw} height={Math.max(1, Math.abs(y(b.o) - y(b.c)))} />
              <title>{`${etClock(b.t)} ET · O ${fmtPx(b.o)} H ${fmtPx(b.h)} L ${fmtPx(b.l)} C ${fmtPx(b.c)}${b.v != null ? ` · vol ${b.v}` : ''}${b.partial ? ` · built from ${b.minutes} of 5 minutes` : ''}`}</title>
            </g>
          )
        })}
        {exitKnown ? <line className="tc__avg tc__avg--entry" x1={x(trip.entryMs)} x2={x(trip.exitMs)} y1={y(trip.entryAvg)} y2={y(trip.entryAvg)} /> : null}
        {!replay || decisionNow >= trip.exitMs ? <line className="tc__avg tc__avg--exit" x1={x(trip.entryMs)} x2={x(trip.exitMs)} y1={y(trip.exitAvg)} y2={y(trip.exitAvg)} /> : null}
        {markers.map((m) => {
          const cx = mx(m.t), cy = y(m.price), up = m.side === 'buy'
          const d = up ? `M${cx},${cy + 2} l-6,10 l12,0 z` : `M${cx},${cy - 2} l-6,-10 l12,0 z`
          return <path key={`${m.id}-${m.i}`} d={d} className={`tc__fill tc__fill--${m.side} tc__fill--${m.role}`}><title>{`${m.side} ${m.qty} @ ${fmtPx(m.price)} · ${etClockSec(m.t)} ET · ${m.role === 'open' ? 'adds to the position' : 'reduces / closes'}${m.reversal ? ` · part of reversing fill ${m.id} (the rest belongs to the ${m.role === 'open' ? 'previous' : 'next'} trade)` : ''}`}</title></path>
        })}
      </svg>
      </div>
      <p id={hintId} className="cal-sub tc__hint">Chart keys: ← / → pan, + / − zoom, Home resets (or drag and use the mouse wheel).{replay ? ' Replay hides only this chart — the trade facts above already show the outcome.' : ''}</p>
      <div className="tc__legend">
        <span><span className="tc__key tc__key--buy">▲</span> buy fill</span> <span><span className="tc__key tc__key--sell">▼</span> sell fill</span>
        {exitKnown ? <><span><span className="tc__key tc__key--entry">— —</span> avg entry {fmtAvg(trip.entryAvg)}</span> <span><span className="tc__key tc__key--exit">— —</span> avg exit {fmtAvg(trip.exitAvg)}</span></> : <span>averages appear when the trade has closed</span>}
        {levels.length ? <span><span className="tc__key tc__key--level">——</span> your levels</span> : null}
      </div>
      <div className="cal-sub tc__prov">
        Candles: {s.provider.name} · contract {s.instrument.contract} (exact) · times ET (stored UTC, bar open) · completeness {completeness == null ? '—' : `${Math.round(completeness * 100)}%`} of {expectedBars} expected bars{gaps.some((g) => g.kind === 'missing') ? ' · gaps are marked, never filled' : ''}{gaps.some((g) => g.kind === 'no-trades') ? ' · "no trades" = minutes in which nothing traded (no bar printed), not missing data' : ''} · entitlement: {s.entitlement} · cache: {s.cache.status}.
        {replay ? ` Replay at ${etClockSec(decisionNow)} ET: only candles that had closed and fills up to that second are shown; later candles, gaps and completeness are hidden. Fill times are whole seconds.` : ''}
      </div>
      <details className="tc__table">
        <summary>Fills as a table ({knownFills.length}{replay && knownFills.length < markersAll.length ? ' so far' : ''})</summary>
        <table className="cal-table lab-table">
          <caption className="lab-vh">Fills of this trade</caption>
          <thead><tr><th scope="col">Time (ET)</th><th scope="col">Side</th><th scope="col">Qty</th><th scope="col">Price</th><th scope="col">Effect</th></tr></thead>
          <tbody>{knownFills.map((m) => <tr key={`${m.id}-${m.i}`}><td>{etClockSec(m.t)}</td><td>{m.side}</td><td>{m.qty}</td><td>{fmtPx(m.price)}</td><td>{m.role === 'open' ? 'opens / adds' : 'reduces / closes'}{m.reversal ? ` · part of reversing fill ${m.id}` : ''}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  )
}
