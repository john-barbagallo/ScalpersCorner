// FROZEN COPY of the P2 build (git edd5463 src/cloudHistory/sync.js), import paths adjusted only — the P3 rollback tests
// run the REAL older code against P3 links and records. Never imported by the app.
// CLOUD HISTORY P0 — the sync engine (prototype). PURE logic over an injected store (memoryStore.js for unit tests,
// firestoreStore.js against the emulator). Three operations:
//
//   upload  — migration / first copy. CREATE-ONLY: evidence, chunks and records are created if absent and VERIFIED if
//             present (a different body under the same id stops everything); nothing is ever overwritten. The head stays
//             'uploading' until every part is written and read back, then becomes 'ready' in one revision-checked step —
//             an interrupted upload is never a history anyone sees, and re-running it resumes / adds nothing.
//   pull    — the cloud copy -> a verified history (codec.rebuild: parseArchive, checkpoint), or a refusal.
//   commit  — a device's edits (and new imports) since the revision it last synced. Never last-write-wins: every changed
//             record carries the revision it was based on; one also changed elsewhere since -> a CONFLICT (both values
//             returned, nothing of it written); the rest applies on top of the newer cloud state, the history is rebuilt
//             and re-verified, and records + head are written in one transaction checked against the head revision.
import { prepareArchive, canonical } from '../../../review/archive.js'
import { parsePerformanceCsv } from '../../../review/performance.js'
import { planImport } from '../../../import/pipeline.js'
import { adapterById } from '../../../import/registry.js'
import { addImport } from '../../../review/store.js'
import { sha256Hex } from '../../../review/sha256.js'
import { decompose, rebuild, recordId, assemble } from '../../../cloudHistory/codec.js'
import { CLOUD } from '../../../cloudHistory/config.js'

const ok = (x) => ({ ok: true, ...x })
const fail = (error, x = {}) => ({ ok: false, error, ...x })

// the archive of a state at a given cloud revision (identity: archiveId + revision + savedAt)
function archiveAt(state, archiveId, revision, savedAt, baseline = {}) {
  const p = prepareArchive(state, { archiveId, revision, savedAt, commit: 'cloud' }, baseline)
  if (p.error) throw new Error(p.error)
  return p.archive
}
// records by their own id; a stored record whose id does not match its (kind, key) is ignored (security review M2)
const ridOk = (r) => { try { return r.rid === undefined || r.rid === recordId(r) } catch { return false } }
const byId = (records) => new Map(records.filter(ridOk).map((r) => [recordId(r), r]))
// a record's value AND its list position: moving a list item is a change (security review B1)
const sig = (r) => (r ? `${r.json}\u0000${r.pos ?? ''}` : null)
// P1: the same signature as a hash, so a device can keep its sync base compactly (no record values stored)
const skey = (r) => (r ? sha256Hex(sig(r)) : null)
const bkey = (b) => (!b ? null : b.h !== undefined ? b.h : b.json != null ? sha256Hex(`${b.json}\u0000${b.pos ?? ''}`) : null)
// P1 EXTRAS: records that travel WITH a history but are not part of the history file (kind 'x.…', e.g. the owner's
// export-boundary answers). The codec ignores them (no section 'x'), so they never touch the checkpoint; they get the same
// create-only / revision / conflict treatment as every other record. extras: [{ kind: 'x.…', key, value }]
export const isExtra = (r) => typeof r.kind === 'string' && r.kind.startsWith('x.')
function extraRecs(extras) {
  return (extras || []).map((x) => {
    if (!isExtra(x)) throw new Error('an extra record must have an x.… kind')
    const r = { kind: x.kind, key: String(x.key), json: JSON.stringify(x.value === undefined ? null : x.value) }
    if (r.json.length > CLOUD.RECORD_JSON_MAX) throw new Error('an extra record is larger than the cloud copy allows')
    r.rid = recordId(r)
    return r
  })
}

