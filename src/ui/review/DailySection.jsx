// Trade Review Lab — daily performance + drilldown (realized equity path, trades, time between entries).
// Without a reconciled import only the trade list is shown (no totals). Tables turn into stacked cards on a
// phone (CSS, .lab-cards): every cell carries its column name in data-label.

import { useEffect, useRef, useState } from 'react'
import { parseMoneyCents } from '../../review/performance.js'
import { fmtEtTime, fmtEtDateTime } from '../../review/time.js'
import { usd, mins, tone } from './format.js'
import { MISSING, plural } from './copy.js'
import { Help, NoteChips } from './fields.jsx'
import { fmtAvgPrice } from '../priceFormat.js'

// Realized equity as a step path across the day's closed trades (hand-rolled SVG, no chart dependency).
export function EquityPath({ points }) {
  if (!points.length) return null
  const W = 480, H = 120, P = 8
  const ys = [0, ...points.map((p) => p.cumCents)]
  const lo = Math.min(...ys), hi = Math.max(...ys)
  const span = hi - lo || 1
  const x = (i) => P + (i / points.length) * (W - 2 * P)
  const y = (v) => P + ((hi - v) / span) * (H - 2 * P)
  let d = `M ${x(0)} ${y(0)}`
  points.forEach((p, i) => { d += ` H ${x(i + 1)} V ${y(p.cumCents)}` })
  const last = points.at(-1).cumCents
  return (
    <svg className="sl-eq lab-eq" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Realized P&L path for the day">
      <line className="sl-eq__zero" x1={P} x2={W - P} y1={y(0)} y2={y(0)} />
      <path className={`sl-eq__line ${last >= 0 ? 'sl-eq__line--pos' : 'sl-eq__line--neg'}`} d={d} />
    </svg>
  )
}

function FeeInput({ day, cents, dispatch }) {
  const [v, setV] = useState(cents != null ? (cents / 100).toFixed(2) : '')
  const [bad, setBad] = useState(false)
  const commit = () => {
    if (v.trim() === '') { setBad(false); return cents == null ? undefined : dispatch({ type: 'dayFee', day, cents: null }) }
    const m = parseMoneyCents(v)
    if (m.error || m.value < 0) return setBad(true)
    setBad(false)
    if (m.value !== cents) dispatch({ type: 'dayFee', day, cents: m.value })
  }
  return (
    <>
      <input
        className={`lab-fee ${bad ? 'lab-fee--bad' : ''}`}
        aria-label={`Fees for ${day}`}
        aria-invalid={bad || undefined}
        inputMode="decimal"
        value={v}
        placeholder="type fee"
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
      />
      {bad ? <span className="sl-err lab-fee__err" role="alert">Type an amount like 24.80</span> : null}
    </>
  )
}

// one row's notes, as short chips (full text in the tooltip)
export function tripNotes(t) {
  return [
    t.openingFills > 1 ? `${t.openingFills} entries` : null,
    t.closingFills > 1 ? `${t.closingFills} exits` : null,
    t.reversalIn ? 'reversal in' : null,
    t.crossesSession ? 'crosses 18:00 roll' : null,
    ...t.flags.filter((f) => !(t.provisional && /^same-second fills on opposite sides/.test(f))),
    ...t.notes,
  ].filter(Boolean)
}

export function ProvTag() {
  return <span className="lab-tag-prov">provisional</span>
}

