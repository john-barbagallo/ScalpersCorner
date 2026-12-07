// E.5.2 — persistFills over an injected Firestore collection. The whole flow (incl. a rejected read and a
// rejected write) is exercised with a fake `col`, so the persistence-health `ok` signal is verified even
// though the real path is impure.
import { describe, it, expect } from 'vitest'
import { persistFills } from './fills-store.js'

const raw = (id, over = {}) => ({ id, contractId: 42, action: 'Buy', qty: 1, price: 5000, timestamp: '2026-07-29T14:00:00Z', ...over })

// Fake collection ref. readDocs -> what the windowed read returns; readReject -> read throws;
// createReject(id) -> per-fill create rejection (or undefined to resolve).
function fakeCol({ readDocs = [], readReject = null, createReject = () => null } = {}) {
  const created = []
  return {
    _created: created,
    where() { return { get: () => (readReject ? Promise.reject(readReject) : Promise.resolve({ docs: readDocs.map((d) => ({ data: () => d })) })) } },
    doc(id) {
      return {
        create(data) {
          const rej = createReject(id, data)
          if (rej) return Promise.reject(rej)
          created.push(data)
          return Promise.resolve()
        },
      }
    },
  }
}

const NOW = Date.parse('2026-07-29T15:00:00Z')

describe('persistFills — happy paths', () => {
  it('fresh store: read empty, creates the live fills, ok:true, count = fresh creates', async () => {
    const col = fakeCol({ readDocs: [] })
    const r = await persistFills(col, [raw(1), raw(2)], { nowMs: NOW })
    expect(r.ok).toBe(true)
    expect(r.count).toBe(2) // both freshly created
    expect(col._created.map((f) => f.id)).toEqual([1, 2])
    expect(r.union.map((f) => f.id)).toEqual([1, 2])
  })
  it('steady state: read returns older persisted fills; union = persisted ∪ live', async () => {
    const col = fakeCol({ readDocs: [raw(1), raw(2)] }) // already stored
    const r = await persistFills(col, [raw(2), raw(3)], { nowMs: NOW }) // 2 dup, 3 new
    expect(r.ok).toBe(true)
    expect(col._created.map((f) => f.id)).toEqual([3]) // only the new one written
    expect(r.union.map((f) => f.id).sort()).toEqual([1, 2, 3])
    expect(r.count).toBe(3) // 2 read + 1 fresh
  })
  it('an INCOMPLETE live fill is skipped, not written', async () => {
    const col = fakeCol({ readDocs: [] })
    const r = await persistFills(col, [raw(1), { id: 9, contractId: 42 /* missing action/qty/price/ts */ }], { nowMs: NOW })
    expect(col._created.map((f) => f.id)).toEqual([1])
    expect(r.ok).toBe(true) // skipping a malformed fill is not a persistence failure
  })
})

describe('persistFills — health signal ok:false (the silent states, now visible)', () => {
  it('a REJECTED READ flips ok:false and falls back to live-only union', async () => {
    const col = fakeCol({ readReject: { code: 7, message: 'PERMISSION_DENIED' } })
    const r = await persistFills(col, [raw(1)], { nowMs: NOW })
    expect(r.ok).toBe(false)
    expect(r.union.map((f) => f.id)).toEqual([1]) // live fills still returned so the panel renders
    expect(col._created).toEqual([]) // no writes attempted after a failed read
  })
  it('a REJECTED (non-collision) WRITE flips ok:false', async () => {
    const col = fakeCol({ readDocs: [], createReject: () => ({ code: 7, message: 'PERMISSION_DENIED' }) })
    const r = await persistFills(col, [raw(1)], { nowMs: NOW })
    expect(r.ok).toBe(false)
  })
  it('an already-exists WRITE is benign (does NOT flip ok) when the read is healthy', async () => {
    const col = fakeCol({ readDocs: [raw(1)], createReject: () => ({ code: 6 }) }) // read sees data; a dup create collides
    const r = await persistFills(col, [raw(2)], { nowMs: NOW })
    expect(r.ok).toBe(true) // collision alone is fine
  })
  it('READ-EMPTY-WHILE-STORED flips ok:false (writes "work" but the windowed read returns nothing)', async () => {
    // read returns 0, yet the live fill is provably stored (create → already-exists) → the read is broken.
    const col = fakeCol({ readDocs: [], createReject: () => ({ code: 6 }) })
    const r = await persistFills(col, [raw(1)], { nowMs: NOW })
    expect(r.ok).toBe(false)
    expect(r.count).toBe(0) // 0 + ok:false = broken (vs 0 + ok:true = a legitimately new/empty store)
  })
})
