// CLOUD HISTORY P0 — the prepared rules + the Firestore store + the sync engine, against the Firestore + Auth EMULATORS (a
// demo- project; synthetic accounts and histories). The repository's own firestore.rules with only the owner literal swapped
// for a synthetic account's uid (asserted). NOT a deployment: nothing here reaches a real project.
// Run: firebase emulators:exec --config tools/cloud-emulator/firebase.json --only firestore,auth --project demo-ch "node tools/cloud-emulator/run.cjs demo-ch"
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc, terminate } from 'firebase/firestore'
import { firestoreStore } from './firestoreStore.js'
import { upload, pull, commit } from './sync.js'
import { migrationManifest, parity } from './migration.js'
import { rich, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { annotateTrip } from '../review/ideas.js'
import { setDecisions } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { canonical } from '../review/archive.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8287'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9398'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-ch'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

const RULES = fs.readFileSync(process.env.RULES_FILE || path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
const OWNER_RE = /function owner\(\) \{ return '[^']+'; \}/
async function loadRules(content) {
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status + ' ' + (await r.text()))
}
const toV = (v) => (v === null ? { nullValue: null } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(toV) } } : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } } : { stringValue: String(v) })
async function adminSet(p, fields) {
  const r = await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, toV(v)])) }) })
  if (!r.ok) throw new Error('seed failed: ' + r.status)
}
async function adminDelete(p) { await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } }) }
const apps = []
function client(name) {
  const app = initializeApp({ apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT }, name)
  const auth = getAuth(app); connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true })
  const db = getFirestore(app); const [h, p] = HOST.split(':'); connectFirestoreEmulator(db, h, Number(p))
  apps.push({ app, db })
  return { app, auth, db }
}
const run = Date.now().toString(36)
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
let t = Date.parse('2026-11-24T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
const note = (state, k, text) => setDecisions(state, annotateTrip(state.decisions, k, { note: text }).decisions)
const keysA = (state) => deriveLab(state).trips.filter((x) => x.accountLabel === 'Eval A').map((x) => x.tripKey)
const th = (c) => 'th-' + c.repeat(32)

let PC, PHONE, M, REV, S, uidO, uidM, uidR, uidS
beforeAll(async () => {
  PC = client('pc-' + run); uidO = (await createUserWithEmailAndPassword(PC.auth, `owner-${run}@example.test`, 'synthetic-pass-123')).user.uid
  // the same signed-in owner on a second device
  PHONE = client('phone-' + run)
  const { signInWithEmailAndPassword } = await import('firebase/auth')
  await signInWithEmailAndPassword(PHONE.auth, `owner-${run}@example.test`, 'synthetic-pass-123')
  M = client('member-' + run); uidM = (await createUserWithEmailAndPassword(M.auth, `member-${run}@example.test`, 'synthetic-pass-123')).user.uid
  REV = client('revoked-' + run); uidR = (await createUserWithEmailAndPassword(REV.auth, `revoked-${run}@example.test`, 'synthetic-pass-123')).user.uid
  S = client('stranger-' + run); uidS = (await createUserWithEmailAndPassword(S.auth, `stranger-${run}@example.test`, 'synthetic-pass-123')).user.uid
  expect(OWNER_RE.test(RULES)).toBe(true)
  await loadRules(RULES.replace(OWNER_RE, `function owner() { return '${uidO}'; }`))
  // membership is data written by the members Function: M active, REV revoked, S nothing (verified e-mail claims are not
  // available for emulator password accounts, so members are exercised through the owner path and refusals)
  await adminSet(`members/${uidM}`, { uid: uidM, status: 'active' })
  await adminSet(`members/${uidR}`, { uid: uidR, status: 'revoked' })
}, 60000)
afterAll(async () => { for (const a of apps) { try { await terminate(a.db) } catch { /* closed */ } try { await deleteApp(a.app) } catch { /* closed */ } } })

describe('migration through the real rules: parity, preservation, interruption, repetition', () => {
  it('PC uploads; the phone (same account, another device) rebuilds the identical history; the PC records are untouched', async () => {
    const pc = rich(), before = canonical(pc)
    const r = await upload(firestoreStore(PC.db), { uid: uidO, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })
    expect(r).toMatchObject({ ok: true, revision: 1 })
    expect(canonical(pc)).toBe(before)
    const phone = await pull(firestoreStore(PHONE.db), uidO, ARCHIVE_ID)
    expect(phone.ok).toBe(true)
    expect(parity(migrationManifest(pc), migrationManifest(phone.state))).toEqual([])
  })
  it('re-running the migration writes nothing', async () => {
    expect(await upload(firestoreStore(PC.db), { uid: uidO, historyId: ARCHIVE_ID, state: rich(), device: 'pc', now })).toMatchObject({ ok: true, already: true, written: 0 })
  })
  it('an interrupted migration is invisible; resuming completes it', async () => {
    const id = th('a')
    await expect(upload(firestoreStore(PC.db), { uid: uidO, historyId: id, state: rich(), device: 'pc', now, interruptAfter: 4 })).rejects.toThrow(/interrupted/)
    expect((await pull(firestoreStore(PHONE.db), uidO, id)).error).toMatch(/not complete yet/)
    expect((await upload(firestoreStore(PC.db), { uid: uidO, historyId: id, state: rich(), device: 'pc', now })).ok).toBe(true)
    expect((await pull(firestoreStore(PHONE.db), uidO, id)).ok).toBe(true)
  })
})

describe('immutable evidence, revision-checked records', () => {
  const ref = (...p) => doc(PC.db, 'users', uidO, 'histories', ARCHIVE_ID, ...p)
  it('evidence and chunks cannot be changed or deleted; the head cannot be deleted', async () => {
    const { evidence } = await firestoreStore(PC.db).readAll(uidO, ARCHIVE_ID)
    const e = evidence[0]
    await denied(updateDoc(ref('imports', e.id), { bytes: 1 }))
    await denied(deleteDoc(ref('imports', e.id)))
    await denied(setDoc(ref('imports', e.id, 'chunks', '0'), { i: 0, data: 'x', sha256: 'f'.repeat(64) }))
    await denied(deleteDoc(ref('imports', e.id, 'chunks', '0')))
    // security review H2: no stray part beyond the declared count, none under evidence that does not exist
    await denied(setDoc(ref('imports', e.id, 'chunks', String(e.chunkCount)), { i: e.chunkCount, data: 'x', sha256: 'f'.repeat(64) }))
    await denied(setDoc(ref('imports', 'a'.repeat(64), 'chunks', '0'), { i: 0, data: 'x', sha256: 'f'.repeat(64) }))
    await denied(deleteDoc(ref()))
  })
  it('the same imported file cannot be created twice (a duplicate import is never a second copy)', async () => {
    const { evidence } = await firestoreStore(PC.db).readAll(uidO, ARCHIVE_ID)
    const e = evidence[0]
    await denied(setDoc(ref('imports', e.id), { importId: e.importId, accountLabel: e.accountLabel, bytes: e.bytes, sha256: e.sha256, chunkCount: e.chunkCount, device: 'x' }))
  })
  it('a record cannot be edited outside a head revision, nor deleted, nor rewritten with a stale revision', async () => {
    const recs = await firestoreStore(PC.db).listRecords(uidO, ARCHIVE_ID)
    const r = recs.find((x) => x.kind === 'decisions.tripNotes')
    const id = encodeURIComponent(r.key) && `${r.kind}~${encodeURIComponent(r.key)}`
    await denied(updateDoc(ref('records', id), { json: '"overwritten"', rev: r.rev + 1, headRev: 99 }))
    await denied(updateDoc(ref('records', id), { json: '"stale"', rev: r.rev }))
    await denied(deleteDoc(ref('records', id)))
  })
  it('security review M1 / M2: a ready head’s import list cannot drop or reorder imports; a record id must be its own', async () => {
    const h = (await getDoc(ref())).data()
    await denied(updateDoc(ref(), { revision: h.revision + 1, importOrder: h.importOrder.slice(1) }))
    await denied(updateDoc(ref(), { revision: h.revision + 1, importOrder: [...h.importOrder].reverse() }))
    // re-check NEW-1: nothing that is not a new, existing evidence id can be appended
    await denied(updateDoc(ref(), { revision: h.revision + 1, importOrder: [...h.importOrder, 'not-even-hex'] }))
    await denied(updateDoc(ref(), { revision: h.revision + 1, importOrder: [...h.importOrder, h.importOrder[0]] }))
    await denied(updateDoc(ref(), { revision: h.revision + 1, importOrder: [...h.importOrder, 'b'.repeat(64)] }))
    const recs = await firestoreStore(PC.db).listRecords(uidO, ARCHIVE_ID)
    const r = recs.find((x) => x.kind === 'decisions.tripNotes')
    const { writeBatch } = await import('firebase/firestore')
    const b = writeBatch(PC.db)
    b.update(ref(), { revision: h.revision + 1 })
    b.set(ref('records', 'q~1x'), { rid: 'q~1', kind: 'q', key: '1', json: '1', rev: 1, headRev: h.revision + 1, deleted: false, device: 'x' })
    await denied(b.commit())
    void r
  })
  it('malformed or oversized documents are refused (bad ids, oversized chunk / record, unknown fields, wrong head start)', async () => {
    await denied(setDoc(doc(PC.db, 'users', uidO, 'histories', 'th-nothex'), { schema: 1, archiveId: 'th-nothex', status: 'uploading', revision: 0, device: 'x', createdAt: 'x' }))
    const id = th('b')
    await denied(setDoc(doc(PC.db, 'users', uidO, 'histories', id), { schema: 1, archiveId: id, status: 'ready', revision: 5, device: 'x', createdAt: 'x' }))
    await setDoc(doc(PC.db, 'users', uidO, 'histories', id), { schema: 1, archiveId: id, status: 'uploading', revision: 0, device: 'x', createdAt: 'x' })
    const hp = (...p) => doc(PC.db, 'users', uidO, 'histories', id, ...p)
    await denied(setDoc(hp('imports', 'not-a-hash'), { importId: 'not-a-hash', accountLabel: 'A', bytes: 1, sha256: 'f'.repeat(64), chunkCount: 1, device: 'x' }))
    await denied(setDoc(hp('imports', 'e'.repeat(64), 'chunks', '0'), { i: 0, data: 'x'.repeat(200001), sha256: 'f'.repeat(64) }))
    await denied(setDoc(hp('records', 'k~x'), { kind: 'k', key: 'x', json: 'x'.repeat(60001), rev: 1, headRev: 1, deleted: false, device: 'x' }))
    await denied(setDoc(hp('records', 'k~y'), { kind: 'k', key: 'y', json: '1', rev: 1, headRev: 1, deleted: false, device: 'x', extra: true }))
  })
})

describe('offline edits through the real rules: conflict, recovery, no last-write-wins', () => {
  it('both devices edit the same note: the later one gets a conflict, the earlier value stays; recovery keeps the chosen one', async () => {
    const ph0 = await pull(firestoreStore(PHONE.db), uidO, ARCHIVE_ID)
    const pc0 = await pull(firestoreStore(PC.db), uidO, ARCHIVE_ID)
    const [k1, k2] = keysA(pc0.state)
    expect((await commit(firestoreStore(PC.db), uidO, ARCHIVE_ID, { base: pc0.base, state: note(pc0.state, k1, 'Synthetic: PC.') }, { device: 'pc', now })).conflicts).toEqual([])
    let ph = note(ph0.state, k1, 'Synthetic: phone.'); ph = note(ph, k2, 'Synthetic: phone only.')
    const r = await commit(firestoreStore(PHONE.db), uidO, ARCHIVE_ID, { base: ph0.base, state: ph }, { device: 'phone', now })
    expect(r.ok).toBe(true)
    expect(r.conflicts.map((c) => [c.mine, c.theirs])).toEqual([[JSON.stringify(ph.decisions.tripNotes[k1]), JSON.stringify((await pull(firestoreStore(PC.db), uidO, ARCHIVE_ID)).state.decisions.tripNotes[k1])]])
    let s = (await pull(firestoreStore(PC.db), uidO, ARCHIVE_ID)).state
    expect(s.decisions.tripNotes[k1].note).toBe('Synthetic: PC.')
    expect(s.decisions.tripNotes[k2].note).toBe('Synthetic: phone only.')
    expect((await commit(firestoreStore(PHONE.db), uidO, ARCHIVE_ID, { base: r.base, state: ph }, { device: 'phone', now, resolve: { [r.conflicts[0].id]: 'mine' } })).conflicts).toEqual([])
    s = (await pull(firestoreStore(PHONE.db), uidO, ARCHIVE_ID)).state
    expect(s.decisions.tripNotes[k1].note).toBe('Synthetic: phone.')
  })
})

describe('identity isolation and access', () => {
  it('another member, a revoked member and a signed-in stranger can neither read nor write this history', async () => {
    for (const c of [M, REV, S]) {
      await denied(getDoc(doc(c.db, 'users', uidO, 'histories', ARCHIVE_ID)))
      await denied(setDoc(doc(c.db, 'users', uidO, 'histories', th('c')), { schema: 1, archiveId: th('c'), status: 'uploading', revision: 0, device: 'x', createdAt: 'x' }))
    }
  })
  it('a revoked member and a stranger cannot even use their OWN path (admission is checked on every request)', async () => {
    for (const [c, uid] of [[REV, uidR], [S, uidS]]) await denied(setDoc(doc(c.db, 'users', uid, 'histories', th('d')), { schema: 1, archiveId: th('d'), status: 'uploading', revision: 0, device: 'x', createdAt: 'x' }))
  })
  it('the owner cannot write into another user’s path', async () => {
    await denied(setDoc(doc(PC.db, 'users', uidM, 'histories', th('e')), { schema: 1, archiveId: th('e'), status: 'uploading', revision: 0, device: 'x', createdAt: 'x' }))
  })
})

describe('membership: active, then revoked', () => {
  it('an ACTIVE member (verified address) uses their own path only; once revoked, the very next request is refused', async () => {
    const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uidM, emailVerified: true }) })
    expect(r.ok).toBe(true)
    await M.auth.currentUser.getIdToken(true)
    const mine = await upload(firestoreStore(M.db), { uid: uidM, historyId: th('9'), state: rich(), device: 'member', now })
    expect(mine.ok).toBe(true)
    await denied(getDoc(doc(M.db, 'users', uidO, 'histories', ARCHIVE_ID))) // still a stranger to the owner's data
    await denied(getDoc(doc(PC.db, 'users', uidM, 'histories', th('9')))) // and the owner to theirs
    await adminSet(`members/${uidM}`, { uid: uidM, status: 'revoked' })
    await denied(getDoc(doc(M.db, 'users', uidM, 'histories', th('9'))))
  })
})

