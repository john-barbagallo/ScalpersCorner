// V2.2 EVALUATION WORKSPACES against the Firestore + Auth EMULATORS (a demo- project; synthetic accounts and records).
// The repository's own firestore.rules with only the owner literal swapped for a synthetic account's uid (asserted).
// Covers: the list's lifecycle (create, start fresh, no removal, no reactivation, no delete), creates stamped with the
// current evaluation, archived and unassigned records read-only, evalId immutable, assignments (only for records without
// an evalId of their own, trail append-only, never deleted), same-day sessions per evaluation, cross-user isolation.
// Run: node tools/workspace-emulator/run.cjs demo-ws
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, terminate, serverTimestamp } from 'firebase/firestore'
import { workspaceStoreFor } from './cloudStore.js'
import { planSetup, planFirst, planStartFresh, registryDoc, sessionDocId } from './evaluations.js'
import { sessionStoreFor } from '../session/sessionStore.js'
import { setWriteEval } from './writeEval.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8286'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9399'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-ws'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

const RULES = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
const OWNER_RE = /function owner\(\) \{ return '[^']+'; \}/
async function loadRules(content) {
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status + ' ' + (await r.text()))
}
// seed a document as the Admin SDK would (rules bypassed) — a legacy record from before workspaces
async function adminSet(p, fields) {
  const toV = (v) => (v === null ? { nullValue: null } : typeof v === 'number' ? { doubleValue: v } : typeof v === 'boolean' ? { booleanValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(toV) } } : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } } : { stringValue: String(v) })
  const r = await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, toV(v)])) }) })
  if (!r.ok) throw new Error('seed failed: ' + r.status)
}
async function adminSetMember(uid) { await adminSet(`members/${uid}`, { uid, status: 'active' }) }
// what the members Function does at redemption: the address is marked verified (Auth emulator admin API)
async function adminVerify(uid) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uid, emailVerified: true }) })
  if (!r.ok) throw new Error('verify failed: ' + r.status)
}

const apps = []
function client(name) {
  const app = initializeApp({ apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT }, name)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true })
  const db = getFirestore(app)
  const [h, p] = HOST.split(':')
  connectFirestoreEmulator(db, h, Number(p))
  apps.push({ app, db })
  return { app, auth, db }
}
const run = Date.now().toString(36)
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const local = (activeLabel = 'Eval A') => ({ revision: 1, activeId: 'h-primary', histories: [{ id: 'h-primary', label: activeLabel, type: 'tpt-eval', status: 'active', createdAt: null, archivedAt: null, broker: null }] })

let O, B, uidO, uidB, ws, sess
beforeAll(async () => {
  O = client('owner-' + run)
  uidO = (await createUserWithEmailAndPassword(O.auth, `owner-${run}@example.test`, 'synthetic-pass-123')).user.uid
  B = client('other-' + run)
  uidB = (await createUserWithEmailAndPassword(B.auth, `member-${run}@example.test`, 'synthetic-pass-123')).user.uid
  expect(OWNER_RE.test(RULES)).toBe(true)
  await loadRules(RULES.replace(OWNER_RE, `function owner() { return '${uidO}'; }`))
  ws = workspaceStoreFor(O.db)
  sess = sessionStoreFor(O.db)
  // legacy records (before workspaces): a CSV entry, a manual entry, a session — written as V2.1 wrote them
  await adminSet(`users/${uidO}/journal/csv-legacy1`, { source: 'tradovate-csv', accountLabel: 'Eval A', outcome: { pnl: 100 }, ts: '2026-10-05T15:00:00Z' })
  await adminSet(`users/${uidO}/journal/manual-legacy`, { source: 'manual-entry', outcome: { pnl: -20 }, ts: '2026-10-06T15:00:00Z' })
  await adminSet(`users/${uidO}/sessions/2026-10-05`, { tradeDate: '2026-10-05', source: 'session-declaration', sessionVersion: 1 })
}, 60000)
afterAll(async () => { setWriteEval(null); for (const a of apps) { try { await terminate(a.db) } catch { /* closed */ } try { await deleteApp(a.app) } catch { /* closed */ } } })

