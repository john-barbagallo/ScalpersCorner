// V2.3 adapter: NinjaTrader Desktop — Executions grid (Control Center or Trade Performance), exported to CSV.
// SAVE ENABLED WITH PER-FILL PROVENANCE (2026-11-20): execution-id stability is NOT assumed. Every fill is checked
// against the saved history by its native id AND an independent fingerprint (import/executionIdentity.js); anything they
// do not both agree on is held. See docs/cockpit2/NT_EXECUTIONS_IDENTITY.md.
//
// One row = one EXECUTION (fill): Instrument, Action (Buy/Sell), Quantity (contracts in this fill), Price, Time, ID
// (execution id), E/X, Position (the position AFTER the fill: "1 L", "2 S", "-" = flat), Order ID, Name, Commission
// (per fill), Rate (currency conversion; 1 = none), Account, Connection.
//
// This app pairs the fills into matched lots itself (FIFO, per account + contract) — EXECUTION-RECONSTRUCTED — and
// proves every step against NinjaTrader's own Position column. Nothing is guessed:
//   - row order is never trusted (exports can be sorted either way): fills are ordered by time, and fills in the SAME
//     second are ordered only where the Position column allows exactly one order that matters; otherwise that
//     contract's fills are excluded as ambiguous
//   - fills before the first flat point belong to a position opened before the export started; fills after the last
//     flat point belong to a position still open at the export's end: both are excluded with the reason
//   - a Position value that disagrees with the running position excludes that contract (the export is incomplete)
//   - Rate other than 1 means NinjaTrader converted currency: refused (no conversion without an explicit rate/date)
// No P&L is reported by this export: gross is computed from prices; commissions are the source's, per fill.

import { parseCsv } from '../../review/csv.js'
import { isValidTimeZone } from '../../review/time.js'
import { POINT_VALUES as POINT_VALUE_USD } from '../../instruments/registry.js'
import { ADAPTER_STATUS, EVIDENCE, PNL_MEANING, canonicalFromLot, rowFingerprint } from '../canonical.js'
import { tradingDayOf } from '../../review/time.js'
import { sourceFillId, NATIVE_ID_RE } from '../identity.js'
import { dropTrailingEmpty, parseNtInstrument, ntInstant, ntMoney, ntPrice, ntQty, TICK, SIMULATED_ACCOUNT } from './ninjatraderCommon.js'

const REQUIRED = Object.freeze(['Instrument', 'Action', 'Quantity', 'Price', 'Time', 'ID', 'E/X', 'Position', 'Order ID', 'Name', 'Commission', 'Rate', 'Account', 'Connection'])

export const ninjatraderExecutions = Object.freeze({
  id: 'ninjatrader-executions-v1',
  platform: 'ninjatrader',
  platformLabel: 'NinjaTrader Desktop',
  reportType: 'executions',
  reportLabel: 'Executions (CSV)',
  status: ADAPTER_STATUS.SUPPORTED_WITH_PROVENANCE,
  verifiedAgainst: 'documentation + public authentic simulation exports; execution-id stability is not assumed: each fill is checked against the saved history by native id and by an independent fingerprint, and disagreements are held',
  // fills carry an identity confidence (native-id / fingerprint / manual) - never "broker-verified"
  identity: 'execution',
  evidence: EVIDENCE.EXECUTION_RECONSTRUCTED,
  pnlMeaning: PNL_MEANING.UNKNOWN, // the export states no P&L at all
  requiredColumns: REQUIRED,
  needs: Object.freeze({ accountLabel: true, timeZone: true }),
  parse(text, meta = {}) { return parseExecutions(this, text, meta) },
})

// "1 L" -> 1, "2 S" -> -2, "-" -> 0
function parsePosition(raw) {
  const s = String(raw ?? '').trim()
  if (s === '-') return { value: 0 }
  const m = /^(\d+) ([LS])$/.exec(s)
  return m ? { value: m[2] === 'L' ? Number(m[1]) : -Number(m[1]) } : { error: `unreadable Position "${raw}"` }
}

