// CLOUD HISTORY P0 — the migration manifest and deterministic parity check. PURE.
// One manifest describes a history completely enough to prove two copies are the same trading record: the history
// fingerprints, every imported file (rows, rows added / already known), the trade identities, and per account the trades,
// days, gross, typed fees, notes, ideas and corrections. parity(a, b) lists every difference (empty = identical).
import { buildArchive, canonical } from '../review/archive.js'
import { deriveLab } from '../review/index.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { sha256Hex } from '../review/sha256.js'

export function migrationManifest(state, { archiveId = 'th-' + '0'.repeat(32), baseline = {} } = {}) {
  const a = buildArchive(state, { archiveId, revision: 1, savedAt: '2000-01-01T00:00:00.000Z', commit: 'manifest' }, baseline)
  const lab = deriveLab(state)
  const accounts = [...new Set(state.imports.map((i) => i.accountLabel))].sort()
  const per = Object.fromEntries(accounts.map((acct) => {
    const ts = lab.trips.filter((t) => t.accountLabel === acct)
    return [acct, {
      trips: ts.length, grossCents: ts.reduce((x, t) => x + t.grossCents, 0), days: new Set(ts.map((t) => t.tradingDay)).size,
      tripKeysSha256: sha256Hex(canonical(ts.map((t) => t.tripKey).sort())),
      notes: ts.filter((t) => state.decisions.tripNotes && state.decisions.tripNotes[t.tripKey]).length,
    }]
  }))
  const jc = journalCandidates(lab, { lotImports: state.lotImports, imports: state.imports })
  return {
    payloadSha256: a.manifest.payloadSha256,
    reconstructionSha256: a.manifest.reconstructionSha256,
    imports: state.imports.map((i) => ({ importId: i.importId, fileName: i.fileName, accountLabel: i.accountLabel, rows: i.rowCount, added: i.added, alreadyKnown: i.alreadyKnown })),
    rows: Object.keys(state.lots).length,
    trips: lab.trips.length,
    tripKeysSha256: sha256Hex(canonical(lab.trips.map((t) => t.tripKey).sort())),
    accounts: per,
    typedFeesCents: { ...(state.external.dayFeesCents || {}) },
    ideas: Object.keys(state.decisions.ideas || {}).length,
    tripNotes: Object.keys(state.decisions.tripNotes || {}).length,
    corrections: { duplicates: state.duplicates.length, conflicts: state.conflicts.length, identityLinks: (state.identityLinks || []).length, replacedReports: (state.replacedReports || []).length },
    lists: { brokerSummaries: (state.brokerSummaries || []).length, feeRates: (state.feeRates || []).length, platformSummaries: (state.platformSummaries || []).length, reportedTrades: (state.reportedTrades || []).length },
    // the Journal identities this history would sync (the same ids = no double counting on any device)
    journalSyncIds: sha256Hex(canonical([...jc.candidates, ...jc.pending, ...jc.watch].map((c) => c.syncId).filter(Boolean).sort())),
    journalSyncCount: [...jc.candidates, ...jc.pending, ...jc.watch].filter((c) => c.syncId).length,
  }
}

// -> [] when identical; otherwise one line per difference ("accounts.Eval A.grossCents: 1000 != 900")
export function parity(a, b, path = '') {
  if (canonical(a) === canonical(b)) return []
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    return keys.flatMap((k) => parity(a[k], b[k], path ? `${path}.${k}` : k))
  }
  return [`${path || '(root)'}: ${JSON.stringify(a)?.slice(0, 80)} != ${JSON.stringify(b)?.slice(0, 80)}`]
}
