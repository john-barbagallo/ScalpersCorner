// SESSION PLAN INSTRUMENT (pcplan 2026-11-20) — firestore.rules validPlan widened from ['MES', 'ES'] to the 16 roots of
// the instrument registry, against the Firestore + Auth EMULATORS (a demo- project; synthetic accounts and documents).
// The repository's own firestore.rules with only the owner literal swapped for a synthetic account's uid (asserted).
// RULES_FILE=<path> loads another rules text instead (the NEGATIVE CONTROL: the production-equivalent ruleset 9a7263a6,
// where the 14 new roots must be refused). Every client write goes through the app's real store code
// (session/sessionStore.js) — the same code the production client runs — or a raw SDK write where a forged shape is the
// point. Covers: all 16 accepted; unknown / malformed values refused; ES / MES documents and the production client's
// writes unchanged; an unknown stored value does not block other edits; cross-user isolation; evaluation scoping; the
// reset generation; the existing shape protections. docs/cockpit2/SESSION_PLAN_INSTRUMENTS.md.
// Run: firebase emulators:exec --config tools/pcplan-emulator/firebase.json --only firestore,auth --project demo-pcplan "node tools/pcplan-emulator/run.cjs demo-pcplan src/session/planInstruments.emulator.js"
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc, terminate, serverTimestamp } from 'firebase/firestore'
import { ROOTS } from '../instruments/registry.js'
import { sessionStoreFor } from './sessionStore.js'
import { validatePlan, validateDeclaration, emptyDeclarationForm } from './declaration.js'
import { workspaceStoreFor } from '../workspace/cloudStore.js'
import { planFirst, planStartFresh, sessionDocId } from '../workspace/evaluations.js'
import { setWriteEval } from '../workspace/writeEval.js'
import { setWriteGen } from '../erase/writeGen.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8297'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9407'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-pcplan'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

const RULES_PATH = process.env.RULES_FILE || path.resolve(process.cwd(), 'firestore.rules')
const RULES = fs.readFileSync(RULES_PATH, 'utf8')
const OWNER_RE = /function owner\(\) \{ return '[^']+'; \}/
async function loadRules(content) {
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status + ' ' + (await r.text()))
}
// seed a document as the Admin SDK would (rules bypassed)
async function adminSet(p, fields) {
  const toV = (v) => (v === null ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(toV) } } : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } } : { stringValue: String(v) })
  const r = await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, toV(v)])) }) })
  if (!r.ok) throw new Error('seed failed: ' + r.status)
}
async function adminVerify(uid) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uid, emailVerified: true }) })
  if (!r.ok) throw new Error('verify failed: ' + r.status)
}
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
const plan = (instrument, note = 'synthetic plan') => ({ note, instrument, balanceCents: null })
const decl = (over = {}) => { const v = validateDeclaration({ ...emptyDeclarationForm(), trades: '2', losses: '1', gross: '50', fees: '', confirmAll: true, ...over }); if (!v.ok) throw new Error(JSON.stringify(v.errors)); return v.value }
// one distinct trade date per write (2026-01-01 + n days)
const day = (n) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10)

let O, B, uidO, uidB, st, stB
beforeAll(async () => {
  O = client('owner-' + run); uidO = (await createUserWithEmailAndPassword(O.auth, `owner-${run}@example.test`, 'synthetic-pass-123')).user.uid
  B = client('other-' + run); uidB = (await createUserWithEmailAndPassword(B.auth, `member-${run}@example.test`, 'synthetic-pass-123')).user.uid
  expect(OWNER_RE.test(RULES)).toBe(true)
  await loadRules(RULES.replace(OWNER_RE, `function owner() { return '${uidO}'; }`))
  await adminSet(`members/${uidB}`, { uid: uidB, status: 'active' }) // B is a real, verified member — and a stranger to O's data
  await adminVerify(uidB); await B.auth.currentUser.getIdToken(true)
  st = sessionStoreFor(O.db); stB = sessionStoreFor(B.db)
  setWriteEval(null); setWriteGen(null)
}, 60000)
afterEach(() => { setWriteEval(null); setWriteGen(null) })
afterAll(async () => { for (const a of apps) { try { await terminate(a.db) } catch { /* closed */ } try { await deleteApp(a.app) } catch { /* closed */ } } })

