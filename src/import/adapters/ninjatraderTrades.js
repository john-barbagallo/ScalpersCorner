// V2.3 adapter: NinjaTrader Desktop — Trade Performance > Trades grid, exported to CSV. SAMPLE REQUIRED.
//
// One row = one COMPLETED TRADE that NinjaTrader paired itself ("a completed buy/sell or sell/buy transaction sorted
// by time and matched by the market position and quantity"; scale-ins/outs become separate trades). The executions
// behind a trade are NOT in this report, so every record is SOURCE-REPORTED: its P&L is NinjaTrader's, and order of
// fills, flat-to-flat checks and giveback are withheld.
//
// Money: "Profit" is NET of commission and fees (checked on authentic rows: gross - Commission = Profit to the cent;
// "Cum. net profit" is its running sum). Commission + the four fee columns (present in newer exports, absent in
// older ones) are the fees the source states. Gross is recomputed from prices; the reconciliation is
// gross - fees = Profit, never a second subtraction.
//
// Never trusted from this file: "Trade number" (regenerated per report: not an identity), row order, "Cum. net
// profit" (a running figure of whatever range was exported).

import { parseCsv } from '../../review/csv.js'
import { isValidTimeZone } from '../../review/time.js'
import { POINT_VALUES as POINT_VALUE_USD } from '../../instruments/registry.js'
import { ADAPTER_STATUS, EVIDENCE, PNL_MEANING, canonicalFromLot, rowFingerprint } from '../canonical.js'
import { dropTrailingEmpty, parseNtInstrument, ntInstant, ntMoney, ntPrice, ntQty, TICK, SIMULATED_ACCOUNT } from './ninjatraderCommon.js'

const REQUIRED = Object.freeze(['Trade number', 'Instrument', 'Account', 'Strategy', 'Market pos.', 'Qty', 'Entry price', 'Exit price', 'Entry time', 'Exit time', 'Entry name', 'Exit name', 'Profit', 'Cum. net profit', 'Commission', 'MAE', 'MFE', 'ETD', 'Bars'])
const FEE_COLUMNS = Object.freeze(['Clearing Fee', 'Exchange Fee', 'IP Fee', 'NFA Fee']) // newer exports only

export const ninjatraderTrades = Object.freeze({
  id: 'ninjatrader-trades-v1',
  platform: 'ninjatrader',
  platformLabel: 'NinjaTrader Desktop',
  reportType: 'trades',
  reportLabel: 'Trade Performance — Trades (CSV)',
  status: ADAPTER_STATUS.SAMPLE_REQUIRED,
  verifiedAgainst: 'documentation + public authentic simulation exports only; needs the owner\'s own (live) export, its time zone and locale',
  evidence: EVIDENCE.SOURCE_TRADE,
  pnlMeaning: PNL_MEANING.NET,
  requiredColumns: REQUIRED,
  needs: Object.freeze({ accountLabel: true, timeZone: true }),
  parse(text, meta = {}) { return parseTrades(this, text, meta) },
})

