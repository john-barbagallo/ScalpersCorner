import { describe, it, expect } from 'vitest'
import { entriesRecord, readEntries, sameEntries, mergeTabs, flooredCount, rememberedRecord, readRemembered, suggestionFor, entriesKey, ENTRY_KEYS, REMEMBER_MAX_DAYS } from './entryStore.js'
import { makeEntry } from './entries.js'
import { labStorageScope } from '../review/storageScope.js'
import { sha256Hex } from '../review/sha256.js'

const T = Date.parse('2026-10-14T14:30:00Z') // trade date 2026-10-14
const day = '2026-10-14'
const today = { focus: makeEntry(7, T), trades: makeEntry(2, T), losses: makeEntry(1, T), balance: makeEntry(50000, T), balanceFor: makeEntry('offline', T) }

describe('device entry store (D2)', () => {
  it('round-trips today\'s entries, marked restored, and never stores an expired entry', () => {
    const old = makeEntry(9, Date.parse('2026-10-13T14:30:00Z'))
    const raw = JSON.stringify(entriesRecord({ ...today, sleep: old }, day, T))
    const r = readEntries(raw, day)
    expect(r.status).toBe('restored')
    expect(Object.keys(r.entries).sort()).toEqual(['balance', 'balanceFor', 'focus', 'losses', 'trades'])
    expect(r.entries.trades).toEqual({ value: 2, sessionKey: day, enteredAtMs: T, restored: true })
    expect(r.blockStart).toBe(false)
  })
  it('the key is the hashed scope only (no uid, no email); no scope = no storage', () => {
    const k = entriesKey(labStorageScope('owner-uid-123'))
    expect(k).toMatch(/^tc-session-entries-u-[0-9a-f]{32}$/)
    expect(k).not.toContain('owner-uid-123')
    expect(entriesKey(null)).toBeNull()
    expect(entriesKey('../other')).toBeNull()
  })
  it('an earlier trade date is expired (the 18:00 ET roll) — nothing restored', () => {
    const raw = JSON.stringify(entriesRecord(today, day, T))
    expect(readEntries(raw, '2026-10-15')).toEqual({ status: 'expired', entries: {} })
  })
  it('fails closed on anything not intact: unreadable, tampered, unknown key, wrong date, bad latch', () => {
    const rec = entriesRecord(today, day, T)
    expect(readEntries('{not json', day).status).toBe('invalid')
    expect(readEntries(JSON.stringify({ ...rec, entries: { ...rec.entries, trades: { ...rec.entries.trades, value: 0 } } }), day).status).toBe('invalid') // checksum
    expect(readEntries(JSON.stringify({ ...rec, tradeDate: '2026-10-13' }), day).status).toBe('invalid') // checksum
    // a record sealed for a FUTURE trade date (clock moved back) is not used
    expect(readEntries(JSON.stringify(entriesRecord(today, '2026-10-16', T)), day).status).toBe('invalid')
    // correctly sealed, but holding an unknown key, an entry for another date, or a latch that is not whole counts
    const seal = (entries) => { const body = { v: 1, tradeDate: day, savedAtMs: T, entries }; return JSON.stringify({ ...body, check: sha256Hex(JSON.stringify(body)) }) }
    expect(readEntries(seal({ trades: { value: 1, sessionKey: day, enteredAtMs: T } }), day).status).toBe('restored') // the seal itself is right
    expect(readEntries(seal({ evil: { value: 1, sessionKey: day, enteredAtMs: T } }), day).status).toBe('invalid')
    expect(readEntries(seal({ trades: { value: 1, sessionKey: '2026-10-13', enteredAtMs: T } }), day).status).toBe('invalid')
    expect(readEntries(seal({ limitLatch: { value: { trades: 2.5, losses: 0 }, sessionKey: day, enteredAtMs: T } }), day).status).toBe('invalid')
    expect(ENTRY_KEYS).toContain('limitLatch')
  })
  it('the latch is a floor: a lower, cleared or missing count never reads below it', () => {
    const latch = { trades: 3, losses: 1 }
    expect(flooredCount(1, latch, 'trades')).toBe(3)
    expect(flooredCount(null, latch, 'trades')).toBe(3)
    expect(flooredCount('', latch, 'losses')).toBe(1)
    expect(flooredCount(5, latch, 'trades')).toBe(5)
    expect(flooredCount(2, null, 'trades')).toBe(2)
    expect(flooredCount(null, null, 'trades')).toBeNull()
  })
  it('blockStart is carried with a record written after an unrestorable one', () => {
    const r = readEntries(JSON.stringify(entriesRecord(today, day, T, true)), day)
    expect(r.status).toBe('restored')
    expect(r.blockStart).toBe(true)
  })
  it('sameEntries compares values and stamps of today only', () => {
    expect(sameEntries(today, { ...today }, day)).toBe(true)
    expect(sameEntries(today, { ...today, trades: makeEntry(3, T) }, day)).toBe(false)
  })
})

