// NinjaTrader Cloud Journal activation (2026-11-21) — the REAL write path against the deployed-equivalent rules, in the
// Firestore + Auth EMULATORS (demo- project, synthetic accounts and records). The repository's firestore.rules (SHA-256
// ef0ea55e… = live ruleset b38a3162) with only the owner literal swapped for a synthetic uid (asserted).
// Every record is produced by the app's own code: NinjaTrader Executions CSV -> store.addImport -> deriveLab ->
// journalCandidates -> planCsvSync -> csvJournalDoc -> addCsvTripsWith (the same function the app's addCsvTrips calls),
// and confirmed with confirmCsvTripWith. Nothing here reaches a real project.
// Run: firebase emulators:exec --config tools/workspace-emulator/firebase.json --only firestore,auth --project demo-js "node tools/journal-emulator/run.cjs demo-js"
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, collection, updateDoc, addDoc, serverTimestamp, terminate } from 'firebase/firestore'
import { addImport, emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { ninjatraderExecutions } from '../import/adapters/ninjatraderExecutions.js'
import { planImport } from '../import/pipeline.js'
import { csvJournalDoc, planCsvSync, withFlatChecks, writable, watchConflicts } from './csvSync.js'
import { addCsvTripsWith, confirmCsvTripWith } from './firestore.js'
import { validateCsvConfirm, confirmPatch, confirmFingerprint, nextRevision } from './csvConfirm.js'
import { csvConfirmState } from './csvConfirmState.js'
import { setWriteEval, withEval } from '../workspace/writeEval.js'
import { setWriteGen, withGen } from '../erase/writeGen.js'
import { workspaceStoreFor } from '../workspace/cloudStore.js'
import { planSetup, planStartFresh } from '../workspace/evaluations.js'
import { SYNTHETIC_CSV, importText } from '../test/fixtures/review/fixtures.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8286'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9399'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-js'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

// Two runs (Cloud History P1 rules gate): the CANDIDATE (the repository's firestore.rules) and, with JOURNAL_RULES_FILE set to
// the live ruleset's source, the deployed BASELINE — the same Journal journeys must pass on both.
const RULES_PATH = process.env.JOURNAL_RULES_FILE || path.resolve(process.cwd(), 'firestore.rules')
const BASELINE = Boolean(process.env.JOURNAL_RULES_FILE)
const RULES = fs.readFileSync(RULES_PATH, 'utf8')
const RULES_SHA = crypto.createHash('sha256').update(fs.readFileSync(RULES_PATH)).digest('hex')
// deployed: ruleset b38a3162 (2026-11-20) = ef0ea55e…; community edition: these rules with the owner placeholder = bd71a93d…
const EXPECTED_SHA = BASELINE ? 'ef0ea55ef57d227a6cd07f2bb6e977df80c1db5a310958e97128e7adc0acd27e' : 'bd71a93d0ec477115848605958d53d2cd9e2360107487710f5f7be2a2feb6705'
const OWNER_RE = /function owner\(\) \{ return '[^']+'; \}/
async function loadRules(content) {
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!r.ok) throw new Error('rules not loaded: ' + r.status + ' ' + (await r.text()))
}
async function adminSet(p, fields) {
  const toV = (v) => (v === null ? { nullValue: null } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(toV) } } : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } } : { stringValue: String(v) })
  const r = await fetch(`http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${p}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, toV(v)])) }) })
  if (!r.ok) throw new Error('seed failed: ' + r.status)
}
// the members Function marks the address verified at redemption: an ADMITTED member (Auth emulator admin API)
async function adminVerify(uid) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uid, emailVerified: true }) })
  if (!r.ok) throw new Error('verify failed: ' + r.status)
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

// synthetic NinjaTrader Executions exports in the authentic layout (invented ids, prices and account)
const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const R = (action, qty, price, time, id, pos) => `MES 12-26,${action},${qty},${price},${time},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
const csv = (...rows) => [HEAD, ...rows].join('\n') + '\n'
const T1 = [R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'x1', '1 L'), R('Buy', 2, 6001, '11/2/2026 10:01:00 AM', 'x2', '3 L'), R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'x3', '2 L'), R('Sell', 2, 6005, '11/2/2026 10:06:00 AM', 'x4', '-')]
const T2 = [R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'x5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'x6', '-')]
const T3 = [R('Buy', 1, 6000, '11/2/2026 1:00:00 PM', 'x7', '1 L'), R('Sell', 2, 6003, '11/2/2026 1:01:00 PM', 'x8', '1 S'), R('Buy', 1, 6001, '11/2/2026 1:02:00 PM', 'x9', '-')]
const T4 = [R('Buy', 1, 6020, '11/3/2026 10:00:00 AM', 'y1', '1 L'), R('Sell', 1, 6022, '11/3/2026 10:03:00 AM', 'y2', '-')]
const FILE1 = csv(...T1, ...T2, ...T3)
const FILE2 = csv(...T1, ...T2, ...T3, ...T4) // overlapping: a later export with one more trade
const REVISED = csv(...T1, R('Sell', 1, 6011, '11/2/2026 11:00:00 AM', 'x5', '1 S'), T2[1], ...T3, ...T4) // x5 at another price
const LABEL = 'Synthetic | Eval 50K' // a destination label with '|' (accepted for Tradovate in production)

function save(state, text, adapter, over = {}) {
  const m = { importId: sha256Hex(text), fileName: over.fileName || 'nt.csv', accountLabel: over.accountLabel || LABEL, timeZone: 'America/New_York' }
  const plan = planImport(state, adapter, text, m)
  expect(plan.kind).toBe('ready')
  return addImport(state, plan.parsed, m).state
}
const jcOf = (s, h) => journalCandidates(deriveLab(s), { historyId: h, lotImports: s.lotImports, imports: s.imports, state: s })
const docsOf = (cs, h) => cs.map((c) => ({ id: c.syncId, data: csvJournalDoc(c, { historyId: h, appCommit: 'emulator-test' }) }))
const readJournal = async (db, uid) => (await getDocs(collection(db, 'users', uid, 'journal'))).docs.map((d) => ({ id: d.id, ...d.data() }))
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })

