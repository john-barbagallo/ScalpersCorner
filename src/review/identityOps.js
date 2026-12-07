// NinjaTrader Executions — the trader's explicit identity decisions and the "replace this imported report" operation.
// PURE (every function returns a NEW state, or { error }). Nothing here runs without the trader asking for it.
//
//   resolveHeld     a span held because a fill's native ID changed: 'same' (keep the saved fill, link the new ID to it as
//                   manually reconciled — nothing added) or 'different' (add the span's lots, its fills marked manual)
//   removeImport    take one NinjaTrader Executions import out of the history (its lots, unless another import also holds
//                   them — those are re-pointed to that import's own row)
//   replaceImport   remove + add a new file of the same account, keeping the removed file VERBATIM in
//                   state.replacedReports so it can be put back (putBackReplaced) — the rollback copy also travels in the
//                   device copy and the backup file
//
// Links (state.identityLinks, optional: absent when none, so every other history is stored exactly as before):
//   { kind: 'same', accountLabel, fillId: <new namespaced id>, savedFillId, fingerprint, importId, at }
//   { kind: 'distinct', accountLabel, fillId, savedFillId: null, fingerprint, importId, at }

import { addImport } from './store.js'
import { lotUid } from './reconstruct.js'
import { classifyExecutions, readImport, isExecutionImport, linksOf, savedFills } from '../import/executionIdentity.js'
import { ninjatraderExecutions } from '../import/adapters/ninjatraderExecutions.js'

export const replacedReportsOf = (state) => state.replacedReports || []
const withList = (state, key, list) => {
  const next = { ...state }
  if (list && list.length) next[key] = list
  else delete next[key]
  return next
}

// -> { state, notice } | { error }
export function resolveHeld(state, importId, segmentKey, choice, at) {
  const imp = state.imports.find((i) => i.importId === importId)
  const r = readImport(imp)
  if (!r) return { error: 'that import is not a saved NinjaTrader Executions report' }
  const c = classifyExecutions(state, r.parsed, imp)
  const seg = c.held.find((s) => s.key === segmentKey)
  if (!seg) return { error: 'that round trip is no longer held (the history changed) — nothing was done' }
  if (seg.status !== 'id-changed' || !seg.choices.includes(choice)) return { error: `"${choice}" is not an answer this held round trip allows` }
  const changed = seg.fills.filter((f) => f.status === 'id-changed')
  const at_ = String(at || '')
  if (choice === 'same') {
    const links = [...linksOf(state), ...changed.map((f) => ({ kind: 'same', accountLabel: imp.accountLabel, fillId: f.fillId, savedFillId: f.savedFillId, fingerprint: f.fp, importId, at: at_ }))]
    return { state: withList(state, 'identityLinks', links), notice: { level: 'ok', message: `${imp.fileName}: ${changed.length} re-numbered execution${changed.length === 1 ? '' : 's'} linked to the saved fill${changed.length === 1 ? '' : 's'} (reconciled by you). Nothing was added.` } }
  }
  // 'different': the span's own lots are added, owned by this import (its file re-reads them on restore)
  // the same check addImport makes (store.js otherAccountKeys): fills already filed under ANOTHER account label are the
  // same account imported under two names — never added a second time here
  const other = Object.values(state.lots).find((l) => l.accountLabel !== imp.accountLabel && seg.lotKeys.includes(l.lotKey))
  if (other) return { error: `the same fills are already imported under account "${other.accountLabel}" — nothing was done` }
  const lots = { ...state.lots }, lotImports = { ...state.lotImports }
  let added = 0
  for (const k of seg.lotKeys) {
    const lot = r.lotByKey.get(k)
    const uid = lotUid(lot)
    if (lots[uid]) return { error: 'a lot of this round trip is already saved — nothing was done' }
    lots[uid] = lot; lotImports[uid] = [importId]; added++
  }
  const links = [...linksOf(state), ...changed.map((f) => ({ kind: 'distinct', accountLabel: imp.accountLabel, fillId: f.fillId, savedFillId: null, fingerprint: f.fp, importId, at: at_ }))]
  const imports = state.imports.map((i) => (i.importId === importId ? { ...i, added: i.added + added } : i))
  return { state: withList({ ...state, imports, lots, lotImports }, 'identityLinks', links), notice: { level: 'ok', message: `${imp.fileName}: added as a different execution — ${added} matched lot${added === 1 ? '' : 's'} saved (reconciled by you).` } }
}

