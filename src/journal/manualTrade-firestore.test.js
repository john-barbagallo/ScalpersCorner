// MANUAL TRADE writers against an IN-MEMORY Firestore stand-in (never the real Journal): create stamped with the reset
// generation, edit in a transaction refused when the record changed elsewhere, only manual records editable.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const store = new Map() // path -> data
const added = []
vi.mock('../firebase.js', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: (_db, ...parts) => ({ path: parts.join('/') }),
  doc: (_db, ...parts) => ({ path: parts.join('/') }),
  addDoc: async (col, data) => { const id = `auto${added.length + 1}`; added.push({ col: col.path, data }); store.set(`${col.path}/${id}`, data); return { id } },
  updateDoc: async () => { throw new Error('not used') },
  deleteDoc: async () => { throw new Error('not used') },
  onSnapshot: () => () => {}, query: () => ({}), orderBy: () => ({}),
  serverTimestamp: () => '__server_ts__',
  runTransaction: async (_db, fn) => {
    const writes = []
    const tx = {
      get: async (ref) => { const d = store.get(ref.path); return { exists: () => Boolean(d), data: () => d } },
      update: (ref, data) => writes.push([ref.path, data]),
      set: () => { throw new Error('set must not be used for an edit') },
    }
    const out = await fn(tx)
    for (const [p, data] of writes) store.set(p, { ...store.get(p), ...data })
    return out
  },
}))

const { addManualTrade, updateManualTrade, StaleManualError } = await import('./firestore.js')
const { validateManualTrade, manualTradeDoc, manualFingerprint, emptyManualForm } = await import('./manualTrade.js')
const { setWriteGen } = await import('../erase/writeGen.js')

const NOW = Date.parse('2026-10-26T20:00:00Z')
const docOf = (over = {}) => manualTradeDoc(validateManualTrade(emptyManualForm({ ruleAdherence: true, instrument: 'MES', direction: 'long', qty: '1', entryDate: '2026-10-14', entryTime: '10:00', exitTime: '10:30', entryAvg: '6000', exitAvg: '6004', stop: '5998', ...over }), { now: NOW }).value)

beforeEach(() => { store.clear(); added.length = 0; setWriteGen(null) })

describe('addManualTrade', () => {
  it('no reset known: an ordinary create (no gen), with server timestamps', async () => {
    await addManualTrade('u1', docOf())
    expect(added[0].col).toBe('users/u1/journal')
    expect(added[0].data).toMatchObject({ source: 'manual-entry', outcomeRecorded: true, createdAt: '__server_ts__', updatedAt: '__server_ts__', outcomeAt: '__server_ts__' })
    expect('gen' in added[0].data).toBe(false)
  })
  it('after a reset: stamped with the current generation and a fresh genAt (the rules require both)', async () => {
    setWriteGen(2)
    await addManualTrade('u1', docOf())
    expect(added[0].data).toMatchObject({ gen: 2, genAt: '__server_ts__' })
  })
  it('never carries import fields (the rules refuse those after a reset)', async () => {
    await addManualTrade('u1', docOf())
    for (const k of ['importedTripKey', 'importedFillIds', 'importedFillId', 'csvSource']) expect(k in added[0].data).toBe(false)
  })
})

describe('updateManualTrade', () => {
  it('saves over the version the form opened on, re-stamping the generation', async () => {
    const d = docOf()
    store.set('users/u1/journal/t1', { ...d, createdAt: 'c0' })
    setWriteGen(1)
    await updateManualTrade('u1', 't1', docOf({ exitAvg: '6006' }), manualFingerprint(d))
    expect(store.get('users/u1/journal/t1')).toMatchObject({ createdAt: 'c0', gen: 1, genAt: '__server_ts__', outcome: { resultR: 3, pnl: 30 } })
  })
  it('refuses when the record changed elsewhere, returning the latest; nothing is written', async () => {
    const d = docOf()
    const changed = { ...d, outcome: { ...d.outcome, notes: 'from another device' } }
    store.set('users/u1/journal/t1', changed)
    const err = await updateManualTrade('u1', 't1', docOf({ exitAvg: '6006' }), manualFingerprint(d)).catch((e) => e)
    expect(err).toBeInstanceOf(StaleManualError)
    expect(err.code).toBe('stale-manual')
    expect(err.latest.outcome.notes).toBe('from another device')
    expect(store.get('users/u1/journal/t1')).toBe(changed)
  })
  it('a deleted record: missing-entry; a non-manual record: not-manual (never edited here)', async () => {
    expect((await updateManualTrade('u1', 'gone', docOf(), 'x').catch((e) => e)).code).toBe('missing-entry')
    store.set('users/u1/journal/rt', { source: 'tradovate-roundtrip', outcome: {} })
    expect((await updateManualTrade('u1', 'rt', docOf(), 'x').catch((e) => e)).code).toBe('not-manual')
  })
})
