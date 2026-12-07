// V2.0 Dashboard charts — hand-rolled SVG over the model (src/dashboard/model.js). Every drawing: a zero reference, the
// sign in text as well as colour, one tab stop with a roving selection, pointer hover / tap selection, the selection
// written out under the chart with its open action, and "As a table". Nothing here computes a figure: it draws the
// model's numbers. Colours are the tokens; reduced motion is global (components.css) and nothing here animates.
import { fmtTradeDate } from '../../journal/journalView.js'
import { PERF_RULES } from '../../review/perfConfig.js'
import { ChartFrame, Hit, Tip, useMeasure, useRoving, niceTicks, scale, money, moneyAbs, axisMoney, tone, pct, plural, remPx, padFor, openCell } from './chartKit.jsx'

const short = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')
const axisDate = (day) => short(day).replace(/^\w{3}, /, '')
// a day's fee state, in FEE-1's terms: an estimate says so, a summary period is never split to a day, unknown is never $0
const dayNet = (d) => {
  const f = d.fee
  if (!f || f.provenance === 'unknown') return { line: '', cell: 'Not known' }
  // a one-day broker summary IS that day's fee (review/dayNet.js — the same rule as Today and the Journal)
  if (f.provenance === 'actual-period' && f.summaryDayNetCents != null) return { line: ` · net ${money(f.summaryDayNetCents)} (broker summary for this day)`, cell: money(f.summaryDayNetCents) }
  if (f.provenance === 'actual-period') return { line: ' · net: whole period only', cell: 'Whole period only' }
  if (f.provenance === 'estimated') return { line: ` · estimated net ${money(f.netCents)}`, cell: `${money(f.netCents)} estimated` }
  return { line: ` · net ${money(f.netCents)}`, cell: money(f.netCents) }
}

function YAxis({ ticks, y, w, P }) {
  return ticks.map((t) => (
    <g key={t}>
      <line x1={P.l} x2={w - P.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'db-zero' : 'db-gridline'} />
      <text x={P.l - 6} y={y(t)} dy="0.32em" textAnchor="end" className="db-axis">{axisMoney(t)}</text>
    </g>
  ))
}
function XDates({ days, x, h, w, P, rem }) {
  if (!days.length) return null
  const every = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor((w - P.l - P.r) / (rem * 4.5)))))
  return days.map((d, i) => {
    if (i % every !== 0) return null
    const px = x(i)
    return <text key={d} x={px} y={h - rem * 0.5} textAnchor={px < P.l + rem * 2 ? 'start' : px > w - rem * 2.5 ? 'end' : 'middle'} className="db-axis">{axisDate(d)}</text>
  })
}

// ---- A. Cumulative gross by trading day: the Performance desk's LEAD (Visual-First Terminal V2) ----
// Two panes on one day axis and one crosshair: the cumulative gross line, and beneath it the UNDERWATER pane — how far
// each day close sits below the best close before it (from $0 at the start of the range). The underwater values are read
// straight off the model's own curve points (a running best, nothing else); their deepest point IS the model's largest
// drop between day closes (kpis.drawdown — tested equal). Beside the drawing, the readout: the selected day in full, or
// the range in figures when nothing is selected.
export function underwater(points) {
  let best = 0
  return points.map((p) => { if (p.cumCents > best) best = p.cumCents; return p.cumCents - best })
}

