// V2.2.2 Issue A — the readiness ratings in words. Display only: proves the line states exactly the values the gate
// evaluates (readinessGate), never a default, and that the gate's policy is untouched.
import { describe, it, expect } from 'vitest'
import { readinessSummary, NOT_RATED } from './readinessSummary.js'
import { readinessGate } from '../engine/gates.js'
import { sessionCheck } from './check.js'
import config from '../engine/config.js'

describe('readinessSummary', () => {
  it('7/4/8 reads "Focus 7/10 · Stress 4/10 · Sleep 8/10" and the gate passes on the same values', () => {
    const r = { focus: 7, stress: 4, sleep: 8 }
    expect(readinessSummary(r).text).toBe('Focus 7/10 · Stress 4/10 · Sleep 8/10')
    expect(readinessSummary(r).complete).toBe(true)
    expect(readinessGate(r).pass).toBe(true)
  })
  it('an unanswered factor reads "not rated" — never a number', () => {
    expect(readinessSummary({ focus: null, stress: null, sleep: null }).text).toBe('Focus not rated · Stress not rated · Sleep not rated')
    expect(readinessSummary({}).text).toBe(`Focus ${NOT_RATED} · Stress ${NOT_RATED} · Sleep ${NOT_RATED}`)
    expect(readinessSummary(undefined).complete).toBe(false)
    const p = readinessSummary({ focus: 7, stress: '', sleep: undefined })
    expect(p.text).toBe('Focus 7/10 · Stress not rated · Sleep not rated')
    expect(p.complete).toBe(false)
    expect(readinessSummary({ focus: 'x', stress: NaN, sleep: 1 }).text).toBe('Focus not rated · Stress not rated · Sleep 1/10')
  })
  it('every value 1..10 of every factor is stated exactly', () => {
    for (let v = 1; v <= 10; v++) {
      expect(readinessSummary({ focus: v, stress: v, sleep: v }).text).toBe(`Focus ${v}/10 · Stress ${v}/10 · Sleep ${v}/10`)
    }
  })
})

describe('"not rated" is exactly the completion layer\'s "missing" (one shared rule, session/check.js present)', () => {
  it('for every kind of value a stored entry could hold', () => {
    const values = [null, undefined, '', 0, 1, 7, 10, '7', ' ', 'x', NaN, 7.5]
    const passAll = { gates: { readiness: { pass: true }, volatility: { pass: true }, lossLimit: { pass: true }, window: { pass: true } } }
    for (const v of values) {
      const readiness = { focus: v, stress: 4, sleep: 8 }
      const missing = sessionCheck(passAll, { readiness, vixBucket: 'NORMAL', atr: 4, atrBaseline: 4 }).gates.readiness.missing
      expect(readinessSummary(readiness).parts[0].value == null, `value ${JSON.stringify(v)}`).toBe(missing.includes('focus'))
    }
  })
})

describe('the readiness policy is unchanged (worst-of; Focus/Sleep floors, Stress ceiling)', () => {
  const pass = (r) => readinessGate(r).pass
  it('thresholds as configured: floor 4, ceiling 7', () => {
    expect(config.gates.readiness).toEqual({ factorFloor: 4, stressCeiling: 7 })
  })
  it('around each threshold', () => {
    expect(pass({ focus: 4, stress: 1, sleep: 10 })).toBe(false)
    expect(pass({ focus: 5, stress: 1, sleep: 10 })).toBe(true)
    expect(pass({ focus: 10, stress: 1, sleep: 4 })).toBe(false)
    expect(pass({ focus: 10, stress: 1, sleep: 5 })).toBe(true)
    expect(pass({ focus: 10, stress: 6, sleep: 10 })).toBe(true)
    expect(pass({ focus: 10, stress: 7, sleep: 10 })).toBe(false)
  })
  it('high stress fails even with otherwise perfect inputs (worst-of, never averaged)', () => {
    expect(pass({ focus: 10, stress: 10, sleep: 10 })).toBe(false)
    expect(pass({ focus: 10, stress: 9, sleep: 10 })).toBe(false)
  })
  it('all minimums fail (focus and sleep); 10/10/10 fails on stress — the copied "12345678910" was never these values', () => {
    expect(readinessGate({ focus: 1, stress: 1, sleep: 1 }).reason).toMatch(/Focus 1 <= 4, Sleep 1 <= 4/)
    expect(readinessGate({ focus: 10, stress: 10, sleep: 10 }).reason).toMatch(/Stress 10 >= 7/)
  })
})
