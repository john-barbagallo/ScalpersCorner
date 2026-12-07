// SC-R1.8 (audit SC-031): one reading of a typed price or distance. What could mean two numbers is refused, never guessed.
import { describe, it, expect } from 'vitest'
import { readDecimal, readWhole, decimalProblem } from './decimalInput.js'
import { riskForStop, convertStopText } from './contractRisk.js'

describe('readDecimal', () => {
  it.each([
    ['5801.25', 5801.25], ['0.25', 0.25], ['.5', 0.5], ['5801.', 5801], [' 12 ', 12], ['0', 0],
    ['0,25', 0.25], [',25', 0.25], ['5801,25', 5801.25], ['5801,5', 5801.5], ['0,125', 0.125], ['5801,125', 5801.125], // a decimal comma, unmistakable
  ])('%s is %s', (t, v) => { expect(readDecimal(t)).toEqual({ status: 'ok', value: v }) })
  it.each(['1,000', '6,000', '25,000', '999,125', '10,250'])('%s could be a thousand or a decimal: ambiguous', (t) => { expect(readDecimal(t)).toEqual({ status: 'ambiguous' }) })
  it.each(['6,000.25', '25,000.', '1,234,567', '1,234,567.5'])('%s is grouped: refused as in every stop before, never read', (t) => { expect(readDecimal(t)).toEqual({ status: 'grouped' }) })
  it.each(['1,2,3', '1,00,000', '1.000,25', '1,000,00', '12,3456.5', '1.2.3', '1,', 'abc', '1e3', '0x10', '-5', '+5', '$5', '1 000', '.', ',', 'Infinity', 'NaN', '12345678901'])('%s is unreadable', (t) => { expect(readDecimal(t)).toEqual({ status: 'invalid' }) })
  it.each([[''], ['   '], [null], [undefined]])('%s is empty, not zero', (t) => { expect(readDecimal(t)).toEqual({ status: 'empty' }) })
  it('the ambiguous message shows both readings', () => {
    expect(decimalProblem('6,000')).toBe('“6,000” could mean 6000 or 6.000. Type it without the comma.')
    expect(decimalProblem('6,000.25')).toBe('Type “6,000.25” without the thousands comma: 6000.25.')
    expect(decimalProblem('abc')).toBe('“abc” is not a number like 5801.25.')
    expect(decimalProblem('5801.25')).toBe(null)
    expect(decimalProblem('')).toBe(null)
  })
})

describe('readWhole: contracts and ticks are typed whole, never rounded', () => {
  it('reads whole numbers only', () => {
    for (const [t, v] of [['8', 8], [' 12 ', 12], ['0', 0]]) expect(readWhole(t)).toBe(v)
    for (const t of ['8.4', '8,4', '8.', '1,000', '1e2', '0x10', '-1', '', 'abc', null]) expect(Number.isNaN(readWhole(t)), String(t)).toBe(true)
  })
})

describe('the Session Check stop', () => {
  it('1,000 points on MYM is refused with both readings (it was read as 1.000 = $0.50)', () => {
    const r = riskForStop('MYM', '1,000', '1')
    expect(r).toMatchObject({ status: 'invalid', field: 'stop' })
    expect(r.error).toMatch(/could mean 1000 or 1\.000/)
    expect(riskForStop('MYM', '1000', '1')).toMatchObject({ status: 'ok', totalCents: 50000 })
    expect(riskForStop('MYM', '1,000.0', '1')).toMatchObject({ status: 'invalid', field: 'stop' })
  })
  it('a decimal comma that can only be a decimal keeps working', () => {
    expect(riskForStop('ES', '0,25', '1')).toMatchObject({ status: 'ok', stopTicks: 1 })
    expect(riskForStop('ES', '2,5', '1')).toMatchObject({ status: 'ok', stopTicks: 10 })
    expect(riskForStop('ES', '2.', '1')).toMatchObject({ status: 'typing' })
  })
  it('changing the unit never turns an ambiguous stop into another one: it is cleared', () => {
    expect(convertStopText('MYM', '1,000', 'points', 'ticks')).toBe('')
    expect(convertStopText('MYM', '1,000', 'ticks', 'points')).toBe('')
  })
})
