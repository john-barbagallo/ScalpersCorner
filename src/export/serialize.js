// R5 data export — the pure serializer/verifier. Turns Firestore docs into a single lossless JSON backup and
// checks it against the source counts. PURE (no React, no firebase). The fidelity rules that make this a real
// backup (CC_BRIEF_Batch1_Commit2 §2.2) are enforced here and unit-tested:
//   1) document IDs preserved   2) Firestore Timestamps round-trip losslessly (seconds+nanoseconds, no Date
//   coercion)   3) NO field dropping (legacy/unknown fields carried verbatim)   4) nulls / nested / arrays
//   survive intact.
// Restore is a documented MANUAL procedure (docs/DATA_EXPORT_SCHEMA.md) — there is deliberately no in-app
// restore path (an automated write into the append-only Shadow Ledger would breach its integrity wall).

// v2 (E.5) adds the users/{uid}/fills collection to the envelope. A v1 export legitimately has NO `fills`
// key — it predates raw-fill persistence; that is not a missing-data error (see DATA_EXPORT_SCHEMA.md).
export const EXPORT_SCHEMA_VERSION = 2
// v3 (Session Management V1) adds users/{uid}/sessions — only when the caller passes it ("Export all data"); an envelope
// without it (the reset's backup) stays v2, unchanged.
export const EXPORT_SCHEMA_VERSION_SESSIONS = 3

// A Firestore Timestamp is an object carrying numeric `seconds` + `nanoseconds` (client SDK). We detect by
// shape so this stays firebase-free and testable. (Journal/shadow docs have no non-timestamp field of this
// shape — documented in DATA_EXPORT_SCHEMA.md.)
export function isTimestampLike(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number'
}

// Encode a value tree: Timestamp → { $ts: { seconds, nanoseconds } } (lossless); arrays/objects recurse;
// primitives + null pass through untouched. No field is dropped or normalized.
export function encodeValue(v) {
  if (v === null || typeof v !== 'object') return v // primitives, null (typeof null === 'object' guarded above)
  if (isTimestampLike(v)) return { $ts: { seconds: v.seconds, nanoseconds: v.nanoseconds } }
  if (Array.isArray(v)) return v.map(encodeValue)
  const out = {}
  for (const k of Object.keys(v)) out[k] = encodeValue(v[k])
  return out
}

// Reverse of encodeValue. `makeTimestamp(seconds, nanoseconds)` reconstructs the platform Timestamp (inject
// the Firestore `Timestamp` constructor at restore time; tests inject a plain {seconds,nanoseconds} factory).
export function decodeValue(v, makeTimestamp) {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, makeTimestamp))
  const keys = Object.keys(v)
  if (keys.length === 1 && keys[0] === '$ts' && v.$ts && typeof v.$ts.seconds === 'number') {
    return makeTimestamp(v.$ts.seconds, v.$ts.nanoseconds)
  }
  const out = {}
  for (const k of keys) out[k] = decodeValue(v[k], makeTimestamp)
  return out
}

// A doc = { id, data }. ID is preserved verbatim; data is deep-encoded.
export function serializeDoc(doc) {
  return { id: doc.id, data: encodeValue(doc.data) }
}

// Build the export envelope from raw docs. `journal`/`shadow`/`fills` = arrays of { id, data } (Timestamps
// intact). `fills` (E.5) is always present in a v2 export — empty array if the store is empty.
export function buildExport({ journal = [], shadow = [], fills = [], sessions } = {}, { exportedAt, appCommit } = {}) {
  return {
    exportSchemaVersion: sessions === undefined ? EXPORT_SCHEMA_VERSION : EXPORT_SCHEMA_VERSION_SESSIONS,
    exportedAt: exportedAt || new Date().toISOString(),
    appCommit: appCommit || 'unknown',
    collections: {
      journal: { path: 'users/{uid}/journal', count: journal.length, docs: journal.map(serializeDoc) },
      shadow: { path: 'users/{uid}/shadow', count: shadow.length, docs: shadow.map(serializeDoc) },
      fills: { path: 'users/{uid}/fills', count: fills.length, docs: fills.map(serializeDoc) },
      ...(sessions === undefined ? {} : { sessions: { path: 'users/{uid}/sessions', count: sessions.length, docs: sessions.map(serializeDoc) } }),
    },
  }
}

// Verify the export against the SOURCE counts (snapshot .size per collection). An unverified export is not a
// backup: a mismatch (a doc dropped in read or serialize) is a HARD FAILURE, not a warning.
export function verifyExport(exportObj, firestoreCounts = {}) {
  const comparison = []
  let ok = true
  for (const name of Object.keys(exportObj.collections || {})) {
    const c = exportObj.collections[name]
    const source = firestoreCounts[name] ?? 0
    const inExport = c.docs.length
    const match = inExport === source && c.count === source
    if (!match) ok = false
    comparison.push({ collection: name, source, export: inExport, match })
  }
  return { ok, comparison, error: ok ? null : 'COUNT MISMATCH — export is NOT a valid backup; do not rely on it.' }
}

// Reverse an export back into { journal: [{id,data}], shadow: [{id,data}] } (for the manual restore procedure
// and the round-trip test). Timestamps are reconstructed via makeTimestamp.
export function deserializeExport(exportObj, makeTimestamp) {
  const out = {}
  for (const name of Object.keys(exportObj.collections || {})) {
    out[name] = exportObj.collections[name].docs.map((d) => ({ id: d.id, data: decodeValue(d.data, makeTimestamp) }))
  }
  return out
}
