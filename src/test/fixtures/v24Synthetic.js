// V2.4 SYNTHETIC fixtures (test-only): small deterministic Tradovate Performance CSVs for the Trading Intelligence Lab.
// Nothing real. One row per round trip (qty 1 unless set), Tradovate's export shape (see v20Synthetic.js).
import { tradingDays } from './v20Synthetic.js'

const HEADER = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration'
const pad = (n) => String(n).padStart(2, '0')
const money = (c) => (c < 0 ? `$(${(Math.abs(c) / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
const stamp = (day, min) => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)} ${pad(Math.floor(min / 60))}:${pad(min % 60)}:00`
const POINT = { ES: 50, MES: 5 }

// trips: [{ day (calendar date of the fills), atMin (ET minutes), hold (min), dir, pts, qty?, symbol? }]
export function csvOf(trips, firstId = 700000000000) {
  let id = firstId
  const rows = trips.map((t) => {
    const symbol = t.symbol || 'ESZ6'
    const pv = POINT[symbol.startsWith('MES') ? 'MES' : 'ES']
    const qty = t.qty || 1
    const long = t.dir !== 'short'
    const entry = 6000, exit = entry + (long ? t.pts : -t.pts)
    const buyPx = long ? entry : exit, sellPx = long ? exit : entry
    const hold = t.hold || 2
    const buyAt = long ? stamp(t.day, t.atMin) : stamp(t.day, t.atMin + hold), sellAt = long ? stamp(t.day, t.atMin + hold) : stamp(t.day, t.atMin)
    const pnl = Math.round((sellPx - buyPx) * pv * qty * 100)
    const a = id, b = id + 1
    id += 2
    return [symbol, -2, 0, 0.25, long ? a : b, long ? b : a, qty, buyPx.toFixed(2), sellPx.toFixed(2), money(pnl), buyAt, sellAt, `${hold * 60}sec`].join(',')
  })
  return [HEADER, ...rows].join('\n') + '\n'
}

export { tradingDays }
// 14 regular trading days in late October / early November 2026 (crosses the 2026-11-01 DST change)
export const V24_DAYS = Object.freeze(tradingDays('2026-10-19', '2026-11-05'))
