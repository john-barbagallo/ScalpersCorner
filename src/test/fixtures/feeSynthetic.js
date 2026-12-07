// Commission calibration SYNTHETIC fixtures (test-only). Every id, price, date, account name and fee is invented; no figure
// comes from a real statement. feeRow writes one Performance CSV row (a matched lot) in the exact Tradovate format.
const HEADER = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration'
import { POINT_VALUES as POINT } from '../../instruments/registry.js' // every curated root (V3.2: mixed-contract days)
const money = (c) => (c < 0 ? `$(${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
const stamp = (day, hhmmss) => { const [y, m, d] = day.split('-'); return `${m}/${d}/${y} ${hhmmss}` }
export const rootOf = (sym) => sym.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '')

// day / day2: the buy's and sell's calendar dates (ET). at / out: 'HH:MM:SS' of the buy and of the sell.
export function feeRow({ sym = 'ESM6', buy, sell, qty = 1, bp, sp, day, day2 = day, at, out }) {
  const pnl = Math.round((sp - bp) * POINT[rootOf(sym)] * qty * 100)
  return [sym, -2, 0, 0.25, buy, sell, qty, bp.toFixed(2), sp.toFixed(2), money(pnl), stamp(day, at), stamp(day2, out), '60sec'].join(',')
}
export const feeCsv = (rows) => `${HEADER}\n${rows.join('\n')}\n`

// a simple long round trip: one buy fill, one sell fill, qty contracts, pts points of gross per contract
let seq = 910000000000
export const nextId = () => String(seq++)
export function longTrip({ sym = 'ESM6', qty = 1, pts = 1, day, at = '10:00:00', out = '10:01:00', px = 5000 }) {
  return feeRow({ sym, buy: nextId(), sell: nextId(), qty, bp: px, sp: px + pts, day, at, out })
}