export function CumulativeChart({ model, onOpenDay }) {
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  const pts = model.curve.points
  const dayOf = new Map(model.days.map((d) => [d.day, d]))
  const actOf = new Map((model.activity ? model.activity.days : []).map((d) => [d.day, d]))
  const narrow = w < 520
  const mainH = Math.round(rem * (narrow ? 13 : 17)), gap = Math.round(rem * 2), uwH = Math.round(rem * (narrow ? 4.5 : 5.5))
  const h = mainH + gap + uwH + P.b
  const { sel, setSel, step, keyProps } = useRoving(pts.length, (i) => onOpenDay && onOpenDay(pts[i].day))
  const { ticks } = niceTicks(model.curve.lowCents, model.curve.highCents, narrow ? 3 : 5)
  const y = scale(ticks[0], ticks[ticks.length - 1], mainH, P.t)
  const uw = underwater(pts)
  const deepest = Math.min(0, ...uw)
  const uwLo = deepest < 0 ? niceTicks(deepest, 0, 1).ticks[0] : -100
  const uwTicks = deepest < 0 ? [0, uwLo] : [0]
  const y2 = scale(uwLo, 0, mainH + gap + uwH, mainH + gap)
  const x = pts.length > 1 ? scale(0, pts.length - 1, P.l + 16, w - P.r - 8) : () => (P.l + w - P.r) / 2
  const ox = P.l + 2 // the $0 the range starts from: drawn, not selectable
  const colW = pts.length > 1 ? x(1) - x(0) : w - P.l - P.r
  const p = sel != null ? pts[sel] : null
  const last = pts[pts.length - 1]
  const line = pts.length ? `M${ox},${y(0).toFixed(1)} ${pts.map((q, i) => `L${x(i).toFixed(1)},${y(q.cumCents).toFixed(1)}`).join(' ')}` : ''
  // fewer than 3 day closes: points only (an area under two points reads as a trend it is not)
  const area = pts.length >= 3 ? `${line} L${x(pts.length - 1).toFixed(1)},${y(0).toFixed(1)} Z` : ''
  // incomplete evidence ON the drawing: the line into a day holding trips not proven is dashed (its point hollow)
  const partSegs = pts.map((q, i) => (dayOf.get(q.day) && dayOf.get(q.day).notCounted ? `M${(i ? x(i - 1) : ox).toFixed(1)},${y(i ? pts[i - 1].cumCents : 0).toFixed(1)} L${x(i).toFixed(1)},${y(q.cumCents).toFixed(1)}` : '')).filter(Boolean).join(' ')
  const roots = [...new Set((model.trips || []).map((t) => String(t.symbol || '').replace(/[FGHJKMNQUVXZ]\d+$/, '')))].filter(Boolean)
  const uwArea = pts.length ? `M${ox},${y2(0).toFixed(1)} ${uw.map((v, i) => `L${x(i).toFixed(1)},${y2(v).toFixed(1)}`).join(' ')} L${x(pts.length - 1).toFixed(1)},${y2(0).toFixed(1)} Z` : ''
  const dd = model.kpis.drawdown
  const part = model.days.filter((d) => d.notCounted).length
  const up = model.days.filter((d) => d.grossCents > 0).length, down = model.days.filter((d) => d.grossCents < 0).length
  const selDay = p ? dayOf.get(p.day) : null, selAct = p ? actOf.get(p.day) : null
  return (
    <ChartFrame step={step} id="db-cum" icon="review" className="db-chart--main db-chart--cum db-chart--lead" title="Cumulative gross P&L"
      sub={<>Closed round trips by trading day, before fees, from $0 at the start of the range; below it, how far each day close sits under the best close before it{part ? <> · {plural(part, 'day')} include trips not proven</> : null}. Days without rows are skipped, not $0. Not broker equity, not an account balance.</>}
      selection={p ? { text: `${fmtTradeDate(p.day)} · cumulative ${money(p.cumCents)} · the day ${money(p.grossCents)}${uw[sel] < 0 ? ` · ${moneyAbs(uw[sel])} below the best close before it` : ' · at its best close so far'}${selDay && selDay.notCounted ? ` · ${selDay.notCounted} not proven` : ''}`, action: onOpenDay ? { label: "Open the day's review", onClick: () => onOpenDay(p.day) } : null } : null}
      table={{ head: ['Trading day', 'Day gross', 'Cumulative', 'Below best close', 'Not proven'], rows: pts.map((q, i) => [openCell(fmtTradeDate(q.day), onOpenDay && (() => onOpenDay(q.day))), money(q.grossCents), money(q.cumCents), uw[i] < 0 ? moneyAbs(uw[i]) : '—', (dayOf.get(q.day) && dayOf.get(q.day).notCounted) || 0]) }}>
      <div className="db-lead">
        <div ref={ref} className="db-svgbox db-lead__plot">
          <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`Cumulative gross P&L, ${plural(pts.length, 'trading day')}${last ? `, ending at ${money(last.cumCents)}` : ''}${dd ? `, largest drop between day closes ${moneyAbs(dd.cents)}` : ''}`} aria-describedby="db-cum-hint" {...keyProps} data-testid="db-cum-svg"><g aria-hidden="true">
            <YAxis ticks={ticks} y={y} w={w} P={P} />
            {area ? <path d={area} className="db-area" /> : null}
            {line ? <path d={line} className={`db-line${partSegs ? ' db-line--solid' : ''}`} /> : null}
            {partSegs ? <path d={partSegs} className="db-line db-line--part" /> : null}
            {part ? <text x={P.l + 6} y={P.t + rem * 0.9} className="db-axis db-axis--note">{plural(part, 'day')} with trips not proven: dashed, hollow</text> : null}
            {roots.length > 1 ? <text x={P.l + 6} y={P.t + rem * (part ? 2.1 : 0.9)} className="db-axis db-axis--note">{roots.length} contracts added as dollars</text> : null}
            {/* the underwater pane */}
            <text x={P.l + 4} y={mainH + gap - rem * 0.45} className="db-axis db-axis--pane">Below the best close</text>
            {uwTicks.map((t) => <g key={`u${t}`}><line x1={P.l} x2={w - P.r} y1={y2(t)} y2={y2(t)} className={t === 0 ? 'db-zero' : 'db-gridline'} /><text x={P.l - 6} y={y2(t)} dy="0.32em" textAnchor="end" className="db-axis">{t === 0 ? '$0' : axisMoney(t)}</text></g>)}
            {uwArea ? <path d={uwArea} className="db-uw" /> : null}
            {p ? <line x1={x(sel)} x2={x(sel)} y1={P.t} y2={mainH + gap + uwH} className="db-cross" /> : null}
            {pts.map((q, i) => (pts.length <= 60 || sel === i ? <circle key={q.day} cx={x(i)} cy={y(q.cumCents)} r={sel === i ? 5 : 3} className={`db-dot${dayOf.get(q.day) && dayOf.get(q.day).notCounted ? ' db-dot--part' : ''}${sel === i ? ' db-dot--on' : ''}`} /> : null))}
            {pts.map((q, i) => <Hit key={q.day} x={x(i) - colW / 2} y={P.t} w={colW} h={mainH + gap + uwH - P.t} onSelect={() => setSel(i)} />)}
            <XDates days={pts.map((q) => q.day)} x={x} h={h} w={w} P={P} rem={rem} />
          </g></svg>
          {p ? <Tip x={x(sel)} y={y(p.cumCents)} w={w}><b>{short(p.day)}</b><br />{money(p.cumCents)}</Tip> : null}
        </div>
        <dl className="db-read" data-testid="db-cum-readout" aria-label={p ? 'Selected trading day' : 'The range in figures'}>
          {p ? (
            <>
              <div className="db-read__hero"><dt>{fmtTradeDate(p.day)}</dt><dd className={`ex-money ${tone(p.grossCents)}`}>{money(p.grossCents)}<span className="db-read__u"> the day, gross</span></dd></div>
              <div><dt>Cumulative</dt><dd className={`ex-money ${tone(p.cumCents)}`}>{money(p.cumCents)}</dd></div>
              <div><dt>Below the best close</dt><dd>{uw[sel] < 0 ? moneyAbs(uw[sel]) : 'at the best so far'}</dd></div>
              <div><dt>Round trips</dt><dd>{selDay ? selDay.trips : '—'}{selDay && selDay.notCounted ? <span className="db-read__warn"> · {selDay.notCounted} not proven</span> : null}</dd></div>
              {selAct && selAct.wins != null && !(selDay && selDay.notCounted >= selDay.trips) ? <div><dt>Won · lost (counted)</dt><dd>{selAct.wins} · {selAct.losses}</dd></div> : null}
              {selDay ? <div><dt>Net</dt><dd>{dayNet(selDay).cell}</dd></div> : null}
              {onOpenDay ? <div className="db-read__act"><button type="button" className="lab-btn" onClick={() => onOpenDay(p.day)}>Open the day&rsquo;s review</button></div> : null}
            </>
          ) : (
            <>
              <div className="db-read__hero"><dt>End of range</dt><dd className={`ex-money ${tone(last ? last.cumCents : null)}`}>{last ? money(last.cumCents) : '—'}<span className="db-read__u"> gross</span></dd></div>
              <div><dt>Best close</dt><dd>{money(model.curve.highCents)}</dd></div>
              <div><dt>Largest drop between closes</dt><dd>{dd ? <>{moneyAbs(dd.cents)}<span className="db-read__sub">{dd.peakDay ? `${short(dd.peakDay)} → ${short(dd.lowDay)}` : `from $0 → ${short(dd.lowDay)}`}</span></> : 'none'}</dd></div>
              <div><dt>Days up · down</dt><dd>{up} · {down}{model.days.length - up - down ? ` · ${model.days.length - up - down} flat` : ''}</dd></div>
              <div className="db-read__hint"><dd>Select a day on the chart for its figures.</dd></div>
            </>
          )}
        </dl>
      </div>
    </ChartFrame>
  )
}

