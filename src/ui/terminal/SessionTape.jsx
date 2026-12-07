// VISUAL-FIRST TERMINAL V2 — the SESSION TAPE: one trading day's round trips drawn on the ET clock. Real records only:
// every bar is a reconstructed round trip from the trader's CSV (entry → exit, its gross before fees, its counting
// status), the line above them is the closed-trade P&L path of that day (review/analytics.js realizedPath), and the amber
// marks are next trades entered within RAPID_REENTRY_MIN of a losing exit (review/afterTrade.js afterPairs — entered at or
// after the earlier trade closed, the same pairs the day's findings use; SC-015). It is NOT a price chart: no market price is drawn or implied.
//
// Honesty rules kept: a trip that is not counted (export-boundary question open, at the export edge, same-second fills)
// is drawn hatched and says why; a day holding a provisional trip has no P&L path (its order is unproven) and says so;
// nothing here computes money beyond adding the day's own closed trips in exit order (the existing realizedPath).
//
// Interaction: one tab stop; arrows move between trips in entry order, Enter opens the selected trip, Escape clears;
// pointer hover / tap select; the readout beside the drawing states the selection in full (never only a tooltip), and
// "As a table" lists every trip with its open action.
import { useEffect, useMemo } from 'react'
import { realizedPath } from '../../review/analytics.js'
import { afterPairs, lastClosedBefore } from '../../review/afterTrade.js'
import { RAPID_REENTRY_MIN } from '../../review/sessionConfig.js'
import { isCounted } from '../../review/executionSnapshot.js'
import { etMinutesOfMs, fmtEtTime } from '../../review/time.js'
import { fmtTradeDate } from '../../journal/journalView.js'
import { ChartFrame, Hit, useMeasure, useRoving, niceTicks, scale, money, axisMoney, tone, plural, remPx, openCell } from '../dashboard/chartKit.jsx'
import { fmtAvgPair } from '../priceFormat.js'