let O, B, O2, uidO, uidB, E1, E2, registry
beforeAll(async () => {
  O = client('owner-' + run); uidO = (await createUserWithEmailAndPassword(O.auth, `owner-${run}@example.test`, 'synthetic-pass-123')).user.uid
  B = client('other-' + run); uidB = (await createUserWithEmailAndPassword(B.auth, `member-${run}@example.test`, 'synthetic-pass-123')).user.uid
  expect(OWNER_RE.test(RULES)).toBe(true)
  await loadRules(RULES.replace(OWNER_RE, `function owner() { return '${uidO}'; }`))
  await adminSet(`members/${uidB}`, { uid: uidB, status: 'active' })
  await adminVerify(uidB); await B.auth.currentUser.getIdToken(true) // B is an admitted, active member (security review L1)
  // the owner's evaluations: E1 active (the correct destination)
  const p = planSetup({ revision: 1, activeId: 'h-primary', histories: [{ id: 'h-primary', label: 'Eval A', type: 'tpt-eval', status: 'active', createdAt: null, archivedAt: null, broker: null }] }, {})
  registry = p.registry; E1 = registry.activeId
  await workspaceStoreFor(O.db).writeRegistry(uidO, registry, 0)
  setWriteGen(null) // no reset ever: nothing stamped, as the app before any reset
}, 60000)
afterAll(async () => { setWriteEval(null); for (const a of apps) { try { await terminate(a.db) } catch { /* closed */ } try { await deleteApp(a.app) } catch { /* closed */ } } })

describe('rules under test', () => {
  it(`are the ${BASELINE ? 'DEPLOYED baseline (ruleset b38a3162, SHA-256 ef0ea55e…)' : 'community-edition (SHA-256 bd71a93d…)'} rules`, () => {
    expect(RULES_SHA).toBe(EXPECTED_SHA)
  })
})