export function TripTable({ trips, showCum = false, onShowTrade = null }) {
  let cum = 0
  return (
    <div className="cal-table-wrap">
      <table className="cal-table lab-table lab-cards" role="table">
        <thead role="rowgroup">
          <tr role="row"><th role="columnheader">Entry (ET)</th><th role="columnheader">Exit</th><th role="columnheader">Contract</th><th role="columnheader">Side</th><th role="columnheader">Qty</th><th role="columnheader">Avg entry</th><th role="columnheader">Avg exit</th><th role="columnheader">Gross</th>{showCum ? <th role="columnheader">Day running total</th> : null}<th role="columnheader">Since prev. exit</th><th role="columnheader">CSV lines</th><th role="columnheader">Notes</th>{onShowTrade ? <th role="columnheader"><span className="lab-vh">Detail</span></th> : null}</tr>
        </thead>
        <tbody role="rowgroup">
          {trips.map((t, i) => {
            cum += t.grossCents
            const prev = trips[i - 1]
            return (
              <tr key={t.tripKey} role="row" className={t.provisional ? 'lab-row--prov' : ''}>
                <td role="cell" className="cal-bucket lab-cell--title">{fmtEtDateTime(t.entryMs)}</td>
                <td role="cell" data-label="Exit">{fmtEtTime(t.exitMs)}</td>
                <td role="cell" data-label="Contract">{t.symbol}</td>
                <td role="cell" data-label="Side"><span className={`sl-dir sl-dir--${t.direction}`}>{t.direction}</span></td>
                <td role="cell" data-label="Qty">{t.contradicted ? '—' : t.qty}</td>
                <td role="cell" data-label="Avg entry">{fmtAvgPrice(t.symbol, t.entryAvg)}</td>
                <td role="cell" data-label="Avg exit">{fmtAvgPrice(t.symbol, t.exitAvg)}</td>
                <td role="cell" data-label="Gross" className={tone(t.grossCents)}>{(t.contradicted ? 'Not reliable' : usd(t.grossCents))}</td>
                {showCum ? <td role="cell" data-label="Day running total" className={tone(cum)}>{t.contradicted ? '—' : usd(cum)}</td> : null}
                <td role="cell" data-label="Since prev. exit">{prev && !t.provisional && !prev.provisional ? mins((t.entryMs - prev.exitMs) / 60000) : MISSING.none}</td>
                <td role="cell" data-label="CSV lines" className="sl-mono" title={t.sourceLines.map((s) => `${s.fileName}:${s.line}`).join(', ')}>{t.sourceLines.map((s) => s.line).join(', ')}</td>
                <td role="cell" data-label="Notes" className="lab-notes lab-cell--wide">{t.provisional ? <ProvTag /> : null} <NoteChips notes={tripNotes(t)} /></td>
                {onShowTrade ? <td role="cell" className="lab-cell--wide lab-cell--action"><button type="button" className="lab-btn" aria-haspopup="dialog" onClick={() => onShowTrade(t.tripKey)} aria-label={`Details: ${t.direction} ${t.qty} ${t.symbol} entered ${fmtEtDateTime(t.entryMs)} ET`}>Details</button></td> : null}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const withheld = (why) => <span className="cal-n" title={why}>{MISSING.withheld}</span>
const PATH_WHY = 'a provisional trade makes the order of closed trades unproven'

export default function DailySection({ lab, state, dispatch, onShowTrade = null, feeView = null, cutDays = [] }) {
  const feeOf = (day) => (feeView ? feeView.days.find((x) => x.day === day) || null : null)
  const [openDay, setOpenDay] = useState(null)
  const [moreDays, setMoreDays] = useState([]) // phone cards: days showing their secondary figures
  // V1.5: a day row leads to its trades — opening one brings its trade list into view and focus (below the table)
  const drillRef = useRef(null)
  useEffect(() => {
    if (!openDay || !drillRef.current) return
    if (drillRef.current.scrollIntoView) drillRef.current.scrollIntoView({ block: 'start' })
    drillRef.current.focus({ preventScroll: true })
  }, [openDay])
  if (!lab.analytics) {
    return (
      <div className="lab-section" id="lab-daily">
        <h3 className="sl-h3">Round trips <span className="cal-n">not reconciled · no totals</span></h3>
        <TripTable trips={lab.trips} onShowTrade={onShowTrade} />
      </div>
    )
  }
  const days = lab.analytics.daily
  const latestDay = days.reduce((m, d) => (d.day > m ? d.day : m), '') // 2026-11-20 action audit: only the latest day's "Details" leads
  const sel = days.find((d) => d.day === openDay)
  return (
    <div className="lab-section" id="lab-daily">
      <h3 className="sl-h3" id="lab-daily-h" tabIndex={-1}>Daily performance <span className="cal-n">trading days run 18:00–18:00 ET</span> <Help k="tradingDay" label="Trading day" /></h3>
      <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards" role="table">
          <thead role="rowgroup">
            <tr role="row"><th role="columnheader">Trading day</th><th role="columnheader">Gross</th><th role="columnheader">Round trips</th><th role="columnheader">Wins / losses</th><th role="columnheader">Recovered from low</th><th role="columnheader">Fees (you type)</th><th role="columnheader">Net</th><th role="columnheader">Ideas</th><th role="columnheader">Best point</th><th role="columnheader">Low point</th><th role="columnheader">Biggest drop</th><th role="columnheader">CSV rows</th><th role="columnheader">Calendar dates (ET)</th><th role="columnheader"><span className="lab-vh">Details</span></th></tr>
          </thead>
          <tbody role="rowgroup">
            {days.map((d) => (
              <tr key={d.day} role="row" className={`${openDay === d.day ? 'lab-row--sel' : ''} ${moreDays.includes(d.day) ? 'lab-row--more' : ''}`}>
                <td role="cell" className="cal-bucket lab-cell--title">{d.day}{cutDays.includes(d.day) ? <span className="lab-day__part" data-testid={`daily-part-${d.day}`}> · part of this day only (this view)</span> : null}</td>
                <td role="cell" data-label="Gross" className={`lab-cell--key ${tone(d.grossCents)}`}>{usd(d.grossCents)}</td>
                <td role="cell" data-label="Round trips">{d.roundTrips}</td>
                <td role="cell" data-label="Wins / losses">{d.wins} / {d.losses}{d.provisionalTrips ? <span className="cal-n"> (+{d.provisionalTrips} provisional)</span> : null}</td>
                <td role="cell" data-label="Recovered from low">{d.pathUnavailable ? withheld(PATH_WHY) : usd(d.recoveryFromLowCents)}</td>
                <td role="cell" data-label="Fees (you type)"><FeeInput key={`${d.day}:${d.feesCents}`} day={d.day} cents={d.feesCents} dispatch={dispatch} />{feeOf(d.day) && feeOf(d.day).provenance === 'estimated' ? <span className="lab-fee__est">estimated {usd(feeOf(d.day).feesCents, { sign: false })}</span> : feeOf(d.day) && feeOf(d.day).provenance === 'actual-period' ? <span className="lab-fee__est">{feeOf(d.day).summaryDayFeesCents != null ? <>broker summary for this day: {usd(feeOf(d.day).summaryDayFeesCents, { sign: false })}{d.feesCents != null && d.feesCents !== feeOf(d.day).summaryDayFeesCents ? ' — your typed fee is not used: the summary covers this day' : ''}</> : d.feesCents != null ? 'not in the total: the broker summary covers this day' : 'in your broker summary total'}</span> : null}</td>
                <td role="cell" data-label="Net" className={feeOf(d.day) && feeOf(d.day).provenance === 'actual-period' ? '' : tone(d.netCents)} data-testid={`daily-net-${d.day}`}>{feeOf(d.day) && feeOf(d.day).provenance === 'actual-period' ? (feeOf(d.day).summaryDayNetCents != null ? <span className={tone(feeOf(d.day).summaryDayNetCents)}>{usd(feeOf(d.day).summaryDayNetCents)}</span> : <span className="cal-n">whole period only</span>) : d.netCents == null && feeOf(d.day) && feeOf(d.day).provenance === 'estimated' ? <span className={tone(feeOf(d.day).estimatedNetCents)}>{usd(feeOf(d.day).estimatedNetCents)} <span className="cal-n">estimated</span></span> : d.feeWithheld ? <span className="cal-n" title="The fee you typed for this day covers trades outside this view">not for this view</span> : d.netCents == null ? <span className="cal-n">{MISSING.unknown}</span> : usd(d.netCents)}</td>
                <td role="cell" data-label="Ideas" className="lab-cell--minor">{d.confirmedIdeas}</td>
                <td role="cell" data-label="Best point" className="lab-cell--minor">{d.pathUnavailable ? withheld(PATH_WHY) : usd(d.highCents)}</td>
                <td role="cell" data-label="Low point" className="lab-cell--minor">{d.pathUnavailable ? withheld(PATH_WHY) : usd(d.lowCents)}</td>
                <td role="cell" data-label="Biggest drop" className="lab-cell--minor">{d.pathUnavailable ? withheld(PATH_WHY) : usd(-d.drawdownCents)}</td>
                <td role="cell" data-label="CSV rows" className="lab-cell--minor">{d.sourceRows}</td>
                <td role="cell" data-label="Calendar dates (ET)" className="cal-n lab-cell--minor">{d.calendarDaysEt.join(', ')}</td>
                <td role="cell" className="lab-cell--wide lab-cell--action">
                  <button type="button" className={`lab-btn lab-day__go ${openDay === d.day || d.day !== latestDay ? '' : 'lab-btn--go'}`} onClick={() => setOpenDay(openDay === d.day ? null : d.day)} aria-expanded={openDay === d.day} aria-label={`Details for ${d.day}`}>{openDay === d.day ? 'Hide trades' : <>{plural(d.roundTrips, 'trade')} <span aria-hidden="true">›</span></>}</button>
                  <button type="button" className="lab-btn lab-only-phone" aria-expanded={moreDays.includes(d.day)} onClick={() => setMoreDays((m) => (m.includes(d.day) ? m.filter((x) => x !== d.day) : [...m, d.day]))}>
                    {moreDays.includes(d.day) ? 'Fewer figures' : 'More figures'}<span className="lab-vh"> for {d.day}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cal-sub">
        Fees per day are optional and typed by you{state.external.reportFeesCents != null ? ' (a report fee total is also set)' : ''}. Best point, low point and biggest drop
        follow the day&apos;s closed-trade total from $0 at the session start <Help k="drawdown" label="Biggest drop" />. They are not open-trade or account drawdown.
        {days.some((d) => d.pathUnavailable) ? ` A day with a provisional trade shows “${MISSING.withheld}” for these, because the order of its trades is unproven; its gross still counts.` : ''}
      </div>
      {sel ? (
        <div className="lab-drill">
          <div className="lab-drill__head">
            <h3 className="sl-h3" id="lab-drill-h" ref={drillRef} tabIndex={-1}>Trades on {sel.day} · {plural(sel.trips.length, 'round trip')}</h3>
            <button type="button" className="lab-btn" onClick={() => setOpenDay(null)}>Close<span className="lab-vh"> the trades of {sel.day}</span></button>
          </div>
          {sel.pathUnavailable ? (
            <div className="cal-sub">No realized path for this day: it holds {plural(sel.provisionalTrips, 'provisional trade')}, so the order of its closed trades is not proven.</div>
          ) : (
            <div className="sl-eq-wrap">
              <EquityPath points={sel.points} />
              <div className="cal-sub">
                Low point {usd(sel.lowCents)} · closed at {usd(sel.closeCents)} · recovered {usd(sel.recoveryFromLowCents)} from the low ·
                largest drop from a peak {usd(-sel.drawdownCents)}
              </div>
            </div>
          )}
          <TripTable trips={sel.trips} showCum={!sel.pathUnavailable} onShowTrade={onShowTrade} />
        </div>
      ) : null}
    </div>
  )
}
