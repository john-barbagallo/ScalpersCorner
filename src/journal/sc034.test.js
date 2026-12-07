// SC-034 (SC-R3, owner ruling D4 = A, 2026-12-03): a typed R on a NEW manual trade follows the CSV-confirm rule
// (csvConfirm.js, fin reviews L4/L5): its sign must match the points the prices made, and a trade that made 0 points is
// 0R. Refused with a reason. A record already stored is never changed: reopened, it shows the same reason. SYNTHETIC.
import { describe, it, expect } from 'vitest'
import { validateManualTrade, computeManualTrade, manualTradeDoc, formFromRecord, emptyManualForm } from './manualTrade.js'
import { typedRAgainstPrices } from './typedR.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const form = (over = {}) => emptyManualForm({ ruleAdherence: true, instrument: 'MES', direction: 'long', qty: '1', entryDate: '2026-11-03', entryTime: '10:00', exitDate: '2026-11-03', exitTime: '10:05', entryAvg: '6000', exitAvg: '5990', ...over })
const errs = (over) => validateManualTrade(form(over), { now: NOW }).errors

describe('SC-034: a typed R that contradicts the prices is refused, as on the CSV form', () => {
  it('the audit example: a long that lost 10 points (P&L -$50) with R = 2 is refused, with the reason', () => {
    expect(errs({ resultR: '2' }).resultR).toBe('This trade lost points — its R cannot be positive.')
  })
  it('a short that made points cannot have a negative R; a 0-point trade is 0R; an agreeing R is kept', () => {
    expect(errs({ direction: 'short', resultR: '-1' }).resultR).toBe('This trade made points — its R cannot be negative.')
    expect(errs({ exitAvg: '6000', resultR: '0.5' }).resultR).toBe('This trade made 0 points — its R is 0.')
    const r = validateManualTrade(form({ resultR: '-1' }), { now: NOW })
    expect(r.errors).toEqual({})
    expect(r.value).toMatchObject({ resultR: -1, rBasis: 'entered' })
  })
  it('one rule (typedR.js, also the CSV form’s, pinned by csvConfirm.test.js): the manual form gives its exact answer', () => {
    for (const [dir, ex, r] of [['long', '5990', '2'], ['short', '5990', '-1'], ['long', '6000', '0.5'], ['short', '6010', '1'], ['long', '6010', '1']]) {
      expect(errs({ direction: dir, exitAvg: ex, resultR: r }).resultR).toBe(typedRAgainstPrices(Number(r), 6000, Number(ex), dir) || undefined)
    }
  })
  it('a stored contradiction is never rewritten: reopened, its R is shown as stored, and saving says why', () => {
    // built without the form, as an older build could have stored it
    const v = computeManualTrade({ instrument: 'MES', contract: null, direction: 'long', qty: 1, entryMs: Date.parse('2026-11-03T15:00:00Z'), exitMs: Date.parse('2026-11-03T15:05:00Z'), entryAvg: 6000, exitAvg: 5990, stop: null, fees: null, typedR: 2, setupTag: '', ruleAdherence: true, notes: '', tags: [] })
    const doc = manualTradeDoc(v)
    const before = JSON.stringify(doc)
    const f = formFromRecord({ ...doc, id: 'm1' })
    expect(f.resultR).toBe('2')
    expect(validateManualTrade(f, { now: NOW }).errors.resultR).toBe('This trade lost points — its R cannot be positive.')
    expect(JSON.stringify(doc)).toBe(before)
  })
})