// ---- B. Daily gross ----
export function DailyBars({ model, onOpenDay }) {
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  const days = model.days
  const narrow = w < 520
  const h = Math.round(rem * (narrow ? 15 : 18))
  const { sel, setSel, step, keyProps } = useRoving(days.length, (i) => onOpenDay && onOpenDay(days[i].day))
  const gs = days.map((d) => d.grossCents)
  const { ticks } = niceTicks(Math.min(0, ...gs), Math.max(0, ...gs), narrow ? 3 : 5)
  const y = scale(ticks[0], ticks[ticks.length - 1], h - P.b, P.t)
  const slot = (w - P.l - P.r) / Math.max(1, days.length)
  const bw = Math.max(1.5, Math.min(rem * 2, slot * 0.72))
  const x = (i) => P.l + slot * i + slot / 2
  const d = sel != null ? days[sel] : null
  const up = days.filter((q) => q.grossCents > 0).length, down = days.filter((q) => q.grossCents < 0).length
  return (
    <ChartFrame step={step} id="db-daily" icon="insights" className="db-chart--main db-chart--daily" title="Daily gross P&L"
      sub={`Each trading day's gross, before fees · ${up} up · ${down} down${days.length - up - down ? ` · ${days.length - up - down} flat` : ''}. A day without rows is not drawn: it is not a $0 day.${days.some((q) => q.notCounted) ? ' Paler, outlined bars include trips not proven.' : ''}`}
      stamp={plural(days.length, 'trading day')}
      selection={d ? { text: `${fmtTradeDate(d.day)} · ${money(d.grossCents)} · ${plural(d.trips, 'round trip')}${d.notCounted ? ` (${d.notCounted} not proven)` : ''}${dayNet(d).line}`, action: onOpenDay ? { label: "Open the day's review", onClick: () => onOpenDay(d.day) } : null } : null}
      table={{ head: ['Trading day', 'Gross', 'Round trips', 'Not proven', 'Net'], rows: days.map((q) => [openCell(fmtTradeDate(q.day), onOpenDay && (() => onOpenDay(q.day))), money(q.grossCents), q.trips, q.notCounted || 0, dayNet(q).cell]) }}>
      <div ref={ref} className="db-svgbox">
        <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`Daily gross P&L, ${plural(days.length, 'trading day')}, ${up} up, ${down} down`} aria-describedby="db-daily-hint" {...keyProps} data-testid="db-daily-svg"><g aria-hidden="true">
          <YAxis ticks={ticks} y={y} w={w} P={P} />
          {days.map((q, i) => <rect key={q.day} x={x(i) - bw / 2} y={Math.min(y(0), y(q.grossCents))} width={bw} height={Math.max(1, Math.abs(y(q.grossCents) - y(0)))} className={`db-bar ${tone(q.grossCents)}${sel === i ? ' db-bar--on' : ''}${q.notCounted ? ' db-bar--part' : ''}`} />)}
          {days.map((q, i) => <Hit key={q.day} x={P.l + slot * i} y={P.t} w={slot} h={h - P.t - P.b} onSelect={() => setSel(i)} />)}
          <XDates days={days.map((q) => q.day)} x={x} h={h} w={w} P={P} rem={rem} />
        </g></svg>
        {d ? <Tip x={x(sel)} y={y(Math.max(0, d.grossCents))} w={w}><b>{short(d.day)}</b><br />{money(d.grossCents)} · {plural(d.trips, 'trip')}</Tip> : null}
      </div>
    </ChartFrame>
  )
}

