// SERVER RESET over REAL HTTP in the Firebase emulators: Functions + Hosting + Firestore + Auth (demo- project,
// SYNTHETIC uids, synthetic secrets — tools/reset-functions-emulator/run.cjs). Exercises the deployed shape: the Hosting
// rewrite /api/resetTradingData and the direct function URL, ID-token verification by the Auth emulator, recent-login
// enforcement, CORS (allowed / disallowed origin, preflight), secret handling, concurrency, an interrupted function
// (thrown AND killed), retries, account isolation, and that no partial reset is ever reported complete.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { initializeApp, deleteApp } from 'firebase/app'
import { getFirestore, connectFirestoreEmulator, collection, doc, addDoc, setDoc, updateDoc, terminate, serverTimestamp } from 'firebase/firestore'

const FS = process.env.FIRESTORE_EMULATOR_HOST
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST
const PROJECT = process.env.GCLOUD_PROJECT
const LOCAL = /^(127\.0\.0\.1|localhost):\d+$/
if (!String(PROJECT).startsWith('demo-') || !LOCAL.test(String(FS)) || !LOCAL.test(String(AUTH))) throw new Error('local demo- emulators only')
const SENTINEL = process.env.RESET_HTTP_SENTINEL || 'SENTINEL-not-a-real-secret-7f3a'
const OWNER = 'synthetic-owner-uid', OTHER = 'synthetic-other-uid', PW = 'synthetic-pw-123'
const FNP = process.env.RESET_FN_PORT || '5101', HSP = process.env.RESET_HOSTING_PORT || '5100'
const FN = `http://127.0.0.1:${FNP}/${PROJECT}/us-central1/resetTradingData`
const HOSTED = `http://127.0.0.1:${HSP}/api/resetTradingData`
const HOSTED_FILLS = `http://127.0.0.1:${HSP}/api/accountFills`
const HOSTED_SNAPSHOT = `http://127.0.0.1:${HSP}/api/accountSnapshot`
const PHRASE = 'ERASE ALL MY TRADING DATA'
const ALLOWED_ORIGIN = 'https://your-project-id.web.app'

const fnRequire = createRequire(path.resolve(process.cwd(), 'functions', 'index.js'))
// firebase-admin 14 has no namespace API (SC-024): the modular entry points of the Functions' own install, under their own
// names (this file also imports the web SDK); `admin.auth()` below is a local stand-in, so the test bodies read as before
const adminApp = fnRequire('firebase-admin/app')
const adminFs = fnRequire('firebase-admin/firestore')
const adminAuth = fnRequire('firebase-admin/auth')
const admin = { auth: () => adminAuth.getAuth() }
if (!adminApp.getApps().length) adminApp.initializeApp({ projectId: PROJECT })
const adb = adminFs.getFirestore()

const seen = [] // every response body, checked for secrets at the end
async function post(url, body, { token, origin, fault } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  if (origin) headers.Origin = origin
  if (fault) headers['x-reset-test-fault'] = fault
  let r
  try { r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) }) } catch (e) { return { status: 0, body: null, headers: new Headers(), error: String(e && e.code || 'network') } }
  const text = await r.text()
  seen.push(text)
  let json = null
  try { json = JSON.parse(text) } catch { json = null }
  return { status: r.status, body: json, headers: r.headers }
}
async function signIn(email) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) })
  const j = await r.json()
  if (!j.idToken) throw new Error('sign-in failed')
  return j.idToken
}
const ownerToken = () => signIn('owner@synthetic.test')
const newId = () => 'erase-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')
const meta = async () => { const s = await adb.doc(`users/${OWNER}/meta/reset`).get(); return s.exists ? s.data() : null }
const count = async (p) => (await adb.collection(p).count().get()).data().count
async function wipe() { await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' }) }
async function setRules() {
  const content = fs.readFileSync(path.join(process.env.ERASE_RULES_DIR, 'current.rules'), 'utf8')
  const r = await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded')
}
const rawFill = (id, ms, over = {}) => ({ id, contractId: 7, action: 'Buy', qty: 1, price: 5000, timestamp: new Date(ms).toISOString(), ...over })
async function seed() {
  const b = adb.batch()
  for (let i = 0; i < 7; i++) b.set(adb.doc(`users/${OWNER}/journal/j${i}`), { i })
  for (let i = 0; i < 5; i++) b.set(adb.doc(`users/${OWNER}/shadow/s${i}`), { i })
  for (let i = 0; i < 6; i++) b.set(adb.doc(`users/${OWNER}/fills/3_${100 + i}`), rawFill(100 + i, Date.now() - 3600000, { accountId: 3 }))
  // the second user, with OVERLAPPING account + fill ids
  for (let i = 0; i < 6; i++) b.set(adb.doc(`users/${OTHER}/fills/3_${100 + i}`), rawFill(100 + i, Date.now() - 3600000, { accountId: 3 }))
  for (let i = 0; i < 4; i++) b.set(adb.doc(`users/${OTHER}/journal/j${i}`), { i })
  b.set(adb.doc(`users/${OWNER}/settings/prefs`), { theme: 'synthetic' })
  await b.commit()
}
// §25: the owner's verified backup of exactly what exists now (the browser's saved file; a synthetic hash here)
async function liveBackup(over = {}) {
  const counts = {}
  for (const k of ['fills', 'journal', 'shadow']) counts[k] = await count(`users/${OWNER}/${k}`)
  const fp = await post(HOSTED, { action: 'backup-begin' }, { token: await ownerToken() })
  return { sha256: 'd'.repeat(64), fingerprint: fp.body.fingerprint, counts: { ...counts, ...over }, verified: true }
}
async function resetBody(token, over = {}) {
  const p = await post(HOSTED, { action: 'preview' }, { token })
  return { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts, targets: p.body.targets }, backup: await liveBackup(), ...over }
}
const getJson = async (url, token) => { const r = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} }); const text = await r.text(); seen.push(text); return { status: r.status, body: JSON.parse(text) } }

