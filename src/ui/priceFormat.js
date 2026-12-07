// Review Desk V3 — ONE instrument-aware DISPLAY formatter for prices (presentation only: it never rounds a stored figure,
// a calculation or a comparison; every caller keeps the number it was given).
//
//  fmtFillPrice(symbol, p)  an execution / fill price: the contract's own tick precision from the instrument registry
//                           (ES 6,000.25 · RTY / GC 2,050.1 · YM 44,012 · SI 31.255 · NG 3.125). A fill is on the tick
//                           grid; a float artefact (6000.2500000001) never shows.
//  fmtAvgPrice(symbol, p)   a weighted AVERAGE price: it may legitimately lie between ticks, so it is never forced onto
//                           the grid — up to 2 more decimals than the tick (bounded), trailing zeros trimmed down to the
//                           tick precision (ES 6,000.6667 · 6,000.50 · GC 2,050.133 · NG 3.12567).
//  An unsupported or unreadable symbol: 2 to 4 decimals (nothing is guessed about its tick). Missing -> '—'.
//  Negative prices (a valid quote for some markets) keep their sign as a true minus; -0 reads 0.
import { INSTRUMENTS, isSupportedRoot, rootOfContract, rootOfInstrument } from '../instruments/registry.js'

const MISSING = '—'
const decimalsOf = (x) => { const s = String(x); const e = /e-(\d+)$/.exec(s); return e ? Number(e[1]) : (s.split('.')[1] || '').length }

// the supported root a symbol names: a contract ("MESZ26", "ESM6"), a root ("NQ") or a Journal instrument ("MES 12-26")
export function rootForPrice(symbol) {
  if (symbol == null) return null
  const s = String(symbol).trim().toUpperCase()
  if (isSupportedRoot(s)) return s
  return rootOfContract(s) || rootOfInstrument(s)
}

// the tick's decimals for a symbol (null when the symbol names no supported contract)
export function tickDecimals(symbol) {
  const r = rootForPrice(symbol)
  return r ? decimalsOf(INSTRUMENTS[r].tick) : null
}

function render(v, minD, maxD) {
  if (typeof v !== 'number' && typeof v !== 'string') return MISSING
  const n = Number(v)
  if (v === '' || !Number.isFinite(n)) return MISSING
  // round once at the widest shown precision, then trim (6000.249999999 -> 6000.25, never 6000.24)
  const fixed = Number(n.toFixed(maxD))
  const abs = Math.abs(fixed)
  const text = abs.toLocaleString('en-US', { minimumFractionDigits: minD, maximumFractionDigits: maxD })
  return fixed < 0 && Number(text.replace(/,/g, '')) !== 0 ? `−${text}` : text
}

export function fmtFillPrice(symbol, p) {
  const d = tickDecimals(symbol)
  return d == null ? render(p, 2, 4) : render(p, d, d)
}

export const AVG_EXTRA_DECIMALS = 2
export const AVG_MAX_DECIMALS = 6
export function fmtAvgPrice(symbol, p) {
  const d = tickDecimals(symbol)
  if (d == null) return render(p, 2, 4)
  return render(p, d, Math.min(AVG_MAX_DECIMALS, d + AVG_EXTRA_DECIMALS))
}

// "6,000.6667 → 6,004.6667" — an average entry and exit
export const fmtAvgPair = (symbol, a, b) => `${fmtAvgPrice(symbol, a)} → ${fmtAvgPrice(symbol, b)}`