// ---- C / D. Groups (hour of entry, long vs short): horizontal bars of total gross, the guard visible on the row ----
export function GroupBars({ id, title, sub, groups, model, onOpenTrades, showMin = PERF_RULES.SHOW_MIN_N, rankMin = PERF_RULES.RANK_MIN_N }) {
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  // a narrow drawing or large text: the label and value on a line above each bar, the bar across the full width
  const anyBuilding = groups.some((g) => g.status === 'building')
  const tight = w < rem * (anyBuilding ? 28 : 22)
  const valueOf = (q) => `${axisMoney(q.stats.totalCents)}${q.status === 'building' ? ` · ${q.n} of ${rankMin}, building` : ''}`
  const rowH = Math.round(rem * (tight ? 3 : 2))
  const h = P.t + Math.max(1, groups.length) * rowH + 8
  const vals = groups.filter((g) => g.stats).map((g) => g.stats.totalCents)
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals)
  const L = tight ? 4 : Math.round(rem * 3.5)
  // room for the value printed beyond the bar's end, on whichever sides have bars
  const room = tight ? 4 : rem * (anyBuilding ? 9 : 4.5)
  const x = scale(lo, hi === lo ? lo + 1 : hi, L + (lo < 0 ? room : 0), w - P.r - (hi > 0 ? room : 4))
  const open = (g) => g.tripKeys.length && onOpenTrades && onOpenTrades(g)
  const { sel, setSel, step, keyProps } = useRoving(groups.length, (i) => open(groups[i]))
  const g = sel != null ? groups[sel] : null
  const text = (q) => (q.stats ? `${q.label} · ${money(q.stats.totalCents)} · ${plural(q.n, 'round trip')} · won ${pct(q.stats.winRate)} (${q.stats.wins} won, ${q.stats.losses} lost${q.stats.scratches ? `, ${q.stats.scratches} flat` : ''}) · avg ${money(Math.round(q.stats.avgCents))}${q.status === 'building' ? ` · building, ${q.n} of ${rankMin}` : ''}` : `${q.label} · ${plural(q.n, 'round trip')} · figures shown from ${showMin}`)
  return (
    <ChartFrame step={step} id={id} title={title} sub={sub} stamp={plural(model.counted.length, 'counted trip')}
      selection={g ? { text: text(g), action: onOpenTrades && g.tripKeys.length ? { label: `Open ${g.n === 1 ? 'this trip' : `these ${g.n} trips`}`, onClick: () => onOpenTrades(g) } : null } : null}
      table={{ head: ['Group', 'Gross', 'Round trips', 'Won', 'Lost', 'Flat', 'Avg per trip', 'Status'], rows: groups.map((q) => [openCell(q.label, q.tripKeys.length && onOpenTrades ? () => onOpenTrades(q) : null), q.stats ? money(q.stats.totalCents) : '—', q.n, q.stats ? q.stats.wins : '—', q.stats ? q.stats.losses : '—', q.stats ? q.stats.scratches : '—', q.stats ? money(Math.round(q.stats.avgCents)) : '—', q.status === 'hidden' ? `shown from ${showMin}` : q.status === 'building' ? `building, ${q.n} of ${rankMin}` : 'ok']) }}>
      <div ref={ref} className="db-svgbox">
        {groups.length ? (
          <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`${title}: ${plural(groups.length, 'group')}`} aria-describedby={`${id}-hint`} {...keyProps} data-testid={`${id}-svg`}><g aria-hidden="true">
            {vals.length ? <line x1={x(0)} x2={x(0)} y1={P.t} y2={h - 6} className="db-zero" /> : null}
            {groups.map((q, i) => {
              const yy = P.t + i * rowH
              return (
                <g key={q.key}>
                  {sel === i ? <rect x={0} y={yy} width={w} height={rowH} className="db-rowsel" /> : null}
                  {tight ? (
                    <>
                      <text x={4} y={yy + rem * 1.1} className="db-axis db-axis--row">{q.rowLabel || q.label}{q.stats ? ` · ${valueOf(q)}` : ` · n = ${q.n}`}</text>
                      {q.stats ? <rect x={Math.min(x(0), x(q.stats.totalCents))} y={yy + rem * 1.6} width={Math.max(1, Math.abs(x(q.stats.totalCents) - x(0)))} height={rem * 0.9} className={`db-bar ${tone(q.stats.totalCents)}${q.status === 'building' ? ' db-bar--building' : ''}`} /> : null}
                    </>
                  ) : <>
                  <text x={L - 8} y={yy + rowH / 2} dy="0.32em" textAnchor="end" className="db-axis db-axis--row">{q.rowLabel || q.label}</text>
                  {q.stats ? <rect x={Math.min(x(0), x(q.stats.totalCents))} y={yy + rowH * 0.2} width={Math.max(1, Math.abs(x(q.stats.totalCents) - x(0)))} height={rowH * 0.6} className={`db-bar ${tone(q.stats.totalCents)}${q.status === 'building' ? ' db-bar--building' : ''}`} />
                    : <text x={L + 4} y={yy + rowH / 2} dy="0.32em" className="db-axis">n = {q.n} · from {showMin}</text>}
                  {q.stats ? <text x={q.stats.totalCents >= 0 ? x(q.stats.totalCents) + 6 : x(q.stats.totalCents) - 6} y={yy + rowH / 2} dy="0.32em" textAnchor={q.stats.totalCents >= 0 ? 'start' : 'end'} className="db-val">{valueOf(q)}</text> : null}
                  </>}
                  <Hit x={0} y={yy} w={w} h={rowH} onSelect={() => setSel(i)} />
                </g>
              )
            })}
          </g></svg>
        ) : <p className="ex-sub" data-testid="db-none-counted">{model.trips && model.trips.length ? `None of the ${plural(model.trips.length, 'round trip')} in this range is counted yet — waiting for evidence (see the note above the figures), not a zero.` : 'No round trips in this range.'}</p>}
      </div>
    </ChartFrame>
  )
}

