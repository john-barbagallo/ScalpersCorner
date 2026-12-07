// Engine orchestrator tests — POST-TEARDOWN. The engine computes ONLY the hard gates (GO/NO-GO from gates
// alone) and the advisory position size. The strategy layer is gone. Includes REGRESSION GUARDS against the
// exact bug class Commit 0 found: a branch that let a load-bearing output (sizing) or the gate verdict get
// bypassed. (docs/BATCH1_COMMIT0_FINDINGS.md · CC_BRIEF_Batch1_Commit1_ADDENDUM §B.)

import { describe, it, expect } from 'vitest'
import { evaluate } from './evaluate.js'
import { evaluateGates } from './gates.js'

// A ctx with every gate passing + valid sizing inputs. timeET is minutes-from-midnight ET (10:00 = 600).
const passingCtx = () => ({
  timeET: 600,
  market: { status: 'open', reason: '' }, // a regular trading day (window policy SW-3)
  dayLosses: 0,
  tradeCount: 0,
  readiness: { focus: 7, stress: 3, sleep: 7 },
  atr: { state: 'NORMAL' },
  regimeSignals: { vixBucket: 'NORMAL' },
  atrPoints: 4,
  balance: 50000,
  instrument: 'MES',
})

describe('evaluate — gates → GO/NO-GO', () => {
  it('all gates pass → GO, with the four gates present', () => {
    const r = evaluate(passingCtx())
    expect(r.goNoGo).toBe('GO')
    expect(Object.keys(r.gates).sort()).toEqual(['lossLimit', 'readiness', 'volatility', 'window'])
    expect(Object.values(r.gates).every((g) => g.pass)).toBe(true)
  })
  it('a failed gate → NO-GO (outside the window)', () => {
    const r = evaluate({ ...passingCtx(), timeET: 900 }) // 15:00 = window closed (SW-3)
    expect(r.goNoGo).toBe('NO-GO')
    expect(r.gates.window.pass).toBe(false)
  })
  it('volatility gate fails on VIX HIGH (vixBucket is load-bearing)', () => {
    const r = evaluate({ ...passingCtx(), regimeSignals: { vixBucket: 'HIGH' } })
    expect(r.goNoGo).toBe('NO-GO')
    expect(r.gates.volatility.pass).toBe(false)
  })
})

describe('evaluate — position size', () => {
  it('computes a real suggestion from ATR/balance/instrument', () => {
    const r = evaluate(passingCtx()) // 1.25×4 = 5pt stop; risk/ct = 5×$5 = $25; 1%×50k = $500; 500/25 = 20
    expect(r.sizeSuggestion.stopPts).toBe(5)
    expect(r.sizeSuggestion.contracts).toBe(20)
  })
})

// ─── REGRESSION GUARD 1 — sizing is UNCONDITIONAL (the 0/0/0 bug) ──────────────────────────────────────────
describe('GUARD: sizing is computed on EVERY path (no branch/flag/detection can zero it)', () => {
  it('non-zero when gates PASS', () => {
    expect(evaluate(passingCtx()).sizeSuggestion.contracts).toBeGreaterThan(0)
  })
  it('non-zero when gates FAIL (sizing does not depend on GO/NO-GO)', () => {
    const r = evaluate({ ...passingCtx(), dayLosses: 5 }) // loss-limit fails → NO-GO
    expect(r.goNoGo).toBe('NO-GO')
    expect(r.sizeSuggestion.contracts).toBeGreaterThan(0)
    expect(r.sizeSuggestion.stopPts).toBeGreaterThan(0)
  })
  it('non-zero for a MINIMAL ctx with only ATR/balance/instrument — the path that used to early-return 0/0/0', () => {
    const r = evaluate({ atrPoints: 4, balance: 50000, instrument: 'MES' })
    expect(r.sizeSuggestion.stopPts).toBeGreaterThan(0)
    expect(r.sizeSuggestion.contracts).toBeGreaterThan(0)
  })
})

// ─── REGRESSION GUARD 2 — GO/NO-GO derives from gates ALONE, unconditionally ───────────────────────────────
describe('GUARD: GO/NO-GO comes from gates on every path (no early return can bypass gate evaluation)', () => {
  it('evaluate().goNoGo always equals the gate-only verdict', () => {
    for (const ctx of [passingCtx(), { ...passingCtx(), timeET: 900 }, { atrPoints: 4, balance: 50000, instrument: 'MES' }]) {
      expect(evaluate(ctx).goNoGo).toBe(evaluateGates(ctx).goNoGo)
    }
  })
  it('the minimal/no-strategy-fields ctx (old stubbed path) still gets a real gate verdict, not a permissive default', () => {
    const r = evaluate({ atrPoints: 4, balance: 50000, instrument: 'MES' }) // no timeET → outside window
    expect(r.goNoGo).toBe('NO-GO') // gates evaluated, not defaulted-permissive
    expect(r.gates.window.pass).toBe(false)
  })
})