const MIN = 60000
export const STATUS_TEXT = {
  proven: 'counted',
  owner: 'counted (your export-boundary answer)',
  check: 'not counted yet: waits for your export-boundary answer',
  edge: 'not counted: held across the edge of an imported file',
  provisional: 'not counted: same-second fills, order unproven',
  ineligible: 'not counted',
}
const clockOf = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export const holdText = (ms) => {
  if (!(ms >= 0)) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60), r = s % 60
  if (m < 60) return r ? `${m}m ${String(r).padStart(2, '0')}s` : `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}
const dirWord = (d) => (d === 'short' ? 'Short' : 'Long')

// one account's rows for one trading day, in entry order, with the facts the tape draws. Pure.
// -> { trips: [row + { n, account, counted, holdMs, gap: null | { gapMin, afterLoss, rapid } }], path, rapid, provisional }
export function tapeModel(block, day, { rapidMin = RAPID_REENTRY_MIN } = {}) {
  const rows = (block && block.list ? block.list : []).filter((r) => r.day === day).sort((a, b) => a.entryMs - b.entryMs || (a.tripKey < b.tripKey ? -1 : 1))
  const account = block ? block.account : null
  const asTrip = (r) => ({ ...r, accountLabel: account, tradingDay: r.day, provisional: r.status === 'provisional' })
  const pairs = afterPairs(rows.map(asTrip))
  const gapOf = new Map(pairs.map((p) => [p.t.tripKey, { gapMin: p.gapMin, afterLoss: p.prev.grossCents < 0, rapid: p.prev.grossCents < 0 && p.gapMin >= 0 && p.gapMin < rapidMin, prevKey: p.prev.tripKey }]))
  // SC-036: a trip's place in the day, said only when it is known (placeInDayText)
  const placeOf = (r, i) => {
    if (rows.some((o) => o !== r && o.entryMs === r.entryMs)) return 'same-second'
    if (gapOf.has(r.tripKey)) return 'after'
    if (i === 0) return 'first'
    const prev = lastClosedBefore(asTrip(r), rows.map(asTrip).filter((o) => o.tripKey !== r.tripKey))
    return prev || r.status === 'provisional' ? 'after-uncounted' : 'no-close'
  }
  const trips = rows.map((r, i) => ({ ...r, n: i + 1, account, counted: isCounted(r.status), holdMs: r.exitMs - r.entryMs, gap: gapOf.get(r.tripKey) || null, place: placeOf(r, i) }))
  const provisional = trips.filter((t) => t.status === 'provisional').length
  const byExit = [...trips].sort((a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : 1))
  const path = provisional ? null : realizedPath(byExit)
  const dayRow = (block && block.days ? block.days.find((d) => d.day === day) : null) || null // the day as the snapshot states it
  return { day, account, trips, path, provisional, rapidMin, rapid: trips.filter((t) => t.gap && t.gap.rapid).length, dayRow }
}

// A trip without a "previous exit" — what can be said of its place in the day (SC-036). null when it has one.
export function placeInDayText(t) {
  if (!t || t.gap) return t ? null : 'Its place in the day is not known.'
  return {
    first: 'The first trade of the day on this account.',
    'same-second': 'Entered in the same second as another trade: which came first is not known.',
    'no-close': 'No earlier trade of the day had closed when this one was entered.',
    'after-uncounted': 'No earlier trade of the day had closed when this one was entered, or a not-counted trade comes before it.',
  }[t.place] || 'Its place in the day is not known.'
}

// greedy lanes: a trip goes in the first lane whose last trip has closed (overlapping positions stack)
function lanesOf(trips) {
  const ends = [], lane = new Map()
  for (const t of trips) {
    let k = ends.findIndex((e) => e <= t.entryMs)
    if (k < 0) { k = ends.length; ends.push(0) }
    ends[k] = t.exitMs; lane.set(t.tripKey, k)
  }
  return { lane, n: Math.max(1, ends.length) }
}

export function tripLine(t) {
  return `${dirWord(t.direction)} ${t.qty} ${t.symbol} · ${fmtEtTime(t.entryMs)} → ${fmtEtTime(t.exitMs)} ET · held ${holdText(t.holdMs)} · ${fmtAvgPair(t.symbol, t.entryAvg, t.exitAvg)} · ${money(t.grossCents)} gross`
}

// The drawing + its readout. `window` ({ opensAt, closesAt } ET minutes) and `nowMs` are drawn only for the current
// trade date (the window is today's setting). onOpenTrip(trip) opens the trade; onOpenDay(day, account) the day's review.
export function SessionTape({ model, id = 'tape', title = 'Session tape', icon = 'review', window: win = null, nowMs = null, onOpenTrip = null, nav = null, readout = true, onSelect = null, className = '' }) {
  const [ref, w] = useMeasure(720)
  const rem = remPx()
  const trips = model.trips
  const roving = useRoving(trips.length, (i) => onOpenTrip && onOpenTrip(trips[i]))
  const { sel, setSel, keyProps } = roving
  useEffect(() => { if (onSelect) onSelect(sel == null ? null : trips[sel] || null) }, [sel]) // eslint-disable-line react-hooks/exhaustive-deps
  const narrow = w < 440 // phone widths; beside the readout on a desktop the box is ~500 px and keeps the tall drawing
  const { lane, n: lanes } = useMemo(() => lanesOf(trips), [trips])

  // the clock: continuous ET minutes from the day's first entry (across midnight). A gap of more than BREAK_MIN between
  // trips is drawn as an AXIS BREAK, so one overnight (Globex) trade never squeezes the day session into a sliver.
  const t0 = trips.length ? Math.min(...trips.map((t) => t.entryMs)) : null
  const t1 = trips.length ? Math.max(...trips.map((t) => t.exitMs)) : null
  const minOf = (ms) => (t0 == null ? etMinutesOfMs(ms) : etMinutesOfMs(t0) + (ms - t0) / MIN)
  // the window and "now" are today's only (DayTape passes them for the current trade date); a day whose first entry is in
  // the evening session puts the day window on the next calendar date of the continuous clock
  const winOff = t0 != null && etMinutesOfMs(t0) >= 18 * 60 ? 1440 : 0
  const W = win && Number.isFinite(win.opensAt) && Number.isFinite(win.closesAt) ? { a: win.opensAt + winOff, b: win.closesAt + winOff } : null
  const nowM = W && Number.isFinite(nowMs) ? minOf(nowMs) : null
  const PADM = 5, BREAK_MIN = 60
  let segs = []
  if (!trips.length) segs = [W ? { ...W } : { a: 570, b: 960 }]
  else {
    for (const t of [...trips].sort((p, q) => p.entryMs - q.entryMs)) {
      const a = minOf(t.entryMs) - PADM, b = minOf(t.exitMs) + PADM
      const last = segs[segs.length - 1]
      if (last && a - last.b <= BREAK_MIN) last.b = Math.max(last.b, b); else segs.push({ a, b })
    }
    // today, inside the window: the clock runs on to now when now is not long after the last trade
    const last = segs[segs.length - 1]
    if (nowM != null && W && nowM > last.b && nowM <= W.b && nowM - last.b <= BREAK_MIN * 1.5) last.b = nowM + 2
  }
  segs = segs.map((g) => { let a = Math.floor(g.a / 5) * 5, b = Math.ceil(g.b / 5) * 5; if (b - a < 20) { const c = (a + b) / 2; a = Math.floor((c - 10) / 5) * 5; b = a + 20 } return { a, b } })

  const P = { l: Math.round(rem * 3.6), r: Math.round(rem * 0.8), t: Math.round(rem * 0.6), b: Math.round(rem * 1.6) }
  const pathH = Math.round(rem * (narrow ? 7.5 : 14.5))
  const laneH = Math.round(rem * (narrow ? 1.25 : 1.6)), laneGap = Math.round(rem * 0.35)
  const lanesTop = P.t + pathH + Math.round(rem * 0.9)
  const lanesH = lanes * laneH + (lanes - 1) * laneGap
  const gapRow = lanesTop + lanesH + Math.round(rem * 0.5)
  const h = gapRow + Math.round(rem * 0.6) + P.b
  // piecewise x: each segment on one shared minutes-per-pixel scale, a fixed-width break between segments
  const breakW = segs.length > 1 ? Math.round(rem * 1.6) : 0
  const spanM = segs.reduce((a, g) => a + (g.b - g.a), 0)
  const k = (w - P.l - P.r - breakW * (segs.length - 1)) / Math.max(1, spanM)
  const segX = []; { let at = P.l; for (const g of segs) { segX.push(at); at += (g.b - g.a) * k + breakW } }
  const x = (m) => {
    let i = segs.findIndex((g) => m <= g.b); if (i < 0) i = segs.length - 1
    const g = segs[i]; return segX[i] + (Math.max(g.a, Math.min(g.b, m)) - g.a) * k
  }
  const inSeg = (m) => segs.some((g) => m >= g.a && m <= g.b)
  const path = model.path
  const lo = path ? path.lowCents : 0, hi = path ? path.highCents : 0
  const { ticks } = niceTicks(lo, hi, narrow ? 2 : 3)
  const y = scale(ticks[0], ticks[ticks.length - 1], P.t + pathH, P.t)
  const step = (() => {
    if (!path || !path.points.length) return ''
    let d = `M${x(minOf(t0)).toFixed(1)},${y(0).toFixed(1)}`
    let prev = 0
    for (const p of path.points) { const X = x(minOf(p.ms)).toFixed(1); d += ` L${X},${y(prev).toFixed(1)} L${X},${y(p.cumCents).toFixed(1)}`; prev = p.cumCents }
    return `${d} L${x(minOf(t1)).toFixed(1)},${y(prev).toFixed(1)}`
  })()
  // clock ticks every 15 / 30 / 60 / 120 minutes, whichever keeps labels apart, inside each segment
  const every = [15, 30, 60, 120, 240].find((e) => e * k >= rem * 4.2) || 240
  const clockTicks = []
  for (const g of segs) for (let m = Math.ceil(g.a / every) * every; m <= g.b; m += every) clockTicks.push(m)
  const s = sel != null ? trips[sel] : null
  const counted = trips.filter((t) => t.counted).length
  const nowIn = nowM != null && inSeg(nowM)
  const label = trips.length
    ? `Session tape for ${fmtTradeDate(model.day)}, ${model.account}: ${plural(trips.length, 'round trip')}, ${counted} counted${model.rapid ? `, ${model.rapid} entered within ${model.rapidMin} minutes of a losing exit` : ''}${path ? `, closed the day at ${money(path.closeCents)} gross` : ''}.`
    : 'Session tape: no round trips on this day.'
  const sub = (
    <>Your round trips on the ET clock, from your CSV: each bar runs from entry to exit; the line is the day&rsquo;s closed-trade P&amp;L, gross before fees. Not market prices.
      {model.provisional ? <> The P&amp;L line is withheld: {plural(model.provisional, 'trip has', 'trips have')} same-second fills, so the order is unproven.</> : null}
      {trips.length - counted ? <> Hatched bars are not counted yet.</> : null}</>
  )

  return (
    <ChartFrame id={id} title={title} icon={icon} className={`term-tape${readout ? ' term-tape--readout' : ''} ${className}`} sub={sub} step={roving.step}
      stamp={nav}
      hint="Arrow keys move between round trips in entry order, Enter opens the selected trip, Escape clears; or use As a table below."
      selection={s ? { text: `Trip ${s.n} of ${trips.length} · ${tripLine(s)} · ${STATUS_TEXT[s.status] || s.status}${s.gap ? ` · entered ${holdText(s.gap.gapMin * MIN)} after the previous ${s.gap.afterLoss ? 'losing ' : ''}exit` : ''}`, action: onOpenTrip && !readout ? { label: 'Open this trade', onClick: () => onOpenTrip(s) } : null } : null}
      table={trips.length ? { caption: `Round trips on ${fmtTradeDate(model.day)}`, head: ['#', 'Entry → exit (ET)', 'Held', 'Side', 'Gross', 'After previous exit', 'Status'], rows: trips.map((t) => [openCell(String(t.n), onOpenTrip && (() => onOpenTrip(t))), `${fmtEtTime(t.entryMs)} → ${fmtEtTime(t.exitMs)}`, holdText(t.holdMs), `${dirWord(t.direction)} ${t.qty} ${t.symbol}`, money(t.grossCents), t.gap ? `${holdText(t.gap.gapMin * MIN)}${t.gap.rapid ? ' (after a loss, rapid)' : t.gap.afterLoss ? ' (after a loss)' : ''}` : '—', STATUS_TEXT[t.status] || t.status]) } : null}>
      <div className="term-tape__wrap">
        <div ref={ref} className="db-svgbox term-tape__box">
          <svg className="db-svg term-tape__svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={label} aria-describedby={`${id}-hint`} {...keyProps} data-testid={`${id}-svg`}>
            <defs>
              <pattern id={`${id}-hatch`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" className="term-hatch__bg" /><line x1="0" y1="0" x2="0" y2="6" className="term-hatch__ln" /></pattern>
            </defs>
            <g aria-hidden="true">
              {/* the window (today's setting) behind everything; then the clock grid */}
              {W ? segs.map((g, i) => (W.b > g.a && W.a < g.b ? <rect key={`w${i}`} x={x(Math.max(g.a, W.a))} y={P.t} width={Math.max(0, x(Math.min(g.b, W.b)) - x(Math.max(g.a, W.a)))} height={gapRow - P.t} className="term-win" /> : null)) : null}
              {segs.slice(1).map((g, i) => { const bx = segX[i + 1] - breakW / 2; return <g key={`b${i}`} className="term-break"><line x1={bx} x2={bx} y1={P.t} y2={gapRow} /><text x={bx} y={P.t + rem * 0.4} textAnchor="middle" className="db-axis term-break__t">≈</text></g> })}
              {clockTicks.map((m) => <g key={m}><line x1={x(m)} x2={x(m)} y1={P.t} y2={gapRow} className="db-gridline" /><text x={x(m)} y={h - rem * 0.45} textAnchor="middle" className="db-axis">{clockOf(m)}</text></g>)}
              {/* the P&L path pane */}
              {path ? ticks.map((t) => <g key={t}><line x1={P.l} x2={w - P.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'db-zero' : 'db-gridline'} /><text x={P.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="db-axis">{axisMoney(t)}</text></g>) : null}
              {step ? <path d={step} className="term-path" /> : null}
              {path ? path.points.map((p) => <circle key={p.tripKey} cx={x(minOf(p.ms))} cy={y(p.cumCents)} r={s && s.tripKey === p.tripKey ? 4.5 : 2.5} className={`term-path__pt ${tone(p.cumCents)}`} />) : null}
              {!path && trips.length ? <text x={(P.l + w - P.r) / 2} y={P.t + pathH / 2} textAnchor="middle" className="term-note">P&amp;L line withheld: fill order unproven</text> : null}
              <text x={P.l - 6} y={lanesTop + laneH * 0.72} textAnchor="end" className="db-axis">Trips</text>
              {/* the lanes: one bar per round trip */}
              {trips.map((t, i) => {
                const k = lane.get(t.tripKey)
                const X0 = x(minOf(t.entryMs)), X1 = Math.max(X0 + 3, x(minOf(t.exitMs)))
                const Y = lanesTop + k * (laneH + laneGap)
                return (
                  <g key={t.tripKey} className={`term-trip ${tone(t.grossCents)}${t.counted ? '' : ' term-trip--open'}${sel === i ? ' term-trip--on' : ''}`}>
                    <rect x={X0} y={Y} width={X1 - X0} height={laneH} rx={2} className="term-trip__bar" fill={t.counted ? undefined : `url(#${id}-hatch)`} />
                    <path d={t.direction === 'short' ? `M${X0 - 1},${Y + laneH / 2} l-${rem * 0.4},-${rem * 0.3} v${rem * 0.6} z` : `M${X0 - rem * 0.42},${Y + laneH / 2} l${rem * 0.4},-${rem * 0.3} v${rem * 0.6} z`} className="term-trip__dir" />
                  </g>
                )
              })}
              {/* re-entries after a losing exit: the gap drawn as a bracket under the lanes, amber when rapid */}
              {trips.filter((t) => t.gap && t.gap.afterLoss && t.gap.gapMin >= 0).map((t) => {
                const prev = trips.find((q) => q.tripKey === t.gap.prevKey)
                if (!prev) return null
                const X0 = x(minOf(prev.exitMs)), X1 = Math.max(X0 + 2, x(minOf(t.entryMs)))
                return <g key={`g${t.tripKey}`} className={`term-gap${t.gap.rapid ? ' term-gap--rapid' : ''}`}><path d={`M${X0},${gapRow - 4} V${gapRow} H${X1} V${gapRow - 4}`} /></g>
              })}
              {nowIn ? <g className="term-now"><line x1={x(nowM)} x2={x(nowM)} y1={P.t} y2={gapRow} /><text x={x(nowM)} y={P.t + rem * 0.7} dx="4" className="db-axis">now</text></g> : null}
              {s ? <line x1={x(minOf(s.entryMs))} x2={x(minOf(s.entryMs))} y1={P.t} y2={gapRow} className="db-cross" /> : null}
            </g>
            <g>
              {trips.map((t, i) => {
                const X0 = x(minOf(t.entryMs)), X1 = Math.max(X0 + 3, x(minOf(t.exitMs)))
                const c = (X0 + X1) / 2, half = Math.max(rem * 0.6, (X1 - X0) / 2)
                return <Hit key={t.tripKey} x={c - half} y={P.t} w={half * 2} h={gapRow - P.t} onSelect={() => setSel(i)} />
              })}
            </g>
          </svg>
        </div>
        {readout ? <TapeReadout model={model} sel={s} onOpenTrip={onOpenTrip} /> : null}
        {trips.length ? (
          <ul className="term-legend" aria-label="How to read the tape">
            <li><span className="term-legend__sw term-legend__sw--bar" aria-hidden="true" />a round trip, entry → exit (green made, red lost, gross)</li>
            <li><span className="term-legend__sw term-legend__sw--dir" aria-hidden="true">▶</span>points the way of the trade (▶ long, ◀ short)</li>
            {trips.some((t) => !t.counted) ? <li><span className="term-legend__sw term-legend__sw--open" aria-hidden="true" />hatched: not counted yet</li> : null}
            {trips.some((t) => t.gap && t.gap.afterLoss) ? <li><span className="term-legend__sw term-legend__sw--gap" aria-hidden="true" />bracket: the wait after a losing exit{model.rapid ? `; amber: under ${model.rapidMin} min` : ''}</li> : null}
            {segs.length > 1 ? <li><span className="term-legend__sw" aria-hidden="true">≈</span>a break: more than {BREAK_MIN} min without a trade</li> : null}
          </ul>
        ) : null}
      </div>
    </ChartFrame>
  )
}