// ---- E. Outcome distribution ----
export function Histogram({ model, onOpenTrades }) {
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  const bins = model.distribution.bins
  const h = Math.round(rem * 14)
  const asGroup = (b) => ({ label: `${b.label} per trip`, tripKeys: b.tripKeys, n: b.n })
  const { sel, setSel, step, keyProps } = useRoving(bins.length, (i) => onOpenTrades && bins[i].n && onOpenTrades(asGroup(bins[i])))
  const max = Math.max(1, ...bins.map((b) => b.n))
  const y = scale(0, max, h - P.b, P.t + rem)
  const L = rem * 0.5
  const slot = (w - L - P.r) / Math.max(1, bins.length)
  const b = sel != null ? bins[sel] : null
  const every = Math.max(1, Math.ceil(bins.length / Math.max(1, Math.floor((w - L - P.r) / (rem * 4)))))
  return (
    <ChartFrame step={step} id="db-dist" title="Outcome distribution" sub={`Counted round trips by gross result, equal bins of ${model.distribution.stepCents ? axisMoney(model.distribution.stepCents) : '—'}. Labels mark each bin's lower edge; a trip of exactly $0 is drawn grey, neither won nor lost.`}
      stamp={plural(model.distribution.n, 'counted trip')}
      selection={b ? { text: `${b.label} · ${plural(b.n, 'round trip')}${b.flat ? ` (${b.flat} flat at exactly $0)` : ''}`, action: onOpenTrades && b.n ? { label: `Open ${b.n === 1 ? 'this trip' : `these ${b.n} trips`}`, onClick: () => onOpenTrades(asGroup(b)) } : null } : null}
      table={{ head: ['Bin', 'Round trips'], rows: bins.map((q) => [openCell(q.label, onOpenTrades && q.n ? () => onOpenTrades(asGroup(q)) : null), q.n]) }}>
      <div ref={ref} className="db-svgbox">
        {bins.length ? (
          <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`Outcome distribution, ${plural(bins.length, 'bin')}, ${plural(model.distribution.n, 'round trip')}`} aria-describedby="db-dist-hint" {...keyProps} data-testid="db-dist-svg"><g aria-hidden="true">
            <line x1={L} x2={w - P.r} y1={y(0)} y2={y(0)} className="db-zero" />
            {bins.map((q, i) => {
              const xx = L + slot * i
              const t = q.fromCents >= 0 ? 'pos' : 'neg'
              const flatH = q.flat ? Math.max(2, y(0) - y(q.flat)) : 0
              return (
                <g key={q.fromCents}>
                  <rect x={xx + slot * 0.1} y={y(q.n)} width={slot * 0.8} height={Math.max(q.n ? 2 : 0, y(0) - y(q.n))} className={`db-bar ${t}${sel === i ? ' db-bar--on' : ''}`} />
                  {q.flat ? <rect x={xx + slot * 0.1} y={y(0) - flatH} width={slot * 0.8} height={flatH} className={`db-bar zero${sel === i ? ' db-bar--on' : ''}`} /> : null}
                  {q.n && slot > rem * 1.3 ? <text x={xx + slot / 2} y={y(q.n) - 4} textAnchor="middle" className="db-val">{q.n}</text> : null}
                  {Math.round(q.fromCents / model.distribution.stepCents) % every === 0 && xx < w - rem * 3.5 ? <text x={xx + slot * 0.1} y={h - rem * 0.5} textAnchor="start" className="db-axis">{axisMoney(q.fromCents)}</text> : null}
                  <Hit x={xx} y={P.t} w={slot} h={h - P.t - P.b} onSelect={() => setSel(i)} />
                </g>
              )
            })}
          </g></svg>
        ) : <p className="ex-sub" data-testid="db-none-counted">{model.trips && model.trips.length ? `None of the ${plural(model.trips.length, 'round trip')} in this range is counted yet — waiting for evidence (see the note above the figures), not a zero.` : 'No round trips in this range.'}</p>}
      </div>
    </ChartFrame>
  )
}

