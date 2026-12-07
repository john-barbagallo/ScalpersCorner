// MANUAL TRADE ENTRY — validation, the figures that follow, the stored shape, editing and double-entry detection.
// SYNTHETIC values only.
import { describe, it, expect } from 'vitest'
import { validateManualTrade, computeManualTrade, manualTradeDoc, formFromRecord, manualFingerprint, possibleDuplicates, etInstant, etWall, emptyManualForm, isManualRecord, MANUAL_SOURCE, POINT_VALUE, INSTRUMENTS } from './manualTrade.js'
import { ROOTS } from '../instruments/registry.js'
import { config } from '../engine/config.js'

const NOW = Date.parse('2026-10-26T20:00:00Z')
const base = (over = {}) => emptyManualForm({ ruleAdherence: true, instrument: 'MES', direction: 'long', qty: '2', entryDate: '2026-10-14', entryTime: '10:12', exitDate: '2026-10-14', exitTime: '10:41:30', entryAvg: '6012.25', exitAvg: '6016.75', ...over })
const ok = (over) => { const r = validateManualTrade(base(over), { now: NOW }); expect(r.errors).toEqual({}); return r.value }
const errs = (over) => validateManualTrade(base(over), { now: NOW }).errors

describe('figures: P&L in cents from the typed prices, R only from a stop', () => {
  it('a long MES trade: points, gross, net with fees, R from the stop', () => {
    const v = ok({ stop: '6007.25', fees: '2.48' })
    expect(v).toMatchObject({ points: 4.5, grossPnl: 45, fees: 2.48, netPnl: 42.52, pnl: 42.52, pnlBasis: 'net', riskPts: 5, riskUsd: 50, resultR: 0.9, rBasis: 'stop', pointValue: 5 })
  })
  it('a short ES loser: the sign follows the direction', () => {
    const v = ok({ instrument: 'ES', direction: 'short', qty: '1', entryAvg: '6020', exitAvg: '6023.5', stop: '6024' })
    expect(v).toMatchObject({ points: -3.5, grossPnl: -175, pnl: -175, pnlBasis: 'gross', netPnl: null, resultR: -0.88, pointValue: 50 })
  })
  it('no stop and no typed R -> NO R (null, never 0); no fees -> the P&L is GROSS and labelled so', () => {
    const v = ok()
    expect(v.resultR).toBeNull(); expect(v.rBasis).toBeNull()
    expect(v.pnlBasis).toBe('gross'); expect(v.netPnl).toBeNull(); expect(v.fees).toBeNull()
  })
  it('a typed R without a stop is kept as typed; a typed 0R is a real 0 (scratch)', () => {
    expect(ok({ resultR: '1.5' })).toMatchObject({ resultR: 1.5, rBasis: 'entered' })
    expect(ok({ resultR: '0', exitAvg: '6012.25' })).toMatchObject({ resultR: 0, rBasis: 'entered', grossPnl: 0 })
  })
  it('halves round away from zero, the same for a loss as for a win', () => {
    expect(ok({ stop: '6008.25', exitAvg: '6015.75' }).resultR).toBe(0.88) // 3.5 / 4 = 0.875
    expect(ok({ stop: '6008.25', exitAvg: '6008.75' }).resultR).toBe(-0.88) // -3.5 / 4 = -0.875
  })
  it('cents come from the exact product, not from rounded points (fin review)', () => {
    expect(ok({ instrument: 'ES', qty: '500', entryAvg: '5000.083333', exitAvg: '5001' }).grossPnl).toBe(22916.68) // exactly 22,916.675 -> half away from zero
    expect(ok({ instrument: 'ES', qty: '1', entryAvg: '5000', exitAvg: '5000.0003' }).grossPnl).toBe(0.02) // 0.015 -> 0.02
  })
  it('fees of 0 make the P&L net (a real 0, not missing)', () => {
    expect(ok({ fees: '0' })).toMatchObject({ fees: 0, netPnl: 45, pnlBasis: 'net' })
  })
  it('averaged prices off the tick grid are accepted (an average of several fills) and summed in whole cents', () => {
    const v = ok({ qty: '3', entryAvg: '6012.083333', exitAvg: '6013.333333' })
    expect(v.grossPnl).toBe(18.75) // 1.25 pts × 3 × $5
  })
  it('the point values are the instrument registry’s; ES and MES are exactly the engine config’s (parity, read only)', () => {
    expect(Object.keys(POINT_VALUE).sort()).toEqual([...ROOTS].sort())
    expect(POINT_VALUE.ES).toBe(config.sizing.pointValue.ES)
    expect(POINT_VALUE.MES).toBe(config.sizing.pointValue.MES)
    expect(INSTRUMENTS[0]).toBe('MES') // the form's default stays first
    expect(emptyManualForm().instrument).toBe('MES')
  })
})

