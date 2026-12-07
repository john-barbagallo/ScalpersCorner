// CLOUD HISTORY P0 — the Firestore store for the sync engine (same interface as memoryStore.js). PROTOTYPE: exercised only
// against the local emulator (cloudHistory.emulator.js); nothing in the app imports it yet. Paths:
//   users/{uid}/histories/{th}                         head
//   users/{uid}/histories/{th}/imports/{bodySha256}    evidence (create-only; keyed by the SHA-256 of its own body)
//   users/{uid}/histories/{th}/imports/{id}/chunks/{i} evidence parts (create-only)
//   users/{uid}/histories/{th}/records/{kind~key}      editable records (revision-checked, tombstones)
// There is no overwrite path: a "create" of an existing document is an update, which the rules refuse.
// SC-R2 (SC-011): every read asks the server — what a disconnected client still holds is never taken for the cloud copy.
import { doc, collection, getDocFromServer as getDoc, getDocsFromServer as getDocs, setDoc, runTransaction, serverTimestamp, query, where, onSnapshot } from 'firebase/firestore'

const H = (db, uid, th) => doc(db, 'users', uid, 'histories', th)
const E = (db, uid, th, id) => doc(db, 'users', uid, 'histories', th, 'imports', id)
const C = (db, uid, th, id, i) => doc(db, 'users', uid, 'histories', th, 'imports', id, 'chunks', String(i))
const R = (db, uid, th, id) => doc(db, 'users', uid, 'histories', th, 'records', id)

const toHead = (d) => {
  if (!d) return null
  const { shapeJson, orphanJson, checkpointJson, gen: _g, genAt: _ga, ...rest } = d
  return { ...rest, ...(shapeJson ? { shape: JSON.parse(shapeJson) } : {}), ...(orphanJson ? { orphanConflicts: JSON.parse(orphanJson) } : {}), ...(checkpointJson ? { checkpoint: JSON.parse(checkpointJson) } : {}) }
}
const fromHead = (h) => {
  const { shape, orphanConflicts, checkpoint, ...rest } = h
  return { ...rest, ...(shape ? { shapeJson: JSON.stringify(shape) } : {}), ...(orphanConflicts ? { orphanJson: JSON.stringify(orphanConflicts) } : {}), ...(checkpoint ? { checkpointJson: JSON.stringify(checkpoint) } : {}) }
}
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null))

// gen: the reset generation this tab read (0 = none ever), a number or a function returning it (P1: the app's write
// generation, src/erase/writeGen.js, read at each write): after a reset every write carries gen + genAt (rules currentGen)
export function firestoreStore(db, { gen = 0 } = {}) {
  const g = (o) => { const n = typeof gen === 'function' ? gen() : gen; return n ? { ...o, gen: n, genAt: serverTimestamp() } : o }
  return {
    async getHead(uid, th) { const s = await getDoc(H(db, uid, th)); return s.exists() ? toHead(s.data()) : null },
    async listHeads(uid) { return (await getDocs(collection(db, 'users', uid, 'histories'))).docs.map((d) => toHead(d.data())) },
    async createHead(uid, th, head) { await setDoc(H(db, uid, th), g(strip(fromHead(head)))) },
    async getEvidence(uid, th, id) { const s = await getDoc(E(db, uid, th, id)); return s.exists() ? s.data() : null },
    async createEvidence(uid, th, e) { const { id, ...rest } = e; await setDoc(E(db, uid, th, id), g(strip(rest))) },
    async getChunk(uid, th, id, i) { const s = await getDoc(C(db, uid, th, id, i)); return s.exists() ? s.data() : null },
    async createChunk(uid, th, id, c) { await setDoc(C(db, uid, th, id, c.i), g({ i: c.i, data: c.data, sha256: c.sha256 })) },
    async listRecords(uid, th) { return (await getDocs(collection(db, 'users', uid, 'histories', th, 'records'))).docs.map((d) => d.data()) },
    // P2 incremental reads (records.headRev keeps Firestore's default single-field index; only `json` is exempted)
    async listRecordsSince(uid, th, rev) { return (await getDocs(query(collection(db, 'users', uid, 'histories', th, 'records'), where('headRev', '>', rev)))).docs.map((d) => d.data()) },
    async getEvidenceFull(uid, th, id) {
      const s = await getDoc(E(db, uid, th, id))
      if (!s.exists()) return null
      return { id, ...s.data(), chunks: (await getDocs(collection(db, 'users', uid, 'histories', th, 'imports', id, 'chunks'))).docs.map((d) => d.data()).sort((a, b) => a.i - b.i) }
    },
    // P2: one listener on the head only (one read per change) -> unsubscribe
    watchHead(uid, th, cb, onError) { return onSnapshot(H(db, uid, th), (s) => cb(s.exists() ? toHead(s.data()) : null), (e) => { if (onError) onError(e) }) },
    async createRecord(uid, th, id, r) { await setDoc(R(db, uid, th, id), g(strip(r))) },
    async readAll(uid, th) {
      const hs = await getDoc(H(db, uid, th))
      if (!hs.exists()) return { head: null, evidence: [], records: [] }
      const ev = (await getDocs(collection(db, 'users', uid, 'histories', th, 'imports'))).docs.map((d) => ({ id: d.id, ...d.data() }))
      const evidence = []
      for (const e of ev) evidence.push({ ...e, chunks: (await getDocs(collection(db, 'users', uid, 'histories', th, 'imports', e.id, 'chunks'))).docs.map((d) => d.data()).sort((a, b) => a.i - b.i) })
      return { head: toHead(hs.data()), evidence, records: (await getDocs(collection(db, 'users', uid, 'histories', th, 'records'))).docs.map((d) => d.data()) }
    },
    // one transaction: head at expectRevision, each record at its expectRev; all written or none (the rules check that each
    // record's headRev is the head revision written in this same transaction)
    async commit(uid, th, { expectRevision, head, records }) {
      try { return await runTransaction(db, async (tx) => {
        const hs = await tx.get(H(db, uid, th))
        if (!hs.exists() || hs.data().revision !== expectRevision) return { ok: false, reason: 'head-moved' }
        const cur = []
        for (const w of records) cur.push(await tx.get(R(db, uid, th, w.id)))
        for (let i = 0; i < records.length; i++) if ((cur[i].exists() ? cur[i].data().rev : 0) !== records[i].expectRev) return { ok: false, reason: 'record-moved', id: records[i].id }
        for (const w of records) tx.set(R(db, uid, th, w.id), g(strip(w.data)))
        const { archiveId: _a, createdAt: _c, evalId: _e, schema: _s, ...changes } = fromHead(head)
        tx.update(H(db, uid, th), g(strip(changes)))
        return { ok: true }
      }) } catch (e) {
        // two devices at once: the rules look at the head as it is when the write arrives, so the slower one is refused as if
        // not allowed. The head says which it was: moved = rebase and try again; still the same = a real refusal.
        if (!e || e.code !== 'permission-denied') throw e
        const s = await getDoc(H(db, uid, th))
        if (s.exists() && s.data().revision !== expectRevision) return { ok: false, reason: 'head-moved' }
        throw e
      }
    },
  }
}
