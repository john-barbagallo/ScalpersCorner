// CLOUD HISTORY P1 — the four user-level operations, each complete and verified, over an injected store. PURE (no React).
//
//   planCopy        what a copy would send (files, parts, records, answers, bytes, today's usage) — shown BEFORE consent
//   copyToCloud     PC: first copy (migration). Reset guard -> upload (create-only, resumable, retried) -> pull back ->
//                   exact parity with this device's history (manifest + boundary answers) — or it is reported as failed
//   updateCloudCopy PC: send this device's later changes (new imports, notes, fees, answers) against the base it last
//                   synced; changes made elsewhere meanwhile are CONFLICTS, never overwritten; parity checked after
//   listCloudCopies / openCloudCopy  second device, READ-ONLY: the verified history file + answers, or a refusal
//
// Nothing here runs on its own: every call is an explicit owner action (no automatic synchronization in P1).
import { upload, pull, commit, compactBase, measured, firstCopyBase } from './sync.js'
import { readLink, linkKey, writeLink, uploadClaim, xbaseKey, writeXbase } from './linkStore.js'
import { prepareArchive, canonical } from '../review/archive.js'
import { sha256Hex } from '../review/sha256.js'
import { migrationManifest, parity } from './migration.js'
import { boundaryExtras, boundariesFromExtras, mergeBoundaries, sameAnswer, boundaryRecordKey, BOUNDARY_KIND } from './boundaries.js'
import { recordId } from './codec.js'
import { resetGuard, withRetry, metered } from './guards.js'

const fail = (error, x = {}) => ({ ok: false, error, ...x })
const errText = (e) => (e && e.code === 'permission-denied' ? 'the cloud refused this (your access or a reset changed) — nothing more was written' : (e && e.message) || 'the connection failed')

// the answers this history asks, from the local stores (the caller passes journalCandidates(...).checks keys)
const extrasOf = ({ flat, other, keys }) => boundaryExtras({ flat, other, keys })
const scopeOf = (b) => new Set(((b && b.keys) || []).map((k) => recordId({ kind: BOUNDARY_KIND, key: boundaryRecordKey(k) })))

export function planCopy({ state, historyId, baseline = {}, boundary = {}, meter = null, now = () => new Date().toISOString() }) {
  const extras = extrasOf(boundary)
  let fit
  try { fit = measured(state, historyId, 1, now(), baseline, extras) } catch (e) { return fail(e.message) }
  if (fit.error) return fail(`${fit.error}. Nothing can be copied until it is smaller or removed`, { tooLarge: true })
  const { d } = fit
  const parts = d.evidence.reduce((n, e) => n + 1 + e.chunks.length, 0)
  const writes = 1 + parts + d.records.length + extras.length + 1
  const bytes = d.evidence.reduce((n, e) => n + e.bytes, 0) + d.records.reduce((n, r) => n + r.json.length, 0)
  const left = meter ? meter.left() : null
  return {
    ok: true, files: state.imports.length, evidenceParts: parts, records: d.records.length, answers: extras.length, writes, bytes,
    // the copy reads back every part it wrote (verification) — about as many reads as writes
    reads: writes + 2, withinToday: !left || (left.writes >= writes && left.reads >= writes + 2), left,
  }
}

const idsOf = (o, extras) => { const m = measured(o.state, o.historyId, 1, '2000-01-01T00:00:00.000Z', o.baseline || {}, extras); return new Set(m.error ? [] : [...m.d.records, ...m.xr].map(recordId)) }