describe('the curated futures beyond ES/MES (instrument coverage 2026-11-17)', () => {
  it('NQ, gold, crude and natural gas: P&L from each contract’s own point value, stop on its own tick', () => {
    expect(ok({ instrument: 'NQ', qty: '1', entryAvg: '21000.25', exitAvg: '21010.75', stop: '20995.5' })).toMatchObject({ points: 10.5, grossPnl: 210, pointValue: 20, riskPts: 4.75, riskUsd: 95, resultR: 2.21 })
    expect(ok({ instrument: 'MGC', qty: '2', entryAvg: '2650.1', exitAvg: '2652.4', stop: '2649' })).toMatchObject({ grossPnl: 46, pointValue: 10, riskUsd: 22 })
    expect(ok({ instrument: 'CL', direction: 'short', qty: '1', entryAvg: '71.25', exitAvg: '71.4', stop: '71.6' })).toMatchObject({ grossPnl: -150, pointValue: 1000, resultR: -0.43 })
    expect(ok({ instrument: 'NG', qty: '1', entryAvg: '3.105', exitAvg: '3.112', stop: '3.09' })).toMatchObject({ grossPnl: 70, pointValue: 10000, riskUsd: 150 })
  })
  it('the stop is checked against THAT contract’s tick', () => {
    expect(errs({ instrument: 'NQ', entryAvg: '21000', exitAvg: '21001', stop: '20990.1' }).stop).toMatch(/multiple of 0\.25 \(the NQ tick\)/)
    expect(errs({ instrument: 'GC', entryAvg: '2650', exitAvg: '2651', stop: '2649.05' }).stop).toMatch(/multiple of 0\.1 \(the GC tick\)/)
    expect(errs({ instrument: 'NG', entryAvg: '3.1', exitAvg: '3.2', stop: '3.0995' }).stop).toMatch(/multiple of 0\.001 \(the NG tick\)/)
    expect(errs({ instrument: 'SI', entryAvg: '31', exitAvg: '31.5', stop: '30.905' }).stop).toBeUndefined()
  })
  it('contracts: any supported root with a month code; it must match the instrument; MES is never read as ES', () => {
    expect(ok({ instrument: 'MNQ', contract: 'mnqz6', entryAvg: '21000', exitAvg: '21001' }).contract).toBe('MNQZ6')
    expect(ok({ instrument: 'M2K', contract: 'M2KH27', entryAvg: '2300', exitAvg: '2301' }).contract).toBe('M2KH27')
    expect(errs({ instrument: 'NQ', contract: 'MNQZ6' }).contract).toMatch(/MNQZ6 is not a NQ contract/)
    expect(errs({ instrument: 'ES', contract: 'MESZ6' }).contract).toMatch(/not a ES contract/)
    expect(errs({ contract: 'ZBZ6' }).contract).toMatch(/one of the supported contracts/)
    expect(errs({ instrument: 'ZB' }).instrument).toBe('Choose the instrument.')
  })
  it('a price pair too large for an exact-cents product is refused, never rounded', () => {
    expect(errs({ instrument: 'NG', qty: '500', entryAvg: '1', exitAvg: '99999' }).exitAvg).toMatch(/too far apart/)
    expect(errs({ instrument: 'ES', qty: '500', entryAvg: '5000', exitAvg: '6000' }).exitAvg).toBeUndefined()
    // MYM ($0.50/point): an odd micro-point difference is a half — exact, never refused (financial review H1)
    expect(ok({ instrument: 'MYM', qty: '3', entryAvg: '44000.333333', exitAvg: '44010' })).toMatchObject({ grossPnl: 14.5, pointValue: 0.5 })
    expect(ok({ instrument: 'MYM', qty: '1', entryAvg: '44000.000001', exitAvg: '44001' }).grossPnl).toBe(0.5)
  })
  it('the stored record and the edit form round-trip a non-S&P contract', () => {
    const v = ok({ instrument: 'MCL', contract: 'MCLF27', entryAvg: '70.05', exitAvg: '70.3', stop: '69.9' })
    const doc = manualTradeDoc(v)
    expect(doc).toMatchObject({ instrument: 'MCLF27', instrumentRoot: 'MCL', manual: { pointValue: 100, grossPnl: 50 } })
    expect(formFromRecord(doc)).toMatchObject({ instrument: 'MCL', contract: 'MCLF27', stop: '69.9' })
  })
  it('the double-entry warning reads every supported root (an NQ CSV trade is found; MNQ is not NQ)', () => {
    const v = ok({ instrument: 'NQ', entryAvg: '21000', exitAvg: '21001' })
    const csvTrip = { id: 'c1', instrument: 'NQZ6', direction: 'long', ts: v.exitTs, roundTrip: { entryTs: v.entryTs } }
    const micro = { id: 'c2', instrument: 'MNQZ6', direction: 'long', ts: v.exitTs, roundTrip: { entryTs: v.entryTs } }
    expect(possibleDuplicates(v, [csvTrip, micro]).map((e) => e.id)).toEqual(['c1'])
  })
})

