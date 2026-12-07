// Trade Review Lab — which ES trade dates the imported CSVs cover. PURE, deterministic.
//
// A Performance CSV does not state the date range it was exported for; it only lists closed fills. So coverage
// is what the files can SHOW, per account:
//   - an import "spans" the trade dates from its first fill to its last fill (18:00 ET roll, same helper as the
//     rest of the Lab);
//   - traded       — at least one round trip exits on that trade date;
//   - no-trades    — inside some import's span but no round trip exits there (no trading — or a market holiday;
//                    the Lab has no exchange calendar and says so);
//   - not-covered  — between the account's first and last imported dates but inside NO import's span: a gap
//                    where an export is missing (or nothing was traded on either side of it).
// Only Monday–Friday trade dates are listed (the Sunday-evening session belongs to Monday's trade date). The
// export's real start / end can be wider than its first / last fill — the Lab cannot see that, so it never
// claims a date outside a span as covered.

import { tradingDayOf } from './time.js'

const DAY_MS = 86400000
const toUtc = (day) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10)
const isWeekday = (day) => { const w = new Date(toUtc(day)).getUTCDay(); return w >= 1 && w <= 5 }

export function dateCoverage(state, trips) {
  const accounts = [...new Set(state.imports.map((i) => i.accountLabel))].sort()
  return accounts.map((account) => {
    const spans = state.imports
      .filter((i) => i.accountLabel === account && i.firstMs != null && i.lastMs != null)
      .map((i) => ({ fileName: i.fileName, from: tradingDayOf(i.firstMs), to: tradingDayOf(i.lastMs) }))
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1))
    const tripsByDay = new Map()
    for (const t of trips) {
      if (t.accountLabel !== account) continue
      tripsByDay.set(t.tradingDay, (tripsByDay.get(t.tradingDay) || 0) + 1)
    }
    if (!spans.length) return { account, spans, days: [], first: null, last: null, counts: { traded: 0, noTrades: 0, notCovered: 0 } }
    const first = spans.reduce((m, s) => (s.from < m ? s.from : m), spans[0].from)
    const last = spans.reduce((m, s) => (s.to > m ? s.to : m), spans[0].to)
    const days = []
    for (let ms = toUtc(first); ms <= toUtc(last); ms += DAY_MS) {
      const day = fromUtc(ms)
      const n = tripsByDay.get(day) || 0
      if (!isWeekday(day) && !n) continue
      const inSpan = spans.some((s) => s.from <= day && day <= s.to)
      days.push({ day, trips: n, status: n ? 'traded' : inSpan ? 'no-trades' : 'not-covered' })
    }
    const counts = {
      traded: days.filter((d) => d.status === 'traded').length,
      noTrades: days.filter((d) => d.status === 'no-trades').length,
      notCovered: days.filter((d) => d.status === 'not-covered').length,
    }
    return { account, spans, days, first, last, counts }
  })
}

export default dateCoverage
