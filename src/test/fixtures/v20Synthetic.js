// V2.0 SYNTHETIC fixtures (test-only): a realistic-sized history for the dashboard — nothing real. Deterministic (seeded),
// generated at import. Shapes: ~120 trading days of ES for one label split across three overlapping exports with a
// two-week stretch of no rows (a missing export OR no trades — the product never decides), a second label on MES for
// about 30 days, one evening trade (after 18:00 ET: it belongs to the NEXT trade date), a fee-covered stretch (typed day
// fees for January only), winners and losers of ordinary and occasional large size, a run of losses, a giveback day.
// Tradovate Performance CSV shape (one row per matched lot), as the parser expects it.
import { marketDay } from '../../session/marketCalendar.js'

const HEADER = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration'
const pad = (n) => String(n).padStart(2, '0')
const money = (c) => (c < 0 ? `$(${(Math.abs(c) / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
const stamp = (day, min) => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)} ${pad(Math.floor(min / 60))}:${pad(min % 60)}:00`
const addDays = (iso, n) => { const d = new Date(Date.parse(iso + 'T00:00:00Z')); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

// mulberry32: a tiny deterministic PRNG (test fixtures only)
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

// trade dates (regular sessions) from `from` to `to`, skipping the gap
export function tradingDays(from, to, skip = []) {
  const out = []
  for (let d = from; d <= to; d = addDays(d, 1)) if (marketDay(d).status === 'open' && !skip.some(([a, b]) => d >= a && d <= b)) out.push(d)
  return out
}

// one round trip -> one CSV row. { day (calendar date of the fills), atMin (ET minutes), dir, qty, pts, symbol, pointValue }
function row(id, t) {
  const long = t.dir === 'long'
  const entry = 5000 + Math.round(t.px * 4) / 4
  const exit = entry + (long ? t.pts : -t.pts)
  const buyPx = long ? entry : exit, sellPx = long ? exit : entry
  const inMin = t.atMin, outMin = t.atMin + t.hold
  const buyAt = long ? stamp(t.day, inMin) : stamp(t.day, outMin), sellAt = long ? stamp(t.day, outMin) : stamp(t.day, inMin)
  const pnl = Math.round((sellPx - buyPx) * t.pointValue * t.qty * 100)
  const entryId = id, exitId = id + 1
  return { text: [t.symbol, -2, 0, 0.25, long ? entryId : exitId, long ? exitId : entryId, t.qty, buyPx.toFixed(2), sellPx.toFixed(2), money(pnl), buyAt, sellAt, `${t.hold * 60}sec`].join(','), pnl }
}

// a session's trips: n trips between 09:35 and 11:40 ET (spaced, never overlapping), with the day's shape
function session(r, day, { n, symbol, pointValue, qtyMax, bias }) {
  const trips = []
  let min = 9 * 60 + 35 + Math.floor(r() * 10)
  for (let i = 0; i < n; i++) {
    const hold = 1 + Math.floor(r() * 4)
    const win = r() < 0.52 + bias
    const big = r() < 0.08
    const pts = (big ? 6 + Math.floor(r() * 12) : 0.5 + Math.floor(r() * 6) * 0.5) * (win ? 1 : -1)
    trips.push({ day, atMin: min, hold, dir: r() < 0.6 ? 'long' : 'short', qty: 1 + Math.floor(r() * qtyMax), pts, px: r() * 40, symbol, pointValue })
    min += hold + 3 + Math.floor(r() * 18)
    if (min > 15 * 60 + 30) break
  }
  return trips
}

function build(seed, days, opts, firstId) {
  const r = rng(seed)
  const all = []
  for (const day of days) all.push(...session(r, day, { ...opts, n: opts.nMin + Math.floor(r() * (opts.nMax - opts.nMin + 1)) }))
  return all
}

// ---- label 1: ES, 2026-01-05 … 2026-06-19 with no rows 2026-03-16 … 2026-03-27 ----
export const V20_GAP = Object.freeze(['2026-03-16', '2026-03-27'])
export const V20_DAYS_1 = Object.freeze(tradingDays('2026-01-05', '2026-06-19', [V20_GAP]))
const ES = { symbol: 'ESM6', pointValue: 50, qtyMax: 2, nMin: 4, nMax: 9, bias: 0 }
const trips1 = build(20261105, V20_DAYS_1, ES, 910000000000)
// a run of five losses on 2026-02-10 and a giveback day on 2026-05-12 (shapes the owner reported, synthetic values)
for (const t of trips1.filter((t) => t.day === '2026-02-10').slice(0, 5)) t.pts = -Math.abs(t.pts) || -1
const gb = trips1.filter((t) => t.day === '2026-05-12')
gb.forEach((t, i) => { t.pts = i === 1 ? 16 : i === 0 ? -1.5 : -(4 + i) })
// one evening trade on Monday 2026-04-13 at 18:30 ET: its trade date is Tuesday 2026-04-14
trips1.push({ day: '2026-04-13', atMin: 18 * 60 + 30, hold: 2, dir: 'long', qty: 1, pts: 1.25, px: 10, symbol: 'ESM6', pointValue: 50 })
trips1.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.atMin - b.atMin))