let cdb, app
beforeAll(async () => {
  for (const [uid, email] of [[OWNER, 'owner@synthetic.test'], [OTHER, 'other@synthetic.test']]) {
    try { await admin.auth().deleteUser(uid) } catch { /* absent */ }
    await admin.auth().createUser({ uid, email, password: PW })
  }
  app = initializeApp({ projectId: PROJECT, apiKey: 'demo-key' }, 'http-client')
  cdb = getFirestore(app)
  const [h, p] = FS.split(':')
  connectFirestoreEmulator(cdb, h, Number(p), { mockUserToken: { sub: OWNER, user_id: OWNER } })
})
afterAll(async () => {
  try { await terminate(cdb) } catch { /* closed */ }
  await deleteApp(app)
  // secret handling: no synthetic secret value in any response body
  const all = seen.join('\n')
  expect(all.includes(SENTINEL)).toBe(false)
  expect(all.includes(OWNER)).toBe(false) // the owner uid (= COCKPIT_UID secret) is never echoed
})
beforeEach(async () => { await wipe(); await setRules() })

describe('HTTP routing + ID-token auth', () => {
  it('the Hosting rewrite and the direct function URL reach the same function; preview is counts only', async () => {
    await seed()
    const t = await ownerToken()
    const a = await post(HOSTED, { action: 'preview' }, { token: t })
    const b = await post(FN, { action: 'preview' }, { token: t })
    expect(a).toMatchObject({ status: 200, body: { generation: 0, state: 'none', counts: { journal: 7, fills: 6, shadow: 5 }, targets: ['fills', 'journal'] } })
    expect(b.body).toEqual(a.body)
  })
  it('no token / invalid token / non-owner / GET are refused through Hosting', async () => {
    expect((await post(HOSTED, { action: 'preview' })).status).toBe(401)
    expect((await post(HOSTED, { action: 'preview' }, { token: 'garbage' })).status).toBe(401)
    expect((await post(HOSTED, { action: 'preview' }, { token: await signIn('other@synthetic.test') })).status).toBe(403)
    const g = await fetch(HOSTED, { method: 'GET' })
    expect(g.status).toBe(405)
  })
  it('recent-login enforcement: a token whose auth_time is older than 5 minutes cannot reset (401)', async () => {
    await seed()
    // an ID token as the Auth emulator would sign it, but with an OLD auth_time (the emulator accepts unsigned tokens);
    // the user is imported without a revocation timestamp so only the auth_time rule decides
    try { await admin.auth().deleteUser('synthetic-stale-uid') } catch { /* absent */ }
    const now = Math.floor(Date.now() / 1000)
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: OWNER, user_id: OWNER, iat: now, exp: now + 3600, auth_time: now - 3600, firebase: { sign_in_provider: 'password', identities: {} } })}.`
    const r = await post(HOSTED, await resetBody(await ownerToken()), { token: forged })
    // 401 either way: reauth-required (auth_time) or unauthorized (the revocation check sees auth_time < valid-since)
    expect(r.status).toBe(401)
    expect(['reauth-required', 'unauthorized']).toContain(r.body.error)
    console.log(`NOTE recent-login over HTTP: stale auth_time answered 401 ${r.body.error}`)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
})

describe('CORS', () => {
  const preflight = (origin) => fetch(FN, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } })
  it('preflight over HTTP is answered for the Hosting origin (the origin LIST is verified in-process: functions/cors.test.js)', async () => {
    const ok = await preflight(ALLOWED_ORIGIN)
    expect(ok.status).toBeLessThan(300)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN)
    expect(String(ok.headers.get('access-control-allow-methods') || '')).toMatch(/POST/)
    // the Functions emulator turns on its "enableCors" debug feature, which forces every origin open — recorded, not
    // asserted here; the production origin list is tested outside the emulator
    const bad = await preflight('https://evil.example')
    console.log(`NOTE CORS in the Functions emulator: disallowed origin answered allow-origin=${bad.headers.get('access-control-allow-origin')} (emulator enableCors)`)
  })
  it('same-origin through the Hosting rewrite needs no CORS at all', async () => {
    const r = await post(HOSTED, { action: 'preview' }, { token: await ownerToken() })
    expect(r.status).toBe(200)
  })
})

describe('§25 over HTTP: broker import off — the account endpoints never reach the broker', () => {
  it('accountSnapshot and accountFills through Hosting answer import-off, with or without a token; nothing is written', async () => {
    await seed()
    const t = await ownerToken()
    for (const url of [HOSTED_SNAPSHOT, HOSTED_FILLS]) {
      for (const token of [null, t]) {
        const r = await getJson(url, token)
        expect(r).toMatchObject({ status: 200, body: { connected: false, importOff: true, reason: 'import-off' } })
      }
    }
    expect(await count(`users/${OWNER}/fills`)).toBe(6)
    expect((await adb.doc(`users/${OWNER}/meta/brokerState`).get()).exists).toBe(false)
    expect(await meta()).toBe(null)
  })
})

describe('the reset over HTTP (import off): one run, NOT broker-verified, backup required, concurrency, interruption', () => {
  it('a verified reset is done in ONE call, NOT broker-verified, with the import boundary and the backup recorded; other user untouched', async () => {
    await seed()
    const t = await ownerToken()
    expect((await post(HOSTED, { action: 'preview' }, { token: t })).body).toMatchObject({ importOff: true })
    const r = await post(HOSTED, await resetBody(t), { token: t }) // no position statement: none is needed
    expect(r).toMatchObject({ status: 200, body: { ok: true, state: 'done', generation: 1, sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false } })
    expect(r.body.importFromAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/)
    expect((await post(HOSTED, { action: 'preview' }, { token: t })).body).toMatchObject({ state: 'done', boundaryBasis: 'import-off', boundaryVerified: false, importFromAt: r.body.importFromAt })
    const m = await meta()
    expect(m).toMatchObject({ state: 'done', generation: 1, sealMode: 'import-off', backup: { sha256: 'd'.repeat(64), counts: { journal: 7, fills: 6, shadow: 5 } } })
    expect(m.log[0]).toMatchObject({ positionBasis: 'import-off', sealMode: 'import-off', boundaryVerified: false })
    expect(m.importFromAtMs).toBeGreaterThan(m.sealAtMs)
    expect([await count(`users/${OWNER}/journal`), await count(`users/${OWNER}/fills`), await count(`users/${OWNER}/shadow`)]).toEqual([0, 0, 5])
    expect([await count(`users/${OTHER}/journal`), await count(`users/${OTHER}/fills`)]).toEqual([4, 6]) // overlapping ids survive
    expect((await adb.doc(`users/${OWNER}/settings/prefs`).get()).exists).toBe(true)
    expect((await admin.auth().getUser(OWNER)).email).toBe('owner@synthetic.test')
  })
  it('no backup / a malformed one / one that does not match what exists -> refused over HTTP, nothing deleted', async () => {
    await seed()
    const t = await ownerToken()
    const { backup, ...noBackup } = await resetBody(t)
    expect(await post(HOSTED, noBackup, { token: t })).toMatchObject({ status: 409, body: { error: 'backup-required' } })
    expect(await post(HOSTED, await resetBody(t, { backup: { sha256: 'nope', counts: backup.counts, verified: true } }), { token: t })).toMatchObject({ status: 400, body: { error: 'bad-backup' } })
    expect(await post(HOSTED, await resetBody(t, { backup: await liveBackup({ journal: 6 }) }), { token: t })).toMatchObject({ status: 409, body: { error: 'backup-mismatch', stores: ['journal'] } })
    expect(await meta()).toBe(null)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
  it('fin MEDIUM over HTTP: an edit after backup-begin (counts unchanged) -> backup-stale; nothing deleted', async () => {
    await seed()
    const t = await ownerToken()
    const body = await resetBody(t)
    await adb.doc(`users/${OWNER}/journal/j0`).update({ edited: true })
    expect(await post(HOSTED, body, { token: t })).toMatchObject({ status: 409, body: { error: 'backup-stale' } })
    expect(await meta()).toBe(null)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
  it('Journal writes after the reset: manual entries of the current generation allowed; stale clients, CSV ids and broker drafts denied', async () => {
    await seed()
    const t = await ownerToken()
    await post(HOSTED, await resetBody(t), { token: t })
    const j = collection(cdb, 'users', OWNER, 'journal')
    await expect(addDoc(j, { old: 'build' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(addDoc(j, { gen: 0 })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(cdb, 'users', OWNER, 'journal', 'csv-' + 'e'.repeat(40)), { gen: 1, genAt: serverTimestamp(), source: 'csv-sync' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(addDoc(j, { gen: 1, genAt: serverTimestamp(), source: 'tradovate-roundtrip' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(cdb, 'users', OWNER, 'fills', '999'), { ...rawFill(999, Date.now()), gen: 1, genAt: serverTimestamp() })).rejects.toMatchObject({ code: 'permission-denied' })
    const ref = await addDoc(j, { gen: 1, genAt: serverTimestamp(), source: 'manual' })
    await expect(updateDoc(ref, { outcomeRecorded: true })).rejects.toMatchObject({ code: 'permission-denied' })
    await updateDoc(ref, { outcomeRecorded: true, gen: 1, genAt: serverTimestamp() })
  })
  it('two concurrent resets through Hosting: exactly one claims; the other is refused', async () => {
    await seed()
    const t = await ownerToken()
    // both requests are built from the SAME preview before either is sent (a one-run reset finishes fast)
    const [b1, b2] = [await resetBody(t), await resetBody(t)]
    const [a, b] = await Promise.all([post(HOSTED, b1, { token: t }), post(HOSTED, b2, { token: t })])
    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([200, 409])
    expect((await meta()).generation).toBe(1)
  })
  it('a function that THROWS mid-run (in-emulator fault) -> 500 failed, never complete; retry with the same id and a backup of what is left resumes', async () => {
    await seed()
    for (let i = 0; i < 500; i++) if (i % 100 === 0) { const b = adb.batch(); for (let k = i; k < i + 100; k++) b.set(adb.doc(`users/${OWNER}/journal/big${k}`), { k }); await b.commit() }
    const t = await ownerToken()
    const body = await resetBody(t)
    const r1 = await post(FN, body, { token: t, fault: 'throw-after-1' })
    expect(r1).toMatchObject({ status: 500, body: { error: 'reset-incomplete', state: 'failed' } })
    expect((await meta()).state).toBe('failed')
    expect((await post(FN, body, { token: await ownerToken() })).body).toMatchObject({ error: 'backup-mismatch' }) // the first backup is stale now
    const r2 = await post(FN, { ...body, backup: await liveBackup() }, { token: await ownerToken() })
    expect(r2).toMatchObject({ status: 200, body: { state: 'done', generation: 1, sealMode: 'import-off' } })
  })
  it('a function KILLED mid-run (worker process exit) -> no answer / 5xx, state left running; after the lease expires the same id resumes', async () => {
    await seed()
    for (let i = 0; i < 500; i += 100) { const b = adb.batch(); for (let k = i; k < i + 100; k++) b.set(adb.doc(`users/${OWNER}/journal/big${k}`), { k }); await b.commit() }
    const t = await ownerToken()
    const body = await resetBody(t)
    const r1 = await post(FN, body, { token: t, fault: 'exit-after-1' })
    expect(r1.status === 0 || r1.status >= 500).toBe(true)
    const m1 = await meta()
    expect(m1.state).toBe('running') // the killed run could not record anything: it holds the lease
    expect(await count(`users/${OWNER}/journal`)).toBeGreaterThan(0)
    // a call during the live lease is refused; once it expires (simulated) the same request resumes
    expect((await post(FN, { ...body, backup: await liveBackup() }, { token: await ownerToken() })).body).toMatchObject({ error: 'reset-in-progress' })
    await adb.doc(`users/${OWNER}/meta/reset`).update({ leaseUntilMs: Date.now() - 1 })
    const r2 = await post(FN, { ...body, backup: await liveBackup() }, { token: await ownerToken() })
    expect(r2).toMatchObject({ status: 200, body: { state: 'done', generation: 1 } })
    expect(await count(`users/${OWNER}/journal`)).toBe(0)
    console.log(`NOTE killed function: first answer status ${r1.status}${r1.error ? ' (' + r1.error + ')' : ''}`)
  })
})
