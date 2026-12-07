// UNIVERSAL FUTURES Slice 2 — the PREPARED Journal rules for a second CSV source ('ninjatrader-csv'), against the
// Firestore + Auth EMULATORS (a demo- project; synthetic accounts and records). The repository's own firestore.rules with
// only the owner literal swapped for a synthetic account's uid (asserted). NOT a deployment: nothing here reaches a real
// project. Covers: what each source may carry, the Tradovate behaviour unchanged, cross-user isolation, immutable
// provenance and CSV figures, confirmation in place, evaluation scoping (active / archived), and the post-reset refusal.
// Run: firebase emulators:exec --config tools/workspace-emulator/firebase.json --only firestore,auth --project demo-js "node tools/journal-emulator/run.cjs demo-js"
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc, terminate, serverTimestamp } from 'firebase/firestore'
import { validateCsvConfirm, confirmPatch } from './csvConfirm.js'
import { workspaceStoreFor } from '../workspace/cloudStore.js'
import { planSetup, planStartFresh } from '../workspace/evaluations.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8286'
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9399'
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-js'
if (!PROJECT.startsWith('demo-')) throw new Error('emulator tests run only on a demo- project')
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(HOST) || !/^(127\.0\.0\.1|localhost):\d+$/.test(AUTH_HOST)) throw new Error('emulators must be local')

// RULES_FILE: a negative control only (e.g. the deployed rules, to show what this branch's change enables)
const RULES = fs.readFileSync(process.env.RULES_FILE || path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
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

// a CSV round trip as csvJournalDoc writes it (synthetic figures: MNQ, 2.50 points x 2 x $2 = $10)
const record = (source, { platform, fills = ['ninjatrader:A1', 'ninjatrader:A2'], evalId, tripKey } = {}) => ({
  schemaVersion: 2, ts: '2026-11-10T15:05:00.000Z', source, importedTripKey: tripKey !== undefined ? tripKey : `Sim F|MNQZ6|${fills[0]}|${fills[fills.length - 1]}`, importedFillIds: fills,
  accountId: null, attribution: 'csv-label', accountLabel: 'Sim F', instrument: 'MNQZ6', direction: 'long', setupTag: '', strategy: 'round-trip: MNQZ6',
  grade: 'none', goNoGo: '', sizeSuggestion: { stopPts: null, contracts: 2 },
  roundTrip: { entryAvg: 21000, exitAvg: 21002.5, grossPnl: 10, commission: null, stopPrice: null, stopMoved: false, stopInferred: false, proposedR: null, qty: 2, maxPosition: 2, entryTs: '2026-11-10T15:00:00.000Z', exitTs: '2026-11-10T15:05:00.000Z', openingFills: 1, closingFills: 1, reversalIn: false, reversalOut: false },
  reason: '', outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null }, outcomeRecorded: false,
  csvSource: { syncId: 'x', fingerprint: 'fp-1', historyId: 'h1', accountLabel: 'Sim F', tradingDay: '2026-11-10', atExportEdge: false, completeness: { basis: 'covered-days' }, sources: [], appCommit: 'test', ...(platform ? { platform } : {}) },
  ...(evalId ? { evalId } : {}),
  createdAt: serverTimestamp(),
})

let O, B, uidO, uidB, activeEval = null
beforeAll(async () => {
  O = client('owner-' + run); uidO = (await createUserWithEmailAndPassword(O.auth, `owner-${run}@example.test`, 'synthetic-pass-123')).user.uid
  B = client('other-' + run); uidB = (await createUserWithEmailAndPassword(B.auth, `member-${run}@example.test`, 'synthetic-pass-123')).user.uid
  expect(OWNER_RE.test(RULES)).toBe(true)
  await loadRules(RULES.replace(OWNER_RE, `function owner() { return '${uidO}'; }`))
  await adminSet(`members/${uidB}`, { uid: uidB, status: 'active' }) // B is a real member of the app — and still a stranger to O's data
}, 60000)
afterAll(async () => { for (const a of apps) { try { await terminate(a.db) } catch { /* closed */ } try { await deleteApp(a.app) } catch { /* closed */ } } })

