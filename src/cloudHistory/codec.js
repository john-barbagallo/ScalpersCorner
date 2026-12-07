// CLOUD HISTORY P0 — the codec between a verified trading-history archive (review/archive.js, the history file) and the
// cloud shape. PURE and deterministic: no storage, no network. The archive is the single source of truth; the cloud shape
// is a lossless decomposition of it, and a device reading the cloud reassembles the archive TEXT and passes it through the
// unchanged parseArchive — which re-parses every row, rebuilds every trade and refuses on any difference.
//
//   head      one per history: identity, import ORDER, section shape, the verified checkpoint (the archive manifest)
//   evidence  one per imported file, keyed by the SHA-256 of its OWN BODY (security review H1: a body depends on the imports
//             before it, so a body written by an aborted commit must never block the file — it is just an unreferenced
//             orphan; the file's importId is inside the body): the file's metadata, the rows it
//             introduced, the rows it re-saw, its duplicates and conflicts. Fixed at import time — IMMUTABLE — and split
//             into deterministic chunks so a file of any size fits Firestore's 1 MiB document limit.
//   records   one small record per editable item (an idea, a trade note, a day fee, a rate, a summary …): {kind, key, json}.
//             Generic over the payload's sections, so a future section needs no codec change.
import { canonical, parseArchive, serializeArchive, ARCHIVE_KIND } from '../review/archive.js'
import { sha256Hex } from '../review/sha256.js'
import { CLOUD } from './config.js'
import { LIMITS, LimitError, recordProblem } from './limits.js'

const EVIDENCE_KEYS = ['imports', 'lots', 'duplicates', 'conflicts'] // payload parts carried by evidence, never by records
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)

// ---- deterministic chunking (by characters; CHUNK_CHARS * 4 UTF-8 bytes stays under the document limit) ----
export function chunkText(text, size = CLOUD.CHUNK_CHARS) {
  const out = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size))
  return out.length ? out : ['']
}

// archive (buildArchive / prepareArchive result) -> { head, evidence: [...], records: [...] }
export function decompose(archive) {
  const p = archive.payload
  // which rows each import introduced (first seen) and which it re-saw
  const introduced = new Map(), resaw = new Map()
  for (const l of p.lots) {
    if (!introduced.has(l.importId)) introduced.set(l.importId, [])
    introduced.get(l.importId).push({ uid: l.uid, line: l.line, text: l.text })
    for (const id of l.seenIn) if (id !== l.importId) { if (!resaw.has(id)) resaw.set(id, []); resaw.get(id).push(l.uid) }
  }
  const evidence = p.imports.map((meta) => {
    const body = {
      meta,
      lots: introduced.get(meta.importId) || [],
      resaw: resaw.get(meta.importId) || [],
      duplicates: p.duplicates.filter((d) => d.importId === meta.importId),
      // a conflict is recorded by the import whose row disagreed with the kept one
      conflicts: p.conflicts.filter((c) => c.other && c.other.importId === meta.importId),
    }
    const text = canonical(body)
    const chunks = chunkText(text)
    return {
      id: sha256Hex(text), importId: meta.importId, accountLabel: meta.accountLabel, bytes: text.length,
      sha256: sha256Hex(text), chunkCount: chunks.length, chunks: chunks.map((data, i) => ({ i, data, sha256: sha256Hex(data) })),
    }
  })
  // conflicts no import claims (defensive: e.g. an older history): kept on the head, never dropped
  const orphanConflicts = p.conflicts.filter((c) => !c.other || !p.imports.some((i) => i.importId === c.other.importId))

  // records: every section that is not evidence, one record per map entry / list item / scalar
  const records = [], shape = {}
  for (const [section, v] of Object.entries(p)) {
    if (EVIDENCE_KEYS.includes(section)) continue
    if (Array.isArray(v)) { shape[section] = { t: 'list' }; v.forEach((item, pos) => records.push(rec(`${section}`, itemKey(item, pos), item, pos))); continue }
    if (!isObj(v)) { shape[section] = { t: 'scalar' }; records.push(rec(section, '_', v)); continue }
    shape[section] = { t: 'object', fields: {} }
    for (const [field, fv] of Object.entries(v)) {
      if (isObj(fv)) { shape[section].fields[field] = 'map'; for (const [k, x] of Object.entries(fv)) records.push(rec(`${section}.${field}`, k, x)) }
      else { shape[section].fields[field] = 'value'; records.push(rec(section, field, fv)) }
    }
  }
  const head = {
    archiveId: archive.archiveId, schemaVersion: archive.schemaVersion, revision: archive.revision, savedAt: archive.savedAt,
    // importOrder: the EVIDENCE ids (body hashes), in import order
    importOrder: evidence.map((e) => e.id), shape, orphanConflicts,
    checkpoint: { payloadSha256: archive.manifest.payloadSha256, reconstructionSha256: archive.manifest.reconstructionSha256, manifest: archive.manifest },
  }
  return { head, evidence, records }
}

