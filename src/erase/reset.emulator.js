// SERVER RESET against the Firebase EMULATORS (Firestore + Auth; demo- project, SYNTHETIC uids and records only).
// The resetTradingData HTTP handler (functions/index.js _handleReset) runs IN THIS PROCESS with the real Admin SDK
// pointed at the emulators: real ID-token verification by the Auth emulator, real Firestore transactions / batches,
// the repo's firestore.rules (owner literal swapped for a synthetic uid by tools/erase-emulator/mkrules.cjs) enforced on
// every CLIENT write. The Functions emulator itself is not used (see docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §12).
// Run: tools/erase-emulator/README.md.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { initializeApp, deleteApp } from 'firebase/app'
import { getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, terminate, serverTimestamp, runTransaction, deleteField } from 'firebase/firestore'
import { validateManualTrade, manualTradeDoc, emptyManualForm, etWall } from '../journal/manualTrade.js'
import { IDBFactory } from 'fake-indexeddb'
import { labStorageScope } from '../review/storageScope.js'
import { seedTwoHistories } from '../test/fixtures/erase.js'
import { createResetClient } from './resetClient.js'
import { runErase as realRunErase } from './run.js'
import { createEraseWatch } from './guard.js'
import { inventoryLocal } from './local.js'
import { setWriteGen } from './writeGen.js'
import { sessionStoreFor } from '../session/sessionStore.js'
import { validateDeclaration, validatePlan, emptyDeclarationForm, csvEvidenceOf } from '../session/declaration.js'
import { confirmCsvTripWith } from '../journal/firestore.js'
import { validateCsvConfirm, confirmPatch, duplicatePatch, confirmFingerprint, nextRevision } from '../journal/csvConfirm.js'
import { csvConfirmState } from '../journal/csvConfirmState.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-reset'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')
const OWNER = 'synthetic-owner-uid', OTHER = 'synthetic-other-uid'
process.env.COCKPIT_UID = OWNER // the Functions' single owner source (a secret in production), synthetic here
process.env.GCLOUD_PROJECT = PROJECT
process.env.FIRESTORE_EMULATOR_HOST = HOST
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST
const RULES_DIR = process.env.ERASE_RULES_DIR

const fnRequire = createRequire(path.resolve(process.cwd(), 'functions', 'index.js'))
const fnIndex = fnRequire('./index.js')
// firebase-admin 14 has no namespace API (SC-024): the modular entry points of the Functions' own install, under their own
// names (this file also imports the web SDK); `admin.auth()` below is a local stand-in, so the test bodies read as before
const adminApp = fnRequire('firebase-admin/app')
const adminFs = fnRequire('firebase-admin/firestore')
const adminAuth = fnRequire('firebase-admin/auth')
const admin = { auth: () => adminAuth.getAuth() }
const resetMod = fnRequire('./reset.js')
const fillsStore = fnRequire('./fills-store.js')
const core = fnRequire('./reset-core.js')
const adb = adminFs.getFirestore()