describe('resets, evaluations, archived histories', () => {
  it('while a reset is running every write is refused; after it, only writes of the new generation are accepted', async () => {
    await adminSet(`users/${uidO}/meta/reset`, { state: 'running', generation: 1 })
    await denied(setDoc(doc(PC.db, 'users', uidO, 'histories', th('f')), { schema: 1, archiveId: th('f'), status: 'uploading', revision: 0, device: 'x', createdAt: 'x' }))
    await adminSet(`users/${uidO}/meta/reset`, { state: 'done', generation: 1 })
    await denied(setDoc(doc(PC.db, 'users', uidO, 'histories', th('f')), { schema: 1, archiveId: th('f'), status: 'uploading', revision: 0, device: 'x', createdAt: 'x' })) // an old build: no gen
    try {
      // P1 reset guard: the current generation alone is not enough — the head must say the guard was passed (resetAck)
      await expect(upload(firestoreStore(PC.db, { gen: 1 }), { uid: uidO, historyId: th('f'), state: rich(), device: 'pc', now })).rejects.toMatchObject({ code: 'permission-denied' })
      const r = await upload(firestoreStore(PC.db, { gen: 1 }), { uid: uidO, historyId: th('f'), state: rich(), device: 'pc', now, headExtra: { resetAck: 1 } })
      expect(r.ok).toBe(true)
    } finally { await adminDelete(`users/${uidO}/meta/reset`) }
  })
  it('with evaluations: a history is created only in the active one; an archived evaluation’s history is read-only', async () => {
    await adminSet(`users/${uidO}/workspace/evaluations`, { schema: 1, revision: 1, activeId: 'e-' + '1'.repeat(16), evaluations: {}, updatedAt: 'x' })
    await denied(setDoc(doc(PC.db, 'users', uidO, 'histories', th('7')), { schema: 1, archiveId: th('7'), evalId: 'e-' + '2'.repeat(16), status: 'uploading', revision: 0, device: 'x', createdAt: 'x' }))
    const r = await upload(firestoreStore(PC.db), { uid: uidO, historyId: th('8'), state: rich(), evalId: 'e-' + '1'.repeat(16), device: 'pc', now })
    expect(r.ok).toBe(true)
    // the evaluation is archived (another becomes active): its history can be read, never changed
    await adminSet(`users/${uidO}/workspace/evaluations`, { schema: 1, revision: 2, activeId: 'e-' + '3'.repeat(16), evaluations: {}, updatedAt: 'x' })
    expect((await pull(firestoreStore(PHONE.db), uidO, th('8'))).ok).toBe(true)
    const p = await pull(firestoreStore(PC.db), uidO, th('8'))
    await expect(commit(firestoreStore(PC.db), uidO, th('8'), { base: p.base, state: note(p.state, keysA(p.state)[0], 'Synthetic: not allowed.') }, { device: 'pc', now })).rejects.toMatchObject({ code: 'permission-denied' })
    await adminDelete(`users/${uidO}/workspace/evaluations`)
  })
  it('an archived history (status) accepts no new record, evidence or edit', async () => {
    const p = await pull(firestoreStore(PC.db), uidO, ARCHIVE_ID)
    await updateDoc(doc(PC.db, 'users', uidO, 'histories', ARCHIVE_ID), { status: 'archived', revision: p.revision + 1 })
    await expect(commit(firestoreStore(PC.db), uidO, ARCHIVE_ID, { base: p.base, state: note(p.state, keysA(p.state)[0], 'Synthetic: late.') }, { device: 'pc', now })).resolves.toMatchObject({ ok: false })
    await denied(setDoc(doc(PC.db, 'users', uidO, 'histories', ARCHIVE_ID, 'imports', 'd'.repeat(64)), { importId: 'd'.repeat(64), accountLabel: 'A', bytes: 1, sha256: 'f'.repeat(64), chunkCount: 1, device: 'x' }))
    await denied(updateDoc(doc(PC.db, 'users', uidO, 'histories', ARCHIVE_ID), { status: 'ready', revision: p.revision + 2 }))
    // and by the rules themselves: a record edit with a matching head revision is still refused once archived
    const r0 = (await firestoreStore(PC.db).listRecords(uidO, ARCHIVE_ID)).find((x) => x.kind === 'decisions.tripNotes')
    await denied(updateDoc(doc(PC.db, 'users', uidO, 'histories', ARCHIVE_ID, 'records', `${r0.kind}~${encodeURIComponent(r0.key)}`), { json: '"late"', rev: r0.rev + 1, headRev: p.revision + 2 }))
  })
})