describe('legacy mode (no evaluation list): V2.1 behaviour', () => {
  it('a create without evalId is accepted; one WITH an evalId is refused (no list to vouch for it)', async () => {
    const ok = await addDoc(collection(O.db, 'users', uidO, 'journal'), { source: 'manual-entry', outcome: { pnl: 1 }, createdAt: serverTimestamp() })
    expect(ok.id).toBeTruthy()
    await denied(addDoc(collection(O.db, 'users', uidO, 'journal'), { source: 'manual-entry', evalId: 'e-1111111111111111', createdAt: serverTimestamp() }))
    await updateDoc(doc(O.db, 'users', uidO, 'journal', 'manual-legacy'), { outcomeRecorded: true })
  })
  it('an assignment cannot be made before the list exists', async () => {
    await denied(ws.assign(uidO, { collection: 'journal', docId: 'manual-legacy', evalId: 'e-1111111111111111', basis: 'owner' }))
  })
})

let reg1, E1, E2
describe('the evaluation list', () => {
  it('created once at revision 1; a second create is refused', async () => {
    const p = planSetup(local(), {})
    reg1 = p.registry
    E1 = reg1.activeId
    await ws.writeRegistry(uidO, reg1, 0)
    await expect(ws.writeRegistry(uidO, planFirst({}).registry, 0)).rejects.toMatchObject({ code: 'workspace-conflict' })
    // bypassing the client's own check: a direct overwrite at revision 1 is refused by the rules
    await denied(setDoc(doc(O.db, 'users', uidO, 'workspace', 'evaluations'), { ...registryDoc(planFirst({}).registry), updatedAt: serverTimestamp() }))
  })
  it('start fresh moves forward one revision; an evaluation can never be removed or made current again; no delete', async () => {
    const f = planStartFresh(reg1, { label: 'Eval B', type: 'tpt-eval' })
    E2 = f.id
    await ws.writeRegistry(uidO, f.registry, 1)
    const ref = doc(O.db, 'users', uidO, 'workspace', 'evaluations')
    const cur = registryDoc(f.registry)
    // remove E1
    const { [E1]: _gone, ...rest } = cur.evaluations
    await denied(setDoc(ref, { ...cur, revision: 3, evaluations: rest, updatedAt: serverTimestamp() }))
    // make the archived E1 current again
    await denied(setDoc(ref, { ...cur, revision: 3, activeId: E1, evaluations: { ...cur.evaluations, [E1]: { ...cur.evaluations[E1], status: 'active', archivedAt: null }, [E2]: { ...cur.evaluations[E2], status: 'archived', archivedAt: '2026-11-07T00:00:00.000Z' } }, updatedAt: serverTimestamp() }))
    // skip a revision / keep the revision
    await denied(setDoc(ref, { ...cur, revision: 5, updatedAt: serverTimestamp() }))
    await denied(setDoc(ref, { ...cur, revision: 2, updatedAt: serverTimestamp() }))
    await denied(deleteDoc(ref))
    expect((await getDoc(ref)).data().activeId).toBe(E2)
  })
  it('another user cannot read or write it', async () => {
    await denied(getDoc(doc(B.db, 'users', uidO, 'workspace', 'evaluations')))
    await denied(setDoc(doc(B.db, 'users', uidO, 'workspace', 'evaluations'), { ...registryDoc(planFirst({}).registry), updatedAt: serverTimestamp() }))
  })
})

