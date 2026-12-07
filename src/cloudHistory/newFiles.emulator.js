// SC-R1.7 — REQUIRED acceptance for audit SC-001, against the repository's real rules (local emulators, synthetic only):
// any number of new files imported since the last sync reaches the cloud. 4 and 10 FAIL until SC-R2; they are kept failing,
// not skipped, so that readiness stays blocked (tools/release/suites.mjs).
//   firebase emulators:exec --config tools/cloud-emulator/firebase.json --only firestore,auth --project demo-ch "node tools/cloud-emulator/run.cjs demo-ch newFiles"
import { it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, terminate } from 'firebase/firestore'
import { firestoreStore } from './firestoreStore.js'
import { upload, pull, commit } from './sync.js'
import { clean } from '../test/fixtures/cloudHistory.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '', AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST || '', P = process.env.GCLOUD_PROJECT || ''
if (!P.startsWith('demo-') || !/^(127\.0\.0\.1|localhost):/.test(HOST) || !/^(127\.0\.0\.1|localhost):/.test(AUTH)) throw new Error('local emulators of a demo- project only')
let app, db, uid, t = Date.parse('2026-11-24T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
beforeAll(async () => {
  app = initializeApp({ apiKey: 'demo-key', authDomain: 'localhost', projectId: P }, 'new-files')
  const auth = getAuth(app)
  connectAuthEmulator(auth, 'http://' + AUTH, { disableWarnings: true })
  db = getFirestore(app)
  const [h, port] = HOST.split(':')
  connectFirestoreEmulator(db, h, Number(port))
  uid = (await createUserWithEmailAndPassword(auth, `new-files-${Date.now()}@example.test`, 'synthetic-pass-123')).user.uid
  const rules = fs.readFileSync('firestore.rules', 'utf8').replace(/function owner\(\) \{ return '[^']+'; \}/, `function owner() { return '${uid}'; }`)
  const r = await fetch(`http://${HOST}/emulator/v1/projects/${P}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) })
  expect(r.ok).toBe(true)
}, 60000)
afterAll(async () => { await terminate(db); await deleteApp(app) })

const withNew = (n) => {
  let s = clean()
  for (let i = 0; i < n; i++) {
    const day = 10 + i, b = 910000000000 + n * 1000 + i * 10
    s = importText(s, toCsv([row({ buy: String(b + 1), sell: String(b + 2), bp: '5100.00', sp: '5101.00', pnl: '$50.00', bt: `04/${day}/2026 10:00:00`, st: `04/${day}/2026 10:05:00` })]), { fileName: `n${n}-${i}.csv` }).state
  }
  return s
}
for (const n of [1, 3, 4, 10]) {
  it(`${n} new file(s) since the last sync reach the cloud`, async () => {
    const store = firestoreStore(db), id = 'th-' + n.toString(16).repeat(32).slice(0, 32)
    const up = await upload(store, { uid, historyId: id, state: clean(), device: 'pc', now })
    expect(up.ok).toBe(true)
    const state = withNew(n)
    const pulled = await pull(store, uid, id)
    let out
    try { out = await commit(store, uid, id, { state, base: pulled.base || up.base, baseline: {} }, { device: 'pc', now }) } catch (e) { out = { refused: e.code || e.message } }
    expect(out.refused).toBeUndefined()
    const back = await pull(store, uid, id)
    expect(back.state.imports.length).toBe(state.imports.length)
  }, 60000)
}