describe('validation: every refusal says what to fix', () => {
  it('required fields', () => {
    const e = validateManualTrade(emptyManualForm({ instrument: '' }), { now: NOW }).errors
    expect(Object.keys(e).sort()).toEqual(['direction', 'entryAvg', 'entryTime', 'exitAvg', 'exitTime', 'instrument', 'ruleAdherence'].sort())
  })
  it('quantity: whole contracts within bounds', () => {
    for (const q of ['0', '-1', '1.5', 'abc', '', '501']) expect(errs({ qty: q }).qty).toMatch(/Whole contracts/)
    expect(errs({ qty: '500' }).qty).toBeUndefined()
  })
  it('prices must be positive numbers', () => {
    expect(errs({ entryAvg: '0' }).entryAvg).toMatch(/positive/)
    expect(errs({ exitAvg: '-5' }).exitAvg).toMatch(/positive/)
    expect(errs({ exitAvg: '1e9' }).exitAvg).toMatch(/positive/)
  })
  it('the stop: on the tick grid, and on the losing side for the direction', () => {
    expect(errs({ stop: '6007.3' }).stop).toMatch(/multiple of 0.25/)
    expect(errs({ stop: '6013' }).stop).toMatch(/long, the stop is below/)
    expect(errs({ direction: 'short', stop: '6010' }).stop).toMatch(/short, the stop is above/)
    expect(errs({ stop: '6012.25' }).stop).toMatch(/below/) // a stop AT the entry has no risk -> refused, never a divide by zero
  })
  it('following the rules is an answer, never a default', () => {
    expect(errs({ ruleAdherence: null }).ruleAdherence).toMatch(/Choose yes or no/)
    expect(ok({ ruleAdherence: false }).ruleAdherence).toBe(false)
  })
  it('a stop so close to the entry that the R would pass ±100 is refused (a typing error, not a trade)', () => {
    expect(errs({ entryAvg: '6012.000001', stop: '6012' }).stop).toMatch(/too close/)
    expect(errs({ entryAvg: '6012.05', exitAvg: '6017', stop: '6012' }).stop).toBeUndefined() // 4.95 / 0.05 = 99R: allowed
  })
  it('R typed together with a stop is refused (one source of R)', () => {
    expect(errs({ stop: '6007.25', resultR: '2' }).resultR).toMatch(/computed from the stop/)
  })
  it('fees must be 0 or more', () => {
    expect(errs({ fees: '-1' }).fees).toMatch(/0 or more/)
  })
  it('times: exit after entry, not in the future, real calendar dates', () => {
    expect(errs({ exitTime: '10:00' }).exitTime).toMatch(/before the entry/)
    expect(errs({ entryDate: '2026-10-27', exitDate: '2026-10-27' }).entryTime).toMatch(/future/)
    expect(errs({ entryDate: '2026-02-30', exitDate: '2026-02-30' }).entryTime).toMatch(/does not exist/)
    expect(errs({ entryTime: '25:00' }).entryTime).toMatch(/does not exist/)
    expect(errs({ entryTime: '9:30' }).entryTime).toMatch(/hh:mm/)
    expect(errs({ entryDate: '1999-12-31', exitDate: '1999-12-31' }).entryTime).toMatch(/before 2000/)
  })
  it('an exit date left blank means the entry date', () => {
    expect(ok({ exitDate: '' }).exitTs).toBe(new Date(etInstant('2026-10-14', '10:41:30').ms).toISOString())
  })
  it('a contract must match the instrument', () => {
    expect(errs({ contract: 'ESZ6' }).contract).toMatch(/not a MES contract/)
    expect(errs({ contract: 'MESX' }).contract).toMatch(/MESZ6/)
    expect(ok({ contract: 'mesz6' }).contract).toBe('MESZ6')
  })
  it('text limits', () => {
    expect(errs({ notes: 'x'.repeat(2001) }).notes).toMatch(/2000/)
    // SC-035: the setup is refused at the length it is stored at (40), no longer accepted to 60 and cut to 40
    expect(errs({ setupTag: 'x'.repeat(41) }).setupTag).toMatch(/40/)
    expect(errs({ setupTag: 'x'.repeat(40) }).setupTag).toBeUndefined()
  })
})

