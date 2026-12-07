// R5 Shadow Ledger — grading math tests.
import { describe, it, expect } from 'vitest'
import { gradeCall, costInR, grossR, callIsValid, roundTripCostPoints, flagExit } from './grade.js'

const RT = roundTripCostPoints() // 0.996

describe('MES cost model', () => {
  it('round-trip cost = 0.996 pt (commission 0.496 + slippage 0.5)', () => {
    expect(RT).toBeCloseTo(0.996, 6)
  })
  it('costInR scales with risk', () => {
    expect(costInR(100, 90)).toBeCloseTo(0.0996, 6) // risk 10
    expect(costInR(100, 95)).toBeCloseTo(0.1992, 6) // risk 5 -> double
    expect(costInR(100, 100)).toBe(0) // no risk -> guard
  })
})

describe('grossR / gradeCall — long', () => {
  const base = { direction: 'long', entry: 100, stop: 90 } // risk 10
  it('+1R win net of cost', () => {
    const g = gradeCall({ ...base, exit: 110 })
    expect(g.grossR).toBeCloseTo(1.0, 6)
    expect(g.netR).toBeCloseTo(1.0 - 0.0996, 6)
    expect(g.valid).toBe(true)
    expect(g.abandoned).toBe(false)
  })
  it('-1R loss at stop', () => {
    const g = gradeCall({ ...base, exit: 90 })
    expect(g.grossR).toBeCloseTo(-1.0, 6)
    expect(g.netR).toBeCloseTo(-1.0996, 6)
  })
  it('partial +0.5R', () => {
    expect(grossR('long', 100, 90, 105)).toBeCloseTo(0.5, 6)
  })
})

describe('grossR / gradeCall — short', () => {
  const base = { direction: 'short', entry: 100, stop: 110 } // risk 10, stop above
  it('+1R win when price falls', () => {
    const g = gradeCall({ ...base, exit: 90 })
    expect(g.grossR).toBeCloseTo(1.0, 6)
    expect(g.netR).toBeCloseTo(1.0 - 0.0996, 6)
  })
  it('-1R loss at stop', () => {
    expect(gradeCall({ ...base, exit: 110 }).grossR).toBeCloseTo(-1.0, 6)
  })
})

describe('worst-case rule — abandoned calls grade at the stop (-1R gross)', () => {
  it('long with no exit', () => {
    const g = gradeCall({ direction: 'long', entry: 100, stop: 90, exit: null })
    expect(g.abandoned).toBe(true)
    expect(g.grossR).toBeCloseTo(-1.0, 6)
    expect(g.netR).toBeCloseTo(-1.0996, 6)
  })
  it('short with empty-string exit', () => {
    const g = gradeCall({ direction: 'short', entry: 100, stop: 110, exit: '' })
    expect(g.abandoned).toBe(true)
    expect(g.grossR).toBeCloseTo(-1.0, 6)
  })
})

describe('validity — stop must be on the correct side of entry', () => {
  it('long needs stop below entry', () => {
    expect(callIsValid({ direction: 'long', entry: 100, stop: 90 })).toBe(true)
    expect(callIsValid({ direction: 'long', entry: 100, stop: 110 })).toBe(false)
  })
  it('short needs stop above entry', () => {
    expect(callIsValid({ direction: 'short', entry: 100, stop: 110 })).toBe(true)
    expect(callIsValid({ direction: 'short', entry: 100, stop: 90 })).toBe(false)
  })
  it('invalid call grades to zero, valid=false', () => {
    const g = gradeCall({ direction: 'long', entry: 100, stop: 110, exit: 120 })
    expect(g.valid).toBe(false)
    expect(g.netR).toBe(0)
  })
})

describe('flagExit — advisory bar verification (never blocks)', () => {
  it('flags an exit outside the day range', () => {
    expect(flagExit({ exit: 130 }, { low: 95, high: 120 })).toMatchObject({ flagged: true })
  })
  it('no flag inside range or without bar data', () => {
    expect(flagExit({ exit: 110 }, { low: 95, high: 120 })).toBe(null)
    expect(flagExit({ exit: 110 }, null)).toBe(null)
    expect(flagExit({ exit: null }, { low: 95, high: 120 })).toBe(null)
  })
})
