// THE members FUNCTION over REAL HTTP in the Firebase emulators: Functions + Firestore + Auth (demo- project, synthetic
// accounts and addresses; tools/members-emulator/run.cjs http). The whole invite journey through the Auth emulator's real
// reset-email path, and every malicious case of docs/cockpit2/V2_2_MEMBERS.md §5 that needs the server.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocFromServer, getDocs, collection, terminate } from 'firebase/firestore'

const FS = process.env.FIRESTORE_EMULATOR_HOST
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST
const PROJECT = process.env.GCLOUD_PROJECT
const LOCAL = /^(127\.0\.0\.1|localhost):\d+$/
if (!String(PROJECT).startsWith('demo-') || !LOCAL.test(String(FS)) || !LOCAL.test(String(AUTH))) throw new Error('local demo- emulators only')
const OWNER = 'synthetic-owner-uid', OWNER_EMAIL = 'owner@synthetic.test', PW = 'synthetic-pw-123', NEW_PW = 'invitee-chosen-pw-456'
const FN = `http://127.0.0.1:5201/${PROJECT}/us-central1/members`
const DAY = 24 * 3600 * 1000
const run = Date.now().toString(36)
const addr = (n) => `${n}-${run}@example.test`

const fnRequire = createRequire(path.resolve(process.cwd(), 'functions', 'index.js'))
// firebase-admin 14 has no namespace API (SC-024): the modular entry points of the Functions' own install, under their own
// names (this file also imports the web SDK); `admin.auth()` below is a local stand-in, so the test bodies read as before
const adminApp = fnRequire('firebase-admin/app')
const adminFs = fnRequire('firebase-admin/firestore')
const adminAuth = fnRequire('firebase-admin/auth')
const admin = { auth: () => adminAuth.getAuth() }
if (!adminApp.getApps().length) adminApp.initializeApp({ projectId: PROJECT })
const adb = adminFs.getFirestore()

async function post(body, { token, now, nokey } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  if (now) headers['x-members-test-now'] = String(now)
  if (nokey) headers['x-members-test-nokey'] = '1'
  const r = await fetch(FN, { method: 'POST', headers, body: JSON.stringify(body) })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { json = null }
  return { status: r.status, body: json, headers: r.headers }
}
async function signInRest(email, password) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })
  const j = await r.json()
  return j.idToken ? { ok: true, idToken: j.idToken } : { ok: false, error: j.error && j.error.message }
}
const ownerToken = async () => (await signInRest(OWNER_EMAIL, PW)).idToken
const oob = async (email) => ((await (await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`)).json()).oobCodes || []).filter((c) => c.email === email && c.requestType === 'PASSWORD_RESET')
// what the invitee does with the emailed link: choose a password (the Auth emulator's real reset endpoint)
async function useResetLink(email, { newPassword = NEW_PW, which = -1 } = {}) {
  const codes = await oob(email)
  const code = codes.at(which)
  if (!code) throw new Error('no reset code was issued')
  await new Promise((r) => setTimeout(r, 1100)) // tokensValidAfterTime has one-second resolution
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oobCode: code.oobCode, newPassword }) })
  return r.status
}
const dataAt = async (p) => { const s = await adb.doc(p).get(); return s.exists ? s.data() : null }

const apps = []
// a client-SDK session (Firestore reads go through the rules with this account's ID token)
async function client(email, password = NEW_PW) {
  const app = initializeApp({ apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT }, 'c-' + apps.length + '-' + run)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${AUTH}`, { disableWarnings: true })
  const db = getFirestore(app)
  const [h, p] = FS.split(':')
  connectFirestoreEmulator(db, h, Number(p))
  apps.push({ app, db })
  await signInWithEmailAndPassword(auth, email, password)
  return { app, auth, db, uid: auth.currentUser.uid, token: () => auth.currentUser.getIdToken() }
}
const canReadMeta = async (c) => { try { await getDocFromServer(doc(c.db, 'users', c.uid, 'meta', 'reset')); return 'admitted' } catch (e) { return e.code === 'permission-denied' ? 'denied' : 'error:' + e.code } }
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })

