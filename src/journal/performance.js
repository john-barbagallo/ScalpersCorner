// JOURNAL PERFORMANCE — what the recorded trades add up to (Insights; Journal & Performance release). PURE: no React,
// no network. DESCRIBES ONLY WHAT HAPPENED: no forecasts, no trend lines, no "edge", no advice.
//
// Same honesty spine as calibration (journal/calibration.js), and the SAME records: trustedEntries() — unverified broker
// trades and CSV round trips stay out and are counted, never silently dropped. Rules:
//   * a missing R or P&L is left out of that statistic (never counted as 0); a genuine 0 counts (a scratch);
//   * R and $ are separate blocks with their own n (a trade can have a P&L and no R);
//   * a GROSS-only P&L (a manual trade without fees) is counted and the count is shown;
//   * below MIN_SAMPLE (20) every block is flagged "building" — the numbers are shown as counts of what happened, not
//     as a verdict. Reps before judgment.
// Money is summed in whole cents.

import { trustedEntries, gradedTrades, strictNumber, MIN_SAMPLE } from './calibration.js'
import { tradeDateOf } from './journalView.js'
import { instrumentRootOf } from './journalFilters.js'
import { pnlBasisOf, toCents } from './manualTrade.js'
import { sourceMix } from './sourceMix.js'
import { csvAwaiting } from './csvConfirmState.js'
import { outcomeSign } from './outcomeSign.js'

export { MIN_SAMPLE }
export const RANGES = Object.freeze([['all', 'All time'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['ytd', 'This year'], ['custom', 'Custom dates']])
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
// R distribution bins (half-R wide, tails open): <= -3, (-3,-2.5], … , (-0.5,0), exactly 0 (scratch), (0,0.5], … ,
// (2.5,3], > 3. A scratch has its own band — it is neither a win nor a loss. sign: -1 loss band, 0 scratch, 1 win band.
const inBin = (b, r) => (b.zero ? r === 0 : r > b.lo && (b.hi === 0 ? r < 0 : r <= b.hi))
export const R_BINS = Object.freeze((() => {
  const out = [{ key: 'lo', label: '≤ −3R', lo: -Infinity, hi: -3, sign: -1 }]
  for (let x = -3; x < 0; x += 0.5) out.push({ key: `n${x}`, label: `${x}…${x + 0.5 === 0 ? '0' : x + 0.5}R`, lo: x, hi: x + 0.5, sign: -1 })
  out.push({ key: 'zero', label: '0R (scratch)', lo: 0, hi: 0, zero: true, sign: 0 })
  for (let x = 0; x < 3; x += 0.5) out.push({ key: `p${x}`, label: `${x}…${x + 0.5}R`, lo: x, hi: x + 0.5, sign: 1 })
  out.push({ key: 'hi', label: '> 3R', lo: 3, hi: Infinity, sign: 1 })
  return out
})())

const dayMs = 86400000
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * dayMs).toISOString().slice(0, 10)
const validDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z'))

// { from, to } trade dates (inclusive) of a range, or null bounds for "all". today: today's trade date.
export function rangeBounds(range = { preset: 'all' }, today) {
  const p = range.preset || 'all'
  if (p === 'custom') { // typed dates: no need for today
    const from = validDay(range.from) ? range.from : null, to = validDay(range.to) ? range.to : null
    return from && to && from > to ? { from: to, to: from } : { from, to }
  }
  if (p === 'all' || !validDay(today)) return { from: null, to: null }
  if (p === '30d') return { from: addDays(today, -29), to: today }
  if (p === '90d') return { from: addDays(today, -89), to: today }
  if (p === 'ytd') return { from: today.slice(0, 4) + '-01-01', to: today }
  return { from: null, to: null }
}

// one graded trade, normalized (shared with Risk Intelligence, risk/riskIntelligence.js)
export function point(e) {
  const o = e.outcome || {}
  const date = tradeDateOf(e)
  return {
    id: e.id, ts: e.ts || null, date, entry: e,
    r: strictNumber(o.resultR), pnl: strictNumber(o.pnl), gross: pnlBasisOf(e) === 'gross',
    root: instrumentRootOf(e), dir: e.direction === 'long' || e.direction === 'short' ? e.direction : null,
    weekday: date ? new Date(date + 'T12:00:00Z').getUTCDay() : null,
  }
}
export const chrono = (a, b) => {
  const ta = a.ts ? Date.parse(a.ts) : NaN, tb = b.ts ? Date.parse(b.ts) : NaN
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb
  return String(a.date || '').localeCompare(String(b.date || '')) || String(a.id || '').localeCompare(String(b.id || ''))
}

// SC-014 (D1 = A): a trade's win or loss is its recorded P&L's sign, else its R's (outcomeSign.js); the R figures are
// then the R of those wins and losses. signFromR: how many took their sign from R (no P&L recorded) — said on screen.
export function rBlock(pts) {
  const withR = pts.filter((p) => p.r != null), rs = withR.map((p) => p.r)
  const n = rs.length
  if (!n) return { n: 0, wins: 0, losses: 0, scratches: 0, winRate: null, avgWin: null, avgLoss: null, expectancy: null, largestWin: null, largestLoss: null, total: null, signFromR: 0, building: true }
  const signs = withR.map((p) => outcomeSign(p))
  const w = rs.filter((r, i) => signs[i].sign > 0), l = rs.filter((r, i) => signs[i].sign < 0)
  const avg = (xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null)
  const total = rs.reduce((a, x) => a + x, 0)
  return {
    n, wins: w.length, losses: l.length, scratches: n - w.length - l.length, winRate: w.length / n,
    avgWin: avg(w), avgLoss: avg(l), expectancy: total / n,
    largestWin: w.length ? Math.max(...w) : null, largestLoss: l.length ? Math.min(...l) : null,
    total: Math.round(total * 100) / 100, signFromR: signs.filter((s) => s.from === 'r').length, building: n < MIN_SAMPLE,
  }
}

