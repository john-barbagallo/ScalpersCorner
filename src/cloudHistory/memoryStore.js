// CLOUD HISTORY — an in-memory store that REFUSES WHAT THE FIRESTORE RULES REFUSE (firestore.rules, histories): shapes,
// sizes, create-only evidence and parts, record and head changes only in one revision-checked step, at most 3 new files per
// head revision. For unit tests and "device" simulations; firestoreStore.js is the real one (integrity.emulator.js runs the
// same cases against the rules). Not modelled: membership, reset generations, the active evaluation (emulator only).
import { LIMITS } from './limits.js'

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))
const HEX = /^[0-9a-f]{64}$/, TH = /^th-[0-9a-f]{32}$/
const int = Number.isSafeInteger
const str = (s, max, min = 0) => typeof s === 'string' && s.length >= min && s.length <= max
const deny = (why) => { const e = new Error(`refused by the rules: ${why}`); e.code = 'permission-denied'; throw e }
const need = (ok, why) => { if (!ok) deny(why) }
const HEAD_KEYS = ['schema', 'archiveId', 'evalId', 'status', 'revision', 'device', 'createdAt', 'updatedAt', 'savedAt', 'schemaVersion', 'importOrder', 'shape', 'orphanConflicts', 'checkpoint', 'payloadSha256', 'gen', 'genAt', 'resetAck']
const RECORD_KEYS = ['rid', 'kind', 'key', 'json', 'pos', 'rev', 'headRev', 'deleted', 'device', 'gen', 'genAt']
const only = (o, keys) => Object.keys(o).filter((k) => o[k] != null).every((k) => keys.includes(k))
const jsonLen = (v) => (v == null ? 0 : JSON.stringify(v).length)

function headShape(d, th) {
  need(only(d, HEAD_KEYS) && d.schema === 1 && d.archiveId === th && int(d.revision) && ['uploading', 'ready', 'archived'].includes(d.status) && str(d.device, LIMITS.DEVICE), 'head shape')
  need(d.importOrder == null || (Array.isArray(d.importOrder) && d.importOrder.length <= LIMITS.IMPORTS), 'import list')
  need(jsonLen(d.shape) <= LIMITS.SHAPE_JSON && jsonLen(d.orphanConflicts) <= LIMITS.ORPHAN_JSON && jsonLen(d.checkpoint) <= LIMITS.CHECKPOINT_JSON, 'head size')
  need(d.payloadSha256 == null || HEX.test(d.payloadSha256), 'fingerprint')
}
function recordShape(d, id) {
  need(only(d, RECORD_KEYS) && d.rid === id && str(d.kind, LIMITS.RECORD_KIND, 1) && str(d.key, LIMITS.RECORD_KEY) && str(d.json, LIMITS.RECORD_JSON), 'record shape or size')
  need(int(d.rev) && int(d.headRev) && typeof d.deleted === 'boolean' && (d.pos == null || int(d.pos)) && str(d.device, LIMITS.DEVICE), 'record fields')
}

