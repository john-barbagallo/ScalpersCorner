// CLOUD HISTORY P2 — INCREMENTAL READS. A device keeps the cloud parts it has already read (evidence is immutable; records
// carry the head revision they were written at, `headRev`), so a later read fetches only: the head (1 read), the records
// written after the cached revision (`headRev > n`), and evidence the head lists that is not cached yet.
// SC-R2 (audit SC-011): only a read that VERIFIES against its own head (the assembled payload's fingerprint, no record newer
// than the head) is ever kept. A read that does not verify is never kept and is done again — from the cloud, not from the
// cache — in the same call: an incomplete read or a head that moved meanwhile heals itself. What still does not verify is
// returned as it is; the caller (codec.rebuild) refuses it. The cache is never trusted for correctness.
// kv: { get(key) -> Promise<value|null>, set(key, value|null) -> Promise } (IndexedDB in the browser, memory in tests).
import { assemble, recordId } from './codec.js'

export const CACHE_VERSION = 1
const READ_TRIES = 3
const keyOf = (uid, hid) => `${uid}/${hid}`
const ridOf = (r) => { try { return r.rid || recordId(r) } catch { return null } }

// a complete copy's parts agree with their own head
export function readVerifies({ head, evidence, records }) {
  if (!head || head.status !== 'ready' || !head.checkpoint || !Array.isArray(head.importOrder)) return false
  if (records.some((r) => (r.headRev || 0) > head.revision)) return false // the head moved during the read
  try { const a = assemble({ head, evidence, records }); return !a.error && a.payloadSha256 === head.checkpoint.payloadSha256 } catch { return false }
}

// -> a store-like readAll(uid, hid) that reads incrementally through the cache
export function cachedReader(store, kv) {
  const forget = async (uid, hid) => { try { await kv.set(keyOf(uid, hid), null) } catch { /* nothing kept */ } }
  async function keep(uid, hid, { head, evidence, records }) {
    const ev = {}, rs = {}
    for (const id of head.importOrder) { const e = evidence.find((x) => (x.id || x.importId) === id); if (e) ev[id] = e }
    for (const r of records) { const id = ridOf(r); if (id) rs[id] = r }
    try { await kv.set(keyOf(uid, hid), { v: CACHE_VERSION, archiveId: head.archiveId, createdAt: head.createdAt || null, revision: head.revision, evidence: ev, records: rs }) } catch { /* the next read is simply fuller */ }
  }
  // the cached parts + what changed since, or null when the cache does not fit this head
  async function incremental(uid, hid) {
    if (!store.listRecordsSince || !store.getEvidenceFull) return null
    let c = null
    try { c = await kv.get(keyOf(uid, hid)) } catch { c = null }
    if (!c || c.v !== CACHE_VERSION) return null
    const head = await store.getHead(uid, hid)
    if (!head) return { head: null, evidence: [], records: [] }
    // another copy under the same id (erased + re-created) or a revision going backwards: read all
    if (head.status !== 'ready' || c.archiveId !== head.archiveId || c.createdAt !== (head.createdAt || null) || !(c.revision <= head.revision)) return null
    const records = { ...c.records }, evidence = []
    if (c.revision < head.revision) for (const r of await store.listRecordsSince(uid, hid, c.revision)) { const id = ridOf(r); if (id) records[id] = r }
    for (const id of head.importOrder || []) { const e = c.evidence[id] || await store.getEvidenceFull(uid, hid, id); if (e) evidence.push(e) }
    return { head, evidence, records: Object.values(records), fresh: c.revision < head.revision || (head.importOrder || []).some((id) => !c.evidence[id]) }
  }
  async function readFull(uid, hid) {
    let all = null
    for (let i = 0; i < READ_TRIES; i++) {
      all = await store.readAll(uid, hid)
      if (!all.head || all.head.status !== 'ready') { await forget(uid, hid); return all }
      if (readVerifies(all)) { await keep(uid, hid, all); return all }
      // read again only if the copy changed while it was read
      const again = await store.getHead(uid, hid)
      if (again && again.revision === all.head.revision) break
    }
    await forget(uid, hid)
    return all
  }
  async function readAll(uid, hid) {
    const inc = await incremental(uid, hid)
    if (inc && !inc.head) { await forget(uid, hid); return inc }
    if (inc && readVerifies(inc)) {
      const { fresh, ...parts } = inc
      if (fresh) await keep(uid, hid, parts)
      return parts
    }
    return readFull(uid, hid)
  }
  return { readAll, readFull, drop: forget }
}

export function memoryKV() {
  const m = new Map()
  return { get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), set: async (k, v) => { if (v == null) m.delete(k); else m.set(k, JSON.stringify(v)) }, _m: m }
}

// IndexedDB key-value (one small database per signed-in scope); any failure behaves as an empty cache
export function idbKV(idb, name) {
  let dbp = null
  const open = () => (dbp = dbp || new Promise((resolve) => {
    let req
    try { req = idb.open(name, 1) } catch { resolve(null); return }
    req.onupgradeneeded = () => { try { req.result.createObjectStore('kv') } catch { /* exists */ } }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
    req.onblocked = () => resolve(null)
  }))
  const tx = async (mode, fn) => {
    const db = await open()
    if (!db) return null
    return new Promise((resolve) => {
      try {
        const t = db.transaction(['kv'], mode); const s = t.objectStore('kv'); let out = null
        const r = fn(s); if (r) r.onsuccess = () => { out = r.result === undefined ? null : r.result }
        t.oncomplete = () => resolve(out); t.onerror = () => resolve(null); t.onabort = () => resolve(null)
      } catch { resolve(null) }
    })
  }
  return {
    get: (k) => tx('readonly', (s) => s.get(k)),
    set: (k, v) => tx('readwrite', (s) => (v == null ? s.delete(k) : s.put(v, k))),
  }
}