describe('Eastern time: DST-aware, never the computer’s zone; the 18:00 ET roll sets the trade date', () => {
  it('summer and winter offsets', () => {
    expect(new Date(etInstant('2026-07-01', '09:30').ms).toISOString()).toBe('2026-07-01T13:30:00.000Z')
    expect(new Date(etInstant('2026-12-01', '09:30').ms).toISOString()).toBe('2026-12-01T14:30:00.000Z')
  })
  it('the skipped hour (March) and the repeated hour (November) are refused, never guessed', () => {
    expect(etInstant('2026-03-08', '02:30').error).toMatch(/did not happen/)
    expect(etInstant('2026-11-01', '01:30').error).toMatch(/happened twice/)
  })
  it('an entry at 17:59 ET belongs to that date; at 18:00 ET to the next trade date', () => {
    expect(ok({ entryTime: '17:59', exitTime: '17:59:30' }).tradeDate).toBe('2026-10-14')
    expect(ok({ entryTime: '18:00', exitTime: '18:30' }).tradeDate).toBe('2026-10-15')
  })
  it('a Sunday-evening entry is Monday’s trade date', () => {
    expect(ok({ entryDate: '2026-10-11', exitDate: '2026-10-11', entryTime: '19:00', exitTime: '19:05' }).tradeDate).toBe('2026-10-12')
  })
  it('etWall inverts etInstant', () => {
    expect(etWall(etInstant('2026-11-01', '00:59:59').ms)).toEqual({ date: '2026-11-01', time: '00:59:59' })
  })
})

describe('the stored record', () => {
  it('has the manual source, no import fields, and a recorded outcome with manual R provenance', () => {
    const d = manualTradeDoc(ok({ stop: '6007.25', fees: '2.48', setupTag: ' vwap reclaim ', tags: 'a, b ,', notes: ' held ', contract: 'MESZ6' }))
    expect(d).toMatchObject({ source: MANUAL_SOURCE, instrument: 'MESZ6', instrumentRoot: 'MES', direction: 'long', setupTag: 'vwap reclaim', tradeDate: '2026-10-14', outcomeRecorded: true, grade: 'none' })
    expect(d.outcome).toEqual({ resultR: 0.9, pnl: 42.52, pnlBasis: 'net', ruleAdherence: true, notes: 'held', tags: ['a', 'b'], rSource: 'manual' })
    for (const k of ['importedTripKey', 'importedFillIds', 'importedFillId', 'csvSource', 'gen', 'genAt']) expect(k in d).toBe(false)
    expect(isManualRecord(d)).toBe(true)
  })
  it('no R -> rSource null (the charts never fade a missing R)', () => {
    expect(manualTradeDoc(ok()).outcome.rSource).toBeNull()
  })
  it('editing: a stored record comes back as the same form values (round trip)', () => {
    const form = base({ stop: '6007.25', fees: '2.48', setupTag: 'orb', tags: 'x, y', notes: 'n', contract: 'MESZ6', ruleAdherence: false })
    const d = manualTradeDoc(validateManualTrade(form, { now: NOW }).value)
    const back = formFromRecord(d)
    expect(back).toMatchObject({ instrument: 'MES', contract: 'MESZ6', direction: 'long', qty: '2', entryDate: '2026-10-14', entryTime: '10:12:00', exitTime: '10:41:30', entryAvg: '6012.25', exitAvg: '6016.75', stop: '6007.25', fees: '2.48', resultR: '', setupTag: 'orb', ruleAdherence: false, notes: 'n', tags: 'x, y' })
    expect(manualTradeDoc(validateManualTrade(back, { now: NOW }).value)).toEqual(d)
  })
  it('a typed R comes back in the R field', () => {
    // SC-034 (D4 = A): the base trade made points, so its typed R is positive (a -1 is now refused, as on the CSV form)
    expect(formFromRecord(manualTradeDoc(ok({ resultR: '1.5' }))).resultR).toBe('1.5')
  })
})