export function usdBlock(pts) {
  const ps = pts.filter((p) => p.pnl != null)
  const n = ps.length
  const cents = ps.map((p) => toCents(p.pnl))
  if (!n) return { n: 0, net: null, grossProfit: null, grossLoss: null, profitFactor: null, avgWin: null, avgLoss: null, largestWin: null, largestLoss: null, nGross: 0, maxDrawdown: null, building: true }
  const win = cents.filter((c) => c > 0), loss = cents.filter((c) => c < 0)
  const sum = (xs) => xs.reduce((a, x) => a + x, 0)
  const gp = sum(win), gl = -sum(loss)
  // max drawdown of the $ equity path (peak-to-trough, starting from 0 before the first trade)
  let cum = 0, peak = 0, dd = 0
  for (const c of cents) { cum += c; if (cum > peak) peak = cum; if (peak - cum > dd) dd = peak - cum }
  return {
    n, net: sum(cents) / 100, grossProfit: gp / 100, grossLoss: gl / 100,
    profitFactor: gl > 0 ? gp / gl : null, // null = no losing trade (not "infinite")
    avgWin: win.length ? sum(win) / win.length / 100 : null, avgLoss: loss.length ? sum(loss) / loss.length / 100 : null,
    largestWin: win.length ? Math.max(...win) / 100 : null, largestLoss: loss.length ? Math.min(...loss) / 100 : null,
    nGross: ps.filter((p) => p.gross).length, maxDrawdown: dd / 100, building: n < MIN_SAMPLE,
  }
}

// Consecutive wins / losses in time order. A trade's sign is its recorded P&L's, else its R's (SC-014, outcomeSign.js);
// a scratch (0) or a trade with neither ends a streak.
export function streaks(pts) {
  let longestWin = 0, longestLoss = 0, cur = { kind: null, len: 0 }
  for (const p of pts) {
    const { sign } = outcomeSign(p)
    const kind = sign == null || sign === 0 ? null : sign > 0 ? 'win' : 'loss'
    cur = kind && cur.kind === kind ? { kind, len: cur.len + 1 } : { kind, len: kind ? 1 : 0 }
    if (kind === 'win') longestWin = Math.max(longestWin, cur.len)
    if (kind === 'loss') longestLoss = Math.max(longestLoss, cur.len)
  }
  return { longestWin, longestLoss, current: cur }
}

export function rHistogram(pts) {
  const counts = R_BINS.map((b) => ({ ...b, n: 0 }))
  for (const p of pts) {
    if (p.r == null) continue
    // exactly -3 is in the low tail; a value on a bin edge belongs to the bin it closes; exactly 0 is the scratch band
    const i = p.r <= -3 ? 0 : p.r > 3 ? counts.length - 1 : counts.findIndex((b, k) => k > 0 && k < counts.length - 1 && inBin(b, p.r))
    if (i >= 0) counts[i].n++
  }
  return counts
}

function groupRows(pts, keyOf, labelOf, order) {
  const m = new Map()
  for (const p of pts) { const k = keyOf(p); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(p) }
  const keys = order ? order.filter((k) => m.has(k)) : [...m.keys()].sort()
  return keys.map((k) => {
    const g = m.get(k), r = rBlock(g), u = usdBlock(g)
    return { key: k, label: labelOf(k), n: g.length, nR: r.n, winRate: r.winRate, avgR: r.expectancy, net: u.net, nUsd: u.n, nGross: u.nGross, building: g.length < MIN_SAMPLE }
  })
}

// One call for the UI. today = today's ES trade date ('YYYY-MM-DD').
export function performanceSummary(entries = [], { range = { preset: 'all' }, today } = {}) {
  const { trusted, unverified, csvExcluded } = trustedEntries(entries)
  const bounds = rangeBounds(range, today)
  const graded = gradedTrades(trusted).map(point)
  const ranged = bounds.from || bounds.to
  const inRange = graded.filter((p) => !ranged || (p.date && (!bounds.from || p.date >= bounds.from) && (!bounds.to || p.date <= bounds.to)))
  const pts = inRange.slice().sort(chrono)
  let cum = 0
  const equity = pts.filter((p) => p.pnl != null).map((p) => { cum += toCents(p.pnl); return { date: p.date, cum: cum / 100, gross: p.gross } })
  return {
    bounds,
    scope: {
      graded: graded.length, inRange: pts.length, undatedOut: ranged ? graded.filter((p) => !p.date).length : 0,
      pending: trusted.length - gradedTrades(trusted).length,
      unverified: gradedTrades(unverified).length, csvExcluded: csvAwaiting(csvExcluded, entries).length,
      mix: sourceMix(pts.map((p) => p.entry)),
    },
    r: rBlock(pts), usd: usdBlock(pts), streaks: streaks(pts), equity, rHistogram: rHistogram(pts),
    byWeekday: groupRows(pts, (p) => p.weekday, (k) => WEEKDAYS[k], [1, 2, 3, 4, 5, 0, 6]),
    byInstrument: groupRows(pts, (p) => p.root || 'unknown', (k) => (k === 'unknown' ? 'Not recorded' : k)),
    byDirection: groupRows(pts, (p) => p.dir || 'unknown', (k) => (k === 'long' ? 'Long' : k === 'short' ? 'Short' : 'Not recorded'), ['long', 'short', 'unknown']),
    minSample: MIN_SAMPLE,
  }
}