// ---- upload (migration) ----
// opts: { uid, historyId (th-…), state, baseline?, evalId, device, now: () => iso }
export async function upload(store, { uid, historyId, state, baseline = {}, evalId = null, device = 'device', now = () => new Date().toISOString(), interruptAfter = null, extras = [], onProgress = null, headExtra = {} }) {
  let head = await store.getHead(uid, historyId)
  const archive = archiveAt(state, historyId, head && head.status === 'ready' ? head.revision : 1, head && head.status === 'ready' ? head.savedAt : now())
  const d = decompose(archive)
  if (d.evidence.length > CLOUD.MAX_IMPORTS || d.records.length > CLOUD.MAX_RECORDS) return fail('the history is larger than the cloud copy allows')
  if (head && head.status === 'ready') {
    // already a cloud copy: an identical one is "nothing to do"; a different one is never overwritten by a migration
    return head.payloadSha256 === archive.manifest.payloadSha256 ? ok({ already: true, revision: head.revision, written: 0 }) : fail('a different cloud copy of this history already exists: migration never overwrites it (use sync)', { conflict: true })
  }
  const xr = extraRecs(extras)
  if (d.records.length + xr.length > CLOUD.MAX_RECORDS) return fail('the history is larger than the cloud copy allows')
  if (!head) { await store.createHead(uid, historyId, { schema: CLOUD.SCHEMA, archiveId: historyId, evalId, status: 'uploading', revision: 0, device, createdAt: now(), ...headExtra }); head = await store.getHead(uid, historyId) }
  let written = 0, done = 0
  // progress counts every part, written now or found already there (a resumed upload starts part-way)
  const total = d.evidence.reduce((n, e) => n + 1 + e.chunks.length, 0) + d.records.length + xr.length + 1
  const tick = () => { done++; if (onProgress) onProgress({ done, total, written }) }
  const step = async (fn) => { if (interruptAfter != null && written >= interruptAfter) throw new Error('interrupted (test)'); const w = await fn(); if (w) written++ }
  // evidence + chunks: create if absent; if present it must be byte-identical
  for (const e of d.evidence) {
    // keyed by the body's own hash: present = identical by construction (the reader re-checks every hash)
    const have = await store.getEvidence(uid, historyId, e.id)
    if (have && have.sha256 !== e.sha256) return fail(`imported file ${e.importId.slice(0, 12)}… is already in the cloud with different content — nothing was overwritten`, { conflict: true })
    if (!have) await step(() => store.createEvidence(uid, historyId, evidenceDoc(e, device)).then(() => true))
    tick()
    for (const c of e.chunks) {
      const hc = await store.getChunk(uid, historyId, e.id, c.i)
      if (hc && hc.sha256 !== c.sha256) return fail(`a part of ${e.importId.slice(0, 12)}… differs in the cloud — nothing was overwritten`, { conflict: true })
      if (!hc) await step(() => store.createChunk(uid, historyId, e.id, c).then(() => true))
      tick()
    }
  }
  // records: create if absent at rev 1; an existing different one is a conflict (never overwritten)
  const have = byId(await store.listRecords(uid, historyId))
  for (const r of [...d.records, ...xr]) {
    const id = recordId(r), h = have.get(id)
    if (h && sig(h) !== sig(r)) return fail(`a record (${r.kind} ${r.key}) already differs in the cloud — nothing was overwritten`, { conflict: true })
    if (!h) await step(() => store.createRecord(uid, historyId, id, { ...r, rid: id, rev: 1, headRev: 1, deleted: false, device }).then(() => true))
    tick()
  }
  // read back everything before the history becomes visible
  const parts = await store.readAll(uid, historyId)
  const check = rebuild({ ...parts, head: { ...headFrom(d.head, archive), status: 'ready' } })
  if (check.error) return fail(`the uploaded copy did not verify, so it was not made visible: ${check.error}`)
  const fin = await store.commit(uid, historyId, { expectRevision: 0, head: { ...headFrom(d.head, archive), status: 'ready', revision: 1, device, updatedAt: now() }, records: [] })
  if (!fin.ok) return fail('another device finished this upload first; nothing was overwritten', { conflict: true })
  tick()
  return ok({ revision: 1, written, base: baseOf(await store.readAll(uid, historyId)) })
}
const evidenceDoc = (e, device) => ({ id: e.id, importId: e.importId, accountLabel: e.accountLabel, bytes: e.bytes, sha256: e.sha256, chunkCount: e.chunkCount, device })
const headFrom = (h, archive) => ({ archiveId: h.archiveId, schemaVersion: h.schemaVersion, revision: archive.revision, savedAt: archive.savedAt, importOrder: h.importOrder, shape: h.shape, orphanConflicts: h.orphanConflicts, checkpoint: h.checkpoint, payloadSha256: h.checkpoint.payloadSha256 })

