// SYNTHETIC Performance-CSV builder for the V1.1 performance analytics tests. Every fill id, price and time is
// invented; the owner's real export is never used. Rows are written in the exact Tradovate Performance format, then
// imported through the accepted parser + FIFO reconstruction (nothing here builds a trip by hand).
import { HEADER, importText } from './fixtures.js'
import { emptyState } from '../../../review/store.js'
import { deriveLab } from '../../../review/index.js'

const PV = { ES: 50, MES: 5 }
const money = (v) => (v < 0 ? `$(${Math.abs(v).toFixed(2)})` : `$${v.toFixed(2)}`)
const rootOf = (sym) => (sym.startsWith('MES') ? 'MES' : 'ES')

// A builder that hands out increasing fill ids. trade({ day: 'MM/DD/YYYY', entry: 'HH:MM:SS', exit, dir, qty, px, out, sym })
// -> one CSV row (one matched lot). For multi-row shapes use lot() directly with explicit fill ids.
export function builder(start = 910000000000) {
  let id = start
  const next = () => String(id++)
  const lot = ({ sym = 'ESH6', buyId, sellId, qty = 1, buyPx, sellPx, buyTs, sellTs }) => {
    const pnl = (sellPx - buyPx) * qty * PV[rootOf(sym)]
    return [sym, '-2', '0', '0.25', buyId, sellId, qty, buyPx.toFixed(2), sellPx.toFixed(2), money(pnl), buyTs, sellTs, '1min 0sec'].join(',')
  }
  const trade = ({ day = '03/03/2026', exitDay, entry = '10:00:00', exit = '10:05:00', dir = 'long', qty = 1, px = 5000, out = 5001, sym = 'ESH6' }) => {
    const a = next(), b = next()
    const inTs = `${day} ${entry}`, outTs = `${exitDay || day} ${exit}`
    return dir === 'long'
      ? lot({ sym, buyId: a, sellId: b, qty, buyPx: px, sellPx: out, buyTs: inTs, sellTs: outTs })
      : lot({ sym, buyId: b, sellId: a, qty, buyPx: out, sellPx: px, buyTs: outTs, sellTs: inTs })
  }
  return { next, lot, trade }
}

export const csvOf = (rows) => [HEADER, ...rows].join('\n') + '\n'

// rows -> { state, lab } through the real import path
export function labOf(rows, opts = {}, state = emptyState()) {
  const s = importText(state, csvOf(rows), opts).state
  return { state: s, lab: deriveLab(s) }
}

export const WEEKDAYS_MAR = ['03/02/2026', '03/03/2026', '03/04/2026', '03/05/2026', '03/06/2026', '03/09/2026', '03/10/2026', '03/11/2026', '03/12/2026', '03/13/2026', '03/16/2026', '03/17/2026', '03/18/2026', '03/19/2026', '03/20/2026', '03/23/2026', '03/24/2026', '03/25/2026', '03/26/2026', '03/27/2026', '03/30/2026', '03/31/2026']

// n trades spread round-robin over `days` distinct weekdays (March 2026), entered in the hour of `hour` (ET): the
// k-th trade of a day enters at HH:(startMin + 2k):00 and exits 30 s later, so positions never overlap. A winner
// makes +2 points per contract, a loser −1 (for either direction).
export function spread({ b, n, days, hour = 10, startMin = 0, dir = 'long', win = (i) => i % 2 === 0, sym = 'ESH6', qty = 1, dayList = WEEKDAYS_MAR }) {
  const rows = []
  const pad = (x) => String(x).padStart(2, '0')
  for (let i = 0; i < n; i++) {
    const day = dayList[i % days]
    const m = startMin + 2 * Math.floor(i / days)
    if (m > 58) throw new Error('spread: too many trades per day for one hour')
    const w = win(i)
    const out = dir === 'long' ? (w ? 5002 : 4999) : (w ? 4998 : 5001)
    rows.push(b.trade({ day, entry: `${pad(hour)}:${pad(m)}:00`, exit: `${pad(hour)}:${pad(m)}:30`, dir, qty, px: 5000, out, sym }))
  }
  return rows
}
