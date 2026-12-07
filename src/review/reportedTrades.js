// NinjaTrader Trades report — saved as SOURCE-REPORTED MATCHED TRADES, never as lots, fills or round trips.
// PURE (no React, no storage, no network).
//
// A NinjaTrader "Trade Performance > Trades" export lists COMPLETED TRADES that NinjaTrader matched itself ("a completed
// buy/sell or sell/buy transaction ... matched by the market position and quantity"; a scaled position is split into
// several trades). It names no executions, so it can never be reconstructed into fills, a position path or a
// flat-to-flat round trip. What this module adds is a SEPARATE record type the trader may keep in the trading history:
//
//   state.reportedTrades = [{
//     id            'rt-' + 12 hex (digest of account + file fingerprint): one record per account and file
//     platform      'ninjatrader'     reportType 'trades' (REPORTED_TRADES_REPORT_ID)
//     account       the account the TRADER chose and confirmed (the destination label, like every other import)
//     fileAccount   the file's own "Account" column, kept as provenance (never used as the destination)
//     timeZone      the zone the trader declared for the file's zone-less times (an IANA zone)
//     fileName / fileSha256 / sourceText   the file as chosen, its exact bytes' fingerprint, the file verbatim
//     contentKey    SHA-256 of the trade-level content (every trade, order-free; Trade number / Cum. net profit / line
//                   excluded): the same trades re-exported into other bytes have the same key
//     profitMeaning what the file's "Profit" column means, decided by the file's OWN arithmetic (see below)
//     feeColumns    the fee columns the file has (newer NinjaTrader: Clearing / Exchange / IP / NFA Fee; older: none)
//     coverage      { firstEntryMs, lastExitMs, firstEntryWall, lastExitWall } — the span the trades cover
//     trades        [{ line, tradeNumber, instrument: { native, root, symbol, known }, side, qty,
//                      entryPrice, exitPrice, entryMs, exitMs, entryWall, exitWall, entryDate, ambiguousTime,
//                      profitCents, commissionCents, feeCents, feeParts, computedGrossCents, relation,
//                      grossCents, netCents, entryName, exitName, strategy }]
//     excluded      [{ line, reason }]   rows the file holds that are not real trades (Backtest / Playback accounts)
//     savedAt       ISO time the trader saved it
//   }]
//
// MONEY — what NinjaTrader's Trades "Profit" means. NinjaTrader's help describes the column only as the trade's profit;
// public authentic exports satisfy  gross(prices) − Commission − fees = Profit  to the cent, i.e. NET of the listed
// costs, but NinjaTrader's performance displays can be set to exclude commission. So the meaning is never assumed: it is
// decided per FILE from its own rows (instrument known => gross from prices with the registry's point value):
//   every row with costs satisfies  Profit = gross − costs           'net'       (gross = Profit + costs)
//   every row with costs satisfies  Profit = gross                   'gross'     (net = Profit − costs)
//   no row lists a cost (Profit = gross everywhere)                   'no-costs'  (gross = net = Profit)
//   no row's instrument is known (gross cannot be computed)           'as-reported' (Profit kept, never called gross or net)
//   a row that fits neither, or rows that disagree                    NOT SAVEABLE (previewed: the figures do not add up)
// Nothing is ever subtracted twice; the Profit figure itself is always kept exactly as the file states it.
//
// Integrity: every figure is DERIVED from sourceText. A stored record is accepted only when re-reading its own file with
// its own account, zone, name and save time reproduces it exactly (reportedRecordError).
//
// Duplicates and overlap (admitReported), per ACCOUNT:
//   the same file, same account                         'duplicate'      nothing saved
//   the same file / same trades under another account   'other-account'  held: one report cannot be two accounts' trades
//   the same trades re-exported (same contentKey)        'duplicate'      nothing saved
//   same covered span, different trades (a revision)     'conflict'       held: remove the superseded report first
//   a covered span overlapping a saved report's          'overlap'        held: never added twice
//   otherwise                                            'new'
// Reports of DIFFERENT accounts never interact and are never combined.
//
// Isolation: nothing that derives trades (reconstruct, analytics, Insights, Dashboard, Execution, Discipline guard,
// Journal, fees, session counts) reads state.reportedTrades. It is shown only by ReportedTradesSection.