// ---------------- CLOUD HISTORY P2 through the real rules ----------------
describe('P2 automatic two-way sync through the real rules (two devices of the owner, one stranger)', () => {
  it('turn on (PC), use on the phone, edits + imports on both, incremental reads, head listener; a stranger reads nothing', async () => {
    const { IDBFactory } = await import('fake-indexeddb')
    const { createCloudSync } = await import('./syncer.js')
    const { enableSync, adoptOnDevice } = await import('./session.js')
    const { memoryKV } = await import('./cache.js')
    const { openLocalHistory, loadLocal, writeLocal } = await import('../review/localHistory.js')
    const { prepareArchive, parseArchive } = await import('../review/archive.js')
    const { historyDbName, labStorageScope } = await import('../review/storageScope.js')
    const { addToOutbox, readOutbox, writeOutbox, outboxKey } = await import('./linkStore.js')
    const { addImport } = await import('../review/store.js')
    const { parsePerformanceCsv } = await import('../review/performance.js')
    const { sha256Hex } = await import('../review/sha256.js')
    const { toCsv, row } = await import('../test/fixtures/review/fixtures.js')
    const { migrationManifest, parity } = await import('./migration.js')
    const H = th('9'), SC = labStorageScope(uidO), LOC = 'h-primary'
    const dev = (name, db) => {
      const idb = new IDBFactory(), mem = new Map(), kv = memoryKV()
      const d = {
        idb, kv, b: { flat: {}, other: {} }, get: (k) => (mem.has(k) ? mem.get(k) : null), set: (k, v) => { if (v == null) mem.delete(k); else mem.set(k, v); return true },
        async read() { const { db: x } = await openLocalHistory(idb, historyDbName(SC, LOC)); try { const r = await loadLocal(x); return r.kind === 'ok' ? { rec: r.record, state: parseArchive(r.record.archiveText).restored.state } : null } finally { x.close() } },
        async save(state) { const { db: x } = await openLocalHistory(idb, historyDbName(SC, LOC)); try { const c = await loadLocal(x); const p = prepareArchive(state, { archiveId: H, revision: (c.kind === 'ok' ? c.record.archiveRevision : 0) + 1, savedAt: now(), commit: 'lab' }, {}); const w = await writeLocal(x, { expectedRevision: c.kind === 'ok' ? c.record.localRevision : 0, archiveText: p.text, archiveId: H, archiveRevision: p.archive.revision, payloadSha256: p.archive.manifest.payloadSha256, savedAt: now(), tabId: 'lab' }); expect(w.ok).toBe(true); return p.archive.manifest.payloadSha256 } finally { x.close() } },
        imp(state, text, fileName) { const meta = { importId: sha256Hex(text), fileName, accountLabel: 'Eval A', timeZone: 'America/New_York' }; const o = addToOutbox(readOutbox(d.get(outboxKey(SC, LOC))), { text, meta, at: now() }); d.set(outboxKey(SC, LOC), writeOutbox(o.files)); return addImport(state, parsePerformanceCsv(text, meta), meta).state },
        sync: () => createCloudSync({ store: firestoreStore(db), kv, uid: uidO, scope: SC, localId: LOC, idb, readMeta: async () => ({ none: true, generation: 0 }), get: d.get, set: d.set, device: name, now, boundary: { read: () => d.b, merge: () => {} } }),
      }
      return d
    }
    const pc = dev('pc', PC.db), ph = dev('phone', PHONE.db)
    const st = rich(); const sha = await pc.save(st)
    expect((await enableSync({ store: firestoreStore(PC.db), uid: uidO, historyId: H, state: st, baseline: {}, boundary: pc.b, resetMeta: { none: true, generation: 0 }, device: 'pc', now, sleep: async () => {}, scope: SC, localId: LOC, get: pc.get, set: pc.set, localSha: sha })).ok).toBe(true)
    expect((await adoptOnDevice({ store: firestoreStore(PHONE.db), uid: uidO, scope: SC, localId: LOC, historyId: H, idb: ph.idb, kv: ph.kv, now, get: ph.get, set: ph.set })).ok).toBe(true)
    // the head listener fires on a change made by the other device
    let heard = 0; const un = firestoreStore(PC.db).watchHead(uidO, H, () => { heard++ })
    // both devices import a different file and edit; the phone first
    const csv = (day, a, b) => toCsv([row({ sym: 'ESH6', buy: a, sell: b, bp: '5300.00', sp: '5301.00', pnl: '$50.00', bt: `${day} 10:00:00`, st: `${day} 10:05:00` })])
    await ph.save(note(ph.imp((await ph.read()).state, csv('03/17/2026', '900000000911', '900000000912'), 'ph.csv'), keysA(rich())[1], 'Synthetic: phone note.'))
    await pc.save(pc.imp((await pc.read()).state, csv('03/16/2026', '900000000811', '900000000812'), 'pc.csv'))
    const sp = ph.sync(); await sp.syncNow(); expect(sp.state.phase).toBe('idle')
    const s = pc.sync(); await s.syncNow(); expect(s.state.phase).toBe('idle')
    await sp.syncNow()
    expect(parity(migrationManifest((await pc.read()).state, { archiveId: H }), migrationManifest((await ph.read()).state, { archiveId: H }))).toEqual([])
    expect((await pc.read()).state.imports.map((i) => i.fileName)).toEqual(expect.arrayContaining(['pc.csv', 'ph.csv']))
    await new Promise((r) => setTimeout(r, 500)); un()
    expect(heard).toBeGreaterThan(1)
    // incremental read through the rules: only records written after a revision (a where on headRev)
    const since = await firestoreStore(PHONE.db).listRecordsSince(uidO, H, 1)
    expect(since.length).toBeGreaterThan(0); expect(since.every((r) => r.headRev > 1)).toBe(true)
    // a stranger: no listener, no incremental read, no evidence
    await denied(firestoreStore(S.db).listRecordsSince(uidO, H, 0))
    await denied(firestoreStore(S.db).getEvidenceFull(uidO, H, (await firestoreStore(PC.db).getHead(uidO, H)).importOrder[0]))
  }, 120000)
})