// opts: { store, uid, historyId, state, baseline, boundary: { flat, other, keys }, resetMeta, ack, evalId, device,
//         onProgress, meter, now, sleep }
export async function copyToCloud(o) {
  const g = resetGuard(o.resetMeta, o.state, o.ack)
  if (!g.ok) return fail(g.message, { blocked: g.blocked || null, needsReimport: g.needsReimport || null })
  const store = o.meter ? metered(o.store, o.meter) : o.store
  const plan = planCopy(o)
  if (!plan.ok) return plan
  if (!plan.withinToday) return fail('this copy needs more cloud reads / writes than are left today on this device — try again tomorrow (UTC)', { plan })
  const extras = extrasOf(o.boundary || {})
  const claim = o.scope && o.get && o.set ? uploadClaim(o) : null
  let up
  try {
    up = await withRetry(() => upload(store, { claim, uid: o.uid, historyId: o.historyId, state: o.state, baseline: o.baseline || {}, evalId: o.evalId || null, device: o.device || 'device', now: o.now, extras, onProgress: o.onProgress, headExtra: g.resetAck != null ? { resetAck: g.resetAck } : {} }), { sleep: o.sleep, onRetry: o.onRetry })
  } catch (e) { return fail(`the copy stopped before it finished: ${errText(e)} — what was sent stays invisible; copy again to resume`, { interrupted: true }) }
  // SC-012: this device's own finished first copy whose answer got lost, edited here since. Revision 1 = nobody has changed
  // it, so it is exactly what this device sent: a sound base for sending the edits since.
  // With `resume` (sync) nothing is sent here: the link is written first, on the base of what was sent, and the sync rounds do
  // the rest — at any revision, with their conflict checks, and again and again until it is finished.
  if (up.own) {
    try {
      const p = await withRetry(() => pull(store, o.uid, o.historyId), { sleep: o.sleep })
      if (p.ok && o.resume) return { ok: true, resumed: true, revision: p.revision, base: firstCopyBase(p.base, { mine: idsOf(o, extras), importIds: o.state.imports.map((i) => i.importId) }) }
      if (p.ok && p.revision === 1) up = await withRetry(() => commit(store, o.uid, o.historyId, { base: p.base, state: o.state, baseline: o.baseline || {}, extras, extrasScope: scopeOf(o.boundary) }, { device: o.device || 'device', now: o.now }), { sleep: o.sleep })
    } catch (e) { return fail(`the copy stopped before it finished: ${errText(e)} — copy again to resume`, { interrupted: true }) }
  }
  if (!up.ok) return up
  return verifyAgainst(store, o, { revision: up.revision, already: Boolean(up.already) })
}

// pull the cloud copy back and require it to equal this device's history exactly (manifest) with the same answers
async function verifyAgainst(store, o, extra) {
  let p
  try { p = await withRetry(() => pull(store, o.uid, o.historyId), { sleep: o.sleep }) } catch (e) { return fail(`the copy was written but could not be read back to verify it: ${errText(e)} — open “Check the cloud copy” later`, { unverified: true }) }
  if (!p.ok) return fail(`the cloud copy did not verify: ${p.error}`, { unverified: true })
  const local = migrationManifest(o.state, { archiveId: o.historyId, baseline: o.baseline || {} })
  const cloud = migrationManifest(p.state, { archiveId: o.historyId, baseline: p.baseline || {} })
  const diffs = parity(local, cloud)
  const want = boundariesFromExtras(extrasOf(o.boundary || {})), got = boundariesFromExtras(p.extras)
  const asked = o.boundary && o.boundary.keys ? new Set(o.boundary.keys) : null
  const keys = [...new Set([...Object.keys(want.flat), ...Object.keys(want.other), ...Object.keys(got.flat), ...Object.keys(got.other)])].filter((k) => !asked || asked.has(k))
  for (const k of keys) if (!sameAnswer({ yes: want.flat[k], other: want.other[k] }, { yes: got.flat[k], other: got.other[k] })) diffs.push(`boundary answer ${k.slice(0, 40)}… differs`)
  // review HIGH 1: NO base with a failed check — the base must only ever describe what this device holds; a cloud copy
  // that differs (e.g. another device's changes this device cannot take in yet) keeps the device's previous base
  if (diffs.length) return fail('the cloud copy is not identical to this device’s history', { parity: diffs, revision: p.revision })
  return { ok: true, ...extra, revision: p.revision, base: compactBase(p.base), manifest: local, answers: keys.length, payloadSha256: p.payloadSha256 }
}