import { parseCsv } from './csv.js'
import { sha256Hex } from './sha256.js'
import { isValidTimeZone } from './time.js'
import { POINT_VALUES, TICK_SIZES, isSupportedRoot } from '../instruments/registry.js'
import { ninjatraderTrades } from '../import/adapters/ninjatraderTrades.js'
import { dropTrailingEmpty, parseNtInstrument, parseNtWallClock, ntInstant, ntMoney, ntQty, SIMULATED_ACCOUNT } from '../import/adapters/ninjatraderCommon.js'

export const REPORTED_TRADES_ADAPTER_ID = ninjatraderTrades.id // the report this record type is read from
export const REPORTED_TRADES_REPORT_ID = 'trades'
export const MAX_REPORTED_REPORTS = 500
export const MAX_REPORTED_TEXT = 2_000_000
export const MAX_REPORTED_TRADES = 20_000
const MAX_LABEL = 80
const MAX_FILE_NAME = 300
const ID_RE = /^rt-[0-9a-f]{12}$/
const HEX64 = /^[0-9a-f]{64}$/
const FEE_COLUMNS = Object.freeze(['Clearing Fee', 'Exchange Fee', 'IP Fee', 'NFA Fee'])
export const PROFIT_MEANINGS = Object.freeze(['net', 'gross', 'no-costs', 'as-reported'])
const UNSAFE_TEXT = /[|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
const UNSAFE_FILE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
const cell = (v) => String(v ?? '').trim()
const pad = (n) => String(n).padStart(2, '0')
const wallOf = (wc) => `${wc.y}-${pad(wc.mo)}-${pad(wc.d)}T${pad(wc.h)}:${pad(wc.mi)}:${pad(wc.s)}`

// "MES 06-26" with a root the registry does not list: the format is read, the contract is KEPT and labelled unknown
// (no point value, no tick grid: gross is never computed for it). -> { native, expiry } | null
function unknownInstrument(raw) {
  const s = cell(raw)
  return /^[A-Z0-9]{1,6} (\d{2}-\d{2}|[A-Z]{3}\d{2})$/.test(s) ? { native: s } : null
}
// a positive decimal price; on the tick grid when the instrument is known -> { value, ticks? } | { error }
function priceOf(raw, root) {
  const s = cell(raw)
  if (!/^\d+(\.\d+)?$/.test(s) || !(Number(s) > 0)) return { error: `unreadable price "${raw}"` }
  const v = Number(s)
  if (!root) return { value: v }
  const t = v / TICK_SIZES[root]
  if (Math.abs(t - Math.round(t)) > 1e-6) return { error: `price ${s} is not on the ${TICK_SIZES[root]} tick grid` }
  return { value: v, ticks: Math.round(t) }
}

// ---- read a file ----------------------------------------------------------------------------------------------
// text + { timeZone } -> { ok: true, draft, warnings } | { ok: false, reason, errors?, warnings? }
// draft: everything a record holds except the trader's choices (account, file name, save time).
export function readReportedTrades(text, { timeZone } = {}) {
  if (typeof text !== 'string' || !text.length) return { ok: false, reason: 'the file is empty' }
  if (text.length > MAX_REPORTED_TEXT) return { ok: false, reason: 'the file is too large to keep as a Trades report (2 MB)' }
  const zone = String(timeZone ?? '')
  if (!isValidTimeZone(zone)) return { ok: false, reason: `choose the time zone the export's times are written in ("${zone}" is not a known zone)` }
  const csv = parseCsv(text)
  if (csv.error) return { ok: false, reason: `the file is not a readable CSV (line ${csv.error.line}: ${csv.error.message})` }
  if (!csv.records.length) return { ok: false, reason: 'the file is empty' }
  const [head, ...body] = csv.records
  const cols = dropTrailingEmpty(head.fields).map(cell)
  const missing = ninjatraderTrades.requiredColumns.filter((c) => !cols.includes(c))
  if (missing.length) return { ok: false, reason: `this is not a NinjaTrader Trades export (missing ${missing.join(', ')})` }
  if (new Set(cols).size !== cols.length) return { ok: false, reason: 'the header repeats a column' }
  const idx = Object.fromEntries(cols.map((c, i) => [c, i]))
  const feeColumns = FEE_COLUMNS.filter((c) => c in idx)
  const errors = [], warnings = [], excluded = [], trades = [], accounts = new Set()
  if (body.length > MAX_REPORTED_TRADES) return { ok: false, reason: `the file has more than ${MAX_REPORTED_TRADES} rows: export a shorter period` }
  for (const rec of body) {
    const line = rec.line
    const fields = dropTrailingEmpty(rec.fields)
    if (fields.length !== cols.length) { errors.push({ line, message: `has ${fields.length} fields, the header has ${cols.length}` }); continue }
    const f = (c) => cell(fields[idx[c]])
    const account = f('Account')
    if (SIMULATED_ACCOUNT.test(account)) { excluded.push({ line, reason: `account "${account}" is NinjaTrader's backtest/playback history, not real trades` }); continue }
    const err = (m) => errors.push({ line, message: m })
    const before = errors.length
    if (!account) err('the Account column is empty')
    const known = parseNtInstrument(f('Instrument'))
    let instrument
    if (!known.error) instrument = { native: known.native, root: known.root, symbol: known.symbol, known: true }
    else if (known.unsupported && unknownInstrument(f('Instrument'))) instrument = { native: f('Instrument'), root: null, symbol: null, known: false }
    else { err(known.error); continue }
    const pos = f('Market pos.')
    const side = pos === 'Long' ? 'long' : pos === 'Short' ? 'short' : null
    if (!side) err(`Market pos. must be Long or Short (got "${pos}")`)
    const qty = ntQty(f('Qty')); if (qty.error) err(`Qty: ${qty.error}`)
    const ep = priceOf(f('Entry price'), instrument.root); if (ep.error) err(`Entry price: ${ep.error}`)
    const xp = priceOf(f('Exit price'), instrument.root); if (xp.error) err(`Exit price: ${xp.error}`)
    const et = ntInstant(f('Entry time'), zone, 'Entry time'); if (et.error) err(et.error)
    const xt = ntInstant(f('Exit time'), zone, 'Exit time'); if (xt.error) err(xt.error)
    const profit = ntMoney(f('Profit')); if (profit.error) err(`Profit: ${profit.error}`)
    const comm = ntMoney(f('Commission')); if (comm.error) err(`Commission: ${comm.error}`)
    const feeParts = feeColumns.map((c) => [c, ntMoney(f(c), { blankOk: true })])
    for (const [c, r] of feeParts) if (r.error) err(`${c}: ${r.error}`)
    if (errors.length > before) continue
    if (xt.ms < et.ms) { err('exit time is before entry time'); continue }
    for (const [c, r] of [['Entry time', et], ['Exit time', xt]]) if (r.ambiguous) warnings.push({ line, message: `${c}: "${f(c)}" happens twice in ${zone} (daylight-saving fall-back); the earlier one was used` })
    accounts.add(account)
    const ew = parseNtWallClock(f('Entry time')), xw = parseNtWallClock(f('Exit time'))
    const feeCents = feeColumns.length ? feeParts.reduce((a, [, r]) => a + (r.value ?? 0), 0) : null
    let computedGrossCents = null
    if (instrument.known) {
      const tickValueCents = Math.round(POINT_VALUES[instrument.root] * TICK_SIZES[instrument.root] * 100)
      computedGrossCents = (side === 'long' ? xp.ticks - ep.ticks : ep.ticks - xp.ticks) * tickValueCents * qty.value
    }
    trades.push({
      line, tradeNumber: f('Trade number'), instrument, side, qty: qty.value,
      entryPrice: ep.value, exitPrice: xp.value, entryMs: et.ms, exitMs: xt.ms, entryWall: wallOf(ew), exitWall: wallOf(xw), entryDate: wallOf(ew).slice(0, 10),
      ambiguousTime: Boolean(et.ambiguous || xt.ambiguous),
      profitCents: profit.value, commissionCents: comm.value, feeCents, feeParts: feeParts.map(([c, r]) => [c, r.value]),
      computedGrossCents, relation: null, grossCents: null, netCents: null,
      entryName: f('Entry name'), exitName: f('Exit name'), strategy: f('Strategy'), fileAccount: account,
    })
  }
  if (accounts.size > 1) errors.push({ line: null, message: `this file holds ${accounts.size} NinjaTrader accounts (${[...accounts].join(', ')}): export one account per file` })
  if (errors.length) return { ok: false, reason: `${errors.length === 1 ? 'a row' : `${errors.length} rows`} cannot be read (${errors[0].line != null ? `line ${errors[0].line}: ` : ''}${errors[0].message})`, errors, warnings }
  if (!trades.length) return { ok: false, reason: excluded.length ? 'every row is backtest / playback history: there are no real trades to keep' : 'the file holds no trades', warnings }

  // what "Profit" means in THIS file, from its own arithmetic
  for (const t of trades) {
    if (t.computedGrossCents == null) continue
    const costs = t.commissionCents + (t.feeCents ?? 0)
    t.relation = costs === 0 ? (t.profitCents === t.computedGrossCents ? 'equal' : 'neither')
      : t.profitCents === t.computedGrossCents - costs ? 'net' : t.profitCents === t.computedGrossCents ? 'gross' : 'neither'
  }
  const rel = new Set(trades.map((t) => t.relation).filter(Boolean))
  if (rel.has('neither')) {
    const n = trades.filter((t) => t.relation === 'neither').length
    return { ok: false, reason: `${n === 1 ? 'one trade\'s' : `${n} trades'`} Profit matches neither its prices nor its prices less the listed commission and fees, so the figures do not add up`, warnings, mismatched: trades.filter((t) => t.relation === 'neither').map((t) => t.line) }
  }
  if (rel.has('net') && rel.has('gross')) return { ok: false, reason: 'some trades\' Profit already has the listed costs taken off and others do not, so the file\'s Profit has no single meaning', warnings }
  // 'no-costs' only when NO row (an unrecognised instrument's included) lists any cost: a cost listed only beside an
  // unrecognised instrument cannot be checked, so the file's Profit is then kept "as reported"
  const anyCost = trades.some((t) => t.commissionCents !== 0 || (t.feeCents ?? 0) !== 0)
  const profitMeaning = !rel.size ? 'as-reported' : rel.has('net') ? 'net' : rel.has('gross') ? 'gross' : anyCost ? 'as-reported' : 'no-costs'
  for (const t of trades) {
    // an unrecognised instrument's Profit cannot be checked against its prices: it is kept as reported (gross / net null),
    // never given the meaning other rows of the file proved for themselves
    if (!t.instrument.known) continue
    const costs = t.commissionCents + (t.feeCents ?? 0)
    if (profitMeaning === 'net') { t.netCents = t.profitCents; t.grossCents = t.profitCents + costs }
    else if (profitMeaning === 'gross') { t.grossCents = t.profitCents; t.netCents = t.profitCents - costs }
    else if (profitMeaning === 'no-costs') { t.grossCents = t.profitCents; t.netCents = t.profitCents }
  }
  if (profitMeaning === 'as-reported') warnings.push({ line: null, message: rel.size
    ? 'costs are listed only beside instruments outside the supported list, so the Profit in this file cannot be checked against prices: it is kept "as reported", never called gross or net'
    : 'no instrument in this file is in the supported list, so its Profit cannot be checked against prices: it is kept "as reported", never called gross or net' })
  if (!feeColumns.length) warnings.push({ line: head.line, message: 'this export has no Clearing / Exchange / NFA fee columns (older NinjaTrader): only Commission is listed' })
  const unknown = [...new Set(trades.filter((t) => !t.instrument.known).map((t) => t.instrument.native))]
  if (unknown.length) warnings.push({ line: null, message: `${unknown.join(', ')}: not in the supported instrument list — kept and labelled "instrument not recognised"; no gross is computed from its prices` })

  const firstEntry = trades.reduce((m, t) => (t.entryMs < m.entryMs ? t : m), trades[0])
  const lastExit = trades.reduce((m, t) => (t.exitMs > m.exitMs ? t : m), trades[0])
  return {
    ok: true,
    warnings,
    draft: {
      platform: 'ninjatrader', reportType: REPORTED_TRADES_REPORT_ID, fileSha256: sha256Hex(text), sourceText: text, timeZone: zone,
      fileAccount: [...accounts][0], contentKey: contentKeyOf(trades), profitMeaning, feeColumns,
      coverage: { firstEntryMs: firstEntry.entryMs, lastExitMs: lastExit.exitMs, firstEntryWall: firstEntry.entryWall, lastExitWall: lastExit.exitWall },
      trades, excluded,
    },
  }
}

// The trade-level content, order-free: the same trades exported again (other trade numbers, other running totals, other
// row order or line endings) give the same key. Repeated identical trades count each time (a multiset).
function contentKeyOf(trades) {
  const rows = trades.map((t) => JSON.stringify([t.fileAccount, t.instrument.native, t.side, t.qty, t.entryPrice, t.exitPrice, t.entryMs, t.exitMs, t.profitCents, t.commissionCents, t.feeCents, t.entryName, t.exitName, t.strategy])).sort()
  return sha256Hex(JSON.stringify(rows))
}

export const reportedId = (account, fileSha256) => 'rt-' + sha256Hex(`${account}\u0000${fileSha256}`).slice(0, 12)
const cleanFileName = (n) => String(n || 'trades.csv').replace(new RegExp(UNSAFE_FILE.source, 'g'), '').slice(0, MAX_FILE_NAME) || 'trades.csv'

// draft + the trader's choices -> { record } | { error }
export function buildReportedRecord(draft, { account, fileName, savedAt }) {
  const acc = cell(account)
  if (!acc || acc.length > MAX_LABEL || UNSAFE_TEXT.test(acc)) return { error: 'choose the account this report is from (no "|" or control characters)' }
  const rec = assemble(draft, { id: reportedId(acc, draft.fileSha256), account: acc, fileName: cleanFileName(fileName), savedAt: String(savedAt) })
  const e = reportedRecordError(rec)
  return e ? { error: e } : { record: rec }
}
function assemble(draft, { id, account, fileName, savedAt }) {
  return cleanReportedTrades({
    id, platform: draft.platform, reportType: draft.reportType, account, fileAccount: draft.fileAccount, timeZone: draft.timeZone,
    fileName, fileSha256: draft.fileSha256, sourceText: draft.sourceText, contentKey: draft.contentKey, profitMeaning: draft.profitMeaning,
    feeColumns: draft.feeColumns, coverage: draft.coverage, trades: draft.trades, excluded: draft.excluded, savedAt,
  })
}

// Rebuild from the known fields only (unknown keys dropped), fixed key order.
const cleanTrade = (t) => ({
  line: t.line, tradeNumber: t.tradeNumber, instrument: { native: t.instrument.native, root: t.instrument.root, symbol: t.instrument.symbol, known: t.instrument.known },
  side: t.side, qty: t.qty, entryPrice: t.entryPrice, exitPrice: t.exitPrice, entryMs: t.entryMs, exitMs: t.exitMs, entryWall: t.entryWall, exitWall: t.exitWall,
  entryDate: t.entryDate, ambiguousTime: t.ambiguousTime, profitCents: t.profitCents, commissionCents: t.commissionCents, feeCents: t.feeCents,
  feeParts: (t.feeParts || []).map((p) => [p[0], p[1]]), computedGrossCents: t.computedGrossCents, relation: t.relation, grossCents: t.grossCents, netCents: t.netCents,
  entryName: t.entryName, exitName: t.exitName, strategy: t.strategy, fileAccount: t.fileAccount,
})
export const cleanReportedTrades = (r) => ({
  id: r.id, platform: r.platform, reportType: r.reportType, account: r.account, fileAccount: r.fileAccount, timeZone: r.timeZone,
  fileName: r.fileName, fileSha256: r.fileSha256, sourceText: r.sourceText, contentKey: r.contentKey, profitMeaning: r.profitMeaning,
  feeColumns: [...(r.feeColumns || [])],
  coverage: { firstEntryMs: r.coverage.firstEntryMs, lastExitMs: r.coverage.lastExitMs, firstEntryWall: r.coverage.firstEntryWall, lastExitWall: r.coverage.lastExitWall },
  trades: (r.trades || []).map(cleanTrade), excluded: (r.excluded || []).map((e) => ({ line: e.line, reason: e.reason })), savedAt: r.savedAt,
})

// ---- validation (store, archive, restore) -----------------------------------------------------------------------
// One stored record -> error string | null. The record must be EXACTLY what its own file yields under its own account,
// zone, file name and save time.
export function reportedRecordError(r) {
  const what = 'a saved Trades report'
  if (!r || typeof r !== 'object' || Array.isArray(r)) return `${what} is malformed`
  if (!ID_RE.test(String(r.id))) return `${what} id is malformed`
  if (typeof r.account !== 'string' || !r.account.trim() || r.account !== r.account.trim() || r.account.length > MAX_LABEL || UNSAFE_TEXT.test(r.account)) return `${what} account is malformed`
  if (typeof r.fileName !== 'string' || !r.fileName || r.fileName.length > MAX_FILE_NAME || UNSAFE_FILE.test(r.fileName)) return `${what} file name is malformed`
  if (typeof r.sourceText !== 'string' || !HEX64.test(String(r.fileSha256))) return `${what} file is missing`
  if (typeof r.savedAt !== 'string' || r.savedAt.length > 40 || Number.isNaN(Date.parse(r.savedAt))) return `${what} time is malformed`
  if (typeof r.timeZone !== 'string' || !isValidTimeZone(r.timeZone)) return `${what} time zone is malformed`
  if (!r.coverage || typeof r.coverage !== 'object' || !Array.isArray(r.trades)) return `${what} is malformed`
  if (sha256Hex(r.sourceText) !== r.fileSha256) return `${what} does not match its file fingerprint`
  if (reportedId(r.account, r.fileSha256) !== r.id) return `${what} id does not match its account and file`
  const re = readReportedTrades(r.sourceText, { timeZone: r.timeZone })
  if (!re.ok) return `${what} file cannot be read again (${re.reason})`
  let rebuilt, mine
  try { rebuilt = JSON.stringify(assemble(re.draft, r)); mine = JSON.stringify(cleanReportedTrades(r)) } catch { return `${what} is malformed` }
  if (rebuilt !== mine) return `${what}'s trades or figures do not match its own file`
  return null
}

// The whole list -> error | null; also enforces the admission rules on what is stored.
export function reportedTradesError(list) {
  if (list === undefined) return null
  if (!Array.isArray(list) || list.length > MAX_REPORTED_REPORTS) return 'saved Trades reports are malformed'
  const ok = []
  for (const r of list) {
    const e = reportedRecordError(r)
    if (e) return e
    if (ok.some((x) => x.id === r.id)) return 'two saved Trades reports share an id'
    if (admitReported(ok, r).kind !== 'new') return 'two saved Trades reports overlap or repeat each other'
    ok.push(r)
  }
  return null
}

// ---- admission --------------------------------------------------------------------------------------------------
// Coverage spans are compared to the millisecond, both ends included (a report ending at the instant the next begins is
// held: the shared instant could be one trade in both).
const overlaps = (a, b) => a.coverage.firstEntryMs <= b.coverage.lastExitMs && b.coverage.firstEntryMs <= a.coverage.lastExitMs
// existing records + an incoming record -> { kind: 'new' } | { kind: 'duplicate'|'other-account'|'conflict', with }
//   | { kind: 'overlap', with: [records] }
export function admitReported(existing, incoming) {
  const list = existing || []
  const sameFile = list.find((x) => x.fileSha256 === incoming.fileSha256)
  if (sameFile) return sameFile.account === incoming.account ? { kind: 'duplicate', with: sameFile } : { kind: 'other-account', with: sameFile }
  const sameTrades = list.find((x) => x.contentKey === incoming.contentKey)
  if (sameTrades) return sameTrades.account === incoming.account ? { kind: 'duplicate', with: sameTrades } : { kind: 'other-account', with: sameTrades }
  const mine = list.filter((x) => x.account === incoming.account)
  const sameSpan = mine.find((x) => x.coverage.firstEntryMs === incoming.coverage.firstEntryMs && x.coverage.lastExitMs === incoming.coverage.lastExitMs)
  if (sameSpan) return { kind: 'conflict', with: sameSpan }
  const over = mine.filter((x) => overlaps(x, incoming))
  if (over.length) return { kind: 'overlap', with: over }
  return { kind: 'new' }
}

// ---- coverage relationships (shown, never combined) ---------------------------------------------------------------
// What else in this history covers the same account and span: reconstructed trades (Tradovate / NinjaTrader Executions
// lots) and saved Performance summaries. -> { reconstructed: { count, files: [fileName] } | null, summaries: [summary] }
// Summaries state their period as NinjaTrader display-zone wall clock (no zone), compared with the trades' wall clock.
export function coverageRelations(record, state) {
  const { account, coverage } = record
  const lots = Object.values((state && state.lots) || {}).filter((l) => l.accountLabel === account && l.entryMs <= coverage.lastExitMs && l.exitMs >= coverage.firstEntryMs)
  const files = [...new Set(lots.map((l) => (state.imports || []).find((i) => i.importId === l.source.importId)).filter(Boolean).map((i) => i.fileName))]
  const from = coverage.firstEntryWall.slice(0, 16), to = coverage.lastExitWall.slice(0, 16)
  const summaries = ((state && state.platformSummaries) || []).filter((s) => s.account === account && s.period.start <= to && from <= s.period.end)
  return { reconstructed: lots.length ? { count: lots.length, files } : null, summaries }
}

// ---- analysis (ONLY these reported trades; one account at a time) -------------------------------------------------
export const reportedAccounts = (list) => [...new Set((list || []).map((r) => r.account))].sort()
// filters: { account, from?, to? ('YYYY-MM-DD', the entry date as the file writes it), instrument? (root, or native text
// for an unrecognised contract) } -> [{ ...trade, reportId, fileName, profitMeaning, account }] sorted by entry
export const instrumentKey = (t) => (t.instrument.known ? t.instrument.root : t.instrument.native)
export function reportedTradeList(list, { account, from = '', to = '', instrument = '' } = {}) {
  const out = []
  for (const r of list || []) {
    if (account && r.account !== account) continue
    for (const t of r.trades) {
      if (from && t.entryDate < from) continue
      if (to && t.entryDate > to) continue
      if (instrument && instrumentKey(t) !== instrument) continue
      out.push({ ...t, reportId: r.id, fileName: r.fileName, profitMeaning: r.profitMeaning, account: r.account })
    }
  }
  return out.sort((a, b) => a.entryMs - b.entryMs || a.line - b.line)
}
// trades (from reportedTradeList, ONE account) -> totals as reported. Profit is added only when every trade's report gives
// it the same meaning; gross / net only when every trade has them. Win share counts trades whose reported Profit > 0.
export function reportedStats(trades) {
  const n = trades.length
  const sumOrNull = (f) => (trades.every((t) => f(t) != null) ? trades.reduce((a, t) => a + f(t), 0) : null)
  const meanings = [...new Set(trades.map((t) => t.profitMeaning))]
  const winners = trades.filter((t) => t.profitCents > 0).length, losers = trades.filter((t) => t.profitCents < 0).length
  const feesStated = trades.filter((t) => t.feeCents != null).length
  return {
    // win share only when every trade's Profit has the same meaning (a gross winner can be a net loser)
    trades: n, winners, losers, even: n - winners - losers, winShare: n && meanings.length === 1 ? winners / n : null,
    profitMeaning: meanings.length === 1 ? meanings[0] : n ? 'mixed' : null,
    profitCents: meanings.length === 1 ? trades.reduce((a, t) => a + t.profitCents, 0) : null,
    grossCents: n ? sumOrNull((t) => t.grossCents) : null, netCents: n ? sumOrNull((t) => t.netCents) : null,
    commissionCents: trades.reduce((a, t) => a + t.commissionCents, 0),
    feeCents: feesStated ? trades.reduce((a, t) => a + (t.feeCents ?? 0), 0) : null, feesStatedIn: feesStated,
    contracts: trades.reduce((a, t) => a + t.qty, 0),
  }
}
export function reportedByInstrument(trades) {
  const keys = [...new Set(trades.map(instrumentKey))].sort()
  return keys.map((k) => {
    const ts = trades.filter((t) => instrumentKey(t) === k)
    return { instrument: k, known: ts[0].instrument.known, ...reportedStats(ts) }
  })
}

export const PROFIT_MEANING_TEXT = Object.freeze({
  net: 'Profit in this report is net: on every trade, Profit equals the gross from prices less the commission and fees listed beside it.',
  gross: 'Profit in this report is gross: on every trade, Profit equals the gross from prices; the commission and fees listed beside it are not yet taken off.',
  'no-costs': 'No commission or fee is listed, so Profit is both gross and net.',
  'as-reported': 'Profit in this report cannot be checked against prices (no instrument in it is in the supported list, or costs are listed only beside unrecognised instruments). It is kept as reported, not called gross or net.',
  mixed: 'These reports use Profit with different meanings (net in some, gross in others), so their Profit is not added together.',
})
export const REPORTED_LABEL = 'Source-reported matched trades — not execution-reconstructed flat-to-flat positions'
