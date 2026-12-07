// recordOutcome's transaction wrapper (journal/firestore.js) with firebase/firestore mocked: a stale or deleted record
// is refused and NOTHING is written; a matching record is updated once. No network.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = { doc: null, updates: [], plainUpdates: [] }
vi.mock('../firebase.js', () => ({ db: { name: 'test-db' } }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), addDoc: vi.fn(), deleteDoc: vi.fn(), onSnapshot: vi.fn(), query: vi.fn(), orderBy: vi.fn(),
  doc: (db, ...path) => ({ path: path.join('/') }),
  serverTimestamp: () => 'SERVER_TS',
  updateDoc: async (ref, data) => { state.plainUpdates.push({ ref, data }) },
  runTransaction: async (db, fn) => {
    const tx = {
      get: async () => ({ exists: () => state.doc != null, data: () => state.doc }),
      update: (ref, data) => { state.updates.push({ ref, data }) },
    }
    return fn(tx)
  },
}))
const { recordOutcome } = await import('./firestore.js')
const { baseOf } = await import('./outcomeConflict.js')

const stored = () => ({ outcomeRecorded: true, outcome: { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: '', tags: [], rSource: 'inferred' } })
beforeEach(() => { state.doc = stored(); state.updates = []; state.plainUpdates = [] })

describe('recordOutcome — transaction against the form base', () => {
  it('matching base: one update with outcome, outcomeRecorded and outcomeAt (provenance from what is stored)', async () => {
    await recordOutcome('u1', 'r1', { resultR: '0.85', pnl: '42.52', ruleAdherence: true, notes: 'n', tags: [] }, null, { expected: baseOf(stored()) })
    expect(state.updates).toHaveLength(1)
    expect(state.updates[0].ref.path).toBe('users/u1/journal/r1')
    expect(state.updates[0].data).toEqual({ outcome: { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: 'n', tags: [], rSource: 'inferred' }, outcomeRecorded: true, outcomeAt: 'SERVER_TS' })
  })
  it('stale base: refused with the latest outcome, nothing written', async () => {
    const expected = baseOf(stored())
    state.doc = { ...stored(), outcome: { ...stored().outcome, resultR: 2, rSource: 'manual' } }
    await expect(recordOutcome('u1', 'r1', { resultR: '1' }, null, { expected })).rejects.toMatchObject({ code: 'stale-outcome', latest: { outcome: { resultR: 2 } } })
    expect(state.updates).toHaveLength(0)
  })
  it('deleted record: refused, never re-created', async () => {
    state.doc = null
    await expect(recordOutcome('u1', 'r1', { resultR: '1' }, null, { expected: baseOf(stored()) })).rejects.toMatchObject({ code: 'missing-entry' })
    expect(state.updates).toHaveLength(0)
  })
  it('without a base the previous single update is used (unchanged behaviour)', async () => {
    await recordOutcome('u1', 'r1', { resultR: '', pnl: '' }, stored().outcome)
    expect(state.updates).toHaveLength(0)
    expect(state.plainUpdates).toHaveLength(1)
    expect(state.plainUpdates[0].data.outcome).toMatchObject({ resultR: null, pnl: null })
  })
})
