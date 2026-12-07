// NinjaTrader Executions — EXECUTION IDENTITY with per-fill provenance. PURE (no React, no storage, no network).
//
// NinjaTrader documents its execution ID as "a unique identifier for the execution"; it does NOT say the same execution
// keeps the same ID in a later export. So a saved fill's identity is never ASSUMED from its ID alone. Every fill of a new
// export is checked against the saved history (same account label) in two independent ways:
//
//   1. native id    "ninjatrader:<ID>" (identity.js). The same ID already saved with the same economics (the file's
//                   Account, exact contract, side, time to the second, price, quantity) = the same fill: never added again.
//                   The same ID with DIFFERENT economics = CONFLICT: held, the saved fill is kept, never replaced.
//   2. fingerprint  SHA-256 of (account label, the file's Account, exact contract, side, time to the second, price in
//                   ticks, quantity). Deliberately LOOSE: NinjaTrader's Position, E/X and Order ID are shown as evidence
//                   but are not part of it (their stability between exports is unverified too, and a fingerprint that is
//                   too strict would miss a re-numbered fill and count it twice — the dangerous direction).
//                   Fingerprints are compared as MULTISETS: legitimate identical fills (same second, price, size) keep
//                   their own ids and are never collapsed.
//
// A fill whose ID is NEW but whose fingerprint matches saved fills whose IDs are not in this file ("native id changed")
// is HELD for the trader: "same execution" (keep the saved fill, link the new id as manually reconciled) or "different
// execution" (add it). Unequal counts on either side = ambiguous multiplicity: held, no guess.
//
// Isolation unit = one FLAT-TO-FLAT span of one contract in the file (the adapter proved it with the Position column; FIFO
// never pairs across it). A problem holds only that span; every other span of the file is saved or skipped on its own.
//
// Provenance of every saved fill (never "broker-verified": nothing here comes from a broker statement):
//   'native-id'   the same ID with the same economics was seen in two or more exports (verified against itself)
//   'fingerprint' seen in one export so far: identity rests on the source's own row (ID + fingerprint within the file)
//   'manual'      the trader reconciled it (linked a re-numbered ID to it, or said a fingerprint twin is a different fill)

import { sha256Hex } from '../review/sha256.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { platformOfLot } from './identity.js'

export const PROVENANCE = Object.freeze({ NATIVE_ID: 'native-id', FINGERPRINT: 'fingerprint', MANUAL: 'manual' })
export const PROVENANCE_LABEL = Object.freeze({
  'native-id': 'native ID, seen consistently in 2+ exports',
  fingerprint: 'source fingerprint, one export so far',
  manual: 'reconciled by you',
})
const RANK = { manual: 0, fingerprint: 1, 'native-id': 2 }
export const weakest = (a, b) => (RANK[a] <= RANK[b] ? a : b)

export const EXEC_ADAPTER_ID = ninjatraderExecutions.id
export const isExecutionImport = (imp) => Boolean(imp) && imp.variantId === EXEC_ADAPTER_ID && imp.sourceText != null

// TIME-ZONE CONSISTENCY (financial review M1). NinjaTrader writes no zone, so every time — and with it every fingerprint —
// depends on the zone the trader picks. The same fills re-numbered by NinjaTrader AND read in another zone match neither
// by ID nor by fingerprint and would be counted a second time. So a NinjaTrader Executions file read in a zone that
// differs from ANY earlier NinjaTrader Executions import of the same account label is HELD WHOLE (nothing of it is saved)
// unless the trader explicitly confirms this file's zone: meta.confirmTimeZone === meta.timeZone (a confirmation is bound
// to the zone it was given for, so changing the zone again un-confirms it). The confirmation is recorded on the import
// (record.timeZoneConfirmed). Tradovate files carry their own offsets and are never held by this.
// -> null | { earlier: [{ importId, fileName, timeZone }], zones: [zone], message }
export function executionZoneHold(state, meta) {
  const earlier = state.imports.filter((i) => isExecutionImport(i) && i.accountLabel === meta.accountLabel && i.timeZone !== meta.timeZone)
  if (!earlier.length) return null
  const zones = [...new Set(earlier.map((i) => i.timeZone))]
  if (meta.confirmTimeZone === meta.timeZone) return null
  const message = `this account's earlier NinjaTrader exports were read as ${zones.join(' and ')}; read this one the same way, or confirm that this export's times really are ${meta.timeZone} (a different zone shifts every time, so fills already saved would not be recognised and a round trip could be counted twice). Nothing was saved`
  return { earlier: earlier.map((i) => ({ importId: i.importId, fileName: i.fileName, timeZone: i.timeZone })), zones, message }
}

