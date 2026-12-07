// V2.2 MEMBERSHIP RULES against the Firebase EMULATORS (Auth + Firestore, a demo- project, synthetic addresses only).
// The repository's own firestore.rules, with only the owner literal swapped for a synthetic account's uid (asserted).
// Membership records are written with the emulator's admin bearer (rules bypassed, exactly like the members Function's
// Admin SDK); every client read / write below goes through the rules. Run: tools/members-emulator/run.cjs rules demo-members
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc, collection, terminate } from 'firebase/firestore'
import { probeAccess } from './access.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8286'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9399'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-members'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

const RULES = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
const OWNER_RE = /function owner\(\) \{ return '[^']+'; \}/
async function loadRules(ownerUid) {
  expect(OWNER_RE.test(RULES)).toBe(true)
  const content = RULES.replace(OWNER_RE, `function owner() { return '${ownerUid}'; }`)
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status)
}
const ADMIN = { Authorization: 'Bearer owner' }
const docUrl = (p) => `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`
async function adminSet(p, fields) {
  const f = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) }]))
  const r = await fetch(docUrl(p), { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...ADMIN }, body: JSON.stringify({ fields: f }) })
  if (!r.ok) throw new Error('admin write failed: ' + r.status)
}
const setMember = (uid, status) => adminSet(`members/${uid}`, { uid, status, emailLower: 'x@example.test', inviteId: 'i-' + '0'.repeat(32) })

const PW = 'synthetic-pass-123'
const run = Date.now().toString(36)
const addr = (n) => `${n}-${run}@example.test`
async function createAccount(email, { verified }) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ADMIN }, body: JSON.stringify({ email, password: PW, emailVerified: verified }) })
  if (!r.ok) throw new Error('account not created: ' + r.status)
  return (await r.json()).localId
}
const apps = []
async function signedIn(name, { verified = true } = {}) {
  const email = addr(name)
  const uid = await createAccount(email, { verified })
  const app = initializeApp({ apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT }, name + '-' + run)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true })
  const db = getFirestore(app)
  const [h, p] = HOST.split(':')
  connectFirestoreEmulator(db, h, Number(p))
  apps.push({ app, db })
  await signInWithEmailAndPassword(auth, email, PW)
  expect(auth.currentUser.uid).toBe(uid)
  return { app, auth, db, uid, email }
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const metaRead = (c) => () => getDocFromServer(doc(c.db, 'users', c.uid, 'meta', 'reset'))

let owner, M, N, I, V
beforeAll(async () => {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  owner = await signedIn('owner', { verified: false })
  M = await signedIn('member') // active, verified
  N = await signedIn('nobody') // verified, no record
  I = await signedIn('invitee') // verified, record 'invited'
  V = await signedIn('unverified', { verified: false }) // active record, address not verified
  await loadRules(owner.uid)
  await setMember(M.uid, 'active'); await setMember(I.uid, 'invited'); await setMember(V.uid, 'active')
  await adminSet(`invites/i-${'1'.repeat(32)}`, { uid: I.uid, status: 'pending' })
  await adminSet('adminAudit/a1', { action: 'invite', result: 'ok' })
  await adminSet('rateLimits/k1', { h: 1 })
  await adminSet(`users/${N.uid}/journal/n1`, { note: 'synthetic' })
}, 60000)
afterAll(async () => { for (const { app, db } of apps) { await terminate(db).catch(() => {}); await deleteApp(app).catch(() => {}) } })

describe('admission = owner, or a verified address AND an active member record', () => {
  it('the owner is admitted (no member record needed)', async () => { expect(await probeAccess(metaRead(owner))).toBe('admitted') })
  it('an active, verified member is admitted and works on their own data', async () => {
    expect(await probeAccess(metaRead(M))).toBe('admitted')
    await setDoc(doc(M.db, 'users', M.uid, 'journal', 'm1'), { note: 'synthetic', gen: 0 })
    expect((await getDoc(doc(M.db, 'users', M.uid, 'journal', 'm1'))).exists()).toBe(true)
  })
  it('verified with no record, an invited record, or an active record without a verified address: refused', async () => {
    expect(await probeAccess(metaRead(N))).toBe('denied')
    expect(await probeAccess(metaRead(I))).toBe('denied')
    expect(await probeAccess(metaRead(V))).toBe('denied')
    await denied(setDoc(doc(I.db, 'users', I.uid, 'journal', 'x'), { note: 'x', gen: 0 }))
  })
})