// ---- F. Session giveback: the best closed point and the close ----
export function GivebackChart({ model, onOpenDay }) {
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  const rows = model.giveback.rows
  const h = Math.round(rem * 14)
  const { sel, setSel, step, keyProps } = useRoving(rows.length, (i) => onOpenDay && onOpenDay(rows[i].day))
  const vals = rows.flatMap((r) => [r.peakCents, r.closeCents])
  const { ticks } = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 3)
  const y = scale(ticks[0], ticks[ticks.length - 1], h - P.b, P.t)
  const slot = (w - P.l - P.r) / Math.max(1, rows.length)
  const bw = Math.max(1.5, Math.min(rem * 1.2, slot * 0.6))
  const x = (i) => P.l + slot * i + slot / 2
  const r = sel != null ? rows[sel] : null
  const gave = rows.filter((q) => q.givebackCents > 0).length
  return (
    <ChartFrame step={step} id="db-give" title="Session giveback"
      sub={`Sessions up at their best closed-trade point: the kept part in blue, the part given back shaded, the close marked · ${gave} of ${rows.length} gave something back${model.giveback.unknownDays ? ` · ${plural(model.giveback.unknownDays, 'day')} not known (a trip not counted)` : ''}. Closed trades only: not unrealized P&L, not an account drawdown.`}
      stamp={plural(rows.length, 'session')}
      selection={r ? { text: `${fmtTradeDate(r.day)} · best closed point ${money(r.peakCents)} · close ${money(r.closeCents)} · gave back ${moneyAbs(r.givebackCents)}${r.tradesAfterPeak ? ` over ${plural(r.tradesAfterPeak, 'trip')} after the peak` : ''}`, action: onOpenDay ? { label: "Open the day's review", onClick: () => onOpenDay(r.day) } : null } : null}
      table={{ head: ['Trading day', 'Best closed point', 'Close', 'Gave back', 'Trips after the peak'], rows: rows.map((q) => [openCell(fmtTradeDate(q.day), onOpenDay && (() => onOpenDay(q.day))), money(q.peakCents), money(q.closeCents), moneyAbs(q.givebackCents), q.tradesAfterPeak ?? '—']) }}>
      <div ref={ref} className="db-svgbox">
        {rows.length ? (
          <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`Session giveback, ${plural(rows.length, 'session')}`} aria-describedby="db-give-hint" {...keyProps} data-testid="db-give-svg"><g aria-hidden="true">
            <YAxis ticks={ticks} y={y} w={w} P={P} />
            {rows.map((q, i) => {
              const keptTop = Math.max(0, q.closeCents)
              return (
                <g key={q.day}>
                  {keptTop > 0 ? <rect x={x(i) - bw / 2} y={y(keptTop)} width={bw} height={Math.max(1, y(0) - y(keptTop))} className={`db-bar peak${sel === i ? ' db-bar--on' : ''}`} /> : null}
                  {q.givebackCents > 0 ? <rect x={x(i) - bw / 2} y={y(q.peakCents)} width={bw} height={Math.max(1, y(q.closeCents) - y(q.peakCents))} className={`db-bar give${sel === i ? ' db-bar--on' : ''}`} /> : null}
                  <line x1={x(i) - bw / 2 - 1} x2={x(i) + bw / 2 + 1} y1={y(q.closeCents)} y2={y(q.closeCents)} className="db-mark" />
                  <Hit x={P.l + slot * i} y={P.t} w={slot} h={h - P.t - P.b} onSelect={() => setSel(i)} />
                </g>
              )
            })}
            <XDates days={rows.map((q) => q.day)} x={x} h={h} w={w} P={P} rem={rem} />
          </g></svg>
        ) : <p className="ex-sub">No session in this range has a known path above $0{model.giveback.unknownDays ? ` (${plural(model.giveback.unknownDays, 'day')} not known: a trip not counted)` : ''}.</p>}
      </div>
    </ChartFrame>
  )
}

