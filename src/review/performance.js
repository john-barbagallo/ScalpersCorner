// Trade Review Lab — the Tradovate Performance CSV contract. PURE.
//
// VERIFIED against a real export (not committed): each row is a MATCHED LOT — one buy fill
// matched against one sell fill for `qty` contracts — NOT a trade and NOT a raw execution. One fill can appear
// on several rows (a 4-lot exit matched against two entries). `pnl` is GROSS: on every row it equals
// (sellPrice - buyPrice) x qty x point value exactly. There is no fee, account or time-zone column, and no
// side column — a lot is long when its buy happened first, short when its sell did.
//
// The contract is strict: a file that does not match it is rejected whole, with row-numbered reasons. Nothing
// is coerced and no valid-looking row is ever dropped.

import { POINT_VALUES as POINT_VALUE_USD } from '../instruments/registry.js'
import { TICK_SIZES, supportedRootsText } from '../instruments/registry.js'
import { parseCsv } from './csv.js'
import { parseWallClock, wallClockToInstant, isValidTimeZone } from './time.js'

// Supported report variants. Detection is by exact header (order-insensitive); one variant is known today.
export const REPORT_VARIANTS = Object.freeze([
  {
    id: 'tradovate-performance-v1',
    label: 'Tradovate Performance report (matched lots)',
    columns: Object.freeze([
      'symbol', '_priceFormat', '_priceFormatType', '_tickSize', 'buyFillId', 'sellFillId', 'qty',
      'buyPrice', 'sellPrice', 'pnl', 'boughtTimestamp', 'soldTimestamp', 'duration',
    ]),
  },
])

// ---- strict field parsers (each returns { value } or { error }) ----

const DEC_RE = /^\d+(\.\d+)?$/
const GROUPED_RE = /^\d{1,3}(,\d{3})+(\.\d+)?$/

// Money -> integer CENTS. Accepts "$300.00", "$(225.00)", "(225.00)", "-$225.00", "$-225.00", "$1,575.00",
// "300", "-12.5". Rejects anything else (letters, two signs, bad grouping, more than 2 decimals).
export function parseMoneyCents(raw) {
  let s = String(raw ?? '').trim()
  if (s === '') return { error: 'blank amount' }
  let neg = false
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1) }
  if (s.startsWith('-')) { if (neg) return { error: `unreadable amount "${raw}"` }; neg = true; s = s.slice(1) }
  if (s.startsWith('$')) s = s.slice(1)
  if (s.startsWith('(') && s.endsWith(')')) { if (neg) return { error: `unreadable amount "${raw}"` }; neg = true; s = s.slice(1, -1) }
  if (s.startsWith('-')) { if (neg) return { error: `unreadable amount "${raw}"` }; neg = true; s = s.slice(1) }
  if (!(DEC_RE.test(s) || GROUPED_RE.test(s))) return { error: `unreadable amount "${raw}"` }
  const [int, frac = ''] = s.replace(/,/g, '').split('.')
  if (frac.length > 2) return { error: `amount "${raw}" has more than 2 decimals` }
  const cents = Number(int) * 100 + Number((frac + '00').slice(0, 2))
  if (!Number.isSafeInteger(cents)) return { error: `amount "${raw}" is out of range` }
  return { value: neg && cents !== 0 ? -cents : cents }
}

// Price -> number (plain decimal, no sign, no grouping).
export function parsePrice(raw) {
  const s = String(raw ?? '').trim()
  if (!DEC_RE.test(s)) return { error: `unreadable price "${raw}"` }
  const v = Number(s)
  if (!(v > 0)) return { error: `price "${raw}" must be positive` }
  return { value: v }
}

// Quantity -> positive integer.
export function parseQty(raw) {
  const s = String(raw ?? '').trim()
  if (!/^\d+$/.test(s) || Number(s) <= 0 || !Number.isSafeInteger(Number(s))) return { error: `unreadable quantity "${raw}"` }
  return { value: Number(s) }
}

// Fill id -> digit string (kept as a string: ids are identifiers, never arithmetic).
export function parseFillId(raw) {
  const s = String(raw ?? '').trim()
  if (!/^\d{1,30}$/.test(s)) return { error: `unreadable fill id "${raw}"` }
  return { value: s.replace(/^0+(?=\d)/, '') }
}

// Numeric order for digit-string ids (deterministic tie-breaker for same-second fills).
export function compareIds(a, b) {
  const x = String(a), y = String(b)
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0)
}

