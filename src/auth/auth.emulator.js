// SIGN-UP, VERIFICATION, RESET and CROSS-USER ISOLATION against the Firebase EMULATORS (Auth + Firestore, a demo- project,
// synthetic addresses only; no email leaves the machine: the Auth emulator keeps every action code in memory).
// The repository's own firestore.rules are loaded with only two kinds of edit: the owner literal swapped for a synthetic
// account's uid, and the openSignup() line set per stage (exact-string replacements, asserted). Members are data. Run: tools/auth-emulator/README.md.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, applyActionCode, confirmPasswordReset } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, terminate, serverTimestamp } from 'firebase/firestore'
import { signUp, signIn, requestReset, refreshVerification } from './authFlows.js'
import { probeAccess } from './access.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-auth'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

const RULES = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
const OWNER_RE = /function owner\(\) \{ return '[^']+'; \}/
const OPEN_LINE = 'function openSignup() { return false; }'
function rulesFor(ownerUid, { open = false } = {}) {
  expect(OWNER_RE.test(RULES) && RULES.includes(OPEN_LINE)).toBe(true)
  return RULES.replace(OWNER_RE, `function owner() { return '${ownerUid}'; }`)
    .replace(OPEN_LINE, `function openSignup() { return ${open}; }`)
}
// V2.2: membership is DATA (members/{uid}, written only by the members Function). The emulator's admin bearer stands in for
// the Function here (rules bypassed, exactly like the Admin SDK); src/auth/members.emulator.js covers the model in depth.
async function setMember(uid, status) {
  const r = await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/members/${uid}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: { uid: { stringValue: uid }, status: { stringValue: status } } }) })
  if (!r.ok) throw new Error('member not written: ' + r.status)
}
async function clearMember(uid) {
  await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/members/${uid}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } })
}
async function loadRules(content) {
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status)
}
const oobCodes = async () => (await (await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/oobCodes`)).json()).oobCodes || []
const codesFor = async (email, type) => (await oobCodes()).filter((c) => c.email === email.toLowerCase() && (!type || c.requestType === type))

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
const API = { createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut }
const PW = 'synthetic-pass-123'
const run = Date.now().toString(36)
const addr = (n) => `${n}-${run}@example.test`
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const metaRead = (c) => () => getDoc(doc(c.db, 'users', c.auth.currentUser.uid, 'meta', 'reset'))

// a fully registered, verified, signed-in synthetic member (through the real journey: sign up, open the link, sign in)
async function member(name, { verify = true } = {}) {
  const c = client(name)
  const email = addr(name)
  expect(await signUp(API, c.auth, email, PW)).toEqual({ ok: true })
  expect(c.auth.currentUser).toBeNull() // signed out again after sign-up
  if (verify) {
    const [code] = await codesFor(email, 'VERIFY_EMAIL')
    await applyActionCode(c.auth, code.oobCode)
  }
  expect(await signIn(API, c.auth, email, PW)).toEqual({ ok: true })
  await c.auth.currentUser.getIdToken(true)
  return { ...c, email, uid: c.auth.currentUser.uid }
}

let owner, A, B, U
beforeAll(async () => {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  owner = await member('owner', { verify: false }) // the owner's account predates verification
  A = await member('alice'); B = await member('bob'); U = await member('unverified', { verify: false })
}, 60000)
afterAll(async () => { for (const { app, db } of apps) { await terminate(db).catch(() => {}); await deleteApp(app).catch(() => {}) } })

describe('the real journey (Auth emulator)', () => {
  it('sign-up sends exactly one verification link; a second sign-up with the address sends nothing and answers the same', async () => {
    const c = client('dup')
    const email = addr('dup')
    const first = await signUp(API, c.auth, email, PW)
    const second = await signUp(API, c.auth, email, 'another-pass-456')
    expect(second).toEqual(first)
    expect((await codesFor(email)).map((x) => x.requestType)).toEqual(['VERIFY_EMAIL'])
    // the second password did not replace the first
    expect((await signIn(API, c.auth, email, 'another-pass-456')).ok).toBe(false)
    expect((await signIn(API, c.auth, email, PW)).ok).toBe(true)
    await signOut(c.auth)
  })
  it('an unverified account cannot pass "continue" until the link is opened; then the token says verified', async () => {
    const c = client('late')
    const email = addr('late')
    await signUp(API, c.auth, email, PW)
    await signIn(API, c.auth, email, PW)
    expect(await refreshVerification(c.auth.currentUser)).toEqual({ ok: true, verified: false })
    await applyActionCode(c.auth, (await codesFor(email, 'VERIFY_EMAIL'))[0].oobCode)
    expect(await refreshVerification(c.auth.currentUser)).toEqual({ ok: true, verified: true })
    expect((await c.auth.currentUser.getIdTokenResult()).claims.email_verified).toBe(true)
    await signOut(c.auth)
  })
  it('password reset: same answer for a known and an unknown address; a link only for the known one; the new password works', async () => {
    const c = client('reset')
    const email = addr('reset')
    await signUp(API, c.auth, email, PW)
    expect(await requestReset(API, c.auth, email)).toEqual({ ok: true })
    expect(await requestReset(API, c.auth, addr('nobody'))).toEqual({ ok: true })
    expect(await codesFor(addr('nobody'))).toEqual([])
    const [code] = await codesFor(email, 'PASSWORD_RESET')
    await confirmPasswordReset(c.auth, code.oobCode, 'brand-new-pass-789')
    expect(await signIn(API, c.auth, email, PW)).toEqual({ ok: false, message: 'Email or password is incorrect.' })
    expect(await signIn(API, c.auth, email, 'brand-new-pass-789')).toEqual({ ok: true })
    await signOut(c.auth)
  })
  it('sign-in: a wrong password and an unknown address read the same against the real service', async () => {
    const c = client('enum')
    const wrong = await signIn(API, c.auth, A.email, 'wrong-pass-000')
    const unknown = await signIn(API, c.auth, addr('ghost'), 'wrong-pass-000')
    expect(wrong).toEqual(unknown)
  })
})

describe('stage 0 (the shipped rules): the owner only, exactly as before', () => {
  beforeAll(async () => { await loadRules(rulesFor(owner.uid)) })
  it('the owner is admitted, verified or not, and works on their own data', async () => {
    expect(await probeAccess(metaRead(owner))).toBe('admitted')
    await setDoc(doc(owner.db, 'users', owner.uid, 'journal', 'j-owner'), { note: 'synthetic', gen: 0 })
    expect((await getDoc(doc(owner.db, 'users', owner.uid, 'journal', 'j-owner'))).exists()).toBe(true)
  })
  it('a verified new account is not admitted and can read or write nothing, its own path included', async () => {
    expect(await probeAccess(metaRead(A))).toBe('denied')
    await denied(setDoc(doc(A.db, 'users', A.uid, 'journal', 'j1'), { note: 'x', gen: 0 }))
    await denied(getDocs(collection(A.db, 'users', A.uid, 'journal')))
    await denied(getDoc(doc(A.db, 'users', owner.uid, 'journal', 'j-owner')))
  })
})

describe('closed rules with members (V2.2: an ACTIVE member record, never a list in the rules)', () => {
  beforeAll(async () => { await loadRules(rulesFor(owner.uid)); await setMember(A.uid, 'active'); await setMember(U.uid, 'active') })
  afterAll(async () => { for (const m of [A, U, B]) await clearMember(m.uid) })
  it('an active, verified member is admitted', async () => { expect(await probeAccess(metaRead(A))).toBe('admitted') })
  it('an active but unverified account is not', async () => { expect(await probeAccess(metaRead(U))).toBe('denied') })
  it('a verified account with no member record is not', async () => { expect(await probeAccess(metaRead(B))).toBe('denied') })
  it('the owner still is', async () => { expect(await probeAccess(metaRead(owner))).toBe('admitted') })
  it('only the status "active" admits: invited, suspended and revoked records do not', async () => {
    for (const s of ['invited', 'suspended', 'revoked', 'ACTIVE']) {
      await setMember(B.uid, s)
      expect(await probeAccess(metaRead(B))).toBe('denied')
    }
    await setMember(B.uid, 'active')
    expect(await probeAccess(metaRead(B))).toBe('admitted')
    await clearMember(B.uid)
  })
})

describe('stage 2 (open to verified addresses): every member is alone in their own data', () => {
  beforeAll(async () => {
    await loadRules(rulesFor(owner.uid, { open: true }))
    await setDoc(doc(A.db, 'users', A.uid, 'journal', 'a1'), { note: 'alice private', gen: 0 })
    await addDoc(collection(A.db, 'users', A.uid, 'shadow'), { kind: 'call', note: 'synthetic' })
  })
  it('verified members are admitted; an unverified account is not', async () => {
    expect(await probeAccess(metaRead(A))).toBe('admitted')
    expect(await probeAccess(metaRead(B))).toBe('admitted')
    expect(await probeAccess(metaRead(U))).toBe('denied')
    await denied(setDoc(doc(U.db, 'users', U.uid, 'journal', 'u1'), { note: 'x', gen: 0 }))
  })
  it('a new member starts with nothing: no prepopulated records', async () => {
    expect((await getDocs(collection(B.db, 'users', B.uid, 'journal'))).size).toBe(0)
    expect((await getDocs(collection(B.db, 'users', B.uid, 'sessions'))).size).toBe(0)
    expect((await getDocs(collection(B.db, 'users', B.uid, 'shadow'))).size).toBe(0)
    expect((await getDoc(doc(B.db, 'users', B.uid, 'meta', 'reset'))).exists()).toBe(false)
  })
  it('B cannot read A: journal, one entry, sessions, shadow, fills, meta', async () => {
    await denied(getDocs(collection(B.db, 'users', A.uid, 'journal')))
    await denied(getDoc(doc(B.db, 'users', A.uid, 'journal', 'a1')))
    await denied(getDocs(collection(B.db, 'users', A.uid, 'sessions')))
    await denied(getDocs(collection(B.db, 'users', A.uid, 'shadow')))
    await denied(getDocs(collection(B.db, 'users', A.uid, 'fills')))
    await denied(getDoc(doc(B.db, 'users', A.uid, 'meta', 'reset')))
    await denied(getDoc(doc(B.db, 'users', owner.uid, 'journal', 'j-owner')))
    await denied(getDocs(collection(B.db, 'users')))
  })
  it('B cannot write A: create, overwrite, update, delete, shadow append', async () => {
    await denied(setDoc(doc(B.db, 'users', A.uid, 'journal', 'b-planted'), { note: 'x', gen: 0 }))
    await denied(setDoc(doc(B.db, 'users', A.uid, 'journal', 'a1'), { note: 'overwritten', gen: 0 }))
    await denied(updateDoc(doc(B.db, 'users', A.uid, 'journal', 'a1'), { note: 'changed' }))
    await denied(deleteDoc(doc(B.db, 'users', A.uid, 'journal', 'a1')))
    await denied(addDoc(collection(B.db, 'users', A.uid, 'shadow'), { kind: 'call' }))
    await denied(setDoc(doc(B.db, 'users', A.uid, 'sessions', '2026-06-02'), { tradeDate: '2026-06-02', source: 'session-declaration', sessionVersion: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    await denied(setDoc(doc(B.db, 'users', A.uid, 'meta', 'reset'), { state: 'done', generation: 9 }))
    expect((await getDoc(doc(A.db, 'users', A.uid, 'journal', 'a1'))).data().note).toBe('alice private')
  })
  it('a member cannot touch the owner, nor any path outside users/{own uid}', async () => {
    await denied(setDoc(doc(A.db, 'users', owner.uid, 'journal', 'x'), { note: 'x', gen: 0 }))
    await denied(setDoc(doc(A.db, 'config', 'anything'), { x: 1 }))
    await denied(getDoc(doc(A.db, 'config', 'anything')))
  })
  it('each member keeps the protections the owner had: server-only stores, append-only ledger, import off', async () => {
    await denied(setDoc(doc(A.db, 'users', A.uid, 'fills', '1'), { id: 1, contractId: 1, action: 'Buy', qty: 1, price: 1, timestamp: 't' }))
    await denied(setDoc(doc(A.db, 'users', A.uid, 'meta', 'reset'), { state: 'done' }))
    const s = await getDocs(collection(A.db, 'users', A.uid, 'shadow'))
    await denied(updateDoc(s.docs[0].ref, { note: 'edited' }))
    await denied(deleteDoc(s.docs[0].ref))
    await denied(setDoc(doc(A.db, 'users', A.uid, 'journal', 'draft'), { source: 'tradovate-roundtrip', gen: 0 }))
  })
  it('signing out removes access at once', async () => {
    const c = client('alice-again')
    expect((await signIn(API, c.auth, A.email, PW)).ok).toBe(true)
    expect((await getDoc(doc(c.db, 'users', A.uid, 'journal', 'a1'))).exists()).toBe(true)
    await signOut(c.auth)
    await denied(getDoc(doc(c.db, 'users', A.uid, 'journal', 'a1')))
  })
})

describe('owner proof (the only thing that may offer the owner legacy Lab copy)', () => {
  it('at every stage the owner may read it and no member can; nobody can write it', async () => {
    for (const open of [false, true]) {
      await loadRules(rulesFor(owner.uid, { open }))
      expect(await probeAccess(() => getDoc(doc(owner.db, 'ownerProof', 'probe')))).toBe('admitted')
      for (const m of [A, B, U]) expect(await probeAccess(() => getDoc(doc(m.db, 'ownerProof', 'probe')))).toBe('denied')
      await denied(setDoc(doc(owner.db, 'ownerProof', 'probe'), { x: 1 }))
    }
  })
})

describe('closed rules with account creation OFF: an admin-created invitee sets a password by reset', () => {
  it('a console-created account (no password) becomes usable only through the emailed reset link, and is then admitted', async () => {
    const email = addr('invitee')
    // what Authentication > Users > Add user does (admin create; the emulator accepts the "owner" bearer)
    const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ email, password: 'placeholder-' + run + '-' + Math.random().toString(36).slice(2) }) })
    expect(r.ok).toBe(true)
    const { localId } = await r.json()
    await loadRules(rulesFor(owner.uid))
    await setMember(localId, 'active') // what a redeemed invite leaves (src/auth/members.emulator.js, tools/members-emulator)
    const c = client('invitee')
    expect(await requestReset(API, c.auth, email)).toEqual({ ok: true })
    const [code] = await codesFor(email, 'PASSWORD_RESET')
    await confirmPasswordReset(c.auth, code.oobCode, PW)
    expect(await signIn(API, c.auth, email, PW)).toEqual({ ok: true })
    const verified = (await c.auth.currentUser.getIdTokenResult(true)).claims.email_verified === true
    // whichever way Firebase records it, the gate is right: verified -> admitted; not yet -> verify screen, then admitted
    if (!verified) {
      expect(await probeAccess(metaRead(c))).toBe('denied')
      await sendEmailVerification(c.auth.currentUser)
      await applyActionCode(c.auth, (await codesFor(email, 'VERIFY_EMAIL'))[0].oobCode)
      expect(await refreshVerification(c.auth.currentUser)).toEqual({ ok: true, verified: true })
    }
    console.log(`INVITEE email_verified after the reset link: ${verified}`)
    expect(await probeAccess(metaRead(c))).toBe('admitted')
    await signOut(c.auth)
  })
})
