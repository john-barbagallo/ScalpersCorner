// Trade Review Lab — in-memory session state for imports. PURE (every function returns a NEW state).
//
// Source records are immutable once imported: a lot is never edited or overwritten. Re-importing the same
// file is a no-op; overlapping exports union by (account, lotKey); a key seen twice with DIFFERENT content
// is a conflict that blocks reconciliation (both rows shown), never a silent overwrite. User decisions
// (ideas, annotations) and externally supplied figures (fees, report totals) live beside the source records,
// never inside them.

import { lotUid } from './reconstruct.js'
import { classifyExecutions, executionZoneHold } from '../import/executionIdentity.js'

export function emptyState() {
  return {
    imports: [],
    lots: {}, // lotUid -> lot (first-seen copy; immutable)
    lotImports: {}, // lotUid -> [importId] every import that contained it
    duplicates: [], // exact repeats inside ONE file: { lotUid, importId, line, firstLine }
    conflicts: [], // same key, different content: { lotUid, kept: {fileName,line,text}, other: {...} }
    decisions: { ideas: {}, nextIdeaNo: 1, tripNotes: {} },
    external: { reportRows: null, reportGrossCents: null, reportFeesCents: null, reportNote: '', dayFeesCents: {} },
  }
}

const SAME_FIELDS = ['symbol', 'buyFillId', 'sellFillId', 'qty', 'buyPrice', 'sellPrice', 'buyMs', 'sellMs', 'reportedPnlCents']
const sameLot = (a, b) => SAME_FIELDS.every((k) => a[k] === b[k])
const where = (lot) => ({ importId: lot.source.importId, fileName: lot.source.fileName, line: lot.source.line, text: lot.source.text })

// Add a parsed import (parsePerformanceCsv result).
//   meta: { importId, fileName, accountLabel, timeZone }
// -> { state, notice: { level: 'ok'|'info'|'warn'|'error', message } }
export function addImport(state, parsed, meta) {
  if (!parsed || !parsed.ok) {
    const n = parsed ? parsed.errors.length : 0
    return { state, notice: { level: 'error', message: `Import rejected — ${n} problem${n === 1 ? '' : 's'} found; nothing was imported.` } }
  }
  if (state.imports.some((i) => i.importId === meta.importId)) {
    return { state, notice: { level: 'info', message: `${meta.fileName} was already imported (identical file) — nothing changed.` } }
  }

  // NinjaTrader Executions read in another zone than this account's earlier NinjaTrader Executions imports: held WHOLE
  // until the trader confirms this zone (import/executionIdentity.js executionZoneHold). Nothing is saved.
  const zoneHold = parsed.executions ? executionZoneHold(state, meta) : null
  if (zoneHold) return { state, zoneHold, notice: { level: 'error', message: `${meta.fileName} was not imported: ${zoneHold.message}.` } }

  const lots = { ...state.lots }
  const lotImports = { ...state.lotImports }
  const duplicates = [...state.duplicates]
  const conflicts = [...state.conflicts]
  const seenInFile = new Map()
  let added = 0, alreadyKnown = 0

  // the same fills filed under a different account label = the same account imported twice under two names
  const otherAccountKeys = new Map()
  for (const l of Object.values(state.lots)) if (l.accountLabel !== meta.accountLabel) otherAccountKeys.set(l.lotKey, l)

  // NinjaTrader Executions (parsed.executions present): only flat-to-flat spans whose every fill agrees with the history by
  // native id AND fingerprint reach the lots below; the rest are HELD (import/executionIdentity.js) — never added, never a
  // store conflict that would block the whole history. A Tradovate import has no `executions`: unchanged.
  const identity = parsed.executions ? classifyExecutions(state, parsed, meta) : null
  const incoming = identity ? parsed.lots.filter((l) => identity.admitLotKeys.has(l.lotKey)) : parsed.lots
  for (const lot of incoming) {
    const uid = lotUid(lot)
    const other = otherAccountKeys.get(lot.lotKey)
    if (other) {
      conflicts.push({ lotUid: uid, reason: `the same fills are already imported under account "${other.accountLabel}"`, kept: where(other), other: where(lot) })
      continue
    }
    const firstInFile = seenInFile.get(uid)
    if (firstInFile) {
      if (sameLot(firstInFile, lot)) duplicates.push({ lotUid: uid, importId: meta.importId, fileName: meta.fileName, line: lot.source.line, firstLine: firstInFile.source.line })
      else conflicts.push({ lotUid: uid, reason: 'the same fill pair appears twice in this file with different values', kept: where(firstInFile), other: where(lot) })
      continue
    }
    seenInFile.set(uid, lot)
    const existing = lots[uid]
    if (existing) {
      if (sameLot(existing, lot)) { lotImports[uid] = [...lotImports[uid], meta.importId]; alreadyKnown++ }
      else conflicts.push({ lotUid: uid, reason: 'a previous import has this fill pair with different values', kept: where(existing), other: where(lot) })
      continue
    }
    lots[uid] = lot
    lotImports[uid] = [meta.importId]
    added++
  }

  const ms = parsed.lots.flatMap((l) => [l.buyMs, l.sellMs])
  const record = {
    importId: meta.importId,
    fileName: meta.fileName,
    accountLabel: meta.accountLabel,
    timeZone: meta.timeZone,
    variantId: parsed.variant ? parsed.variant.id : null,
    header: parsed.headerText ?? null, // verbatim header line (history archive re-parses stored rows with it)
    rowCount: parsed.rowCount,
    firstMs: ms.length ? Math.min(...ms) : null,
    lastMs: ms.length ? Math.max(...ms) : null,
    // V2.3: a report that states no P&L at all (NinjaTrader Executions) records null, never a made-up 0
    reportedGrossCents: parsed.lots.some((l) => l.reportedPnlCents == null) ? null : parsed.lots.reduce((a, l) => a + l.reportedPnlCents, 0),
    computedGrossCents: parsed.lots.reduce((a, l) => a + l.grossCents, 0),
    added,
    alreadyKnown,
    warnings: parsed.warnings,
  }
  // V2.3: another platform's import keeps its file VERBATIM (a saved history re-reads it; its sha-256 is the import id),
  // its platform, and the commissions the export itself states (shown with that provenance; never typed fees).
  // A Tradovate import gets none of these keys, so its record, archive and checksums are exactly as before.
  if (parsed.sourceText != null) {
    record.platform = parsed.platform
    record.sourceText = parsed.sourceText
    if (parsed.commissionByDayCents) record.suppliedCommissionCents = { total: parsed.pairedCommissionCents, byDay: { ...parsed.commissionByDayCents } }
  }
  // the trader's explicit confirmation of a zone that differs from this account's earlier NinjaTrader Executions imports
  if (parsed.executions && meta.confirmTimeZone === meta.timeZone) {
    const was = executionZoneHold(state, { ...meta, confirmTimeZone: null })
    if (was) record.timeZoneConfirmed = { earlierZones: was.zones.slice().sort(), at: String(meta.confirmedAt || '') }
  }

  const tzClash = state.imports.find((i) => i.accountLabel === meta.accountLabel && i.timeZone !== meta.timeZone)
  const next = { ...state, imports: [...state.imports, record], lots, lotImports, duplicates, conflicts }
  const parts = [`${meta.fileName}: ${parsed.rowCount} rows read, ${added} new`]
  if (alreadyKnown) parts.push(`${alreadyKnown} already imported`)
  if (identity && identity.counts.heldFills) parts.push(`${identity.counts.heldFills} fill${identity.counts.heldFills === 1 ? '' : 's'} held for your decision (see Held executions)`)
  if (tzClash) parts.push(`WARNING: an earlier file for this account was read as ${tzClash.timeZone}, this one as ${meta.timeZone}`)
  const level = conflicts.length > state.conflicts.length || tzClash || (identity && identity.counts.heldFills) ? 'warn' : 'ok'
  return { state: next, notice: { level, message: parts.join(' · ') } }
}