function parseExecutions(adapter, text, meta) {
  const variant = { id: adapter.id, label: adapter.reportLabel }
  const errors = [], warnings = [], excluded = []
  const fail = (message, line = null) => ({ ok: false, variant, lots: [], records: [], excluded, errors: [{ line, message }], warnings, rowCount: 0 })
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
  if (missing.length) return fail(`not a NinjaTrader Executions export: missing ${missing.join(', ')}`, head.line)
  const idx = Object.fromEntries(cols.map((c, i) => [c, i]))

  // 1. rows -> fills (strict), duplicates by execution id
  const fills = [], byId = new Map(), accounts = new Set()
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
    const action = f('Action')
    const side = action === 'Buy' ? 'buy' : action === 'Sell' ? 'sell' : null
    if (!side) err(`Action must be Buy or Sell (got "${action}")`)
    const qty = ntQty(f('Quantity')); if (qty.error) err(`Quantity: ${qty.error}`)
    const px = ntPrice(f('Price'), inst.root); if (px.error) err(`Price: ${px.error}`)
    const t = ntInstant(f('Time'), timeZone, 'Time'); if (t.error) err(t.error)
    const pos = parsePosition(f('Position')); if (pos.error) err(pos.error)
    const comm = ntMoney(f('Commission')); if (comm.error) err(`Commission: ${comm.error}`)
    const id = f('ID'); if (!id) err('blank execution ID'); else if (!NATIVE_ID_RE.test(id)) err(`execution ID "${id.slice(0, 40)}" has an unexpected form (letters, digits, "-", "_" or "." only, at most 64)`)
    const rate = f('Rate')
    if (rate !== '' && !/^1(\.0+)?$/.test(rate)) err(`Rate ${rate}: NinjaTrader converted currency on this fill — not supported (no conversion without an explicit rate and date)`)
    if (errors.length > before) continue
    if (t.ambiguous) warnings.push({ line, message: `Time "${f('Time')}" happens twice in ${timeZone} (daylight-saving fall-back); the earlier one was used` })
    const fill = { id, side, qty: qty.value, price: px.value, ticks: px.ticks, ms: t.ms, posAfter: pos.value, orderId: f('Order ID'), name: f('Name'), ex: f('E/X'), commissionCents: comm.value, account, inst, line, text: rec.text, fields }
    const prev = byId.get(id)
    if (prev) {
      const same = prev.side === fill.side && prev.qty === fill.qty && prev.ticks === fill.ticks && prev.ms === fill.ms && prev.account === fill.account && prev.inst.symbol === fill.inst.symbol && prev.posAfter === fill.posAfter && prev.commissionCents === fill.commissionCents && prev.orderId === fill.orderId
      if (same) { warnings.push({ line, message: `execution ${id} repeats line ${prev.line} exactly: counted once` }); continue }
      errors.push({ line, message: `execution ID ${id} is reused with different values (line ${prev.line}) — the export cannot be trusted as is` })
      continue
    }
    byId.set(id, fill)
    fills.push(fill)
    accounts.add(account)
  }
  if (accounts.size > 1) errors.push({ line: null, message: `this file holds ${accounts.size} NinjaTrader accounts (${[...accounts].join(', ')}): export one account per file` })
  if (errors.length) return { ok: false, variant, lots: [], records: [], excluded, errors, warnings, rowCount: body.length }

  // 2. per contract: order by time (Position resolves same-second order), cut to flat-to-flat, FIFO pair
  const lots = [], records = [], segments = []
  const streams = new Map()
  for (const fl of fills) { const k = fl.inst.symbol; if (!streams.has(k)) streams.set(k, []); streams.get(k).push(fl) }
  let pairedCommissionCents = 0
  const commissionByDayCents = {} // the trading day (18:00 ET) of each PAIRED fill: what NinjaTrader charged on it, as exported
  const fileCommissionCents = fills.reduce((a, fl) => a + fl.commissionCents, 0)
  for (const [symbol, list] of streams) {
    const ordered = orderByPosition(list)
    if (ordered.error) { for (const fl of list) excluded.push({ line: fl.line, reason: `${symbol}: ${ordered.error}` }); continue }
    const seq = ordered.fills
    // position of each fill inside its own second, in the PROVEN order (the reconstruction keeps it; ids decide nothing)
    seq.forEach((fl, i) => { fl.tie = i && seq[i - 1].ms === fl.ms ? seq[i - 1].tie + 1 : 0 })
    // flat points: index after which the position is 0
    const firstFlat = seq.findIndex((fl) => fl.posAfter === 0)
    let lastFlat = -1
    for (let i = seq.length - 1; i >= 0; i--) if (seq[i].posAfter === 0) { lastFlat = i; break }
    const startPos = seq.length ? seq[0].posAfter - signed(seq[0]) : 0
    let from = 0
    if (startPos !== 0) {
      for (const fl of seq.slice(0, firstFlat + 1 || seq.length)) excluded.push({ line: fl.line, reason: `${symbol}: belongs to a position opened before the export starts (its opening fills are not in the file)` })
      from = firstFlat < 0 ? seq.length : firstFlat + 1
    }
    const to = lastFlat >= from ? lastFlat : from - 1
    for (const fl of seq.slice(Math.max(to + 1, from))) excluded.push({ line: fl.line, reason: `${symbol}: belongs to a position still open at the end of the export` })
    const cycle = seq.slice(from, to + 1)
    const queue = []
    let p = 0
    let seg = null // the flat-to-flat span in progress: { key, symbol, fillIds, lotKeys } (identity holds per span)
    for (const fl of cycle) {
      if (!seg) seg = { key: `${symbol}|${sourceFillId(adapter.platform, fl.id)}`, symbol, fillIds: [], lotKeys: [] }
      seg.fillIds.push(sourceFillId(adapter.platform, fl.id)); fl.segment = seg.key
      pairedCommissionCents += fl.commissionCents
      const day = tradingDayOf(fl.ms)
      commissionByDayCents[day] = (commissionByDayCents[day] || 0) + fl.commissionCents
      let left = fl.qty
      const dir = fl.side === 'buy' ? 1 : -1
      while (left > 0 && queue.length && Math.sign(p) === -dir) {
        const open = queue[0]
        const q = Math.min(left, open.left)
        const lot = makeLot(adapter, meta, accountLabel, open.fill, fl, q)
        lots.push(lot); seg.lotKeys.push(lot.lotKey)
        open.left -= q; left -= q; p += dir * q
        if (!open.left) queue.shift()
      }
      if (left > 0) { queue.push({ fill: fl, left }); p += dir * left }
      if (p !== fl.posAfter) throw new Error('position chain broke after ordering') // orderByPosition proved it
      if (p === 0) { segments.push(seg); seg = null }
    }
  }
  for (const lot of lots) {
    records.push(canonicalFromLot(lot, adapter, { ...meta, timeZoneSource: 'user-declared' }, {
      rowFingerprint: lot.fingerprint,
      nativeIds: { buyExecutionId: nativeOf(lot.buyFillId), sellExecutionId: nativeOf(lot.sellFillId), buyOrderId: lot.buyOrderId, sellOrderId: lot.sellOrderId },
      reportedFeeCents: null, // commissions are per FILL in this export (summed in pairedCommissionCents), never re-split per lot
      ambiguities: ['times read in the zone you chose: the export does not state one', 'pairing is FIFO by this app, checked against NinjaTrader\'s Position column'],
    }))
  }
  // sourceText: the file VERBATIM — a saved history re-reads it (its sha-256 is the import id), never a re-typed copy
  // every accepted fill with what identity checking needs (segment null = left out of pairing: an export edge or an
  // unprovable order). Nothing here decides identity: import/executionIdentity.js does, against the saved history.
  const executions = fills.map((fl) => ({
    fillId: sourceFillId(adapter.platform, fl.id), nativeId: fl.id, line: fl.line, fileAccount: fl.account, symbol: fl.inst.symbol,
    side: fl.side, qty: fl.qty, ticks: fl.ticks, price: fl.price, ms: fl.ms, posAfter: fl.posAfter, ex: fl.ex, orderId: fl.orderId, segment: fl.segment || null,
  }))
  return { ok: true, variant, platform: adapter.platform, lots, records, excluded, errors, warnings, rowCount: body.length, headerText: head.text, sourceText: String(text), fileAccounts: [...accounts], fileCommissionCents, pairedCommissionCents, commissionByDayCents, executions, segments }
}