// ---- pull ----
// -> { ok, state, baseline, revision, base } | { ok:false, error }   (base = what the device syncs edits against)
export async function pull(store, uid, historyId) {
  const parts = await store.readAll(uid, historyId)
  if (!parts.head) return fail('no cloud copy of this history')
  const r = rebuild(parts)
  if (r.error) return fail(r.error)
  // review LOW: a malformed extra is dropped on its own (it can never make the history unopenable)
  const extras = parts.records.filter((x) => !x.deleted && ridOk(x) && isExtra(x)).flatMap((x) => { try { return [{ kind: x.kind, key: x.key, value: JSON.parse(x.json), device: x.device || null, rev: x.rev }] } catch { return [] } })
  return ok({ state: r.restored.state, baseline: r.restored.reviewBaseline, revision: parts.head.revision, base: baseOf(parts), text: r.text, extras, payloadSha256: parts.head.payloadSha256, savedAt: parts.head.savedAt })
}
const baseOf = (parts) => ({
  revision: parts.head.revision, importOrder: [...parts.head.importOrder],
  importIds: parts.head.importOrder.map((id) => (parts.evidence.find((e) => (e.id || e.importId) === id) || {}).importId).filter(Boolean),
  records: Object.fromEntries(parts.records.filter(ridOk).map((r) => [recordId(r), { rev: r.rev, json: r.deleted ? null : r.json, pos: r.pos ?? null, h: r.deleted ? null : skey(r) }])),
})
// P1: the base a device keeps between syncs — revisions and value hashes only (no trading data in browser storage twice)
export const compactBase = (base) => ({ revision: base.revision, importOrder: base.importOrder, importIds: base.importIds, records: Object.fromEntries(Object.entries(base.records).map(([id, b]) => [id, { rev: b.rev, h: bkey(b) }])) })

