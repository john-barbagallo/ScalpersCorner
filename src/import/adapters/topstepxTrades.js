// V2.3 adapter: TopstepX (ProjectX) — Trades tab > Export (CSV). SAMPLE REQUIRED.
//
// Evidence (2026-11-08): Topstep help (Trades tab = "all completed round-trip positions", Export with a date range);
// verbatim header + row from an authentic 2024 export published as a journal app's sample:
//   Id,ContractName,EnteredAt,ExitedAt,EntryPrice,ExitPrice,Fees,PnL,Size,Type,TradeDay
// Checked on that row: PnL is GROSS (points x point value x size, before Fees); Fees is the round-turn total.
// Times carry an explicit offset ("05/07/2024 13:33:37 +00:00"; current exports carry the exporter's LOCAL offset, e.g.
// "-05:00" — re-checked 2026-11-16 against five authentic 2025-26 exports): the offset is applied, never assumed to be UTC.
// Newer exports may add TradeDuration and Commissions (third-party parsers only): accepted when present, and
// Commissions is then added to the stated fees. Not confirmed: whether Id is stable across re-exports, history depth.
//
// One row = one completed trade leg as TopstepX reports it (one entry with several exits shows as several rows), so
// records are SOURCE-REPORTED: P&L kept, sequencing / flat checks / giveback withheld. No account column: the
// destination account is chosen by the trader.

import { parseCsv } from '../../review/csv.js'
import { POINT_VALUES as POINT_VALUE_USD } from '../../instruments/registry.js'
import { symbolRoot } from '../../review/performance.js'
import { ADAPTER_STATUS, EVIDENCE, PNL_MEANING, canonicalFromLot, rowFingerprint } from '../canonical.js'
import { TICK, ntQty } from './ninjatraderCommon.js'

const REQUIRED = Object.freeze(['Id', 'ContractName', 'EnteredAt', 'ExitedAt', 'EntryPrice', 'ExitPrice', 'Fees', 'PnL', 'Size', 'Type', 'TradeDay'])

export const topstepxTrades = Object.freeze({
  id: 'topstepx-trades-v1',
  platform: 'topstepx',
  platformLabel: 'TopstepX (ProjectX)',
  reportType: 'trades',
  reportLabel: 'Trades tab export (CSV)',
  status: ADAPTER_STATUS.SAMPLE_REQUIRED,
  verifiedAgainst: 'Topstep help + one authentic 2024 export (third-party sample); needs a current export from the trader',
  evidence: EVIDENCE.SOURCE_TRADE,
  pnlMeaning: PNL_MEANING.GROSS,
  requiredColumns: REQUIRED,
  needs: Object.freeze({ accountLabel: true, timeZone: false }), // times carry their own offset
  parse(text, meta = {}) { return parseTopstep(this, text, meta) },
})

// "05/07/2024 13:33:37 +00:00" -> ms | null (strict; the offset is applied, never assumed)
const TS = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)? ([+-])(\d{2}):(\d{2})$/
export function parseOffsetTime(raw) {
  const m = TS.exec(String(raw ?? '').trim())
  if (!m) return null
  const [mo, d, y, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number)
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null
  const off = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) * 60000
  return Date.UTC(y, mo - 1, d, h, mi, s) - off
}

const DEC = /^-?\d+(\.\d+)?$/
function decimalCents(raw) {
  const s = String(raw ?? '').trim()
  if (!DEC.test(s)) return { error: `unreadable amount "${raw}"` }
  const neg = s.startsWith('-')
  const [i, f = ''] = s.replace('-', '').split('.')
  if (/[1-9]/.test(f.slice(2))) return { error: `amount "${raw}" has fractions of a cent` }
  const c = Number(i) * 100 + Number((f + '00').slice(0, 2))
  return { value: neg && c ? -c : c }
}
function price(raw, root) {
  const s = String(raw ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(s) || !(Number(s) > 0)) return { error: `unreadable price "${raw}"` }
  const t = Number(s) / TICK[root]
  if (Math.abs(t - Math.round(t)) > 1e-6) return { error: `price ${s} is not on the ${TICK[root]} tick grid` }
  return { value: Number(s), ticks: Math.round(t) }
}