// invite -> reset link -> sign in -> redeem: an active, signed-in member
async function activeMember(name) {
  const email = addr(name)
  const inv = await post({ action: 'invite', email }, { token: await ownerToken() })
  expect(inv.status).toBe(200)
  expect(await useResetLink(email)).toBe(200)
  const c = await client(email)
  const rd = await post({ action: 'redeem' }, { token: await c.token() })
  expect(rd.body).toMatchObject({ state: 'active', refreshToken: true })
  await c.auth.currentUser.getIdToken(true)
  return { ...c, email, inviteId: inv.body.inviteId }
}

beforeAll(async () => {
  await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  const rules = fs.readFileSync(path.join(process.env.MEMBERS_RULES_DIR, 'current.rules'), 'utf8')
  expect(rules).toContain("function owner() { return 'synthetic-owner-uid'; }")
  const r = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) })
  expect(r.ok).toBe(true)
  await admin.auth().createUser({ uid: OWNER, email: OWNER_EMAIL, password: PW })
})
// each test starts with fresh rate-limit counters (the suite itself makes more owner calls than one hour allows); the
// rate-limit tests below use their own windows of the injected clock
beforeEach(async () => { const s = await adb.collection('rateLimits').get(); await Promise.all(s.docs.map((d) => d.ref.delete())) })
afterAll(async () => { for (const { app, db } of apps) { await terminate(db).catch(() => {}); await deleteApp(app).catch(() => {}) } })

