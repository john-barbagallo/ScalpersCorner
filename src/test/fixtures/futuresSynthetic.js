// Universal futures SYNTHETIC fixtures (test-only). Every id, price, date and account name is invented. One Performance
// CSV row (a matched lot) in the exact Tradovate column format, for ANY registry root, with the price written to the
// root's own tick decimals and the pnl worked out independently here (price difference x qty x the OFFICIAL point value
// typed below — deliberately NOT read from the registry, so a wrong registry figure fails the tests).
export const HEADER = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration'

// CME Group contract specifications (docs/cockpit2/FUTURES_INSTRUMENTS.md), typed independently of src/instruments.
export const OFFICIAL = Object.freeze({
  ES: { pv: 50, tick: 0.25, tickUsd: 12.5 }, MES: { pv: 5, tick: 0.25, tickUsd: 1.25 },
  NQ: { pv: 20, tick: 0.25, tickUsd: 5 }, MNQ: { pv: 2, tick: 0.25, tickUsd: 0.5 },
  YM: { pv: 5, tick: 1, tickUsd: 5 }, MYM: { pv: 0.5, tick: 1, tickUsd: 0.5 },
  RTY: { pv: 50, tick: 0.1, tickUsd: 5 }, M2K: { pv: 5, tick: 0.1, tickUsd: 0.5 },
  GC: { pv: 100, tick: 0.1, tickUsd: 10 }, MGC: { pv: 10, tick: 0.1, tickUsd: 1 },
  SI: { pv: 5000, tick: 0.005, tickUsd: 25 }, SIL: { pv: 1000, tick: 0.005, tickUsd: 5 },
  CL: { pv: 1000, tick: 0.01, tickUsd: 10 }, MCL: { pv: 100, tick: 0.01, tickUsd: 1 },
  NG: { pv: 10000, tick: 0.001, tickUsd: 10 }, MNG: { pv: 1000, tick: 0.001, tickUsd: 1 },
})
// a typical price level per root (synthetic) and a contract month the exchange lists for it
export const LEVEL = Object.freeze({ ES: 6000, MES: 6000, NQ: 21000, MNQ: 21000, YM: 44000, MYM: 44000, RTY: 2300, M2K: 2300, GC: 2650, MGC: 2650, SI: 31.5, SIL: 31.5, CL: 71.2, MCL: 71.2, NG: 3.45, MNG: 3.45 })
export const CONTRACT = Object.freeze({ ES: 'ESZ6', MES: 'MESZ6', NQ: 'NQZ6', MNQ: 'MNQZ6', YM: 'YMZ6', MYM: 'MYMZ6', RTY: 'RTYZ6', M2K: 'M2KZ6', GC: 'GCZ6', MGC: 'MGCZ6', SI: 'SIZ6', SIL: 'SILZ6', CL: 'CLF7', MCL: 'MCLF7', NG: 'NGF7', MNG: 'MNGF7' })

const dec = (tick) => (String(tick).split('.')[1] || '').length
const money = (c) => (c < 0 ? `$(${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
const stamp = (day, hhmmss) => { const [y, m, d] = day.split('-'); return `${m}/${d}/${y} ${hhmmss}` }
export const rootOfSym = (sym) => sym.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '')

// exact cents of (sell - buy) x qty x point value, done in integer ticks (no float drift)
export function grossCentsOf(root, bp, sp, qty) {
  const o = OFFICIAL[root]
  const ticks = Math.round(sp / o.tick) - Math.round(bp / o.tick)
  return Math.round(ticks * o.tickUsd * 100) * qty
}

// tickSize: override the _tickSize column (to test a wrong one); pnl: override the file's pnl (to test reconciliation)
export function futRow({ sym, buy, sell, qty = 1, bp, sp, day, day2 = day, at, out, tickSize, pnl }) {
  const root = rootOfSym(sym)
  const o = OFFICIAL[root] || { tick: 0.25 }
  const d = Math.max(2, dec(o.tick))
  const p = pnl != null ? pnl : grossCentsOf(root, bp, sp, qty)
  const sec = (t) => { const [h, m, x] = t.split(':').map(Number); return h * 3600 + m * 60 + x }
  const dur = Math.abs((Date.parse(day2) / 1000 + sec(out)) - (Date.parse(day) / 1000 + sec(at)))
  const durText = `${dur >= 60 ? `${Math.floor(dur / 60)}min ` : ''}${dur % 60}sec`
  return [sym, -2, 0, tickSize != null ? tickSize : o.tick, buy, sell, qty, bp.toFixed(d), sp.toFixed(d), money(p), stamp(day, at), stamp(day2, out), durText].join(',')
}
export const futCsv = (rows) => `${HEADER}\n${rows.join('\n')}\n`

let seq = 920000000000
export const nextFillId = () => String(seq++)