// ---------------- CLOUD HISTORY P3 through the real rules ----------------
describe('P3 the complete trading record through the real rules (two devices of the owner, one stranger)', () => {
  it('plans, rules, findings, notes, discipline, readiness and limit history travel both ways under the UNCHANGED rules; a conflict is kept; a stranger can neither read nor plant one', async () => {
    const { IDBFactory } = await import('fake-indexeddb')
    const { createCloudSync } = await import('./syncer.js')
    const { enableSync, adoptOnDevice } = await import('./session.js')
    const { memoryKV } = await import('./cache.js')
    const { diskStores } = await import('./deviceStores.js')
    const { openLocalHistory, loadLocal, writeLocal } = await import('../review/localHistory.js')
    const { prepareArchive } = await import('../review/archive.js')
    const { historyDbName, labStorageScope } = await import('../review/storageScope.js')
    const { buildPlan, linkPlan } = await import('../execution/tradePlan.js')
    const { realizedR } = await import('../execution/rMultiple.js')
    const { plansKey, readPlans, plansRecord } = await import('../execution/planStore.js')
    const { guardKey, readGuard, guardRecord } = await import('../guard/guardStore.js')
    const { PRESET_RULES } = await import('../guard/rules.js')
    const { obsLogKey, readLog, logRecord } = await import('../intel/observationLog.js')
    const { auditKey, readAudit, auditRecordOf } = await import('../session/limitAudit.js')
    const { recordId } = await import('./codec.js')
    const H = th('7'), SC = labStorageScope(uidO)
    const dev = (name, db, LOC) => {
      const idb = new IDBFactory(), mem = new Map(), kv = memoryKV()
      const get = (k) => (mem.has(k) ? mem.get(k) : null), set = (k, v) => { if (v == null) mem.delete(k); else mem.set(k, v); return true }
      const d = {
        idb, kv, get, set, LOC, notes: {},
        async save(state) { const { db: x } = await openLocalHistory(idb, historyDbName(SC, LOC)); try { const c = await loadLocal(x); const p = prepareArchive(state, { archiveId: H, revision: (c.kind === 'ok' ? c.record.archiveRevision : 0) + 1, savedAt: now(), commit: 'lab' }, {}); const w = await writeLocal(x, { expectedRevision: c.kind === 'ok' ? c.record.localRevision : 0, archiveText: p.text, archiveId: H, archiveRevision: p.archive.revision, payloadSha256: p.archive.manifest.payloadSha256, savedAt: now(), tabId: 'lab' }); expect(w.ok).toBe(true); return p.archive.manifest.payloadSha256 } finally { x.close() } },
        stores: () => ({ ...diskStores({ scope: SC, get, set }), notes: { read: () => d.notes, update: (fn) => { const n = fn(d.notes); if (n) d.notes = n } } }),
        sync: () => createCloudSync({ store: firestoreStore(db), kv, uid: uidO, scope: SC, localId: LOC, idb, readMeta: async () => ({ none: true, generation: 0 }), get, set, device: name, now, stores: d.stores() }),
      }
      return d
    }
    const pc = dev('pc', PC.db, 'h-primary'), ph = dev('phone', PHONE.db, 'h-00000000000000a1') // per-browser history ids
    const trip = deriveLab(rich()).trips.find((x) => x.accountLabel === 'Eval A')
    const p1 = linkPlan(buildPlan({ root: 'ES', direction: trip.direction, qty: 1, stop: { mode: 'points', value: 2 }, entry: null, setup: 'synthetic' }, { id: 'tp-00000000000000e1', method: 'pre-trade', source: 'review', now: 1795000000000, h: 'h-primary', e: null }).plan, trip, 1795000000100)
    pc.set(plansKey(SC), plansRecord([p1]))
    pc.set(guardKey(SC), guardRecord({ versions: [{ id: 'gv-e00001', at: 1794000000000, h: 'h-primary', e: null, rules: JSON.parse(JSON.stringify(PRESET_RULES)), weakened: [] }], pauses: [] }))
    pc.set(obsLogKey(SC), logRecord([{ f: 'focus', v: 3, at: 1772550000000, d: '2026-03-03', h: 'h-primary', e: null }]))
    pc.set(auditKey(SC), auditRecordOf([{ tradeDate: '2026-11-02', kind: 'reached', atMs: 1793600000000, trades: 3, losses: 2 }]))
    pc.notes = { 'Eval A|2026-03-03': { plan: 'yes', text: 'Synthetic: patient open.', atMs: 1795300000000 } }
    const st = rich(); const sha = await pc.save(st)
    expect((await enableSync({ store: firestoreStore(PC.db), uid: uidO, historyId: H, state: st, baseline: {}, boundary: { flat: {}, other: {} }, resetMeta: { none: true, generation: 0 }, device: 'pc', now, sleep: async () => {}, scope: SC, localId: 'h-primary', get: pc.get, set: pc.set, localSha: sha })).ok).toBe(true)
    const s = pc.sync(); await s.syncNow(); expect(s.state.phase).toBe('idle')
    expect((await adoptOnDevice({ store: firestoreStore(PHONE.db), uid: uidO, scope: SC, localId: ph.LOC, historyId: H, idb: ph.idb, kv: ph.kv, now, get: ph.get, set: ph.set })).ok).toBe(true)
    const sp = ph.sync(); await sp.syncNow(); expect(sp.state.phase).toBe('idle')
    // the phone holds them under ITS history id, and R is the same to the cent
    const phPlan = readPlans(ph.get(plansKey(SC))).plans[0]
    expect(phPlan.h).toBe(ph.LOC); expect(canonical(realizedR(trip, phPlan))).toBe(canonical(realizedR(trip, p1)))
    expect(readGuard(ph.get(guardKey(SC))).versions[0].h).toBe(ph.LOC)
    expect(readLog(ph.get(obsLogKey(SC))).obs[0].h).toBe(ph.LOC)
    expect(readAudit(ph.get(auditKey(SC))).events).toHaveLength(1)
    expect(ph.notes['Eval A|2026-03-03'].text).toBe('Synthetic: patient open.')
    // a note edited on both devices: a conflict, both kept
    pc.notes = { 'Eval A|2026-03-03': { plan: 'yes', text: 'Synthetic: PC words.', atMs: 1795400000000 } }
    ph.notes = { 'Eval A|2026-03-03': { plan: 'no', text: 'Synthetic: phone words.', atMs: 1795400000001 } }
    await s.syncNow(); await sp.syncNow()
    expect(sp.state.phase).toBe('conflicts'); expect(ph.notes['Eval A|2026-03-03'].text).toBe('Synthetic: phone words.')
    await sp.resolve(sp.state.conflicts[0].id, 'mine'); expect(sp.state.phase).toBe('idle')
    await s.syncNow(); expect(pc.notes['Eval A|2026-03-03'].text).toBe('Synthetic: phone words.')
    // a stranger: cannot read the owner's P3 records, and cannot plant one in the owner's history
    const rid = recordId({ kind: 'x.plan', key: 'tp-00000000000000e1' })
    await denied(getDoc(doc(S.db, 'users', uidO, 'histories', H, 'records', rid)))
    const planted = recordId({ kind: 'x.note', key: 'Eval A|2026-03-09' })
    await denied(setDoc(doc(S.db, 'users', uidO, 'histories', H, 'records', planted), { rid: planted, kind: 'x.note', key: 'Eval A|2026-03-09', json: '{}', rev: 1, headRev: 99, deleted: false, device: 'x' }))
  }, 120000)
})