describe('members/{uid}: an account reads its own record only; nobody writes any', () => {
  it('own record readable (active and invited alike), another account\'s is not', async () => {
    expect((await getDoc(doc(M.db, 'members', M.uid))).data().status).toBe('active')
    expect((await getDoc(doc(I.db, 'members', I.uid))).data().status).toBe('invited')
    await denied(getDoc(doc(M.db, 'members', I.uid)))
    await denied(getDoc(doc(N.db, 'members', M.uid)))
    await denied(getDocs(collection(M.db, 'members')))
    await denied(getDocs(collection(owner.db, 'members'))) // the owner lists members through the Function, never the client
  })
  it('self-admission is impossible: no create, update or delete of a member record by any client, the owner included', async () => {
    await denied(setDoc(doc(N.db, 'members', N.uid), { uid: N.uid, status: 'active' }))
    await denied(updateDoc(doc(I.db, 'members', I.uid), { status: 'active' }))
    await denied(setDoc(doc(I.db, 'members', I.uid), { uid: I.uid, status: 'active' }))
    await denied(deleteDoc(doc(M.db, 'members', M.uid)))
    await denied(setDoc(doc(owner.db, 'members', N.uid), { uid: N.uid, status: 'active' }))
    expect(await probeAccess(metaRead(N))).toBe('denied')
    expect(await probeAccess(metaRead(I))).toBe('denied')
  })
})

describe('server-only collections and other paths', () => {
  it('invites, adminAudit and rateLimits: no read or write by any client', async () => {
    for (const c of [M, I, N, owner]) {
      await denied(getDoc(doc(c.db, 'invites', 'i-' + '1'.repeat(32))))
      await denied(getDocs(collection(c.db, 'invites')))
      await denied(getDoc(doc(c.db, 'adminAudit', 'a1')))
      await denied(getDocs(collection(c.db, 'adminAudit')))
      await denied(getDoc(doc(c.db, 'rateLimits', 'k1')))
      await denied(setDoc(doc(c.db, 'invites', 'i-' + '2'.repeat(32)), { uid: c.uid, status: 'pending' }))
      await denied(setDoc(doc(c.db, 'adminAudit', 'forged'), { action: 'x' }))
      await denied(setDoc(doc(c.db, 'rateLimits', 'k1'), { h: 0 }))
    }
  })
  it('an ordinary member cannot read ownerProof or another user\'s data', async () => {
    await denied(getDoc(doc(M.db, 'ownerProof', 'probe')))
    await denied(getDoc(doc(M.db, 'users', N.uid, 'journal', 'n1')))
    await denied(getDocs(collection(M.db, 'users', N.uid, 'journal')))
    await denied(getDoc(doc(M.db, 'users', owner.uid, 'meta', 'reset')))
    await denied(setDoc(doc(M.db, 'users', N.uid, 'journal', 'planted'), { note: 'x', gen: 0 }))
  })
})

describe('suspension and revocation take effect on the very next request (same, still-valid ID token)', () => {
  it('suspended -> refused at once; reinstated -> admitted again; revoked -> refused', async () => {
    const S = await signedIn('suspendee')
    await setMember(S.uid, 'active')
    expect(await probeAccess(metaRead(S))).toBe('admitted')
    const tokenBefore = await S.auth.currentUser.getIdToken()
    await setMember(S.uid, 'suspended')
    expect(await S.auth.currentUser.getIdToken()).toBe(tokenBefore) // no refresh happened: the same token
    expect(await probeAccess(metaRead(S))).toBe('denied')
    await denied(setDoc(doc(S.db, 'users', S.uid, 'journal', 's1'), { note: 'x', gen: 0 }))
    await setMember(S.uid, 'active')
    expect(await probeAccess(metaRead(S))).toBe('admitted')
    await setMember(S.uid, 'revoked')
    expect(await probeAccess(metaRead(S))).toBe('denied')
    await signOut(S.auth)
  })
})
