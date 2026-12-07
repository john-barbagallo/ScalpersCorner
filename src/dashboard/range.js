// V2.0 Dashboard — date ranges in ES TRADE DATES. The app passes today's trade date (`tradeDate`, which already rolls at
// 18:00 ET: an evening trade on Jun 30 belongs to Jul 1). Every bound here is a 'YYYY-MM-DD' trade-date string compared
// as a string; nothing here reads a clock. Pure, framework-free.
import { fmtTradeDate } from '../journal/journalView.js'

export const PRESETS = Object.freeze([
  { key: 'all', label: 'All history' },
  { key: 'month', label: 'This month' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'custom', label: 'Custom dates' },
])

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))
  && new Date(Date.parse(s + 'T00:00:00Z')).toISOString().slice(0, 10) === s // 2026-02-30 is refused, not rolled over
const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
const shift = (day, n) => { const d = new Date(Date.parse(day + 'T00:00:00Z')); d.setUTCDate(d.getUTCDate() + n); return iso(d) }

// -> { from, to } (trade dates, inclusive) or { from: null, to: null } when nothing can be in it
export function rangeBounds(range, { tradeDate, firstDay = null, lastDay = null }) {
  const preset = range && PRESETS.some((p) => p.key === range.preset) ? range.preset : 'all'
  const cov = { from: isDay(firstDay) ? firstDay : null, to: isDay(lastDay) ? lastDay : null }
  const today = isDay(tradeDate) ? tradeDate : null
  if (preset === 'month') {
    if (!today) return cov
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-${pad(last)}` }
  }
  if (preset === '30d') {
    if (!today) return cov
    return { from: shift(today, -29), to: today }
  }
  if (preset === 'custom') {
    const a = isDay(range.from) ? range.from : cov.from
    const b = isDay(range.to) ? range.to : cov.to
    if (a == null && b == null) return { from: null, to: null }
    const from = a ?? b, to = b ?? a
    return from <= to ? { from, to } : { from: to, to: from }
  }
  return cov
}

// V2.1 ACCOUNT LIFECYCLE: the self-reported discipline rows of ONE account history. Its own rows say when its evaluation
// ran: never before its first trading day, and — once archived — never after its last. So a label reused by a newer
// evaluation, or a "month" / "30 days" range reaching back past a fresh start, never mixes two evaluations' assessments.
// coverage: { firstDay, lastDay } of the label in this history. -> bounds (unchanged when nothing to clamp)
export function clampBounds(b, coverage, archived = false) {
  if (!b || !b.from || !b.to || !coverage) return b
  const from = isDay(coverage.firstDay) && coverage.firstDay > b.from ? coverage.firstDay : b.from
  const to = archived && isDay(coverage.lastDay) && coverage.lastDay < b.to ? coverage.lastDay : b.to
  return from > to ? { from: null, to: null } : { from, to }
}

export const inRange = (day, b) => Boolean(b && b.from && b.to && typeof day === 'string' && day >= b.from && day <= b.to)

export const customRange = (from, to) => ({ preset: 'custom', from: from || '', to: to || '' })

// "Mon, Jun 1 – Tue, Jun 9, 2026" / "Tue, Jun 9, 2026" / "no dates"
export function describeRange(b) {
  if (!b || !b.from || !b.to) return 'no dates'
  if (b.from === b.to) return fmtTradeDate(b.to)
  const sameYear = b.from.slice(0, 4) === b.to.slice(0, 4)
  const a = sameYear ? fmtTradeDate(b.from).replace(/, \d{4}$/, '') : fmtTradeDate(b.from)
  return `${a} – ${fmtTradeDate(b.to)}`
}
