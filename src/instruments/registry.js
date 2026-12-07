// THE INSTRUMENT REGISTRY — the one authoritative list of the futures contracts Scalpers Corner imports, saves and
// analyses (Universal Futures Import, Slice 1, 2026-11-17). PURE: no React, no network, no engine imports.
//
// Every figure below is the exchange's own contract specification (CME Group product pages, retrieved 2026-11-17 —
// sources and retrieval notes: docs/cockpit2/FUTURES_INSTRUMENTS.md). A root that is not listed here is REFUSED at
// import with a clear message: contract economics are never guessed.
//
//   pointValue  US dollars for a 1.00 move in the quoted price, per contract (the contract multiplier)
//   tick        the minimum OUTRIGHT price fluctuation, in price units
//   family      the underlying market: two roots of one family (ES / MES) quote the same price, so POINTS compare
//               across them; points of two families (ES vs NQ) never do
//   months      the contract-month codes the exchange lists for the product (display + contract naming only)
//
// This is NOT the scoring engine's config (src/engine/config.js stays frozen): nothing here reaches goNoGo, the
// gates or the size suggestion. Size suggestions exist for ES and MES only (engine config.sizing) — every other
// root says so (sizingSupported false). ES and MES figures here must equal the engine's (registry test).

const QUARTERLY = 'HMUZ'
const MONTHLY = 'FGHJKMNQUVXZ'

const spec = (root, o) => Object.freeze({ root, ...o, tickValueCents: Math.round(o.pointValue * o.tick * 100) })

export const INSTRUMENTS = Object.freeze({
  ES: spec('ES', { name: 'E-mini S&P 500', family: 'sp500', familyName: 'S&P 500', size: 'standard', exchange: 'CME', pointValue: 50, tick: 0.25, months: QUARTERLY }),
  MES: spec('MES', { name: 'Micro E-mini S&P 500', family: 'sp500', familyName: 'S&P 500', size: 'micro', exchange: 'CME', pointValue: 5, tick: 0.25, months: QUARTERLY }),
  NQ: spec('NQ', { name: 'E-mini Nasdaq-100', family: 'nasdaq100', familyName: 'Nasdaq-100', size: 'standard', exchange: 'CME', pointValue: 20, tick: 0.25, months: QUARTERLY }),
  MNQ: spec('MNQ', { name: 'Micro E-mini Nasdaq-100', family: 'nasdaq100', familyName: 'Nasdaq-100', size: 'micro', exchange: 'CME', pointValue: 2, tick: 0.25, months: QUARTERLY }),
  YM: spec('YM', { name: 'E-mini Dow ($5)', family: 'dow', familyName: 'Dow Jones', size: 'standard', exchange: 'CBOT', pointValue: 5, tick: 1, months: QUARTERLY }),
  MYM: spec('MYM', { name: 'Micro E-mini Dow', family: 'dow', familyName: 'Dow Jones', size: 'micro', exchange: 'CBOT', pointValue: 0.5, tick: 1, months: QUARTERLY }),
  RTY: spec('RTY', { name: 'E-mini Russell 2000', family: 'russell2000', familyName: 'Russell 2000', size: 'standard', exchange: 'CME', pointValue: 50, tick: 0.1, months: QUARTERLY }),
  M2K: spec('M2K', { name: 'Micro E-mini Russell 2000', family: 'russell2000', familyName: 'Russell 2000', size: 'micro', exchange: 'CME', pointValue: 5, tick: 0.1, months: QUARTERLY }),
  GC: spec('GC', { name: 'Gold (100 troy oz)', family: 'gold', familyName: 'Gold', size: 'standard', exchange: 'COMEX', pointValue: 100, tick: 0.1, months: MONTHLY }),
  MGC: spec('MGC', { name: 'Micro Gold (10 troy oz)', family: 'gold', familyName: 'Gold', size: 'micro', exchange: 'COMEX', pointValue: 10, tick: 0.1, months: MONTHLY }),
  SI: spec('SI', { name: 'Silver (5,000 troy oz)', family: 'silver', familyName: 'Silver', size: 'standard', exchange: 'COMEX', pointValue: 5000, tick: 0.005, months: MONTHLY }),
  SIL: spec('SIL', { name: 'Micro Silver (1,000 troy oz)', family: 'silver', familyName: 'Silver', size: 'micro', exchange: 'COMEX', pointValue: 1000, tick: 0.005, months: MONTHLY }),
  CL: spec('CL', { name: 'WTI Crude Oil (1,000 barrels)', family: 'wti', familyName: 'WTI crude oil', size: 'standard', exchange: 'NYMEX', pointValue: 1000, tick: 0.01, months: MONTHLY }),
  MCL: spec('MCL', { name: 'Micro WTI Crude Oil (100 barrels)', family: 'wti', familyName: 'WTI crude oil', size: 'micro', exchange: 'NYMEX', pointValue: 100, tick: 0.01, months: MONTHLY }),
  NG: spec('NG', { name: 'Henry Hub Natural Gas (10,000 MMBtu)', family: 'natgas', familyName: 'Natural gas', size: 'standard', exchange: 'NYMEX', pointValue: 10000, tick: 0.001, months: MONTHLY }),
  MNG: spec('MNG', { name: 'Micro Henry Hub Natural Gas (1,000 MMBtu)', family: 'natgas', familyName: 'Natural gas', size: 'micro', exchange: 'NYMEX', pointValue: 1000, tick: 0.001, months: MONTHLY }),
})

// Display order: the original two first (historical screens unchanged), then by market, standard before micro.
export const ROOTS = Object.freeze(['ES', 'MES', 'NQ', 'MNQ', 'YM', 'MYM', 'RTY', 'M2K', 'GC', 'MGC', 'SI', 'SIL', 'CL', 'MCL', 'NG', 'MNG'])