describe('the invite journey (owner invites -> Firebase sends the reset email -> invitee sets a password -> redeem -> admitted)', () => {
  let alice
  it('invite creates an unverified Auth account, the member + invite records, and asks Firebase to send ONE reset email', async () => {
    const email = addr('alice')
    const r = await post({ action: 'invite', email: '  ' + email.toUpperCase() + ' ' }, { token: await ownerToken() })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ status: 'pending', delivery: { state: 'accepted-by-firebase' } })
    expect(r.body.inviteId).toMatch(/^i-[0-9a-f]{32}$/)
    expect(JSON.stringify(r.body)).not.toMatch(/password/i)
    const user = await admin.auth().getUserByEmail(email)
    expect(user.emailVerified).toBe(false)
    expect(user.disabled).toBe(false)
    expect(await dataAt(`members/${user.uid}`)).toMatchObject({ uid: user.uid, emailLower: email, status: 'invited', inviteId: r.body.inviteId, revision: 1 })
    const inv = await dataAt(`invites/${r.body.inviteId}`)
    expect(inv).toMatchObject({ uid: user.uid, emailLower: email, status: 'pending', resendCount: 0, delivery: { state: 'accepted-by-firebase' } })
    expect(inv.expiresAt - inv.createdAt).toBe(7 * DAY)
    expect(Number.isFinite(inv.tokensValidAfterAtCreate)).toBe(true)
    expect((await oob(email)).length).toBe(1)
    // the random password is unknown to everyone: the invitee cannot sign in before using the link
    expect((await signInRest(email, PW)).ok).toBe(false)
    // the audit entry carries no address
    const audit = (await adb.collection('adminAudit').where('inviteId', '==', r.body.inviteId).get()).docs.map((d) => d.data())
    expect(audit).toEqual([expect.objectContaining({ action: 'invite', actorUid: OWNER, targetUid: user.uid, result: 'ok' })])
    expect(JSON.stringify(audit)).not.toContain('@')
    alice = { email, uid: user.uid, inviteId: r.body.inviteId }
  })
  it('after the reset link: signed in but NOT admitted until the invite is redeemed', async () => {
    expect(await useResetLink(alice.email)).toBe(200)
    const after = await admin.auth().getUser(alice.uid)
    console.log(`PROOF: after the reset link the Auth emulator reports emailVerified=${after.emailVerified}; tokensValidAfterTime moved: ${Date.parse(after.tokensValidAfterTime) > (await dataAt(`invites/${alice.inviteId}`)).tokensValidAfterAtCreate}`)
    const c = await client(alice.email)
    Object.assign(alice, c)
    expect(await canReadMeta(c)).toBe('denied')
    expect((await post({ action: 'status' }, { token: await c.token() })).body).toEqual({ state: 'invited' })
  })
  it('redeem activates; after a forced token refresh the rules admit the member to their own data', async () => {
    const r = await post({ action: 'redeem' }, { token: await alice.token() })
    expect(r).toMatchObject({ status: 200, body: { state: 'active', refreshToken: true, idempotent: false } })
    expect(await dataAt(`members/${alice.uid}`)).toMatchObject({ status: 'active', revision: 2 })
    expect((await dataAt(`members/${alice.uid}`)).activatedAt).toBeGreaterThan(0)
    expect(await dataAt(`invites/${alice.inviteId}`)).toMatchObject({ status: 'redeemed' })
    expect((await admin.auth().getUser(alice.uid)).emailVerified).toBe(true)
    await alice.auth.currentUser.getIdToken(true)
    expect(await canReadMeta(alice)).toBe('admitted')
    expect((await getDoc(doc(alice.db, 'members', alice.uid))).data().status).toBe('active')
  })
  it('replayed redeem: idempotent for the same uid, no second transition', async () => {
    const r = await post({ action: 'redeem' }, { token: await alice.token() })
    expect(r.body).toMatchObject({ state: 'active', idempotent: true })
    expect((await dataAt(`members/${alice.uid}`)).revision).toBe(2)
    expect((await post({ action: 'status' }, { token: await alice.token() })).body).toEqual({ state: 'active' })
  })
  it('the owner list shows the member with email, status, admission, delivery and last sign-in', async () => {
    const r = await post({ action: 'list' }, { token: await ownerToken() })
    expect(r.status).toBe(200)
    const row = r.body.members.find((m) => m.uid === alice.uid)
    expect(row).toMatchObject({ email: alice.email, status: 'active', admission: 'verified', invite: { status: 'redeemed', delivery: { state: 'accepted-by-firebase' } } })
    expect(row.lastSignIn).toBeGreaterThan(0)
    expect((await post({ action: 'status' }, { token: await ownerToken() })).body).toEqual({ state: 'owner' })
  })
  it('an ordinary member cannot read members/{other}, invites, adminAudit, ownerProof or another user\'s data', async () => {
    const other = await activeMember('bystander')
    await denied(getDoc(doc(alice.db, 'members', other.uid)))
    await denied(getDocs(collection(alice.db, 'members')))
    await denied(getDoc(doc(alice.db, 'invites', other.inviteId)))
    await denied(getDocs(collection(alice.db, 'invites')))
    await denied(getDocs(collection(alice.db, 'adminAudit')))
    await denied(getDoc(doc(alice.db, 'ownerProof', 'probe')))
    await denied(getDoc(doc(alice.db, 'users', other.uid, 'meta', 'reset')))
    await denied(getDocs(collection(alice.db, 'users', other.uid, 'journal')))
    await denied(getDocs(collection(alice.db, 'users', OWNER, 'journal')))
  })
  it('a non-owner (an active member) gets 403 for EVERY owner action, and nothing changes', async () => {
    const t = await alice.token()
    const bodies = [{ action: 'invite', email: addr('sneaky') }, { action: 'resend', inviteId: alice.inviteId }, { action: 'revokeInvite', inviteId: alice.inviteId }, { action: 'copyLink', inviteId: alice.inviteId },
      { action: 'suspend', uid: alice.uid }, { action: 'reinstate', uid: alice.uid }, { action: 'revokeMember', uid: alice.uid }, { action: 'list' }]
    for (const b of bodies) expect(await post(b, { token: t }), b.action).toMatchObject({ status: 403, body: { error: 'forbidden' } })
    await expect(admin.auth().getUserByEmail(addr('sneaky'))).rejects.toMatchObject({ code: 'auth/user-not-found' })
    expect((await dataAt(`members/${alice.uid}`)).status).toBe('active')
  })
  it('no token, a garbage token, or GET -> refused', async () => {
    expect((await post({ action: 'status' })).status).toBe(401)
    expect((await post({ action: 'list' }, { token: 'garbage' })).status).toBe(401)
    expect((await fetch(FN, { method: 'GET' })).status).toBe(405)
  })

  describe('suspension, reinstatement and revocation (rules deny on the very next read, still-valid ID token or not)', () => {
    it('suspend: Auth disabled + refresh tokens revoked; the member\'s CURRENT token is refused by the rules at once', async () => {
      const before = await alice.auth.currentUser.getIdToken() // cached: no refresh
      expect(await canReadMeta(alice)).toBe('admitted')
      const r = await post({ action: 'suspend', uid: alice.uid }, { token: await ownerToken() })
      expect(r).toMatchObject({ status: 200, body: { status: 'suspended' } })
      expect((await admin.auth().getUser(alice.uid)).disabled).toBe(true)
      expect(await alice.auth.currentUser.getIdToken()).toBe(before)
      expect(await canReadMeta(alice)).toBe('denied')
      // the Function itself refuses the revoked token (checkRevoked)
      expect((await post({ action: 'status' }, { token: before })).status).toBe(401)
      expect((await signInRest(alice.email, NEW_PW)).ok).toBe(false)
      // security review L2: suspending again only re-applies the Auth step (repair after a failed one)
      await admin.auth().updateUser(alice.uid, { disabled: false }) // simulate an Auth step that did not happen
      expect((await post({ action: 'suspend', uid: alice.uid }, { token: await ownerToken() })).body).toEqual({ uid: alice.uid, status: 'suspended', repaired: true })
      expect((await admin.auth().getUser(alice.uid)).disabled).toBe(true)
    })
    it('reinstate: enabled again; after signing in again the member is admitted', async () => {
      const r = await post({ action: 'reinstate', uid: alice.uid }, { token: await ownerToken() })
      expect(r).toMatchObject({ status: 200, body: { status: 'active' } })
      await signOut(alice.auth)
      const c = await client(alice.email)
      Object.assign(alice, c)
      expect(await canReadMeta(alice)).toBe('admitted')
    })
    it('revoke access: terminal; refused at once; cannot be reinstated, re-invited or resent', async () => {
      const before = await alice.auth.currentUser.getIdToken()
      expect((await post({ action: 'revokeMember', uid: alice.uid }, { token: await ownerToken() })).body).toEqual({ uid: alice.uid, status: 'revoked' })
      expect(await alice.auth.currentUser.getIdToken()).toBe(before)
      expect(await canReadMeta(alice)).toBe('denied')
      expect((await post({ action: 'reinstate', uid: alice.uid }, { token: await ownerToken() })).body.error).toBe('member-revoked')
      expect((await post({ action: 'invite', email: alice.email }, { token: await ownerToken() })).body.error).toBe('member-revoked')
      const u = await admin.auth().getUser(alice.uid) // never deleted
      expect(u.disabled).toBe(true)
      expect((await dataAt(`members/${alice.uid}`)).revokedAt).toBeGreaterThan(0)
    })
    it('the owner can never be suspended or revoked through the Function', async () => {
      for (const a of ['suspend', 'reinstate', 'revokeMember']) expect((await post({ action: a, uid: OWNER }, { token: await ownerToken() })).body.error).toBe('owner-target')
    })
  })
})