// ---- label 2: MES, 2026-05-04 … 2026-06-12 ----
export const V20_DAYS_2 = Object.freeze(tradingDays('2026-05-04', '2026-06-12'))
const MES = { symbol: 'MESM6', pointValue: 5, qtyMax: 5, nMin: 3, nMax: 7, bias: -0.04 }
const trips2 = build(20261106, V20_DAYS_2, MES, 920000000000)

function csvOf(trips, firstId) {
  let id = firstId
  const rows = []
  let gross = 0
  for (const t of trips) { const x = row(id, t); id += 2; rows.push(x.text); gross += x.pnl }
  return { text: HEADER + '\n' + rows.join('\n') + '\n', gross, rows: rows.length }
}
const span = (trips, a, b) => trips.filter((t) => t.day >= a && t.day <= b)
// three overlapping exports for label 1 (the overlap days are imported once) and one for label 2
const f1 = csvOf(span(trips1, '2026-01-05', '2026-02-27'), 910000000000)
const f2 = csvOf(span(trips1, '2026-02-27', '2026-04-30'), 910000000000 + 2 * span(trips1, '2026-01-05', '2026-02-26').length)
const f3 = csvOf(span(trips1, '2026-04-30', '2026-06-19'), 910000000000 + 2 * span(trips1, '2026-01-05', '2026-04-29').length)
const whole1 = csvOf(trips1, 910000000000)
const f4 = csvOf(trips2, 920000000000)

export const V20_FILES = Object.freeze([
  [f1.text, 'es-jan-feb.csv', 'Sim Eval 1'], [f2.text, 'es-feb-apr.csv', 'Sim Eval 1'], [f3.text, 'es-apr-jun.csv', 'Sim Eval 1'],
  [f4.text, 'mes-may-jun.csv', 'Sim Eval 2'],
])
// independent totals (sum of the row P&L as written) for reconciliation
export const V20_TOTALS = Object.freeze({ 'Sim Eval 1': { grossCents: whole1.gross, rows: whole1.rows, days: V20_DAYS_1.length + 0 }, 'Sim Eval 2': { grossCents: f4.gross, rows: f4.rows, days: V20_DAYS_2.length } })
// typed day fees for January only (label 1): a flat synthetic figure per day
export const V20_DAY_FEES = Object.freeze(Object.fromEntries(V20_DAYS_1.filter((d) => d < '2026-02-01').map((d) => [d, 1800])))
export const V20_EVENING = Object.freeze({ fillsOn: '2026-04-13', tradeDate: '2026-04-14' })
export const V20_LOSS_RUN_DAY = '2026-02-10'
export const V20_GIVEBACK_DAY = '2026-05-12'
