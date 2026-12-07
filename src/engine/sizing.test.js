import { describe, it, expect } from 'vitest'
import { suggestSize } from './sizing.js'

describe('suggestSize (§5 LOCKED)', () => {
  it('MES: ATR 4pts, $50k balance -> stop 5pts, $25/contract, 20 contracts', () => {
    const s = suggestSize({ atrPoints: 4, balance: 50000, instrument: 'MES' })
    expect(s.stopPts).toBe(5) // round(1.25*4)=5, snapped to 0.25 tick
    expect(s.riskPerContract).toBe(25) // 5 * $5/pt
    expect(s.fixedRiskSlice).toBe(500) // 1% of 50k
    expect(s.contracts).toBe(20) // floor(500/25)
  })

  it('ES: same reads -> $250/contract, 2 contracts', () => {
    const s = suggestSize({ atrPoints: 4, balance: 50000, instrument: 'ES' })
    expect(s.riskPerContract).toBe(250) // 5 * $50/pt
    expect(s.contracts).toBe(2) // floor(500/250)
  })

  it('snaps the stop to the nearest tick (0.25)', () => {
    // 1.25 * 3.3 = 4.125 -> nearest 0.25 = 4.25
    const s = suggestSize({ atrPoints: 3.3, balance: 50000, instrument: 'MES' })
    expect(s.stopPts).toBe(4.25)
  })

  it('zero ATR -> zero contracts (no divide-by-zero)', () => {
    const s = suggestSize({ atrPoints: 0, balance: 50000, instrument: 'MES' })
    expect(s.contracts).toBe(0)
  })

  it('always carries the suggestion label (non-negotiable #4)', () => {
    const s = suggestSize({ atrPoints: 4, balance: 50000 })
    expect(s.label).toMatch(/suggestion/i)
  })

  describe('A.5 max-contracts sanity ceiling (per-instrument)', () => {
    it('a normal size below the cap is untouched (capped:false)', () => {
      const s = suggestSize({ atrPoints: 4, balance: 50000, instrument: 'MES' }) // 20 = exactly the MES cap
      expect(s.contracts).toBe(20)
      expect(s.capped).toBe(false)
    })
    it('MES: clamps the pathological low-ATR / high-balance edge to the MES cap (20)', () => {
      const s = suggestSize({ atrPoints: 0.25, balance: 500000, instrument: 'MES' })
      expect(s.capped).toBe(true)
      expect(s.contracts).toBe(20)
      expect(s.maxContracts).toBe(20)
    })
    it('ES: clamps to the NOTIONAL-EQUIVALENT cap (2), not the MES 20 — no 10x risk at the boundary', () => {
      const s = suggestSize({ atrPoints: 0.25, balance: 500000, instrument: 'ES' })
      expect(s.capped).toBe(true)
      expect(s.contracts).toBe(2) // ES cap, not 20
      expect(s.maxContracts).toBe(2)
    })
    it('ES: a normal ES size at/below its cap is untouched', () => {
      const s = suggestSize({ atrPoints: 4, balance: 50000, instrument: 'ES' }) // raw 2 = exactly the ES cap
      expect(s.contracts).toBe(2)
      expect(s.capped).toBe(false)
    })
  })
})