// ---- G. Activity and runs ----
export function ActivityChart({ model, onOpenDay, onOpenTrades }) {
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  const days = model.activity.days
  const h = Math.round(rem * 13)
  const { sel, setSel, step, keyProps } = useRoving(days.length, (i) => onOpenDay && onOpenDay(days[i].day))
  const max = Math.max(1, ...days.map((d) => d.trips))
  const y = scale(0, max, h - P.b, P.t + rem * 0.5)
  const slot = (w - P.l - P.r) / Math.max(1, days.length)
  const bw = Math.max(1.5, Math.min(rem * 1.5, slot * 0.72))
  const x = (i) => P.l + slot * i + slot / 2
  const d = sel != null ? days[sel] : null
  const runs = model.activity.runs
  const total = days.reduce((a, q) => a + q.trips, 0)
  const openRun = (kind, word) => (runs[kind].length >= 2 && onOpenTrades ? <> <button type="button" className="ex-link" aria-label={`Open the longest ${word} run`} onClick={() => onOpenTrades({ label: `longest ${word} run (${short(runs[kind].day)})`, tripKeys: runs[kind].tripKeys, n: runs[kind].length })}>open</button></> : null)
  return (
    <ChartFrame step={step} id="db-act" title="Activity and runs"
      sub={<>Round trips per trading day · {plural(total, 'round trip')} over {plural(days.length, 'day')}{days.length ? ` · ${(total / days.length).toFixed(1)} a day` : ''}. Longest winning run {runs.win.length}{runs.win.day ? ` (${short(runs.win.day)})` : ''}{openRun('win', 'winning')} · longest losing run {runs.loss.length}{runs.loss.day ? ` (${short(runs.loss.day)})` : ''}{openRun('loss', 'losing')}. Runs are counted within one trading day. A run is a count of what happened, not a cause.</>}
      stamp={plural(days.length, 'trading day')}
      selection={d ? { text: `${fmtTradeDate(d.day)} · ${plural(d.trips, 'round trip')} · ${d.wins} won · ${d.losses} lost${d.scratches ? ` · ${d.scratches} flat` : ''}${d.notCounted ? ` · ${d.notCounted} not counted` : ''}`, action: onOpenDay ? { label: "Open the day's review", onClick: () => onOpenDay(d.day) } : null } : null}
      table={{ head: ['Trading day', 'Round trips', 'Won', 'Lost', 'Flat', 'Not counted'], rows: days.map((q) => [openCell(fmtTradeDate(q.day), onOpenDay && (() => onOpenDay(q.day))), q.trips, q.wins, q.losses, q.scratches || 0, q.notCounted || 0]) }}>
      <div ref={ref} className="db-svgbox">
        {days.length ? (
          <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`Activity, ${plural(days.length, 'trading day')}, ${plural(total, 'round trip')}`} aria-describedby="db-act-hint" {...keyProps} data-testid="db-act-svg"><g aria-hidden="true">
            <line x1={P.l} x2={w - P.r} y1={y(0)} y2={y(0)} className="db-zero" />
            <text x={P.l - 6} y={y(max)} dy="0.32em" textAnchor="end" className="db-axis">{max}</text>
            {days.map((q, i) => {
              const parts = [['neg', q.losses], ['pos', q.wins], ['zero', q.scratches || 0], ['part', q.notCounted || 0]]
              let acc = 0
              return (
                <g key={q.day}>
                  {parts.map(([cls, n]) => { if (!n) return null; const y0 = y(acc + n), y1 = y(acc); acc += n; return <rect key={cls} x={x(i) - bw / 2} y={y0} width={bw} height={Math.max(1, y1 - y0)} className={`db-bar ${cls}${sel === i ? ' db-bar--on' : ''}`} /> })}
                  <Hit x={P.l + slot * i} y={P.t} w={slot} h={h - P.t - P.b} onSelect={() => setSel(i)} />
                </g>
              )
            })}
            <XDates days={days.map((q) => q.day)} x={x} h={h} w={w} P={P} rem={rem} />
          </g></svg>
        ) : <p className="ex-sub">No trading days in this range.</p>}
        {days.length ? <ul className="db-legend" aria-label="Legend"><li><i className="db-sw pos" /> won</li><li><i className="db-sw neg" /> lost</li><li><i className="db-sw zero" /> flat</li><li><i className="db-sw part" /> not counted</li></ul> : null}
      </div>
    </ChartFrame>
  )
}