describe('remembered suggestions (D3)', () => {
  const rec = (k, v, d, acct = 'offline') => readRemembered(JSON.stringify(rememberedRecord(null, k, v, { tradeDate: d, atMs: T, accountKey: acct })))
  it('offers a dated suggestion on a LATER trade date only', () => {
    const r = rec('atrBaseline', 6, '2026-10-13')
    expect(suggestionFor(r, 'atrBaseline', { tradeDate: '2026-10-14' })).toEqual({ value: 6, tradeDate: '2026-10-13', ageDays: 1, tooOld: false })
    expect(suggestionFor(r, 'atrBaseline', { tradeDate: '2026-10-13' })).toBeNull()
  })
  it(`older than ${REMEMBER_MAX_DAYS} days is shown as too old, never offered for use`, () => {
    const r = rec('atrBaseline', 6, '2026-10-01')
    expect(suggestionFor(r, 'atrBaseline', { tradeDate: '2026-10-14' }).tooOld).toBe(true)
  })
  it('a balance is offered only for the same manual-only account key', () => {
    const r = rec('balance', 50000, '2026-10-13', 'offline')
    expect(suggestionFor(r, 'balance', { tradeDate: day, accountKey: 'offline' }).value).toBe(50000)
    expect(suggestionFor(r, 'balance', { tradeDate: day, accountKey: 'acct:1' })).toBeNull()
    const rb = rec('balance', 50000, '2026-10-13', 'acct:1')
    expect(suggestionFor(rb, 'balance', { tradeDate: day, accountKey: 'acct:1' })).toBeNull() // broker-backed: never remembered
  })
  it('a tampered remembered record suggests nothing', () => {
    const raw = JSON.stringify({ ...rememberedRecord(null, 'atrBaseline', 6, { tradeDate: '2026-10-13', atMs: T }), atrBaseline: { value: 60, tradeDate: '2026-10-13', atMs: T } })
    expect(readRemembered(raw)).toMatchObject({ atrBaseline: null, invalid: true })
  })
})