describe('records follow the current evaluation; archived and unassigned ones are read-only', () => {
  it('a create must carry the CURRENT evaluation (not an archived one, not none)', async () => {
    const col = collection(O.db, 'users', uidO, 'journal')
    await denied(addDoc(col, { source: 'manual-entry', createdAt: serverTimestamp() }))
    await denied(addDoc(col, { source: 'manual-entry', evalId: E1, createdAt: serverTimestamp() }))
    const ok = await addDoc(col, { source: 'manual-entry', evalId: E2, outcome: { pnl: 5 }, createdAt: serverTimestamp() })
    await updateDoc(ok, { outcomeRecorded: true })
    await denied(updateDoc(ok, { evalId: E1 })) // evalId is provenance
  })
  it('a record of the archived evaluation cannot be updated or deleted', async () => {
    await adminSet(`users/${uidO}/journal/old-in-e1`, { source: 'manual-entry', evalId: E1, outcome: { pnl: 50 } })
    await denied(updateDoc(doc(O.db, 'users', uidO, 'journal', 'old-in-e1'), { outcomeRecorded: true }))
    await denied(deleteDoc(doc(O.db, 'users', uidO, 'journal', 'old-in-e1')))
  })
  it('an unassigned legacy record is read-only; assigned to the CURRENT evaluation it can be edited again', async () => {
    const r = doc(O.db, 'users', uidO, 'journal', 'manual-legacy')
    await denied(updateDoc(r, { outcomeRecorded: false }))
    await denied(deleteDoc(r))
    await ws.assign(uidO, { collection: 'journal', docId: 'manual-legacy', evalId: E2, basis: 'owner', evidence: 'owner-assigned' })
    await updateDoc(r, { outcomeRecorded: false })
  })
  it('same-day sessions: one document per (evaluation, day); the legacy id is refused for a new create', async () => {
    setWriteEval(E2)
    await sess.saveSessionPlan(uidO, '2026-11-07', { note: 'B plan', instrument: 'MES', balanceCents: null })
    const d = await getDoc(doc(O.db, 'users', uidO, 'sessions', sessionDocId(E2, '2026-11-07')))
    expect(d.data().evalId).toBe(E2)
    setWriteEval(null)
    await denied(sess.saveSessionPlan(uidO, '2026-11-08', { note: 'no eval', instrument: 'MES', balanceCents: null }))
    setWriteEval(E1) // a tab that thinks the archived one is current
    await denied(sess.saveSessionPlan(uidO, '2026-11-08', { note: 'archived', instrument: 'MES', balanceCents: null }))
    setWriteEval(null)
  })
})