describe('A. every registry root is accepted as a plan instrument (the real store code)', () => {
  it.each(ROOTS.map((r, i) => [r, i]))('%s', async (root, i) => {
    const v = validatePlan({ note: `plan ${root}`, instrument: root, balance: '25000' })
    expect(v.ok).toBe(true)
    await st.saveSessionPlan(uidO, day(i), v.value)
    const s = (await getDoc(doc(O.db, 'users', uidO, 'sessions', day(i)))).data()
    expect(s.plan).toMatchObject({ note: `plan ${root}`, instrument: root, balanceCents: 2500000 })
  })
})

describe('B. anything that is not a registry root is refused by the rules', () => {
  // the client never sends these (validatePlan refuses them; '' becomes null) — the rules refuse them on their own
  it.each([['ZB'], [''], ['es'], ['mes'], ['Es'], ['ES '], [' ES'], ['MESZ6'], ['NQ\n'], ['6E'], [42], [true], [['ES']], [{ root: 'ES' }]])('%j', async (bad) => {
    await denied(st.saveSessionPlan(uidO, day(40), plan(bad)))
  })
  it('the same refusal as an UPDATE of an existing (ES) plan', async () => {
    await st.saveSessionPlan(uidO, day(41), plan('ES'))
    await denied(st.saveSessionPlan(uidO, day(41), plan('ZB')))
    await denied(st.saveSessionPlan(uidO, day(41), plan('es')))
    expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', day(41)))).data().plan.instrument).toBe('ES')
  })
})

describe('C. backward compatibility: ES / MES documents and the production client\'s writes', () => {
  it('the production client\'s full journey (MES plan, ES re-plan, no-instrument plan, confirm, reopen, re-confirm) is accepted', async () => {
    const D = day(50)
    await st.saveSessionPlan(uidO, D, validatePlan({ note: 'two setups', instrument: 'MES', balance: '50000' }).value)
    await st.saveSessionPlan(uidO, D, validatePlan({ note: 'two setups', instrument: 'ES', balance: '50000' }).value)
    await st.saveSessionPlan(uidO, day(51), validatePlan({ note: 'no instrument' }).value)
    await st.confirmSession(uidO, D, { value: decl() }, 0)
    await st.reopenSession(uidO, D, 1)
    await st.confirmSession(uidO, D, { value: decl({ trades: '3' }) }, 2)
    const s = (await getDoc(doc(O.db, 'users', uidO, 'sessions', D))).data()
    expect(s.plan).toMatchObject({ instrument: 'ES', balanceCents: 5000000 })
    expect(s.declaration).toMatchObject({ status: 'complete', trades: 3, revision: 3 })
    expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', day(51)))).data().plan.instrument).toBeNull()
  })
  it('documents stored before the change (ES / MES plans, seeded as stored) read unchanged and accept every later edit', async () => {
    for (const [i, r] of [[52, 'ES'], [53, 'MES']]) {
      const D = day(i)
      await adminSet(`users/${uidO}/sessions/${D}`, { tradeDate: D, source: 'session-declaration', sessionVersion: 1, createdAt: new Date('2026-10-28T12:00:00Z'), updatedAt: new Date('2026-10-28T12:00:00Z'), plan: { note: 'old', instrument: r, balanceCents: null, savedAt: new Date('2026-10-28T12:00:00Z') }, declaration: null, csvEvidence: null, journalAtConfirm: null, discrepancies: '' })
      expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', D))).data().plan.instrument).toBe(r)
      await st.confirmSession(uidO, D, { value: decl() }, 0) // plan untouched by this write
      await st.saveSessionPlan(uidO, D, plan(r, 'replanned'))
      await st.saveSessionPlan(uidO, D, plan('NQ', 'moved to a new root'))
    }
  })
  it('a stored value outside the list (written by some other path) does not block other edits; it can be replaced, not re-written', async () => {
    const D = day(54)
    await adminSet(`users/${uidO}/sessions/${D}`, { tradeDate: D, source: 'session-declaration', sessionVersion: 1, createdAt: new Date('2026-10-28T12:00:00Z'), updatedAt: new Date('2026-10-28T12:00:00Z'), plan: { note: 'odd', instrument: 'ZB', balanceCents: null, savedAt: new Date('2026-10-28T12:00:00Z') }, declaration: null, csvEvidence: null, journalAtConfirm: null, discrepancies: '' })
    await st.confirmSession(uidO, D, { value: decl() }, 0) // the plan is not re-checked by a declaration write
    await denied(st.saveSessionPlan(uidO, D, plan('ZB', 'odd again')))
    await st.saveSessionPlan(uidO, D, plan('CL', 'fixed'))
    expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', D))).data().plan.instrument).toBe('CL')
  })
})