describe('import -> local save -> Journal write -> reload', () => {
  const s1 = save(emptyState(), FILE1, ninjatraderExecutions)
  let first
  it('the real candidates are writable and the plan offers all four round trips (partial exits + a reversal pair)', async () => {
    const j = jcOf(s1, 'hist-1')
    const p = planCsvSync(withFlatChecks(j, {}), await readJournal(O.db, uidO))
    first = p.new.filter(writable)
    expect(first.length).toBe(4)
  })
  it('addCsvTripsWith creates each record in the ACTIVE evaluation; a repeat finds them (idempotent)', async () => {
    setWriteEval(E1)
    const r = await addCsvTripsWith(O.db, uidO, docsOf(first, 'hist-1'))
    expect(r.map((x) => x.status)).toEqual(['created', 'created', 'created', 'created'])
    const again = await addCsvTripsWith(O.db, uidO, docsOf(first, 'hist-1'))
    expect(again.map((x) => x.status)).toEqual(['present', 'present', 'present', 'present'])
  })
  it('after a reload (a NEW client), the records are in the Journal, of the right evaluation, with their provenance', async () => {
    O2 = client('owner-reload-' + run)
    const { signInWithEmailAndPassword } = await import('firebase/auth')
    await signInWithEmailAndPassword(O2.auth, `owner-${run}@example.test`, 'synthetic-pass-123')
    const entries = await readJournal(O2.db, uidO)
    const nt = entries.filter((e) => e.source === 'ninjatrader-csv')
    expect(nt.length).toBe(4)
    for (const e of nt) {
      expect(e.evalId).toBe(E1)
      expect(e.accountLabel).toBe(LABEL)
      expect(e.csvSource).toMatchObject({ platform: 'ninjatrader', report: 'ninjatrader-executions', feesInRecord: false, completeness: { basis: 'source-position', brokerVerified: false } })
      expect(e.csvSource.identity.level).toBe('fingerprint')
      expect(e.roundTrip.commission).toBeNull()
      expect(e.outcome.pnl).toBeNull()
      expect(csvConfirmState(e)).toBe('unconfirmed')
    }
    // and the plan on the reloaded Journal offers nothing again
    const p = planCsvSync(withFlatChecks(jcOf(s1, 'hist-1'), {}), entries)
    expect(p.new).toEqual([])
    expect(p.recorded.length).toBe(4)
  })
  it('two tabs writing the same new batch at once: each record is created exactly once', async () => {
    const s2 = save(s1, FILE2, ninjatraderExecutions, { fileName: 'nt-later.csv' })
    const p = planCsvSync(withFlatChecks(jcOf(s2, 'hist-1'), {}), await readJournal(O.db, uidO))
    expect(p.recorded.length).toBe(4) // the overlapping export: the four already stored
    expect(p.new.length).toBe(1) // … and its one new trade
    expect(p.conflicts).toEqual([])
    const d = docsOf(p.new, 'hist-1')
    const [a, b] = await Promise.all([addCsvTripsWith(O.db, uidO, d), addCsvTripsWith(O2.db, uidO, d)])
    const st = [...a, ...b].map((x) => x.status).sort()
    expect(st).toEqual(['created', 'present'])
    expect((await readJournal(O.db, uidO)).filter((e) => e.source === 'ninjatrader-csv').length).toBe(5)
  })
  it('a revised export (same execution id, another price): the stored trade is listed as disputed, nothing is written', async () => {
    const s3 = save(save(s1, FILE2, ninjatraderExecutions, { fileName: 'nt-later.csv' }), REVISED, ninjatraderExecutions, { fileName: 'nt-revised.csv' })
    const j = jcOf(s3, 'hist-1')
    const entries = await readJournal(O.db, uidO)
    const p = planCsvSync(withFlatChecks(j, {}), entries)
    expect(p.new).toEqual([])
    expect(j.ineligible.map((x) => x.reason)).toContain('identity-conflict')
    expect(watchConflicts(j, entries).map((x) => x.reason)).toEqual(['identity-disputed'])
  })
})