describe('invite refusals', () => {
  it('self-invite (any case, any spacing) is refused and creates nothing', async () => {
    for (const e of [OWNER_EMAIL, ' OWNER@Synthetic.Test ']) expect(await post({ action: 'invite', email: e }, { token: await ownerToken() })).toMatchObject({ status: 400, body: { error: 'self-invite' } })
  })
  it('an existing account that no invite created is never taken over', async () => {
    const email = addr('preexisting')
    const u = await admin.auth().createUser({ email, password: PW, emailVerified: true })
    const r = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(r).toMatchObject({ status: 409, body: { error: 'account-exists' } })
    expect(await dataAt(`members/${u.uid}`)).toBeNull()
    expect((await oob(email)).length).toBe(0)
    const after = await admin.auth().getUser(u.uid)
    expect(after.disabled).toBe(false)
    expect((await signInRest(email, PW)).ok).toBe(true) // its password was not touched
  })
  it('a malformed address is refused', async () => {
    for (const e of ['not-an-email', 'a@b', 'x y@example.test', 'A <a@example.test>']) expect((await post({ action: 'invite', email: e }, { token: await ownerToken() })).body.error).toBe('bad-email')
  })
  it('inviting an already-invited address again is a resend (one account, one invite, two emails)', async () => {
    const email = addr('twice')
    const a = await post({ action: 'invite', email }, { token: await ownerToken() })
    const b = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(b.body).toMatchObject({ inviteId: a.body.inviteId, resent: true })
    expect((await dataAt(`invites/${a.body.inviteId}`)).resendCount).toBe(1)
    expect((await oob(email)).length).toBe(2)
  })
})