const nativeOf = (id) => String(id).slice(String(id).indexOf(':') + 1)
const signed = (fl) => (fl.side === 'buy' ? fl.qty : -fl.qty)

// Order one contract's fills by time; within a second, by the Position chain. -> { fills } | { error }
// The position before the export is unknown: every starting position that the first second allows is tried against
// the WHOLE file, and exactly one must make the chain add up (later fills usually rule the others out).
function orderByPosition(list) {
  const byMs = [...list].sort((a, b) => a.ms - b.ms)
  const groups = []
  for (let i = 0; i < byMs.length;) {
    let j = i
    while (j < byMs.length && byMs[j].ms === byMs[i].ms) j++
    groups.push(byMs.slice(i, j)); i = j
  }
  if (!groups.length) return { fills: [] }
  const run = (start) => {
    const out = []
    let p = start
    for (const g of groups) { const r = chain(g, p); if (r.error) return r; out.push(...r.fills); p = r.end }
    return { fills: out }
  }
  const starts = [...new Set(groups[0].map((fl) => fl.posAfter - signed(fl)))]
  const runs = starts.map(run)
  const ok = runs.filter((r) => !r.error)
  if (ok.length === 1) return ok[0]
  if (ok.length > 1) return { error: 'the first fills share one second and their order cannot be proven from the Position column' }
  return runs[0]
}