export const allLots = (state) =>
  Object.values(state.lots).sort((a, b) => a.entryMs - b.entryMs || (a.lotKey < b.lotKey ? -1 : 1))

// Externally supplied figures (from Tradovate's on-screen summary, typed by the owner). Cents or null.
const EXT_KEYS = ['reportRows', 'reportGrossCents', 'reportFeesCents', 'reportNote']
export function setExternal(state, patch) {
  const ext = { ...state.external }
  for (const k of EXT_KEYS) if (k in patch) ext[k] = patch[k]
  return { ...state, external: ext }
}

// Known fees for one trading day (cents, >= 0), or null to clear. Never derived — only entered.
export function setDayFee(state, day, cents) {
  const dayFeesCents = { ...state.external.dayFeesCents }
  if (cents == null) delete dayFeesCents[day]
  else dayFeesCents[day] = cents
  return { ...state, external: { ...state.external, dayFeesCents } }
}

export const setDecisions = (state, decisions) => ({ ...state, decisions })

// V1.2: the broker summaries the trader typed (brokerSummary.js) — an OPTIONAL top-level list (absent = none, so a
// history without any is stored exactly as before V1.2). Replaced as a whole list; the caller validates it.
export const brokerSummariesOf = (state) => state.brokerSummaries || []
export function setBrokerSummaries(state, list) {
  const next = { ...state }
  if (list && list.length) next.brokerSummaries = list
  else delete next.brokerSummaries
  return next
}

// Saved platform PERFORMANCE SUMMARIES (platformSummary.js): aggregate reports kept BESIDE the trades — an OPTIONAL
// top-level list (absent = none: a history without any is stored exactly as before). Never a lot, an import, a trip or a
// fee: nothing that derives trades, days, sessions or fees reads it. Replaced as a whole list; the caller validates it.
export const platformSummariesOf = (state) => state.platformSummaries || []
export function setPlatformSummaries(state, list) {
  const next = { ...state }
  if (list && list.length) next.platformSummaries = list
  else delete next.platformSummaries
  return next
}

// Saved NinjaTrader TRADES reports (reportedTrades.js): source-reported matched trades kept BESIDE the reconstructed
// trades — an OPTIONAL top-level list (absent = none: a history without any is stored exactly as before). Never a lot, an
// import, a fill, a round trip, a Journal record, a fee or a session count: nothing that derives trades reads it.
export const reportedTradesOf = (state) => state.reportedTrades || []
export function setReportedTrades(state, list) {
  const next = { ...state }
  if (list && list.length) next.reportedTrades = list
  else delete next.reportedTrades
  return next
}

// Commission calibration: the rates the trader approved (feeRates.js) — an OPTIONAL top-level list like broker summaries
// (absent = none, so a history without rates keeps its payload and checksum). Never a change to a row or a typed fee.
export const feeRatesOf = (state) => state.feeRates || []
export function setFeeRates(state, list) {
  const next = { ...state }
  if (list && list.length) next.feeRates = list
  else delete next.feeRates
  return next
}