// ---- commit (online, or on reconnect after offline edits) ----
// local: { base (from pull / the last commit), state (the device's current history), baseline, pendingImports: [{ text, meta }] }
// -> { ok, revision, applied: [recordId], conflicts: [{ id, kind, key, mine, theirs, base }], base } | { ok:false, error }
export async function commit(store, uid, historyId, local, { device = 'device', now = () => new Date().toISOString(), maxTries = 3, resolve = {} } = {}) {
  const base = local.base
  const baseImportIds = base.importIds || []
  const localImportIds = local.state.imports.map((i) => i.importId)
  // re-check NEW-3: removing or replacing an imported file (identityOps) is not synced in P0 — refused, never silently dropped
  const removed = baseImportIds.filter((id) => !localImportIds.includes(id))
  if (removed.length) return fail(`${removed.length === 1 ? 'an imported file was' : `${removed.length} imported files were`} removed or replaced on this device; removing files is not synced yet, so nothing was written`, { removedImports: removed })
  // what THIS device changed since its base, record by record (null json = removed)
  const mine = new Map()
  const localD = decompose(archiveAt(local.state, historyId, base.revision + 1, now(), local.baseline || {}))
  // extras: given -> they are this device's full set (an answer missing here was removed); not given -> left as they are
  const withExtras = Array.isArray(local.extras)
  const localRecs = byId([...localD.records, ...(withExtras ? extraRecs(local.extras) : [])])
  for (const [id, r] of localRecs) { const b = base.records[id]; if (bkey(b) !== skey(r)) mine.set(id, { rec: r, json: r.json, sig: skey(r) }) }
  // an extra missing here is a removal only inside local.extrasScope (when given): this device's current questions
  const mayRemove = (id) => !id.startsWith('x.') || (withExtras && (!local.extrasScope || local.extrasScope.has(id)))
  for (const [id, b] of Object.entries(base.records)) if (bkey(b) != null && !localRecs.has(id) && mayRemove(id)) mine.set(id, { rec: null, json: null, sig: null })
  const newImports = localImportIds.filter((id) => !baseImportIds.includes(id))
  // no file text at hand (the PC syncing its own saved history): the new files' evidence comes from THIS device's history,
  // which is only exact while the cloud still has the import list this device last synced
  // P2 review BLOCKER 1: the outbox's mere presence never decides anything; per attempt below: files the cloud holds
  // already are SENT; if the cloud's import list is still a prefix of this device's, this device's own evidence is exact;
  // otherwise every remaining file must be re-applied from its text — or nothing is written
  const resolved = (id) => { const r = resolve[id]; return !r ? null : typeof r === 'string' ? { choice: r, theirsH: P1_CHOICE } : r }

  for (let attempt = 0; attempt < maxTries; attempt++) {
    const parts = await store.readAll(uid, historyId)
    if (!parts.head || parts.head.status !== 'ready') return fail('no complete cloud copy to sync with')
    const cloud = rebuild(parts)
    if (cloud.error) return fail(`the cloud copy did not verify, so nothing was written: ${cloud.error}`)
    const cloudRecs = byId(parts.records.filter((r) => !r.deleted))
    // three-way check per record: changed here AND changed in the cloud since the base, to a different value -> conflict
    const conflicts = [], apply = new Map()
    const cloudImportIds = cloud.restored.state.imports.map((i) => i.importId)
    const toSend = newImports.filter((id) => !cloudImportIds.includes(id))
    const prefix = cloudImportIds.every((id, i) => localImportIds[i] === id)
    let mode = 'none'
    if (toSend.length) {
      if (prefix) mode = 'local'
      else {
        const texts = new Set((local.pendingImports || []).map((p) => p.meta.importId))
        const missing = toSend.filter((id) => !texts.has(id))
        if (missing.length) return fail('another device added imported files, and this device no longer holds the text of its own new file to merge it — import that file again here; nothing was written', { importsMoved: true, missingText: missing })
        mode = 'replay'
      }
    }
    for (const [id, m] of mine) {
      const b = bkey(base.records[id])
      const c = cloudRecs.has(id) ? skey(cloudRecs.get(id)) : null
      const r = resolved(id)
      // P2 review HIGH: a choice applies only to the cloud value the owner SAW (its hash, REMOVED = '∅'); a newer one is
      // asked again (a choice without a hash — an older link — is never treated as current)
      const current = Boolean(r && (r.theirsH === P1_CHOICE || (r.theirsH != null && r.theirsH === (c ?? REMOVED))))
      if (r && r.choice === 'theirs' && current) continue // the owner chose the cloud's value: nothing of this item is sent
      const forced = Boolean(r && r.choice === 'mine' && current)
      // a cloud value this device itself sent in a round that could not finish is not "another device's change"
      const sentByMe = local.sent && c != null && local.sent[id] === c
      if (c !== b && c !== m.sig && !sentByMe && !forced) { conflicts.push({ id, kind: (m.rec || cloudRecs.get(id) || {}).kind, key: (m.rec || cloudRecs.get(id) || {}).key, mine: m.json, theirs: cloudRecs.has(id) ? cloudRecs.get(id).json : null, theirsH: c ?? REMOVED, base: base.records[id] && base.records[id].json !== undefined ? base.records[id].json : null }); continue }
      apply.set(id, m)
    }
    // the history to write: the CLOUD state, plus this device's new imports (replayed in order), plus its non-conflicting edits
    let state = cloud.restored.state
    if (mode === 'replay') {
      const byText = new Map((local.pendingImports || []).map((p) => [p.meta.importId, p]))
      for (const id of localImportIds.filter((x) => toSend.includes(x))) { // this device's order
        const p = byText.get(id)
        const rec = local.state.imports.find((i) => i.importId === id) || {}
        // the file's settings AS SAVED on this device (account, zone, name), not as first read
        const meta = { ...p.meta, fileName: rec.fileName || p.meta.fileName, accountLabel: rec.accountLabel || p.meta.accountLabel, timeZone: rec.timeZone || p.meta.timeZone }
        const adapter = p.adapterId ? adapterById(p.adapterId) : null
        const parsed = adapter ? planImport(state, adapter, p.text, meta, { saveAllowed: () => true }).parsed : parsePerformanceCsv(p.text, meta)
        if (!parsed || parsed.ok === false) return fail(`an imported file (${meta.fileName || 'a CSV'}) could not be re-read to merge it with the other device's files; nothing was written`, { importsMoved: true })
        state = addImport(state, parsed, meta).state
        // the re-applied file must give exactly the rows it gave on this device — or nothing is written
        if (!state.imports.some((i) => i.importId === id) || !sameRowsOf(state, local.state, id)) return fail(`${meta.fileName || 'a file'} did not re-apply to the same trades as on this device; nothing was written — check it here`, { importsMoved: true })
      }
    }
    const merged = recordsMerge(decompose(archiveAt(state, historyId, parts.head.revision + 1, now(), cloud.restored.reviewBaseline)), apply)
    // the imported-file sections from this device (same import list as the cloud's + its new files); the editable ones merged
    if (mode === 'local') state = { ...cloud.restored.state, imports: local.state.imports, lots: local.state.lots, lotImports: local.state.lotImports, duplicates: local.state.duplicates, conflicts: local.state.conflicts }
    state = withSections(state, merged.sections)
    const next = decompose(archiveAt(state, historyId, parts.head.revision + 1, now(), merged.sections.reviewBaseline || cloud.restored.reviewBaseline))
    // new evidence first (create-only; invisible until the head lists it)
    for (const e of next.evidence) {
      if (parts.head.importOrder.includes(e.id)) continue
      // keyed by its body hash: an earlier aborted attempt's body (other predecessors) is a different id — never a block
      if (!(await store.getEvidence(uid, historyId, e.id))) await store.createEvidence(uid, historyId, evidenceDoc(e, device))
      for (const c of e.chunks) if (!(await store.getChunk(uid, historyId, e.id, c.i))) await store.createChunk(uid, historyId, e.id, c)
    }
    // record writes: every record whose value differs from the cloud, each checked against the cloud revision it saw
    const nextRecs = byId(next.records), writes = []
    // extras are not in the history file: the cloud's stay, this device's applied changes go on top
    for (const [id, c] of cloudRecs) if (isExtra(c)) nextRecs.set(id, c)
    for (const [id, m] of apply) if (id.startsWith('x.')) { if (m.rec) nextRecs.set(id, m.rec); else nextRecs.delete(id) }
    const allRecs = byId(parts.records) // tombstones included: a re-added record continues its revision
    for (const [id, r] of nextRecs) { const c = cloudRecs.get(id); if (!c || sig(c) !== sig(r)) writes.push({ id, expectRev: allRecs.has(id) ? allRecs.get(id).rev : 0, data: { kind: r.kind, key: r.key, json: r.json, ...(r.pos != null ? { pos: r.pos } : {}), rid: id, deleted: false } }) }
    for (const [id, c] of cloudRecs) if (!nextRecs.has(id)) writes.push({ id, expectRev: c.rev, data: { kind: c.kind, key: c.key, json: c.json, rid: id, ...(c.pos != null ? { pos: c.pos } : {}), deleted: true } })
    const newHead = { ...headFrom(next.head, { revision: parts.head.revision + 1, savedAt: next.head.savedAt }), status: 'ready', revision: parts.head.revision + 1, device, updatedAt: now() }
    if (!writes.length && newHead.payloadSha256 === parts.head.payloadSha256) return ok({ revision: parts.head.revision, applied: [], conflicts, base: baseOf(parts), unchanged: true })
    const recWrites = writes.map((w) => ({ id: w.id, expectRev: w.expectRev, data: { ...w.data, rev: w.expectRev + 1, headRev: newHead.revision, device } }))
    // SELF-CHECK (security review B1): rebuild exactly what this commit would leave in the cloud — the stored records with
    // these writes applied, the stored + new evidence, the new head — and refuse unless it equals the new checkpoint. A codec
    // mismatch can then never become a permanently unreadable cloud copy.
    const after = new Map([...allRecs]); for (const w of recWrites) after.set(w.id, w.data)
    // re-check NEW-2: the new evidence is read back FROM THE STORE (a part planted by anyone else is caught here, before the
    // head can ever list it)
    const fresh = next.evidence.filter((e) => !parts.head.importOrder.includes(e.id))
    const stored = !fresh.length ? [] : store.getEvidenceFull
      ? (await Promise.all(fresh.map((e) => store.getEvidenceFull(uid, historyId, e.id)))).filter(Boolean)
      : (await store.readAll(uid, historyId)).evidence.filter((e) => fresh.some((f) => f.id === e.id))
    const evAfter = [...parts.evidence, ...stored]
    const check = assemble({ head: { ...newHead, status: 'ready' }, evidence: evAfter, records: [...after.values()] })
    if (check.error || check.payloadSha256 !== newHead.payloadSha256) return fail(`this change could not be verified before writing, so nothing was written${check.error ? `: ${check.error}` : ''}`)
    const res = await store.commit(uid, historyId, { expectRevision: parts.head.revision, head: newHead, records: recWrites })
    if (res.ok) {
      const after = await store.readAll(uid, historyId)
      return ok({ revision: newHead.revision, applied: [...apply.keys()], sent: Object.fromEntries([...apply].filter(([, m]) => m.sig != null).map(([id, m]) => [id, m.sig])), conflicts, base: baseOf(after) })
    }
    // the head moved (another device committed meanwhile): rebase and try again
  }
  return fail('the cloud copy kept changing; nothing was written — try again')
}

