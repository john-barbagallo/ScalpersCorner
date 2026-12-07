// V2.0 Dashboard — the month grid: one label's trade dates, Monday to Friday, from the same per-day rows as the daily bars
// (src/dashboard/calendar.js). A traded date is a real button that opens that day's review; every other date says what is
// known about it in words ("no rows", "no export", "closed"), never a $0. The figure in a cell is compact; its full value
// is the button's accessible name.
import { useState } from 'react'
import { fmtTradeDate } from '../../journal/journalView.js'
import { monthGrid, monthsBetween, monthLabel } from '../../dashboard/calendar.js'
import { money, tone, plural, useMeasure, remPx } from './chartKit.jsx'

const compact = (c) => {
  const d = Math.abs(c) / 100
  const s = d >= 1000 ? `$${(d / 1000).toFixed(1)}k` : `$${Math.round(d)}`
  return `${c > 0 ? '+' : c < 0 ? '−' : ''}${s}`
}
const WORD = { 'no-rows': 'no rows', 'no-export': 'no export', closed: 'closed', outside: 'out of range', future: '' }
const SAYS = { 'no-rows': 'no rows in your CSV: a no-trade day or a missing export', 'no-export': 'outside the dates your exports cover', closed: 'market closed', outside: 'outside the selected range', future: 'still to come' }

export function MonthGrid({ days, coverage, bounds, tradeDate, onOpenDay }) {
  const from = coverage.firstDay && bounds.from && coverage.firstDay > bounds.from ? coverage.firstDay : bounds.from
  const to = coverage.lastDay && bounds.to && coverage.lastDay < bounds.to ? coverage.lastDay : bounds.to
  const months = monthsBetween(from, to)
  const [pick, setPick] = useState(null)
  const [box, w] = useMeasure()
  const rem = remPx()
  const month = months.includes(pick) ? pick : months[months.length - 1] || null
  const i = months.indexOf(month)
  if (!month) return <section className="db-chart" aria-labelledby="db-month-h" data-testid="db-month"><h3 id="db-month-h" className="db-chart__t" tabIndex={-1}>Month</h3><p className="ex-sub">No covered month in this range.</p></section>
  const g = monthGrid({ month, days, coverage, tradeDate, bounds })
  const t = g.totals
  // five columns only while a figure fits on one line; larger text gets a list, never a figure broken across lines
  const asList = w < rem * 13.5
  const openable = (c) => `${fmtTradeDate(c.date)}: ${money(c.grossCents)} gross, ${plural(c.trips, 'round trip')}${c.notCounted ? `, ${c.notCounted} not proven` : ''}. Open the day's review`
  return (
    <section className="db-chart db-month" aria-labelledby="db-month-h" data-testid="db-month">
      <div className="db-chart__head">
        <h3 id="db-month-h" className="db-chart__t" tabIndex={-1}>{g.label}</h3>
        <span className="db-month__nav">
          <button type="button" className="db-navbtn" aria-label={i > 0 ? `Previous month, ${monthLabel(months[i - 1])}` : 'Previous month'} aria-disabled={i <= 0} onClick={() => { if (i > 0) setPick(months[i - 1]) }}>‹</button>
          <button type="button" className="db-navbtn" aria-label={i < months.length - 1 ? `Next month, ${monthLabel(months[i + 1])}` : 'Next month'} aria-disabled={i >= months.length - 1} onClick={() => { if (i < months.length - 1) setPick(months[i + 1]) }}>›</button>
        </span>
      </div>
      <p className="db-chart__sub" data-testid="db-month-totals" aria-live="polite"><span className="sr-only">{g.label}: </span>{t.traded ? <>{plural(t.traded, 'trading day')} · <span className={`ex-money ${tone(t.grossCents)}`}>{money(t.grossCents)}</span> gross · {plural(t.trips, 'round trip')}</> : 'No rows this month'}{t.noRows ? ` · ${t.noRows} with no rows` : ''}{t.noExport ? ` · ${t.noExport} with no export` : ''}</p>
      <div ref={box}>
      {asList ? (
        <ul className="db-callist" data-testid="db-month-list">
          {g.weeks.flat().filter((c) => c.inMonth && c.kind !== 'future').map((c) => (
            <li key={c.date}>{c.kind === 'traded'
              ? <button type="button" className="ex-link" aria-label={openable(c)} onClick={() => onOpenDay && onOpenDay(c.date)}>{fmtTradeDate(c.date).replace(/, \d{4}$/, '')}: {money(c.grossCents)} · {plural(c.trips, 'trip')}{c.notCounted ? '*' : ''}</button>
              : <span className="ex-sub">{fmtTradeDate(c.date).replace(/, \d{4}$/, '')}: {WORD[c.kind]}</span>}</li>
          ))}
        </ul>
      ) : (
      <table className={`db-cal${w < rem * 20 ? ' db-cal--tight' : ''}`}>
        <caption className="sr-only">{g.label}: gross by trading day. A date without rows is not a $0 day.</caption>
        <thead><tr>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => <th key={d} scope="col">{d}</th>)}</tr></thead>
        <tbody>
          {g.weeks.map((w) => (
            <tr key={w[0].date}>
              {w.map((c) => (
                <td key={c.date} className={`db-cell db-cell--${c.kind}${c.inMonth ? '' : ' db-cell--other'}`}>
                  {!c.inMonth ? null : c.kind === 'traded' ? (
                    <button type="button" className={`db-cell__btn ${tone(c.grossCents)}`} aria-label={openable(c)} onClick={() => onOpenDay && onOpenDay(c.date)}>
                      <span className="db-cell__d">{c.dom}</span>
                      <span className="db-cell__v">{compact(c.grossCents)}</span>
                      <span className="db-cell__n">{c.trips}{c.notCounted ? '*' : ''}<span className="db-cell__w"> trips</span></span>
                    </button>
                  ) : (
                    <div className="db-cell__off" title={`${fmtTradeDate(c.date)}: ${SAYS[c.kind]}`}>
                      <span className="db-cell__d" aria-hidden="true">{c.dom}</span>
                      {WORD[c.kind] ? <span className="db-cell__s" aria-hidden="true">{WORD[c.kind]}</span> : null}
                      <span className="sr-only">{fmtTradeDate(c.date)}: {SAYS[c.kind]}</span>
                    </div>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      )}
      </div>
      {g.weekendRows.length ? <p className="ex-sub" data-testid="db-month-weekend">Weekend trade dates with rows: {g.weekendRows.map((w) => <button key={w.day} type="button" className="ex-link" onClick={() => onOpenDay && onOpenDay(w.day)}>{fmtTradeDate(w.day)}: {money(w.grossCents)}</button>)}</p> : null}
      <p className="db-chart__sub db-month__key">“No rows”: no round trip closes on that date. It may be a no-trade day or a missing export; the CSV cannot say which. * Includes round trips not proven.</p>
    </section>
  )
}