// "1h 7min 38sec" / "16min 26sec" / "45sec" / "2d 3h" -> seconds, or null when unrecognised.
export function parseDurationSec(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return null
  const unit = { d: 86400, h: 3600, min: 60, sec: 1 }
  let total = 0
  let rest = s
  const re = /^(\d+)\s*(d|h|min|sec)\s*/
  while (rest) {
    const m = re.exec(rest)
    if (!m) return null
    total += Number(m[1]) * unit[m[2]]
    rest = rest.slice(m[0].length)
  }
  return total
}

// Contract symbol -> root + month code + year digits ("ESZ6" -> ES / Z / 6).
export function symbolRoot(symbol) {
  const m = /^([A-Z0-9]+?)([FGHJKMNQUVXZ])(\d{1,2})$/.exec(String(symbol ?? '').trim())
  return m ? m[1] : null
}

// Header -> { variant } | { error }. Order-insensitive; missing or duplicate columns are fatal; unknown extra
// columns are kept verbatim and reported as a warning.
export function detectVariant(headerFields) {
  const cols = headerFields.map((h) => String(h).trim())
  const dup = cols.find((c, i) => cols.indexOf(c) !== i)
  if (dup) return { error: `the header repeats the column "${dup}"` }
  let best = null
  for (const v of REPORT_VARIANTS) {
    const missing = v.columns.filter((c) => !cols.includes(c))
    const extra = cols.filter((c) => !v.columns.includes(c))
    if (!missing.length) return { variant: v, extra }
    if (!best || missing.length < best.missing.length) best = { v, missing }
  }
  return {
    error: `not a supported report. Expected a ${best.v.label} with columns: ${best.v.columns.join(', ')}. ` +
      `Missing: ${best.missing.join(', ')}.`,
  }
}

