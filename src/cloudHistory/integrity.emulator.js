// SC-R2 — cloud synchronization integrity against the repository's real rules (local emulators of a demo- project; synthetic
// accounts and histories). Part of the emulator-cloud suite (tools/cloud-emulator/run.cjs).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, terminate, disableNetwork, enableNetwork } from 'firebase/firestore'
import { firestoreStore } from './firestoreStore.js'
import { memoryStore } from './memoryStore.js'
import { memoryKV, cachedReader } from './cache.js'
import { upload, pull, commit } from './sync.js'
import { sizeProblems } from './limits.js'
import { migrationManifest, parity } from './migration.js'
import { rich, clean } from '../test/fixtures/cloudHistory.js'
import { k1, note, addFiles, pcOn, phoneOn } from '../test/fixtures/cloudDevice.js'
import { setDayFee, setDecisions } from '../review/store.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '', AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST || '', P = process.env.GCLOUD_PROJECT || ''
if (!P.startsWith('demo-') || !/^(127\.0\.0\.1|localhost):/.test(HOST) || !/^(127\.0\.0\.1|localhost):/.test(AUTH)) throw new Error('local emulators of a demo- project only')
let t = Date.parse('2026-11-24T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
const run = Date.now().toString(36), apps = []
const th = (n) => 'th-' + n.toString(16).padStart(32, 'a')
const same = (a, b, id) => parity(migrationManifest(a, { archiveId: id }), migrationManifest(b, { archiveId: id }))
function client(name) {
  const app = initializeApp({ apiKey: 'demo-key', authDomain: 'localhost', projectId: P }, `${name}-${run}`)
  const auth = getAuth(app); connectAuthEmulator(auth, 'http://' + AUTH, { disableWarnings: true })
  const db = getFirestore(app), [h, port] = HOST.split(':'); connectFirestoreEmulator(db, h, Number(port))
  apps.push({ app, db })
  return { auth, db, store: firestoreStore(db) }
}
const val = (v) => (typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } })
async function admin(method, p, fields) {
  const r = await fetch(`http://${HOST}/v1/projects/${P}/databases/(default)/documents/${p}`, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, ...(fields ? { body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, val(v)])) }) } : {}) })
  if (!r.ok) throw new Error('seed failed ' + r.status)
}
let PC, PHONE, M, uid, uidM
beforeAll(async () => {
  PC = client('pc'); PHONE = client('phone'); M = client('member')
  const pass = 'synthetic-pass-123', email = `integrity-${run}@example.test`
  uid = (await createUserWithEmailAndPassword(PC.auth, email, pass)).user.uid
  await signInWithEmailAndPassword(PHONE.auth, email, pass)
  uidM = (await createUserWithEmailAndPassword(M.auth, `member-integrity-${run}@example.test`, pass)).user.uid
  const ok = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${P}/accounts:update`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uidM, emailVerified: true }) })
  expect(ok.ok).toBe(true); await M.auth.currentUser.getIdToken(true)
  await admin('PATCH', `members/${uidM}`, { uid: uidM, status: 'active' })
  const src = fs.readFileSync('firestore.rules', 'utf8'), re = /function owner\(\) \{ return '[^']+'; \}/
  expect(re.test(src)).toBe(true)
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${P}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: src.replace(re, `function owner() { return '${uid}'; }`) }] } }) })
  expect(r.ok).toBe(true)
}, 60000)
afterAll(async () => { for (const a of apps) { await terminate(a.db); await deleteApp(a.app) } })
const claim = () => ({ at: null, get() { return this.at }, set(v) { this.at = v; return true } })

describe('SC-001 on the rules', () => {
  it('31 files: every step is a complete history; interrupted after the first step, the next commit finishes', async () => {
    const id = th(1), s = PC.store
    expect((await upload(s, { uid, historyId: id, state: clean(), device: 'pc', now })).ok).toBe(true)
    const p = await pull(s, uid, id), state = setDayFee(addFiles(p.state, 0, 31), '2026-03-04', 333)
    let n = 0
    const cut = { ...s, commit: async (...a) => { if (++n === 2) throw Object.assign(new Error('network lost (test)'), { code: 'unavailable' }); return s.commit(...a) } }
    await expect(commit(cut, uid, id, { base: p.base, state, baseline: {} }, { device: 'pc', now })).rejects.toThrow(/network lost/)
    const part = await pull(PHONE.store, uid, id)
    expect(part.ok).toBe(true); expect(part.state.imports).toHaveLength(clean().imports.length + 3)
    const seen = [], spy = { ...s, commit: async (...a) => { const r = await s.commit(...a); seen.push((await pull(PHONE.store, uid, id)).ok); return r } }
    expect(await commit(spy, uid, id, { base: p.base, state, baseline: {} }, { device: 'pc', now })).toMatchObject({ ok: true, conflicts: [] })
    expect(seen).toEqual(Array(10).fill(true))
    expect(same((await pull(PHONE.store, uid, id)).state, state, id)).toEqual([])
  }, 120000)
  it('two devices commit at the same moment: the slower one rebases, both changes are there', async () => {
    const id = th(2)
    expect((await upload(PC.store, { uid, historyId: id, state: rich(), device: 'pc', now })).ok).toBe(true)
    for (let i = 0; i < 4; i++) {
      const p = await pull(PC.store, uid, id)
      const [a, b] = await Promise.all([
        commit(PC.store, uid, id, { base: p.base, state: note(p.state, `pc ${i}`), baseline: {} }, { device: 'pc', now }),
        commit(PHONE.store, uid, id, { base: p.base, state: setDayFee(p.state, `2026-03-0${i + 2}`, 100 + i), baseline: {} }, { device: 'phone', now }),
      ])
      expect([a.ok, b.ok], `${a.error} ${b.error}`).toEqual([true, true])
      const q = await pull(PC.store, uid, id)
      expect(q.state.decisions.tripNotes[k1].note).toBe(`pc ${i}`); expect(q.state.external.dayFeesCents[`2026-03-0${i + 2}`]).toBe(100 + i)
    }
  }, 60000)
  it('a full round of both devices (syncer, real store), seven new files on one and edits on the other', async () => {
    const id = th(3), pc = await pcOn(PC.store, rich(), id, uid), ph = await phoneOn(PHONE.store, 'phone', id, uid)
    await pc.save(note(addFiles((await pc.read()).state, 0, 7), 'PC')); await ph.save(setDayFee((await ph.read()).state, '2026-03-03', 777))
    const a = pc.sync(), b = ph.sync()
    await a.syncNow(); await b.syncNow(); await a.syncNow()
    expect([a.state.phase, b.state.phase]).toEqual(['idle', 'idle'])
    expect(same((await pc.read()).state, (await ph.read()).state, id)).toEqual([])
  }, 60000)
})

describe('SC-010 on the rules: what limits.js lets through is accepted, what it names is refused', () => {
  const put = async (id, r) => { const h = await PC.store.getHead(uid, id); return PC.store.commit(uid, id, { expectRevision: h.revision, head: { ...h, revision: h.revision + 1 }, records: [{ id: `${r.kind}~${encodeURIComponent(r.key)}`, expectRev: 0, data: { ...r, rid: `${r.kind}~${encodeURIComponent(r.key)}`, rev: 1, headRev: h.revision + 1, deleted: false, device: 'pc' } }] }) }
  const fits = (r) => sizeProblems({ head: {}, evidence: [], records: [r] }).length === 0
  it('60,000 / 60,001 characters (also as multi-byte text), key 400 / 401, kind 80 / 81', async () => {
    const id = th(4)
    expect((await upload(PC.store, { uid, historyId: id, state: clean(), device: 'pc', now })).ok).toBe(true)
    const cases = [
      ['60,000', { kind: 'x.t', key: 'a', json: 'x'.repeat(60000) }, true], ['60,001', { kind: 'x.t', key: 'b', json: 'x'.repeat(60001) }, false],
      ['60,000 multi-byte', { kind: 'x.t', key: 'c', json: '€'.repeat(60000) }, true],
      ['key 400', { kind: 'x.t', key: 'k'.repeat(400), json: '1' }, true], ['key 401', { kind: 'x.t', key: 'k'.repeat(401), json: '1' }, false],
      ['key 400, encoded longer', { kind: 'x.t', key: '|'.repeat(400), json: '1' }, true],
      ['kind 80', { kind: 'x.' + 'k'.repeat(78), key: 'a', json: '1' }, true], ['kind 81', { kind: 'x.' + 'k'.repeat(79), key: 'a', json: '1' }, false],
    ]
    for (const [name, r, ok] of cases) {
      expect(fits(r), name).toBe(ok)
      if (ok) expect(await put(id, r), name).toEqual({ ok: true })
      else await expect(put(id, r), name).rejects.toMatchObject({ code: 'permission-denied' })
    }
  }, 60000)
  it('the in-memory store and the rules agree on a fourth new file', async () => {
    for (const [s, u] of [[memoryStore(), 'u'], [PC.store, uid]]) {
      const id = th(5)
      await upload(s, { uid: u, historyId: id, state: clean(), device: 'pc', now })
      const h = await s.getHead(u, id), ids = ['a', 'b', 'c', 'd'].map((c) => c.repeat(64))
      for (const e of ids) await s.createEvidence(u, id, { id: e, importId: e, accountLabel: 'Eval A', bytes: 1, sha256: e, chunkCount: 1, device: 'pc' })
      const to = (n) => s.commit(u, id, { expectRevision: h.revision, head: { ...h, revision: h.revision + 1, importOrder: [...h.importOrder, ...ids.slice(0, n)] }, records: [] })
      await expect(to(4)).rejects.toMatchObject({ code: 'permission-denied' })
      expect(await to(3)).toEqual({ ok: true })
    }
  }, 60000)
  it('250 changed items in one step are accepted', async () => {
    const id = th(6)
    expect((await upload(PC.store, { uid, historyId: id, state: clean(), device: 'pc', now })).ok).toBe(true)
    const p = await pull(PC.store, uid, id); let s = p.state
    for (let i = 0; i < 250; i++) s = setDayFee(s, new Date(Date.parse('2025-01-01T00:00:00Z') + i * 86400000).toISOString().slice(0, 10), i)
    expect(await commit(PC.store, uid, id, { base: p.base, state: s, baseline: {} }, { device: 'pc', now })).toMatchObject({ ok: true, conflicts: [] })
    expect(same((await pull(PHONE.store, uid, id)).state, s, id)).toEqual([])
  }, 60000)
})

describe('SC-011 on the real client', () => {
  it('a disconnected client reads nothing instead of something old, and nothing is kept', async () => {
    const id = th(7), kv = memoryKV(), r = cachedReader(PHONE.store, kv)
    expect((await upload(PC.store, { uid, historyId: id, state: rich(), device: 'pc', now })).ok).toBe(true)
    await r.readAll(uid, id)
    const p = await pull(PC.store, uid, id)
    await commit(PC.store, uid, id, { base: p.base, state: note(p.state, 'while the phone was away'), baseline: {} }, { device: 'pc', now })
    await disableNetwork(PHONE.db)
    await expect(r.readAll(uid, id)).rejects.toMatchObject({ code: 'unavailable' })
    expect((await kv.get(`${uid}/${id}`)).revision).toBe(1)
    await enableNetwork(PHONE.db)
    const q = await pull({ ...PHONE.store, readAll: r.readAll }, uid, id)
    expect(q.state.decisions.tripNotes[k1].note).toBe('while the phone was away')
  }, 60000)
})

describe('SC-012 on the rules', () => {
  it('interrupted at every step, then edited (changed, removed), then resumed: the edited history', async () => {
    const start = note(rich(), 'first')
    const notes = { ...start.decisions.tripNotes }; delete notes[Object.keys(notes).find((k) => k !== k1)]
    const edited = setDayFee(note(setDecisions(start, { ...start.decisions, tripNotes: notes }), 'edited after the interruption'), '2026-03-03', 999)
    let at = 0
    for (; ; at++) {
      const id = th(1000 + at), c = claim()
      let done = false
      try { done = (await upload(PC.store, { uid, historyId: id, state: start, device: 'pc', now, interruptAfter: at, claim: c })).ok } catch (e) { expect(e.message).toMatch(/interrupted/) }
      if (done) break
      const r = await upload(PC.store, { uid, historyId: id, state: edited, device: 'pc', now, claim: c })
      expect(r.ok, `step ${at}: ${r.error}`).toBe(true)
      expect(same((await pull(PHONE.store, uid, id)).state, edited, id), `step ${at}`).toEqual([])
    }
    expect(at).toBeGreaterThan(5)
  }, 240000)
  it('the finishing step lost, then edited and resumed', async () => {
    const id = th(8), c = claim(), s = PC.store
    await expect(upload({ ...s, commit: async () => { throw new Error('network lost (test)') } }, { uid, historyId: id, state: note(rich(), 'first'), device: 'pc', now, claim: c })).rejects.toThrow()
    expect((await upload(s, { uid, historyId: id, state: note(rich(), 'second'), device: 'pc', now, claim: c })).ok).toBe(true)
    expect((await pull(PHONE.store, uid, id)).state.decisions.tripNotes[k1].note).toBe('second')
  }, 60000)
})

describe('the answer of a commit lost', () => {
  it('the change the cloud took, edited again here: no conflict with itself', async () => {
    const id = th(11), pc = await pcOn(PC.store, clean(), id, uid)
    await pc.save(setDayFee((await pc.read()).state, '2026-03-03', 777))
    let n = 0
    const a = pc.sync({ store: { ...PC.store, commit: async (...x) => { const r = await PC.store.commit(...x); if (++n === 1) throw Object.assign(new Error('answer lost (test)'), { code: 'unavailable' }); return r } } })
    await a.syncNow(); expect(a.state.phase).toBe('offline')
    await pc.save(setDayFee((await pc.read()).state, '2026-03-03', 888)); await a.syncNow()
    expect(a.state).toMatchObject({ phase: 'idle', conflicts: [] })
    expect((await pull(PHONE.store, uid, id)).state.external.dayFeesCents['2026-03-03']).toBe(888)
  }, 60000)
})

describe('refused between two steps', () => {
  const steps = async (who, u, id, between) => {
    const p = await pull(who.store, u, id), state = addFiles(p.state, 0, 5)
    let n = 0
    const s = { ...who.store, commit: async (...a) => { const r = await who.store.commit(...a); if (++n === 1) await between(); return r } }
    await expect(commit(s, u, id, { base: p.base, state, baseline: {} }, { device: 'x', now })).rejects.toMatchObject({ code: 'permission-denied' })
    return state
  }
  it('a member removed between two steps: refused; what is in the cloud is a complete history', async () => {
    const id = th(9)
    expect((await upload(M.store, { uid: uidM, historyId: id, state: clean(), device: 'x', now })).ok).toBe(true)
    await steps(M, uidM, id, () => admin('PATCH', `members/${uidM}`, { uid: uidM, status: 'revoked' }))
    await admin('PATCH', `members/${uidM}`, { uid: uidM, status: 'active' })
    expect((await pull(M.store, uidM, id)).state.imports).toHaveLength(clean().imports.length + 3)
    // and a stranger (the owner's other account) never reads it
    await expect(pull(PC.store, uidM, id)).rejects.toMatchObject({ code: 'permission-denied' })
  }, 60000)
  it('the evaluation archived between two steps: refused; complete; nothing more is accepted', async () => {
    const id = th(10), ev = 'e-' + '1'.repeat(16), W = `users/${uid}/workspace/evaluations`
    const set = (activeId) => admin('PATCH', W, { schema: 1, revision: 1, activeId, evaluations: {}, updatedAt: 'x' })
    await set(ev)
    try {
      expect((await upload(PC.store, { uid, historyId: id, state: clean(), evalId: ev, device: 'x', now })).ok).toBe(true)
      await steps(PC, uid, id, () => set('e-' + '2'.repeat(16)))
      expect((await pull(PHONE.store, uid, id)).state.imports).toHaveLength(clean().imports.length + 3)
    } finally { await admin('DELETE', W) }
  }, 60000)
})
