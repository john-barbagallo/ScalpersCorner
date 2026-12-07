import { describe, it, expect } from 'vitest'
import { resolveDayLosses, lossesToday, DAYLOSSES_STALE_MS } from './dayLosses.js'

// round-trip draft with a realized (net-of-commission) P&L and an exit timestamp.
const trip = (realizedPnl, exitIso = '2026-07-13T14:30:00Z') => ({ tripKey: exitIso + realizedPnl, exitTs: exitIso, realizedPnl, accountId: 11, attribution: 'order-join' })
const fills = ({ roundTrips = [], asOf = null, connected = true } = {}) => ({ version: 2, connected, asOf, roundTrips, openPositions: [], unattributedFills: [] })

// Monday 2026-07-13, 10:00 ET (EDT) => 14:00Z. Session day = 2026-07-13.
const MON_10AM = Date.parse('2026-07-13T14:00:00Z')

describe('lossesToday — a loss is net-of-commission P&L < 0 (C.1)', () => {
  it('counts negative-net trips and not positive-net ones', () => {
    expect(lossesToday([trip(-50), trip(120), trip(-3)], MON_10AM)).toBe(2)
  })

  it('a GROSS-positive but COMMISSION-negative trip IS a loss (realizedPnl already net)', () => {
    // e.g. gross +$2.50 on a scalp, commission -$4.96 (4 sides MES) => realized -$2.46 => loss
    expect(lossesToday([trip(-2.46)], MON_10AM)).toBe(1)
  })

  it('SCRATCH (net exactly 0) is NOT a loss (strictly < 0)', () => {
    expect(lossesToday([trip(0)], MON_10AM)).toBe(0)
  })

  it('respects the 6:00pm ET session boundary (5:59pm counts today, 6:01pm is next session)', () => {
    const at559 = trip(-10, '2026-07-13T21:59:00Z') // 5:59pm ET
    const at601 = trip(-10, '2026-07-13T22:01:00Z') // 6:01pm ET -> next session
    expect(lossesToday([at559, at601], MON_10AM)).toBe(1)
  })

  it('excludes yesterday’s losing trips', () => {
    expect(lossesToday([trip(-10, '2026-07-10T18:00:00Z')], MON_10AM)).toBe(0)
  })
})

describe('resolveDayLosses — open positions never count (realized only)', () => {
  it('an open position contributes nothing (only completed round-trips are inspected)', () => {
    // openPosition carries no realizedPnl and isn't in roundTrips, so it can't be a loss
    const r = resolveDayLosses({ fills: { version: 2, connected: true, roundTrips: [trip(-40)], openPosition: { instrument: 'MES', dir: 'long', accountId: 11 }, openPositions: [{ instrument: 'MES', dir: 'long', accountId: 11 }], unattributedFills: [] }, nowMs: MON_10AM })
    expect(r.count).toBe(1) // just the one realized losing trip; the open position is ignored
  })
})

describe('resolveDayLosses — SAFE DEGRADATION (never a silent zero)', () => {
  it('fills not connected → unavailable, count NULL (not 0)', () => {
    const r = resolveDayLosses({ fills: { connected: false }, nowMs: MON_10AM })
    expect(r.status).toBe('unavailable')
    expect(r.count).toBeNull()
  })
  it('no fills payload → unavailable, not zero', () => {
    expect(resolveDayLosses({ fills: null, nowMs: MON_10AM }).count).toBeNull()
  })
  it('flags a stale fills snapshot but still returns the count', () => {
    const r = resolveDayLosses({ fills: fills({ roundTrips: [trip(-10)], asOf: new Date(MON_10AM - DAYLOSSES_STALE_MS - 60_000).toISOString() }), nowMs: MON_10AM })
    expect(r.status).toBe('stale')
    expect(r.count).toBe(1)
  })
})

describe('resolveDayLosses — manual override (C.4)', () => {
  it('override wins, marked source=override, works when fills are down', () => {
    const r = resolveDayLosses({ fills: { connected: false }, override: 1, nowMs: MON_10AM })
    expect(r.count).toBe(1)
    expect(r.source).toBe('override')
    expect(r.status).toBe('ok')
  })
  it('clamps negative/fractional override to a non-negative integer', () => {
    expect(resolveDayLosses({ fills: null, override: 1.8, nowMs: MON_10AM }).count).toBe(1)
    expect(resolveDayLosses({ fills: null, override: -3, nowMs: MON_10AM }).count).toBe(0)
  })
})