// Parse a Performance CSV into LOTS.
//   opts: { importId, fileName, accountLabel, timeZone }
// -> { ok, variant, lots, errors: [{ line, message }], warnings: [{ line?, message }], rowCount }
// ok === false  <=> at least one error: the import is rejected WHOLE (no partial import).
export function parsePerformanceCsv(text, opts = {}) {
  const errors = []
  const warnings = []
  const fail = (message, line = null) => ({ ok: false, variant: null, lots: [], errors: [{ line, message }], warnings, rowCount: 0 })

  const accountLabel = String(opts.accountLabel ?? '').trim()
  if (!accountLabel) return fail('choose an account label before importing (the report has no account column, and trades from different accounts must never be combined)')
  if (accountLabel.includes('|') || accountLabel.length > 80) return fail('the account label cannot contain "|" or exceed 80 characters')
  const timeZone = String(opts.timeZone ?? '')
  if (!timeZone || !isValidTimeZone(timeZone)) return fail(`choose the time zone the report's timestamps are written in ("${timeZone}" is not a known zone)`)

  const csv = parseCsv(text)
  if (csv.error) return fail(`CSV syntax error: ${csv.error.message}`, csv.error.line)
  if (!csv.records.length) return fail('the file is empty')

  const [header, ...body] = csv.records
  const det = detectVariant(header.fields)
  if (det.error) return fail(det.error, header.line)
  const { variant } = det
  if (det.extra.length) warnings.push({ line: header.line, message: `extra columns kept but not used: ${det.extra.join(', ')}` })
  // headerText: the header line verbatim — kept so the history archive can re-parse stored rows (archive.js)
  if (!body.length) return { ok: true, variant, lots: [], errors, warnings, rowCount: 0, headerText: header.text }
  for (const bl of csv.blankLines) if (bl > header.line) warnings.push({ line: bl, message: 'blank line ignored' })

  const idx = Object.fromEntries(header.fields.map((h, i) => [String(h).trim(), i]))
  const lots = []
  for (const rec of body) {
    const line = rec.line
    const rowErr = (m) => errors.push({ line, message: m })
    if (rec.fields.length !== header.fields.length) { rowErr(`has ${rec.fields.length} fields, the header has ${header.fields.length}`); continue }
    const f = (c) => rec.fields[idx[c]]
    const before = errors.length

    const symbol = String(f('symbol')).trim()
    const root = symbolRoot(symbol)
    if (!symbol) rowErr('blank symbol')
    else if (!root) rowErr(`unrecognised contract symbol "${symbol}"`)
    else if (!(root in POINT_VALUE_USD)) rowErr(`unsupported instrument "${symbol}" (supported roots: ${supportedRootsText()})`)

    const tickP = parsePrice(f('_tickSize'))
    const buyId = parseFillId(f('buyFillId'))
    const sellId = parseFillId(f('sellFillId'))
    const qty = parseQty(f('qty'))
    const buyPx = parsePrice(f('buyPrice'))
    const sellPx = parsePrice(f('sellPrice'))
    const pnl = parseMoneyCents(f('pnl'))
    for (const [name, r] of [['_tickSize', tickP], ['buyFillId', buyId], ['sellFillId', sellId], ['qty', qty], ['buyPrice', buyPx], ['sellPrice', sellPx], ['pnl', pnl]]) {
      if (r.error) rowErr(`${name}: ${r.error}`)
    }
    if (!buyId.error && !sellId.error && buyId.value === sellId.value) rowErr('buyFillId and sellFillId are the same fill')

    const times = {}
    for (const col of ['boughtTimestamp', 'soldTimestamp']) {
      const raw = f(col)
      const wc = parseWallClock(raw)
      if (!wc) { rowErr(`${col}: unreadable timestamp "${raw}" (expected MM/DD/YYYY HH:MM:SS)`); continue }
      const inst = wallClockToInstant(wc, timeZone)
      if (inst.nonexistent) { rowErr(`${col}: "${raw}" does not exist in ${timeZone} (daylight-saving gap) — check the report's time zone`); continue }
      if (inst.ambiguous) warnings.push({ line, message: `${col}: "${raw}" occurs twice in ${timeZone} (daylight-saving fall-back); the earlier instant was used` })
      times[col] = inst.ms
    }
    if (errors.length > before) continue

    // Gross in integer ticks -> cents. The file's _tickSize must be the exchange's outright tick for the root (registry):
    // a different one means the row is not the contract we think it is — refused, never re-scaled.
    const tick = tickP.value
    if (Math.abs(tick - TICK_SIZES[root]) > 1e-9) { rowErr(`_tickSize ${tick} is not the ${root} tick (${TICK_SIZES[root]})`); continue }
    const pv = POINT_VALUE_USD[root]
    const buyTicks = buyPx.value / tick
    const sellTicks = sellPx.value / tick
    if (Math.abs(buyTicks - Math.round(buyTicks)) > 1e-6 || Math.abs(sellTicks - Math.round(sellTicks)) > 1e-6) {
      rowErr(`prices ${buyPx.value} / ${sellPx.value} are not on the ${tick} tick grid`)
      continue
    }
    const tickValueCents = Math.round(pv * tick * 100)
    const grossCents = (Math.round(sellTicks) - Math.round(buyTicks)) * tickValueCents * qty.value

    const buyMs = times.boughtTimestamp
    const sellMs = times.soldTimestamp
    let direction
    let directionFromIdOrder = false
    if (buyMs < sellMs) direction = 'long'
    else if (sellMs < buyMs) direction = 'short'
    else {
      direction = compareIds(buyId.value, sellId.value) < 0 ? 'long' : 'short'
      directionFromIdOrder = true
      warnings.push({ line, message: 'bought and sold in the same second — direction taken from fill-id order (provisional)' })
    }

    const durRaw = String(f('duration') ?? '').trim()
    const durSec = parseDurationSec(durRaw)
    if (durRaw && durSec == null) warnings.push({ line, message: `duration "${durRaw}" not recognised (not used)` })
    else if (durSec != null && Math.abs(durSec - Math.abs(sellMs - buyMs) / 1000) > 1) {
      warnings.push({ line, message: `duration "${durRaw}" disagrees with the timestamps (${Math.abs(sellMs - buyMs) / 1000}s)` })
    }

    lots.push({
      lotKey: `${buyId.value}|${sellId.value}`,
      accountLabel,
      symbol,
      root,
      tick,
      pointValue: pv,
      tickValueCents,
      buyFillId: buyId.value,
      sellFillId: sellId.value,
      qty: qty.value,
      buyPrice: buyPx.value,
      sellPrice: sellPx.value,
      buyMs,
      sellMs,
      direction,
      directionFromIdOrder,
      entryMs: Math.min(buyMs, sellMs),
      exitMs: Math.max(buyMs, sellMs),
      grossCents, // recomputed from prices (the authority)
      reportedPnlCents: pnl.value, // the file's own pnl (a reconciliation check)
      source: { importId: opts.importId ?? null, fileName: opts.fileName ?? '', line, text: rec.text },
    })
  }

  if (errors.length) return { ok: false, variant, lots: [], errors, warnings, rowCount: body.length }
  return { ok: true, variant, lots, errors, warnings, rowCount: body.length, headerText: header.text }
}