// opts: { store, uid, historyId, state, baseline, base (compact, from the last copy / update), boundary, resetMeta,
//         resolve: { [recordId]: 'mine' | 'theirs' }, device, meter, now, sleep }
export async function updateCloudCopy(o) {
  if (!o.base) return fail('this device has not copied this history yet — use “Copy to the cloud” first')
  const g = resetGuard(o.resetMeta, o.state, o.ack)
  if (!g.ok) return fail(g.message, { blocked: g.blocked || null, needsReimport: g.needsReimport || null })
  // review LOW: an update is checked against today's cap too (the copy is read about twice: rebase + verify; the metered
  // store still stops at the cap op by op, so this only refuses an update that clearly cannot finish today)
  if (o.meter) {
    const plan = planCopy(o)
    const left = o.meter.left()
    if (plan.ok && (left.writes < plan.writes || left.reads < 2 * plan.writes)) return fail('sending changes needs more cloud reads / writes than are left today on this device — try again tomorrow (UTC)')
  }
  const store = o.meter ? metered(o.store, o.meter) : o.store
  // review MEDIUM: an answer is removed in the cloud only for a question this history asks NOW (cleared here); answers to
  // questions it no longer asks (another file list) are left as they are
  const extrasScope = scopeOf(o.boundary)
  let r
  try {
    r = await withRetry(() => commit(store, o.uid, o.historyId, { base: o.base, state: o.state, baseline: o.baseline || {}, extras: extrasOf(o.boundary || {}), extrasScope }, { device: o.device || 'device', now: o.now, resolve: o.resolve || {} }), { sleep: o.sleep, onRetry: o.onRetry })
  } catch (e) { return fail(`the update stopped: ${errText(e)} — nothing partial is visible; try again`, { interrupted: true }) }
  if (!r.ok) return r
  // review HIGH 2: NO new base while conflicts are open — they stay conflicts (shown again) until the owner chooses
  if (r.conflicts.length) return { ok: true, partial: true, conflicts: r.conflicts, revision: r.revision }
  return verifyAgainst(store, o, { unchanged: Boolean(r.unchanged) })
}

// the cloud copies this account can open (newest first); never their content
export async function listCloudCopies({ store, uid, meter = null }) {
  const s = meter ? metered(store, meter) : store
  try {
    const heads = await s.listHeads(uid)
    return { ok: true, copies: heads.filter((h) => h.status === 'ready').map((h) => ({ historyId: h.archiveId, revision: h.revision, savedAt: h.savedAt || null, updatedAt: h.updatedAt || null, device: h.device || null, evalId: h.evalId || null, payloadSha256: h.payloadSha256 })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))), unfinished: heads.filter((h) => h.status === 'uploading').length }
  } catch (e) { return fail(errText(e)) }
}

// second device: the verified history file of one cloud copy. known: { payloadSha256, revision } this device already holds
// -> { unchanged } after a single read (review MEDIUM: the revision too — an answer-only change keeps the history's hash).
export async function openCloudCopy({ store, uid, historyId, known = null, meter = null, sleep }) {
  const s = meter ? metered(store, meter) : store
  try {
    if (known && known.payloadSha256) { const h = await s.getHead(uid, historyId); if (h && h.status === 'ready' && h.payloadSha256 === known.payloadSha256 && h.revision === known.revision) return { ok: true, unchanged: true, revision: h.revision } }
    const p = await withRetry(() => pull(s, uid, historyId), { sleep })
    if (!p.ok) return fail(`the cloud copy could not be opened: ${p.error}`)
    const manifest = migrationManifest(p.state, { archiveId: historyId, baseline: p.baseline || {} })
    return { ok: true, text: p.text, revision: p.revision, payloadSha256: p.payloadSha256, savedAt: p.savedAt, manifest, boundaries: boundariesFromExtras(p.extras) }
  } catch (e) { return fail(`the cloud copy could not be opened: ${errText(e)}`) }
}