const J = (db, uid, id) => doc(db, 'users', uid, 'journal', id)

describe('what each CSV source may carry (legacy mode: no evaluation list yet)', () => {
  it('Tradovate CSV records are accepted exactly as before (bare Tradovate ids, no platform)', async () => {
    await setDoc(J(O.db, uidO, 'csv-tv-1'), record('tradovate-csv', { fills: ['111', '112'] }))
  })
  it('a NinjaTrader CSV record is accepted when its provenance names the platform', async () => {
    await setDoc(J(O.db, uidO, 'csv-nt-1'), record('ninjatrader-csv', { platform: 'ninjatrader' }))
    expect((await getDoc(J(O.db, uidO, 'csv-nt-1'))).data().source).toBe('ninjatrader-csv')
  })
  it('refused: NinjaTrader without the platform; another platform; Tradovate claiming a platform; an unknown CSV source', async () => {
    await denied(setDoc(J(O.db, uidO, 'csv-nt-x1'), record('ninjatrader-csv')))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-x2'), record('ninjatrader-csv', { platform: 'topstepx' })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-x1'), record('tradovate-csv', { fills: ['113', '114'], platform: 'ninjatrader' })))
    await denied(setDoc(J(O.db, uidO, 'csv-tx-x1'), record('topstepx-csv', { platform: 'topstepx' }))) // import fields, unknown source = broker draft
  })
})