// beside the drawing (below it on a phone): the selected trip in full, else the day in figures
function TapeReadout({ model, sel, onOpenTrip }) {
  const trips = model.trips
  if (!trips.length) return null
  if (sel) {
    return (
      <dl className="term-read" data-testid="tape-readout" aria-label="Selected round trip">
        <div className="term-read__hero"><dt>Trip {sel.n} · {dirWord(sel.direction)} {sel.qty} {sel.symbol}</dt><dd className={`ex-money ${tone(sel.grossCents)}`}>{money(sel.grossCents)}<span className="term-read__u"> gross</span></dd></div>
        <div><dt>Entry → exit</dt><dd>{fmtEtTime(sel.entryMs)} → {fmtEtTime(sel.exitMs)} ET</dd></div>
        <div><dt>Held</dt><dd>{holdText(sel.holdMs)}</dd></div>
        <div><dt>Avg price</dt><dd>{fmtAvgPair(sel.symbol, sel.entryAvg, sel.exitAvg)}</dd></div>
        <div><dt>After previous exit</dt><dd>{sel.gap ? <>{holdText(sel.gap.gapMin * MIN)}{sel.gap.afterLoss ? <span className={sel.gap.rapid ? 'term-warn' : 'tdy-muted'}> · after a loss{sel.gap.rapid ? `, within ${model.rapidMin} min` : ''}</span> : null}</> : placeInDayText(sel)}</dd></div>
        <div><dt>Status</dt><dd className={sel.counted ? undefined : 'term-warn'}>{STATUS_TEXT[sel.status] || sel.status}</dd></div>
        {onOpenTrip ? <div className="term-read__act"><button type="button" className="tdy-act" onClick={() => onOpenTrip(sel)}>Open this trade</button></div> : null}
      </dl>
    )
  }
  const holds = trips.map((t) => t.holdMs)
  const d = model.dayRow
  const open = trips.length - trips.filter((t) => t.counted).length
  const dayGross = d ? d.grossCents : null
  return (
    <dl className="term-read" data-testid="tape-readout" aria-label="The day in figures">
      <div className="term-read__hero"><dt>{fmtTradeDate(model.day)}</dt><dd className={`ex-money ${tone(dayGross)}`}>{dayGross == null ? 'Not known' : money(dayGross)}<span className="term-read__u"> gross</span></dd></div>
      <div><dt>Round trips</dt><dd>{trips.length}{open ? <span className="term-warn"> · {open} not counted</span> : null}</dd></div>
      {d && d.wins != null ? <div><dt>Won · lost (counted)</dt><dd>{d.wins} · {d.losses}</dd></div> : null}
      <div><dt>Hold, shortest – longest</dt><dd>{holdText(Math.min(...holds))} – {holdText(Math.max(...holds))}</dd></div>
      <div><dt>Within {model.rapidMin} min of a losing exit</dt><dd className={model.rapid ? 'term-warn' : undefined}>{model.rapid ? plural(model.rapid, 'next trade') : 'none'}</dd></div>
      <div className="term-read__hint"><dd className="tdy-muted">Select a bar for one trip.</dd></div>
    </dl>
  )
}