describe('D. existing protections unchanged (with a new-root plan)', () => {
  it('shape: unknown plan fields, an over-long note, a non-positive balance, a forged savedAt, a cleared plan — refused', async () => {
    const D = day(60)
    await st.saveSessionPlan(uidO, D, plan('MNQ'))
    const ref = doc(O.db, 'users', uidO, 'sessions', D)
    const now = { updatedAt: serverTimestamp() }
    await denied(updateDoc(ref, { plan: { note: 'x', instrument: 'MNQ', balanceCents: null, savedAt: serverTimestamp(), extra: 1 }, ...now }))
    await denied(updateDoc(ref, { plan: { note: 'x'.repeat(501), instrument: 'MNQ', balanceCents: null, savedAt: serverTimestamp() }, ...now }))
    await denied(updateDoc(ref, { plan: { note: 'x', instrument: 'MNQ', balanceCents: 0, savedAt: serverTimestamp() }, ...now }))
    await denied(updateDoc(ref, { plan: { note: 'x', instrument: 'MNQ', balanceCents: null, savedAt: new Date('2026-01-01T00:00:00Z') }, ...now }))
    await denied(updateDoc(ref, { plan: null, ...now }))
    await denied(updateDoc(ref, { 'plan.instrument': 'GC' })) // updatedAt must be this write's time
    await updateDoc(ref, { plan: { note: 'x', instrument: 'GC', balanceCents: 100, savedAt: serverTimestamp() }, ...now }) // well-formed: accepted
  })
  it('identity fixed, no delete, document id checked', async () => {
    const D = day(61)
    await st.saveSessionPlan(uidO, D, plan('SI'))
    const ref = doc(O.db, 'users', uidO, 'sessions', D)
    const now = { updatedAt: serverTimestamp() }
    await denied(deleteDoc(ref))
    await denied(updateDoc(ref, { tradeDate: day(62), ...now }))
    await denied(updateDoc(ref, { source: 'manual-entry', ...now }))
    await denied(updateDoc(ref, { extra: 1, ...now }))
    await denied(setDoc(doc(O.db, 'users', uidO, 'sessions', '2026-1-2'), { tradeDate: '2026-1-2', source: 'session-declaration', sessionVersion: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), plan: { note: '', instrument: 'SI', balanceCents: null, savedAt: serverTimestamp() } }))
  })
  it('cross-user isolation: another member can neither read nor write this account\'s sessions — with any root', async () => {
    await denied(getDoc(doc(B.db, 'users', uidO, 'sessions', day(0))))
    await denied(stB.saveSessionPlan(uidO, day(70), plan('NQ')))
    await denied(stB.saveSessionPlan(uidO, day(0), plan('ES')))
    await denied(updateDoc(doc(B.db, 'users', uidO, 'sessions', day(0)), { plan: { note: 'x', instrument: 'ES', balanceCents: null, savedAt: serverTimestamp() }, updatedAt: serverTimestamp() }))
    // the member's own sessions get the same 16 roots
    await stB.saveSessionPlan(uidB, day(70), plan('MGC'))
    await denied(stB.saveSessionPlan(uidB, day(71), plan('ZB')))
  })
  it('an unauthenticated client is refused', async () => {
    const U = client('anon-' + run)
    await denied(getDoc(doc(U.db, 'users', uidO, 'sessions', day(0))))
    await denied(sessionStoreFor(U.db).saveSessionPlan(uidO, day(72), plan('NQ')))
  })
})