function parseTopstep(adapter, text, meta) {
  const variant = { id: adapter.id, label: adapter.reportLabel }
  const errors = [], warnings = [], excluded = []
  const fail = (message, line = null) => ({ ok: false, variant, lots: [], records: [], excluded, errors: [{ line, message }], warnings, rowCount: 0 })
  const accountLabel = String(meta.accountLabel ?? '').trim()
  if (!accountLabel) return fail('choose the account (destination) before importing: the export has no account column')
  const csv = parseCsv(text)
  if (csv.error) return fail(`CSV syntax error: ${csv.error.message}`, csv.error.line)
  if (!csv.records.length) return fail('the file is empty')
  const [head, ...body] = csv.records
  const cols = head.fields.map((h) => String(h).trim())
  const missing = REQUIRED.filter((c) => !cols.includes(c))
  if (missing.length) return fail(`not a TopstepX Trades export: missing ${missing.join(', ')}`, head.line)
  const idx = Object.fromEntries(cols.map((c, i) => [c, i]))
  const hasComm = 'Commissions' in idx
  const lots = [], records = [], ids = new Map()
  for (const rec of body) {
    const line = rec.line
    if (rec.fields.length !== cols.length) { errors.push({ line, message: `has ${rec.fields.length} fields, the header has ${cols.length}` }); continue }
    const f = (c) => String(rec.fields[idx[c]] ?? '').trim()
    const sym = f('ContractName')
    const root = symbolRoot(sym)
    if (!root) { errors.push({ line, message: `unrecognised contract "${sym}"` }); continue }
    if (!(root in POINT_VALUE_USD)) { excluded.push({ line, reason: `unsupported instrument "${sym}" (supported: ${Object.keys(POINT_VALUE_USD).join(', ')})` }); continue }
    const before = errors.length
    const err = (m) => errors.push({ line, message: m })
    const id = f('Id'); if (!/^\d{1,30}$/.test(id)) err(`unreadable trade Id "${id}"`)
    const type = f('Type'); const direction = type === 'Long' ? 'long' : type === 'Short' ? 'short' : null
    if (!direction) err(`Type must be Long or Short (got "${type}")`)
    const qty = ntQty(f('Size')); if (qty.error) err(`Size: ${qty.error}`)
    const ep = price(f('EntryPrice'), root); if (ep.error) err(`EntryPrice: ${ep.error}`)
    const xp = price(f('ExitPrice'), root); if (xp.error) err(`ExitPrice: ${xp.error}`)
    const et = parseOffsetTime(f('EnteredAt')); if (et == null) err(`EnteredAt: unreadable time "${f('EnteredAt')}" (expected e.g. 11/02/2026 09:30:00 -05:00)`)
    const xt = parseOffsetTime(f('ExitedAt')); if (xt == null) err(`ExitedAt: unreadable time "${f('ExitedAt')}"`)
    const pnl = decimalCents(f('PnL')); if (pnl.error) err(`PnL: ${pnl.error}`)
    const fees = decimalCents(f('Fees')); if (fees.error) err(`Fees: ${fees.error}`)
    const comm = hasComm ? (f('Commissions') === '' ? { value: 0 } : decimalCents(f('Commissions'))) : { value: 0 }
    if (comm.error) err(`Commissions: ${comm.error}`)
    if (errors.length > before) continue
    if (xt < et) { err('ExitedAt is before EnteredAt'); continue }
    const prev = ids.get(id)
    if (prev) {
      if (prev.text === rec.text) { warnings.push({ line, message: `trade ${id} repeats line ${prev.line} exactly: counted once` }); continue }
      err(`trade Id ${id} is reused with different values (line ${prev.line})`); continue
    }
    ids.set(id, { line, text: rec.text })
    const tickValueCents = Math.round(POINT_VALUE_USD[root] * TICK[root] * 100)
    const grossCents = (direction === 'long' ? xp.ticks - ep.ticks : ep.ticks - xp.ticks) * tickValueCents * qty.value
    const [buyPrice, sellPrice] = direction === 'long' ? [ep.value, xp.value] : [xp.value, ep.value]
    const [buyMs, sellMs] = direction === 'long' ? [et, xt] : [xt, et]
    const lot = {
      lotKey: `topstepx-trade:${id}`,
      accountLabel, symbol: sym, root, tick: TICK[root], pointValue: POINT_VALUE_USD[root], tickValueCents,
      buyFillId: null, sellFillId: null,
      qty: qty.value, buyPrice, sellPrice, buyMs, sellMs, direction, directionFromIdOrder: false,
      entryMs: et, exitMs: xt, grossCents,
      reportedPnlCents: pnl.value, // GROSS
      source: { importId: meta.importId ?? null, fileName: meta.fileName ?? '', line, text: rec.text },
    }
    lots.push(lot)
    records.push(canonicalFromLot(lot, adapter, { ...meta, timeZone: 'offset stated on each time in the file', timeZoneSource: 'file' }, {
      rowFingerprint: rowFingerprint(adapter.platform, adapter.reportType, rec.fields),
      nativeIds: { tradeId: id, tradeDay: f('TradeDay') },
      reportedFeeCents: Math.abs(fees.value) + Math.abs(comm.value),
      ambiguities: ['trade boundaries are TopstepX\'s (one entry with several exits shows as several rows), not proven from executions', 'whether Id stays the same in a later export is not confirmed', 'whether Fees already includes commissions is not confirmed (Commissions is blank in most exports)', 'the export has no account column: one file = the account you choose'],
    }))
  }
  if (errors.length) return { ok: false, variant, lots: [], records: [], excluded, errors, warnings, rowCount: body.length }
  return { ok: true, variant, lots, records, excluded, errors, warnings, rowCount: body.length, headerText: head.text }
}