// a stable key for a list item: its own id when it has one, else its position (the list's order is kept by `pos`)
function itemKey(item, pos) {
  if (isObj(item)) for (const k of ['id', 'importId', 'fillId']) if (typeof item[k] === 'string' && item[k]) return `${k}:${item[k]}${k === 'fillId' && item.kind ? `:${item.kind}` : ''}`
  return `pos:${String(pos).padStart(6, '0')}`
}
const rec = (kind, key, value, pos = null) => { const r = { kind, key, json: JSON.stringify(value === undefined ? null : value), ...(pos == null ? {} : { pos }) }; r.rid = recordId(r); return r }
// the record's document id, derived from (kind, key) and never truncated (security review M2: a truncated id could make two
// records collide); a key too long for a document id is refused before anything is written
export const RECORD_ID_MAX = LIMITS.RECORD_ID
export function recordId(r) {
  const id = `${r.kind}~${encodeURIComponent(r.key)}`
  if (id.length > RECORD_ID_MAX) throw new LimitError(recordProblem({ json: '', ...r }).text)
  return id
}

// { head, evidence: [{ importId, sha256, chunkCount, chunks:[{i,data,sha256}] }], records } -> { text } | { error }
// Reassembles the archive exactly; every evidence body is checked against its own hash before use.
export function assemble({ head, evidence, records }) {
  const byId = new Map(evidence.map((e) => [e.id || e.importId, e]))
  const bodies = []
  for (const id of head.importOrder) {
    const e = byId.get(id)
    if (!e) return { error: `imported file ${id.slice(0, 12)}… is not complete in the cloud copy` }
    // only the declared parts 0..chunkCount-1 are read (security review H2: a stray extra part is ignored, never fatal)
    const chunks = []
    for (let i = 0; i < e.chunkCount; i++) chunks.push(e.chunks.find((c) => c.i === i))
    if (chunks.some((c) => !c || sha256Hex(c.data) !== c.sha256)) return { error: `imported file ${id.slice(0, 12)}… has missing or damaged parts` }
    const text = chunks.map((c) => c.data).join('')
    if (sha256Hex(text) !== e.sha256 || sha256Hex(text) !== id) return { error: `imported file ${id.slice(0, 12)}… does not match its fingerprint` }
    let body
    try { body = JSON.parse(text) } catch { return { error: `imported file ${id.slice(0, 12)}… is unreadable` } }
    if (!body || !body.meta || typeof body.meta.importId !== 'string') return { error: `imported file ${id.slice(0, 12)}… is not the file it claims to be` }
    if (bodies.some((b) => b.meta.importId === body.meta.importId)) return { error: `the same imported file appears twice in the cloud copy` }
    bodies.push(body)
  }
  // lots: introduced rows, seenIn = the importing file then every later file that re-saw it, in import order
  const order = new Map(bodies.map((b, i) => [b.meta.importId, i]))
  const seen = new Map()
  for (const b of bodies) for (const uid of b.resaw) { if (!seen.has(uid)) seen.set(uid, []); seen.get(uid).push(b.meta.importId) }
  const lots = bodies.flatMap((b) => b.lots.map((l) => ({ uid: l.uid, importId: b.meta.importId, line: l.line, text: l.text, seenIn: [b.meta.importId, ...(seen.get(l.uid) || [])].sort((x, y) => order.get(x) - order.get(y)) })))
    .sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0))
  const payload = {
    imports: bodies.map((b) => b.meta),
    lots,
    duplicates: bodies.flatMap((b) => b.duplicates),
    conflicts: [...bodies.flatMap((b) => b.conflicts), ...(head.orphanConflicts || [])],
  }
  // records back into their sections, in the recorded shape
  // a record is used only under its own id (security review M2: a document whose stored id does not match its kind / key is
  // ignored — it can never shadow or duplicate the real record)
  const ridOk = (r) => { try { return r.rid === undefined || r.rid === recordId(r) } catch { return false } }
  const live = records.filter((r) => !r.deleted && ridOk(r))
  for (const [section, s] of Object.entries(head.shape)) {
    const rs = live.filter((r) => r.kind === section || r.kind.startsWith(`${section}.`))
    if (s.t === 'list') { payload[section] = rs.filter((r) => r.kind === section).sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0) || (a.key < b.key ? -1 : 1)).map((r) => JSON.parse(r.json)); continue }
    if (s.t === 'scalar') { const r = rs.find((x) => x.kind === section && x.key === '_'); payload[section] = r ? JSON.parse(r.json) : null; continue }
    const o = {}
    for (const [field, t] of Object.entries(s.fields)) {
      if (t === 'map') { o[field] = {}; for (const r of rs.filter((x) => x.kind === `${section}.${field}`)) o[field][r.key] = JSON.parse(r.json) }
      else { const r = rs.find((x) => x.kind === section && x.key === field); if (r) o[field] = JSON.parse(r.json) }
    }
    // a map entry or field added after the shape was taken (a new edit) still belongs to its section
    for (const r of rs) {
      if (r.kind === section && !(r.key in s.fields)) o[r.key] = JSON.parse(r.json)
      const m = r.kind.match(/^[^.]+\.(.+)$/)
      if (m && !(m[1] in s.fields)) { o[m[1]] = o[m[1]] || {}; o[m[1]][r.key] = JSON.parse(r.json) }
    }
    payload[section] = o
  }
  const archive = {
    kind: ARCHIVE_KIND, schemaVersion: head.schemaVersion, archiveId: head.archiveId, revision: head.revision, savedAt: head.savedAt,
    app: { commit: 'cloud' },
    note: 'Private trading record: Trade Review Lab history archive (real fills, prices and P&L). Keep it like the CSV files themselves. Restore it in the Trade Review Lab.',
    payload, manifest: head.checkpoint.manifest,
  }
  return { text: serializeArchive(archive), payloadSha256: sha256Hex(canonical(payload)) }
}

// The cloud copy -> a verified history, or a refusal. Nothing is trusted: the reassembled archive must pass parseArchive
// (every row re-parsed, every trade rebuilt, every count, gross, account and digest equal) AND carry the head's checkpoint.
export function rebuild(parts) {
  if (!parts || !parts.head) return { error: 'no cloud copy' }
  if (parts.head.status !== 'ready') return { error: 'the cloud copy is not complete yet (an upload is unfinished)' }
  const a = assemble(parts)
  if (a.error) return { error: a.error }
  if (a.payloadSha256 !== parts.head.checkpoint.payloadSha256) return { error: 'the cloud copy does not match its last verified checkpoint' }
  const r = parseArchive(a.text)
  if (r.error) return { error: `the cloud copy did not verify: ${r.error}` }
  return { ok: true, restored: r.restored, text: a.text }
}
