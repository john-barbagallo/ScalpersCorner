import { describe, it, expect } from 'vitest'
import { contractsWithinBudget, budgetSizeText, BUDGET_SIZE_LABEL } from './budgetSize.js'
import { INSTRUMENTS, ROOTS } from '../instruments/registry.js'
import { RISK_LIMITS } from './contractRisk.js'

const ok = (root, stop, budget, unit = 'ticks') => {
  const r = contractsWithinBudget(root, stop, budget, unit)
  expect(r.status).toBe('ok')
  return r
}

describe('contractsWithinBudget — every registry root (10-tick stop, $1,000 budget)', () => {
  // tick value in cents straight from the exchange spec (independent of the registry's derived figure)
  const TICK_CENTS = { ES: 1250, MES: 125, NQ: 500, MNQ: 50, YM: 500, MYM: 50, RTY: 500, M2K: 50, GC: 1000, MGC: 100, SI: 2500, SIL: 500, CL: 1000, MCL: 100, NG: 1000, MNG: 100 }
  it('covers all 16 roots', () => { expect(Object.keys(TICK_CENTS).sort()).toEqual([...ROOTS].sort()) })
  for (const root of ROOTS) {
    it(`${root}: floor(100000 / (10 × ${TICK_CENTS[root]}))`, () => {
      expect(INSTRUMENTS[root].tickValueCents).toBe(TICK_CENTS[root])
      const r = ok(root, '10', '1000')
      const per = 10 * TICK_CENTS[root]
      expect(r.riskPerContractCents).toBe(per)
      expect(r.contracts).toBe(Math.floor(100000 / per))
      expect(r.totalCents).toBe(r.contracts * per)
      expect(r.totalCents).toBeLessThanOrEqual(100000)
      expect(r.spareCents).toBe(100000 - r.totalCents)
      expect(r.label).toBe(BUDGET_SIZE_LABEL)
      expect(BUDGET_SIZE_LABEL).toBe('suggestion — confirm before entry')
    })
  }
})

describe('worked examples', () => {
  it('NQ 20 ticks, $500 -> $100/contract -> 5', () => {
    const r = ok('NQ', '20', '500'); expect(r.riskPerContractCents).toBe(10000); expect(r.contracts).toBe(5); expect(r.spareCents).toBe(0)
  })
  it('NQ 20 ticks as 5 points gives the same answer', () => { expect(ok('NQ', '5', '500', 'points').contracts).toBe(5) })
  it('CL 10 ticks (0.10), $250 -> $100/contract -> 2 ($50 unused)', () => {
    const r = ok('CL', '0.10', '250', 'points'); expect(r.stopTicks).toBe(10); expect(r.contracts).toBe(2); expect(r.spareCents).toBe(5000)
  })
  it('GC 15 ticks ($150), $400 -> 2', () => { expect(ok('GC', '15', '400').contracts).toBe(2) })
  it('MGC 15 ticks ($15), $400 -> 26 ($10 unused)', () => { const r = ok('MGC', '15', '400'); expect(r.contracts).toBe(26); expect(r.spareCents).toBe(1000) })
  it('MNG 25 ticks ($25), $160 -> 6', () => { expect(ok('MNG', '25', '160').contracts).toBe(6) })
  it('NG 0.025 points = 25 ticks ($250), $160 -> 0 with the reason', () => {
    const r = ok('NG', '0.025', '160', 'points'); expect(r.contracts).toBe(0); expect(r.oneAboveBudget).toBe(true); expect(r.totalCents).toBe(0)
    expect(budgetSizeText(r, 'NG').headline).toBe('0 contracts — one NG contract risks $250.00, above your $160.00 budget.')
  })
  it('SI 0.05 points = 10 ticks ($250), SIL ($50) at $300 -> 1 and 6', () => {
    expect(ok('SI', '0.05', '300', 'points').contracts).toBe(1); expect(ok('SIL', '0.05', '300', 'points').contracts).toBe(6)
  })
  it('YM / MYM 1-point ticks: 30 ticks, $200 -> 1 ($150) and 13 ($15)', () => { expect(ok('YM', '30', '200').contracts).toBe(1); expect(ok('MYM', '30', '200').contracts).toBe(13) })
  it('RTY / M2K 0.1 ticks: 2.5 points = 25 ticks, $1,000 -> 8 and 80', () => {
    expect(ok('RTY', '2.5', '1,000', 'points').contracts).toBe(8); expect(ok('M2K', '2.5', '$1,000', 'points').contracts).toBe(80)
  })
})

describe('rounding edges', () => {
  it('budget exactly a multiple uses all of it', () => { const r = ok('ES', '8', '300'); expect(r.contracts).toBe(3); expect(r.spareCents).toBe(0) })
  it('one cent short of a multiple rounds down', () => { const r = ok('ES', '8', '299.99'); expect(r.contracts).toBe(2); expect(r.spareCents).toBe(9999) })
  it('one cent over a multiple does not round up', () => { expect(ok('ES', '8', '300.01').contracts).toBe(3) })
  it('budget exactly one contract -> 1; one cent less -> 0 (never a silent 1)', () => {
    expect(ok('MES', '8', '10').contracts).toBe(1)
    const r = ok('MES', '8', '9.99'); expect(r.contracts).toBe(0); expect(r.oneAboveBudget).toBe(true)
    expect(budgetSizeText(r, 'MES').headline).toBe('0 contracts — one MES contract risks $10.00, above your $9.99 budget.')
  })
  it('cents read exactly (no float drift): $0.29 vs 0.1 binary noise', () => { expect(ok('MNG', '1', '0.29').contracts).toBe(0); expect(ok('MNQ', '1', '0.50').contracts).toBe(1) })
})

