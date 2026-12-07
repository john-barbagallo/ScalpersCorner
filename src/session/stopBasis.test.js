// V2.2.2 Issue B — why the stop used for sizing is not the ATR. Proves the explanation always describes the ENGINE's
// own result (suggestSize, unchanged) and recomputes the owner's example independently.
import { describe, it, expect } from 'vitest'
import { stopBasis } from './stopBasis.js'
import { suggestSize } from '../engine/sizing.js'
import config from '../engine/config.js'

const basis = (atr, instrument = 'ES', balance = 49421) => stopBasis(atr, suggestSize({ atrPoints: atr, balance, instrument }))

describe('the sizing policy (unchanged)', () => {
  it('k = 1.25, tick 0.25, 1% risk, ES $50 / MES $5 per point, caps ES 2 / MES 20', () => {
    expect(config.sizing).toMatchObject({ k: 1.25, tickSize: 0.25, riskPct: 0.01, pointValue: { ES: 50, MES: 5 }, maxContracts: { ES: 2, MES: 20 } })
  })
})

describe('the owner example, recomputed independently', () => {
  it('ATR 12 -> stop 15 (1.25 × 12, already on the tick grid); ES $750 per contract; 1% of $49,421 = $494.21 -> 0 ES', () => {
    const s = suggestSize({ atrPoints: 12, balance: 49421, instrument: 'ES' })
    expect(s.stopPts).toBe(15)
    expect(s.riskPerContract).toBe(750)
    expect(s.fixedRiskSlice).toBeCloseTo(494.21, 10)
    expect(s.contracts).toBe(0)
    expect(Math.floor(494.21 / 600)).toBe(0) // a 12-pt stop would ALSO give 0: the zero proves nothing about the stop
    const b = basis(12)
    expect(b.stopPts).toBe(15)
    expect(b.rounded).toBe(false)
    expect(b.reason).toBe('1.25 × your 12-pt ATR')
    expect(b.riskText).toBe('15 pts × $50 per point = $750 risk per ES contract')
  })
  it('the same inputs on MES: $75 per contract, floor(494.21 / 75) = 6 MES', () => {
    const s = suggestSize({ atrPoints: 12, balance: 49421, instrument: 'MES' })
    expect([s.stopPts, s.riskPerContract, s.contracts]).toEqual([15, 75, 6])
    expect(basis(12, 'MES').riskText).toBe('15 pts × $5 per point = $75 risk per MES contract')
  })
})

describe('rounding to the tick is stated when it happens', () => {
  it('ATR 12.1 -> 15.125 -> 15.25 (nearest 0.25)', () => {
    const b = basis(12.1)
    expect(b.stopPts).toBe(15.25)
    expect(b.rounded).toBe(true)
    expect(b.reason).toBe('1.25 × your 12.1-pt ATR = 15.125 pts, rounded to the nearest 0.25-pt tick')
    expect(b.riskText).toBe('15.25 pts × $50 per point = $762.50 risk per ES contract')
  })
  it('ATR 10 -> 12.5 (exact); ATR 0.25 -> 0.3125 -> 0.25', () => {
    expect(basis(10)).toMatchObject({ stopPts: 12.5, rounded: false })
    expect(basis(0.25)).toMatchObject({ stopPts: 0.25, rounded: true })
  })
  it('for every ATR on a fine grid and both instruments, the explanation matches the engine exactly', () => {
    for (let q = 1; q <= 400; q++) {
      const atr = q / 8 // 0.125 .. 50
      for (const instrument of ['ES', 'MES']) {
        const s = suggestSize({ atrPoints: atr, balance: 50000, instrument })
        const b = stopBasis(atr, s)
        if (s.stopPts <= 0) { expect(b).toBeNull(); continue }
        expect(b.stopPts).toBe(s.stopPts)
        expect(b.riskPerContract).toBe(s.riskPerContract)
        expect(b.riskPerContract).toBe(s.stopPts * config.sizing.pointValue[instrument])
        expect(Math.abs(b.raw - 1.25 * atr)).toBeLessThan(1e-9)
      }
    }
  })
})

describe('no stop width -> nothing is explained (the size card says "Sizing unavailable")', () => {
  it('missing, zero, negative or unreadable ATR', () => {
    for (const atr of [null, undefined, '', 0, -3, 'abc', NaN]) expect(stopBasis(atr, suggestSize({ atrPoints: atr, balance: 50000, instrument: 'ES' }))).toBeNull()
    expect(stopBasis(12, null)).toBeNull()
  })
  it('an ATR so small the stop rounds to 0 ticks (0.05 -> 0.0625 -> 0): no explanation of a zero stop', () => {
    expect(basis(0.05)).toBeNull()
  })
  it('a stop that is NOT the engine\'s for this ATR (stale or mismatched caller) is never explained', () => {
    expect(stopBasis(12, { stopPts: 12, riskPerContract: 600, instrument: 'ES' })).toBeNull()
    expect(stopBasis(10, suggestSize({ atrPoints: 12, balance: 50000, instrument: 'ES' }))).toBeNull()
  })
  it('a risk figure that does not match stop × point value is not restated', () => {
    expect(stopBasis(12, { stopPts: 15, riskPerContract: 700, instrument: 'ES' }).riskText).toBeNull()
  })
})

describe('size boundaries (engine, unchanged)', () => {
  it('whole contracts only: floor, never rounded up', () => {
    expect(suggestSize({ atrPoints: 4, balance: 50000, instrument: 'MES' }).contracts).toBe(20) // 500/25 = 20 exactly
    expect(suggestSize({ atrPoints: 4, balance: 49999, instrument: 'MES' }).contracts).toBe(19) // 499.99/25 = 19.9996
  })
  it('the per-instrument sanity cap: ES 2, MES 20', () => {
    const es = suggestSize({ atrPoints: 1, balance: 1_000_000, instrument: 'ES' })
    expect([es.contracts, es.capped, es.maxContracts]).toEqual([2, true, 2])
    const mes = suggestSize({ atrPoints: 1, balance: 1_000_000, instrument: 'MES' })
    expect([mes.contracts, mes.capped, mes.maxContracts]).toEqual([20, true, 20])
  })
})