describe('forged and repeated records (NinjaTrader completion)', () => {
  it('refused: a NinjaTrader record carrying Tradovate-shaped fills; a Tradovate record carrying NinjaTrader fills', async () => {
    await denied(setDoc(J(O.db, uidO, 'csv-nt-f1'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['311', '312'] })))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-f2'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:F1', '313'] })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-f1'), record('tradovate-csv', { fills: ['ninjatrader:F3', 'ninjatrader:F4'] })))
    // security review M1: a CLEAN Tradovate trip key with NinjaTrader fills, no trip key, case / newline variants
    await denied(setDoc(J(O.db, uidO, 'csv-tv-f2'), record('tradovate-csv', { fills: ['ninjatrader:F3', 'ninjatrader:F4'], tripKey: 'Sim F|MNQZ6|1|2' })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-f3'), record('tradovate-csv', { fills: ['321', '322'], tripKey: null })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-f4'), record('tradovate-csv', { fills: ['321', '322'], tripKey: 'Sim F|MNQZ6|NinjaTrader:1|322' })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-f5'), record('tradovate-csv', { fills: ['321', '322'], tripKey: 'Sim F|MNQZ6|321|\nninjatrader:2' })))
    // positive control: the same clean Tradovate shape with Tradovate fills is accepted
    await setDoc(J(O.db, uidO, 'csv-tv-ok2'), record('tradovate-csv', { fills: ['321', '322'] }))
  })
  it('Gate 1 compatibility: an account label holding "|" is accepted (production accepts it today); the ids are still bound', async () => {
    await setDoc(J(O.db, uidO, 'csv-tv-pipe'), record('tradovate-csv', { fills: ['341', '342'], tripKey: 'TPT | 50K|MNQZ6|341|342' }))
    await setDoc(J(O.db, uidO, 'csv-nt-pipe'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:P1', 'ninjatrader:P2'], tripKey: 'Sim|F|MNQZ6|ninjatrader:P1|ninjatrader:P2' }))
    // still refused: ids not the last two parts, an empty label, an empty symbol
    await denied(setDoc(J(O.db, uidO, 'csv-tv-pipe-x1'), record('tradovate-csv', { fills: ['343', '344'], tripKey: 'A|343|344|MNQZ6' })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-pipe-x2'), record('tradovate-csv', { fills: ['345', '346'], tripKey: '|MNQZ6|345|346' })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-pipe-x3'), record('tradovate-csv', { fills: ['347', '348'], tripKey: 'A||347|348' })))
  })
  it('refused (security review M2/L3): trip key not bound to the fills, ids outside the charset, a single-fill field, too many fills', async () => {
    await denied(setDoc(J(O.db, uidO, 'csv-nt-g1'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:A', 'ninjatrader:B'], tripKey: 'Sim F|MNQZ6|ninjatrader:Q|ninjatrader:R' })))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-g2'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader: x y', 'ninjatrader:B'] })))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-g3'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:<b>', 'ninjatrader:B'] })))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-g4'), { ...record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:G1', 'ninjatrader:G2'] }), importedFillId: 'ninjatrader:G1' }))
    const many = Array.from({ length: 1001 }, (_, i) => `ninjatrader:M${i}`)
    await denied(setDoc(J(O.db, uidO, 'csv-nt-g5'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: many })))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-g6'), record('tradovate-csv', { fills: ['331', '332'], tripKey: 'Sim F|MNQZ6|331|332|extra' })))
    // positive controls: a three-fill NinjaTrader trip (key = first|last) and 1000 fills are accepted
    await setDoc(J(O.db, uidO, 'csv-nt-ok3'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:H1', 'ninjatrader:H2', 'ninjatrader:H3'] }))
    await setDoc(J(O.db, uidO, 'csv-nt-ok4'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: many.slice(0, 1000) }))
  })
  it('the same trip written again (same record id) can neither change nor duplicate it', async () => {
    const again = record('ninjatrader-csv', { platform: 'ninjatrader' })
    await denied(setDoc(J(O.db, uidO, 'csv-nt-1'), { ...again, roundTrip: { ...again.roundTrip, grossPnl: 20 } }))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-1'), again)) // a fresh createdAt is a provenance change: never re-stamped
    expect((await getDoc(J(O.db, uidO, 'csv-nt-1'))).data().roundTrip.grossPnl).toBe(10)
  })
  it('the account a record belongs to (its label) cannot be changed after it is stored', async () => {
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { accountLabel: 'Another account' }))
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { 'csvSource.accountLabel': 'Another account' }))
  })
})

describe('cross-user isolation', () => {
  it('another member can neither read, create, update nor delete the owner\'s NinjaTrader record', async () => {
    await denied(deleteDoc(J(B.db, uidO, 'csv-nt-1')))
    await denied(getDoc(J(B.db, uidO, 'csv-nt-1')))
    await denied(setDoc(J(B.db, uidO, 'csv-nt-b1'), record('ninjatrader-csv', { platform: 'ninjatrader' })))
    await denied(updateDoc(J(B.db, uidO, 'csv-nt-1'), { setupTag: 'x' }))
    await denied(updateDoc(J(B.db, uidO, 'csv-nt-1'), { outcomeRecorded: true }))
  })
})

