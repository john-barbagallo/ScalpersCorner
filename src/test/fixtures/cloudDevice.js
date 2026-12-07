// Synthetic devices for the cloud-sync tests: each has its own IndexedDB device copy, storage, channel bus and part cache.
import { expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { memoryKV } from '../../cloudHistory/cache.js'
import { createCloudSync } from '../../cloudHistory/syncer.js'
import { enableSync, adoptOnDevice } from '../../cloudHistory/session.js'
import { mergeBoundaries } from '../../cloudHistory/boundaries.js'
import { addToOutbox, readOutbox, writeOutbox, outboxKey } from '../../cloudHistory/linkStore.js'
import { openLocalHistory, loadLocal, writeLocal } from '../../review/localHistory.js'
import { prepareArchive, parseArchive } from '../../review/archive.js'
import { historyDbName, labStorageScope, PRIMARY_HISTORY_ID } from '../../review/storageScope.js'
import { addImport, setDecisions } from '../../review/store.js'
import { annotateTrip } from '../../review/ideas.js'
import { parsePerformanceCsv } from '../../review/performance.js'
import { sha256Hex } from '../../review/sha256.js'
import { deriveLab } from '../../review/index.js'
import { rich, ARCHIVE_ID } from './cloudHistory.js'
import { toCsv, row } from './review/fixtures.js'

export const UID = 'u-synthetic-owner'
export const SCOPE = labStorageScope(UID)
export const LOCAL = PRIMARY_HISTORY_ID
export const NONE = { none: true, generation: 0 }
let t = Date.parse('2026-11-25T12:00:00Z')
export const now = () => new Date((t += 1000)).toISOString()
export const [k1, k2] = deriveLab(rich()).trips.filter((x) => x.accountLabel === 'Eval A').map((x) => x.tripKey)
export const note = (s, text, k = k1) => setDecisions(s, annotateTrip(s.decisions, k, { note: text }).decisions)
export const metaOf = (text, fileName) => ({ importId: sha256Hex(text), fileName, accountLabel: 'Eval A', timeZone: 'America/New_York' })
const day = (n) => `04/${String(1 + (n % 28)).padStart(2, '0')}/2026`
// file number n: one synthetic trade
export const fileText = (n) => toCsv([row({ sym: 'ESH6', buy: String(920000000001 + n * 10), sell: String(920000000002 + n * 10), bp: '5300.00', sp: '5301.00', pnl: '$50.00', bt: `${day(n)} 10:${String(n % 50).padStart(2, '0')}:00`, st: `${day(n)} 10:${String((n % 50) + 5).padStart(2, '0')}:00` })])
export const addFile = (state, n, name = `f${n}.csv`) => { const text = fileText(n), m = metaOf(text, name); return addImport(state, parsePerformanceCsv(text, m), m).state }
export const addFiles = (state, from, count) => { let s = state; for (let i = from; i < from + count; i++) s = addFile(s, i); return s }

export function device(name, cloud, archiveId = ARCHIVE_ID, uid = UID) {
  const idb = new IDBFactory(), mem = new Map(), chans = new Map()
  const bus = (n) => { const c = { name: n, onmessage: null, postMessage(m) { for (const o of chans.get(n) || []) if (o !== c && o.onmessage) o.onmessage({ data: m }) }, close() {} }; chans.set(n, [...(chans.get(n) || []), c]); return c }
  const d = {
    name, idb, mem, bus, timers: [], kv: memoryKV(), b: { flat: {}, other: {} },
    get: (k) => (mem.has(k) ? mem.get(k) : null), set: (k, v) => { if (v == null) mem.delete(k); else mem.set(k, v); return true },
    async read() { const { db } = await openLocalHistory(idb, historyDbName(SCOPE, LOCAL)); try { const r = await loadLocal(db); return r.kind === 'ok' ? { rec: r.record, state: parseArchive(r.record.archiveText).restored.state } : null } finally { db.close() } },
    async save(state) { // what the Lab's autosave does on this device
      const { db } = await openLocalHistory(idb, historyDbName(SCOPE, LOCAL)); const cur = await loadLocal(db)
      const p = prepareArchive(state, { archiveId, revision: (cur.kind === 'ok' ? cur.record.archiveRevision : 0) + 1, savedAt: now(), commit: 'lab' }, {})
      const w = await writeLocal(db, { expectedRevision: cur.kind === 'ok' ? cur.record.localRevision : 0, archiveText: p.text, archiveId, archiveRevision: p.archive.revision, payloadSha256: p.archive.manifest.payloadSha256, savedAt: now(), tabId: 'lab-tab' })
      db.close(); expect(w.ok).toBe(true); return p.archive.manifest.payloadSha256
    },
    import(state, n) { const text = fileText(n), meta = metaOf(text, `${name}-${n}.csv`); const o = addToOutbox(readOutbox(d.get(outboxKey(SCOPE, LOCAL))), { text, meta, at: now() }); d.set(outboxKey(SCOPE, LOCAL), writeOutbox(o.files)); return addImport(state, parsePerformanceCsv(text, meta), meta).state },
    sync(extra = {}) { return createCloudSync({ store: cloud, kv: d.kv, uid, scope: SCOPE, localId: LOCAL, idb, readMeta: async () => NONE, get: d.get, set: d.set, device: name, now, channel: bus, boundary: { read: () => d.b, merge: (c, t) => { d.b = mergeBoundaries(d.b, c, t) } }, timers: { setTimeout: (f, ms) => { d.timers.push({ f, ms }); return d.timers.length }, clearTimeout: () => {} }, ...extra }) },
  }
  return d
}
export async function pcOn(cloud, state = rich(), archiveId = ARCHIVE_ID, uid = UID) {
  const pc = device('pc', cloud, archiveId, uid)
  const sha = await pc.save(state)
  const r = await enableSync({ store: cloud, uid, historyId: archiveId, state, baseline: {}, boundary: pc.b, resetMeta: NONE, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: LOCAL, get: pc.get, set: pc.set, localSha: sha })
  expect(r).toMatchObject({ ok: true, linked: true })
  return pc
}
export async function phoneOn(cloud, name = 'phone', archiveId = ARCHIVE_ID, uid = UID) {
  const ph = device(name, cloud, archiveId, uid)
  const r = await adoptOnDevice({ store: cloud, uid, scope: SCOPE, localId: LOCAL, historyId: archiveId, idb: ph.idb, device: name, now, get: ph.get, set: ph.set, boundary: { read: () => ph.b, merge: (c, t) => { ph.b = mergeBoundaries(ph.b, c, t) } }, channel: ph.bus })
  expect(r.ok).toBe(true)
  return ph
}
