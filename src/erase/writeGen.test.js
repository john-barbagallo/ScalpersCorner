// SERVER RESET — every client CREATE of journal / shadow carries the reset generation (firestore.rules refuse a stale
// one), and the reset client maps server answers to refused / failed / unknown / done. No network. SYNTHETIC data.
import { describe, it, expect, vi, afterEach } from 'vitest'

const added = []
const updates = []
const txSets = []
vi.mock('../firebase.js', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: (...p) => ({ path: p.slice(1).join('/') }), doc: (_db, ...p) => ({ path: p.join('/') }), updateDoc: async (ref, data) => { updates.push(data) }, deleteDoc: vi.fn(),
  onSnapshot: vi.fn(), query: vi.fn(), orderBy: vi.fn(), serverTimestamp: () => 'TS',
  addDoc: async (col, data) => { added.push({ col: col.path, data }) },
  runTransaction: async (_db, fn) => fn({ get: async () => ({ exists: () => false, data: () => undefined }), set: (ref, data) => txSets.push({ path: ref.path, data }) }),
}))
const { logTrade, importRoundTrip, addCsvTrips, recordOutcome } = await import('../journal/firestore.js')
const { submitCall, logExit } = await import('../shadow/firestore.js')
const { setWriteGen } = await import('./writeGen.js')
const { createResetClient } = await import('./resetClient.js')

afterEach(() => { setWriteGen(null); added.length = 0; txSets.length = 0; updates.length = 0 })
const draft = { tripKey: '1:2:3', fillIds: [1], instrument: 'MESZ6', direction: 'long', qty: 1, exitTs: '2026-10-16T14:05:00Z', stop: {} }
const callInput = { direction: 'long', entry: 5000, stop: 4995, plannedExit: 5010, setupTag: 'P1', reason: 'synthetic' }

describe('writers stamp the reset generation', () => {
  it('known generation -> every JOURNAL create carries gen + genAt (log / import / CSV sync); the Shadow Ledger writer is unchanged (ruling J)', async () => {
    setWriteGen(3)
    await logTrade('u1', { ts: 't', inputsSnapshot: {}, result: {} })
    await importRoundTrip('u1', draft, { setupTag: '' })
    await submitCall('u1', callInput)
    await logExit('u1', 'call-1', { exitPrice: 5005 })
    await addCsvTrips('u1', [{ id: 'csv-1', data: { csvSource: { fingerprint: 'f' } } }])
    expect(added.map((a) => a.data.gen)).toEqual([3, 3, undefined, undefined])
    expect(added.map((a) => a.data.genAt)).toEqual(['TS', 'TS', undefined, undefined])
    expect(txSets[0].data).toMatchObject({ gen: 3, genAt: 'TS' })
  })
  it('ruling G: an outcome UPDATE also carries gen + a fresh genAt (both the plain update and the transaction)', async () => {
    setWriteGen(2)
    await recordOutcome('u1', 'doc-1', { resultR: 1 })
    expect(updates[0]).toMatchObject({ gen: 2, genAt: 'TS' })
    setWriteGen(null)
    await recordOutcome('u1', 'doc-1', { resultR: 1 })
    expect('genAt' in updates[1]).toBe(false)
  })
  it('generation 0 (no reset ever) is stamped as 0; unknown (null) stamps nothing — as an older build would', async () => {
    setWriteGen(0)
    await logTrade('u1', { ts: 't', inputsSnapshot: {}, result: {} })
    setWriteGen(null)
    await logTrade('u1', { ts: 't', inputsSnapshot: {}, result: {} })
    await submitCall('u1', callInput)
    expect(added[0].data.gen).toBe(0)
    expect('gen' in added[1].data).toBe(false)
    expect('gen' in added[2].data).toBe(false) // the Shadow Ledger never carries it
  })
  it('a bad value never becomes a generation', () => {
    setWriteGen(-1); setWriteGen(1.5); setWriteGen('2')
    return logTrade('u1', { ts: 't', inputsSnapshot: {}, result: {} }).then(() => expect('gen' in added[0].data).toBe(false))
  })
})