describe('invalid and empty inputs', () => {
  it('stop empty / budget empty / both', () => {
    expect(contractsWithinBudget('ES', '', '')).toEqual({ status: 'empty', need: 'both' })
    expect(contractsWithinBudget('ES', '', '500')).toEqual({ status: 'empty', need: 'stop' })
    expect(contractsWithinBudget('ES', '8', '', 'ticks')).toEqual({ status: 'empty', need: 'budget' })
    expect(contractsWithinBudget('ES', null, null)).toEqual({ status: 'empty', need: 'both' })
    expect(contractsWithinBudget('ES', '4.', '500')).toEqual({ status: 'empty', need: 'stop' }) // mid-typing
  })
  it('stop zero / negative / off-grid / non-numeric / too large', () => {
    for (const [s, u] of [['0', 'ticks'], ['0', 'points'], ['-4', 'points'], ['4.1', 'points'], ['abc', 'points'], ['2.5', 'ticks'], ['100001', 'ticks']]) {
      const r = contractsWithinBudget('ES', s, '500', u)
      expect(r.status).toBe('invalid'); expect(r.field).toBe('stop')
    }
  })
  it('budget zero / negative / non-numeric / over the limit / scientific', () => {
    for (const b of ['0', '0.00', '-5', 'abc', '1e5', '$', '1000000.01', '12.345']) {
      const r = contractsWithinBudget('ES', '8', b, 'ticks')
      expect(r.status).toBe('invalid'); expect(r.field).toBe('budget')
    }
  })
  it('unknown root is refused, never guessed', () => {
    expect(contractsWithinBudget('ZB', '8', '500', 'ticks')).toMatchObject({ status: 'invalid', field: 'root' })
    expect(contractsWithinBudget(undefined, '8', '500', 'ticks')).toMatchObject({ status: 'invalid', field: 'root' })
  })
  it('the budget is only the typed text: numbers-as-objects are not read as a balance', () => {
    expect(contractsWithinBudget('ES', '8', { balance: 50000 }, 'ticks').status).toBe('invalid')
  })
})

describe('huge values', () => {
  it('maximum budget with the smallest risk stays exact and flags the contracts-field limit', () => {
    const r = ok('MYM', '1', String(RISK_LIMITS.maxBudgetCents / 100)) // $1,000,000 / $0.50
    expect(r.contracts).toBe(2000000); expect(r.totalCents).toBe(RISK_LIMITS.maxBudgetCents); expect(r.aboveQtyLimit).toBe(true)
    expect(budgetSizeText(r, 'MYM').detail).toMatch(/more than the 500 contracts/)
  })
  it('maximum stop with a tiny budget -> 0', () => {
    const r = ok('SI', String(RISK_LIMITS.maxStopTicks), '1000000') // 100,000 × $25 = $2.5M per contract
    expect(r.riskPerContractCents).toBe(250000000); expect(r.contracts).toBe(0)
  })
  it('500 contracts exactly is not above the limit', () => { const r = ok('MNQ', '1', '250'); expect(r.contracts).toBe(500); expect(r.aboveQtyLimit).toBe(false) })
})

describe('budgetSizeText', () => {
  it('ok, plural and singular', () => {
    const t = budgetSizeText(ok('NQ', '20', '500'), 'NQ')
    expect(t.headline).toBe('5 NQ contracts within your $500.00 budget.')
    expect(t.detail).toBe('$500.00 ÷ $100.00 per contract = 5 whole contracts (rounded down) · 5 × $100.00 = $500.00 gross risk, $0.00 of the budget unused.')
    expect(budgetSizeText(ok('NQ', '20', '150'), 'NQ').headline).toBe('1 NQ contract within your $150.00 budget.')
  })
  it('empty and invalid', () => {
    expect(budgetSizeText(contractsWithinBudget('ES', '', ''), 'ES').headline).toBe('Enter a planned stop and a risk budget to see how many contracts fit.')
    expect(budgetSizeText(contractsWithinBudget('ES', '8', 'x', 'ticks'), 'ES').headline).toBe('No figure until the risk budget is corrected.')
    expect(budgetSizeText(null, 'ES')).toBeNull()
  })
})

// Gate 1 financial verification: across every root, a sweep of stops and budgets (cents included), the suggestion is the
// LARGEST whole quantity whose gross planned risk fits the budget — never over it, never a silent 1.
describe('never above the budget (sweep, all 16 roots)', () => {
  it('contracts × risk per contract <= budget < (contracts + 1) × risk per contract', () => {
    let checked = 0
    for (const root of ROOTS) {
      const tick = INSTRUMENTS[root].tickValueCents
      for (let ticks = 1; ticks <= 120; ticks += 7) {
        for (const cents of [1, 99, 1250, 4999, 10000, 33333, 100001, 250050, 1000000]) {
          if (cents > RISK_LIMITS.maxBudgetCents) continue
          const r = contractsWithinBudget(root, String(ticks), (cents / 100).toFixed(2), 'ticks')
          if (r.status !== 'ok') continue
          const per = ticks * tick
          expect(r.riskPerContractCents).toBe(per)
          expect(r.contracts * per).toBeLessThanOrEqual(cents)
          expect((r.contracts + 1) * per).toBeGreaterThan(cents)
          expect(Number.isInteger(r.contracts) && r.contracts >= 0).toBe(true)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(1000)
  })
})