// Fills of ONE second, starting from position p: every step must land on the fill's own Position. When two fills
// could come next and they differ in side or price (the order changes FIFO pairing and P&L) -> ambiguous.
function chain(group, p) {
  const left = [...group], out = []
  while (left.length) {
    const cands = left.filter((fl) => p + signed(fl) === fl.posAfter)
    if (!cands.length) return { error: `the Position column does not add up at ${new Date(group[0].ms).toISOString()} (fills missing from the export?)` }
    const distinct = new Set(cands.map((fl) => `${fl.side}|${fl.ticks}|${fl.qty}`))
    if (distinct.size > 1) return { error: 'several fills in one second could come in more than one order (different side or price): pairing would be a guess' }
    const pick = cands.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] // identical fills: order changes nothing but the ids
    out.push(pick); left.splice(left.indexOf(pick), 1); p = pick.posAfter
  }
  return { fills: out, end: p }
}

function makeLot(adapter, meta, accountLabel, open, close, qty) {
  const buy = open.side === 'buy' ? open : close
  const sell = open.side === 'buy' ? close : open
  const root = open.inst.root
  const tickValueCents = Math.round(POINT_VALUE_USD[root] * TICK[root] * 100)
  const direction = open.side === 'buy' ? 'long' : 'short'
  const fp = rowFingerprint(adapter.platform, adapter.reportType, [buy.id, sell.id, String(qty)])
  // ids are NAMESPACED by platform ("ninjatrader:<ID>"): NinjaTrader's own execution ids, never invented, and never able
  // to collide with a Tradovate fill id (bare digits) in the store, the reconstruction or another history's lookup
  const buyId = sourceFillId(adapter.platform, buy.id), sellId = sourceFillId(adapter.platform, sell.id)
  return {
    lotKey: `${buyId}|${sellId}`, fingerprint: fp, platform: adapter.platform,
    accountLabel, symbol: open.inst.symbol, root, tick: TICK[root], pointValue: POINT_VALUE_USD[root], tickValueCents,
    buyFillId: buyId, sellFillId: sellId, buyOrderId: buy.orderId, sellOrderId: sell.orderId, buyTie: buy.tie, sellTie: sell.tie,
    qty, buyPrice: buy.price, sellPrice: sell.price, buyMs: buy.ms, sellMs: sell.ms, direction, directionFromIdOrder: false,
    entryMs: open.ms, exitMs: close.ms,
    grossCents: (sell.ticks - buy.ticks) * tickValueCents * qty,
    reportedPnlCents: null,
    source: { importId: meta.importId ?? null, fileName: meta.fileName ?? '', line: close.line, text: close.text, lines: [open.line, close.line] },
  }
}