// the economic identity of a fill, as comparable fields and as a fingerprint
const econ = (e) => ({ fileAccount: e.fileAccount ?? null, symbol: e.symbol, side: e.side, sec: Math.floor(e.ms / 1000), ticks: e.ticks, qty: e.qty })
export function executionFingerprint(accountLabel, e) {
  const c = econ(e)
  return sha256Hex(JSON.stringify(['nt-exec-fp-v1', String(accountLabel), c.fileAccount, c.symbol, c.side, c.sec, c.ticks, c.qty]))
}
const FIELD_LABEL = { fileAccount: 'account', symbol: 'contract', side: 'side', sec: 'time', ticks: 'price', qty: 'quantity' }
function econDiff(a, b) {
  const x = econ(a), y = econ(b)
  return Object.keys(FIELD_LABEL).filter((k) => !(k === 'fileAccount' && (x[k] == null || y[k] == null)) && x[k] !== y[k]).map((k) => FIELD_LABEL[k])
}

// One saved import's file, re-read (cached per import record object: records are immutable in the store).
const CACHE = new WeakMap()
export function readImport(imp) {
  if (!isExecutionImport(imp)) return null
  if (CACHE.has(imp)) return CACHE.get(imp)
  const p = ninjatraderExecutions.parse(imp.sourceText, { importId: imp.importId, fileName: imp.fileName, accountLabel: imp.accountLabel, timeZone: imp.timeZone })
  const out = p.ok ? { parsed: p, byFill: new Map(p.executions.map((e) => [e.fillId, e])), lotByKey: new Map(p.lots.map((l) => [l.lotKey, l])) } : null
  CACHE.set(imp, out)
  return out
}

// Saved NinjaTrader fills of one account label, rebuilt from the saved LOTS (what the history actually counts), with the
// owner file's row as evidence. -> Map fillId -> { fillId, nativeId, symbol, side, ms, ticks, qty, fileAccount, posAfter, ex, orderId, line, fileName, importId }
export function savedFills(state, accountLabel) {
  const out = new Map()
  const imports = new Map(state.imports.map((i) => [i.importId, i]))
  for (const lot of Object.values(state.lots)) {
    if (lot.accountLabel !== accountLabel || platformOfLot(lot) !== 'ninjatrader') continue
    for (const [id, side, price, ms] of [[lot.buyFillId, 'buy', lot.buyPrice, lot.buyMs], [lot.sellFillId, 'sell', lot.sellPrice, lot.sellMs]]) {
      const f = out.get(id)
      if (f) { f.qty += lot.qty; continue }
      const imp = imports.get(lot.source.importId)
      const row = readImport(imp)?.byFill.get(id) || null
      out.set(id, {
        fillId: id, nativeId: id.slice(id.indexOf(':') + 1), symbol: lot.symbol, side, ms, ticks: Math.round(price / lot.tick), qty: lot.qty,
        fileAccount: row ? row.fileAccount : null, posAfter: row ? row.posAfter : null, ex: row ? row.ex : null, orderId: row ? row.orderId : null,
        line: row ? row.line : null, fileName: imp ? imp.fileName : '', importId: lot.source.importId,
      })
    }
  }
  return out
}

export const linksOf = (state) => state.identityLinks || []