describe('the rules refuse what the app must never write (through addCsvTripsWith)', () => {
  const s1 = save(emptyState(), csv(...T4), ninjatraderExecutions, { fileName: 'nt-t4.csv', accountLabel: 'Forge test' })
  const base = () => docsOf(jcOf(s1, 'hist-f').candidates, 'hist-f')[0]
  const failsWith = async (db, uid, d) => { const [r] = await addCsvTripsWith(db, uid, [d]); expect(r.status).toBe('failed'); expect(r.error).toBe('permission-denied') }
  it('a forged platform identity (NinjaTrader fills labelled Tradovate, or no platform in provenance)', async () => {
    setWriteEval(E1)
    const d = base()
    await failsWith(O.db, uidO, { id: d.id + 'a', data: { ...d.data, source: 'tradovate-csv' } })
    const noPlat = { ...d.data, csvSource: { ...d.data.csvSource } }; delete noPlat.csvSource.platform
    await failsWith(O.db, uidO, { id: d.id + 'b', data: noPlat })
    await failsWith(O.db, uidO, { id: d.id + 'c', data: { ...d.data, csvSource: { ...d.data.csvSource, platform: 'tradovate' } } })
  })
  it('malformed fill ids (a space, a non-namespaced id, a trip key that does not name the first/last fill)', async () => {
    const d = base()
    await failsWith(O.db, uidO, { id: d.id + 'd', data: { ...d.data, importedFillIds: ['ninjatrader:bad id', ...d.data.importedFillIds.slice(1)] } })
    await failsWith(O.db, uidO, { id: d.id + 'e', data: { ...d.data, importedFillIds: ['y1', 'y2'] } })
    await failsWith(O.db, uidO, { id: d.id + 'f', data: { ...d.data, importedTripKey: 'Forge test|MESZ6|ninjatrader:y9|ninjatrader:y2' } })
  })
  it('another member can neither write into nor read the owner\'s Journal', async () => {
    const d = base()
    setWriteEval(null) // B has no evaluation list (legacy mode)
    const [own] = await addCsvTripsWith(B.db, uidB, [d])
    expect(own.status).toBe('created') // positive control: B is an admitted member writing their own Journal
    await failsWith(B.db, uidO, d)
    await denied(getDoc(doc(B.db, 'users', uidO, 'journal', d.id)))
    setWriteEval(E1)
  })
  it('a write stamped for another (non-active) evaluation is refused; the active one is accepted', async () => {
    const d = base()
    setWriteEval('ev-not-the-active-one-000000000000')
    await failsWith(O.db, uidO, d)
    setWriteEval(E1)
    const [ok] = await addCsvTripsWith(O.db, uidO, [d])
    expect(ok.status).toBe('created')
  })
  it('immutable provenance and figures: identity, completeness, source account, gross, platform', async () => {
    const id = base().id
    const ref = doc(O.db, 'users', uidO, 'journal', id)
    await denied(updateDoc(ref, { 'csvSource.identity.level': 'native-id' }))
    await denied(updateDoc(ref, { 'csvSource.completeness.basis': 'covered-days' }))
    await denied(updateDoc(ref, { 'csvSource.sourceAccount.storedInRecord': true }))
    await denied(updateDoc(ref, { 'roundTrip.grossPnl': 999 }))
    await denied(updateDoc(ref, { 'roundTrip.commission': 0 }))
    await denied(updateDoc(ref, { source: 'tradovate-csv' }))
    await denied(updateDoc(ref, { accountLabel: 'Another' }))
  })
  it('the normal Journal confirmation of a NinjaTrader record is accepted (confirmCsvTripWith); a changed gross is not', async () => {
    const id = base().id
    const ref = doc(O.db, 'users', uidO, 'journal', id)
    const e = { id, ...(await getDoc(ref)).data() }
    const v = validateCsvConfirm(e, { ruleAdherence: true, stop: '6018', fees: '1.24' })
    expect(v.ok).toBe(true)
    expect(v.value.grossPnl).toBe(e.roundTrip.grossPnl)
    await confirmCsvTripWith(O.db, uidO, id, confirmPatch(v.value, nextRevision(e)), confirmFingerprint(e))
    const after = { id, ...(await getDoc(ref)).data() }
    expect(csvConfirmState(after)).toBe('confirmed')
    expect(after.csvSource).toEqual(e.csvSource) // provenance untouched by the confirmation
    expect(after.roundTrip).toEqual(e.roundTrip)
    const bad = confirmPatch({ ...v.value, grossPnl: 99 }, nextRevision(after))
    await expect(confirmCsvTripWith(O.db, uidO, id, bad, confirmFingerprint(after))).rejects.toMatchObject({ code: 'permission-denied' })
  })
})