describe('redeem refusals', () => {
  it('a different uid (an account with no invite) is refused and the real invite is untouched', async () => {
    const email = addr('target')
    const inv = await post({ action: 'invite', email }, { token: await ownerToken() })
    const strangerEmail = addr('stranger')
    await admin.auth().createUser({ email: strangerEmail, password: PW, emailVerified: true })
    const s = await signInRest(strangerEmail, PW)
    expect((await post({ action: 'status' }, { token: s.idToken })).body).toEqual({ state: 'none' })
    const r = await post({ action: 'redeem', inviteId: inv.body.inviteId }, { token: s.idToken })
    expect(r).toMatchObject({ status: 403, body: { error: 'redeem-refused', state: 'none' } })
    expect((await dataAt(`invites/${inv.body.inviteId}`)).status).toBe('pending')
  })
  it('a token whose address is not the invited one is refused', async () => {
    const email = addr('changer')
    await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(await useResetLink(email)).toBe(200)
    const u = await admin.auth().getUserByEmail(email)
    const moved = addr('elsewhere')
    await admin.auth().updateUser(u.uid, { email: moved })
    const t = await signInRest(moved, NEW_PW)
    const r = await post({ action: 'redeem' }, { token: t.idToken })
    expect(r).toMatchObject({ status: 403, body: { error: 'redeem-refused' } })
    expect((await dataAt(`members/${u.uid}`)).status).toBe('invited')
    // security review L3: the owner list shows the address the account signs in with now, flagged
    const row = (await post({ action: 'list' }, { token: await ownerToken() })).body.members.find((m) => m.uid === u.uid)
    expect(row).toMatchObject({ email, authEmail: moved, emailChanged: true })
  })
  it('no proof of the address (the reset link never used; the owner made the password) -> unproven', async () => {
    const email = addr('noproof')
    await post({ action: 'invite', email }, { token: await ownerToken() })
    const u = await admin.auth().getUserByEmail(email)
    // simulate a password that did NOT come through the emailed link: set it with tokensValidAfterTime pinned back? The Admin
    // SDK cannot set a password without moving tokensValidAfterTime, so pin the invite's reference time forward instead.
    await admin.auth().updateUser(u.uid, { password: PW })
    await adb.doc(`invites/${(await dataAt(`members/${u.uid}`)).inviteId}`).update({ tokensValidAfterAtCreate: Date.now() + DAY })
    const t = await signInRest(email, PW)
    const r = await post({ action: 'redeem' }, { token: t.idToken })
    expect(r).toMatchObject({ status: 403, body: { error: 'unproven', state: 'invited' } })
    expect((await dataAt(`members/${u.uid}`)).status).toBe('invited')
  })
  it('an expired invite: redeem says expired; resend issues a NEW invite (old superseded) that can be redeemed', async () => {
    const email = addr('late')
    const inv = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(await useResetLink(email)).toBe(200)
    const c = await client(email)
    const later = Date.now() + 8 * DAY
    expect((await post({ action: 'status' }, { token: await c.token(), now: later })).body).toEqual({ state: 'expired' })
    expect(await post({ action: 'redeem' }, { token: await c.token(), now: later })).toMatchObject({ status: 409, body: { error: 'invite-expired', state: 'expired' } })
    expect((await dataAt(`members/${c.uid}`)).status).toBe('invited')
    // copyLink refuses an expired invite
    expect((await post({ action: 'copyLink', inviteId: inv.body.inviteId }, { token: await ownerToken(), now: later })).body.error).toBe('invite-expired')
    const re = await post({ action: 'resend', inviteId: inv.body.inviteId }, { token: await ownerToken(), now: later })
    expect(re).toMatchObject({ status: 200, body: { reissued: true, supersedes: inv.body.inviteId, delivery: { state: 'accepted-by-firebase' } } })
    expect(re.body.inviteId).not.toBe(inv.body.inviteId)
    expect((await dataAt(`invites/${inv.body.inviteId}`)).status).toBe('superseded')
    expect((await post({ action: 'resend', inviteId: inv.body.inviteId }, { token: await ownerToken(), now: later })).body.error).toBe('invite-superseded')
    expect((await dataAt(`members/${c.uid}`)).inviteId).toBe(re.body.inviteId)
    expect((await oob(email)).length).toBe(1) // the emulator drops a used code: this one is the reissued invite's new email
    // the invitee uses the NEW email, signs in again, redeems within the new expiry
    expect(await useResetLink(email, { newPassword: 'second-choice-pw-789' })).toBe(200)
    await signOut(c.auth)
    const c2 = await client(email, 'second-choice-pw-789')
    expect((await post({ action: 'redeem' }, { token: await c2.token(), now: later + DAY })).body).toMatchObject({ state: 'active' })
    await c2.auth.currentUser.getIdToken(true)
    expect(await canReadMeta(c2)).toBe('admitted')
  })
  it('a revoked invite: Auth disabled, the invitee\'s still-valid token is refused by the Function, rules refuse, no resend', async () => {
    const email = addr('withdrawn')
    const inv = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(await useResetLink(email)).toBe(200)
    const t = (await signInRest(email, NEW_PW)).idToken
    const r = await post({ action: 'revokeInvite', inviteId: inv.body.inviteId }, { token: await ownerToken() })
    expect(r).toMatchObject({ status: 200, body: { status: 'revoked' } })
    const u = await admin.auth().getUserByEmail(email)
    expect(u.disabled).toBe(true)
    expect((await dataAt(`members/${u.uid}`)).status).toBe('revoked')
    expect((await post({ action: 'redeem' }, { token: t })).status).toBe(401)
    expect((await signInRest(email, NEW_PW)).ok).toBe(false)
    expect((await post({ action: 'resend', inviteId: inv.body.inviteId }, { token: await ownerToken() })).body.error).toBe('invite-revoked')
    // withdrawing again is an idempotent repair of the Auth step
    await admin.auth().updateUser(u.uid, { disabled: false })
    expect((await post({ action: 'revokeInvite', inviteId: inv.body.inviteId }, { token: await ownerToken() })).body).toMatchObject({ status: 'revoked', repaired: true })
    expect((await admin.auth().getUser(u.uid)).disabled).toBe(true)
  })
  it('security review L2: a redeem that wins the race against a withdrawal leaves a consistent ACTIVE member (Auth untouched)', async () => {
    const email = addr('racer')
    const inv = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(await useResetLink(email)).toBe(200)
    const c = await client(email)
    // fire both at once; whichever order the server applies, records and Auth must agree
    const [rd, wd] = await Promise.all([post({ action: 'redeem' }, { token: await c.token() }), post({ action: 'revokeInvite', inviteId: inv.body.inviteId }, { token: await ownerToken() })])
    const m = await dataAt(`members/${c.uid}`)
    const u = await admin.auth().getUser(c.uid)
    console.log(`NOTE: race outcome redeem=${rd.status} withdraw=${wd.status} member=${m.status}`)
    if (m.status === 'active') {
      expect(u.disabled).toBe(false)
      expect(wd.body.error).toBe('invite-redeemed')
    } else {
      expect(m.status).toBe('revoked')
      expect(u.disabled).toBe(true)
    }
    // and deterministically: withdrawing an invitation that WAS redeemed is refused with invite-redeemed, Auth untouched
    const email2 = addr('racer2')
    const inv2 = await post({ action: 'invite', email: email2 }, { token: await ownerToken() })
    expect(await useResetLink(email2)).toBe(200)
    const c2 = await client(email2)
    expect((await post({ action: 'redeem' }, { token: await c2.token() })).body.state).toBe('active')
    expect(await post({ action: 'revokeInvite', inviteId: inv2.body.inviteId }, { token: await ownerToken() })).toMatchObject({ status: 409, body: { error: 'invite-redeemed' } })
    expect((await admin.auth().getUser(c2.uid)).disabled).toBe(false)
    expect((await dataAt(`members/${c2.uid}`)).status).toBe('active')
  })
  it('a withdrawn invitation is RE-OPENED by inviting the address again: account enabled, new invite, redeemable; audit "reinvite"', async () => {
    const email = addr('reopened')
    const first = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect((await post({ action: 'revokeInvite', inviteId: first.body.inviteId }, { token: await ownerToken() })).status).toBe(200)
    const u = await admin.auth().getUserByEmail(email)
    expect(u.disabled).toBe(true)
    const again = await post({ action: 'invite', email }, { token: await ownerToken() })
    expect(again).toMatchObject({ status: 200, body: { status: 'pending', reopened: true, delivery: { state: 'accepted-by-firebase' } } })
    expect(again.body.inviteId).not.toBe(first.body.inviteId)
    expect((await admin.auth().getUser(u.uid)).disabled).toBe(false)
    expect(await dataAt(`members/${u.uid}`)).toMatchObject({ status: 'invited', inviteId: again.body.inviteId, activatedAt: null })
    expect((await dataAt(`invites/${first.body.inviteId}`)).status).toBe('revoked') // the withdrawn one stays withdrawn
    const inv2 = await dataAt(`invites/${again.body.inviteId}`)
    expect(inv2).toMatchObject({ status: 'pending' })
    expect(inv2.expiresAt - inv2.createdAt).toBe(7 * DAY)
    const audit = (await adb.collection('adminAudit').where('inviteId', '==', again.body.inviteId).get()).docs.map((d) => d.data())
    expect(audit).toEqual([expect.objectContaining({ action: 'reinvite', targetUid: u.uid, result: 'ok' })])
    // the old link cannot be used to get in early: the rules still refuse until the NEW invite is redeemed
    expect(await useResetLink(email)).toBe(200)
    const c = await client(email)
    expect(await canReadMeta(c)).toBe('denied')
    expect((await post({ action: 'redeem' }, { token: await c.token() })).body).toMatchObject({ state: 'active' })
    await c.auth.currentUser.getIdToken(true)
    expect(await canReadMeta(c)).toBe('admitted')
    // once activated and then revoked, the address is terminal
    expect((await post({ action: 'revokeMember', uid: u.uid }, { token: await ownerToken() })).status).toBe(200)
    expect(await post({ action: 'invite', email }, { token: await ownerToken() })).toMatchObject({ status: 409, body: { error: 'member-revoked' } })
    expect((await admin.auth().getUser(u.uid)).disabled).toBe(true)
  })
})