describe('reset client: server answers', () => {
  const client = (status, body) => createResetClient({ call: async () => ({ status, body }) })
  const req = { phrase: 'ERASE ALL MY TRADING DATA', requestId: 'erase-0123456789abcdef', expected: { generation: 0, counts: { fills: 0, journal: 0, shadow: 0 } } }
  it('done / failed / refused / unknown', async () => {
    expect(await client(200, { ok: true, state: 'done', generation: 1, stores: [] }).reset(req)).toMatchObject({ outcome: 'done', generation: 1 })
    expect(await client(500, { error: 'reset-incomplete', state: 'failed', generation: 1 }).reset(req)).toMatchObject({ outcome: 'failed', generation: 1 })
    for (const [s, e] of [[400, 'wrong-phrase'], [401, 'reauth-required'], [403, 'forbidden'], [409, 'stale-preview'], [409, 'changed'], [409, 'reset-in-progress'], [413, 'tombstone-capacity']]) {
      expect(await client(s, { error: e }).reset(req)).toMatchObject({ outcome: 'refused', code: e })
    }
    expect(await client(502, null).reset(req)).toMatchObject({ outcome: 'unknown' })
    expect(await client(504, { error: 'gateway' }).reset(req)).toMatchObject({ outcome: 'unknown', code: 'server-error' })
    const offline = createResetClient({ call: async () => { throw new Error('offline') } })
    expect(await offline.reset(req)).toMatchObject({ outcome: 'unknown', code: 'unreachable' })
  })
  it('a server error text is never passed through (fixed codes only)', async () => {
    expect(await client(409, { error: '<script>x</script>' }).reset(req)).toMatchObject({ outcome: 'refused', code: 'server-error' })
  })
  it('preview: counts + generation; unreachable -> counts null (nothing can be erased)', async () => {
    const ok = await client(200, { generation: 2, state: 'done', counts: { fills: 1, journal: 2, shadow: 3 } }).inventory()
    expect(ok).toMatchObject({ fills: { count: 1 }, journal: { count: 2 }, shadow: { count: 3 }, reset: { generation: 2, state: 'done' } })
    const bad = await client(403, { error: 'forbidden' }).inventory()
    expect(bad).toMatchObject({ journal: { count: null }, reset: { generation: null, error: 'forbidden' } })
  })
  it('meta: absent = generation 0; unreadable = unavailable; damaged = unavailable', async () => {
    expect(await createResetClient({ call: async () => ({}), readMetaDoc: async () => null }).readMeta()).toEqual({ none: true, generation: 0 })
    expect(await createResetClient({ call: async () => ({}), readMetaDoc: async () => { throw new Error('x') } }).readMeta()).toEqual({ unavailable: true })
    expect(await createResetClient({ call: async () => ({}), readMetaDoc: async () => ({ generation: 'x' }) }).readMeta()).toEqual({ unavailable: true })
    expect(await createResetClient({ call: async () => ({}), readMetaDoc: async () => ({ generation: 2, state: 'running' }) }).readMeta()).toMatchObject({ generation: 2, state: 'running' })
  })
})

describe('account switch in one tab (final review LOW-1)', () => {
  it('ending the erase watch forgets the generation, so the next account never writes under the previous one', async () => {
    const { createEraseWatch } = await import('./guard.js')
    const { setWriteGen, getWriteGen } = await import('./writeGen.js')
    setWriteGen(3) // account A, after a reset
    const w = createEraseWatch({ idb: null, scope: 'u-' + 'a'.repeat(32), channel: null })
    w.close() // A signs out: App unmounts
    expect(getWriteGen()).toBeNull() // B's first writes carry no generation until B's own meta/reset is read
  })
})
