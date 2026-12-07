// The SAME invented trading activity written in two authentic formats: NinjaTrader Executions (one row per fill, with
// execution ids, Position and per-fill Commission) and Tradovate Performance (one row per FIFO-matched lot). Every id,
// price, time and commission is INVENTED; nothing is derived from a trader's file.
//
// Each instrument trades a scale-in long with a partial exit (buy 1, buy 2, sell 2, sell 1) and a short (sell 1, buy 1).
// Days straddle the US daylight-saving change (2026-03-08): a Friday before (EST, UTC-5) and the Monday after (EDT, UTC-4),
// plus a Sunday-evening Globex open on the change day itself.
import { OFFICIAL, grossCentsOf } from './futuresSynthetic.js'

// NinjaTrader instrument names ("NQ 06-26") and the matching Tradovate symbols
const NT_NAME = { ES: 'ES 06-26', MES: 'MES 06-26', NQ: 'NQ 06-26', MNQ: 'MNQ 06-26', GC: 'GC 06-26', MGC: 'MGC 06-26', CL: 'CL 05-26', MCL: 'MCL 05-26' }
const TV_SYM = { ES: 'ESM6', MES: 'MESM6', NQ: 'NQM6', MNQ: 'MNQM6', GC: 'GCM6', MGC: 'MGCM6', CL: 'CLK6', MCL: 'MCLK6' }
// invented per-contract-per-side commissions (cents) — different per instrument on purpose
export const COMMISSION_CENTS = Object.freeze({ ES: 225, MES: 62, NQ: 225, MNQ: 62, GC: 240, MGC: 80, CL: 240, MCL: 80 })
const LEVEL = { ES: 5800, MES: 5800, NQ: 20500, MNQ: 20500, GC: 2900, MGC: 2900, CL: 68.5, MCL: 68.5 }
export const ROOTS = Object.freeze(Object.keys(NT_NAME))

// day: 'YYYY-MM-DD' (New York wall clock), minutes after midnight
const DAYS = ['2026-03-06', '2026-03-09'] // before and after the 2026-03-08 DST change
const ntTime = (day, min) => { const [y, m, d] = day.split('-').map(Number); const h = Math.floor(min / 60), mi = min % 60; const h12 = ((h + 11) % 12) + 1; return `${m}/${d}/${y} ${h12}:${String(mi).padStart(2, '0')}:00 ${h < 12 ? 'AM' : 'PM'}` }
const tvTime = (day, min) => { const [y, m, d] = day.split('-'); return `${m}/${d}/${y} ${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00` }

// -> [{ root, day, fills: [{ side, qty, price, min }] }] per instrument and day
function plan() {
  const out = []
  let slot = 0
  for (const day of DAYS) {
    for (const root of ROOTS) {
      const t = OFFICIAL[root].tick
      const p = (k) => Number((LEVEL[root] + k * t).toFixed(4))
      const base = 9 * 60 + 35 + (slot++ % 40) * 5 // a distinct 5-minute slot per instrument
      out.push({ root, day, fills: [
        { side: 'Buy', qty: 1, price: p(0), min: base }, { side: 'Buy', qty: 2, price: p(-2), min: base + 1 },
        { side: 'Sell', qty: 2, price: p(6), min: base + 2 }, { side: 'Sell', qty: 1, price: p(-3), min: base + 3 },
      ] })
      out.push({ root, day, fills: [{ side: 'Sell', qty: 1, price: p(10), min: base + 4 }, { side: 'Buy', qty: 1, price: p(4), min: base + 4 }] })
    }
  }
  // the Sunday-evening open on the DST change day (18:05 EDT), oil only
  out.push({ root: 'MCL', day: '2026-03-08', fills: [{ side: 'Buy', qty: 1, price: 68.4, min: 18 * 60 + 5 }, { side: 'Sell', qty: 1, price: 68.47, min: 18 * 60 + 9 }] })
  return out
}