// The roots the size suggestion supports (engine config.sizing.pointValue). Anything else: "sizing unavailable".
export const SIZING_ROOTS = Object.freeze(['ES', 'MES'])

export const isSupportedRoot = (root) => typeof root === 'string' && Object.prototype.hasOwnProperty.call(INSTRUMENTS, root)
export const instrumentOf = (root) => (isSupportedRoot(root) ? INSTRUMENTS[root] : null)
export const sizingSupported = (root) => SIZING_ROOTS.includes(root)
export const familyOf = (root) => (isSupportedRoot(root) ? INSTRUMENTS[root].family : null)

// root -> $ per point / tick, as plain maps (the shapes the importers have always used)
export const POINT_VALUES = Object.freeze(Object.fromEntries(ROOTS.map((r) => [r, INSTRUMENTS[r].pointValue])))
export const TICK_SIZES = Object.freeze(Object.fromEntries(ROOTS.map((r) => [r, INSTRUMENTS[r].tick])))

// A contract symbol as the exchange / Tradovate writes it: ROOT + month code + 1-2 year digits ("MNQZ6", "M2KH27").
// -> { root, month, yearDigits } — root only when it is a SUPPORTED root; anything else -> null (never guessed).
const CONTRACT_RE = /^([A-Z0-9]+?)([FGHJKMNQUVXZ])(\d{1,2})$/
export function parseContract(symbol) {
  const m = CONTRACT_RE.exec(String(symbol ?? '').trim().toUpperCase())
  if (!m || !isSupportedRoot(m[1])) return null
  return { root: m[1], month: m[2], yearDigits: m[3] }
}
export const rootOfContract = (symbol) => (parseContract(symbol) || {}).root || null

// The ROOT of what a Journal record names, read the way the Journal always has (case-insensitive, from the start): a
// root not followed by a letter ("MES", "NQ 2 lots") or a root + month code + digit ("NQZ6", "ESH27 …"). Longest root
// first, so "MESZ6" is MES, never ES; "SILZ6" is SIL, never SI. null when no supported root is named (never guessed).
const BY_LENGTH = Object.freeze(Object.keys(INSTRUMENTS).sort((a, b) => b.length - a.length || (a < b ? -1 : 1)))
export function rootOfInstrument(raw) {
  const s = String(raw ?? '').trim().toUpperCase()
  for (const r of BY_LENGTH) {
    if (!s.startsWith(r)) continue
    const rest = s.slice(r.length)
    if (rest === '' || !/^[A-Z]/.test(rest) || /^[FGHJKMNQUVXZ]\d/.test(rest)) return r
  }
  return null
}

// Do two roots' POINTS mean the same thing (one underlying market)?
export const sameFamily = (roots) => new Set([...roots].map((r) => familyOf(r) || `?${r}`)).size <= 1

// Is a price on this root's tick grid?
export function onTick(root, price) {
  const t = TICK_SIZES[root]
  if (!(t > 0) || !Number.isFinite(price)) return false
  const n = price / t
  return Math.abs(n - Math.round(n)) < 1e-6
}

export const MONTH_NAMES = Object.freeze({ F: 'January', G: 'February', H: 'March', J: 'April', K: 'May', M: 'June', N: 'July', Q: 'August', U: 'September', V: 'October', X: 'November', Z: 'December' })
const MONTH_INDEX = Object.freeze(Object.fromEntries(Object.keys(MONTH_NAMES).map((c, i) => [c, i])))

// "NQZ6" + the trade's ET calendar day -> { root, month, year }, resolving a one-digit year as the first year ending in
// that digit whose contract month is not before the trade's month (at most the next year: a traded contract is never
// more than about a year out). Two-digit years resolve within the trade's century. A month the exchange does not list
// for the product, or an unresolvable year -> null (the symbol is still shown exactly as the CSV wrote it).
export function contractMonthOf(symbol, etDay) {
  const c = parseContract(symbol)
  if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(String(etDay || ''))) return null
  if (!INSTRUMENTS[c.root].months.includes(c.month)) return null
  const ty = Number(etDay.slice(0, 4)), tm = Number(etDay.slice(5, 7)) - 1, cm = MONTH_INDEX[c.month]
  if (c.yearDigits.length === 2) {
    const y = Math.floor(ty / 100) * 100 + Number(c.yearDigits)
    return y === ty || y === ty + 1 ? { root: c.root, month: MONTH_NAMES[c.month], year: y } : null
  }
  for (let y = ty; y <= ty + 1; y++) {
    if (y % 10 === Number(c.yearDigits) && (y > ty || cm >= tm)) return { root: c.root, month: MONTH_NAMES[c.month], year: y }
  }
  return null
}

// Display decimals for a root's prices and points: its tick's decimals, never fewer than 2 (ES / MES unchanged at 2;
// SI / SIL / NG / MNG at 3). Within one market both roots share a tick, so a points view uses its market's decimals.
const decimalsOf = (x) => (String(x).split('.')[1] || '').length
export const priceDigits = (root) => Math.max(2, isSupportedRoot(root) ? decimalsOf(INSTRUMENTS[root].tick) : 2)
export const pointDigits = (roots) => Math.max(2, ...[...(roots || [])].map(priceDigits))
export const priceDigitsOfSymbol = (symbol) => priceDigits(rootOfContract(symbol))
// "$0.50", "$5", "$10,000" — a point value as people read it
export const pointValueText = (root) => { const v = INSTRUMENTS[root] ? INSTRUMENTS[root].pointValue : null; return v == null ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}` }

// "ES, MES, NQ, …" for messages
export const supportedRootsText = () => ROOTS.join(', ')
