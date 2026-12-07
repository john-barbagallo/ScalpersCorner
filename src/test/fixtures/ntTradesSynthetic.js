// A NinjaTrader 8 "Trade Performance > Trades" export, INVENTED: the header line, column order, trailing comma, money and
// time notation copy the authentic format documented in docs/cockpit2/V2_3_IMPORT_RESEARCH.md (see
// src/import/fixtures/README.md). Every account, price, time and figure is made up. Never derived from a trader's file.
import { POINT_VALUES } from '../../instruments/registry.js'

const HEAD_NEW = 'Trade number,Instrument,Account,Strategy,Market pos.,Qty,Entry price,Exit price,Entry time,Exit time,Entry name,Exit name,Profit,Cum. net profit,Commission,Clearing Fee,Exchange Fee,IP Fee,NFA Fee,MAE,MFE,ETD,Bars,'
const HEAD_OLD = 'Trade number,Instrument,Account,Strategy,Market pos.,Qty,Entry price,Exit price,Entry time,Exit time,Entry name,Exit name,Profit,Cum. net profit,Commission,MAE,MFE,ETD,Bars,'

export const money = (c) => {
  const a = Math.abs(c)
  const s = `$${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`
  return c < 0 ? `(${s})` : s
}
const grossCents = (t) => {
  const root = t.inst.split(' ')[0]
  const pv = POINT_VALUES[root]
  if (pv == null) return null
  const move = t.pos === 'Long' ? Number(t.xp) - Number(t.ep) : Number(t.ep) - Number(t.xp)
  return Math.round(move * pv * 100) * (t.qty ?? 1)
}

// rows: [{ inst, pos, qty, ep, xp, et, xt, comm (cents), fee (cents, the Exchange Fee column), profit (cents, overrides) }]
// o: { account, fees (true: the newer layout with four fee columns), meaning: 'net' | 'gross', crlf, numberFrom }
export function ntTradesCsv(rows, o = {}) {
  const { account = 'SimSynthetic1', fees = true, meaning = 'net', crlf = false, numberFrom = 1 } = o
  let cum = 0
  const lines = [fees ? HEAD_NEW : HEAD_OLD]
  rows.forEach((t, i) => {
    const comm = t.comm ?? 124 * (t.qty ?? 1), fee = t.fee ?? 0
    const g = grossCents(t)
    const profit = t.profit ?? (meaning === 'gross' ? g : g - comm - fee)
    cum += profit
    const cells = [String(numberFrom + i), t.inst, t.account ?? account, '', t.pos, String(t.qty ?? 1), t.ep, t.xp, t.et, t.xt, 'Entry', 'Exit', money(profit), money(cum), money(comm)]
    if (fees) cells.push('$0.00', money(fee), '$0.00', '$0.00')
    cells.push('$1.25', '$22.50', '$3.74', '0')
    lines.push(cells.join(',') + ',')
  })
  return lines.join(crlf ? '\r\n' : '\n') + (crlf ? '\r\n' : '\n')
}

// The day the shared V2.3 fixtures describe (MES Dec 2026, Nov 2 2026): a scale-in split into two trades, a short, a loss.
export const DAY_A = Object.freeze([
  { inst: 'MES 12-26', pos: 'Long', qty: 1, ep: '6000', xp: '6004', et: '11/2/2026 10:00:00 AM', xt: '11/2/2026 10:05:00 AM', comm: 124 },
  { inst: 'MES 12-26', pos: 'Long', qty: 2, ep: '6001', xp: '6004', et: '11/2/2026 10:01:00 AM', xt: '11/2/2026 10:05:00 AM', comm: 248 },
  { inst: 'MES 12-26', pos: 'Short', qty: 1, ep: '6010', xp: '6008', et: '11/2/2026 11:00:00 AM', xt: '11/2/2026 11:02:00 AM', comm: 124 },
  { inst: 'MES 12-26', pos: 'Long', qty: 1, ep: '6012', xp: '6011', et: '11/2/2026 1:00:00 PM', xt: '11/2/2026 1:03:00 PM', comm: 124 },
])
// The next day: an NQ trade and an MES trade
export const DAY_B = Object.freeze([
  { inst: 'NQ 12-26', pos: 'Short', qty: 1, ep: '21000.25', xp: '20990', et: '11/3/2026 9:45:00 AM', xt: '11/3/2026 9:50:30 AM', comm: 258, fee: 0 },
  { inst: 'MES 12-26', pos: 'Long', qty: 1, ep: '6020', xp: '6018.5', et: '11/3/2026 10:30:00 AM', xt: '11/3/2026 10:31:00 AM', comm: 124 },
])
