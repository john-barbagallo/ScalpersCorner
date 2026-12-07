// V2.3 — NinjaTrader Desktop (NinjaTrader 8) export conventions shared by the Trades and Executions adapters. PURE.
//
// Evidence (2026-11-08): verbatim headers and en-US values from authentic public exports (TradeFoundry
// "NinjaTrader Trades Export.csv" / "NinjaTrader Executions Export.csv", Sim101 accounts, plus four other
// repositories with the same header) and the NT8 help guide (performance_displays, executions_tab). NOT yet seen:
// a live-brokerage export, a non-US-locale export, and any statement of the timestamps' time zone. Those are why
// both adapters are SAMPLE REQUIRED: they read and preview, they never save.
//
// Conventions confirmed from those files:
//   - every line ends with a trailing comma (an empty last column)
//   - money: "$55.00", "($50.50)" for negatives, no thousands separator (a separator is still accepted)
//   - time: "5/23/2023 2:16:59 PM" (M/d/yyyy h:mm:ss AM/PM, no leading zeros, whole seconds, NO zone)
//   - instrument: "MES 06-23" = root + expiry MM-YY

import { parseMoneyCents } from '../../review/performance.js'
import { wallClockToInstant } from '../../review/time.js'
import { POINT_VALUES as POINT_VALUE_USD } from '../../instruments/registry.js'
import { TICK_SIZES, supportedRootsText } from '../../instruments/registry.js'

export const TICK = TICK_SIZES
const MONTH_CODE = 'FGHJKMNQUVXZ'

// Drop the trailing empty column NinjaTrader writes (header and rows alike). -> fields
export function dropTrailingEmpty(fields) {
  return fields.length && String(fields[fields.length - 1]).trim() === '' ? fields.slice(0, -1) : fields
}

// "MES 06-23" or "MES JUN23" (both notations appear in authentic exports, 2026-11-16 re-check)
//   -> { root: 'MES', symbol: 'MESM23', expiry: '06-23' } | { error }
const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
export function parseNtInstrument(raw) {
  const s = String(raw ?? '').trim()
  const num = /^([A-Z0-9]{1,6}) (\d{2})-(\d{2})$/.exec(s)
  const named = num ? null : /^([A-Z0-9]{1,6}) ([A-Z]{3})(\d{2})$/.exec(s)
  if (!num && !named) return { error: `unrecognised instrument "${s}" (expected e.g. "MES 06-26" or "MES JUN26")` }
  const mo = num ? Number(num[2]) : MONTH_NAMES.indexOf(named[2]) + 1
  if (mo < 1 || mo > 12) return { error: `unrecognised contract month in "${s}"` }
  const m = num ? [null, num[1], String(mo).padStart(2, '0'), num[3]] : [null, named[1], String(mo).padStart(2, '0'), named[3]]
  const root = m[1]
  if (!(root in POINT_VALUE_USD)) return { error: `unsupported instrument "${s}" (supported: ${supportedRootsText()})`, unsupported: true }
  // two-digit year (MESZ26): "MES 12-16" and "MES 12-26" must never share a key
  return { root, symbol: `${root}${MONTH_CODE[mo - 1]}${m[3]}`, expiry: `${m[2]}-${m[3]}`, native: s }
}

// "5/23/2023 2:16:59 PM" -> { y, mo, d, h, mi, s } | null (strict calendar check)
const NT_TS = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/
export function parseNtWallClock(raw) {
  const m = NT_TS.exec(String(raw ?? '').trim())
  if (!m) return null
  let [mo, d, y, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number)
  if (h < 1 || h > 12 || mo < 1 || mo > 12 || d < 1 || mi > 59 || s > 59) return null
  if (m[7] === 'AM') h = h === 12 ? 0 : h
  else h = h === 12 ? 12 : h + 12
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null
  return { y, mo, d, h, mi, s }
}

// wall clock in the DECLARED zone -> { ms } | { error } | { ms, ambiguous: true }
export function ntInstant(raw, timeZone, col) {
  const wc = parseNtWallClock(raw)
  if (!wc) return { error: `${col}: unreadable time "${raw}" (expected e.g. 5/23/2026 2:16:59 PM)` }
  const inst = wallClockToInstant(wc, timeZone)
  if (inst.nonexistent) return { error: `${col}: "${raw}" does not exist in ${timeZone} (daylight-saving gap) — check the time zone` }
  return inst.ambiguous ? { ms: inst.ms, ambiguous: true } : { ms: inst.ms }
}

// money with a "$" and parentheses negatives; blank = null (a fee column may be empty). The "$" is REQUIRED: a grid
// displayed in points, ticks or percent exports bare numbers, which must never be read as dollars.
export function ntMoney(raw, { blankOk = false } = {}) {
  const s = String(raw ?? '').trim()
  if (s === '' && blankOk) return { value: null }
  if (!s.includes('$')) return { error: `"${raw}" is not a dollar amount (set the NinjaTrader grid to display Currency, then export again)` }
  return parseMoneyCents(s)
}

// strict positive decimal price on the instrument's tick grid -> { value, ticks } | { error }
export function ntPrice(raw, root) {
  const s = String(raw ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(s) || !(Number(s) > 0)) return { error: `unreadable price "${raw}"` }
  const v = Number(s)
  const t = v / TICK[root]
  if (Math.abs(t - Math.round(t)) > 1e-6) return { error: `price ${s} is not on the ${TICK[root]} tick grid` }
  return { value: v, ticks: Math.round(t) }
}

export const ntQty = (raw) => {
  const s = String(raw ?? '').trim()
  return /^\d+$/.test(s) && Number(s) > 0 && Number.isSafeInteger(Number(s)) ? { value: Number(s) } : { error: `unreadable quantity "${raw}"` }
}

// Accounts NinjaTrader uses for simulated history: never real trades.
export const SIMULATED_ACCOUNT = /^(Backtest|Playback\d*)$/i

export const TIME_ZONE_CAVEAT = 'NinjaTrader exports write times without a time zone (most likely the zone set in NinjaTrader > Tools > Options > General, by default the PC\'s). Confirm the zone below against one trade you know.'