// -> state | { error }
export function removeImport(state, importId) {
  const imp = state.imports.find((i) => i.importId === importId)
  if (!imp) return { error: 'that import is not in this history' }
  if (!isExecutionImport(imp)) return { error: 'only a NinjaTrader Executions report can be removed or replaced here' }
  const byId = new Map(state.imports.map((i) => [i.importId, i]))
  const lots = {}, lotImports = {}
  for (const [uid, lot] of Object.entries(state.lots)) {
    const seen = state.lotImports[uid] || [lot.source.importId]
    const rest = seen.filter((x) => x !== importId)
    if (!rest.length) continue
    if (lot.source.importId === importId) {
      // re-point to the next import that holds the same lot: its OWN row (line, text), as a restore would rebuild it
      const again = readImport(byId.get(rest[0]))
      const l2 = again && again.lotByKey.get(lot.lotKey)
      if (!l2 || lotUid(l2) !== uid) continue
      lots[uid] = l2
    } else lots[uid] = lot
    lotImports[uid] = rest
  }
  const next = {
    ...state,
    imports: state.imports.filter((i) => i.importId !== importId),
    lots, lotImports,
    duplicates: state.duplicates.filter((d) => d.importId !== importId),
    conflicts: state.conflicts.filter((c) => c.kept.importId !== importId && c.other.importId !== importId),
  }
  // links made from the removed file, or to fills that are no longer saved, go with it
  const keep = linksOf(state).filter((l) => {
    if (l.importId === importId) return false
    const saved = savedFills(next, l.accountLabel)
    return l.kind === 'same' ? saved.has(l.savedFillId) : saved.has(l.fillId)
  })
  // a kept report that the removed import had replaced now names no current replacement (archive: replacedBy is an import
  // of the history or null); putting it back then re-adds it, exactly as before when its replacement was gone
  const kept = replacedReportsOf(state).map((k) => (k.replacedBy === importId ? { ...k, replacedBy: null } : k))
  return withList(withList(next, 'identityLinks', keep), 'replacedReports', kept)
}

// Replace one saved NinjaTrader Executions report with a new export of the SAME account. The removed file is kept verbatim.
// -> { state, notice } | { error }
export function replaceImport(state, oldImportId, parsedNew, metaNew, at) {
  const old = state.imports.find((i) => i.importId === oldImportId)
  if (!old) return { error: 'that import is not in this history' }
  if (!isExecutionImport(old)) return { error: 'only a NinjaTrader Executions report can be replaced' }
  if (!parsedNew || !parsedNew.ok || !parsedNew.executions) return { error: 'the new file is not a readable NinjaTrader Executions export' }
  if (metaNew.importId === oldImportId) return { error: 'that is the same file — nothing to replace' }
  if (state.imports.some((i) => i.importId === metaNew.importId)) return { error: 'the new file is already imported' }
  if (metaNew.accountLabel !== old.accountLabel) return { error: `the replacement must be for the same account ("${old.accountLabel}")` }
  const removed = removeImport(state, oldImportId)
  if (removed.error) return removed
  const r = addImport(removed, parsedNew, metaNew)
  if (r.state === removed) return { error: r.notice.message }
  const kept = { importId: old.importId, fileName: old.fileName, accountLabel: old.accountLabel, timeZone: old.timeZone, variantId: old.variantId, platform: old.platform, sourceText: old.sourceText, replacedBy: metaNew.importId, replacedAt: String(at || '') }
  const list = [...replacedReportsOf(r.state).filter((k) => k.importId !== old.importId), kept]
  return { state: withList(r.state, 'replacedReports', list), notice: { level: r.notice.level, message: `${old.fileName} replaced by ${metaNew.fileName} (the replaced file is kept and can be put back). ${r.notice.message}` } }
}

// Put a kept (replaced) report back: it replaces the report that replaced it (which is kept in turn), or is re-added when
// that report is gone. -> { state, notice } | { error }
export function putBackReplaced(state, keptImportId, at) {
  const kept = replacedReportsOf(state).find((k) => k.importId === keptImportId)
  if (!kept) return { error: 'that replaced report is not kept in this history' }
  const meta = { importId: kept.importId, fileName: kept.fileName, accountLabel: kept.accountLabel, timeZone: kept.timeZone }
  const parsed = ninjatraderExecutions.parse(kept.sourceText, meta)
  if (!parsed.ok) return { error: 'the kept file no longer reads' }
  const rest = withList(state, 'replacedReports', replacedReportsOf(state).filter((k) => k.importId !== keptImportId))
  const current = rest.imports.find((i) => i.importId === kept.replacedBy)
  if (current) {
    const r = replaceImport(rest, current.importId, parsed, meta, at)
    return r.error ? r : { state: r.state, notice: { level: r.notice.level, message: `${kept.fileName} put back. ${r.notice.message}` } }
  }
  const r = addImport(rest, parsed, meta)
  return r.state === rest ? { error: r.notice.message } : { state: r.state, notice: { level: r.notice.level, message: `${kept.fileName} put back. ${r.notice.message}` } }
}

