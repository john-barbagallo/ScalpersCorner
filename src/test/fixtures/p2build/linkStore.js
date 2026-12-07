// FROZEN COPY of the P2 build (git edd5463 src/cloudHistory/linkStore.js), import paths adjusted only — the P3 rollback tests
// run the REAL older code against P3 links and records. Never imported by the app.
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
    // value hashes this device sent in a round that has not written its device copy yet (no false self-conflict)
    sent: l.sent && typeof l.sent === 'object' ? Object.fromEntries(Object.entries(l.sent).filter(([, h]) => typeof h === 'string')) : {},
    paused: l.paused === true, lastSyncAt: typeof l.lastSyncAt === 'string' ? l.lastSyncAt : null,
    revision: Number.isSafeInteger(l.revision) ? l.revision : l.base.revision, evalId: typeof l.evalId === 'string' ? l.evalId : null,
  }
}
export const writeLink = (link) => JSON.stringify({ ...link, v: LINK_VERSION })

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