describe('delivery evidence', () => {
  it('without WEB_API_KEY nothing is sent ("not-sent"); copyLink hands the owner a link, recorded as owner-delivered', async () => {
    const email = addr('manual')
    const r = await post({ action: 'invite', email }, { token: await ownerToken(), nokey: true })
    expect(r.body.delivery).toMatchObject({ state: 'not-sent' })
    expect((await oob(email)).length).toBe(0)
    const l = await post({ action: 'copyLink', inviteId: r.body.inviteId }, { token: await ownerToken() })
    expect(l).toMatchObject({ status: 200, body: { ownerDelivered: true, delivery: { state: 'owner-delivered' } } })
    expect(l.body.link).toMatch(/oobCode=/)
    const audit = (await adb.collection('adminAudit').where('inviteId', '==', r.body.inviteId).get()).docs.map((d) => d.data())
    expect(audit.map((a) => a.result)).toEqual(expect.arrayContaining(['ok', 'owner-delivered']))
    const list = await post({ action: 'list' }, { token: await ownerToken() })
    expect(list.body.members.find((m) => m.email === email).invite.delivery.state).toBe('owner-delivered')
  })
})

describe('rate limits', () => {
  it('owner invite / resend / copyLink: the 11th within an hour -> 429 with Retry-After (refused requests count too)', async () => {
    const at = Date.now() + 40 * DAY // a fresh window of the injected clock
    const t = await ownerToken()
    for (let i = 0; i < 10; i++) expect((await post({ action: 'resend', inviteId: 'i-' + String(i).padStart(32, '0') }, { token: t, now: at + i })).status).toBe(404)
    const r = await post({ action: 'resend', inviteId: 'i-' + 'f'.repeat(32) }, { token: t, now: at + 20 })
    expect(r).toMatchObject({ status: 429, body: { error: 'rate-limited' } })
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(3500)
    expect((await post({ action: 'list' }, { token: t, now: at + 30 })).status).toBe(200) // list is not limited
  })
  it('status / redeem per account: the 21st within an hour -> 429', async () => {
    const email = addr('chatty')
    await admin.auth().createUser({ email, password: PW, emailVerified: true })
    const t = (await signInRest(email, PW)).idToken
    const at = Date.now() + 50 * DAY
    for (let i = 0; i < 20; i++) expect((await post({ action: 'status' }, { token: t, now: at + i })).status).toBe(200)
    expect((await post({ action: 'redeem' }, { token: t, now: at + 30 })).status).toBe(429)
  })
})
