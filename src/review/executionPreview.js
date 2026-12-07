// NinjaTrader Executions — what SAVING this export would do, computed BEFORE anything is saved. PURE (no React, no
// storage, no network). The preview is a DRY RUN of the very function the save uses (store.addImport, itself pure: it
// returns a new state and never mutates the one passed in), so what is previewed is exactly what "Save" produces against
// the same history: lots added, fills already saved, round trips held by the identity check (import/executionIdentity.js),
// conflicts, identity provenance after saving and the account's gross before -> after. Nothing here changes state.

import { addImport } from './store.js'
import { lotUid } from './reconstruct.js'
import { classifyExecutions, fillProvenance, lotProvenance } from '../import/executionIdentity.js'

const grossOf = (state, account) => Object.values(state.lots).filter((l) => l.accountLabel === account).reduce((a, l) => a + l.grossCents, 0)

// parsed: the adapter's result for this file (planImport 'ready'); meta: { importId, fileName, accountLabel, timeZone }
// -> { identical: true, savedAs } when this very file is already saved (nothing to add, nothing to save),
//    { identical: false, zoneHold: { earlier, zones, message }, notice } when the file is held whole for its time zone
//    (meta.confirmTimeZone === meta.timeZone, the trader's explicit confirmation, lifts it), else
//    { identical: false, rowCount, executions, excluded, warnings, roundTrips: { total, added, saved, held },
//      lots: { added, alreadySaved }, fills: { new, saved, held }, held: [segment], conflicts: [{ reason }],
//      provenance: { 'native-id', fingerprint, manual }, gross: { before, after, change }, tzClash, nothingNew,
//      next (the history as it would be), notice }
export function previewExecutionImport(state, parsed, meta) {
  const same = state.imports.find((i) => i.importId === meta.importId)
  if (same) return { identical: true, savedAs: { fileName: same.fileName, accountLabel: same.accountLabel, timeZone: same.timeZone } }
  // read in another zone than this account's earlier NinjaTrader Executions imports and not confirmed: the whole file is
  // held (store.addImport refuses it) — nothing else is computed, and the trader is asked to confirm or change the zone
  const r = addImport(state, parsed, meta)
  if (r.zoneHold) return { identical: false, zoneHold: r.zoneHold, notice: r.notice }
  const identity = classifyExecutions(state, parsed, meta)
  const next = r.state
  const record = next.imports.at(-1)
  const addedUids = new Set(Object.keys(next.lots).filter((k) => !(k in state.lots)))
  const uidOf = (key) => lotUid({ accountLabel: meta.accountLabel, lotKey: key })
  const segments = identity.segments
  const prov = fillProvenance(next)
  const provenance = { 'native-id': 0, fingerprint: 0, manual: 0 }
  for (const [uid, ids] of Object.entries(next.lotImports)) {
    if (!ids.includes(meta.importId)) continue
    const l = lotProvenance(prov, next.lots[uid])
    if (l) provenance[l]++
  }
  const before = grossOf(state, meta.accountLabel), after = grossOf(next, meta.accountLabel)
  const added = segments.filter((s) => s.lotKeys.some((k) => addedUids.has(uidOf(k)))).length
  return {
    identical: false,
    rowCount: parsed.rowCount,
    executions: (parsed.executions || []).length,
    excluded: parsed.excluded || [],
    warnings: parsed.warnings || [],
    roundTrips: { total: segments.length, added, saved: segments.filter((s) => s.status === 'saved' || s.status === 'linked').length, held: identity.held.length },
    lots: { added: record.added, alreadySaved: record.alreadyKnown },
    fills: { new: identity.counts.newFills, saved: identity.counts.savedFills, held: identity.counts.heldFills },
    held: identity.held,
    conflicts: next.conflicts.slice(state.conflicts.length).map((c) => ({ reason: c.reason, line: c.other && c.other.line })),
    provenance,
    gross: { before, after, change: after - before },
    tzClash: state.imports.find((i) => i.accountLabel === meta.accountLabel && i.timeZone !== meta.timeZone) || null,
    zoneConfirmed: Boolean(record.timeZoneConfirmed),
    nothingNew: record.added === 0 && identity.held.length === 0,
    next,
    notice: r.notice,
  }
}
