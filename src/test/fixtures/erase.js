// Erase tests — SYNTHETIC fixtures only: a fake-IndexedDB device with Lab histories for two sign-ins, and an in-memory
// Firestore double that enforces the CURRENT rules' shape (owner-only paths; journal deletable; shadow / fills
// create-only; meta denied unless `proposedRules`). The real rules are exercised separately on the emulator.
import { emptyState, setDecisions, setDayFee } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { confirmIdea, annotateTrip } from '../../review/ideas.js'
import { createAutosave } from '../../review/autosave.js'
import { createHistoryManager, PRIMARY_HISTORY_ID, historyDbName } from '../../review/histories.js'
import { openLocalHistory } from '../../review/localHistory.js'
import { LEGACY_DB_NAME } from '../../review/localHistory.js'
import { importText, toCsv, row } from './review/fixtures.js'

const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
const MON = '10/05/2026', TUE = '10/06/2026'
export const ROWS = [
  r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: `${MON} 10:00:00`, st: `${MON} 10:05:00` }),
  r({ buy: '200', sell: '201', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: `${TUE} 10:00:00`, st: `${TUE} 10:03:00` }),
]
export const settle = (ms = 30) => new Promise((res) => setTimeout(res, ms))
const T0 = Date.parse('2026-10-22T21:00:00.000Z')
export const clock = () => { let t = T0; return () => new Date((t += 1000)) }

export function richState(label = 'Eval 2') {
  let s = importText(emptyState(), toCsv(ROWS), { fileName: 'synthetic.csv', accountLabel: label }).state
  s = setDayFee(s, '2026-10-05', 425)
  const lab = deriveLab(s)
  const c = confirmIdea(s.decisions, [lab.trips[0].tripKey], lab.tripsByKey)
  const n = annotateTrip(c.decisions, lab.trips[0].tripKey, { plannedStop: '4999.00' })
  return setDecisions(s, n.decisions)
}

export async function saveHistory(idb, scope, id = PRIMARY_HISTORY_ID, state = richState()) {
  const a = createAutosave({ idb, scope, dbName: historyDbName(scope, id), channel: null, commit: 'test', now: clock(), legacy: false })
  await a.start()
  await a.request({ lab: state, baseline: {} })
  for (let i = 0; i < 40 && a.state.save !== 'saved'; i++) await settle(20)
  if (a.state.save !== 'saved') throw new Error('fixture save failed: ' + a.state.save + ' ' + a.state.error)
  await a.close()
}

// A device where `scope` has: a saved original history, archived by "Start fresh account", and a second (current)
// history with trades too. -> the new current history id
export async function seedTwoHistories(idb, scope) {
  await saveHistory(idb, scope)
  const m = createHistoryManager({ scope, idb, now: clock(), channelName: null })
  await m.start()
  const r1 = await m.startFresh({ label: 'Fresh synthetic', type: 'tpt-eval', previousLabel: 'Old synthetic', previousType: 'tpt-eval' }, () => Promise.resolve({ ok: true, historyId: null, localRevision: null }))
  if (!r1.ok) throw new Error('fixture startFresh failed: ' + r1.message)
  m.close()
  await saveHistory(idb, scope, r1.id, richState('Eval 3'))
  return r1.id
}

// the first candidate's unscoped copy (any record is enough for presence)
export async function seedLegacy(idb) {
  await new Promise((res, rej) => {
    const req = idb.open(LEGACY_DB_NAME, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore('history', { keyPath: 'id' }); req.result.createObjectStore('quarantine', { autoIncrement: true }) }
    req.onsuccess = () => { const db = req.result; const tx = db.transaction(['history'], 'readwrite'); tx.objectStore('history').put({ id: 'current', storeSchema: 1, localRevision: 1, archiveText: '{}' }); tx.oncomplete = () => { db.close(); res() } }
    req.onerror = () => rej(req.error)
  })
}

export async function dbNames(idb) { return (await idb.databases()).map((d) => d.name).sort() }
export async function openPrimary(idb, scope) { return openLocalHistory(idb, historyDbName(scope, PRIMARY_HISTORY_ID)) }