function parseTrades(adapter, text, meta) {
  const errors = [], warnings = [], excluded = []
  const fail = (message, line = null) => ({ ok: false, variant: { id: adapter.id, label: adapter.reportLabel }, lots: [], records: [], excluded, errors: [{ line, message }], warnings, rowCount: 0 })
  const accountLabel = String(meta.accountLabel ?? '').trim()
  if (!accountLabel) return fail('choose the account (destination) before importing')
  const timeZone = String(meta.timeZone ?? '')
  if (!isValidTimeZone(timeZone)) return fail(`choose the time zone the export's times are written in ("${timeZone}" is not a known zone)`)

  const csv = parseCsv(text)
  if (csv.error) return fail(`CSV syntax error: ${csv.error.message}`, csv.error.line)
  if (!csv.records.length) return fail('the file is empty')
  const [head, ...body] = csv.records
  const cols = dropTrailingEmpty(head.fields).map((h) => String(h).trim())
  const missing = REQUIRED.filter((c) => !cols.includes(c))
  if (missing.length) return fail(`not a NinjaTrader Trades export: missing ${missing.join(', ')}`, head.line)
  const idx = Object.fromEntries(cols.map((c, i) => [c, i]))
  const feeCols = FEE_COLUMNS.filter((c) => c in idx)
  if (feeCols.length && feeCols.length !== FEE_COLUMNS.length) warnings.push({ line: head.line, message: `only some fee columns are present (${feeCols.join(', ')})` })
  if (!feeCols.length) warnings.push({ line: head.line, message: 'this export has no Clearing / Exchange / NFA fee columns (older NinjaTrader): only Commission is known' })

  const lots = [], records = [], accounts = new Set(), seen = new Map()
  for (const rec of body) {
    const line = rec.line
    const fields = dropTrailingEmpty(rec.fields)
    if (fields.length !== cols.length) { errors.push({ line, message: `has ${fields.length} fields, the header has ${cols.length}` }); continue }
    const f = (c) => String(fields[idx[c]] ?? '').trim()
    const account = f('Account')
    if (SIMULATED_ACCOUNT.test(account)) { excluded.push({ line, reason: `account "${account}" is NinjaTrader's backtest/playback history, not real trades` }); continue }
    const inst = parseNtInstrument(f('Instrument'))
    if (inst.error) { if (inst.unsupported) excluded.push({ line, reason: inst.error }); else errors.push({ line, message: inst.error }); continue }
    const before = errors.length
    const err = (m) => errors.push({ line, message: m })
    const pos = f('Market pos.')
    const direction = pos === 'Long' ? 'long' : pos === 'Short' ? 'short' : null
    if (!direction) err(`Market pos. must be Long or Short (got "${pos}")`)
    const qty = ntQty(f('Qty')); if (qty.error) err(`Qty: ${qty.error}`)
    const ep = ntPrice(f('Entry price'), inst.root); if (ep.error) err(`Entry price: ${ep.error}`)
    const xp = ntPrice(f('Exit price'), inst.root); if (xp.error) err(`Exit price: ${xp.error}`)
    const et = ntInstant(f('Entry time'), timeZone, 'Entry time'); if (et.error) err(et.error)
    const xt = ntInstant(f('Exit time'), timeZone, 'Exit time'); if (xt.error) err(xt.error)
    const profit = ntMoney(f('Profit')); if (profit.error) err(`Profit: ${profit.error}`)
    const comm = ntMoney(f('Commission')); if (comm.error) err(`Commission: ${comm.error}`)
    const fees = feeCols.map((c) => [c, ntMoney(f(c), { blankOk: true })])
    for (const [c, r] of fees) if (r.error) err(`${c}: ${r.error}`)
    if (errors.length > before) continue
    if (xt.ms < et.ms) { err('exit time is before entry time'); continue }
    for (const [c, r] of [['Entry time', et], ['Exit time', xt]]) if (r.ambiguous) warnings.push({ line, message: `${c}: "${f(c)}" happens twice in ${timeZone} (daylight-saving fall-back); the earlier one was used` })
    accounts.add(account)

    const tickValueCents = Math.round(POINT_VALUE_USD[inst.root] * TICK[inst.root] * 100)
    const moveTicks = direction === 'long' ? xp.ticks - ep.ticks : ep.ticks - xp.ticks
    const grossCents = moveTicks * tickValueCents * qty.value
    const feeCents = comm.value + fees.reduce((a, [, r]) => a + (r.value ?? 0), 0) // signed: a rebate "($0.62)" lowers fees
    const fp = rowFingerprint(adapter.platform, adapter.reportType, fields.filter((_, i) => cols[i] !== 'Trade number' && cols[i] !== 'Cum. net profit'))
    const [buyPrice, sellPrice] = direction === 'long' ? [ep.value, xp.value] : [xp.value, ep.value]
    const [buyMs, sellMs] = direction === 'long' ? [et.ms, xt.ms] : [xt.ms, et.ms]
    // two rows identical in every field (e.g. two 1-lot entries in the same second closed by one exit) are two trades:
    // the n-th copy gets its own key, and the reader is told (an overlapping export holding fewer copies would differ)
    const n = (seen.get(fp) || 0) + 1
    seen.set(fp, n)
    if (n > 1) warnings.push({ line, message: `identical to an earlier row (copy ${n}): kept as a separate trade` })
    const lot = {
      lotKey: `nt-trade:${fp}:${n}`,
      accountLabel, symbol: inst.symbol, root: inst.root, tick: TICK[inst.root], pointValue: POINT_VALUE_USD[inst.root], tickValueCents,
      buyFillId: null, sellFillId: null, // the report names no executions
      qty: qty.value, buyPrice, sellPrice, buyMs, sellMs, direction, directionFromIdOrder: false,
      entryMs: et.ms, exitMs: xt.ms, grossCents,
      reportedPnlCents: profit.value, // NET
      source: { importId: meta.importId ?? null, fileName: meta.fileName ?? '', line, text: rec.text },
    }
    lots.push(lot)
    const ambiguities = ['times read in the zone you chose: the export does not state one', 'trade boundaries are NinjaTrader\'s pairing, not proven from executions']
    records.push(canonicalFromLot(lot, adapter, { ...meta, timeZoneSource: 'user-declared' }, {
      rowFingerprint: fp,
      nativeIds: { tradeNumber: f('Trade number'), entryName: f('Entry name'), exitName: f('Exit name'), strategy: f('Strategy'), account, instrument: inst.native },
      reportedFeeCents: feeCents,
      ambiguities,
    }))
  }
  if (accounts.size > 1) errors.push({ line: null, message: `this file holds ${accounts.size} NinjaTrader accounts (${[...accounts].join(', ')}): export one account per file, so trades from different accounts are never combined` })
  if (errors.length) return { ok: false, variant: { id: adapter.id, label: adapter.reportLabel }, lots: [], records: [], excluded, errors, warnings, rowCount: body.length }
  return { ok: true, variant: { id: adapter.id, label: adapter.reportLabel }, lots, records, excluded, errors, warnings, rowCount: body.length, headerText: head.text, fileAccounts: [...accounts] }
}