let idSeq = 0
// NinjaTrader Executions CSV (newest first, as the grid is often sorted). account: NinjaTrader's account column.
export function ntExecutionsCsv({ account = 'SynthAcct1' } = {}) {
  idSeq = 0
  const rows = []
  for (const tr of plan()) {
    let pos = 0
    for (const f of tr.fills) {
      const before = pos
      pos += f.side === 'Buy' ? f.qty : -f.qty
      const n = ++idSeq
      // same-minute fills (the short's exit) get a later second so the order is never ambiguous
      const sec = tr.fills.filter((x) => x.min === f.min).indexOf(f)
      const time = ntTime(tr.day, f.min).replace(':00 ', `:${String(sec * 30).padStart(2, '0')} `)
      const position = pos === 0 ? '-' : `${Math.abs(pos)} ${pos > 0 ? 'L' : 'S'}`
      const ex = Math.abs(pos) > Math.abs(before) ? 'Entry' : 'Exit'
      const comm = (COMMISSION_CENTS[tr.root] * f.qty / 100).toFixed(2)
      rows.push({ key: `${tr.day} ${String(f.min).padStart(5, '0')} ${sec}`, line: [NT_NAME[tr.root], f.side, f.qty, f.price, time, `e${n.toString(16).padStart(31, "0")}`, ex, position, `o${n.toString(16).padStart(31, "0")}`, ex, `$${comm}`, 1, account, 'Synth Connection', ''].join(',') })
    }
  }
  rows.sort((a, b) => (a.key < b.key ? 1 : -1))
  return 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,\n' + rows.map((r) => r.line).join('\n') + '\n'
}

// The same activity as Tradovate's Performance CSV: FIFO-matched lots, gross pnl per lot.
export function tradovateCsv() {
  let fid = 930000000000
  const lines = []
  const money = (c) => (c < 0 ? `$(${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
  const d = (root) => Math.max(2, (String(OFFICIAL[root].tick).split('.')[1] || '').length)
  for (const tr of plan()) {
    // FIFO: queue of open fills (each with its own id), paired against closing fills
    const open = []
    for (const f of tr.fills) {
      const id = String(fid++)
      const sec = tr.fills.filter((x) => x.min === f.min).indexOf(f)
      const at = tvTime(tr.day, f.min).replace(/:00$/, `:${String(sec * 30).padStart(2, '0')}`)
      const dir = open.length ? open[0].side : null
      if (!dir || dir === f.side) { open.push({ ...f, id, at, left: f.qty }); continue }
      let q = f.qty
      while (q > 0) {
        const o = open[0]
        const n = Math.min(q, o.left)
        const [buy, sell] = o.side === 'Buy' ? [o, { ...f, id, at }] : [{ ...f, id, at }, o]
        const g = grossCentsOf(tr.root, buy.price, sell.price, n)
        const [t1, t2] = [o.at, at]
        lines.push([TV_SYM[tr.root], -2, 0, OFFICIAL[tr.root].tick, buy.id, sell.id, n, buy.price.toFixed(d(tr.root)), sell.price.toFixed(d(tr.root)), money(g), buy === o ? t1 : t2, sell === o ? t1 : t2, '1min 0sec'].join(','))
        o.left -= n; q -= n
        if (!o.left) open.shift()
      }
    }
  }
  return 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration\n' + lines.join('\n') + '\n'
}

// independent totals: gross per root (cents) and the commissions the NinjaTrader file states
export function expectedTotals() {
  const gross = {}, comm = {}
  for (const tr of plan()) {
    let cash = 0
    for (const f of tr.fills) {
      const ticks = Math.round(f.price / OFFICIAL[tr.root].tick)
      cash += (f.side === 'Sell' ? 1 : -1) * ticks * f.qty
      comm[tr.root] = (comm[tr.root] || 0) + COMMISSION_CENTS[tr.root] * f.qty
    }
    gross[tr.root] = (gross[tr.root] || 0) + Math.round(cash * OFFICIAL[tr.root].tickUsd * 100)
  }
  return { gross, comm }
}
