// SERVER RESET — the poll's fail-closed path over a fake Admin db (the full handler runs on the emulator:
// src/erase/reset.emulator.js). SYNTHETIC data only.
import { describe, it, expect, vi } from 'vitest'
import reset from './reset.js'

const raw = (id, ts) => ({ id, contractId: 1, action: 'Buy', qty: 1, price: 5000, timestamp: ts })
const fakeDb = ({ metaGet }) => ({
  collection: () => ({ doc: () => ({ collection: (name) => ({ doc: () => ({ get: name === 'meta' ? metaGet : async () => ({ exists: false }) }), name }) }) }),
})

describe('pollFills', () => {
  it('meta/reset unreadable -> FAIL CLOSED: nothing persisted, nothing returned, ok:false', async () => {
    const persistFills = vi.fn()
    const db = fakeDb({ metaGet: async () => { throw Object.assign(new Error('unavailable'), { code: 14 }) } })
    const out = await reset.pollFills({ importOff: false, db, uid: 'synthetic-owner-uid', liveRaw: [raw(1, '2026-10-22T22:00:00Z')], persistFills })
    expect(out).toEqual({ union: [], count: 0, ok: false, resetUnknown: true, reset: null }) // F-H2: the caller answers "not connected"
    expect(persistFills).not.toHaveBeenCalled()
  })
  it('no reset ever: the live fills go to persistence unchanged (today’s behaviour)', async () => {
    const persistFills = vi.fn(async (col, live) => ({ union: live, count: live.length, ok: true }))
    const db = fakeDb({ metaGet: async () => ({ exists: false }) })
    const live = [raw(1, '2020-01-01T00:00:00Z'), raw(2, 'unreadable')]
    const out = await reset.pollFills({ importOff: false, db, uid: 'synthetic-owner-uid', liveRaw: live, persistFills })
    expect(persistFills).toHaveBeenCalledWith(expect.anything(), live, expect.anything())
    expect(out.union).toEqual(live)
  })
  it('a reset running: nothing persisted and NOTHING returned (every fill is held until the seal)', async () => {
    const persistFills = vi.fn()
    const cutoffMs = Date.parse('2026-10-22T22:00:00Z')
    const db = fakeDb({ metaGet: async () => ({ exists: true, data: () => ({ generation: 1, state: 'running', cutoffMs }) }) })
    const out = await reset.pollFills({ importOff: false, db, uid: 'synthetic-owner-uid', liveRaw: [raw(1, '2026-10-22T21:59:00Z'), raw(2, '2026-10-22T22:10:00Z')], persistFills })
    expect(persistFills).not.toHaveBeenCalled()
    expect(out).toMatchObject({ paused: 'reset', ok: true })
    expect(out.union).toEqual([])
  })
})