// cloud records + this device's applied changes -> the editable sections (decisions, external, lists, reviewBaseline)
function recordsMerge(cloudD, apply) {
  const recs = byId(cloudD.records)
  for (const [id, m] of apply) { if (m.json == null) recs.delete(id); else recs.set(id, m.rec) }
  const head = { ...cloudD.head, status: 'ready' }
  // reuse the codec's section reassembly on the merged records (no evidence needed for the editable sections)
  const sections = {}
  for (const [section, s] of Object.entries(head.shape)) {
    const rs = [...recs.values()].filter((r) => r.kind === section || r.kind.startsWith(`${section}.`))
    if (s.t === 'list') sections[section] = rs.filter((r) => r.kind === section).sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)).map((r) => JSON.parse(r.json))
    else if (s.t === 'scalar') { const r = rs.find((x) => x.key === '_'); sections[section] = r ? JSON.parse(r.json) : null }
    else {
      const o = {}
      for (const [f, t] of Object.entries(s.fields)) if (t === 'map') o[f] = {}
      for (const r of rs) {
        if (r.kind === section) o[r.key] = JSON.parse(r.json)
        else { const f = r.kind.slice(section.length + 1); o[f] = o[f] || {}; o[f][r.key] = JSON.parse(r.json) }
      }
      sections[section] = o
    }
  }
  // sections a device added that the cloud never had (e.g. the first fee rate)
  for (const r of recs.values()) {
    const sec = r.kind.split('.')[0]
    if (sections[sec] !== undefined) continue
    if (r.kind === sec && r.pos != null) { sections[sec] = [...recs.values()].filter((x) => x.kind === sec).sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)).map((x) => JSON.parse(x.json)) }
  }
  return { sections }
}
const LIST_SECTIONS = ['brokerSummaries', 'feeRates', 'platformSummaries', 'reportedTrades', 'identityLinks', 'replacedReports']
function withSections(state, sections) {
  const s = { ...state }
  if (sections.decisions) s.decisions = sections.decisions
  if (sections.external) s.external = sections.external
  for (const k of LIST_SECTIONS) if (sections[k] !== undefined) s[k] = sections[k]
  return s
}

