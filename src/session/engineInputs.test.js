// S3c — ATR unification: equivalence with the old two-input wiring when the inputs were equal, and the documented
// behaviour when they differed. The engine (evaluate / gates / sizing / atrState) is not modified.

import { buildEngineCtx } from './engineInputs.js'
import { evaluate } from '../engine/index.js'
import { atrState } from '../engine/reads/index.js'

const sizing = (balance) => ({ balance, source: 'live', status: 'ok' })
const counts = { count: 0, source: 'live', status: 'ok' }
const readiness = { focus: 7, stress: 3, sleep: 7 }

// the pre-unification wiring: reads-panel ATR -> state; a SEPARATE ctx.atrPoints -> sizing
function legacy({ readsAtr, baseline, atrPoints, balance, instrument, timeET, vix }) {
  return evaluate({
    regimeSignals: { vixBucket: vix }, atr: { state: atrState(readsAtr, baseline) }, readiness, atrPoints, instrument,
    eveningWindowEnabled: false, timeET, balance, tradeCount: 0, dayLosses: 0, countsUnavailable: false,
  })
}
function unified({ atr, baseline, balance, instrument, timeET, vix }) {
  return evaluate(buildEngineCtx({
    ctx: { instrument, eveningWindowEnabled: false }, readiness, vixBucket: vix, atrState: atrState(atr, baseline), atr,
    timeET, sizing: sizing(balance), tradeCount: counts, dayLosses: counts,
  }))
}

describe('ATR unification — equivalence when the two old inputs were equal', () => {
  const grid = []
  for (const atr of [0.5, 1, 2.75, 4, 6.25, 9, 14, 30])
    for (const baseline of [2, 4, 7])
      for (const balance of [2500, 50000, 150000])
        for (const instrument of ['MES', 'ES'])
          for (const timeET of [630, 900, 1200])
            for (const vix of ['LOW', 'NORMAL', 'HIGH']) grid.push({ atr, baseline, balance, instrument, timeET, vix })

  it(`identical engine output on ${grid.length} combinations (gates, goNoGo, reasons, size)`, () => {
    for (const p of grid) {
      const a = legacy({ ...p, readsAtr: p.atr, atrPoints: p.atr })
      const b = unified(p)
      expect(b).toEqual(a)
    }
    expect(grid.length).toBeGreaterThan(1000)
  })
})

describe('ATR unification — behaviour when the old inputs differed (documented, not silent)', () => {
  it('gates are unaffected (they always used the reads-panel ATR); the size now follows the same ATR', () => {
    const p = { baseline: 4, balance: 50000, instrument: 'MES', timeET: 630, vix: 'NORMAL' }
    const old = legacy({ ...p, readsAtr: 4, atrPoints: 8 }) // volatility ATR 4, sizing ATR 8
    const now = unified({ ...p, atr: 4 })
    expect(now.gates).toEqual(old.gates)
    expect(now.goNoGo).toBe(old.goNoGo)
    expect(old.sizeSuggestion.stopPts).toBe(10) // 1.25 × 8
    expect(now.sizeSuggestion.stopPts).toBe(5) // 1.25 × 4 — the ATR that also drives the volatility check
    expect(now.sizeSuggestion.contracts).toBe(20) // 1% of 50k = 500 / (5 × $5) = 20 (MES cap 20)
    expect(old.sizeSuggestion.contracts).toBe(10)
  })

  it('no ATR entered -> no stop width -> 0 contracts (the existing "enter an ATR" state), never a placeholder 4', () => {
    const r = evaluate(buildEngineCtx({
      ctx: { instrument: 'MES', eveningWindowEnabled: false }, readiness, vixBucket: 'NORMAL', atrState: 'NORMAL', atr: null,
      timeET: 630, sizing: sizing(50000), tradeCount: counts, dayLosses: counts,
    }))
    expect(r.sizeSuggestion.stopPts).toBe(0)
    expect(r.sizeSuggestion.contracts).toBe(0)
    expect(r.sizeSuggestion.label).toBe('suggestion — confirm before entry')
  })

  it('sizing thresholds are untouched: k 1.25, 1% risk, tick 0.25, caps MES 20 / ES 2', () => {
    const r = unified({ atr: 0.5, baseline: 4, balance: 150000, instrument: 'ES', timeET: 630, vix: 'NORMAL' })
    expect(r.sizeSuggestion.capped).toBe(true)
    expect(r.sizeSuggestion.contracts).toBe(2)
  })
})