// ---- in-memory Firestore double ------------------------------------------------------------------------------
// data: Map<path, object>. Paths 'users/<uid>/<col>/<id>'. authUid: who the client is signed in as.
export function fakeFirestore({ authUid, proposedRules = false, failDeleteAfter = null } = {}) {
  const data = new Map()
  let deletes = 0
  const deny = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })
  const isOwner = (uid) => authUid && uid === authUid
  const parse = (path) => { const p = path.split('/'); return { uid: p[1], col: p[2], id: p[3] } }
  const canRead = (path) => { const { uid, col } = parse(path); return isOwner(uid) && (['journal', 'shadow', 'fills'].includes(col) || (proposedRules && col === 'meta')) }
  const canDelete = (path) => { const { uid, col } = parse(path); return isOwner(uid) && (col === 'journal' || (proposedRules && (col === 'shadow' || col === 'fills' || col === 'meta'))) }
  const canSet = (path) => { const { uid, col } = parse(path); return isOwner(uid) && (col === 'journal' || (proposedRules && col === 'meta')) }
  const db = { fake: true }
  const docsIn = (colPath) => [...data.keys()].filter((k) => k.startsWith(colPath + '/') && k.slice(colPath.length + 1).indexOf('/') === -1).sort()
  const fs = {
    db,
    collection: (_db, ...seg) => ({ path: seg.join('/') }),
    doc: (_db, ...seg) => ({ path: seg.join('/'), id: seg[seg.length - 1] }),
    limit: (n) => ({ limit: n }),
    query: (c, l) => ({ path: c.path, limit: l.limit }),
    async getDocs(q) {
      if (!canRead(q.path + '/x')) throw deny()
      const keys = docsIn(q.path).slice(0, q.limit ?? Infinity)
      return { size: keys.length, docs: keys.map((k) => ({ id: k.split('/').pop(), data: () => data.get(k) })) }
    },
    async getCountFromServer(c) {
      if (!canRead(c.path + '/x')) throw deny()
      return { data: () => ({ count: docsIn(c.path).length }) }
    },
    writeBatch() {
      const ops = []
      return {
        delete(ref) { ops.push(ref.path) },
        async commit() {
          for (const p of ops) if (!canDelete(p)) throw deny()
          // a batch is atomic: it fails whole (a dropped connection) or applies whole
          if (failDeleteAfter != null && deletes + ops.length > failDeleteAfter) throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
          for (const p of ops) { data.delete(p); deletes++ }
        },
      }
    },
    async getDoc(ref) { if (!canRead(ref.path)) throw deny(); const v = data.get(ref.path); return { exists: () => v !== undefined, data: () => v } },
    async setDoc(ref, v) { if (!canSet(ref.path)) throw deny(); data.set(ref.path, { ...v }) },
  }
  return {
    fs, data,
    // admin seeding (bypasses rules, like the Functions' Admin SDK)
    seed(uid, col, n, prefix = 'd') { for (let i = 0; i < n; i++) data.set(`users/${uid}/${col}/${prefix}${i}`, { synthetic: true, i }) },
    countOf(uid, col) { return docsIn(`users/${uid}/${col}`).length },
    setFailDeleteAfter(n) { failDeleteAfter = n },
  }
}