export function memoryStore() {
  const db = new Map() // `${uid}/${th}` -> { head, evidence: Map, chunks: Map, records: Map }
  const h = (uid, th) => { const k = `${uid}/${th}`; if (!db.has(k)) db.set(k, { head: null, evidence: new Map(), chunks: new Map(), records: new Map() }); return db.get(k) }
  const exists = (msg) => need(false, msg) // a create of what exists is an update to the rules: refused
  const open = (x) => need(x.head && ['uploading', 'ready'].includes(x.head.status), 'no open history')
  let failNext = null // test hook: make the next commit throw as if the connection dropped
  const watchers = []
  const notify = (uid, th) => { const x = db.get(`${uid}/${th}`); for (const w of watchers) if (w.k === `${uid}/${th}`) w.cb(x && x.head ? clone(x.head) : null) }
  function headUpdate(x, next) {
    const cur = x.head
    need(['uploading', 'ready'].includes(cur.status) && next.revision === cur.revision + 1 && ['ready', 'archived'].includes(next.status), 'head revision or status')
    need(next.status !== 'ready' || (Array.isArray(next.importOrder) && next.shape && next.checkpoint && next.payloadSha256), 'a ready head needs its checkpoint')
    if (cur.status !== 'ready') return
    const a = cur.importOrder || [], b = next.importOrder || []
    need(b.length >= a.length && b.length <= a.length + LIMITS.NEW_FILES && a.every((id, i) => b[i] === id), 'the import list grows by at most 3 and never changes')
    b.slice(a.length).forEach((id, i) => need(HEX.test(id) && !b.slice(0, a.length + i).includes(id) && x.evidence.has(id), 'a new file must exist and be new'))
  }
  return {
    _db: db,
    failNextCommit(msg = 'network lost (test)') { failNext = msg },
    async getHead(uid, th) { return clone(h(uid, th).head) },
    async listHeads(uid) { return [...db.entries()].filter(([k, v]) => k.startsWith(`${uid}/`) && v.head).map(([, v]) => clone(v.head)) },
    async createHead(uid, th, head) {
      const x = h(uid, th); if (x.head) exists('head exists')
      need(TH.test(th), 'history id'); headShape(head, th); need(head.status === 'uploading' && head.revision === 0, 'a head starts uploading at revision 0')
      x.head = clone(head)
    },
    async getEvidence(uid, th, id) { return clone(h(uid, th).evidence.get(id)) || null },
    async createEvidence(uid, th, e) {
      const x = h(uid, th); if (x.evidence.has(e.id)) exists('evidence exists')
      open(x); need(only(e, ['id', 'importId', 'accountLabel', 'bytes', 'sha256', 'chunkCount', 'device', 'gen', 'genAt']) && HEX.test(e.id) && HEX.test(e.importId) && e.sha256 === e.id && str(e.accountLabel, LIMITS.ACCOUNT_LABEL, 1) && int(e.chunkCount) && e.chunkCount >= 1 && e.chunkCount <= LIMITS.CHUNKS && int(e.bytes) && e.bytes >= 0, 'evidence shape')
      x.evidence.set(e.id, clone(e))
    },
    async getChunk(uid, th, id, i) { return clone(h(uid, th).chunks.get(`${id}/${i}`)) || null },
    async createChunk(uid, th, id, c) {
      const x = h(uid, th); const k = `${id}/${c.i}`; if (x.chunks.has(k)) exists('chunk exists')
      open(x); const e = x.evidence.get(id)
      need(e && int(c.i) && c.i >= 0 && c.i < e.chunkCount && str(c.data, 200_000) && HEX.test(c.sha256), 'part shape or place')
      x.chunks.set(k, clone(c))
    },
    async listRecords(uid, th) { return [...h(uid, th).records.values()].map(clone) },
    // P2 incremental reads: the records written after a head revision, and one evidence document with its parts
    async listRecordsSince(uid, th, rev) { return [...h(uid, th).records.values()].filter((r) => (r.headRev || 0) > rev).map(clone) },
    async getEvidenceFull(uid, th, id) { const x = h(uid, th); const e = x.evidence.get(id); return e ? { ...clone(e), chunks: [...x.chunks.entries()].filter(([k]) => k.startsWith(`${id}/`)).map(([, c]) => clone(c)) } : null },
    // P2: the head's changes (the in-memory "listener" for two-device tests); -> unsubscribe
    watchHead(uid, th, cb) { const k = `${uid}/${th}`; watchers.push({ k, cb }); return () => { const i = watchers.findIndex((w) => w.cb === cb); if (i >= 0) watchers.splice(i, 1) } },
    async createRecord(uid, th, id, r) {
      const x = h(uid, th); if (x.records.has(id)) exists('record exists')
      open(x); recordShape(r, id)
      // outside a head step a record is created only while the first copy is unfinished
      need(r.rev === 1 && r.headRev === 1 && x.head.status === 'uploading', 'a record needs its head revision')
      x.records.set(id, clone(r))
    },
    async readAll(uid, th) {
      const x = h(uid, th)
      return {
        head: clone(x.head),
        evidence: [...x.evidence.values()].map((e) => ({ ...clone(e), chunks: [...x.chunks.entries()].filter(([k]) => k.startsWith(`${e.id}/`)).map(([, c]) => clone(c)) })),
        records: [...x.records.values()].map(clone),
      }
    },
    // one atomic step: the head must be at expectRevision and every record at its expectRev (0 = must not exist)
    async commit(uid, th, { expectRevision, head, records }) {
      if (failNext) { const m = failNext; failNext = null; throw new Error(m) }
      const x = h(uid, th)
      if (!x.head || x.head.revision !== expectRevision) return { ok: false, reason: 'head-moved' }
      for (const w of records) { const cur = x.records.get(w.id); if ((cur ? cur.rev : 0) !== w.expectRev) return { ok: false, reason: 'record-moved', id: w.id } }
      const { archiveId: _a, createdAt: _c, evalId: _e, schema: _s, ...changes } = head
      const next = { ...x.head, ...clone(changes) }
      headShape(next, th); headUpdate(x, next)
      for (const w of records) {
        const cur = x.records.get(w.id)
        recordShape(w.data, w.id)
        need(w.data.rev === (cur ? cur.rev + 1 : 1) && w.data.headRev === next.revision && (!cur || (cur.kind === w.data.kind && cur.key === w.data.key)), 'record revision')
      }
      for (const w of records) x.records.set(w.id, clone(w.data))
      x.head = next
      notify(uid, th)
      return { ok: true }
    },
  }
}