describe('review fixes', () => {
  it('a restored value outside what the inputs can produce makes the record invalid (no forged labels or ratings)', () => {
    const T2 = Date.parse('2026-10-14T14:30:00Z')
    for (const [k, v] of [['focus', 99], ['vixSource', 'broker'], ['vix', 'EXTREME'], ['trades', -1], ['balance', 'abc']]) {
      const raw = JSON.stringify(entriesRecord({ [k]: makeEntry(v, T2) }, day, T2))
      expect(readEntries(raw, day).status).toBe('invalid')
    }
    expect(readEntries(JSON.stringify(entriesRecord({ focus: makeEntry(7, T2), vixSource: makeEntry('feed', T2), atr: makeEntry('6.5', T2) }, day, T2)), day).status).toBe('restored')
  })
  it('erase removes this scope\'s record and remembered values only', async () => {
    const { eraseDeviceEntries, rememberedKey } = await import('./entryStore.js')
    const scope = labStorageScope('u-x'), other = labStorageScope('u-y')
    const m = new Map([[entriesKey(scope), '1'], [rememberedKey(scope), '2'], [entriesKey(other), '3']])
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }
    expect(eraseDeviceEntries(storage, scope)).toBe(2)
    expect([...m.keys()]).toEqual([entriesKey(other)])
  })
  it("V2.4: erase also removes this scope's readiness observation log; another scope's is untouched (review H2)", async () => {
    const { eraseDeviceEntries } = await import('./entryStore.js')
    const { obsLogKey } = await import('../intel/observationLog.js')
    const scope = labStorageScope('u-x'), other = labStorageScope('u-y')
    const m = new Map([[obsLogKey(scope), 'x'], [obsLogKey(other), 'y']])
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }
    expect(eraseDeviceEntries(storage, scope)).toBe(1)
    expect([...m.keys()]).toEqual([obsLogKey(other)])
  })
  it("V1.9: erase also removes this scope's discipline record (counted); another scope's is untouched", async () => {
    const { eraseDeviceEntries } = await import('./entryStore.js')
    const { disciplineKey } = await import('../discipline/disciplineStore.js')
    const scope = labStorageScope('u-x'), other = labStorageScope('u-y')
    expect(disciplineKey(scope)).toBe(`tc-discipline-${scope}`)
    const m = new Map([[entriesKey(scope), '1'], [disciplineKey(scope), '{"v":1}'], [disciplineKey(other), '{"v":1}']])
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }
    expect(eraseDeviceEntries(storage, scope)).toBe(2)
    expect(m.has(disciplineKey(scope))).toBe(false)
    expect([...m.keys()]).toEqual([disciplineKey(other)])
  })
})

describe('release-gate fix: two tabs (mergeTabs)', () => {
  const L = (tr, lo, t) => makeEntry({ trades: tr, losses: lo }, t)
  it("each count keeps the newer entry; every other field is the base's", () => {
    const mine = { focus: makeEntry(7, T + 9), trades: makeEntry(1, T), losses: makeEntry(0, T) }
    const theirs = { focus: makeEntry(5, T + 1), trades: makeEntry(2, T + 5), losses: makeEntry(0, T) }
    const m = mergeTabs(mine, theirs, day)
    expect([m.focus.value, m.trades.value, m.losses.value]).toEqual([7, 2, 0])
    expect(mergeTabs(theirs, mine, day).trades.value).toBe(2)
  })
  it('a latch is kept against a side that never saw it, and the higher reading wins', () => {
    const latched = { trades: makeEntry(3, T + 5), losses: makeEntry(0, T + 5), limitLatch: L(3, 0, T + 6) }
    const stale = { trades: makeEntry(2, T), losses: makeEntry(0, T) }
    expect(mergeTabs(stale, latched, day).limitLatch.value).toEqual({ trades: 3, losses: 0 })
    expect(mergeTabs(latched, stale, day).limitLatch.value).toEqual({ trades: 3, losses: 0 })
    expect(mergeTabs({ ...stale, limitLatch: L(2, 2, T) }, latched, day).limitLatch.value).toEqual({ trades: 3, losses: 2 })
  })
  it("only both counts entered after the latch (that tab's Undo) lift it", () => {
    const latched = { trades: makeEntry(3, T + 5), losses: makeEntry(0, T + 5), limitLatch: L(3, 0, T + 6) }
    const undo = { trades: makeEntry(2, T + 20), losses: makeEntry(0, T + 20) }
    expect(mergeTabs(latched, undo, day).limitLatch).toBeUndefined()
    expect(mergeTabs(undo, latched, day).limitLatch).toBeUndefined()
    expect(mergeTabs(latched, { ...undo, losses: makeEntry(0, T) }, day).limitLatch).toBeTruthy()
  })
})