// ---------------- P2: automatic two-way sync (syncer.js runs the rounds) ----------------
// TURN ON SYNC for this device's current history: the P1 verified copy (consent, reset guard, parity) — or, when the
// cloud already holds exactly this history, nothing is sent — then the device link (linkStore.js).
// o: copyToCloud's options + { localId, scope, get, set, localSha (the device copy's payloadSha256), current }
// SC-013: current() reads the device's current history again -> { localId, historyId, payloadSha256 }. It must still be the one
// that was checked before anything is sent, and still the same history before the link is written (an edit made while the
// copy ran is fine: the first round sends it).
const STALE = 'this device’s history changed since it was checked — nothing was linked; check again'
const LINK_REFUSED = 'this browser’s storage is full or blocked, so sync could not be turned on here'
export async function enableSync(o) {
  if (readLink(o.get(linkKey(o.scope, o.localId)))) return fail('sync is already on for this history on this device')
  const sameHistory = (c) => Boolean(c) && c.localId === o.localId && c.historyId === o.historyId
  if (o.current) { const c = await o.current(); if (!sameHistory(c) || c.payloadSha256 !== o.localSha) return fail(STALE, { stale: true }) }
  const r = await copyToCloud({ ...o, resume: true })
  if (!r.ok) return r
  if (o.current && !sameHistory(await o.current())) return fail(STALE, { stale: true })
  if (readLink(o.get(linkKey(o.scope, o.localId)))) return fail('sync is already on for this history on this device')
  // P3: syncedExtrasSha null — the first sync round sends this device's plans, rules, notes, answers and the rest (extras.js),
  // in bounded rounds, through the same three-way commit as every later change; the extras base (its own key) starts with
  // only the export-boundary answers the copy just sent (as in SC-R2: they are in the cloud as this device holds them, so a
  // later change here is a change, not a conflict); every other extra record starts outside it
  const startX = Object.fromEntries(Object.entries((r.base && r.base.records) || {}).filter(([id]) => id.startsWith(`${BOUNDARY_KIND}~`)))
  if (o.set(xbaseKey(o.scope, o.localId), writeXbase(o.historyId, startX)) === false) return fail(LINK_REFUSED)
  const linked = o.set(linkKey(o.scope, o.localId), writeLink({ historyId: o.historyId, linkedAt: (o.now || (() => new Date().toISOString()))(), base: r.base, syncedSha: r.resumed ? null : o.localSha || r.payloadSha256, syncedExtrasSha: null, conflicts: [], resolve: {}, paused: false, revision: r.revision, evalId: o.evalId || null }))
  if (linked === false) return fail(LINK_REFUSED)
  const claim = uploadClaim(o)
  if (claim) claim.set(null)
  return { ...r, linked: true }
}