describe('immutable provenance and CSV figures (both sources)', () => {
  it('the source can never be relabelled (NinjaTrader -> Tradovate, or back)', async () => {
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { source: 'tradovate-csv' }))
    await denied(updateDoc(J(O.db, uidO, 'csv-tv-1'), { source: 'ninjatrader-csv' }))
  })
  it('the CSV figures, fills and platform are fixed once stored', async () => {
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { 'roundTrip.grossPnl': 100 }))
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { instrument: 'NQZ6' }))
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { importedFillIds: ['ninjatrader:A1'] }))
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { 'csvSource.platform': 'tradovate' }))
  })
  it('the owner confirms a NinjaTrader trip IN PLACE (same confirmation rules as Tradovate)', async () => {
    const stored = { id: 'csv-nt-1', ...record('ninjatrader-csv', { platform: 'ninjatrader' }) }
    const v = validateCsvConfirm(stored, { ruleAdherence: true, stop: '20995' })
    expect(v.ok).toBe(true)
    expect(v.value).toMatchObject({ pointValue: 2, riskPts: 5, riskUsd: 20, grossPnl: 10 })
    const patch = confirmPatch(v.value, 1)
    await updateDoc(J(O.db, uidO, 'csv-nt-1'), { ...patch, csvConfirm: { ...patch.csvConfirm, confirmedAt: serverTimestamp() } })
    expect((await getDoc(J(O.db, uidO, 'csv-nt-1'))).data().csvConfirm.ruleAdherence).toBe(true)
    // a confirmation whose gross is not the CSV's is refused
    const bad = confirmPatch({ ...v.value, grossPnl: 99 }, 2)
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-1'), { ...bad, csvConfirm: { ...bad.csvConfirm, confirmedAt: serverTimestamp() } }))
  })
})

describe('evaluation scoping (workspace mode)', () => {
  let E1, E2
  it('a create is stamped with the ACTIVE evaluation; an archived one is refused', async () => {
    const ws = workspaceStoreFor(O.db)
    const p = planSetup({ revision: 1, activeId: 'h-primary', histories: [{ id: 'h-primary', label: 'Eval A', type: 'tpt-eval', status: 'active', createdAt: null, archivedAt: null, broker: null }] }, {})
    E1 = p.registry.activeId
    await ws.writeRegistry(uidO, p.registry, 0)
    await setDoc(J(O.db, uidO, 'csv-nt-e1'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:E1a', 'ninjatrader:E1b'], evalId: E1 }))
    await denied(setDoc(J(O.db, uidO, 'csv-nt-noeval'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:N1', 'ninjatrader:N2'] })))
    const f = planStartFresh(p.registry, { label: 'Eval B', type: 'tpt-eval' })
    E2 = f.id
    await ws.writeRegistry(uidO, f.registry, 1)
    await denied(setDoc(J(O.db, uidO, 'csv-nt-old'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:O1', 'ninjatrader:O2'], evalId: E1 })))
    await setDoc(J(O.db, uidO, 'csv-nt-e2'), record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:E2a', 'ninjatrader:E2b'], evalId: E2 }))
  })
  it('a record of the archived evaluation is read-only; the same update on the active evaluation\'s record is accepted', async () => {
    await denied(updateDoc(J(O.db, uidO, 'csv-nt-e1'), { setupTag: 'later' }))
    await updateDoc(J(O.db, uidO, 'csv-nt-e2'), { setupTag: 'later' })
    expect(E2).not.toBe(E1)
    activeEval = E2
  })
})

describe('after a reset: no CSV-sourced record of either platform can be recreated', () => {
  it('both sources are refused once the reset exists (gen 1)', async () => {
    await adminSet(`users/${uidO}/meta/reset`, { state: 'done', generation: 1 })
    const gen = { gen: 1, genAt: serverTimestamp(), evalId: activeEval }
    // positive control: the same generation fields on a MANUAL entry of the active evaluation are accepted — so each refusal
    // below is the post-reset CSV rule, not a missing evaluation or generation
    await setDoc(J(O.db, uidO, 'manual-after-reset'), { source: 'manual-entry', outcome: { pnl: 1 }, createdAt: serverTimestamp(), ...gen })
    await denied(setDoc(J(O.db, uidO, 'csv-nt-r1'), { ...record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:R1', 'ninjatrader:R2'] }), ...gen }))
    await denied(setDoc(J(O.db, uidO, 'nt-plain-id'), { ...record('ninjatrader-csv', { platform: 'ninjatrader', fills: ['ninjatrader:R3', 'ninjatrader:R4'] }), ...gen }))
    await denied(setDoc(J(O.db, uidO, 'csv-tv-r1'), { ...record('tradovate-csv', { fills: ['211', '212'] }), ...gen }))
  })
})
