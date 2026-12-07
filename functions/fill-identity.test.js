// Ruling C — account-scoped fill identity (fill-identity.js + fills-store). SYNTHETIC fills only.
import { describe, it, expect } from 'vitest'
import idn from './fill-identity.js'
import { persistFills } from './fills-store.js'

const raw = (id, over = {}) => ({ id, contractId: 42, action: 'Buy', qty: 1, price: 5000, timestamp: '2026-10-23T14:00:00Z', ...over })

function fakeCol(readDocs = []) {
  const created = new Map()
  for (const d of readDocs) created.set(d.__id, d)
  return {
    created,
    where() { return { get: async () => ({ docs: readDocs.map((d) => ({ data: () => { const { __id, ...x } = d; return x } })) }) } },
    doc(id) { return { create: async (data) => { if (created.has(id)) throw Object.assign(new Error('exists'), { code: 6 }); created.set(id, data) } } },
  }
}

describe('account attribution through the fill’s own order', () => {
  it('joins fill -> order -> account; an ambiguous or missing order stays unattributed; disagreement is unattributed', () => {
    const fills = [raw(1, { orderId: 10 }), raw(2, { orderId: 11 }), raw(3, { orderId: 99 }), raw(4, { orderId: 12, accountId: 8 })]
    const orders = [{ id: 10, accountId: 7 }, { id: 11, accountId: 7 }, { id: 11, accountId: 8 }, { id: 12, accountId: 7 }]
    expect(idn.attributeAccounts(fills, orders).map((f) => f.accountId)).toEqual([7, null, null, null])
  })
})

describe('fin F-LOW: broker ids are numbers or digit strings only', () => {
  it('booleans, arrays, objects and fractions never become an account or order id', () => {
    for (const bad of [true, false, [7], { id: 7 }, 1.5, NaN, '', '7a', null]) expect(idn.numId(bad)).toBe(null)
    expect(idn.numId(7)).toBe(7)
    expect(idn.numId('7')).toBe(7)
    const out = idn.attributeAccounts([raw(1, { orderId: 10, accountId: true }), raw(2, { orderId: [10] })], [{ id: 10, accountId: 7 }, { id: true, accountId: 8 }])
    expect(out.map((f) => f.accountId)).toEqual([7, null]) // a boolean own account is no account; an array order id joins nothing
    expect(idn.fillDocId(raw(3, { accountId: true }))).toBe('3')
  })
})

describe('doc ids and identity', () => {
  it('account-scoped doc id when attributed; the bare (legacy) id otherwise', () => {
    expect(idn.fillDocId(raw(5, { accountId: 7 }))).toBe('7_5')
    expect(idn.fillDocId(raw(5))).toBe('5')
  })
  it('the same fill id on two accounts = two docs and two facts in the union', async () => {
    const col = fakeCol()
    const live = [raw(5, { accountId: 1 }), raw(5, { accountId: 2 })]
    const out = await persistFills(col, live, { nowMs: Date.parse('2026-10-23T15:00:00Z') })
    expect([...col.created.keys()].sort()).toEqual(['1_5', '2_5'])
    expect(col.created.get('1_5')).toMatchObject({ id: 5, accountId: 1 })
    expect(out.union).toHaveLength(2)
  })
  it('a LEGACY bare-id doc (no account) is the same fact as its live attributed copy: not stored again, account carried in memory', async () => {
    const col = fakeCol([{ __id: '5', ...raw(5) }])
    const out = await persistFills(col, [raw(5, { accountId: 7, orderId: 10 })], { nowMs: Date.parse('2026-10-23T15:00:00Z') })
    expect([...col.created.keys()]).toEqual(['5']) // nothing new written, the legacy doc is never rewritten
    expect(out.union).toHaveLength(1)
    expect(out.union[0].accountId).toBe(7)
  })
  it('a legacy doc with the same id but a DIFFERENT time is a different fact', () => {
    const u = idn.unionByIdentity([raw(5)], [raw(5, { accountId: 7, timestamp: '2026-10-23T16:00:00Z' })])
    expect(u).toHaveLength(2)
  })
  it('an unattributed live fill matches its stored attributed copy (same id + time) — no duplicate', () => {
    expect(idn.unionByIdentity([raw(5, { accountId: 7 })], [raw(5)])).toHaveLength(1)
  })
  it('stored shape: the raw facts + account + order id (content of record unchanged otherwise)', () => {
    expect(idn.storedFill(raw(5, { accountId: 7, orderId: 10 }))).toEqual({ ...raw(5), accountId: 7, orderId: 10 })
    expect(idn.storedFill(raw(5))).toEqual(raw(5))
  })
  it('doc §22: the broker trade date is stored as YYYY-MM-DD when readable, omitted when absent or malformed', () => {
    expect(idn.storedFill(raw(5, { accountId: 7, tradeDate: { year: 2026, month: 10, day: 23 } }))).toEqual({ ...raw(5), accountId: 7, tradeDate: '2026-10-23' })
    expect(idn.storedFill(raw(5, { tradeDate: '2026-10-23' })).tradeDate).toBe('2026-10-23')
    expect('tradeDate' in idn.storedFill(raw(5, { tradeDate: { year: 2026, month: 2, day: 31 } }))).toBe(false)
    expect('tradeDate' in idn.storedFill(raw(5, { tradeDate: null }))).toBe(false)
  })
})

describe('re-review LOW-1: one rejected fill never fails its page on every poll', () => {
  it('a NON-RETRYABLE page rejection is retried one fill per transaction: only the bad fill is skipped', async () => {
    const pages = []
    const createMany = async (page) => {
      pages.push(page.length)
      if (page.some((p) => p.id === '7_66')) throw Object.assign(new Error('bad'), { code: 3 }) // INVALID_ARGUMENT
      return page.map(() => 'created')
    }
    const live = [raw(65, { accountId: 7 }), raw(66, { accountId: 7 }), raw(67, { accountId: 7 })]
    const out = await persistFills(fakeCol(), live, { nowMs: Date.parse('2026-10-23T15:00:00Z'), createMany })
    expect(pages).toEqual([3, 1, 1, 1])
    expect(out.count).toBe(2) // 65 and 67 stored
    expect(out.ok).toBe(false) // the bad one is reported (persistence health), never silent
  })
  it('a RETRYABLE failure (e.g. contention) is not split: the page fails as a whole and the next poll retries', async () => {
    const pages = []
    const createMany = async (page) => { pages.push(page.length); throw Object.assign(new Error('aborted'), { code: 10 }) }
    await persistFills(fakeCol(), [raw(1, { accountId: 7 }), raw(2, { accountId: 7 })], { nowMs: Date.parse('2026-10-23T15:00:00Z'), createMany })
    expect(pages).toEqual([2])
  })
  it('ids that cannot be Firestore document ids are skipped BEFORE paging', async () => {
    const pages = []
    const createMany = async (page) => { pages.push(page.map((p) => p.id)); return page.map(() => 'created') }
    await persistFills(fakeCol(), [raw('a/b'), raw('__x__'), raw(9, { accountId: 7 })], { nowMs: Date.parse('2026-10-23T15:00:00Z'), createMany })
    expect(pages).toEqual([['7_9']])
  })
})