// ---- in-memory SERVER RESET double ---------------------------------------------------------------------------
// Mirrors the resetTradingData contract (functions/reset.js; the real handler is exercised on the emulator):
// preview, owner-only, exact phrase, stale preview / grown counts refused BEFORE anything is claimed, generation +1
// per reset, idempotent per requestId, a failed run resumed by the same (or a new) requestId, the meta doc the
// owner may read. Counts only — there is no record content to leak.
// fail(kind): 'incomplete' (claimed, a store left non-empty) | 'unknown' (claimed + deleted, the answer lost) |
//             { refuse: code } (refused before the claim)
// targets: the stores the reset deletes (default fills + journal — the Shadow Ledger is KEPT until its LAW amendment is
// adopted). positions: what the broker shows ('flat' | 'open' | 'unknown'); 'unknown' needs confirmFlat.
// importOff (§25): the server's broker-import policy is off — no position checks, one run straight to 'done' (NOT broker
// verified, sealMode 'import-off'). strictBackup: the backup's counts must equal the live counts (as the real server);
// otherwise only its presence and shape are checked (the real server's count check is tested in functions/ + emulator).
export function fakeResetServer({ authUid, owner = 'synthetic-owner-a', phrase = 'ERASE ALL MY TRADING DATA', targets = ['fills', 'journal'], positions = 'unknown', brokerSeals = true, importOff = false, strictBackup = false } = {}) {
  // brokerSeals: whether the account poll can SEAL a sealing reset (broker reachable) — else only the attested seal
  const counts = new Map()
  const meta = new Map()
  const calls = []
  let failNext = null
  let reauthOk = true
  const get = (uid, k) => counts.get(`${uid}/${k}`) || 0
  const ALL = ['fills', 'journal', 'shadow']
  const KEYS = targets
  const logIds = []
  let pos = positions
  let sealBlocked = null
  const now = (keys = KEYS) => Object.fromEntries(keys.map((k) => [k, get(owner, k)]))
  const reply = (status, body) => ({ status, body })
  let writes = 0 // every seed / edit of a targeted store
  const fpNow = () => writes.toString(16).padStart(64, '0')
  async function call(body) {
    calls.push(JSON.parse(JSON.stringify(body)))
    if (authUid !== owner) return reply(403, { error: 'forbidden' })
    const m = meta.get(owner) || { generation: 0, state: 'none', requestId: null }
    // §25 fin MEDIUM: the content fingerprint (here: a version counter bumped by every write to a targeted store)
    if (body.action === 'backup-begin') return reply(200, { fingerprint: fpNow(), counts: now(ALL) })
    if (body.action === 'preview') return reply(200, { generation: m.generation, state: m.state, requestId: ['running', 'failed', 'sealing'].includes(m.state) ? m.requestId : null, counts: now(ALL), targets: [...KEYS], broker: importOff ? 'unknown' : pos, sealBlocked: m.state === 'sealing' ? sealBlocked : null, importOff, importFromAt: m.importFromAt || null })
    if (body.action === 'seal') {
      if (body.attestBrokerUnavailableFlat !== true) return reply(400, { error: 'attestation-required' })
      // fin M2c: an attestation never overrides a broker that can be read
      if (pos === 'open') return reply(409, { error: 'open-position' })
      if (pos === 'flat' && sealBlocked !== 'fills-unavailable') return reply(409, { error: 'broker-available' })
      if (pos === 'flat') { sealNow('owner-attested-fills-unavailable'); return reply(200, { ok: true, state: 'done', generation: m.generation }) }
      if (m.state === 'sealing' && m.requestId === body.requestId) { sealNow('owner-attested-broker-unavailable'); return reply(200, { ok: true, state: 'done', generation: m.generation }) }
      return reply(409, { error: 'seal-refused' })
    }
    if (failNext && failNext.refuse) { const c = failNext.refuse; failNext = null; return reply(c === 'reauth-required' ? 401 : 409, { error: c }) }
    if (!reauthOk) return reply(401, { error: 'reauth-required' })
    if (typeof body.phrase !== 'string' || body.phrase.trim() !== phrase) return reply(400, { error: 'wrong-phrase' })
    if (m.state === 'done' && m.requestId === body.requestId) return reply(200, { ok: true, state: 'done', generation: m.generation, requestId: m.requestId, stores: m.stores, idempotent: true })
    if (m.state === 'sealing') return m.requestId === body.requestId ? reply(202, { ok: false, state: 'sealing', generation: m.generation, requestId: m.requestId, stores: m.stores }) : reply(409, { error: 'reset-sealing' })
    if (logIds.includes(body.requestId)) return reply(409, { error: 'request-replayed', generation: m.generation })
    const shownT = body.expected && body.expected.targets
    if (!Array.isArray(shownT) || [...shownT].sort().join() !== [...KEYS].sort().join()) return reply(409, { error: 'targets-mismatch', targets: [...KEYS] })
    const resume = m.state === 'failed' || m.state === 'running'
    // §25: every claiming run (new or resumed) needs the verified backup
    const bk = body.backup
    if (!bk || bk.verified !== true || !/^[0-9a-f]{64}$/.test(String(bk.sha256)) || !/^[0-9a-f]{64}$/.test(String(bk.fingerprint)) || !bk.counts) return reply(400, { error: 'backup-required' })
    if (strictBackup && bk.fingerprint !== fpNow()) return reply(409, { error: 'backup-stale', generation: m.generation })
    if (strictBackup && ALL.some((k) => bk.counts[k] !== get(owner, k))) return reply(409, { error: 'backup-mismatch', counts: now(ALL), generation: m.generation, stores: ALL.filter((k) => bk.counts[k] !== get(owner, k)) })
    if (!importOff && !resume && pos === 'open') return reply(409, { error: 'open-position', generation: m.generation })
    if (!importOff && !resume && pos !== 'flat' && body.confirmFlat !== true) return reply(409, { error: 'position-unknown', generation: m.generation })
    if (!resume && body.expected.generation !== m.generation) return reply(409, { error: 'stale-preview', generation: m.generation })
    const c = now()
    if (!resume && KEYS.some((k) => c[k] > body.expected.counts[k])) return reply(409, { error: 'changed', counts: c, generation: m.generation })
    const generation = resume ? m.generation : m.generation + 1
    const before = resume ? m.before : c
    const deleted = Object.fromEntries(KEYS.map((k) => [k, (resume ? m.deleted[k] : 0) + get(owner, k)]))
    for (const k of KEYS) counts.set(`${owner}/${k}`, 0)
    const kind = failNext; failNext = null
    if (kind === 'incomplete') counts.set(`${owner}/journal`, 2)
    const stores = KEYS.map((k) => ({ key: k, before: before[k], deleted: deleted[k], after: get(owner, k), status: get(owner, k) === 0 ? 'verified-empty' : 'not-empty', reason: null }))
    const complete = stores.every((s) => s.after === 0)
    const positionBasis = importOff ? 'import-off' : pos === 'flat' ? 'broker-flat' : 'owner-attested-broker-unavailable'
    const cutoffAt = resume && m.cutoffAt ? m.cutoffAt : new Date().toISOString()
    if (importOff && complete) {
      // §25: one run to done — NOT broker-verified, with the future import boundary (a fixed synthetic time here)
      const importFromAt = '2026-10-26T22:00:00.000Z'
      meta.set(owner, { generation, state: 'done', requestId: body.requestId, before, deleted, stores, positionBasis, cutoffAt, sealAt: new Date().toISOString(), sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false, importFromAt, backup: { sha256: bk.sha256, counts: bk.counts } })
      logIds.push(body.requestId)
      if (kind === 'unknown') throw new Error('network dropped')
      return reply(200, { ok: true, state: 'done', generation, requestId: body.requestId, stores, sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false, importFromAt })
    }
    meta.set(owner, { generation, state: complete ? 'sealing' : 'failed', requestId: body.requestId, before, deleted, stores, positionBasis, cutoffAt })
    if (kind === 'unknown') throw new Error('network dropped') // the server finished; the answer was lost
    return complete ? reply(202, { ok: false, state: 'sealing', generation, requestId: body.requestId, stores }) : reply(500, { error: 'reset-incomplete', ok: false, state: 'failed', generation, requestId: body.requestId, stores })
  }
  function sealNow(mode) {
    const m = meta.get(owner)
    // doc §22 / ruling 3: a broker seal verifies the flat boundary; an owner-attested one rests on the statement
    const basis = mode === 'broker-listed' ? 'broker-read' : mode === 'owner-attested-fills-unavailable' ? 'fresh-brokerState' : 'owner-statement'
    meta.set(owner, { ...m, state: 'done', sealMode: mode, sealAt: new Date().toISOString(), boundaryBasis: basis, boundaryVerified: basis !== 'owner-statement' })
    logIds.push(m.requestId)
  }
  return {
    call, calls, counts,
    // the account poll: seals a sealing reset with the broker's identities (when the broker is reachable)
    async pollBroker() { calls.push({ action: 'poll' }); const m = meta.get(owner); if (brokerSeals && m && m.state === 'sealing') sealNow('broker-listed'); return { connected: brokerSeals } },
    readMetaDoc: async () => { if (authUid !== owner) throw Object.assign(new Error('denied'), { code: 'permission-denied' }); const m = meta.get(owner); return m ? { generation: m.generation, state: m.state, requestId: m.requestId, cutoffAt: m.cutoffAt, sealAt: m.sealAt || null, sealMode: m.sealMode || null, positionBasis: m.positionBasis || null, boundaryBasis: m.boundaryBasis || null, boundaryVerified: m.boundaryVerified === true, importFromAt: m.importFromAt || null } : null },
    // §25 the backup read (synthetic docs, one per counted record)
    async readAllForExport() {
      const col = (k) => { const n = get(owner, k); return { docs: Array.from({ length: n }, (_, i) => ({ id: `${k}-${i}`, data: { n: i } })), count: n } }
      return { journal: col('journal'), shadow: col('shadow'), fills: col('fills') }
    },
    setBrokerSeals(b) { brokerSeals = b },
    seed(uid, k, n) { counts.set(`${uid}/${k}`, get(uid, k) + n); if (uid === owner && KEYS.includes(k)) writes++ },
    // an edit of an existing record of a targeted store (counts unchanged, content changed)
    edit(uid, k) { if (uid === owner && KEYS.includes(k)) writes++ },
    countOf: get,
    meta: () => meta.get(owner) || null,
    setMeta(m) { meta.set(owner, { requestId: null, before: now(), deleted: { fills: 0, journal: 0, shadow: 0 }, stores: [], ...m }) },
    fail(k) { failNext = k },
    setReauth(ok) { reauthOk = ok },
    setPositions(p) { pos = p },
    setSealBlocked(b) { sealBlocked = b },
  }
}