describe('Tradovate is unchanged (labels with "|" included)', () => {
  it('a Tradovate Performance CSV round trip is created by the same writer, exactly as before (no NinjaTrader fields)', async () => {
    setWriteEval(E1)
    const st = importText(emptyState(), SYNTHETIC_CSV, { fileName: 'tv.csv', accountLabel: 'TPT 50K' }).state
    const j = jcOf(st, 'hist-tv')
    // the owner answers the Performance CSV's flat check (the existing Tradovate route; unchanged by this release)
    const now = Date.now()
    const flat = Object.fromEntries(j.checks.map((g) => [g.key, { coverage: true, coverageAtMs: now, start: true, startAtMs: now, end: true, endAtMs: now }]))
    const c = planCsvSync(withFlatChecks(j, flat), []).new.filter(writable)
    expect(c.length).toBeGreaterThan(1)
    const r = await addCsvTripsWith(O.db, uidO, docsOf(c.slice(0, 1), 'hist-tv'))
    expect(r.map((x) => x.status)).toEqual(['created'])
    const got = (await getDoc(doc(O.db, 'users', uidO, 'journal', c[0].syncId))).data()
    expect(got.source).toBe('tradovate-csv')
    for (const k of ['platform', 'report', 'identity', 'provenBy', 'sourceAccount', 'feesInRecord', 'timeZone']) expect(k in got.csvSource).toBe(false)
    // a record as an OLDER build wrote it, under a label holding "|" (production holds such records; today's import refuses
    // "|" in a new label): still accepted by the same writer and rules, and still confirmable
    const [d] = docsOf(c.slice(1, 2), 'hist-tv')
    const L = 'TPT | 50K'
    const legacy = { id: d.id + '-pipe', data: { ...d.data, accountLabel: L, importedTripKey: [L, ...d.data.importedTripKey.split('|').slice(-3)].join('|'), csvSource: { ...d.data.csvSource, accountLabel: L } } }
    expect((await addCsvTripsWith(O.db, uidO, [legacy]))[0].status).toBe('created')
    const e = { id: legacy.id, ...(await getDoc(doc(O.db, 'users', uidO, 'journal', legacy.id))).data() }
    const v = validateCsvConfirm(e, { ruleAdherence: true })
    await confirmCsvTripWith(O.db, uidO, e.id, confirmPatch(v.value, nextRevision(e)), confirmFingerprint(e))
    expect(csvConfirmState({ id: e.id, ...(await getDoc(doc(O.db, 'users', uidO, 'journal', e.id))).data() })).toBe('confirmed')
  })
})

describe('archived evaluation and reset generation', () => {
  it('after starting a new evaluation, the archived one refuses new NinjaTrader records; the new active one accepts them', async () => {
    const f = planStartFresh(registry, { label: 'Eval B', type: 'tpt-eval' })
    E2 = f.id
    await workspaceStoreFor(O.db).writeRegistry(uidO, f.registry, 1)
    const s = save(emptyState(), csv(R('Buy', 1, 6030, '11/5/2026 10:00:00 AM', 'q1', '1 L'), R('Sell', 1, 6031, '11/5/2026 10:02:00 AM', 'q2', '-')), ninjatraderExecutions, { fileName: 'nt-q.csv', accountLabel: 'Eval B' })
    const d = docsOf(jcOf(s, 'hist-b').candidates, 'hist-b')
    setWriteEval(E1)
    expect((await addCsvTripsWith(O.db, uidO, d))[0]).toMatchObject({ status: 'failed', error: 'permission-denied' })
    setWriteEval(E2)
    expect((await addCsvTripsWith(O.db, uidO, d))[0].status).toBe('created')
    // E1's NinjaTrader records are read-only now (archived): a confirmation of one is refused
    const e1 = (await readJournal(O.db, uidO)).find((e) => e.source === 'ninjatrader-csv' && e.evalId === E1 && csvConfirmState(e) === 'unconfirmed')
    const v = validateCsvConfirm(e1, { ruleAdherence: true })
    await expect(confirmCsvTripWith(O.db, uidO, e1.id, confirmPatch(v.value, nextRevision(e1)), confirmFingerprint(e1))).rejects.toMatchObject({ code: 'permission-denied' })
  })
  it('once a reset exists, no NinjaTrader record can be created, even with the current generation', async () => {
    await adminSet(`users/${uidO}/meta/reset`, { state: 'done', generation: 1 })
    setWriteGen(1); setWriteEval(E2)
    // positive control (security review L2): the same generation + evaluation on a MANUAL trade is accepted, so the refusal
    // below is the post-reset CSV rule, not a wrong generation or evaluation
    await addDoc(collection(O.db, 'users', uidO, 'journal'), withGen(withEval({ source: 'manual-entry', outcome: { pnl: 1 }, createdAt: serverTimestamp() }), serverTimestamp()))
    const s = save(emptyState(), csv(R('Buy', 1, 6040, '11/6/2026 10:00:00 AM', 'g1', '1 L'), R('Sell', 1, 6041, '11/6/2026 10:02:00 AM', 'g2', '-')), ninjatraderExecutions, { fileName: 'nt-g.csv', accountLabel: 'Eval B' })
    const r = await addCsvTripsWith(O.db, uidO, docsOf(jcOf(s, 'hist-b').candidates, 'hist-b'))
    expect(r[0]).toMatchObject({ status: 'failed', error: 'permission-denied' })
    setWriteGen(null)
    await adminDelete(`users/${uidO}/meta/reset`)
  })
})