// ---- H. Discipline (self-reported; its own card; no money in it) ----
export function DisciplineCard({ summary, onOpenCommitments }) {
  const c = summary.counts
  const months = summary.months
  const [ref, w] = useMeasure()
  const rem = remPx(), P = padFor(rem)
  const rowH = Math.round(rem * 1.9), L = Math.round(rem * 4.5)
  const h = P.t + Math.max(1, months.length) * rowH + 6
  const max = Math.max(1, ...months.map((m) => m.n))
  const x = scale(0, max, L, w - P.r)
  return (
    <section className="db-chart db-chart--owner" aria-labelledby="db-disc-h" data-testid="db-disc">
      <div className="db-chart__head"><h3 id="db-disc-h" className="db-chart__t" tabIndex={-1}>Commitments <span className="ex-sub">— self-reported, kept apart from the figures above</span></h3>{!summary.empty ? <span className="db-chart__stamp">{plural(c.n, 'answer')}</span> : null}</div>
      <p className="db-chart__sub">Your own answers after each session with a commitment. Nothing here is read from P&L: a green day can hold a broken rule and a red day a kept one.</p>
      <div ref={ref}>
      {summary.empty ? <p className="ex-sub">No answers in this range. After a session with a commitment, Today asks how it went.</p> : (
        <>
          <p className="db-disc__counts" data-testid="db-disc-counts"><b>{c.followed}</b> followed · <b>{c.notFollowed}</b> not followed · <b>{c.na}</b> couldn’t assess{c.share ? <> · {c.share.followed} of {c.share.assessed} assessed sessions followed</> : c.assessed ? <> · a share is shown from {summary.shareMin} assessed sessions ({c.assessed} so far)</> : null}</p>
          <div className="db-svgbox">
            <svg className="db-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Answers by month: ${months.map((m) => `${m.month}: ${m.followed} followed, ${m.notFollowed} not followed, ${m.na} could not assess`).join('; ')}`}>
              {months.map((m, i) => {
                const yy = P.t + i * rowH
                const segs = [['followed', m.followed, 'own'], ['not', m.notFollowed, 'own-2'], ['na', m.na, 'zero']]
                let acc = 0
                return (
                  <g key={m.month}>
                    <text x={L - 8} y={yy + rowH / 2} dy="0.32em" textAnchor="end" className="db-axis db-axis--row">{m.month}</text>
                    {segs.map(([k, n, cls]) => { if (!n) return null; const x0 = x(acc), x1 = x(acc + n); acc += n; return <g key={k}><rect x={x0 + 1} y={yy + rowH * 0.15} width={Math.max(1, x1 - x0 - 2)} height={rowH * 0.7} className={`db-bar ${cls}`} /><text x={(x0 + x1) / 2} y={yy + rowH / 2} dy="0.32em" textAnchor="middle" className={`db-val db-val--in ${cls}`}>{n}</text></g> })}
                  </g>
                )
              })}
            </svg>
          </div>
          <ul className="db-legend" aria-label="Legend"><li><i className="db-sw own" /> followed</li><li><i className="db-sw own-2" /> not followed</li><li><i className="db-sw zero" /> couldn’t assess</li></ul>
        </>
      )}
      </div>
      {onOpenCommitments ? <p className="dn__row"><button type="button" className="ex-link" onClick={onOpenCommitments}>Open Commitments: every answer, with its words</button></p> : null}
    </section>
  )
}
