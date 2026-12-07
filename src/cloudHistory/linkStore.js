// CLOUD HISTORY P2 — what THIS device keeps about one cloud-synced history. PURE (storage injected: get/set strings).
//
// LINK  tc-cloud-link-<scope>-<localId>: which cloud history this device history syncs with, and the sync base (revisions
//       + value hashes only — never trading text), the payload this device last wrote / sent, unresolved conflicts
//       (both values, kept until the owner chooses), the owner's choices, a pause switch.
// OUTBOX tc-cloud-outbox-<scope>-<localId>: the text of files imported on this device that the cloud does not hold yet.
//       Needed only to re-apply this device's new files on top of files another device sent meanwhile (the import is
//       replayed through the same pipeline). Removed once the cloud holds the file. Bounded (OUTBOX_CHARS).
// Anything unreadable or out of shape reads as "none" (fail closed: no link = no automatic sync).
export const LINK_VERSION = 1
export const OUTBOX_CHARS = 3_000_000
const HID = /^th-[0-9a-f]{32}$/
export const linkKey = (scope, localId) => (scope && localId ? `tc-cloud-link-${scope}-${localId}` : null)
// the unfinished first copy this device started: the createdAt of its head (nothing else) — SC-012
export const uploadKey = (scope, historyId) => (scope && HID.test(historyId) ? `tc-cloud-upload-${scope}-${historyId}` : null)
export const uploadClaim = ({ get, set, scope, historyId }) => {
  const k = uploadKey(scope, historyId)
  return k ? { get: () => get(k), set: (v) => set(k, v) } : null
}
export const outboxKey = (scope, localId) => (scope && localId ? `tc-cloud-outbox-${scope}-${localId}` : null)

const parse = (raw) => { try { return JSON.parse(raw || 'null') } catch { return null } }
const isBase = (b) => b && Number.isSafeInteger(b.revision) && Array.isArray(b.importOrder) && Array.isArray(b.importIds) && b.records && typeof b.records === 'object'

export function readLink(raw) {
  const l = parse(raw)
  if (!l || l.v !== LINK_VERSION || !HID.test(l.historyId) || !isBase(l.base)) return null
  return {
    v: LINK_VERSION, historyId: l.historyId, linkedAt: typeof l.linkedAt === 'string' ? l.linkedAt : null,
    base: l.base, syncedSha: typeof l.syncedSha === 'string' ? l.syncedSha : null, syncedExtrasSha: typeof l.syncedExtrasSha === 'string' ? l.syncedExtrasSha : null,
    conflicts: Array.isArray(l.conflicts) ? l.conflicts.filter((c) => c && typeof c.id === 'string') : [],
    // a choice with the hash of the cloud value the owner saw (a newer cloud value is asked again — review HIGH)
    resolve: l.resolve && typeof l.resolve === 'object' ? Object.fromEntries(Object.entries(l.resolve).filter(([, v]) => v && ['mine', 'theirs'].includes(v.choice) && (v.theirsH == null || typeof v.theirsH === 'string'))) : {},
    // what this device sent (value hash, null = removed; the head revision it would make) in rounds that did not finish:
    // a cloud value known by it is this device's own (sync.js commit)
    sent: l.sent && typeof l.sent === 'object' ? Object.fromEntries(Object.entries(l.sent).map(([id, a]) => [id, (Array.isArray(a) ? a : []).filter((x) => x && (x.h === null || typeof x.h === 'string') && Number.isSafeInteger(x.at))]).filter(([, a]) => a.length)) : {},
    // P3: cloud values this device asked its stores to take that have not landed yet ({ from, to } value hashes, null =
    // absent) — so a slow store is never mistaken for an edit back to the old value (extrasSync.settleTaken)
    taken: l.taken && typeof l.taken === 'object' && !Array.isArray(l.taken) ? Object.fromEntries(Object.entries(l.taken).filter(([id, x]) => /^x\./.test(id) && x && typeof x === 'object' && (x.from == null || typeof x.from === 'string') && (x.to == null || typeof x.to === 'string')).map(([id, x]) => [id, { from: x.from ?? null, to: x.to ?? null, toB: typeof x.toB === 'string' ? x.toB : null }])) : {},
    // P3: the trade date on which records from another device were held until the 18:00 ET roll; the last round's notice
    heldDay: typeof l.heldDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.heldDay) ? l.heldDay : null,
    notice: typeof l.notice === 'string' ? l.notice.slice(0, 600) : null,
    paused: l.paused === true, lastSyncAt: typeof l.lastSyncAt === 'string' ? l.lastSyncAt : null,
    revision: Number.isSafeInteger(l.revision) ? l.revision : l.base.revision, evalId: typeof l.evalId === 'string' ? l.evalId : null,
  }
}
export const writeLink = (link) => JSON.stringify({ ...link, v: LINK_VERSION })

// P3 EXTRAS BASE tc-cloud-xbase-<scope>-<localId>: what this device and the cloud last agreed for the extra records (x.*:
// plans, rules, notes…), revisions + value hashes only. A key of its OWN (review BLOCKER 1): an older build (P2) rewrites
// the link's base with every cloud record it never applied to the stores; it never reads or writes this key, so after a
// rollback and a roll forward P3 still knows what it really agreed. Bound to its cloud history; anything else reads empty.
export const xbaseKey = (scope, localId) => (scope && localId ? `tc-cloud-xbase-${scope}-${localId}` : null)
export function readXbase(raw, historyId) {
  const o = parse(raw)
  if (!o || o.v !== 1 || o.historyId !== historyId || !o.records || typeof o.records !== 'object' || Array.isArray(o.records)) return {}
  return Object.fromEntries(Object.entries(o.records).filter(([id, x]) => /^x\./.test(id) && x && typeof x === 'object' && (x.h == null || typeof x.h === 'string')).map(([id, x]) => [id, { rev: Number.isSafeInteger(x.rev) ? x.rev : 0, h: x.h ?? null }]))
}
export const writeXbase = (historyId, records) => JSON.stringify({ v: 1, historyId, records })

export function readOutbox(raw) {
  const o = parse(raw)
  if (!o || o.v !== 1 || !o.files || typeof o.files !== 'object') return {}
  const out = {}
  for (const [id, f] of Object.entries(o.files)) if (/^[0-9a-f]{64}$/.test(id) && f && typeof f.text === 'string' && f.meta && f.meta.importId === id) out[id] = { text: f.text, meta: f.meta, adapterId: typeof f.adapterId === 'string' ? f.adapterId : null, at: f.at || null }
  return out
}
// add one file (idempotent by importId); refused when the outbox would pass its bound -> { ok, files } | { ok:false, reason }
export function addToOutbox(files, { text, meta, adapterId = null, at = new Date().toISOString() }) {
  if (!meta || !/^[0-9a-f]{64}$/.test(meta.importId || '') || typeof text !== 'string') return { ok: false, reason: 'invalid' }
  if (files[meta.importId]) return { ok: true, files }
  const size = Object.values(files).reduce((n, f) => n + f.text.length, 0)
  if (size + text.length > OUTBOX_CHARS) return { ok: false, reason: 'full' }
  return { ok: true, files: { ...files, [meta.importId]: { text, meta, adapterId, at } } }
}
// keep only what the cloud does not hold yet AND this device's history does
export const pruneOutbox = (files, { cloudImportIds = [], localImportIds = [] }) => Object.fromEntries(Object.entries(files).filter(([id]) => !cloudImportIds.includes(id) && localImportIds.includes(id)))
export const writeOutbox = (files) => JSON.stringify({ v: 1, files })