const PHRASE = 'ERASE ALL MY TRADING DATA'
const PW = 'synthetic-pw-123'
const base = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`

async function setRules() {
  const content = fs.readFileSync(path.join(RULES_DIR, 'current.rules'), 'utf8')
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status)
}
async function wipe() { await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' }) }
async function signIn(email) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) })
  const j = await r.json()
  if (!j.idToken) throw new Error('emulator sign-in failed')
  return j.idToken
}
const ownerToken = () => signIn('owner@synthetic.test')
const otherToken = () => signIn('other@synthetic.test')

// the handler, driven like Cloud Functions would (minimal req/res)
// a reset body states "no open position" unless a test says otherwise (Tradovate is not configured here -> 'unknown')
// §25: these tests exercise the DORMANT import-on flow (broker seal, statements) unless a test asks for the production
// policy (deps.prodPolicy -> broker import OFF, the frozen default). Every reset request carries a backup of what exists
// now unless the test sets one (body.backup) or removes it (body.backup === null).
async function call(token, body, deps = {}) {
  if (deps.prodPolicy) { const { prodPolicy, ...rest } = deps; deps = rest } else if (!('importOff' in deps)) deps = { ...deps, importOff: false }
  if (body && body.action === 'reset' && body.backup === undefined) body = { ...body, backup: await liveBackup({}, deps) }
  if (body && body.action === 'reset' && body.backup === null) { const { backup, ...rest } = body; body = rest }
  if (body && body.action === 'reset' && body.confirmFlat === undefined) body = { ...body, confirmFlat: true }
  // ... and the targets the preview showed, as the client sends them (security N1), unless the test sets them
  if (body && body.action === 'reset' && body.expected && body.expected.targets === undefined) body = { ...body, expected: { ...body.expected, targets: [...(deps.targets || core.TARGET_STORES)] } }
  const res = { code: 200, body: null, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } }
  await fnIndex._handleReset({ method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {}, body }, res, deps)
  // a verified reset answers 202 'sealing' (item 7). Unless a test checks the sealing itself (deps.noSeal), the account
  // poll seals it here exactly as the cockpit's next poll would — with the broker's live list deps.sealLive
  if (res.code === 202 && res.body && res.body.state === 'sealing' && !deps.noSeal) {
    await seal(deps.sealLive || [])
    return { status: 200, body: { ...res.body, ok: true, state: 'done', sealedBy: 'poll' } }
  }
  return { status: res.code, body: res.body }
}
// the account poll's seal (broker mode) with the broker's live fill list
// positions: the poll's own broker position read at the seal (fin M2c: a broker seal needs 'flat')
const seal = (live = [], positions = async () => 'flat') => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw: live, persistFills: fillsStore.persistFills, positions })
const preview = (token) => call(token, { action: 'preview' })
// §25: a cloud run carries the verified backup of exactly what exists now (the browser's file; synthetic hash)
const runErase = async (o) => realRunErase(o && o.mode === 'all' && !('backup' in o) ? { ...o, backup: await liveBackup() } : o)
// a well-formed backup of exactly what the owner holds now (the browser's verified file; its hash is synthetic here)
async function liveBackup(over = {}, deps = {}) {
  const counts = {}
  for (const k of ['fills', 'journal', 'shadow']) counts[k] = (await adb.collection(`users/${OWNER}/${k}`).count().get()).data().count
  // the server's content fingerprint, taken as the browser would before reading its backup (fin MEDIUM)
  const fp = await call(await ownerToken(), { action: 'backup-begin' }, deps.targets ? { targets: deps.targets } : {})
  return { sha256: 'c'.repeat(64), fingerprint: fp.body.fingerprint, counts: { ...counts, ...over }, verified: true }
}
const newId = () => 'erase-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')
async function resetReq(token, over = {}, deps) {
  const p = await preview(token)
  return call(token, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, ...over }, deps)
}

// ---- seeding (Admin = bypasses rules, as the Functions do) ----
const T0 = Date.now()
const isoAt = (ms) => new Date(ms).toISOString()
async function seedCol(uid, col, n, mk = (i) => ({ synthetic: true, i }), prefix = 'd') {
  for (let i = 0; i < n; i += 400) {
    const b = adb.batch()
    for (let j = i; j < Math.min(n, i + 400); j++) b.set(adb.doc(`users/${uid}/${col}/${prefix}${j}`), mk(j))
    await b.commit()
  }
}
const rawFill = (id, ms) => ({ id, contractId: 7, action: 'Buy', qty: 1, price: 5000, timestamp: isoAt(ms) })
// doc §22 helpers: a broker trade date (as Tradovate sends it), a fill with the naive trade date of its time, an
// attributed next-session fill, and the seal session recorded in meta/reset
const tdObj = (td) => { const [y, m, d] = td.split('-').map(Number); return { year: y, month: m, day: d } }
const withTd = (f) => ({ ...f, tradeDate: core.naiveTradeDate(Date.parse(f.timestamp)) })
const nxt = (id, ms, acct = 3) => withTd({ ...rawFill(id, ms), accountId: acct })
const sess = async () => { const m = (await adb.doc(`users/${OWNER}/meta/reset`).get()).data(); return { open: m.sealSession.nextOpenMs, td: m.sealSession.tradeDate, sealAt: m.sealAtMs, m } }
async function count(p) { return (await adb.collection(p).count().get()).data().count }
async function seedWorld({ fills = 6 } = {}) {
  await seedCol(OWNER, 'journal', 7)
  await seedCol(OWNER, 'shadow', 5)
  await seedCol(OWNER, 'fills', fills, (i) => rawFill(1000 + i, T0 - 3600000 + i * 1000), 'f')
  await seedCol(OTHER, 'journal', 4); await seedCol(OTHER, 'shadow', 2); await seedCol(OTHER, 'fills', 3, (i) => rawFill(1000 + i, T0 - 3600000))
  // things a reset must NEVER touch (synthetic stand-ins for configuration / broker account documents)
  await adb.doc(`users/${OWNER}`).set({ synthetic: 'profile root' })
  await adb.doc(`users/${OWNER}/settings/prefs`).set({ theme: 'synthetic' })
  await adb.doc(`users/${OWNER}/accounts/tradovate`).set({ broker: 'tradovate', accountName: 'synthetic-eval', tokenRef: 'synthetic-secret-ref' })
  await adb.doc(`users/${OWNER}/accounts/tpt`).set({ broker: 'takeprofittrader', accountName: 'synthetic-tpt' })
  await adb.doc('config/app').set({ synthetic: true })
  await adb.doc('indicators/dsc').set({ synthetic: true })
}

// ---- client SDK (rules enforced) ----
const apps = []
function client(uid) {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'demo-key' }, 'c' + apps.length + '-' + uid)
  apps.push(app)
  const db = getFirestore(app)
  const [h, p] = HOST.split(':')
  connectFirestoreEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid } })
  return db
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })

let cOwner, cOther
beforeAll(async () => {
  if (!RULES_DIR) throw new Error('ERASE_RULES_DIR not set')
  for (const [uid, email] of [[OWNER, 'owner@synthetic.test'], [OTHER, 'other@synthetic.test']]) {
    try { await admin.auth().deleteUser(uid) } catch { /* absent */ }
    await admin.auth().createUser({ uid, email, password: PW })
  }
  cOwner = client(OWNER); cOther = client(OTHER)
})
afterAll(async () => { for (const a of apps) { try { await terminate(getFirestore(a)) } catch { /* closed */ } await deleteApp(a) } })
beforeEach(async () => { await setRules(); await wipe(); resetMod._shardCache.clear() })

describe('EMULATOR reset: who may call it', () => {
  it('unauthenticated, invalid token, non-owner -> refused; nothing deleted', async () => {
    await seedWorld()
    expect((await call(null, { action: 'preview' })).status).toBe(401)
    expect((await call('not-a-token', { action: 'preview' })).status).toBe(401)
    const t = await otherToken()
    expect(await call(t, { action: 'preview' })).toMatchObject({ status: 403, body: { error: 'forbidden' } })
    expect((await call(t, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: { fills: 9, journal: 9, shadow: 9 } } })).status).toBe(403)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
  it('GET is refused; the owner preview is counts + generation only', async () => {
    await seedWorld()
    const res = { code: 0, status(c) { this.code = c; return this }, json() { return this } }
    await fnIndex._handleReset({ method: 'GET', headers: {}, body: null }, res)
    expect(res.code).toBe(405)
    const p = await preview(await ownerToken())
    expect(p).toMatchObject({ status: 200, body: { generation: 0, state: 'none', counts: { fills: 6, journal: 7, shadow: 5 } } })
  })
  it('a sign-in older than 5 minutes -> 401 reauth-required (nothing deleted)', async () => {
    await seedWorld()
    const t = await ownerToken()
    const later = () => Date.now() + 6 * 60 * 1000
    const r = await resetReq(t, {}, { now: later })
    expect(r).toMatchObject({ status: 401, body: { error: 'reauth-required' } })
    expect(await count(`users/${OWNER}/shadow`)).toBe(5)
  })
  it('wrong phrase (400), stale preview generation (409), counts grew since preview (409): nothing deleted', async () => {
    await seedWorld()
    const t = await ownerToken()
    expect(await resetReq(t, { phrase: 'erase all my trading data' })).toMatchObject({ status: 400, body: { error: 'wrong-phrase' } })
    expect(await resetReq(t, { expected: { generation: 3, counts: { fills: 6, journal: 7, shadow: 5 } } })).toMatchObject({ status: 409, body: { error: 'stale-preview' } })
    expect(await resetReq(t, { expected: { generation: 0, counts: { fills: 6, journal: 6, shadow: 5 } } })).toMatchObject({ status: 409, body: { error: 'changed', counts: { journal: 7 } } })
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).exists).toBe(false)
  })
})

describe('EMULATOR reset: what it deletes and what it keeps', () => {
  it('empties journal + fills (650 fills: several batches); KEEPS the Shadow Ledger; other user, config, accounts, Auth kept; audit record written', async () => {
    await seedWorld({ fills: 650 })
    const t = await ownerToken()
    const r = await resetReq(t)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, state: 'done', generation: 1 })
    expect(r.body.stores).toEqual([
      { key: 'fills', before: 650, deleted: 650, after: 0, status: 'verified-empty', reason: null },
      { key: 'journal', before: 7, deleted: 7, after: 0, status: 'verified-empty', reason: null },
    ])
    for (const c of ['journal', 'fills']) expect(await count(`users/${OWNER}/${c}`)).toBe(0)
    expect(await count(`users/${OWNER}/shadow`)).toBe(5) // F-H3: kept until the LAW amendment is adopted
    expect([await count(`users/${OTHER}/journal`), await count(`users/${OTHER}/shadow`), await count(`users/${OTHER}/fills`)]).toEqual([4, 2, 3])
    for (const p of [`users/${OWNER}`, `users/${OWNER}/settings/prefs`, `users/${OWNER}/accounts/tradovate`, `users/${OWNER}/accounts/tpt`, 'config/app', 'indicators/dsc']) expect((await adb.doc(p).get()).exists).toBe(true)
    expect((await admin.auth().getUser(OWNER)).email).toBe('owner@synthetic.test')
    const meta = (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
    expect(meta).toMatchObject({ generation: 1, state: 'done', requestId: r.body.requestId, leaseId: null })
    expect(meta.log).toHaveLength(1)
    expect(meta.log[0].stores).toEqual({ fills: { before: 650, deleted: 650, after: 0 }, journal: { before: 7, deleted: 7, after: 0 } })
    expect(meta.targets).toEqual(['fills', 'journal'])
    const text = JSON.stringify(meta)
    expect(text).not.toMatch(/Buy|synthetic|"i":|contractId|price|accountName/) // content-free: no trade field or record content
    const tombs = await adb.collection(`users/${OWNER}/resetTombstones`).get()
    expect(tombs.docs.every((d) => /^g1-[0-9a-f]$/.test(d.id))).toBe(true)
    expect(tombs.docs.reduce((n, d) => n + d.data().h.length, 0)).toBe(650)
  })
  it('a second reset: generation 2, the audit log keeps both entries, generation-1 tombstones are dropped', async () => {
    await seedWorld()
    let t = await ownerToken()
    await resetReq(t)
    await adb.doc(`users/${OWNER}/journal/new1`).set({ gen: 1 })
    await adb.doc(`users/${OWNER}/fills/f9`).set(rawFill(9009, Date.now() + 600000))
    t = await ownerToken()
    const r2 = await resetReq(t)
    expect(r2.body).toMatchObject({ ok: true, generation: 2 })
    const meta = (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
    expect(meta.log.map((e) => e.generation)).toEqual([1, 2])
    const ids = (await adb.collection(`users/${OWNER}/resetTombstones`).get()).docs.map((d) => d.id)
    expect(ids.every((id) => id.startsWith('g2-'))).toBe(true)
  })
})

describe('EMULATOR rules: append-only protections and stale clients', () => {
  it('before any reset: older builds (no gen) and gen 0 may create; gen 1 refused; shadow/fills still never updated/deleted by a client', async () => {
    await seedWorld()
    await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { old: 'build' })
    await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 0 })
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 1 }))
    await addDoc(collection(cOwner, 'users', OWNER, 'shadow'), { kind: 'call' })
    await denied(updateDoc(doc(cOwner, 'users', OWNER, 'shadow', 'd0'), { kind: 'edited' }))
    await denied(deleteDoc(doc(cOwner, 'users', OWNER, 'shadow', 'd0')))
    await denied(deleteDoc(doc(cOwner, 'users', OWNER, 'fills', 'f0')))
    await denied(updateDoc(doc(cOwner, 'users', OWNER, 'fills', 'f0'), { price: 1 }))
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'meta', 'reset'), { generation: 0, state: 'done' }))
    await denied(getDocs(collection(cOther, 'users', OWNER, 'journal')))
  })
  it('after a reset: a stale client (no gen / old gen / no genAt) cannot create journal or fills; the new generation can; the Shadow Ledger rules are unchanged', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const j = collection(cOwner, 'users', OWNER, 'journal')
    await denied(addDoc(j, { old: 'build, no gen' }))
    await denied(addDoc(j, { gen: 0 }))
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'journal', 'csv-deterministic-id'), { gen: 0, csvSource: { fingerprint: 'x' } }))
    await denied(addDoc(j, { gen: 1 })) // ruling G: the current gen without a fresh genAt is refused
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'fills', '777'), rawFill(777, Date.now())))
    const ok = await addDoc(j, { gen: 1, genAt: serverTimestamp(), fresh: true })
    // ruling G (closes S-L1): an OLDER build's update / merge of this post-reset record is DENIED (genAt inherited)
    await denied(updateDoc(ok, { outcomeRecorded: true }))
    await denied(setDoc(ok, { note: 'merge from an old build' }, { merge: true }))
    await denied(updateDoc(ok, { gen: 1 }))
    // a current client's update proves its generation with a fresh genAt: allowed
    await updateDoc(ok, { outcomeRecorded: true, gen: 1, genAt: serverTimestamp() })
    // ruling J: the Shadow Ledger is not reset; its create rule is the original one (append-only, no gen)
    await addDoc(collection(cOwner, 'users', OWNER, 'shadow'), { kind: 'call' })
    // §25: clients never create fills — not even with the current generation (broker import is off; server-only store)
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'fills', '778'), { ...rawFill(778, Date.now()), gen: 1, genAt: serverTimestamp() }))
    await deleteDoc(ok) // the per-entry Journal delete still works
    // the generation is readable by the owner (every new build reads it); tombstones are not readable at all
    expect((await getDoc(doc(cOwner, 'users', OWNER, 'meta', 'reset'))).data()).toMatchObject({ generation: 1, state: 'done' })
    await denied(getDocs(collection(cOwner, 'users', OWNER, 'resetTombstones')))
    await denied(getDoc(doc(cOther, 'users', OWNER, 'meta', 'reset')))
    await denied(deleteDoc(doc(cOwner, 'users', OWNER, 'shadow', 'x')))
  })
  it('while a reset is running, sealing or failed, EVERY journal create is refused (even with the current generation)', async () => {
    await adb.doc(`users/${OWNER}/meta/reset`).set({ generation: 4, state: 'running', cutoffMs: Date.now() })
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 4, genAt: serverTimestamp() }))
    for (const state of ['failed', 'sealing']) {
      await adb.doc(`users/${OWNER}/meta/reset`).set({ generation: 4, state, cutoffMs: Date.now() })
      await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 4, genAt: serverTimestamp() }))
    }
  })
})

describe('EMULATOR account poll after a reset (cutoff + tombstones)', () => {
  const poll = (liveRaw) => resetMod.pollFills({ importOff: false, db: adb, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, nowMs: Date.now() })
  it('item 7 + doc §22: holds pre-reset, pre-seal and sealed identities; seal-session fills are UNRESOLVED (never persisted); proven next-session fills are kept and persisted', async () => {
    await seedWorld()
    // a pre-reset fill the broker stamped 10 min in the FUTURE (heavy clock skew): only its tombstone can catch it
    const skewMs = Date.now() + 10 * 60000
    await adb.doc(`users/${OWNER}/fills/skewed`).set(rawFill(2001, skewMs))
    // the broker still lists 1502 when the poll SEALS the reset: its identity is recorded, whatever its (skewed) time
    const listedAtSeal = rawFill(1502, Date.now() + 60000)
    const r = await resetReq(await ownerToken(), {}, { sealLive: [listedAtSeal] })
    const cutoff = Date.parse(r.body.cutoffAt)
    const { open } = await sess()
    const live = [
      { ...rawFill(1000, T0 - 3600000), accountId: 3 }, // erased pre-reset fill still in Tradovate's window (tombstoned)
      { ...rawFill(1500, cutoff - 30000), accountId: 3 }, // executed before the reset, first reported after: unresolved
      { ...rawFill(1501, cutoff), accountId: 3 }, // exactly at the claim (before the seal): unresolved
      listedAtSeal, // listed at the seal: held by identity
      rawFill(2001, skewMs), // the same fact: tombstoned
      nxt(3001, open + 5 * 60000), // NEW, proven (next session)
      nxt(3002, open + 6 * 60000), // NEW, proven
    ]
    const out = await poll(live)
    expect(out.ok).toBe(true)
    expect(out.union.map((f) => f.id).sort()).toEqual([3001, 3002])
    // 1500 before the reset START: listed apart (S-LOW2 / UX-N1); 1501 exactly at the start stays unresolved
    expect(out.unresolvedBefore.map((f) => f.id)).toEqual([1500])
    expect(out.unresolved.map((f) => f.id)).toEqual([1501])
    expect((await adb.collection(`users/${OWNER}/fills`).get()).docs.map((d) => d.id).sort()).toEqual(['3_3001', '3_3002'])
    // the next poll: same answer, nothing re-created
    const again = await poll(live)
    expect(again.union.map((f) => f.id).sort()).toEqual([3001, 3002])
    expect(await count(`users/${OWNER}/fills`)).toBe(2)
  })
  it('a fill id re-used after the reset (new time) and the same id on another account (other time) are kept', async () => {
    await seedWorld()
    await adb.doc(`users/${OWNER}/fills/late`).set(rawFill(4000, Date.now() + 10 * 60000))
    await resetReq(await ownerToken())
    const { open } = await sess()
    const out = await poll([nxt(4000, open + 30 * 60000), nxt(4100, open + 5 * 60000, 1), nxt(4101, open + 7 * 60000, 2)])
    expect(out.union.map((f) => f.id).sort()).toEqual([4000, 4100, 4101])
  })
  it('ruling C: the same fill id on two accounts (same time too) = two docs, two facts; a legacy bare-id doc is not duplicated', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    const t = open + 5 * 60000
    const out = await poll([nxt(5000, t, 1), nxt(5000, t, 2)])
    expect((await adb.collection(`users/${OWNER}/fills`).get()).docs.map((d) => d.id).sort()).toEqual(['1_5000', '2_5000'])
    expect(out.union).toHaveLength(2)
    // a legacy doc (bare id, no account, no trade date) + its live attributed copy -> no second doc; the stored record is
    // re-classified on the read and, carrying no trade date, it is not proven: listed as unresolved, never paired
    await adb.doc(`users/${OWNER}/fills/5100`).set(rawFill(5100, t + 1000))
    const out2 = await poll([nxt(5100, t + 1000, 1)])
    expect((await adb.collection(`users/${OWNER}/fills`).get()).docs.map((d) => d.id).sort()).toEqual(['1_5000', '2_5000', '5100'])
    expect(out2.union.filter((f) => f.id === 5100)).toHaveLength(0)
    expect(out2.unresolved.filter((f) => f.id === 5100)).toHaveLength(1)
  })
  it('while a reset is running nothing is persisted; with no reset ever, behaviour is unchanged', async () => {
    await adb.doc(`users/${OWNER}/meta/reset`).set({ generation: 1, state: 'running', cutoffMs: Date.now() - 600000 })
    const out = await poll([rawFill(6000, Date.now())])
    expect(out).toMatchObject({ paused: 'reset' })
    expect(await count(`users/${OWNER}/fills`)).toBe(0)
    await wipe()
    const plain = await poll([rawFill(6001, Date.now() - 86400000)])
    expect(plain.union.map((f) => f.id)).toEqual([6001])
    expect(await count(`users/${OWNER}/fills`)).toBe(1)
  })
})

describe('EMULATOR interruption, retry, concurrency, idempotency', () => {
  it('interrupted after the first batch: state failed, fills tombstoned with their deletes, client writes blocked; retry (same id) completes in the SAME generation', async () => {
    await seedWorld({ fills: 900 })
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    const r1 = await call(t, body, { faults: { throwAfterBatches: 1 } })
    expect(r1).toMatchObject({ status: 500, body: { error: 'reset-incomplete', cause: 'injected-interrupt', state: 'failed', generation: 1 } })
    const left = await count(`users/${OWNER}/fills`)
    expect(left).toBe(900 - core.BATCH_DOCS)
    const tombs = (await adb.collection(`users/${OWNER}/resetTombstones`).get()).docs.reduce((n, d) => n + d.data().h.length, 0)
    expect(tombs).toBe(core.BATCH_DOCS) // exactly the deleted ones — atomically with their deletes
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data()).toMatchObject({ state: 'failed', lastError: 'injected-interrupt', generation: 1 })
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 1 }))
    const pv = await preview(t)
    expect(pv.body).toMatchObject({ state: 'failed', requestId: body.requestId, generation: 1 })
    const r2 = await call(await ownerToken(), body)
    expect(r2.body).toMatchObject({ ok: true, state: 'done', generation: 1 })
    expect(r2.body.stores.find((s) => s.key === 'fills')).toMatchObject({ before: 900, deleted: 900, after: 0 })
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().attempts).toBe(2)
  })
  it('a failed run can be resumed by a NEW request id (owner re-confirmed): still generation 1', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r1 = await resetReq(t, {}, { faults: { throwBeforeVerify: true } })
    expect(r1.status).toBe(500)
    const r2 = await resetReq(await ownerToken())
    expect(r2.body).toMatchObject({ ok: true, generation: 1 })
  })
  it('records added during the run are caught by the server read-back: not done; retry finishes', async () => {
    await seedWorld()
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    const r1 = await call(t, body, { faults: { addDuringRun: () => adb.doc(`users/${OWNER}/journal/late`).set({ late: true }) } })
    expect(r1).toMatchObject({ status: 500, body: { state: 'failed' } })
    expect(r1.body.stores.find((s) => s.key === 'journal')).toMatchObject({ after: 1, status: 'not-empty' })
    const r2 = await call(await ownerToken(), body)
    expect(r2.body).toMatchObject({ ok: true, generation: 1 })
  })
  it('two concurrent calls: exactly one reset happens (generation 1); the other is refused', async () => {
    await seedWorld({ fills: 450 })
    const t = await ownerToken()
    const p = await preview(t)
    const mk = () => ({ action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } })
    const [a, b] = await Promise.all([call(t, mk()), call(t, mk())])
    const oks = [a, b].filter((r) => r.status === 200)
    expect(oks).toHaveLength(1)
    const other = [a, b].find((r) => r.status !== 200)
    expect(other.status).toBe(409)
    // timing-dependent: the loser arrives while the winner runs, after it is sealing, or after its generation moved —
    // every one of these is a refusal before anything is claimed (reset-sealing seen in a run on 2026-10-23)
    expect(['reset-in-progress', 'stale-preview', 'reset-sealing']).toContain(other.body.error)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().generation).toBe(1)
  })
  it('re-running a finished request id is idempotent: nothing deleted again (post-reset records survive)', async () => {
    await seedWorld()
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    await call(t, body)
    await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 1, genAt: serverTimestamp(), afterReset: true })
    const again = await call(await ownerToken(), body)
    expect(again.body).toMatchObject({ ok: true, state: 'done', generation: 1, idempotent: true })
    expect(await count(`users/${OWNER}/journal`)).toBe(1)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().log).toHaveLength(1)
  })
})

describe('EMULATOR end to end: the browser flow against the real handler + rules', () => {
  const A = labStorageScope(OWNER)
  const appClient = () => createResetClient({
    call: async (body) => call(await ownerToken(), body, { noSeal: true }), // a fresh sign-in, as after the password re-entry
    pollBroker: () => seal([]), // the cockpit's account poll: it seals the reset (item 7)
    reauthenticate: async () => {},
    readMetaDoc: async () => { const s = await getDoc(doc(cOwner, 'users', OWNER, 'meta', 'reset')); return s.exists() ? s.data() : null },
  })
  it('erase all: server + device verified, generation 1; another device holding copies locks and refuses device->cloud sync', async () => {
    await seedWorld()
    const devX = new IDBFactory(); await seedTwoHistories(devX, A)
    const devY = new IDBFactory(); await seedTwoHistories(devY, A)
    const cloud = appClient()
    const tabY = createEraseWatch({ idb: devY, scope: A, channel: null, cloud })
    await tabY.start()
    expect(tabY.state.phase).toBe('clear') // before the reset
    const res = await runErase({ mode: 'all', idb: devX, scope: A, cloud, channel: null, confirmFlat: true })
    expect(res.ok).toBe(true)
    expect(res.receipt).toMatchObject({ complete: true, generation: 1, crossDevice: 'recorded', sealMode: 'broker-listed', positionBasis: 'owner-attested-broker-unavailable', boundaryBasis: 'broker-read', boundaryVerified: true })
    for (const k of ['journal', 'fills']) expect(res.receipt.stores.find((s) => s.key === k).status).toBe('verified-empty')
    expect(res.receipt.stores.find((s) => s.key === 'shadow').status).toBe('not-targeted')
    // the tab on device Y was open BEFORE the reset: it locks on its next write attempt
    await expect(tabY.assertWritable()).rejects.toMatchObject({ code: 'erased' })
    expect(tabY.state.reason).toBe('reset-elsewhere')
    // device Y opened fresh after the reset: its copies predate it -> locked until cleared; nothing goes to the cloud
    const freshY = createEraseWatch({ idb: devY, scope: A, channel: null, cloud })
    await freshY.start()
    expect(freshY.state).toMatchObject({ phase: 'locked', reason: 'device-predates-reset', resetGeneration: 1 })
    expect((await inventoryLocal(devY, A)).histories.trips).toBe(4) // out of reach of the reset; disclosed
    tabY.close(); freshY.close()
  })
})

describe('EMULATOR review fix pass (2194bf1)', () => {
  it('S-M1: a poll that read meta/reset BEFORE the claim cannot re-create pre-reset fills after it (transactional create + re-filter)', async () => {
    await seedWorld()
    const pre = [rawFill(7001, Date.now() - 600000), rawFill(7002, Date.now() - 500000)]
    let resetBody = null
    const racingPersist = async (col, kept, opts) => {
      resetBody = (await resetReq(await ownerToken())).body // the whole reset runs between the poll's meta read and its creates
      return fillsStore.persistFills(col, kept, opts)
    }
    const out = await resetMod.pollFills({ importOff: false, db: adb, uid: OWNER, liveRaw: pre, persistFills: racingPersist })
    expect(resetBody).toMatchObject({ ok: true, state: 'done', generation: 1 })
    expect(await count(`users/${OWNER}/fills`)).toBe(0)
    expect(out.union).toHaveLength(0) // never returned as drafts
    expect(out.reset).toMatchObject({ generation: 1, filtered: 2 })
    expect((await preview(await ownerToken())).body.counts.fills).toBe(0)
  })
  it('S-M1: the same race across a SECOND reset: a fill between cutoff 1 and cutoff 2 is not re-created after reset 2', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open: open1 } = await sess()
    const mid = [nxt(8001, open1 + 10 * 60000)] // proven new after reset 1
    await resetMod.pollFills({ importOff: false, db: adb, uid: OWNER, liveRaw: mid, persistFills: fillsStore.persistFills })
    expect(await count(`users/${OWNER}/fills`)).toBe(1)
    const racing = async (col, kept, opts) => { await resetReq(await ownerToken()); return fillsStore.persistFills(col, kept, opts) }
    await resetMod.pollFills({ importOff: false, db: adb, uid: OWNER, liveRaw: mid, persistFills: racing })
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().generation).toBe(2)
    expect(await count(`users/${OWNER}/fills`)).toBe(0)
  })
  it('S-M1: a write that lands after the verify but before the final transaction makes the run FAILED, never done', async () => {
    await seedWorld()
    const r = await resetReq(await ownerToken(), {}, { faults: { beforeFinal: () => adb.doc(`users/${OWNER}/fills/late`).set(rawFill(9100, Date.now() - 1000)) } })
    expect(r).toMatchObject({ status: 500, body: { state: 'failed', cause: 'not-empty' } })
    expect(r.body.stores.find((s) => s.key === 'fills')).toMatchObject({ status: 'not-empty' })
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().state).toBe('failed')
    const again = await resetReq(await ownerToken())
    expect(again.body).toMatchObject({ ok: true, generation: 1 })
  })
  it('S-L4: a lease taken over mid-run -> the old run stops (batch precondition), deletes nothing more and never overwrites the new holder', async () => {
    await seedWorld({ fills: 900 })
    const takeover = async (n) => { if (n === 1) await adb.doc(`users/${OWNER}/meta/reset`).update({ leaseId: 'other-holder', deleted: { fills: 4242, journal: 0, shadow: 0 } }) }
    const r = await resetReq(await ownerToken(), {}, { faults: { afterBatch: takeover } })
    expect(r).toMatchObject({ status: 500, body: { cause: 'lease-lost' } })
    expect(await count(`users/${OWNER}/fills`)).toBe(900 - core.BATCH_DOCS) // only the first batch was deleted
    const m = (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
    expect(m).toMatchObject({ leaseId: 'other-holder', deleted: { fills: 4242 }, state: 'running' })
  })
  it('S-L3: replaying an OLDER finished reset id is refused (409 request-replayed), nothing deleted', async () => {
    await seedWorld()
    const p = await preview(await ownerToken())
    const A = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    await call(await ownerToken(), A)
    const B = await resetReq(await ownerToken())
    expect(B.body.generation).toBe(2)
    await adb.doc(`users/${OWNER}/journal/post2`).set({ gen: 2 })
    const replay = await call(await ownerToken(), { ...A, expected: { generation: 2, counts: { fills: 0, journal: 1, shadow: 5 } } })
    expect(replay).toMatchObject({ status: 409, body: { error: 'request-replayed' } })
    expect(await count(`users/${OWNER}/journal`)).toBe(1)
  })
  it('F-M2: an open position at the broker -> 409 open-position; positions unknown without the owner statement -> 409 position-unknown', async () => {
    await seedWorld()
    const t = await ownerToken()
    expect(await resetReq(t, {}, { positions: async () => 'open' })).toMatchObject({ status: 409, body: { error: 'open-position' } })
    expect(await resetReq(t, { confirmFlat: false }, { positions: async () => 'unknown' })).toMatchObject({ status: 409, body: { error: 'position-unknown' } })
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).exists).toBe(false)
    expect((await resetReq(t, { confirmFlat: false }, { positions: async () => 'flat' })).body).toMatchObject({ ok: true })
  })
  it('F-H3 (adopted-amendment path, test switch only): with the Shadow Ledger targeted it is erased too', async () => {
    await seedWorld()
    const t = await ownerToken()
    const targets = ['fills', 'journal', 'shadow']
    const p = await call(t, { action: 'preview' }, { targets })
    const r = await call(t, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }, { targets })
    expect(r.body).toMatchObject({ ok: true, generation: 1 })
    expect(await count(`users/${OWNER}/shadow`)).toBe(0)
  })
})

describe('EMULATOR final fix pass (8706f74 re-reviews)', () => {
  it('N1: a reset whose shown targets differ from the server switch -> 409 targets-mismatch, nothing deleted', async () => {
    await seedWorld()
    const t = await ownerToken()
    const p = await preview(t)
    expect(p.body.targets).toEqual(['fills', 'journal'])
    for (const targets of [['fills', 'journal', 'shadow'], ['fills'], null]) {
      const r = await call(t, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts, targets } })
      expect(r).toMatchObject({ status: 409, body: { error: 'targets-mismatch', targets: ['fills', 'journal'] } })
    }
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).exists).toBe(false)
  })
  it('N3: resuming a failed reset re-checks positions: an open position -> 409 (the reset stays failed, writes blocked); flat -> completes', async () => {
    await seedWorld({ fills: 450 })
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    expect((await call(t, body, { faults: { throwAfterBatches: 1 } })).status).toBe(500)
    const r = await call(await ownerToken(), body, { positions: async () => 'open' })
    expect(r).toMatchObject({ status: 409, body: { error: 'open-position' } })
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().state).toBe('failed')
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 1 }))
    const r2 = await call(await ownerToken(), body, { positions: async () => 'flat' })
    expect(r2.body).toMatchObject({ ok: true, generation: 1 })
  })
  it('N2: one transaction per PAGE of creates — 200 new fills persisted with the same guarantee; timing vs one per fill', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    const mk = (base) => Array.from({ length: 200 }, (_, i) => nxt(base + i, open + 5 * 60000 + i * 1000))
    let t0 = Date.now()
    const out = await resetMod.pollFills({ importOff: false, db: adb, uid: OWNER, liveRaw: mk(20000), persistFills: fillsStore.persistFills })
    const pageMs = Date.now() - t0
    expect(out.ok).toBe(true)
    expect(out.union).toHaveLength(200)
    expect(await count(`users/${OWNER}/fills`)).toBe(200)
    // the previous design, for comparison only: one transaction per fill (same checks)
    const metaRef = adb.doc(`users/${OWNER}/meta/reset`)
    const perFill = (id, data) => adb.runTransaction(async (tx) => { await tx.get(metaRef); const ref = adb.doc(`users/${OWNER}/fills/${id}`); const c = await tx.get(ref); if (c.exists) throw Object.assign(new Error('x'), { code: 6 }); tx.create(ref, data) })
    t0 = Date.now()
    await fillsStore.persistFills(adb.collection(`users/${OWNER}/fills`), mk(30000), { nowMs: Date.now(), create: perFill })
    const fillMs = Date.now() - t0
    console.log(`N2 timing (emulator): 200 creates — one transaction per page ${pageMs} ms, one per fill ${fillMs} ms`)
    expect(await count(`users/${OWNER}/fills`)).toBe(400)
  })
})

describe('EMULATOR review rulings (2026-10-23): seal boundary, position state, owner attestation', () => {
  const pollF = (liveRaw, positions = async () => 'flat') => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, positions })
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  it('item 6/7: a verified reset is SEALING, never presented as complete (API ok:false, no audit entry, writes blocked) until sealed', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    expect(r).toMatchObject({ status: 202, body: { ok: false, state: 'sealing', generation: 1 } })
    const m = await metaNow()
    expect(m.state).toBe('sealing')
    expect(m.log || []).toHaveLength(0) // the audit entry is written only by the seal
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 1, genAt: serverTimestamp() }))
    expect((await preview(t)).body).toMatchObject({ state: 'sealing', requestId: r.body.requestId })
    expect(await resetReq(t, {}, { noSeal: true })).toMatchObject({ status: 409, body: { error: 'reset-sealing' } })
    // the same request again answers 'sealing' (idempotent), nothing deleted again
    expect((await call(t, { action: 'reset', phrase: PHRASE, requestId: r.body.requestId, expected: { generation: 0, counts: { fills: 0, journal: 0 } } }, { noSeal: true })).status).toBe(202)
    // ruling H: the owner-attested seal needs the explicit statement
    expect(await call(t, { action: 'seal', requestId: r.body.requestId })).toMatchObject({ status: 400, body: { error: 'attestation-required' } })
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 200, body: { state: 'done', sealMode: 'owner-attested-broker-unavailable' } })
    const done = await metaNow()
    expect(done).toMatchObject({ state: 'done', sealMode: 'owner-attested-broker-unavailable' })
    expect(done.log).toHaveLength(1)
    expect(done.log[0]).toMatchObject({ sealMode: 'owner-attested-broker-unavailable', positionBasis: 'owner-attested-broker-unavailable' })
    await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { gen: 1, genAt: serverTimestamp() })
  })
  it('item 7: the broker seal records every LISTED identity; a fill executed during the reset or listed late is held by time; a new fill after the seal is kept', async () => {
    await seedWorld()
    const r = await resetReq(await ownerToken(), {}, { noSeal: true })
    const cutoff = Date.parse(r.body.cutoffAt)
    const listed = [{ ...rawFill(7100, cutoff - 60000), accountId: 3 }, { ...rawFill(7101, Date.now() + 3600000), accountId: 3 }] // the 2nd: broker clock far ahead
    const sealOut = await pollF(listed)
    expect(sealOut.union).toHaveLength(0)
    const m = await metaNow()
    expect(m).toMatchObject({ state: 'done', sealMode: 'broker-listed' })
    expect(m.log[0].sealedIdentities).toBe(2)
    const sealAt = m.sealAtMs
    const open = m.sealSession.nextOpenMs
    const later = [
      ...listed, // listed again: held (identity), whatever the time
      { ...rawFill(7102, Math.floor((cutoff + sealAt) / 2)), accountId: 3 }, // executed while the reset ran (before the seal), listed late: unresolved
      { ...rawFill(7103, sealAt + 60000), accountId: 3, tradeDate: m.sealSession.tradeDate }, // ts >= sealAt, the seal session: unresolved (ruling 2)
      nxt(7101, open + 7200000), // the id re-used later with a NEW time, the next session: a new fact
      nxt(7200, open + 60000, 3), // new
      nxt(7200, open + 60000, 4), // the same id + time on another account: a second, new fact
    ]
    const out = await pollF(later)
    expect(out.union.map((f) => `${f.accountId}_${f.id}`).sort()).toEqual(['3_7101', '3_7200', '4_7200'])
    expect(out.unresolvedBefore).toEqual([]) // both after the reset START (made while it ran / after the seal)
    expect(out.unresolved.map((f) => f.id).sort()).toEqual([7102, 7103])
    expect((await adb.collection(`users/${OWNER}/fills`).get()).docs.map((d) => d.id).sort()).toEqual(['3_7101', '3_7200', '4_7200'])
  })
  it('ruling I: the reset relies on meta/brokerState (written by accountSnapshot): fresh flat needs no statement; fresh open refuses; stale needs the statement', async () => {
    await seedWorld()
    const t = await ownerToken()
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 1 }] })
    expect(await resetReq(t, { confirmFlat: false })).toMatchObject({ status: 409, body: { error: 'open-position' } })
    expect(await resetReq(t, { confirmFlat: true })).toMatchObject({ status: 409, body: { error: 'open-position' } }) // a statement never overrides the broker
    await adb.doc(`users/${OWNER}/meta/brokerState`).set({ state: 'flat', atMs: Date.now() - 10 * 60000 })
    expect(await resetReq(t, { confirmFlat: false })).toMatchObject({ status: 409, body: { error: 'position-unknown' } })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    const ok = await resetReq(t, { confirmFlat: false })
    expect(ok.body).toMatchObject({ ok: true, state: 'done' })
    expect((await metaNow()).log[0].positionBasis).toBe('broker-flat')
    // brokerState is server-only: the owner's client can neither read nor write it
    await denied(getDoc(doc(cOwner, 'users', OWNER, 'meta', 'brokerState')))
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'meta', 'brokerState'), { state: 'flat', atMs: Date.now() }))
  })
  it('ruling H: a resume re-confirms the position (statement asked again when the broker is unavailable); every basis is recorded', async () => {
    await seedWorld({ fills: 450 })
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    expect((await call(t, body, { faults: { throwAfterBatches: 1 } })).status).toBe(500)
    expect(await call(await ownerToken(), { ...body, confirmFlat: false })).toMatchObject({ status: 409, body: { error: 'position-unknown' } })
    const r2 = await call(await ownerToken(), { ...body, confirmFlat: true })
    expect(r2.body).toMatchObject({ ok: true, state: 'done' })
    const m = await metaNow()
    expect(m.positionBases).toEqual(['owner-attested-broker-unavailable', 'owner-attested-broker-unavailable'])
  })
})

describe('EMULATOR re-review LOWs (14f2b13)', () => {
  it('LOW-2: another run holding a LIVE lease answers reset-in-progress — before any position or count refusal', async () => {
    await seedWorld()
    await adb.doc(`users/${OWNER}/meta/reset`).set({ generation: 1, state: 'running', requestId: 'erase-00000000000000aa', cutoffMs: Date.now(), leaseId: 'other', leaseUntilMs: Date.now() + 60000 })
    const t = await ownerToken()
    const r = await call(t, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 1, counts: { fills: 0, journal: 0 } } }, { positions: async () => 'open' })
    expect(r).toMatchObject({ status: 409, body: { error: 'reset-in-progress' } })
  })
  it('info: a finished request is answered idempotently even if its body\'s targets no longer match; a NEW request is refused with the server targets', async () => {
    await seedWorld()
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    await call(t, body)
    const again = await call(await ownerToken(), { ...body, expected: { ...body.expected, targets: ['fills', 'journal', 'shadow'] } })
    expect(again.body).toMatchObject({ ok: true, idempotent: true })
    const fresh = await call(await ownerToken(), { ...body, requestId: newId(), expected: { generation: 1, counts: { fills: 0, journal: 0 }, targets: ['fills'] } })
    expect(fresh).toMatchObject({ status: 409, body: { error: 'targets-mismatch', targets: ['fills', 'journal'] } })
  })
})

describe('EMULATOR faf30d6 reviews: H1 stuck sealing, M1 open cycle, M2 seal safeguards, LOW-6, L3/L4', () => {
  const A = labStorageScope(OWNER)
  const pollP = (liveRaw, positions) => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, positions })
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  it('H1: sealing + the broker poll cannot seal + a FRESH device with no request id -> the reset is finished (separate seal statement)', async () => {
    await seedWorld()
    const r = await resetReq(await ownerToken(), {}, { noSeal: true })
    expect(r.status).toBe(202)
    expect((await pollP([], async () => 'unknown')).union).toEqual([]) // the poll could not seal: positions unknown
    expect(await metaNow()).toMatchObject({ state: 'sealing', sealBlocked: 'positions-unknown' })
    // a fresh device: no local tombstone, no request id — only what the server says
    const fresh = createResetClient({
      call: async (body) => call(await ownerToken(), body, { noSeal: true }),
      pollBroker: () => pollP([], async () => 'unknown'),
      readMetaDoc: async () => { const x = await getDoc(doc(cOwner, 'users', OWNER, 'meta', 'reset')); return x.exists() ? x.data() : null },
    })
    const devY = new IDBFactory(); await seedTwoHistories(devY, A)
    const res = await runErase({ mode: 'all', idb: devY, scope: A, cloud: fresh, channel: null, attestSeal: true })
    expect(res.receipt).toMatchObject({ complete: true, generation: 1, eraseId: r.body.requestId, sealMode: 'owner-attested-broker-unavailable', boundaryBasis: 'owner-statement', boundaryVerified: false })
    expect(await metaNow()).toMatchObject({ state: 'done', generation: 1 })
  })
  it('fin M2c: a broker seal waits while a position is OPEN; an attested seal is refused while the broker state is fresh (open or flat)', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await pollP([], async () => 'open')
    expect(await metaNow()).toMatchObject({ state: 'sealing', sealBlocked: 'open-position' })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 2 }] })
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 409, body: { error: 'open-position' } })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 409, body: { error: 'broker-available' } })
    await pollP([], async () => 'flat')
    expect(await metaNow()).toMatchObject({ state: 'done', sealMode: 'broker-listed', sealBlocked: null })
  })
  it('sec LOW-6: a seal that runs out of tombstone room FAILS the reset with that reason (never sealing silently)', async () => {
    await seedWorld()
    const r = await resetReq(await ownerToken(), {}, { noSeal: true })
    const f = { ...rawFill(9900, Date.now() - 1000), accountId: 3 }
    const shard = core.shardDocId(1, core.shardOf(core.tombstoneKeysFor(OWNER, f)[0]))
    await adb.doc(`users/${OWNER}/resetTombstones/${shard}`).set({ generation: 1, h: Array.from({ length: core.TOMBSTONE_MAX_PER_SHARD }, (_, i) => i.toString(16).padStart(16, '0')) })
    await pollP([f], async () => 'flat')
    expect(await metaNow()).toMatchObject({ state: 'failed', lastError: 'seal-tombstone-capacity' })
    expect(r.status).toBe(202)
  })
  it('every seal records a FLAT boundary and its basis; the poll stores nothing per stream (no cut state) and pairs post-seal fills only', async () => {
    await seedWorld()
    await resetReq(await ownerToken()) // broker seal (auto, positions read flat)
    let m = await metaNow()
    expect(m).toMatchObject({ boundaryFlat: true, boundaryBasis: 'broker-read', boundaryVerified: true })
    expect(m.log[0].boundaryBasis).toBe('broker-read')
    const sealAt = m.sealAtMs
    // orphan3 A shape: a held entry + kept fills — the poll returns only PROVEN post-seal fills and writes nothing to meta
    const live = [{ ...rawFill(8100, sealAt - 30000), contractId: 1, accountId: 3 }, { ...nxt(8101, m.sealSession.nextOpenMs + 60000), contractId: 1, action: 'Sell' }]
    const before = JSON.stringify(await metaNow())
    const out = await pollP(live, async () => 'flat')
    expect(out.union.map((f) => f.id)).toEqual([8101])
    expect(JSON.stringify(await metaNow())).toBe(before) // no cutContracts / per-stream state
    expect('openCycleContracts' in out).toBe(false)
    // an owner-statement seal records its basis too
    await wipe()
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })
    m = await metaNow()
    expect(m).toMatchObject({ boundaryFlat: true, boundaryBasis: 'owner-statement', boundaryVerified: false, sealMode: 'owner-attested-broker-unavailable' })
  })
  it('sec MEDIUM-1 (R-STRAND): positions readable but fills not listable -> the owner-attested seal is accepted (fills-unavailable)', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] }) // a fresh 'flat' (every dialog refresh)
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 409, body: { error: 'broker-available' } })
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER }) // the account poll could not list fills
    expect(await metaNow()).toMatchObject({ state: 'sealing', sealBlocked: 'fills-unavailable' })
    expect((await preview(t)).body.sealBlocked).toBe('fills-unavailable')
    const s = await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })
    expect(s).toMatchObject({ status: 200, body: { state: 'done', sealMode: 'owner-attested-fills-unavailable' } })
    expect((await metaNow()).log[0].sealMode).toBe('owner-attested-fills-unavailable')
    expect(await metaNow()).toMatchObject({ boundaryFlat: true, boundaryBasis: 'fresh-brokerState', boundaryVerified: true })
  })
  it('sec MEDIUM-1 + ruling 4: still refused while a position is OPEN; a fills failure counts only while it is the LATEST poll outcome (no time window)', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 1 }] })
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 409, body: { error: 'open-position' } })
    // a later poll that LISTED fills (positions unknown) replaces the failure: the attestation is refused again
    await resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw: [], persistFills: fillsStore.persistFills, positions: async () => 'unknown' })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 409, body: { error: 'broker-available' } })
  })
  it('sec L3 (R290-2b reversed): a stored ATTRIBUTED fill is still held when it comes back WITHOUT its account', async () => {
    await seedWorld()
    const fut = Date.now() + 3600000 // broker clock far ahead: only the identity can hold it
    await adb.doc(`users/${OWNER}/fills/3_9500`).set({ ...rawFill(9500, fut), accountId: 3 })
    await resetReq(await ownerToken())
    const out = await pollP([rawFill(9500, fut)], async () => 'flat') // the same fill, its order no longer listed
    expect(out.union).toEqual([])
  })
  it('sec L4: a LEGACY bare-id doc older than the 30-day read window is not duplicated by its attributed live copy', async () => {
    const old = Date.now() - 40 * 86400000
    await adb.doc(`users/${OWNER}/fills/9600`).set(rawFill(9600, old))
    await pollP([{ ...rawFill(9600, old), accountId: 3 }], async () => 'flat')
    expect((await adb.collection(`users/${OWNER}/fills`).get()).docs.map((d) => d.id)).toEqual(['9600'])
  })
})

// §25 DORMANT: broker import is OFF (functions/import-policy.js, frozen) — tradovate.js refuses every login and read, so
// this end-to-end path cannot run. Kept (skipped) as the regression suite to RE-ENABLE, and pass, under any future ruling
// that turns broker import on. The import-off refusal of this same path is tested below.
describe.skip('EMULATOR the real accountFills path (tradovate.fills) after a reset, Tradovate SIMULATED in-process [DORMANT: import off]', () => {
  // a synthetic Tradovate: no network — every *.tradovateapi.com request is answered here; everything else (the local
  // emulators) passes through. Synthetic credentials only, set for this test and removed after.
  const realFetch = globalThis.fetch
  let positionsMode = 'ok'
  let fillsMode = 'ok'
  let positionsList = []
  const TV = { TRADOVATE_USER: 'synthetic', TRADOVATE_PASS: 'synthetic', TRADOVATE_APP_ID: 'synthetic', TRADOVATE_APP_VERSION: '1', TRADOVATE_CID: '1', TRADOVATE_SECRET: 'synthetic', TRADOVATE_ENV: 'demo' }
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } })
  let fillsList = []
  // a broker fill as Tradovate documents it (tradeDate { year, month, day }); order 77 belongs to account 3
  const tvFill = (id, ms, action = 'Buy', td = core.naiveTradeDate(ms)) => ({ id, orderId: 77, contractId: 1, action, qty: 1, price: 5000, timestamp: new Date(ms).toISOString(), tradeDate: td ? tdObj(td) : undefined })
  const tradovate = fnRequire('./tradovate.js')
  beforeEach(() => {
    Object.assign(process.env, TV)
    positionsMode = 'ok'; fillsMode = 'ok'; positionsList = [{ accountId: 3, contractId: 1, netPos: 0 }]; fillsList = []
    tradovate._tokens.reset()
    globalThis.fetch = async (url, init) => {
      const u = String(url)
      if (!/tradovateapi\.com/.test(u)) return realFetch(url, init)
      if (u.includes('/auth/accessTokenRequest')) return json({ accessToken: 'synthetic-token', expirationTime: new Date(Date.now() + 3600000).toISOString() })
      if (u.includes('/fill/list')) return fillsMode === 'ok' ? json(fillsList) : json({ error: 'down' }, 500)
      if (u.includes('/order/list')) return json([{ id: 77, accountId: 3, contractId: 1 }])
      if (u.includes('/orderVersion/list')) return json([])
      if (u.includes('/contract/item')) return json({ name: 'MESZ6' })
      if (u.includes('/position/list')) return positionsMode === 'ok' ? json(positionsList) : json({ error: 'down' }, 500)
      return json([], 404)
    }
  })
  afterEach(() => { globalThis.fetch = realFetch; for (const k of Object.keys(TV)) delete process.env[k] })
  // this branch's server predates the version-2 per-account pairing (fix/fill-pairing, not merged here): the response is
  // labelled as that server would label it (every synthetic fill here is account 3) so the client resolvers can run
  const v2 = (a) => ({ ...a, version: 2, connected: true, roundTrips: a.roundTrips.map((x) => ({ ...x, accountId: 3, attribution: 'verified' })), openPositions: a.openPosition ? [{ ...a.openPosition, accountId: 3 }] : [], unattributedFills: [] })
  it('286a425: positions unreadable after a sealed reset -> positionsCheck "unreadable" (counts never verified); readable + matching -> "checked"', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    fillsList = [tvFill(9101, open + 60000), tvFill(9102, open + 120000, 'Sell')]
    positionsMode = 'down'
    const a = await tradovate.fills(OWNER, null)
    expect(a.reset).toMatchObject({ positionsCheck: 'unreadable', positionsChecked: false, positionMismatch: 0 })
    expect(a.roundTrips).toHaveLength(1) // drafts stay offered for the owner to confirm
    const { resolveTradeCount } = await import('../account/tradeCount.js')
    expect(resolveTradeCount({ fills: v2(a), nowMs: open + 3600000 })).toMatchObject({ status: 'unavailable' })
    positionsMode = 'ok'
    const b = await tradovate.fills(OWNER, null)
    expect(b.reset).toMatchObject({ positionsCheck: 'checked', positionMismatch: 0, withheld: 0 })
    // item C: a normal next-session day after the reset -> verified counts as usual
    // (asOf moved to the synthetic "now" in the next session, so the read is not merely stale)
    expect(resolveTradeCount({ fills: { ...v2(b), asOf: new Date(open + 3600000).toISOString() }, nowMs: open + 3600000 })).toMatchObject({ status: 'ok', count: 1, source: 'live' })
  })
  it('fills unreadable while sealing -> sealBlocked "fills-unavailable" (the attestation path); a later successful poll replaces it', async () => {
    await seedWorld()
    await resetReq(await ownerToken(), {}, { noSeal: true })
    fillsMode = 'down'
    await expect(tradovate.fills(OWNER, null)).rejects.toBeTruthy()
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data()).toMatchObject({ state: 'sealing', sealBlocked: 'fills-unavailable' })
    fillsMode = 'ok'; positionsMode = 'down'
    await tradovate.fills(OWNER, null)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data()).toMatchObject({ state: 'sealing', sealBlocked: 'positions-unknown' })
    positionsMode = 'ok'
    const sealedOut = await tradovate.fills(OWNER, null)
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data()).toMatchObject({ state: 'done', boundaryVerified: true })
    expect(sealedOut.reset).toMatchObject({ state: 'done', boundaryVerified: true })
  })
  it('the unresolved list leaves the server minimal: time, instrument, side, qty, price, trade date — no ids', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { sealAt } = await sess()
    fillsList = [tvFill(9201, sealAt + 60000)]
    positionsList = [{ accountId: 3, contractId: 1, netPos: 1 }]
    const a = await tradovate.fills(OWNER, null)
    expect(a.reset.unresolved).toEqual([{ timestamp: fillsList[0].timestamp, tradeDate: core.naiveTradeDate(sealAt + 60000), instrument: 'MESZ6', side: 'buy', qty: 1, price: 5000 }])
    expect(JSON.stringify(a.reset.unresolved)).not.toMatch(/9201|"77"|orderId|accountId/)
    expect(a.roundTrips).toEqual([])
    // seal-session trading opened a position: the broker shows it, the proven fills do not -> withheld, visible
    expect(a.reset.positionMismatch).toBe(1)
  })
  it('item D: WRONG owner statement — an overnight position open at the boundary, closed in the next session: mismatch, withheld, visible, counts never verified', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    // the owner says flat while the broker cannot be read; in truth a long is open (entry before the reset)
    expect(await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })).toMatchObject({ status: 200, body: { boundaryVerified: false } })
    const { sealAt, open } = await sess()
    const entry = tvFill(9301, sealAt - 3600000)
    // overnight: the broker shows +1, the proven fills since the reset 0
    fillsList = [entry]; positionsList = [{ accountId: 3, contractId: 1, netPos: 1 }]
    const night = await tradovate.fills(OWNER, null)
    expect(night.reset).toMatchObject({ boundaryVerified: false, boundaryBasis: 'owner-statement', positionMismatch: 1, unresolvedBeforeCount: 1, unresolvedCount: 0 })
    expect(night.openPosition).toBe(null)
    // the next session: closed at the broker; the closing fill is proven new — alone it is an orphan exit
    fillsList = [entry, tvFill(9302, open + 30 * 60000, 'Sell')]; positionsList = [{ accountId: 3, contractId: 1, netPos: 0 }]
    const next = await tradovate.fills(OWNER, null)
    expect(next.reset).toMatchObject({ positionMismatch: 1, boundaryVerified: false })
    expect(next.roundTrips).toEqual([])
    expect(next.openPosition).toBe(null) // withheld: never a phantom short
    expect(next.reset.withheld).toBeGreaterThan(0)
    const { resolveTradeCount } = await import('../account/tradeCount.js')
    const tc = resolveTradeCount({ fills: v2(next), nowMs: open + 3600000 })
    expect(tc).toMatchObject({ count: null, status: 'unavailable' })
    expect(tc.reason).toMatch(/does not match your no-open-position statement/)
  })
  it('item D: WRONG owner statement — the position closed in the SEAL session: both fills unresolved (listed), nothing paired, the seal trade date never verified', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await call(t, { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })
    const { sealAt, td } = await sess()
    fillsList = [tvFill(9401, sealAt - 3600000), tvFill(9402, sealAt + 60000, 'Sell')]
    const a = await tradovate.fills(OWNER, null)
    expect(a.roundTrips).toEqual([])
    expect(a.reset).toMatchObject({ unresolvedBeforeCount: 1, unresolvedCount: 1, positionMismatch: 0, sealSession: { tradeDate: td } })
    expect(await count(`users/${OWNER}/fills`)).toBe(0)
    const { resolveTradeCount } = await import('../account/tradeCount.js')
    expect(resolveTradeCount({ fills: v2(a), nowMs: Date.now() })).toMatchObject({ count: null, status: 'unavailable' })
  })
})

// ---- the reviewer 2026-10-23 rulings 1–7 (doc §22): the proven-new reconciliation contract, attestation without a grace
// period, account isolation. SYNTHETIC data only; Tradovate is simulated in-process where the real tradovate.fills runs.
describe('EMULATOR doc §22: proven-new reconciliation after a sealed reset', () => {
  const pollF = (liveRaw, positions = async () => 'flat') => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, positions })
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  const docIds = async () => (await adb.collection(`users/${OWNER}/fills`).get()).docs.map((d) => d.id).sort()
  it('the seal records the seal session (max of the naive date, listed fills and position rows) and boundaryVerified', async () => {
    await seedWorld()
    await resetReq(await ownerToken(), {}, { noSeal: true })
    const nowMs = Date.now()
    const naive = core.naiveTradeDate(nowMs)
    const later = new Date(Date.parse(naive + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10) // the broker labels a later session
    const listed = [{ ...rawFill(7300, nowMs - 60000), accountId: 3, tradeDate: naive }]
    await pollF(listed, async () => ({ state: 'flat', tradeDates: [tdObj(later), null, { year: 'x' }] }))
    const m = await metaNow()
    expect(m).toMatchObject({ state: 'done', boundaryBasis: 'broker-read', boundaryVerified: true, sealSession: { tradeDate: later, naiveTradeDate: naive } })
    expect(m.sealSession.nextOpenMs).toBe(core.nextSessionOpenMs(m.sealAtMs))
    expect(m.log[0]).toMatchObject({ boundaryVerified: true, sealTradeDate: later })
  })
  it('BLOCKER (ruling 2): a pre-seal fill listed AFTER the seal with ts >= sealAt in the same session is unresolved — never persisted, never paired; the next session is proven', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { sealAt, td, open } = await sess()
    const lateListed = { ...rawFill(7400, sealAt + 5 * 60000), accountId: 3, tradeDate: td } // broker clock ahead, listed late
    const out = await pollF([lateListed, nxt(7401, open + 60000)])
    expect(out.union.map((f) => f.id)).toEqual([7401])
    expect(out.unresolved.map((f) => f.id)).toEqual([7400])
    expect(out.reset).toMatchObject({ unresolvedCount: 1, quarantinedCount: 0, boundaryVerified: true, sealSession: { tradeDate: td } })
    expect(await docIds()).toEqual(['3_7401'])
    // and again on the next poll: nothing more is persisted, the late fill stays unresolved
    const again = await pollF([lateListed, nxt(7401, open + 60000)])
    expect(again.unresolved.map((f) => f.id)).toEqual([7400])
    expect(await docIds()).toEqual(['3_7401'])
  })
  it('ruling 5: an unattributed fill after the seal is QUARANTINED (not persisted); attributed on a later poll it is classified normally', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    const f = withTd(rawFill(7500, open + 60000))
    const out = await pollF([f])
    expect(out.union).toEqual([])
    expect(out.quarantined.map((x) => x.id)).toEqual([7500])
    expect(await docIds()).toEqual([])
    const out2 = await pollF([{ ...f, accountId: 3 }])
    expect(out2.union.map((x) => x.id)).toEqual([7500])
    expect(await docIds()).toEqual(['3_7500'])
  })
  it('persisted post-reset fills are RE-CLASSIFIED on every read: a stored fill that is not proven (no trade date) never reaches the pairing', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    await adb.doc(`users/${OWNER}/fills/3_7600`).set({ ...rawFill(7600, open + 60000), accountId: 3 }) // e.g. written by an older build
    const out = await pollF([])
    expect(out.union).toEqual([])
    expect(out.unresolved.map((x) => x.id)).toEqual([7600])
  })
  it('partial fills of ONE order across the session boundary: the seal-session part is unresolved, the next-session parts are proven and persisted', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open, td } = await sess()
    const order = (f) => ({ ...f, orderId: 99, qty: 1 })
    const parts = [order({ ...rawFill(7700, open - 10 * 60000), accountId: 3, tradeDate: td }), order(nxt(7701, open + 5 * 60000)), order(nxt(7702, open + 6 * 60000))]
    const out = await pollF(parts)
    expect(out.union.map((f) => f.id)).toEqual([7701, 7702])
    expect(out.unresolved.map((f) => f.id)).toEqual([7700])
    expect(await docIds()).toEqual(['3_7701', '3_7702'])
  })
  it('item D: an account APPEARING after the seal — its seal-session fills unresolved, its later-session fills proven only by the rules', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open, td, sealAt } = await sess()
    const out = await pollF([{ ...rawFill(7800, sealAt + 60000), accountId: 55, tradeDate: td }, nxt(7801, open + 60000, 55), { ...rawFill(7802, open + 120000), accountId: 55 }])
    expect(out.union.map((f) => `${f.accountId}_${f.id}`)).toEqual(['55_7801'])
    expect(out.unresolved.map((f) => f.id).sort()).toEqual([7800, 7802]) // 7802: no trade date -> not proven
    expect(await docIds()).toEqual(['55_7801'])
  })
  it('concurrent polls during the seal: exactly one seal (one audit entry, one session); both answer without error; nothing pre-seal persisted', async () => {
    await seedWorld()
    await resetReq(await ownerToken(), {}, { noSeal: true })
    const listed = [{ ...rawFill(7900, Date.now() - 60000), accountId: 3 }, { ...rawFill(7901, Date.now() - 30000), accountId: 3 }]
    const [a, b] = await Promise.all([pollF(listed), pollF(listed)])
    expect(a.ok && b.ok).toBe(true)
    const m = await metaNow()
    expect(m.state).toBe('done')
    expect(m.log).toHaveLength(1)
    expect(m.log[0].sealedIdentities).toBe(2)
    expect(await docIds()).toEqual([])
    expect([...a.union, ...b.union]).toEqual([])
  })
  it('a full day of trading in the NEXT session after the reset: every fill persisted, union complete (the pairing input is normal)', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    const day = []
    for (let i = 0; i < 6; i++) { day.push(nxt(8000 + 2 * i, open + (i + 1) * 3600000)); day.push({ ...nxt(8001 + 2 * i, open + (i + 1) * 3600000 + 600000), action: 'Sell' }) }
    const out = await pollF(day)
    expect(out.union).toHaveLength(12)
    expect(out.unresolved).toEqual([])
    expect(await count(`users/${OWNER}/fills`)).toBe(12)
  })
})

describe('EMULATOR ruling 4: the owner-attested seal — no grace period, fresh confirmation at each transition', () => {
  const pollF = (liveRaw, positions) => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, positions })
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  const sealing = async () => { await seedWorld(); const t = await ownerToken(); const r = await resetReq(t, {}, { noSeal: true }); expect(r.status).toBe(202); return { t, id: r.body.requestId } }
  const attest = (t, id, deps = {}) => call(t, { action: 'seal', requestId: id, attestBrokerUnavailableFlat: true }, deps)
  it('brokerState ABSENT -> accepted (owner-statement, boundary NOT verified, answered as such)', async () => {
    const { t, id } = await sealing()
    const s = await attest(t, id)
    expect(s).toMatchObject({ status: 200, body: { state: 'done', sealMode: 'owner-attested-broker-unavailable', boundaryBasis: 'owner-statement', boundaryVerified: false } })
    expect(await metaNow()).toMatchObject({ boundaryBasis: 'owner-statement', boundaryVerified: false })
    expect((await preview(t)).body).toMatchObject({ state: 'done', boundaryBasis: 'owner-statement', boundaryVerified: false })
  })
  it('brokerState STALE -> accepted; fresh OPEN -> refused open-position; fresh FLAT without a fills failure -> refused broker-available', async () => {
    const { t, id } = await sealing()
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 1 }] })
    expect(await attest(t, id)).toMatchObject({ status: 409, body: { error: 'open-position' } })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, id)).toMatchObject({ status: 409, body: { error: 'broker-available' } })
    await adb.doc(`users/${OWNER}/meta/brokerState`).set({ state: 'flat', atMs: Date.now() - core.BROKER_FRESH_MS - 1000 })
    expect(await attest(t, id)).toMatchObject({ status: 200, body: { state: 'done', boundaryVerified: false } })
  })
  it('fresh FLAT + the LATEST poll outcome is "fills-unavailable" -> accepted (boundary from fresh brokerState, verified), however long ago it was recorded', async () => {
    const { t, id } = await sealing()
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    await adb.doc(`users/${OWNER}/meta/reset`).update({ sealBlockedAtMs: Date.now() - 6 * 3600000 }) // no time window any more
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, id)).toMatchObject({ status: 200, body: { sealMode: 'owner-attested-fills-unavailable', boundaryBasis: 'fresh-brokerState', boundaryVerified: true } })
  })
  it('a failed poll, THEN a successful poll (fills listed, positions unknown), then attest with a fresh flat -> refused broker-available', async () => {
    const { t, id } = await sealing()
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    expect((await metaNow()).sealBlocked).toBe('fills-unavailable')
    await pollF([], async () => 'unknown') // the fills were listed: the latest outcome is now positions-unknown
    expect((await metaNow()).sealBlocked).toBe('positions-unknown')
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, id)).toMatchObject({ status: 409, body: { error: 'broker-available' } })
    expect((await metaNow()).state).toBe('sealing')
  })
  it('a failed poll then a successful broker poll SEALS it (no attestation needed); a fresh open still refuses an attestation after a fills failure', async () => {
    const { t, id } = await sealing()
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 3 }] })
    expect(await attest(t, id)).toMatchObject({ status: 409, body: { error: 'open-position' } })
    await pollF([], async () => 'flat')
    expect(await metaNow()).toMatchObject({ state: 'done', sealMode: 'broker-listed', sealBlocked: null, boundaryVerified: true })
  })
  it('every attestation needs: the explicit statement, a recent sign-in, the sealing reset’s own request id', async () => {
    const { t, id } = await sealing()
    expect(await call(t, { action: 'seal', requestId: id })).toMatchObject({ status: 400, body: { error: 'attestation-required' } })
    expect(await attest(t, id, { now: () => Date.now() + 6 * 60000 })).toMatchObject({ status: 401, body: { error: 'reauth-required' } })
    expect(await attest(t, 'erase-0000000000000bad')).toMatchObject({ status: 409, body: { error: 'seal-refused', why: 'other-request' } })
    expect((await metaNow()).state).toBe('sealing')
    expect(await attest(await ownerToken(), id)).toMatchObject({ status: 200, body: { state: 'done' } })
  })
  it('a resumed seal from ANOTHER device makes its own statement (the client sends it only when that dialog’s box is ticked)', async () => {
    const { id } = await sealing()
    const other = createResetClient({ call: async (body) => call(await ownerToken(), body, { noSeal: true }), pollBroker: () => pollF([], async () => 'unknown'), readMetaDoc: async () => { const x = await getDoc(doc(cOwner, 'users', OWNER, 'meta', 'reset')); return x.exists() ? x.data() : null } })
    const notTicked = await other.seal({ requestId: id, attest: false })
    expect(notTicked.state).toBe('sealing')
    const ticked = await other.seal({ requestId: id, attest: true })
    expect(ticked).toMatchObject({ state: 'done', boundaryVerified: false, boundaryBasis: 'owner-statement' })
  })
})

describe('EMULATOR isolation: another owner is untouched by a reset, its seal and every poll (byte-identical)', () => {
  const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x))
  async function dump(uid) {
    const out = []
    const walk = async (ref) => {
      for (const col of await ref.listCollections()) {
        for (const d of (await col.get()).docs) {
          out.push(`${d.ref.path}|${d.updateTime.seconds}.${d.updateTime.nanoseconds}|${stable(d.data())}`)
          await walk(d.ref)
        }
      }
    }
    await walk(adb.doc(`users/${uid}`))
    return out.sort()
  }
  it('a second synthetic uid with fills (overlapping ids), journal, shadow, meta/reset, brokerState and tombstones is byte-identical afterwards', async () => {
    await seedWorld()
    await seedCol(OTHER, 'fills', 4, (i) => ({ ...rawFill(1000 + i, Date.now() - 600000), accountId: 3 }), '3_')
    await adb.doc(`users/${OTHER}/meta/reset`).set({ generation: 1, state: 'done', requestId: 'erase-00000000000000ee', sealAtMs: Date.now() - 86400000, sealSession: { tradeDate: '2026-01-02', nextOpenMs: 1 } })
    await adb.doc(`users/${OTHER}/meta/brokerState`).set({ state: 'flat', atMs: Date.now() })
    await adb.doc(`users/${OTHER}/resetTombstones/g1-a`).set({ generation: 1, h: ['aaaaaaaaaaaaaaaa'] })
    const before = await dump(OTHER)
    expect(before.length).toBeGreaterThan(10)
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    const pollO = (live, positions = async () => 'flat') => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw: live, persistFills: fillsStore.persistFills, positions })
    await pollO([{ ...rawFill(1000, Date.now() - 600000), accountId: 3 }]) // seals; the same ids as the other owner's
    const { open } = await sess()
    await pollO([nxt(1001, open + 60000), nxt(1002, open + 120000)])
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    await call(await ownerToken(), { action: 'seal', requestId: r.body.requestId, attestBrokerUnavailableFlat: true })
    await resetReq(await ownerToken()) // a second reset of the owner
    expect(await dump(OTHER)).toEqual(before)
  })
})

describe('EMULATOR f33293e reviews: latest poll outcome on every path (S-LOW1), no double report (F-LOW)', () => {
  const pollF = (liveRaw, positions = async () => 'flat', FieldValue = adminFs.FieldValue) => resetMod.pollFills({ importOff: false, db: adb, FieldValue, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, positions })
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  const attest = (t, id) => call(t, { action: 'seal', requestId: id, attestBrokerUnavailableFlat: true })
  it('S-LOW1: a listing poll whose seal transaction ABORTS still replaces "fills-unavailable"; then attest with a fresh flat -> refused broker-available', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    expect((await metaNow()).sealBlocked).toBe('fills-unavailable')
    // the seal attempt throws inside its transaction (synthetic failure of the tombstone write)
    const failing = { arrayUnion: () => { throw new Error('synthetic abort') } }
    await pollF([{ ...rawFill(7950, Date.now() - 60000), accountId: 3 }], async () => 'flat', failing)
    const m = await metaNow()
    expect(m.state).toBe('sealing')
    expect(m.sealBlocked).toBe('fills-listed')
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, r.body.requestId)).toMatchObject({ status: 409, body: { error: 'broker-available' } })
  })
  it('S-LOW1: a broker seal refused because a store is not empty records that outcome', async () => {
    await seedWorld()
    await resetReq(await ownerToken(), {}, { noSeal: true })
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER })
    await adb.doc(`users/${OWNER}/journal/late`).set({ late: true })
    await pollF([])
    expect(await metaNow()).toMatchObject({ state: 'sealing', sealBlocked: 'not-empty' })
  })
  it('S-LOW1: resuming a FAILED reset clears an old "fills-unavailable"; the attestation with a fresh flat is then refused', async () => {
    await seedWorld({ fills: 450 })
    const t = await ownerToken()
    const p = await preview(t)
    const body = { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: p.body.counts } }
    expect((await call(t, body, { faults: { throwAfterBatches: 1 } })).status).toBe(500)
    await adb.doc(`users/${OWNER}/meta/reset`).update({ sealBlocked: 'fills-unavailable', sealBlockedAtMs: Date.now() }) // left over
    const r2 = await call(await ownerToken(), body, { noSeal: true })
    expect(r2.status).toBe(202)
    expect((await metaNow()).sealBlocked ?? null).toBe(null)
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(await ownerToken(), body.requestId)).toMatchObject({ status: 409, body: { error: 'broker-available' } })
  })
  it('F-LOW (dbl): a stored proven-new fill whose order rolled out of /order/list is kept, NOT also reported quarantined', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const { open } = await sess()
    const f = { ...nxt(7960, open + 60000), orderId: 55 }
    const p1 = await pollF([f])
    expect(p1.union.map((x) => x.id)).toEqual([7960])
    const p2 = await pollF([{ ...f, accountId: null }]) // the live copy lost its account
    expect(p2.union.map((x) => x.id)).toEqual([7960])
    expect(p2.quarantined).toEqual([])
    expect(p2.unresolved).toEqual([])
    expect(p2.reset).toMatchObject({ quarantinedCount: 0, unresolvedCount: 0 })
  })
})

describe('EMULATOR 04bb334 re-reviews: the before-reset split at the reset START, ordered poll outcomes', () => {
  const pollF = (liveRaw, positions = async () => 'flat', extra = {}) => resetMod.pollFills({ importOff: false, db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw, persistFills: fillsStore.persistFills, positions, ...extra })
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  const attest = (t, id) => call(t, { action: 'seal', requestId: id, attestBrokerUnavailableFlat: true })
  it('UX-N1 / fin LOW-2: the "before the reset" list ends at the reset START — cutoff-1 ms before; cutoff, while it ran and after the seal: unresolved', async () => {
    await seedWorld()
    await resetReq(await ownerToken())
    const m = await metaNow()
    const cut = m.cutoffMs, sealAt = m.sealAtMs, td = m.sealSession.tradeDate
    const f = (id, ms) => ({ ...rawFill(id, ms), accountId: 3, tradeDate: td })
    const out = await pollF([f(8101, cut - 1), f(8102, cut), f(8103, Math.floor((cut + sealAt) / 2)), f(8104, sealAt + 60000)])
    expect(out.unresolvedBefore.map((x) => x.id)).toEqual([8101])
    expect(out.unresolved.map((x) => x.id).sort()).toEqual([8102, 8103, 8104])
    expect(out.reset).toMatchObject({ unresolvedBeforeCount: 1, unresolvedCount: 3 })
    expect(await count(`users/${OWNER}/fills`)).toBe(0) // the classification is unchanged: none persisted
  })
  it('sec LOW a: a listing poll whose reset-state read FAILS after the listing still records "fills-listed"; the attestation with a fresh flat is refused', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER, startMs: Date.now() - 60000 })
    // the same Admin db, except that a plain read of meta/reset throws (synthetic outage after the broker answered)
    const metaPath = `users/${OWNER}/meta/reset`
    const wrapDoc = (d) => Object.create(d, {
      collection: { value: (n) => wrapCol(d.collection(n)) },
      ...(d.path === metaPath ? { get: { value: async () => { throw Object.assign(new Error('synthetic read failure'), { code: 14 }) } } } : {}),
    })
    const wrapCol = (c) => Object.create(c, { doc: { value: (id) => wrapDoc(c.doc(id)) } })
    const flaky = { runTransaction: (fn) => adb.runTransaction(fn), batch: () => adb.batch(), collection: (n) => wrapCol(adb.collection(n)) }
    const out = await resetMod.pollFills({ importOff: false, db: flaky, FieldValue: adminFs.FieldValue, uid: OWNER, liveRaw: [], persistFills: fillsStore.persistFills, positions: async () => 'flat' })
    expect(out).toMatchObject({ resetUnknown: true })
    expect(await metaNow()).toMatchObject({ state: 'sealing', sealBlocked: 'fills-listed' })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, r.body.requestId)).toMatchObject({ status: 409, body: { error: 'broker-available' } })
  })
  it('sec LOW c: a SLOW failing poll committing after a newer listing poll never restores "fills-unavailable" (start-time ordering)', async () => {
    await seedWorld()
    const t = await ownerToken()
    const r = await resetReq(t, {}, { noSeal: true })
    const t1 = Date.now() - 30000, t2 = Date.now() - 10000 // the failing poll started first, the listing poll later
    expect(await resetMod.noteSealPollListed({ db: adb, uid: OWNER, startMs: t2 })).toBe(true)
    expect(await resetMod.noteSealPollFailure({ db: adb, uid: OWNER, startMs: t1 })).toBe(true) // commits late: ignored
    expect(await metaNow()).toMatchObject({ sealBlocked: 'fills-listed', sealBlockedAtMs: t2 })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, r.body.requestId)).toMatchObject({ status: 409, body: { error: 'broker-available' } })
    // a NEWER failure is recorded again and the attestation is then accepted
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER, startMs: Date.now() })
    await resetMod.writeBrokerState({ importOff: false, db: adb, uid: OWNER, positions: [{ netPos: 0 }] })
    expect(await attest(t, r.body.requestId)).toMatchObject({ status: 200, body: { sealMode: 'owner-attested-fills-unavailable' } })
  })
  it('sec LOW c: a seal attempt of an OLDER poll does not overwrite a newer recorded outcome', async () => {
    await seedWorld()
    await resetReq(await ownerToken(), {}, { noSeal: true })
    const newer = Date.now()
    await resetMod.noteSealPollFailure({ db: adb, uid: OWNER, startMs: newer })
    await resetMod.sealReset({ db: adb, FieldValue: adminFs.FieldValue, uid: OWNER, mode: 'broker', brokerPositions: 'unknown', pollStartMs: newer - 5000 })
    expect(await metaNow()).toMatchObject({ sealBlocked: 'fills-unavailable', sealBlockedAtMs: newer })
  })
})


// ================================================================================================================
// §25 IMPORT-OFF + MANUAL-ONLY RESET (owner/the reviewer 2026-10-24) — the PRODUCTION policy (deps.prodPolicy: broker import off)
// ================================================================================================================
describe('EMULATOR §25 import-off: the account endpoints make no broker request and write nothing', () => {
  const realFetch = globalThis.fetch
  const TV = { TRADOVATE_USER: 'synthetic', TRADOVATE_PASS: 'synthetic', TRADOVATE_APP_ID: 'synthetic', TRADOVATE_APP_VERSION: '1', TRADOVATE_CID: '1', TRADOVATE_SECRET: 'synthetic', TRADOVATE_ENV: 'demo' }
  let broker = 0
  beforeEach(() => {
    Object.assign(process.env, TV) // even with every credential present, nothing may reach the broker
    broker = 0
    globalThis.fetch = async (url, init) => { if (/tradovateapi\.com/.test(String(url))) { broker++; throw new Error('a broker request was made') } return realFetch(url, init) }
  })
  afterEach(() => { globalThis.fetch = realFetch; for (const k of Object.keys(TV)) delete process.env[k] })
  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } })
  it('accountSnapshot and accountFills answer import-off (no auth needed), no broker request, no Firestore write — before and after a reset', async () => {
    await seedWorld()
    const tok = await ownerToken()
    for (const phase of ['before', 'after']) {
      if (phase === 'after') expect((await call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: 0, counts: (await preview(tok)).body.counts }, confirmFlat: false }, { prodPolicy: true })).body).toMatchObject({ ok: true, state: 'done', sealMode: 'import-off' })
      const fillsBefore = await count(`users/${OWNER}/fills`)
      const metaBefore = (await adb.doc(`users/${OWNER}/meta/reset`).get()).updateTime
      for (const h of [fnIndex._accountHandlers.accountSnapshotHandler, fnIndex._accountHandlers.accountFillsHandler]) {
        for (const headers of [{}, { authorization: 'Bearer ' + tok }]) {
          const r = res()
          await h({ method: 'GET', headers, query: {} }, r)
          expect(r.code).toBe(200)
          expect(r.body).toEqual({ connected: false, importOff: true, reason: 'import-off' })
        }
      }
      expect(broker).toBe(0)
      expect(await count(`users/${OWNER}/fills`)).toBe(fillsBefore)
      expect((await adb.doc(`users/${OWNER}/meta/brokerState`).get()).exists).toBe(false)
      const m = await adb.doc(`users/${OWNER}/meta/reset`).get()
      expect(m.exists ? String(m.updateTime && m.updateTime.toMillis()) : 'none').toBe(metaBefore ? String(metaBefore.toMillis()) : 'none') // no poll outcome written
    }
  })
  it('the Tradovate client itself refuses (independent guard): no login, no read, configured() false', async () => {
    const tradovate = fnRequire('./tradovate.js')
    expect(tradovate.configured()).toBe(false)
    await expect(tradovate.authenticate()).rejects.toMatchObject({ kind: 'import-off' })
    await expect(tradovate.readGet('/fill/list')).rejects.toMatchObject({ kind: 'import-off' })
    await expect(tradovate.snapshot()).rejects.toMatchObject({ kind: 'import-off' })
    await expect(tradovate.fills(OWNER, null)).rejects.toMatchObject({ kind: 'import-off' })
    expect(broker).toBe(0)
  })
  it('no deployed function binds a Tradovate secret while import is off', () => {
    expect(fnIndex._accountOptions().secrets).toEqual([])
    expect(fnIndex._resetOptions().secrets).toEqual(['COCKPIT_UID'])
  })
})

describe('EMULATOR §25 manual-only reset: one run, NOT broker-verified, backup required, explicit import boundary', () => {
  const metaNow = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
  const prodReset = async (tok, over = {}) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false, ...over }, { prodPolicy: true }) }
  it('the preview says import is off; the reset needs no position statement and is done in ONE call', async () => {
    await seedWorld()
    const tok = await ownerToken()
    expect((await call(tok, { action: 'preview' }, { prodPolicy: true })).body).toMatchObject({ importOff: true })
    const r = await prodReset(tok)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, state: 'done', generation: 1, sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false })
    const m = await metaNow()
    expect(m).toMatchObject({ state: 'done', generation: 1, sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false, positionBasis: 'import-off', importMode: 'off' })
    // the explicit future import boundary: the first 18:00 ET after completion
    expect(m.importFromAtMs).toBe(core.nextSessionOpenMs(m.sealAtMs))
    expect(r.body.importFromAt).toBe(new Date(m.importFromAtMs).toISOString())
    expect(m.backup).toMatchObject({ sha256: 'c'.repeat(64), counts: { journal: 7, shadow: 5, fills: 6 } })
    expect(m.log[m.log.length - 1]).toMatchObject({ sealMode: 'import-off', boundaryVerified: false, backup: { sha256: 'c'.repeat(64) } })
    expect(await count(`users/${OWNER}/journal`)).toBe(0)
    expect(await count(`users/${OWNER}/fills`)).toBe(0)
    expect(await count(`users/${OWNER}/shadow`)).toBe(5) // ruling A: kept
    expect(await count(`users/${OTHER}/journal`)).toBe(4) // another owner untouched
  })
  it('no backup -> refused before anything is claimed (no decline bypass); a malformed one -> 400', async () => {
    await seedWorld()
    const tok = await ownerToken()
    const r = await prodReset(tok, { backup: null })
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('backup-required')
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).exists).toBe(false)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
    for (const bad of [{ sha256: 'xyz', fingerprint: 'f'.repeat(64), counts: { fills: 6, journal: 7, shadow: 5 }, verified: true }, { sha256: 'c'.repeat(64), fingerprint: 'f'.repeat(64), counts: { fills: 6, journal: 7 }, verified: true }, { sha256: 'c'.repeat(64), fingerprint: 'f'.repeat(64), counts: { fills: 6, journal: 7, shadow: 5 }, verified: false }, { sha256: 'c'.repeat(64), counts: { fills: 6, journal: 7, shadow: 5 }, verified: true }]) {
      const b = await prodReset(tok, { backup: bad })
      expect(b.status).toBe(400)
      expect(b.body.error).toBe('bad-backup')
    }
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
  it('a backup that does not hold exactly what exists now (fewer journal entries, a missing Shadow event) -> refused, nothing deleted', async () => {
    await seedWorld()
    const tok = await ownerToken()
    for (const over of [{ journal: 6 }, { shadow: 4 }, { fills: 7 }]) {
      const r = await prodReset(tok, { backup: await liveBackup(over) })
      expect(r.status).toBe(409)
      expect(r.body).toMatchObject({ error: 'backup-mismatch', stores: Object.keys(over) })
    }
    expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).exists).toBe(false)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
  it('an interrupted reset resumes only with a backup of what is LEFT; the original backup no longer matches', async () => {
    await seedWorld({ fills: 900 }) // several delete batches
    const tok = await ownerToken()
    const p = await preview(tok)
    const id = newId()
    const first = await call(tok, { action: 'reset', phrase: PHRASE, requestId: id, expected: { generation: 0, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true, faults: { throwAfterBatches: 1 } })
    expect(first.body.state).toBe('failed')
    const stale = { sha256: 'c'.repeat(64), fingerprint: 'f'.repeat(64), counts: { fills: 900, journal: 7, shadow: 5 }, verified: true }
    const again = await call(tok, { action: 'reset', phrase: PHRASE, requestId: id, expected: { generation: 1, counts: p.body.counts }, confirmFlat: false, backup: stale }, { prodPolicy: true })
    expect(again.body).toMatchObject({ error: 'backup-mismatch' })
    const done = await call(tok, { action: 'reset', phrase: PHRASE, requestId: id, expected: { generation: 1, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true })
    expect(done.body).toMatchObject({ ok: true, state: 'done', sealMode: 'import-off' })
    const m = await metaNow()
    expect(m.backups.length).toBe(2) // the original and the resume's backup, both recorded
  })
  it('multiple resets: generation advances, each has its own boundary and backup; an old request id replayed is refused; the same id is idempotent without a new backup', async () => {
    await seedWorld()
    const tok = await ownerToken()
    const r1 = await prodReset(tok)
    expect(r1.body).toMatchObject({ generation: 1, state: 'done' })
    const again = await call(tok, { action: 'reset', phrase: PHRASE, requestId: r1.body.requestId, expected: { generation: 0, counts: { fills: 6, journal: 7 } }, backup: null }, { prodPolicy: true })
    expect(again.body).toMatchObject({ ok: true, state: 'done', idempotent: true }) // deletes nothing: no backup needed
    // new records under generation 1 (a manual entry), then a second reset
    await setDoc(doc(cOwner, 'users', OWNER, 'journal', 'manual-1'), { schemaVersion: 1, ts: new Date().toISOString(), source: 'manual', gen: 1, genAt: serverTimestamp() })
    const r2 = await prodReset(tok)
    expect(r2.body).toMatchObject({ generation: 2, state: 'done', sealMode: 'import-off' })
    const m = await metaNow()
    expect(m.generation).toBe(2)
    expect(m.log.filter((e) => e.sealMode === 'import-off').length).toBe(2)
    expect(m.backup.counts.journal).toBe(1)
    const replay = await call(tok, { action: 'reset', phrase: PHRASE, requestId: r1.body.requestId, expected: { generation: 2, counts: { fills: 0, journal: 0 } } }, { prodPolicy: true })
    expect(replay.body.error).toBe('request-replayed')
  })
})

describe('EMULATOR §25 fin MEDIUM: the backup is tied to the CONTENT (server fingerprint), not only the counts', () => {
  const prodReset = async (tok, backup) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false, backup }, { prodPolicy: true }) }
  it('an edit, a delete+add, or a changed fill after backup-begin (counts unchanged) -> backup-stale, nothing deleted; a fresh backup goes through', async () => {
    await seedWorld()
    const tok = await ownerToken()
    for (const change of [
      async () => adb.doc(`users/${OWNER}/journal/d0`).update({ outcome: 'edited' }),
      async () => { await adb.doc(`users/${OWNER}/journal/d1`).delete(); await adb.doc(`users/${OWNER}/journal/new1`).set({ synthetic: true }) },
      async () => adb.doc(`users/${OWNER}/fills/f0`).update({ qty: 2 }), // a saved fill changed
    ]) {
      const b = await liveBackup()
      await change()
      const r = await prodReset(tok, b)
      expect(r.status).toBe(409)
      expect(r.body.error).toBe('backup-stale')
      expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).exists).toBe(false)
      expect(await count(`users/${OWNER}/journal`)).toBe(7)
    }
    // a rewrite with IDENTICAL content is no change (Firestore keeps its update time): the backup still matches exactly
    const same = await liveBackup()
    await adb.doc(`users/${OWNER}/journal/d3`).set({ synthetic: true, i: 3 })
    expect((await prodReset(tok, same)).body).toMatchObject({ ok: true, state: 'done' })
  })
  it('backup-begin needs the owner; it returns a fingerprint and the counts only (no content)', async () => {
    await seedWorld()
    expect((await call(await otherToken(), { action: 'backup-begin' })).status).toBe(403)
    const r = await call(await ownerToken(), { action: 'backup-begin' })
    expect(Object.keys(r.body).sort()).toEqual(['counts', 'fingerprint', 'targets'])
    expect(r.body.fingerprint).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('EMULATOR §25 release check: CLIENT writes racing the reset claim never erase an unbacked record', () => {
  // the handler's db with test hooks on the FIRST transaction (the claim): beforeClaim runs after every pre-claim check
  // (counts, backup counts, tombstone capacity — the fingerprint is checked only inside the claim) and before the claim;
  // inClaim runs once after the claim's inClaimAfter-th read (1 meta, 3 store counts, then one fingerprint read per target)
  function hookedDb({ beforeClaim, inClaimAfter, inClaim }) {
    let n = 0
    return new Proxy(adb, {
      get(t, k) {
        if (k === 'runTransaction') {
          return async (fn, o) => {
            const first = n++ === 0
            if (first && beforeClaim) await beforeClaim()
            let fired = false
            return t.runTransaction(async (tx) => {
              if (!first || !inClaim || fired) return fn(tx)
              let reads = 0
              const htx = new Proxy(tx, { get(tt, kk) {
                if (kk !== 'get') { const v = tt[kk]; return typeof v === 'function' ? v.bind(tt) : v }
                return async (...a) => { const out = await tt.get(...a); if (++reads === inClaimAfter && !fired) { fired = true; await inClaim() } return out }
              } })
              return fn(htx)
            }, o)
          }
        }
        const v = t[k]
        return typeof v === 'function' ? v.bind(t) : v
      },
    })
  }
  const entry = (over = {}) => ({ schemaVersion: 1, ts: new Date().toISOString(), source: 'manual', ...over })
  const metaExists = async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).exists
  const prodReset = async (tok, deps = {}) => {
    const p = await preview(tok)
    const backup = await liveBackup()
    return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false, backup }, { prodPolicy: true, ...deps })
  }
  const settle = (p) => p.then(() => 'ok', (e) => (e && e.code) || 'error')

  it('a client INSERT after the pre-claim checks, before the claim -> the claim refuses (backup-mismatch); nothing claimed or deleted', async () => {
    await seedWorld()
    const tok = await ownerToken()
    const r = await prodReset(tok, { db: hookedDb({ beforeClaim: () => addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry()) }) })
    expect(r.status).toBe(409)
    expect(r.body).toMatchObject({ error: 'backup-mismatch', stores: ['journal'] })
    expect(await metaExists()).toBe(false)
    expect(await count(`users/${OWNER}/journal`)).toBe(8)
    expect(await count(`users/${OWNER}/fills`)).toBe(6)
  })
  it('a client EDIT (counts unchanged) in the same window -> the claim refuses (backup-stale); nothing claimed or deleted', async () => {
    await seedWorld()
    const tok = await ownerToken()
    const r = await prodReset(tok, { db: hookedDb({ beforeClaim: () => updateDoc(doc(cOwner, 'users', OWNER, 'journal', 'd0'), { outcome: 'edited-in-window' }) }) })
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('backup-stale')
    expect(await metaExists()).toBe(false)
    expect(await count(`users/${OWNER}/journal`)).toBe(7)
  })
  it('a client INSERT inside the claim transaction (after its meta read, before its counts) -> refused; nothing deleted', async () => {
    await seedWorld()
    const tok = await ownerToken()
    let w = null
    const r = await prodReset(tok, { db: hookedDb({ inClaimAfter: 1, inClaim: async () => { w = await settle(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry())) } }) })
    expect(w).toBe('ok')
    expect(r.status).toBe(409)
    expect(['backup-mismatch', 'backup-stale']).toContain(r.body.error)
    expect(await metaExists()).toBe(false)
    expect(await count(`users/${OWNER}/journal`)).toBe(8)
  })
  it('a client INSERT racing the claim\'s commit (after its last read) -> either the write is denied and the reset completes, or the claim is refused and nothing is deleted; never an erased record without a backup', async () => {
    await seedWorld()
    const tok = await ownerToken()
    let racing = null
    const r = await prodReset(tok, { db: hookedDb({ inClaimAfter: 1 + 3 + 2, inClaim: () => { racing = settle(setDoc(doc(cOwner, 'users', OWNER, 'journal', 'raced-1'), entry())) } }) })
    const w = await racing
    const raced = (await adb.doc(`users/${OWNER}/journal/raced-1`).get()).exists
    if (w === 'ok') {
      // the write committed first: the claim must have seen it and refused, keeping everything
      expect(r.status).toBe(409)
      expect(await metaExists()).toBe(false)
      expect(raced).toBe(true)
      expect(await count(`users/${OWNER}/journal`)).toBe(8)
    } else {
      // the claim committed first: the write is refused by the rules (state 'running'), the reset completes
      expect(w).toBe('permission-denied')
      expect(r.body).toMatchObject({ ok: true, state: 'done' })
      expect(raced).toBe(false)
      expect(await count(`users/${OWNER}/journal`)).toBe(0)
    }
  })
  it('while the reset is running (between delete batches) every client journal write is denied — no generation, gen 0 or the next generation', async () => {
    await seedWorld({ fills: 900 }) // several delete batches
    const tok = await ownerToken()
    const outcomes = []
    let once = false
    const afterBatch = async () => {
      if (once) return
      once = true
      expect((await adb.doc(`users/${OWNER}/meta/reset`).get()).data().state).toBe('running')
      outcomes.push(await settle(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry())))
      outcomes.push(await settle(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry({ gen: 0 }))))
      outcomes.push(await settle(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry({ gen: 1, genAt: serverTimestamp() }))))
      outcomes.push(await settle(updateDoc(doc(cOwner, 'users', OWNER, 'journal', 'd0'), { outcome: 'x', gen: 1, genAt: serverTimestamp() })))
    }
    const r = await prodReset(tok, { faults: { afterBatch } })
    expect(outcomes).toEqual(['permission-denied', 'permission-denied', 'permission-denied', 'permission-denied'])
    expect(r.body).toMatchObject({ ok: true, state: 'done', sealMode: 'import-off' })
    expect(await count(`users/${OWNER}/journal`)).toBe(0)
    expect(await count(`users/${OWNER}/fills`)).toBe(0)
  })
})

describe('EMULATOR §25 rules: broker drafts, client fills and CSV entries after a reset are denied; manual journaling works', () => {
  const prodReset = async (tok) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true }) }
  const entry = (over = {}) => ({ schemaVersion: 1, ts: new Date().toISOString(), source: 'manual', ...over })
  it('BEFORE any reset: CSV sync and manual entries work; a broker draft is denied; a client fill is denied', async () => {
    await setDoc(doc(cOwner, 'users', OWNER, 'journal', 'csv-' + 'a'.repeat(40)), entry({ source: 'csv-sync' }))
    await addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry())
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry({ source: 'tradovate-roundtrip', importedFillIds: [1, 2] })))
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'fills', '901'), rawFill(901, Date.now())))
  })
  it('AFTER a reset: manual entries of the current generation work; CSV ids, broker drafts, stale generations and client fills are denied', async () => {
    await seedWorld()
    const tok = await ownerToken()
    expect((await prodReset(tok)).body.state).toBe('done')
    const g = { gen: 1, genAt: serverTimestamp() }
    const ok = await addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry(g)) // manual journaling (logTrade)
    await updateDoc(ok, { outcomeRecorded: true, ...g }) // recording an outcome
    // a historical Performance CSV / restored device state / stale tab: the deterministic CSV id is never created again
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'journal', 'csv-' + 'b'.repeat(40)), entry({ source: 'csv-sync', ...g })))
    // a cached broker draft (fetched before the reset, or by any tab): never written
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry({ source: 'tradovate-roundtrip', importedFillIds: [5], ...g })))
    // an update can never turn an entry into a broker draft
    await denied(updateDoc(ok, { source: 'tradovate-roundtrip', ...g }))
    // a stale build: no generation, an old generation, no genAt
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry()))
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry({ gen: 0, genAt: serverTimestamp() })))
    await denied(addDoc(collection(cOwner, 'users', OWNER, 'journal'), entry({ gen: 1 })))
    // clients never create fills
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'fills', '902'), { ...rawFill(902, Date.now()), ...g }))
    // the per-entry delete still works; another owner's records are never reachable
    await deleteDoc(ok)
    await denied(addDoc(collection(cOwner, 'users', OTHER, 'journal'), entry(g)))
  })
  it('the browser flow (import off): one run, receipt NOT broker-verified with the backup and the import boundary; no broker call; no backup -> refused by the client', async () => {
    const A = labStorageScope(OWNER)
    await seedWorld()
    const devX = new IDBFactory(); await seedTwoHistories(devX, A)
    const cloud = createResetClient({
      call: async (body) => call(await ownerToken(), body, { prodPolicy: true }),
      pollBroker: async () => { throw new Error('the broker must never be polled while import is off') },
      refreshBroker: async () => { throw new Error('the broker must never be read while import is off') },
      reauthenticate: async () => {},
      readMetaDoc: async () => { const s = await getDoc(doc(cOwner, 'users', OWNER, 'meta', 'reset')); return s.exists() ? s.data() : null },
    })
    const res = await runErase({ mode: 'all', idb: devX, scope: A, cloud, channel: null })
    expect(res.ok).toBe(true)
    expect(res.receipt).toMatchObject({ complete: true, generation: 1, sealMode: 'import-off', positionBasis: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false, backup: { sha256: 'c'.repeat(64), counts: { journal: 7, shadow: 5, fills: 6 } } })
    expect(res.receipt.importFromAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/)
    const noBackup = await realRunErase({ mode: 'all', idb: new IDBFactory(), scope: A, cloud, channel: null })
    expect(noBackup).toMatchObject({ ok: false, reason: 'backup-required' }) // the client refuses too, before calling
  })
})

describe('EMULATOR Journal & Performance: a MANUAL TRADE record (the real shape) under the rules', () => {
  const prodReset = async (tok) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true }) }
  const NOWMS = Date.now()
  const et = (ms) => { const w = etWall(ms); return w }
  const manual = (over = {}) => {
    const en = et(NOWMS - 3 * 3600000), ex = et(NOWMS - 2 * 3600000)
    const v = validateManualTrade(emptyManualForm({ ruleAdherence: true, instrument: 'MES', direction: 'long', qty: '1', entryDate: en.date, entryTime: en.time, exitDate: ex.date, exitTime: ex.time, entryAvg: '6000', exitAvg: '6004', stop: '5998', fees: '1.24', ...over }), { now: NOWMS })
    if (!v.ok) throw new Error(JSON.stringify(v.errors))
    return JSON.parse(JSON.stringify(manualTradeDoc(v.value)))
  }
  const stamp = { createdAt: serverTimestamp(), updatedAt: serverTimestamp(), outcomeAt: serverTimestamp() }
  it('before any reset: created and edited (transaction) with no generation', async () => {
    const ref = await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { ...manual(), ...stamp })
    await runTransaction(cOwner, async (tx) => { const s = await tx.get(ref); expect(s.data().source).toBe('manual-entry'); tx.update(ref, { ...manual({ exitAvg: '6006' }), outcomeAt: serverTimestamp(), updatedAt: serverTimestamp() }) })
    expect((await getDoc(ref)).data().outcome).toMatchObject({ resultR: 3, pnl: 28.76, pnlBasis: 'net' })
  })
  it('after a reset: created and edited with the current generation; refused without it, with an import field, or under a csv- id', async () => {
    await seedWorld()
    expect((await prodReset(await ownerToken())).body.state).toBe('done')
    const g = { gen: 1, genAt: serverTimestamp() }
    const j = collection(cOwner, 'users', OWNER, 'journal')
    const ref = await addDoc(j, { ...manual(), ...stamp, ...g })
    await runTransaction(cOwner, async (tx) => { await tx.get(ref); tx.update(ref, { ...manual({ exitAvg: '6002' }), outcomeAt: serverTimestamp(), updatedAt: serverTimestamp(), ...g }) })
    expect((await getDoc(ref)).data().outcome).toMatchObject({ resultR: 1, pnl: 8.76 })
    await denied(addDoc(j, { ...manual(), ...stamp })) // a build that does not know the generation
    await denied(updateDoc(ref, { ...manual({ exitAvg: '6010' }), updatedAt: serverTimestamp() })) // an edit without proving the generation
    await denied(addDoc(j, { ...manual(), ...stamp, ...g, csvSource: { fingerprint: 'x' } })) // import-shaped after a reset
    await denied(updateDoc(ref, { importedFillIds: [1], ...g })) // an edit can never add import fields after a reset
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'journal', 'csv-' + 'c'.repeat(40)), { ...manual(), ...stamp, ...g })) // the CSV id space stays closed
    await deleteDoc(ref) // the per-entry delete
    expect(await count(`users/${OWNER}/journal`)).toBe(0)
  })
})

describe('EMULATOR immutable provenance: compatibility with existing production record shapes (SYNTHETIC fixtures)', () => {
  const prodReset = async (tok) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true }) }
  const T = '2026-10-14T15:00:00.000Z'
  const outcome = { resultR: 1, pnl: 45, ruleAdherence: true, notes: '', tags: [], rSource: 'manual' }
  // the shapes production builds have written (0c40fdd and earlier) plus the new manual trade
  const SHAPES = {
    legacy: { schemaVersion: 1, ts: T, inputsSnapshot: { instrument: 'MES' }, grade: 'A', strategy: 'ORB-continuation', goNoGo: 'GO', outcome, outcomeRecorded: true },
    snapshot: { schemaVersion: 2, ts: T, inputsSnapshot: { provenanceVersion: 3, tradeDate: '2026-10-14', instrument: 'MES' }, grade: '', outcome: { resultR: 0, pnl: 0 }, outcomeRecorded: false },
    roundtrip: { schemaVersion: 2, ts: T, source: 'tradovate-roundtrip', importedTripKey: '3570918:901:904', importedFillIds: [901, 904], accountId: 11, attribution: 'order-join', instrument: 'MESZ6', direction: 'long', outcome, outcomeRecorded: true },
    roundtripLegacy: { schemaVersion: 2, ts: T, source: 'tradovate-roundtrip', importedTripKey: '3570918:911:912', importedFillIds: [911, 912], instrument: 'contract#3570918', outcome, outcomeRecorded: true },
    fill: { ts: T, source: 'tradovate-fill', importedFillId: 921, outcome: { resultR: 0, pnl: 0 }, outcomeRecorded: false },
    csv: { schemaVersion: 2, ts: T, source: 'tradovate-csv', importedTripKey: 'csv:1:2', importedFillIds: [1, 2], accountLabel: 'Eval 2', csvSource: { fingerprint: 'f'.repeat(64), sources: [] }, roundTrip: { grossPnl: 50 }, outcome: { resultR: null, pnl: null }, outcomeRecorded: false },
    manual: { schemaVersion: 2, ts: T, source: 'manual-entry', manualVersion: 1, tradeDate: '2026-10-14', instrument: 'MES', instrumentRoot: 'MES', direction: 'long', manual: { qty: 1 }, outcome, outcomeRecorded: true },
  }
  const ID = { csv: 'csv-' + 'd'.repeat(40) }
  async function seedShapes() {
    for (const [k, d] of Object.entries(SHAPES)) await adb.doc(`users/${OWNER}/journal/${ID[k] || k}`).set({ ...d, createdAt: adminFs.Timestamp.fromMillis(Date.parse(T)) })
  }
  const ref = (k) => doc(cOwner, 'users', OWNER, 'journal', ID[k] || k)
  it('no reset (production today): every shape reads; the production build’s outcome writes and this build’s work; provenance never changes', async () => {
    await seedShapes()
    for (const k of Object.keys(SHAPES)) {
      expect((await getDoc(ref(k))).exists()).toBe(true)
      // 0c40fdd recordOutcome (no transaction, no gen) and the transactional form (this build, gen absent before a reset)
      await updateDoc(ref(k), { outcome: { ...outcome, notes: 'old build' }, outcomeRecorded: true, outcomeAt: serverTimestamp() })
      await runTransaction(cOwner, async (tx) => { await tx.get(ref(k)); tx.update(ref(k), { outcome: { ...outcome, notes: 'new build' }, outcomeRecorded: true, outcomeAt: serverTimestamp() }) })
      // provenance is fixed: re-labelling, re-attributing, adding or removing identities, rewriting createdAt — all refused
      await denied(updateDoc(ref(k), { source: k === 'manual' ? 'tradovate-csv' : 'manual-entry' }))
      await denied(updateDoc(ref(k), { accountId: 99, attribution: 'fill' }))
      await denied(updateDoc(ref(k), { createdAt: serverTimestamp() }))
      await denied(updateDoc(ref(k), { accountLabel: 'relabelled' }))
    }
    await denied(updateDoc(ref('roundtrip'), { importedFillIds: [901] }))
    await denied(updateDoc(ref('roundtrip'), { source: deleteField() }))
    await denied(updateDoc(ref('csv'), { csvSource: { fingerprint: '0'.repeat(64) } }))
    await denied(updateDoc(ref('legacy'), { importedTripKey: 'x' })) // a hand-logged record can never become an imported one
    await denied(updateDoc(ref('manual'), { manualVersion: 2 }))
    await denied(setDoc(ref('fill'), { source: 'manual-entry' }, { merge: true }))
    await denied(setDoc(ref('snapshot'), { schemaVersion: 2, ts: T, outcome })) // a full overwrite drops createdAt: refused
    // the manual trade's own edit (trade figures, setup, outcome) is allowed — its provenance is untouched
    await updateDoc(ref('manual'), { instrument: 'ES', instrumentRoot: 'ES', setupTag: 'orb', manual: { qty: 2 }, outcome, updatedAt: serverTimestamp() })
    for (const k of Object.keys(SHAPES)) await deleteDoc(ref(k)) // the per-entry delete still works
  })
  it('after a reset: records of the new generation keep the same immutable provenance', async () => {
    await seedWorld()
    expect((await prodReset(await ownerToken())).body.state).toBe('done')
    const g = { gen: 1, genAt: serverTimestamp() }
    const m = await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { ...SHAPES.manual, createdAt: serverTimestamp(), ...g })
    const s = await addDoc(collection(cOwner, 'users', OWNER, 'journal'), { ...SHAPES.snapshot, createdAt: serverTimestamp(), ...g })
    await updateDoc(s, { outcome, outcomeRecorded: true, ...g })
    await updateDoc(m, { setupTag: 'vwap', outcome, ...g })
    await denied(updateDoc(s, { source: 'manual-entry', ...g }))
    await denied(updateDoc(m, { source: 'tradovate-roundtrip', ...g }))
    await denied(updateDoc(m, { attribution: 'order-join', accountId: 3, ...g }))
  })
})

describe('EMULATOR Session Management: users/{uid}/sessions/{tradeDate} under the rules (the real store code)', () => {
  const prodReset = async (tok) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true }) }
  const D = '2026-10-20'
  const decl = (over = {}) => { const v = validateDeclaration({ ...emptyDeclarationForm(), trades: '3', losses: '1', gross: '125.50', fees: '7.44', confirmAll: true, ...over }); if (!v.ok) throw new Error(JSON.stringify(v.errors)); return v.value }
  const plan = validatePlan({ note: 'synthetic plan: two setups only', instrument: 'MES', balance: '50000' }).value
  const csv = csvEvidenceOf({ trades: 3, losersGross: 1, provisional: 0, accounts: 1, grossCents: 12550, winnersGross: 2, feesEntered: 1 })
  const journal = { records: 2, withOutcome: 2, pending: 0, losses: 1, netCents: 4000, netComplete: true, byProvenance: { user: 2, broker: 0, unverified: 0 } }
  // the reset generation is module state (erase/writeGen.js): earlier suites' erase watches may have set it
  beforeEach(() => setWriteGen(null))
  afterEach(() => setWriteGen(null))
  it('before any reset: plan, confirm, reopen, re-confirm; stale edits refused; read back exactly', async () => {
    const st = sessionStoreFor(cOwner)
    const step = (name, p) => p.catch((e) => { throw new Error(`${name}: ${e.code || e.message}`) })
    await step('plan', st.saveSessionPlan(OWNER, D, plan))
    await step('confirm', st.confirmSession(OWNER, D, { value: decl(), csvEvidence: csv, journal, discrepancies: [{ key: 'journal-trades', kind: 'missing', text: 'x' }, { key: 'csv-trades', kind: 'consistent', text: 'y' }] }, 0))
    let s = (await getDoc(doc(cOwner, 'users', OWNER, 'sessions', D))).data()
    expect(s).toMatchObject({ tradeDate: D, source: 'session-declaration', sessionVersion: 1, plan: { note: plan.note, instrument: 'MES', balanceCents: 5000000 } })
    expect(s.declaration).toMatchObject({ status: 'complete', trades: 3, losses: 1, grossCents: 12550, feesCents: 744, netCents: 11806, netDerived: true, basis: 'manual', revision: 1 })
    expect(s.declaration.confirmedAt.toDate()).toBeInstanceOf(Date)
    expect(s.csvEvidence).toMatchObject({ trades: 3, losersMin: 1, grossCents: 12550 })
    expect(s.discrepancies).toBe('journal-trades:missing') // 'consistent' is not stored
    await expect(st.confirmSession(OWNER, D, { value: decl({ trades: '4' }) }, 0)).rejects.toMatchObject({ code: 'stale-session' })
    await step('reopen', st.reopenSession(OWNER, D, 1))
    s = (await getDoc(doc(cOwner, 'users', OWNER, 'sessions', D))).data()
    expect(s.declaration).toMatchObject({ status: 'reopened', trades: 3, revision: 2 })
    await step('reconfirm', st.confirmSession(OWNER, D, { value: decl({ trades: '4', losses: '2' }) }, 2))
    s = (await getDoc(doc(cOwner, 'users', OWNER, 'sessions', D))).data()
    expect(s.declaration).toMatchObject({ status: 'complete', trades: 4, losses: 2, revision: 3 })
    expect(s.plan.note).toBe(plan.note) // a confirmation never drops the plan
    // a session with no trades
    await step('zero', st.confirmSession(OWNER, '2026-10-21', { value: decl({ trades: '0', losses: '0', gross: '', fees: '' }) }, 0))
    expect((await getDoc(doc(cOwner, 'users', OWNER, 'sessions', '2026-10-21'))).data().declaration).toMatchObject({ trades: 0, losses: 0, grossCents: null, netCents: null })
  })
  it('owner-only, no delete, fixed identity, shape-checked', async () => {
    const st = sessionStoreFor(cOwner)
    await st.confirmSession(OWNER, D, { value: decl() }, 0)
    const ref = doc(cOwner, 'users', OWNER, 'sessions', D)
    await denied(getDoc(doc(cOther, 'users', OWNER, 'sessions', D)))
    await denied(sessionStoreFor(cOther).confirmSession(OWNER, '2026-10-22', { value: decl() }, 0))
    await denied(deleteDoc(ref))
    const now = { updatedAt: serverTimestamp() }
    await denied(updateDoc(ref, { tradeDate: '2026-10-19', ...now })) // identity fixed
    await denied(updateDoc(ref, { createdAt: serverTimestamp(), ...now }))
    await denied(updateDoc(ref, { source: 'manual-entry', ...now }))
    await denied(updateDoc(ref, { extra: 1, ...now })) // unknown field
    await denied(updateDoc(ref, { 'declaration.losses': 5, ...now })) // more losses than trades
    await denied(updateDoc(ref, { 'declaration.netCents': 1.5, ...now })) // money in whole cents
    await denied(updateDoc(ref, { 'declaration.fromCsv': ['losses'], ...now })) // only trades / gross can come from a CSV
    await denied(updateDoc(ref, { 'declaration.status': 'auto', ...now }))
    await denied(updateDoc(ref, { 'plan': { note: 'x'.repeat(501) }, ...now }))
    await denied(updateDoc(ref, { 'declaration.trades': 2 })) // updatedAt must be this write's time
    await expect(sessionStoreFor(cOwner).confirmSession(OWNER, 'not-a-date', { value: decl() }, 0)).rejects.toMatchObject({ code: 'bad-date' }) // refused before any write
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'sessions', '2026-1-2'), { tradeDate: '2026-1-2', source: 'session-declaration', sessionVersion: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    // a hand-made edit cannot bypass the confirmation: it must carry this write's confirm time AND a newer revision
    await denied(updateDoc(ref, { 'declaration.trades': 5, ...now }))
    await denied(updateDoc(ref, { 'declaration.trades': 5, 'declaration.confirmedAt': serverTimestamp(), ...now })) // same revision
    await denied(updateDoc(ref, { 'declaration.revision': 0, ...now })) // a revision never moves back
    await denied(updateDoc(ref, { 'declaration.trades': 5, 'declaration.revision': 2, 'declaration.confirmedAt': new Date('2026-01-01T00:00:00Z'), ...now })) // forged time
    await denied(updateDoc(ref, { declaration: null, ...now })) // a declaration is never removed
    await sessionStoreFor(cOwner).saveSessionPlan(OWNER, D, plan)
    await denied(updateDoc(ref, { plan: null, ...now })) // a saved plan is replaced, never cleared
    await updateDoc(ref, { 'declaration.trades': 5, 'declaration.revision': 2, 'declaration.confirmedAt': serverTimestamp(), ...now }) // a well-formed confirmation passes
    await denied(updateDoc(ref, { plan: { note: 'x', instrument: null, balanceCents: null, savedAt: new Date('2026-01-01T00:00:00Z') }, ...now })) // forged plan time
    // the stored evidence and discrepancies are typed, from closed sets
    await denied(updateDoc(ref, { csvEvidence: { trades: 'abc' }, ...now }))
    await denied(updateDoc(ref, { csvEvidence: { trades: 2, junk: 'x'.repeat(1000) }, ...now }))
    await denied(updateDoc(ref, { journalAtConfirm: { records: 2, netComplete: 'yes' }, ...now }))
    await denied(updateDoc(ref, { discrepancies: 'journal-trades:missing,anything:goes', ...now }))
    await denied(updateDoc(ref, { discrepancies: ['journal-trades:missing'], ...now }))
    await updateDoc(ref, { csvEvidence: { trades: 2, losersMin: 1, grossCents: -300, feesEntered: true }, discrepancies: 'csv-trades:conflict,journal-net:unverified', ...now })
  })
  it('after a reset: a write must carry the current generation; the reset itself leaves sessions in place (HOLD release gap)', async () => {
    await seedWorld()
    await sessionStoreFor(cOwner).confirmSession(OWNER, D, { value: decl() }, 0)
    expect((await prodReset(await ownerToken())).body.state).toBe('done')
    expect(await count(`users/${OWNER}/sessions`)).toBe(1) // not a reset target today: the reset release must add it
    await denied(sessionStoreFor(cOwner).saveSessionPlan(OWNER, '2026-10-23', plan)) // an old build (no generation)
    await denied(sessionStoreFor(cOwner).reopenSession(OWNER, D, 1))
    setWriteGen(1)
    await sessionStoreFor(cOwner).saveSessionPlan(OWNER, '2026-10-23', plan)
    await sessionStoreFor(cOwner).reopenSession(OWNER, D, 1)
    const s = (await getDoc(doc(cOwner, 'users', OWNER, 'sessions', D))).data()
    expect(s).toMatchObject({ gen: 1, declaration: { status: 'reopened' } })
  })
})

describe('EMULATOR V1.1 CSV trade confirmation: confirm in place under the rules (the real writer code)', () => {
  const ID = 'csv-' + 'e'.repeat(40)
  const FP = 'a'.repeat(64)
  const T = '2026-10-28T14:05:00.000Z'
  // the shape csvJournalDoc writes (synthetic values)
  const csvDoc = () => ({
    schemaVersion: 2, ts: T, source: 'tradovate-csv', importedTripKey: 'Eval-1|MESZ6|1|2', importedFillIds: ['1', '2'], accountId: null, attribution: 'csv-label',
    accountLabel: 'Eval-1', instrument: 'MESZ6', direction: 'long', setupTag: '', strategy: 'round-trip: MESZ6', grade: 'none', goNoGo: '', sizeSuggestion: { stopPts: null, contracts: 2 },
    roundTrip: { entryAvg: 5000.25, exitAvg: 5002.75, grossPnl: 25, commission: null, stopPrice: null, stopMoved: false, stopInferred: false, proposedR: null, qty: 2, maxPosition: 2, entryTs: '2026-10-28T14:00:00.000Z', exitTs: T, openingFills: [], closingFills: [], reversalIn: false, reversalOut: false },
    reason: '', outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null }, outcomeRecorded: false,
    csvSource: { syncId: ID, fingerprint: FP, historyId: 'h1', accountLabel: 'Eval-1', tradingDay: '2026-10-28', atExportEdge: false, completeness: { basis: 'covered-days' }, sources: [{ importId: 'b'.repeat(64), line: 3 }], appCommit: 'test' },
  })
  const ref = () => doc(cOwner, 'users', OWNER, 'journal', ID)
  const read = async () => ({ id: ID, ...(await getDoc(ref())).data() })
  const confirmWith = async (form, distinct = []) => {
    const e = await read()
    const v = validateCsvConfirm(e, form)
    if (!v.ok) throw new Error(JSON.stringify(v.errors))
    return confirmCsvTripWith(cOwner, OWNER, ID, confirmPatch(v.value, nextRevision(e), distinct), confirmFingerprint(e))
  }
  beforeEach(async () => { setWriteGen(null); await setDoc(ref(), { ...csvDoc(), createdAt: serverTimestamp(), syncedAt: serverTimestamp() }) })
  afterEach(() => setWriteGen(null))

  it('confirm, read back, re-confirm: the CSV figures are untouched; revision and server time are kept', async () => {
    await confirmWith({ stop: '4999.25', fees: '2.48', ruleAdherence: true, setupTag: 'VAL reclaim' })
    let e = await read()
    expect(csvConfirmState(e)).toBe('confirmed')
    expect(e.outcome).toMatchObject({ pnl: 22.52, pnlBasis: 'net', resultR: 2.5, ruleAdherence: true })
    expect(e.csvConfirm).toMatchObject({ version: 1, fingerprint: FP, revision: 1, riskUsd: 10, netPnl: 22.52 })
    expect(e.csvConfirm.confirmedAt.toDate()).toBeInstanceOf(Date)
    expect(e.roundTrip).toEqual(csvDoc().roundTrip)
    await confirmWith({ stop: '4999.25', fees: '2.48', ruleAdherence: false })
    e = await read()
    expect(e.csvConfirm.revision).toBe(2)
    expect(csvConfirmState(e)).toBe('confirmed')
    // a stale form (opened before the re-confirmation) is refused by the writer
    const v = validateCsvConfirm(e, { ruleAdherence: true })
    await expect(confirmCsvTripWith(cOwner, OWNER, ID, confirmPatch(v.value, 3), 'not-the-current-fingerprint')).rejects.toMatchObject({ code: 'stale-confirm' })
  })
  it('the CSV figures can never be changed (confirmed or not)', async () => {
    await denied(updateDoc(ref(), { 'roundTrip.grossPnl': 99 }))
    await denied(updateDoc(ref(), { instrument: 'ESZ6' }))
    await denied(updateDoc(ref(), { direction: 'short' }))
    await denied(updateDoc(ref(), { ts: '2026-10-29T14:05:00.000Z' }))
    await denied(updateDoc(ref(), { sizeSuggestion: { stopPts: 1, contracts: 9 } }))
    await confirmWith({ ruleAdherence: true })
    await denied(updateDoc(ref(), { 'roundTrip.entryAvg': 4000 }))
  })
  it('compatibility: an UNCONFIRMED CSV trip still takes the production outcome form; a CONFIRMED one does not', async () => {
    await updateDoc(ref(), { outcome: { resultR: 1, pnl: 20, ruleAdherence: true, notes: 'old build', tags: [], rSource: 'manual' }, outcomeRecorded: true, outcomeAt: serverTimestamp() })
    expect(csvConfirmState(await read())).toBe('edited') // fail closed: not counted until confirmed
    await confirmWith({ ruleAdherence: true })
    await denied(updateDoc(ref(), { outcome: { resultR: 5, pnl: 500, ruleAdherence: true }, outcomeRecorded: true, outcomeAt: serverTimestamp() }))
    await denied(updateDoc(ref(), { setupTag: 'relabelled' }))
    await denied(updateDoc(ref(), { csvConfirm: deleteField() })) // never removed
  })
  it('a confirmation must match the record: fingerprint, revision + 1, this write time, shape', async () => {
    const e = await read()
    const p = confirmPatch(validateCsvConfirm(e, { ruleAdherence: true }).value, 1)
    const at = { ...p, outcomeAt: serverTimestamp() }
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, fingerprint: 'f'.repeat(64), confirmedAt: serverTimestamp() } }))
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, revision: 2, confirmedAt: serverTimestamp() } }))
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm } })) // no confirmedAt
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, confirmedAt: new Date('2026-01-01') } }))
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp(), ruleAdherence: null } }))
    await denied(updateDoc(ref(), { ...at, outcomeRecorded: false, csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp() } }))
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp(), extra: 1 } }))
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp(), rBasis: 'guess' } }))
    // the confirmation's gross must be the CSV's; the outcome must carry the same rules answer
    await denied(updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, grossPnl: 250, confirmedAt: serverTimestamp() } }))
    await denied(updateDoc(ref(), { ...at, outcome: { ...p.outcome, ruleAdherence: false }, csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp() } }))
    // the exact shape is accepted
    await updateDoc(ref(), { ...at, csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp() } })
    expect(csvConfirmState(await read())).toBe('confirmed')
  })
  it('"same trade as a manual trade": accepted without an outcome for an existing record; refused with one or for a missing record', async () => {
    const e = await read()
    const ghost = duplicatePatch(e, 'no-such-record', 1)
    await denied(updateDoc(ref(), { ...ghost, csvConfirm: { ...ghost.csvConfirm, confirmedAt: serverTimestamp() } }))
    await setDoc(doc(cOwner, 'users', OWNER, 'journal', 'manual-1'), { schemaVersion: 2, ts: T, source: 'manual-entry', manualVersion: 1, tradeDate: '2026-10-28', instrument: 'MES', outcome: { pnl: 25 }, outcomeRecorded: true, createdAt: serverTimestamp() })
    const d = duplicatePatch(e, 'manual-1', 1)
    await denied(updateDoc(ref(), { ...d, outcomeRecorded: true, csvConfirm: { ...d.csvConfirm, confirmedAt: serverTimestamp() } }))
    // release review sec L1: never itself, never a record that is not a manual trade
    const self = duplicatePatch(e, ID, 1)
    await denied(updateDoc(ref(), { ...self, csvConfirm: { ...self.csvConfirm, confirmedAt: serverTimestamp() } }))
    await setDoc(doc(cOwner, 'users', OWNER, 'journal', 'snap-1'), { schemaVersion: 2, ts: T, strategy: 'snapshot', outcome: { pnl: 25 }, outcomeRecorded: true, createdAt: serverTimestamp() })
    const snap = duplicatePatch(e, 'snap-1', 1)
    await denied(updateDoc(ref(), { ...snap, csvConfirm: { ...snap.csvConfirm, confirmedAt: serverTimestamp() } }))
    await confirmCsvTripWith(cOwner, OWNER, ID, d, confirmFingerprint(e))
    expect(csvConfirmState(await read())).toBe('duplicate')
  })
  it('a confirmation only on a CSV round trip; never on create; owner only', async () => {
    const e = await read()
    const p = confirmPatch(validateCsvConfirm(e, { ruleAdherence: true }).value, 1)
    const m = doc(cOwner, 'users', OWNER, 'journal', 'manual-x')
    await setDoc(m, { schemaVersion: 2, ts: T, source: 'manual-entry', manualVersion: 1, tradeDate: '2026-10-28', instrument: 'MES', outcome: { pnl: 1 }, outcomeRecorded: true, createdAt: serverTimestamp() })
    await denied(updateDoc(m, { csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp() } }))
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'journal', 'csv-' + 'f'.repeat(40)), { ...csvDoc(), csvConfirm: { ...p.csvConfirm, confirmedAt: serverTimestamp() }, createdAt: serverTimestamp() }))
    await denied(confirmCsvTripWith(cOther, OWNER, ID, p, confirmFingerprint(e)))
    await expect(confirmCsvTripWith(cOwner, OWNER, 'manual-x', p, confirmFingerprint(e))).rejects.toMatchObject({ code: 'not-csv' })
  })
})

// CLOUD HISTORY P1 (PREPARED, NOT DEPLOYED): a reset erases every cloud copy of a trading history — the head and every
// nested document (evidence, parts, records), and a head path left with only subcollections by an interrupted earlier
// erase — and verifies none is left. After it, a stale tab (old generation) and a build that skipped the reset guard
// (no resetAck) cannot create one again; the P1 client re-imports pre-reset trades only on the owner's explicit choice.
describe('EMULATOR reset + CLOUD HISTORY P1: erase, verify, no resurrection', () => {
  const H = 'th-' + 'd'.repeat(32), H2 = 'th-' + 'e'.repeat(32)
  const EV = 'a'.repeat(64)
  async function seedHistories(uid) {
    for (const h of [H, H2]) {
      await adb.doc(`users/${uid}/histories/${h}`).set({ schema: 1, archiveId: h, status: 'ready', revision: 3, device: 'pc' })
      await adb.doc(`users/${uid}/histories/${h}/imports/${EV}`).set({ importId: EV, sha256: EV, chunkCount: 2 })
      for (const i of [0, 1]) await adb.doc(`users/${uid}/histories/${h}/imports/${EV}/chunks/${i}`).set({ i, data: 'synthetic', sha256: EV })
      for (let i = 0; i < 620; i += 1) if (h === H || i < 3) await adb.doc(`users/${uid}/histories/${h}/records/decisions.tripNotes~k${i}`).set({ kind: 'decisions.tripNotes', key: `k${i}`, json: '"synthetic"', rev: 1 })
    }
    // an orphan: records under a head that has no document (an interrupted earlier erase)
    await adb.doc(`users/${uid}/histories/th-${'f'.repeat(32)}/records/x~1`).set({ kind: 'x', key: '1', json: '1', rev: 1 })
  }
  const nested = async (uid) => {
    let n = 0
    for (const h of await adb.collection(`users/${uid}/histories`).listDocuments()) {
      n++
      for (const e of await h.collection('imports').listDocuments()) n += 1 + (await e.collection('chunks').count().get()).data().count
      n += (await h.collection('records').count().get()).data().count
    }
    return n
  }
  const prodReset = async (tok, deps = {}) => { const p = await preview(tok); return call(tok, { action: 'reset', phrase: PHRASE, requestId: newId(), expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false }, { prodPolicy: true, ...deps }) }

  it('the preview counts the cloud copies; the reset erases them all (nested + orphaned, several batches), verified; another user’s are kept', async () => {
    await seedHistories(OWNER); await seedHistories(OTHER)
    const tok = await ownerToken()
    expect((await preview(tok)).body.cloudHistories).toBe(3)
    const r = await prodReset(tok)
    expect(r.body).toMatchObject({ ok: true, state: 'done' })
    expect(await adb.collection(`users/${OWNER}/histories`).listDocuments()).toHaveLength(0)
    expect(await nested(OWNER)).toBe(0)
    expect(await nested(OTHER)).toBeGreaterThan(600)
    const meta = (await adb.doc(`users/${OWNER}/meta/reset`).get()).data()
    expect(meta.cloudHistories).toMatchObject({ after: 0 })
    expect(meta.cloudHistories.deleted).toBeGreaterThanOrEqual(2 * (1 + 2) + 620 + 3 + 2 + 1)
  })
  it('interrupted mid-erase: the run is failed, not done; the retry finishes the cloud copies too', async () => {
    await seedHistories(OWNER)
    const tok = await ownerToken()
    const p = await preview(tok)
    const id = newId()
    const body = { action: 'reset', phrase: PHRASE, requestId: id, expected: { generation: p.body.generation, counts: p.body.counts }, confirmFlat: false }
    const r1 = await call(tok, body, { prodPolicy: true, faults: { afterHistories: () => { throw new Error('connection lost (test)') } } })
    expect(r1.body).toMatchObject({ ok: false, state: 'failed' })
    const r2 = await call(tok, body, { prodPolicy: true })
    expect(r2.body).toMatchObject({ ok: true, state: 'done' })
    expect(await nested(OWNER)).toBe(0)
  })
  it('a cloud history created while the reset is running is refused by the rules (every client write is)', async () => {
    await adb.doc(`users/${OWNER}/meta/reset`).set({ generation: 1, state: 'running', requestId: 'erase-x', cutoffMs: Date.now() })
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'histories', H), { schema: 1, archiveId: H, status: 'uploading', revision: 0, device: 'pc', createdAt: 'x', gen: 1, genAt: serverTimestamp(), resetAck: 1 }))
  })
  it('after the reset: a stale tab (old generation) and a build without the reset guard cannot create a cloud copy; the P1 client can, only with the owner’s re-import', async () => {
    const tok = await ownerToken()
    expect((await prodReset(tok)).body).toMatchObject({ ok: true, state: 'done' })
    const gen = (await adb.doc(`users/${OWNER}/meta/reset`).get()).data().generation
    const head = { schema: 1, archiveId: H, status: 'uploading', revision: 0, device: 'pc', createdAt: 'x' }
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'histories', H), head)) // stale: no generation
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'histories', H), { ...head, gen: gen - 1, genAt: serverTimestamp(), resetAck: gen })) // old generation
    await denied(setDoc(doc(cOwner, 'users', OWNER, 'histories', H), { ...head, gen, genAt: serverTimestamp() })) // skipped the reset guard
    // the P1 client: the guard asks first (pre-reset trades), then copies with the owner's explicit re-import
    const { copyToCloud } = await import('../cloudHistory/session.js')
    const { firestoreStore } = await import('../cloudHistory/firestoreStore.js')
    const { rich, ARCHIVE_ID } = await import('../test/fixtures/cloudHistory.js')
    const { readResetMeta } = await import('./resetMeta.js')
    const meta = await readResetMeta(async () => (await adb.doc(`users/${OWNER}/meta/reset`).get()).data())
    const store = firestoreStore(cOwner, { gen: () => meta.generation })
    const o = { store, uid: OWNER, historyId: ARCHIVE_ID, state: rich(), resetMeta: meta, device: 'pc', sleep: async () => {} }
    const first = await copyToCloud(o)
    expect(first.needsReimport).toMatchObject({ generation: gen })
    expect((await adb.doc(`users/${OWNER}/histories/${ARCHIVE_ID}`).get()).exists).toBe(false)
    const second = await copyToCloud({ ...o, ack: { reimport: gen } })
    expect(second).toMatchObject({ ok: true, revision: 1 })
    expect((await adb.doc(`users/${OWNER}/histories/${ARCHIVE_ID}`).get()).data()).toMatchObject({ resetAck: gen, gen, status: 'ready' })
  })
})
