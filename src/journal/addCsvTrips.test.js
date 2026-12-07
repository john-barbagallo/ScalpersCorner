// addCsvTrips — create-if-absent transactions against an IN-MEMORY Firestore stand-in (never the real Journal).
// The stand-in models optimistic transactions like the SDK: reads are versioned, a commit whose read changed is
// retried, so two "tabs" racing on the same trade interleave for real.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const store = new Map() // path -> { data, version }
const faults = { beforeCommit: new Set(), afterCommit: new Set() }
let commits = 0
vi.mock('../firebase.js', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  doc: (_db, ...parts) => ({ path: parts.join('/') }),
  addDoc: async () => { throw new Error('addDoc must not be used by CSV sync') },
  updateDoc: async () => { throw new Error('updateDoc must not be used by CSV sync') },
  deleteDoc: async () => { throw new Error('deleteDoc must not be used by CSV sync') },
  onSnapshot: () => () => {}, query: () => ({}), orderBy: () => ({}),
  serverTimestamp: () => '__server_ts__',
  runTransaction: async (_db, fn) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const reads = new Map(), writes = new Map()
      const tx = {
        get: async (ref) => {
          await Promise.resolve() // let another transaction interleave
          const cur = store.get(ref.path)
          reads.set(ref.path, cur ? cur.version : 0)
          return { exists: () => Boolean(cur), data: () => (cur ? cur.data : undefined) }
        },
        set: (ref, data) => { writes.set(ref.path, data) },
        update: () => { throw new Error('update must not be used by CSV sync') },
      }
      const result = await fn(tx)
      await Promise.resolve()
      const stale = [...reads].some(([p, v]) => (store.get(p) ? store.get(p).version : 0) !== v)
      if (stale) continue // contention: retry with fresh reads
      for (const p of writes.keys()) if (faults.beforeCommit.has(p)) { faults.beforeCommit.delete(p); throw Object.assign(new Error('unavailable'), { code: 'unavailable' }) }
      for (const [p, data] of writes) { store.set(p, { data, version: (store.get(p) ? store.get(p).version : 0) + 1 }); commits++ }
      for (const p of writes.keys()) if (faults.afterCommit.has(p)) { faults.afterCommit.delete(p); throw Object.assign(new Error('deadline-exceeded'), { code: 'deadline-exceeded' }) }
      return result
    }
    throw Object.assign(new Error('aborted'), { code: 'aborted' })
  },
}))

const { addCsvTrips } = await import('./firestore.js')
const { csvJournalDoc } = await import('./csvSync.js')
const { journalCandidates } = await import('../review/journalCandidates.js')
const { deriveLab } = await import('../review/index.js')
const { emptyState } = await import('../review/store.js')
const { BRACKETED_CSV, importText } = await import('../test/fixtures/review/fixtures.js')

const st = importText(emptyState(), BRACKETED_CSV).state
const cands = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports }).candidates
const docs = cands.slice(0, 3).map((c) => ({ id: c.syncId, data: csvJournalDoc(c, { historyId: 'h1' }) }))
const path = (id) => `users/u1/journal/${id}`

beforeEach(() => { store.clear(); faults.beforeCommit.clear(); faults.afterCommit.clear(); commits = 0 })

describe('addCsvTrips', () => {
  it('creates each approved trade once, with createdAt (so the Journal list shows it) and its provenance', async () => {
    const r = await addCsvTrips('u1', docs)
    expect(r.map((x) => x.status)).toEqual(['created', 'created', 'created'])
    const d = store.get(path(docs[0].id)).data
    expect(d.createdAt).toBe('__server_ts__')
    expect(d.csvSource.fingerprint).toBe(docs[0].data.csvSource.fingerprint)
  })
  it('a repeated sync writes nothing (idempotent)', async () => {
    await addCsvTrips('u1', docs)
    const before = commits
    const r = await addCsvTrips('u1', docs)
    expect(r.map((x) => x.status)).toEqual(['present', 'present', 'present'])
    expect(commits).toBe(before)
  })
  it('never overwrites an existing record or its annotations / outcome', async () => {
    store.set(path(docs[0].id), { data: { ...docs[0].data, outcome: { resultR: 2, notes: 'my note' }, setupTag: 'ORB' }, version: 1 })
    const r = await addCsvTrips('u1', [docs[0]])
    expect(r[0].status).toBe('present')
    expect(store.get(path(docs[0].id)).data.outcome).toEqual({ resultR: 2, notes: 'my note' })
    expect(store.get(path(docs[0].id)).data.setupTag).toBe('ORB')
  })
  it('a record with the same id that reads differently is reported, not changed', async () => {
    store.set(path(docs[0].id), { data: { csvSource: { fingerprint: 'older' } }, version: 1 })
    const r = await addCsvTrips('u1', [docs[0]])
    expect(r[0].status).toBe('present-different')
    expect(store.get(path(docs[0].id)).data).toEqual({ csvSource: { fingerprint: 'older' } })
  })
  it('two tabs syncing the same trades at once: each trade is created exactly once', async () => {
    const [a, b] = await Promise.all([addCsvTrips('u1', docs), addCsvTrips('u1', docs)])
    for (let i = 0; i < docs.length; i++) expect([a[i].status, b[i].status].sort()).toEqual(['created', 'present'])
    expect(commits).toBe(docs.length)
    expect(store.size).toBe(docs.length)
  })
  it('network failure before commit: that trade is "failed" (not written), the others continue; a retry adds it', async () => {
    faults.beforeCommit.add(path(docs[1].id))
    const r = await addCsvTrips('u1', docs)
    expect(r.map((x) => x.status)).toEqual(['created', 'failed', 'created'])
    expect(store.has(path(docs[1].id))).toBe(false)
    const again = await addCsvTrips('u1', docs)
    expect(again.map((x) => x.status)).toEqual(['present', 'created', 'present'])
  })
  it('ambiguous failure (written, but the reply was lost): reported "failed", and the retry finds it — never a duplicate', async () => {
    faults.afterCommit.add(path(docs[0].id))
    const r = await addCsvTrips('u1', [docs[0]])
    expect(r[0].status).toBe('failed')
    expect(store.has(path(docs[0].id))).toBe(true)
    const again = await addCsvTrips('u1', [docs[0]])
    expect(again[0].status).toBe('present')
    expect(store.size).toBe(1)
  })
  it('writes only under the owner\'s own journal path', async () => {
    await addCsvTrips('u1', docs)
    expect([...store.keys()].every((p) => /^users\/u1\/journal\/csv-[0-9a-f]{40}$/.test(p))).toBe(true)
  })
})
