// FROZEN REFERENCE COPY of src/review/store.js at base 78c3abf (accepted Trade Review Lab v0.1), imports re-pointed.
// Used ONLY by equivalence tests. Never edit.
// Trade Review Lab — in-memory session state for imports. PURE (every function returns a NEW state).
//
// Source records are immutable once imported: a lot is never edited or overwritten. Re-importing the same
// file is a no-op; overlapping exports union by (account, lotKey); a key seen twice with DIFFERENT content
// is a conflict that blocks reconciliation (both rows shown), never a silent overwrite. User decisions
// (ideas, annotations) and externally supplied figures (fees, report totals) live beside the source records,
// never inside them.

import { lotUid } from './reconstruct-v0.1.js'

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

  const lots = { ...state.lots }
  const lotImports = { ...state.lotImports }
  const duplicates = [...state.duplicates]
  const conflicts = [...state.conflicts]
  const seenInFile = new Map()
  let added = 0, alreadyKnown = 0

  // the same fills filed under a different account label = the same account imported twice under two names
  const otherAccountKeys = new Map()
  for (const l of Object.values(state.lots)) if (l.accountLabel !== meta.accountLabel) otherAccountKeys.set(l.lotKey, l)

  for (const lot of parsed.lots) {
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
    rowCount: parsed.rowCount,
    firstMs: ms.length ? Math.min(...ms) : null,
    lastMs: ms.length ? Math.max(...ms) : null,
    reportedGrossCents: parsed.lots.reduce((a, l) => a + l.reportedPnlCents, 0),
    computedGrossCents: parsed.lots.reduce((a, l) => a + l.grossCents, 0),
    added,
    alreadyKnown,
    warnings: parsed.warnings,
  }

  const tzClash = state.imports.find((i) => i.accountLabel === meta.accountLabel && i.timeZone !== meta.timeZone)
  const next = { ...state, imports: [...state.imports, record], lots, lotImports, duplicates, conflicts }
  const parts = [`${meta.fileName}: ${parsed.rowCount} rows read, ${added} new`]
  if (alreadyKnown) parts.push(`${alreadyKnown} already imported`)
  if (tzClash) parts.push(`WARNING: an earlier file for this account was read as ${tzClash.timeZone}, this one as ${meta.timeZone}`)
  const level = conflicts.length > state.conflicts.length || tzClash ? 'warn' : 'ok'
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
