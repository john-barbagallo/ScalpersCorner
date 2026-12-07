// V2.0 Dashboard — the month grid of ONE label's trade dates. Built from the same per-day rows as the daily bars (the
// snapshot's `days`), Monday to Friday (with the 18:00 ET roll a weekend trade date does not normally exist; one that
// does is listed apart, never dropped). A weekday inside the covered range with no rows is "no rows in your CSV" — a
// no-trade day OR a missing export, the product never decides which; a date outside the covered range is "no export";
// weekends and holidays are "closed" (session/marketCalendar.js); dates after today's trade date are "future".
// Nothing is invented for a missing date and no figure is ever shown as 0 for a day without rows. Pure, no React.
import { marketDay } from '../session/marketCalendar.js'

const pad = (n) => String(n).padStart(2, '0')
const isMonth = (m) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
const dateOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`
const dow = (iso) => new Date(Date.parse(iso + 'T00:00:00Z')).getUTCDay() // 0 = Sunday
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const monthLabel = (m) => (isMonth(m) ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '')
export function shiftMonth(m, n) {
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)) - 1 + n
  const d = new Date(Date.UTC(y, mo, 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
}
export function monthsBetween(fromDay, toDay) {
  if (!isDay(fromDay) || !isDay(toDay) || fromDay > toDay) return []
  const out = []
  for (let m = fromDay.slice(0, 7); m <= toDay.slice(0, 7); m = shiftMonth(m, 1)) out.push(m)
  return out
}

const addDays = (iso, n) => { const d = new Date(Date.parse(iso + 'T00:00:00Z')); d.setUTCDate(d.getUTCDate() + n); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` }

// -> { month, label, weeks: [[cell × 5]], totals, weekendRows }
//   cell: { date, dom, inMonth, kind: 'traded' | 'no-rows' | 'no-export' | 'closed' | 'future' | 'outside' (of the range), closedKind, grossCents,
//          trips, notCounted, pathUnavailable }
export function monthGrid({ month, days = [], coverage = {}, tradeDate = null, bounds = null }) {
  const m = isMonth(month) ? month : (isDay(tradeDate) ? tradeDate.slice(0, 7) : null)
  if (!m) return { month: null, label: '', weeks: [], totals: { traded: 0, grossCents: null, trips: 0, noRows: 0, noExport: 0, closed: 0, future: 0, outside: 0 }, weekendRows: [] }
  const rows = new Map(days.filter((d) => d && isDay(d.day)).map((d) => [d.day, d]))
  const from = isDay(coverage.firstDay) ? coverage.firstDay : null, to = isDay(coverage.lastDay) ? coverage.lastDay : null
  const today = isDay(tradeDate) ? tradeDate : null
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7))
  const first = dateOf(y, mo, 1)
  const last = dateOf(y, mo, new Date(Date.UTC(y, mo, 0)).getUTCDate())
  // the Monday on or before the 1st, through the Friday on or after the last day
  let start = first
  while (dow(start) !== 1) start = addDays(start, -1)
  const totals = { traded: 0, grossCents: null, trips: 0, noRows: 0, noExport: 0, closed: 0, future: 0, outside: 0 }
  // outside the selected range but inside the covered dates; a date no export covers stays "no export" whatever the range
  const out = (d) => Boolean(bounds && bounds.from && bounds.to && (d < bounds.from || d > bounds.to) && from && to && d >= from && d <= to)
  const weeks = []
  for (let monday = start; monday <= last; monday = addDays(monday, 7)) {
    const week = []
    for (let i = 0; i < 5; i++) {
      const date = addDays(monday, i)
      const inMonth = date >= first && date <= last
      const r = out(date) ? null : rows.get(date)
      let kind, closedKind = null
      if (out(date)) kind = 'outside'
      else if (r) kind = 'traded'
      else {
        const md = marketDay(date)
        if (md.status === 'closed') { kind = 'closed'; closedKind = md.kind } else if (today && date > today) kind = 'future'
        else if (from && to && date >= from && date <= to) kind = 'no-rows'
        else kind = 'no-export'
      }
      const cell = {
        date, dom: Number(date.slice(8, 10)), inMonth, kind, closedKind,
        grossCents: r ? r.grossCents : null, trips: r ? r.trips : null, notCounted: r ? r.notCounted || 0 : null, pathUnavailable: r ? Boolean(r.pathUnavailable) : null,
      }
      week.push(cell)
      if (inMonth) {
        if (kind === 'traded') { totals.traded++; totals.grossCents = (totals.grossCents ?? 0) + r.grossCents; totals.trips += r.trips }
        else if (kind === 'no-rows') totals.noRows++
        else if (kind === 'no-export') totals.noExport++
        else if (kind === 'closed') totals.closed++
        else if (kind === 'outside') totals.outside++
        else totals.future++
      }
    }
    if (week.some((c) => c.inMonth)) weeks.push(week) // a month starting on a weekend has no blank first row
  }
  // a Saturday / Sunday trade date with rows (unusual) is shown as a line, never dropped
  const weekendRows = [...rows.values()].filter((d) => d.day >= first && d.day <= last && !out(d.day) && (dow(d.day) === 0 || dow(d.day) === 6))
    .sort((a, b) => (a.day < b.day ? -1 : 1)).map((d) => ({ day: d.day, grossCents: d.grossCents, trips: d.trips }))
  for (const w of weekendRows) { totals.traded++; totals.grossCents = (totals.grossCents ?? 0) + w.grossCents; totals.trips += w.trips }
  return { month: m, label: monthLabel(m), weeks, totals, weekendRows }
}