// the trade rows one imported file stands for in a state (rows it introduced or re-saw), as a sorted list
function rowsOf(state, importId) {
  const out = []
  for (const [uid, lot] of Object.entries(state.lots || {})) {
    const seen = (state.lotImports && state.lotImports[uid]) || [lot.source && lot.source.importId]
    if (seen.includes(importId)) out.push(uid)
  }
  return out.sort()
}
const sameRowsOf = (a, b, importId) => rowsOf(a, importId).join() === rowsOf(b, importId).join()

// P2: a state with the given records taken from ANOTHER state (by record id; a missing record = removed). Used to keep this
// device's value of an unresolved conflict when the rest of the cloud copy is written over the device copy.
export function overlayRecords(onto, from, historyId, ids, baselines = {}) {
  if (!ids.length) return onto
  const at = (st, bl) => decompose(archiveAt(st, historyId, 1, '2000-01-01T00:00:00.000Z', bl || {}))
  const target = at(onto, baselines.onto)
  const source = byId([...at(from, baselines.from).records])
  const apply = new Map(ids.map((id) => [id, source.has(id) ? { rec: source.get(id), json: source.get(id).json } : { rec: null, json: null }]))
  return withSections(onto, recordsMerge(target, apply).sections)
}

// the hash a choice records for a value that was REMOVED in the cloud; P1's plain 'mine'/'theirs' (one explicit send by
// the owner, the conflict shown just before) keep their meaning there
const REMOVED = '∅'
const P1_CHOICE = { p1: true }

// a one-line fingerprint of a device's view (tests / diagnostics)
export const viewDigest = (state) => sha256Hex(canonical({ decisions: state.decisions, external: state.external }))
