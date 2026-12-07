import { describe, it, expect } from 'vitest'
import {
  resolveTradeCount,
  completedTripsToday,
  etSessionDayKey,
  openTradeCount,
  TRADECOUNT_STALE_MS,
} from './tradeCount.js'

// Helpers to build the fills payload the account endpoint returns.
const trip = (exitIso, fillIds = ['a']) => ({ tripKey: exitIso + fillIds.join(), exitTs: exitIso, fillIds, accountId: 11, attribution: 'order-join' })
const fills = ({ roundTrips = [], openPosition = null, asOf = null, connected = true } = {}) => ({ version: 2, connected, asOf, roundTrips, openPosition, openPositions: openPosition ? [{ accountId: 11, ...openPosition }] : [], unattributedFills: [] })

// A fixed "now": Monday 2026-07-13, 10:00 ET (EDT, UTC-4) => 14:00Z. Session day = 2026-07-13.
const MON_10AM = Date.parse('2026-07-13T14:00:00Z')

describe('etSessionDayKey — futures 6:00pm ET session roll (B.3)', () => {
  it('attributes 5:59pm ET and 6:01pm ET to DIFFERENT session days', () => {
    const at559 = new Date('2026-07-13T21:59:00Z') // 17:59 EDT = 5:59pm ET
    const at601 = new Date('2026-07-13T22:01:00Z') // 18:01 EDT = 6:01pm ET
    expect(etSessionDayKey(at559)).toBe('2026-07-13')
    expect(etSessionDayKey(at601)).toBe('2026-07-14') // rolled into the next trade date
  })

  it('puts a Sunday-evening Globex trade and a Monday-morning trade in the SAME session', () => {
    const sunPm = new Date('2026-07-12T22:30:00Z') // Sun 6:30pm ET
    const monAm = new Date('2026-07-13T13:00:00Z') // Mon 9:00am ET
    expect(etSessionDayKey(sunPm)).toBe('2026-07-13')
    expect(etSessionDayKey(monAm)).toBe('2026-07-13')
  })

  it('handles the spring-forward DST weekend (offset shifts) without miscounting the roll', () => {
    // DST begins 2026-03-08 02:00 local. Sunday-evening trade + Monday-morning trade share Monday's session.
    const sunPm = new Date('2026-03-08T23:00:00Z') // Sun 7:00pm EDT (-4)
    const monAm = new Date('2026-03-09T14:00:00Z') // Mon 10:00am EDT (-4)
    expect(etSessionDayKey(sunPm)).toBe('2026-03-09')
    expect(etSessionDayKey(monAm)).toBe('2026-03-09')
  })
})

describe('completedTripsToday — round-trips in today’s ET session', () => {
  it('counts today’s exits and excludes yesterday’s', () => {
    const rts = [
      trip('2026-07-13T14:30:00Z'), // Mon 10:30am ET — today
      trip('2026-07-12T22:30:00Z'), // Sun 6:30pm ET — same session as Mon (counts)
      trip('2026-07-10T18:00:00Z'), // Fri — not today
    ]
    expect(completedTripsToday(rts, MON_10AM)).toBe(2)
  })

  it('a scale-in/scale-out round-trip (many fillIds) counts ONCE — no fill-level double count', () => {
    const scaled = trip('2026-07-13T14:30:00Z', ['f1', 'f2', 'f3', 'f4'])
    expect(completedTripsToday([scaled], MON_10AM)).toBe(1)
  })
})

describe('openTradeCount — an open position is an in-progress trade', () => {
  it('adds 1 when a position is open, 0 when flat', () => {
    expect(openTradeCount(fills({ openPosition: { instrument: 'MES', dir: 'long' } }))).toBe(1)
    expect(openTradeCount(fills({ openPosition: null }))).toBe(0)
  })
})

describe('resolveTradeCount — completed + open, source live', () => {
  it('counts today’s completed round-trips PLUS an open position (2 closed + 1 open = 3)', () => {
    const r = resolveTradeCount({
      fills: fills({
        roundTrips: [trip('2026-07-13T14:30:00Z'), trip('2026-07-12T22:30:00Z')],
        openPosition: { instrument: 'MES', dir: 'long' },
        asOf: new Date(MON_10AM).toISOString(),
      }),
      nowMs: MON_10AM,
    })
    expect(r.completed).toBe(2)
    expect(r.open).toBe(1)
    expect(r.count).toBe(3)
    expect(r.source).toBe('live')
    expect(r.status).toBe('ok')
  })

  it('confirmation state is irrelevant — round-trips are counted directly, journal is never read', () => {
    // resolveTradeCount has no journal parameter at all; the count derives purely from live round-trips,
    // so an orphaned single-fill journal record cannot inflate it.
    const r = resolveTradeCount({ fills: fills({ roundTrips: [trip('2026-07-13T14:30:00Z')] }), nowMs: MON_10AM })
    expect(r.count).toBe(1)
  })
})

describe('resolveTradeCount — SAFE DEGRADATION (never a silent zero)', () => {
  it('fills not connected → status unavailable, count NULL (not 0)', () => {
    const r = resolveTradeCount({ fills: { connected: false, reason: 'signed-out' }, nowMs: MON_10AM })
    expect(r.status).toBe('unavailable')
    expect(r.count).toBeNull()
  })
  it('no fills payload at all → unavailable, not zero', () => {
    expect(resolveTradeCount({ fills: null, nowMs: MON_10AM }).status).toBe('unavailable')
    expect(resolveTradeCount({ fills: undefined, nowMs: MON_10AM }).count).toBeNull()
  })
  it('flags a stale fills snapshot but still returns the count', () => {
    const r = resolveTradeCount({
      fills: fills({ roundTrips: [trip('2026-07-13T14:30:00Z')], asOf: new Date(MON_10AM - TRADECOUNT_STALE_MS - 60_000).toISOString() }),
      nowMs: MON_10AM,
    })
    expect(r.status).toBe('stale')
    expect(r.count).toBe(1)
  })
})

describe('resolveTradeCount — manual override (B.5)', () => {
  it('override wins and is marked source=override', () => {
    const r = resolveTradeCount({ fills: fills({ roundTrips: [trip('2026-07-13T14:30:00Z')] }), override: 2, nowMs: MON_10AM })
    expect(r.count).toBe(2)
    expect(r.source).toBe('override')
  })
  it('override applies even when fills are unavailable (restores a known count → gate can pass)', () => {
    const r = resolveTradeCount({ fills: { connected: false }, override: 1, nowMs: MON_10AM })
    expect(r.status).toBe('ok')
    expect(r.count).toBe(1)
  })
  it('clamps a negative/fractional override to a non-negative integer', () => {
    expect(resolveTradeCount({ fills: null, override: 2.9, nowMs: MON_10AM }).count).toBe(2)
    expect(resolveTradeCount({ fills: null, override: -5, nowMs: MON_10AM }).count).toBe(0)
  })
})