describe('edit fingerprint and double-entry warning', () => {
  it('the fingerprint ignores key order and non-editable fields, and changes with any edit', () => {
    const d = manualTradeDoc(ok())
    const reordered = Object.fromEntries(Object.entries(d).reverse())
    expect(manualFingerprint({ ...reordered, createdAt: 'x', gen: 3 })).toBe(manualFingerprint(d))
    expect(manualFingerprint({ ...d, outcome: { ...d.outcome, notes: 'changed' } })).not.toBe(manualFingerprint(d))
  })
  it('flags a record of the same instrument and direction entered within a minute; not another direction or a later trade', () => {
    const v = ok()
    const same = { id: 'a', ...manualTradeDoc(ok({ entryTime: '10:12:40' })) }
    const otherDir = { id: 'b', ...manualTradeDoc(ok({ direction: 'short', exitAvg: '6010' })) }
    const later = { id: 'c', ...manualTradeDoc(ok({ entryTime: '10:20', exitTime: '10:50' })) }
    const broker = { id: 'd', source: 'tradovate-roundtrip', instrument: 'MESZ6', direction: 'long', ts: v.exitTs }
    expect(possibleDuplicates(v, [same, otherDir, later, broker]).map((e) => e.id)).toEqual(['a', 'd'])
    expect(possibleDuplicates(v, [same], 'a')).toEqual([]) // editing a record never flags itself
  })
  it('computeManualTrade is pure (same input, same output)', () => {
    const v = { instrument: 'ES', direction: 'long', qty: 1, entryMs: NOW - 3600000, exitMs: NOW - 60000, entryAvg: 100, exitAvg: 101, stop: 99, fees: null, typedR: null }
    expect(computeManualTrade(v)).toEqual(computeManualTrade({ ...v }))
  })
})

describe('an older build re-saving the outcome (no pnlBasis label)', () => {
  it('the basis is read back from the record’s own fees', async () => {
    const { pnlBasisOf } = await import('./manualTrade.js')
    const gross = manualTradeDoc(ok()), net = manualTradeDoc(ok({ fees: '1' }))
    const strip = (d) => ({ ...d, outcome: { ...d.outcome, pnlBasis: undefined } })
    expect(pnlBasisOf(strip(gross))).toBe('gross')
    expect(pnlBasisOf(strip(net))).toBe('net')
    expect(pnlBasisOf({ source: 'tradovate-roundtrip', outcome: { pnl: 1 } })).toBeNull()
  })
})

describe('an outcome changed outside the trade form is flagged', () => {
  it('a P&L or stop-R that no longer matches the prices', async () => {
    const { outcomeEditedElsewhere } = await import('./manualTrade.js')
    const d = manualTradeDoc(ok({ stop: '6007.25', fees: '2.48' }))
    expect(outcomeEditedElsewhere(d)).toBe(false)
    expect(outcomeEditedElsewhere({ ...d, outcome: { ...d.outcome, pnl: 40 } })).toBe(true)
    expect(outcomeEditedElsewhere({ ...d, outcome: { ...d.outcome, resultR: 2 } })).toBe(true)
    expect(outcomeEditedElsewhere({ ...d, outcome: { ...d.outcome, pnl: null } })).toBe(true)
    expect(outcomeEditedElsewhere({ ...d, outcome: { ...d.outcome, notes: 'x', pnlBasis: undefined } })).toBe(false)
    expect(outcomeEditedElsewhere({ source: 'tradovate-roundtrip', outcome: { pnl: 1 } })).toBe(false)
  })
})

describe('exact money', () => {
  it('prices: at most 6 decimals (the P&L is an exact integer product); scientific notation is refused', () => {
    expect(errs({ entryAvg: '6012.1234567' }).entryAvg).toMatch(/6 decimals/)
    expect(errs({ entryAvg: '6.01225e3' }).entryAvg).toMatch(/6 decimals/)
    expect(ok({ entryAvg: '6012.123456', exitAvg: '6016.75' }).points).toBe(4.626544)
  })
  it('random tick-grid trades match exact integer arithmetic', () => {
    let seed = 7
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (let i = 0; i < 2000; i++) {
      const inst = rnd() < 0.5 ? 'ES' : 'MES', pv = inst === 'ES' ? 50 : 5
      const qty = 1 + Math.floor(rnd() * 500), en = 4000 + Math.floor(rnd() * 8000) * 0.25, ex = 4000 + Math.floor(rnd() * 8000) * 0.25
      const v = ok({ instrument: inst, qty: String(qty), entryAvg: String(en), exitAvg: String(ex) })
      expect(Math.round(v.grossPnl * 100)).toBe(Math.round((ex * 4 - en * 4) * qty * pv * 25))
    }
  })
})
