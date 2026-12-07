// S7 Trade Ideas case studies — SYNTHETIC. Shaped like a busy review day (several same-direction attempts close
// together, a fast double loss, two winners that may or may not share a thesis, a trade whose reason is forgotten)
// with INVENTED prices, fill ids (9700000000xx), dates and accounts. No private record is used or referenced.
import { row, toCsv } from './fixtures.js'

export const DAY = '10/14/2026' // a Wednesday, inside the market calendar
export const ACCOUNT = 'Sim S7'

// One round trip as a Performance row. dir 'long' buys at t0 and sells at t1; 'short' sells at t0 and buys at t1.
// ES: $50 per point. Prices are invented around 6000.
let nextId = 970000000001
export function trip({ dir, entry, exit, t0, t1, qty = 1, sym = 'ESZ6', pv = 50 }) {
  const a = String(nextId++), b = String(nextId++)
  const [bp, sp, bt, st] = dir === 'long' ? [entry, exit, t0, t1] : [exit, entry, t1, t0]
  const cents = Math.round((sp - bp) * qty * pv * 100)
  const pnl = cents < 0 ? `$(${(-cents / 100).toFixed(2)})` : `$${(cents / 100).toFixed(2)}`
  return row({ sym, buy: dir === 'long' ? a : b, sell: dir === 'long' ? b : a, qty, bp: bp.toFixed(2), sp: sp.toFixed(2), pnl, bt: `${DAY} ${bt}`, st: `${DAY} ${st}`, dur: '' })
}

export function s7Rows() {
  nextId = 970000000001
  return {
    // Case A: four long attempts within ~35 minutes — lose, lose, win, lose (net positive)
    A: [
      trip({ dir: 'long', entry: 6000.0, exit: 5998.5, t0: '10:05:00', t1: '10:07:00' }), // -75.00
      trip({ dir: 'long', entry: 5998.0, exit: 5997.0, t0: '10:09:30', t1: '10:12:00' }), // -50.00
      trip({ dir: 'long', entry: 5997.5, exit: 6004.0, t0: '10:15:00', t1: '10:31:00' }), // +325.00
      trip({ dir: 'long', entry: 6004.5, exit: 6003.5, t0: '10:36:00', t1: '10:40:00' }), // -50.00
    ],
    // Case B: two losing shorts, the second entered 8 seconds after the first exit
    B: [
      trip({ dir: 'short', entry: 6010.0, exit: 6011.5, t0: '11:00:00', t1: '11:02:00' }), // -75.00
      trip({ dir: 'short', entry: 6011.25, exit: 6012.5, t0: '11:02:08', t1: '11:03:00' }), // -62.50
    ],
    // Case C: two winning longs 20 minutes apart — one thesis or two? Only the owner can say.
    C: [
      trip({ dir: 'long', entry: 6005.0, exit: 6008.0, t0: '13:10:00', t1: '13:20:00' }), // +150.00
      trip({ dir: 'long', entry: 6007.0, exit: 6009.0, t0: '13:40:00', t1: '13:50:00' }), // +100.00
    ],
    // Case D: a short whose reason is not remembered
    D: [trip({ dir: 'short', entry: 6012.0, exit: 6010.0, t0: '14:20:00', t1: '14:25:00' })], // +100.00
    // the same minute on another contract (MES) — never groupable with ES
    MES: [trip({ dir: 'long', entry: 6000.0, exit: 6001.0, t0: '10:20:00', t1: '10:22:00', sym: 'MESZ6', pv: 5 })], // +5.00
  }
}

export const s7Csv = () => { const r = s7Rows(); return toCsv([...r.A, ...r.B, ...r.C, ...r.D, ...r.MES]) }
// a second account trading the same minutes (its own fill ids) — never groupable with Sim S7
export const otherAccountCsv = () => { nextId = 970000000901; return toCsv([trip({ dir: 'long', entry: 6000.0, exit: 6001.0, t0: '10:06:00', t1: '10:08:00' })]) }