// Classify one parsed export against the history.
// -> { segments: [{ key, symbol, status, reason, fills, lotKeys, choices }], admitLotKeys: Set, counts, twins }
//   segment status: 'new' (saved) | 'saved' (already in the history) | 'linked' (already reconciled by the trader) |
//                   'conflict' | 'id-changed' | 'ambiguous' | 'partial' (held)
//   fill status:    'new' | 'saved' | 'linked' | 'conflict' | 'id-changed' | 'ambiguous'
export function classifyExecutions(state, parsed, meta) {
  const accountLabel = meta.accountLabel
  const saved = savedFills(state, accountLabel)
  const links = linksOf(state).filter((l) => l.accountLabel === accountLabel)
  const alias = new Map(links.filter((l) => l.kind === 'same').map((l) => [l.fillId, l.savedFillId]))
  const execs = parsed.executions || []
  const fileIds = new Set(execs.map((e) => e.fillId))
  const fp = new Map(execs.map((e) => [e.fillId, executionFingerprint(accountLabel, e)]))
  // twins INSIDE the file: identical fingerprints under different ids (legitimate identical fills — kept separate)
  const inFile = new Map()
  for (const e of execs) inFile.set(fp.get(e.fillId), (inFile.get(fp.get(e.fillId)) || 0) + 1)
  const twins = [...inFile.values()].filter((n) => n > 1).reduce((a, n) => a + n, 0)

  const fills = new Map()
  const candidates = []
  for (const e of execs) {
    if (!e.segment) continue
    const f = { fillId: e.fillId, nativeId: e.nativeId, line: e.line, segment: e.segment, fp: fp.get(e.fillId), row: e, status: null, savedFillId: null, reason: '' }
    fills.set(e.fillId, f)
    if (alias.has(e.fillId) && saved.has(alias.get(e.fillId))) { f.status = 'linked'; f.savedFillId = alias.get(e.fillId); continue }
    const s = saved.get(e.fillId)
    if (s) {
      const diff = econDiff(s, e)
      if (diff.length) { f.status = 'conflict'; f.reason = `execution ${e.nativeId} is already saved (${s.fileName || 'an earlier export'}${s.line ? `, line ${s.line}` : ''}) with a different ${diff.join(', ')} — the saved fill is kept, never replaced` }
      else f.status = 'saved'
      continue
    }
    candidates.push(f)
  }
  // multiset comparison per fingerprint: new-id fills in this file vs saved fills whose ids this file does not contain
  const linkedTargets = new Set([...alias.entries()].filter(([a]) => fileIds.has(a)).map(([, t]) => t))
  const free = new Map()
  for (const s of saved.values()) {
    if (fileIds.has(s.fillId) || linkedTargets.has(s.fillId)) continue
    const k = executionFingerprint(accountLabel, s)
    if (!free.has(k)) free.set(k, [])
    free.get(k).push(s)
  }
  const newByFp = new Map()
  for (const f of candidates) { if (!newByFp.has(f.fp)) newByFp.set(f.fp, []); newByFp.get(f.fp).push(f) }
  for (const [k, list] of newByFp) {
    const pool = (free.get(k) || []).slice().sort((a, b) => a.ms - b.ms || (a.fillId < b.fillId ? -1 : 1))
    if (!pool.length) { for (const f of list) f.status = 'new'; continue }
    if (pool.length === list.length) {
      list.slice().sort((a, b) => a.row.ms - b.row.ms || a.line - b.line).forEach((f, i) => {
        const s = pool[i]
        f.status = 'id-changed'; f.savedFillId = s.fillId
        const evidence = [s.posAfter != null ? (s.posAfter === f.row.posAfter ? 'Position matches' : 'Position differs') : null, s.ex != null ? (s.ex === f.row.ex ? 'E/X matches' : 'E/X differs') : null, s.orderId != null ? (s.orderId === f.row.orderId ? 'Order ID matches' : 'Order ID differs') : null].filter(Boolean)
        f.positionMatches = s.posAfter != null && s.posAfter === f.row.posAfter
        f.reason = `execution ${f.nativeId} is new, but saved execution ${s.nativeId} (${s.fileName || 'an earlier export'}${s.line ? `, line ${s.line}` : ''}) has the same account, contract, side, time to the second, price and quantity${evidence.length ? ` (${evidence.join(', ')})` : ''} — NinjaTrader may have re-numbered it`
      })
      continue
    }
    for (const f of list) {
      f.status = 'ambiguous'
      f.reason = `${list.length} new execution${list.length === 1 ? '' : 's'} in this file and ${pool.length} saved fill${pool.length === 1 ? '' : 's'} share the same account, contract, side, second, price and quantity — which are the same cannot be told`
    }
  }

  const segments = (parsed.segments || []).map((seg) => {
    const fs = seg.fillIds.map((id) => fills.get(id)).filter(Boolean)
    const st = new Set(fs.map((f) => f.status))
    const has = (x) => st.has(x)
    let status, reason = '', choices = []
    if (has('conflict')) { status = 'conflict'; reason = fs.find((f) => f.status === 'conflict').reason }
    else if (has('ambiguous')) { status = 'ambiguous'; reason = fs.find((f) => f.status === 'ambiguous').reason }
    else if (has('id-changed')) {
      status = 'id-changed'; reason = fs.filter((f) => f.status === 'id-changed').map((f) => f.reason).join('; ')
      const others = fs.filter((f) => f.status !== 'id-changed')
      if (others.every((f) => f.status === 'saved' || f.status === 'linked')) choices.push('same')
      if (others.every((f) => f.status === 'new')) choices.push('different')
      if (!choices.length) reason += '. This round trip also mixes saved fills with fills the history does not have, so neither answer fits: replace the imported report instead'
    } else if (has('new') && (has('saved') || has('linked'))) { status = 'partial'; reason = 'this round trip mixes fills already saved with fills the history does not have — the export and the history disagree about it' }
    else if (has('linked')) status = 'linked'
    else if (has('saved')) {
      // the same fills must pair into the same saved lots; otherwise adding them would count a fill twice
      const missing = seg.lotKeys.filter((k) => !state.lots[`${accountLabel}::${k}`])
      if (missing.length) { status = 'partial'; reason = 'these fills are saved, but paired differently in the history — the round trip is held' } else status = 'saved'
    } else status = 'new'
    return { key: seg.key, symbol: seg.symbol, status, reason, choices, fills: fs, lotKeys: seg.lotKeys.slice() }
  })
  const HELD = new Set(['conflict', 'id-changed', 'ambiguous', 'partial'])
  const admitLotKeys = new Set(segments.filter((s) => s.status === 'new' || s.status === 'saved').flatMap((s) => s.lotKeys))
  const count = (pred) => segments.filter(pred).reduce((a, s) => a + s.fills.length, 0)
  return {
    segments,
    held: segments.filter((s) => HELD.has(s.status)),
    admitLotKeys,
    counts: { newFills: count((s) => s.status === 'new'), savedFills: count((s) => s.status === 'saved' || s.status === 'linked'), heldFills: count((s) => HELD.has(s.status)), heldSpans: segments.filter((s) => HELD.has(s.status)).length },
    twins,
  }
}