describe('E. evaluation scoping unchanged (workspace mode)', () => {
  let E1, E2
  it('a plan with a new root is written to the CURRENT evaluation\'s document; no evaluation / an archived one is refused', async () => {
    const ws = workspaceStoreFor(O.db)
    const f = planFirst({})
    await ws.writeRegistry(uidO, f.registry, 0)
    E1 = f.id
    setWriteEval(E1)
    await st.saveSessionPlan(uidO, day(80), plan('RTY'))
    const d = (await getDoc(doc(O.db, 'users', uidO, 'sessions', sessionDocId(E1, day(80))))).data()
    expect(d).toMatchObject({ evalId: E1, plan: { instrument: 'RTY' } })
    await denied(st.saveSessionPlan(uidO, day(80), plan('ZB')))
    setWriteEval(null)
    await denied(st.saveSessionPlan(uidO, day(81), plan('RTY'))) // no evaluation: the legacy id is refused for a new create
    const fresh = planStartFresh(f.registry, { label: 'Eval B', type: 'tpt-eval' })
    await ws.writeRegistry(uidO, fresh.registry, 1)
    E2 = fresh.id
    setWriteEval(E1) // a tab that thinks the archived evaluation is current
    await denied(st.saveSessionPlan(uidO, day(80), plan('M2K')))
    await denied(st.saveSessionPlan(uidO, day(82), plan('M2K')))
    setWriteEval(E2)
    await st.saveSessionPlan(uidO, day(80), plan('M2K'))
    expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', sessionDocId(E2, day(80))))).data().plan.instrument).toBe('M2K')
    expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', sessionDocId(E1, day(80))))).data().plan.instrument).toBe('RTY') // archived: unchanged
    // a pre-workspace (legacy) document, unassigned, is read-only — whatever the root
    await denied(st.saveSessionPlan(uidO, day(0), plan('ES'), { docId: day(0) }))
  })
})

describe('F. reset generation unchanged', () => {
  it('after a reset (generation 1) a write without the generation is refused; with it, accepted — any root', async () => {
    await adminSet(`users/${uidO}/meta/reset`, { state: 'done', generation: 1 })
    const reg = (await getDoc(doc(O.db, 'users', uidO, 'workspace', 'evaluations'))).data()
    setWriteEval(reg.activeId)
    await denied(st.saveSessionPlan(uidO, day(90), plan('CL'))) // an old build (no generation)
    await denied(st.saveSessionPlan(uidO, day(90), plan('ES')))
    setWriteGen(0)
    await denied(st.saveSessionPlan(uidO, day(90), plan('CL'))) // a stale generation
    setWriteGen(1)
    await st.saveSessionPlan(uidO, day(90), plan('CL'))
    await st.saveSessionPlan(uidO, day(91), plan('MCL'))
    await denied(st.saveSessionPlan(uidO, day(92), plan('ZB')))
    expect((await getDoc(doc(O.db, 'users', uidO, 'sessions', sessionDocId(reg.activeId, day(90))))).data()).toMatchObject({ gen: 1, plan: { instrument: 'CL' } })
  })
})
