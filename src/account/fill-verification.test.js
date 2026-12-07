// Fill-pairing repair, client side: broker-derived trade / loss counts are used for the discipline gates only when
// the fills response is verified (version 2, today's fills and open positions all matched to an account). Otherwise
// they are UNAVAILABLE and the gate fails closed (self-report), never presented as verified. SYNTHETIC data.
import { describe, it, expect } from 'vitest'
import { resolveTradeCount, fillsVerification } from './tradeCount.js'
import { resolveDayLosses } from './dayLosses.js'
import { pendingRoundTrips, overlappingRoundTrips } from './import.js'

// Monday 2026-07-13, 10:00 ET
const NOW = Date.parse('2026-07-13T14:00:00Z')
const today = '2026-07-13T13:30:00Z', yesterday = '2026-07-10T18:00:00Z'
const trip = (exitTs, realizedPnl = -10, extra = {}) => ({ tripKey: 'k' + Math.random(), exitTs, realizedPnl, fillIds: [], accountId: 11, attribution: 'order-join', ...extra })
const v2 = (o = {}) => ({ version: 2, connected: true, asOf: new Date(NOW - 60000).toISOString(), roundTrips: [], openPositions: [], openPosition: null, unattributedFills: [], ...o })

describe('verified fills -> counts as before', () => {
  it('trades = completed today + every open position (per account); losses = today\'s negative trips', () => {
    const f = v2({ roundTrips: [trip(today, -10), trip(today, 5), trip(yesterday, -10)], openPositions: [{ accountId: 11, dir: 'long' }, { accountId: 12, dir: 'short' }] })
    expect(resolveTradeCount({ fills: f, nowMs: NOW })).toMatchObject({ count: 4, completed: 2, open: 2, source: 'live' })
    expect(resolveDayLosses({ fills: f, nowMs: NOW })).toMatchObject({ count: 1, source: 'live' })
  })
  it('an unattributed fill on an EARLIER day does not affect today', () => {
    const f = v2({ roundTrips: [trip(today)], unattributedFills: [{ id: 1, timestamp: yesterday }] })
    expect(fillsVerification(f, NOW)).toEqual({ ok: true })
    expect(resolveTradeCount({ fills: f, nowMs: NOW }).count).toBe(1)
  })
})

describe('unverified fills -> unavailable (fail closed), never a verified count', () => {
  const cases = [
    ['an older server response (no version: paired across accounts and contracts)', { version: undefined }, /older server/],
    ['an unattributed fill today', { unattributedFills: [{ id: 9, timestamp: today }] }, /today’s fills could not be matched/],
    ['an unattributed fill with no readable time', { unattributedFills: [{ id: 9, timestamp: 'x' }] }, /today’s fills could not be matched/],
    ['an open position with no verified account', { openPositions: [{ accountId: null, dir: 'long' }] }, /open position could not be matched/],
  ]
  for (const [name, patch, re] of cases) {
    it(name, () => {
      const f = v2({ roundTrips: [trip(today, -10)], ...patch })
      const tc = resolveTradeCount({ fills: f, nowMs: NOW })
      const dl = resolveDayLosses({ fills: f, nowMs: NOW })
      expect(tc).toMatchObject({ count: null, status: 'unavailable', source: null })
      expect(dl).toMatchObject({ count: null, status: 'unavailable', source: null })
      expect(tc.reason).toMatch(re)
    })
  }
  it('a self-report still works (override) whatever the broker data says', () => {
    const f = v2({ version: undefined })
    expect(resolveTradeCount({ fills: f, override: 2, nowMs: NOW })).toMatchObject({ count: 2, source: 'override' })
    expect(resolveDayLosses({ fills: f, override: 1, nowMs: NOW })).toMatchObject({ count: 1, source: 'override' })
  })
})

describe('the confirm queue never offers fills already in the journal', () => {
  it('a re-derived trip sharing a fill with a confirmed entry is held back (and counted), others are offered', () => {
    const journal = [{ importedTripKey: '42:1:4', importedFillIds: [1, 2, 3, 4] }]
    const drafts = [{ tripKey: '42:1:3', fillIds: [1, 3] }, { tripKey: '42:2:4', fillIds: [2, 4] }, { tripKey: '42:7:8', fillIds: [7, 8] }, { tripKey: '42:1:4', fillIds: [1, 2, 3, 4] }]
    expect(pendingRoundTrips(drafts, journal).map((d) => d.tripKey)).toEqual(['42:7:8'])
    expect(overlappingRoundTrips(drafts, journal).map((d) => d.tripKey)).toEqual(['42:1:3', '42:2:4'])
  })
})

describe('review fixes (client verification)', () => {
  it('a version-2 response must be complete, and today must be known', () => {
    expect(fillsVerification({ version: 2, roundTrips: [] }, NOW).ok).toBe(false) // no unattributedFills / openPositions
    expect(fillsVerification(v2(), null).ok).toBe(false)
    expect(fillsVerification(v2(), NaN).ok).toBe(false)
  })
  it('a trip of today with no account, or marked unverified / unattributed, fails closed; an older one does not', () => {
    for (const bad of [{ accountId: null }, { attribution: 'unverified' }, { attribution: 'unattributed' }]) {
      expect(fillsVerification(v2({ roundTrips: [trip(today, -10, bad)] }), NOW)).toMatchObject({ ok: false })
    }
    expect(fillsVerification(v2({ roundTrips: [trip(yesterday, -10, { attribution: 'unverified' })] }), NOW)).toEqual({ ok: true })
  })
  it('an open position marked unverified fails closed', () => {
    expect(fillsVerification(v2({ openPositions: [{ accountId: 11, attribution: 'unverified' }] }), NOW).ok).toBe(false)
  })
  it('the 18:00 ET roll: an unattributed fill at 17:59 ET belongs to the previous trade date, at 18:01 ET to the next', () => {
    // Monday 2026-07-13 17:59 ET = 21:59Z (EDT); evaluated at Monday 18:30 ET -> trade date Tuesday
    const at1830 = Date.parse('2026-07-13T22:30:00Z')
    expect(fillsVerification(v2({ unattributedFills: [{ id: 1, timestamp: '2026-07-13T21:59:00Z' }] }), at1830).ok).toBe(true)
    expect(fillsVerification(v2({ unattributedFills: [{ id: 1, timestamp: '2026-07-13T22:01:00Z' }] }), at1830).ok).toBe(false)
  })
})