// Held spans of every saved NinjaTrader Executions import, re-checked against the history as it is NOW.
// -> [{ importId, fileName, accountLabel, segment }]
export function heldExecutions(state) {
  const out = []
  for (const imp of state.imports) {
    const r = readImport(imp)
    if (!r) continue
    const c = classifyExecutions(state, r.parsed, imp)
    for (const s of c.held) out.push({ importId: imp.importId, fileName: imp.fileName, accountLabel: imp.accountLabel, segment: s })
  }
  return out
}

// Identity provenance of every saved NinjaTrader fill. -> Map "<account>::<fillId>" -> { level, exports, aliases }
export function fillProvenance(state) {
  const out = new Map()
  const labels = [...new Set(Object.values(state.lots).filter((l) => platformOfLot(l) === 'ninjatrader').map((l) => l.accountLabel))]
  for (const label of labels) {
    const saved = savedFills(state, label)
    const seen = new Map()
    for (const imp of state.imports) {
      if (imp.accountLabel !== label) continue
      const r = readImport(imp)
      if (!r) continue
      for (const [id, s] of saved) {
        const e = r.byFill.get(id)
        if (e && !econDiff(s, e).length) { if (!seen.has(id)) seen.set(id, new Set()); seen.get(id).add(imp.importId) }
      }
    }
    const links = linksOf(state).filter((l) => l.accountLabel === label)
    for (const id of saved.keys()) {
      const exports = seen.has(id) ? seen.get(id).size : 1
      const aliases = links.filter((l) => l.kind === 'same' && l.savedFillId === id).map((l) => l.fillId)
      const manual = aliases.length > 0 || links.some((l) => l.kind === 'distinct' && l.fillId === id)
      out.set(`${label}::${id}`, { level: manual ? PROVENANCE.MANUAL : exports >= 2 ? PROVENANCE.NATIVE_ID : PROVENANCE.FINGERPRINT, exports, aliases })
    }
  }
  return out
}

export function lotProvenance(prov, lot) {
  const a = prov.get(`${lot.accountLabel}::${lot.buyFillId}`), b = prov.get(`${lot.accountLabel}::${lot.sellFillId}`)
  return a && b ? weakest(a.level, b.level) : null
}

// Counts for the manifest and the UI: null when the history holds no NinjaTrader Executions fill (so every other history's
// manifest, payload and checksum stay byte for byte as before).
export function identitySummary(state) {
  const prov = fillProvenance(state)
  if (!prov.size) return null
  const fills = { 'native-id': 0, fingerprint: 0, manual: 0 }
  for (const p of prov.values()) fills[p.level]++
  const lots = { 'native-id': 0, fingerprint: 0, manual: 0 }
  for (const lot of Object.values(state.lots)) { const l = lotProvenance(prov, lot); if (l) lots[l]++ }
  return { fills, lots }
}