// USE A CLOUD HISTORY ON THIS DEVICE (two-way): written INTO this device's current history, which must hold nothing yet
// (a fresh device / a fresh account) — never over a history with trades. o: { store, uid, scope, localId, historyId, idb,
// evalId, device, meter, now, get, set, boundary: { merge }, channel }
export async function adoptOnDevice(o) {
  const { openLocalHistory } = await import('../review/localHistory.js')
  const { historyDbName } = await import('../review/storageScope.js')
  if (readLink(o.get(linkKey(o.scope, o.localId)))) return fail('this device history is already synced')
  const s = o.meter ? metered(o.store, o.meter) : o.store
  const head = await s.getHead(o.uid, o.historyId)
  if (!head || head.status !== 'ready') return fail('that cloud history is not complete')
  if (o.evalId && head.evalId && head.evalId !== o.evalId) return fail('that cloud history belongs to another evaluation — it can only be opened read-only here')
  const op = await openLocalHistory(o.idb, historyDbName(o.scope, o.localId))
  if (!op.ok) return fail(`this device’s history cannot be opened: ${op.message}`)
  const db = op.db
  try { return await adoptInto(o, db, s, head) } finally { try { db.close() } catch { /* closed */ } }
}
async function adoptInto(o, db, s, head) {
  const { loadLocal, writeLocal } = await import('../review/localHistory.js')
  const { historyChannelName } = await import('../review/storageScope.js')
  const cur = await loadLocal(db)
  let expected = 0
  if (cur.kind === 'ok') {
    const { parseArchive: pa } = await import('../review/archive.js')
    const st = pa(cur.record.archiveText)
    // review MEDIUM: EMPTY means empty — no files, rows, notes, ideas, fees, rates or summaries (nothing to overwrite)
    const { emptyState } = await import('../review/store.js')
    if (st.error || canonical(st.restored.state) !== canonical(emptyState())) return fail('this device’s current history already holds data (trades, notes, fees or settings) — start a fresh account here first, or open the cloud copy read-only')
    expected = cur.record.localRevision
  } else if (cur.kind !== 'empty') return fail('this device’s current history cannot be read — nothing was changed')
  let p
  // read through the device's part cache when given (fills it: the first sync round then reads only what changed)
  const { cachedReader } = await import('./cache.js')
  const rs = o.kv ? { ...s, readAll: cachedReader(s, o.kv).readAll } : s
  try { p = await withRetry(() => pull(rs, o.uid, o.historyId), { sleep: o.sleep }) } catch (e) { return fail(`the cloud history could not be read: ${errText(e)}`) }
  if (!p.ok) return fail(`the cloud history did not verify: ${p.error}`)
  const now = o.now || (() => new Date().toISOString())
  const prep = prepareArchive(p.state, { archiveId: o.historyId, revision: 1, savedAt: now(), commit: 'cloud-sync' }, p.baseline || {})
  if (prep.error) return fail(prep.error)
  const w = await writeLocal(db, { expectedRevision: expected, archiveText: prep.text, archiveId: o.historyId, archiveRevision: prep.archive.revision, payloadSha256: prep.archive.manifest.payloadSha256, savedAt: now(), tabId: 'cloud-sync' })
  if (!w.ok) return fail(`the cloud history could not be saved on this device: ${w.message}`)
  // P3: the extra records (plans, rules, notes, answers…) are NOT in this device's starting base: the first sync round takes
  // them into this device's stores through the same per-item compare-and-swap as every later change (one already here
  // with other content is a conflict shown to the owner, never replaced). A base listing them would make this device's
  // not-yet-taken records look REMOVED here and send their removal.
  // The export-boundary answers are ADDED at once where this device has none (nothing here can be overwritten: no base yet);
  // one answered differently here stays, and the first round lists it as a conflict. As in SC-R2, an answer this device now
  // holds as the cloud has it starts in the base (it came from the cloud: a later change here is a change, not a conflict);
  // one answered differently here does not (no common base: the first round asks)
  const startX = {}
  if (o.boundary && o.boundary.merge) {
    const cloudB = boundariesFromExtras(p.extras)
    const differing = new Set(mergeBoundaries((o.boundary.read && o.boundary.read()) || {}, cloudB).differing)
    o.boundary.merge(cloudB)
    const keep = new Set([...Object.keys(cloudB.flat), ...Object.keys(cloudB.other)].filter((k) => !differing.has(k)).map((k) => recordId({ kind: BOUNDARY_KIND, key: boundaryRecordKey(k) })))
    for (const [id, r] of Object.entries(compactBase(p.base).records)) if (keep.has(id)) startX[id] = r
  }
  const startBase = compactBase(p.base)
  startBase.records = Object.fromEntries(Object.entries(startBase.records).filter(([id]) => !id.startsWith('x.')))
  if (o.set(xbaseKey(o.scope, o.localId), writeXbase(o.historyId, startX)) === false) return fail(`${LINK_REFUSED}; the cloud history is on this device, but it does not sync`, { saved: true })
  const linked = o.set(linkKey(o.scope, o.localId), writeLink({ historyId: o.historyId, linkedAt: now(), base: startBase, syncedSha: prep.archive.manifest.payloadSha256, syncedExtrasSha: null, conflicts: [], resolve: {}, paused: false, revision: p.revision, evalId: head.evalId || null }))
  if (linked === false) return fail(`${LINK_REFUSED}; the cloud history is on this device, but it does not sync`, { saved: true })
  try { const c = o.channel && o.channel(historyChannelName(o.scope, o.localId)); if (c) { c.postMessage({ type: 'committed', localRevision: w.localRevision, tabId: 'cloud-sync' }); c.close() } } catch { /* no tab open */ }
  return { ok: true, revision: p.revision, trips: migrationManifest(p.state, { archiveId: o.historyId }).trips }
}