describe('assignments', () => {
  it('only for a record with no evalId of its own; the trail only grows; never deleted', async () => {
    const created = await ws.assign(uidO, { collection: 'journal', docId: 'csv-legacy1', evalId: E2, basis: 'evidence', evidence: 'csv-fills:2' })
    expect(created.status).toBe('created')
    expect((await ws.assign(uidO, { collection: 'journal', docId: 'csv-legacy1', evalId: E2, basis: 'evidence' })).status).toBe('same')
    // an assignment to the CURRENT evaluation can be undone (back to unassigned, trail kept)
    const ch = await ws.assign(uidO, { collection: 'journal', docId: 'csv-legacy1', evalId: null, basis: 'owner' })
    expect(ch.status).toBe('changed')
    const a = await getDoc(doc(O.db, 'users', uidO, 'evalAssignments', 'journal~csv-legacy1'))
    expect(a.data().trail).toHaveLength(2)
    expect(a.data().revision).toBe(2)
    const ref = doc(O.db, 'users', uidO, 'evalAssignments', 'journal~csv-legacy1')
    await denied(deleteDoc(ref))
    await denied(setDoc(ref, { ...a.data(), revision: 3, trail: [], evalId: E2, updatedAt: serverTimestamp() })) // rewrite the trail
    await denied(setDoc(ref, { ...a.data(), revision: 3, trail: [...a.data().trail, { evalId: E2, basis: 'owner', evidence: '', at: 'x' }], evalId: E2, docId: 'manual-legacy', updatedAt: serverTimestamp() })) // re-target
    // an assignment to an ARCHIVED evaluation is final: it can never be pointed elsewhere (its totals never change)
    await adminSet(`users/${uidO}/journal/legacy-for-e1`, { source: 'manual-entry', outcome: { pnl: 9 } })
    await ws.assign(uidO, { collection: 'journal', docId: 'legacy-for-e1', evalId: E1, basis: 'owner' })
    await denied(ws.assign(uidO, { collection: 'journal', docId: 'legacy-for-e1', evalId: E2, basis: 'owner' }))
    await denied(ws.assign(uidO, { collection: 'journal', docId: 'legacy-for-e1', evalId: null, basis: 'owner' }))
    await denied(updateDoc(doc(O.db, 'users', uidO, 'journal', 'legacy-for-e1'), { outcomeRecorded: true }))
    // the evaluation list: an archived entry is frozen (rename / un-archive refused); the current one can be renamed
    const wref = doc(O.db, 'users', uidO, 'workspace', 'evaluations')
    const now = (await getDoc(wref)).data()
    const { updatedAt: _u, ...body } = now
    await denied(setDoc(wref, { ...body, revision: now.revision + 1, evaluations: { ...body.evaluations, [E1]: { ...body.evaluations[E1], label: 'Renamed old' } }, updatedAt: serverTimestamp() }))
    await setDoc(wref, { ...body, revision: now.revision + 1, evaluations: { ...body.evaluations, [E2]: { ...body.evaluations[E2], label: 'Eval B renamed' } }, updatedAt: serverTimestamp() })
    // a record that has its own evalId cannot be assigned anywhere
    await expect(ws.assign(uidO, { collection: 'journal', docId: 'old-in-e1', evalId: E2, basis: 'owner' })).rejects.toMatchObject({ code: 'has-own-evaluation' })
    await denied(setDoc(doc(O.db, 'users', uidO, 'evalAssignments', 'journal~old-in-e1'), { collection: 'journal', docId: 'old-in-e1', evalId: E2, basis: 'owner', evidence: '', revision: 1, trail: [{ evalId: E2, basis: 'owner', evidence: '', at: 'x' }], updatedAt: serverTimestamp() }))
    // an evaluation that is not in the list, a mismatched id, a Shadow Ledger target: refused
    await denied(setDoc(doc(O.db, 'users', uidO, 'evalAssignments', 'sessions~2026-10-05'), { collection: 'sessions', docId: '2026-10-05', evalId: 'e-9999999999999999', basis: 'owner', evidence: '', revision: 1, trail: [{ evalId: 'e-9999999999999999', basis: 'owner', evidence: '', at: 'x' }], updatedAt: serverTimestamp() }))
    await denied(setDoc(doc(O.db, 'users', uidO, 'evalAssignments', 'journal~manual-legacy2'), { collection: 'journal', docId: 'manual-legacy', evalId: E1, basis: 'owner', evidence: '', revision: 1, trail: [{ evalId: E1, basis: 'owner', evidence: '', at: 'x' }], updatedAt: serverTimestamp() }))
  })
  it('another user cannot read or make assignments in this account, nor read its records', async () => {
    await adminSetMember(uidB)
    await adminVerify(uidB)
    await B.auth.currentUser.getIdToken(true)
    await denied(getDocs(collection(B.db, 'users', uidO, 'evalAssignments')))
    await denied(getDocs(collection(B.db, 'users', uidO, 'journal')))
    await denied(setDoc(doc(B.db, 'users', uidO, 'evalAssignments', 'journal~csv-legacy1'), { collection: 'journal', docId: 'csv-legacy1', evalId: E2, basis: 'owner', evidence: '', revision: 3, trail: [], updatedAt: serverTimestamp() }))
    // the member's own (empty) workspace works
    const p = planFirst({})
    await workspaceStoreFor(B.db).writeRegistry(uidB, p.registry, 0)
    expect((await getDoc(doc(B.db, 'users', uidB, 'workspace', 'evaluations'))).data().activeId).toBe(p.registry.activeId)
  })
})
