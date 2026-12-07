import { describe, it, expect } from 'vitest'
import {
  parseUsd, parseCount, centsToField, csvEvidenceOf, csvUncertainty, csvCaution, prefillFromCsv, emptyDeclarationForm, editField,
  validateDeclaration, formFromDeclaration, declarationRecord, validatePlan, declarationStatus, isTradeDate, confirmCsvLosses, csvLosses,
} from './declaration.js'
import { newSessionDoc, confirmPatch, reopenPatch, revisionOf, planPatch } from './sessionDoc.js'

const row = (over = {}) => ({ trades: 3, losersGross: 1, provisional: 0, accounts: 1, grossCents: 12550, winnersGross: 2, breakEvenGross: 0, unproven: 0, feesEntered: 1, ...over })
const form = (over = {}) => ({ ...emptyDeclarationForm(), trades: '3', losses: '1', confirmAll: true, ...over })

describe('money and counts are exact (whole cents; missing is null, never 0)', () => {
  it('parses dollars to cents', () => {
    expect(parseUsd('$1,234.50')).toBe(123450)
    expect(parseUsd('-12')).toBe(-1200)
    expect(parseUsd('.5')).toBe(50)
    expect(parseUsd('0')).toBe(0)
    expect(parseUsd('')).toBeNull()
    expect(parseUsd('  ')).toBeNull()
    expect(parseUsd(null)).toBeNull()
    expect(parseUsd('1.234')).toBeNaN() // never rounded silently
    expect(parseUsd('abc')).toBeNaN()
    expect(parseUsd('1e5')).toBeNaN()
    expect(centsToField(-12345)).toBe('-123.45')
    expect(centsToField(null)).toBe('')
  })
  it('parses counts', () => {
    expect(parseCount('3')).toBe(3)
    expect(parseCount('')).toBeNull()
    expect(parseCount('2.5')).toBeNaN()
    expect(parseCount('-1')).toBeNaN()
  })
  it('trade dates', () => {
    expect(isTradeDate('2026-10-27')).toBe(true)
    expect(isTradeDate('2026-1-2')).toBe(false)
    expect(isTradeDate('2026-13-40')).toBe(false)
  })
})

describe('CSV evidence is kept separately and labelled', () => {
  it('maps the Lab day row; losers are a before-fees minimum; gross is never net', () => {
    const ev = csvEvidenceOf(row())
    expect(ev).toEqual({ trades: 3, losersMin: 1, winnersGross: 2, breakEvenGross: 0, grossCents: 12550, provisional: 0, accounts: 1, unproven: 0, feesEntered: true })
    expect(csvEvidenceOf(null)).toBeNull()
    expect(csvEvidenceOf({ trades: 'x' })).toBeNull()
    expect(csvEvidenceOf({ trades: 2, losersGross: 1 })).toMatchObject({ grossCents: null, feesEntered: null, winnersGross: null })
  })
  it('uncertain attribution (blocks): provisional only — V1.8: several account labels are summed and listed; unproven is a caution only', () => {
    expect(csvUncertainty(csvEvidenceOf(row()))).toBeNull()
    expect(csvUncertainty(csvEvidenceOf(row({ provisional: 1 })))).toBe('provisional')
    expect(csvUncertainty(csvEvidenceOf(row({ accounts: 2 })))).toBeNull()
    expect(csvUncertainty(csvEvidenceOf(row({ unproven: 1 })))).toBeNull()
    expect(csvCaution(csvEvidenceOf(row({ unproven: 3 })))).toBe('unproven')
    expect(csvCaution(csvEvidenceOf(row()))).toBeNull()
  })
})

describe('prefill (review rules 2, 5, 6)', () => {
  it('a clean CSV day prefills the trade count, gross P&L and V1.8 the losing trades BEFORE fees (a minimum, labelled csv-min)', () => {
    const p = prefillFromCsv(csvEvidenceOf(row()))
    expect(p.blocked).toBeNull()
    expect(p.prefilled).toEqual(['trades', 'gross', 'losses'])
    expect(p.form).toMatchObject({ trades: '3', gross: '125.50', losses: '1', fees: '', net: '', confirmAll: false })
    expect(p.form.sources).toEqual({ trades: 'csv', gross: 'csv', losses: 'csv-min' })
    expect(p.losses).toEqual({ count: 1, exact: false, why: 'before-fees' })
  })
  it('never over the owner\'s own typing', () => {
    const p = prefillFromCsv(csvEvidenceOf(row()), editField(emptyDeclarationForm(), 'trades', '4'))
    expect(p.form.trades).toBe('4')
    expect(p.form.sources.trades).toBe('you')
    expect(p.prefilled).toEqual(['gross', 'losses'])
  })
  it('an end-of-session (one-day) CSV — every trip unproven — still prefills, with the caution', () => {
    const p = prefillFromCsv(csvEvidenceOf(row({ unproven: 3 })))
    expect(p.prefilled).toEqual(['trades', 'gross', 'losses'])
    expect(p.caution).toBe('unproven')
    expect(p.blocked).toBeNull()
  })
  it('an uncertain (provisional) CSV day prefills NOTHING', () => {
    for (const over of [{ provisional: 2 }, { provisional: 1, accounts: 3 }]) {
      const p = prefillFromCsv(csvEvidenceOf(row(over)))
      expect(p.prefilled).toEqual([])
      expect(p.form.trades).toBe('')
      expect(p.blocked).toBeTruthy()
    }
  })
  it('a CSV without a gross figure prefills the count only', () => {
    expect(prefillFromCsv(csvEvidenceOf(row({ grossCents: undefined }))).prefilled).toEqual(['trades', 'losses'])
  })
})

describe('validateDeclaration (rule 1: only an explicit confirmation completes a session)', () => {
  it('requires the "all my trades" confirmation', () => {
    const r = validateDeclaration(form({ confirmAll: false }))
    expect(r.ok).toBe(false)
    expect(Object.keys(r.errors)).toEqual(['confirmAll'])
  })
  it('requires both counts; losses cannot exceed trades', () => {
    expect(validateDeclaration(form({ trades: '', losses: '' })).errors).toMatchObject({ trades: expect.any(String), losses: expect.any(String) })
    expect(validateDeclaration(form({ trades: '2', losses: '3' })).errors.losses).toMatch(/cannot be more/)
    expect(validateDeclaration(form({ trades: '201' })).errors.trades).toBeTruthy()
  })
  it('derives net = gross − fees when net is blank (flagged), and refuses an inconsistent net', () => {
    const r = validateDeclaration(form({ gross: '125.50', fees: '7.44' }))
    expect(r.value).toMatchObject({ grossCents: 12550, feesCents: 744, netCents: 11806, netDerived: true })
    expect(validateDeclaration(form({ gross: '125.50', fees: '7.44', net: '118.06' })).value).toMatchObject({ netCents: 11806, netDerived: false })
    expect(validateDeclaration(form({ gross: '125.50', fees: '7.44', net: '120' })).errors.net).toMatch(/gross − fees = \$118\.06/)
  })
  it('a net alone is kept as net (never treated as gross)', () => {
    expect(validateDeclaration(form({ net: '-50' })).value).toMatchObject({ netCents: -5000, grossCents: null, feesCents: null, netDerived: false })
  })
  it('fin review: fees with no trades, net above gross, thousands grouping, no -0', () => {
    expect(validateDeclaration(form({ trades: '0', losses: '0', fees: '4.50' })).errors).toEqual({ fees: expect.stringMatching(/no fees/) })
    expect(validateDeclaration(form({ trades: '0', losses: '0', gross: '0', fees: '4.50' })).errors).toEqual({ fees: expect.stringMatching(/no fees/) })
    expect(validateDeclaration(form({ gross: '100', net: '150' })).errors.net).toMatch(/cannot be above gross/)
    expect(validateDeclaration(form({ gross: '100', net: '90' })).ok).toBe(true)
    expect(parseUsd('1,2,3')).toBeNaN()
    expect(parseUsd('12,345.67')).toBe(1234567)
    expect(Object.is(parseUsd('-0'), -0)).toBe(false)
    expect(parseUsd('-$12')).toBe(-1200)
  })
  it('fees are never negative; unreadable money is refused, not rounded', () => {
    expect(validateDeclaration(form({ fees: '-1' })).errors.fees).toBeTruthy()
    expect(validateDeclaration(form({ gross: '1.234' })).errors.gross).toBeTruthy()
  })
  it('no trades: no losers and no P&L', () => {
    expect(validateDeclaration(form({ trades: '0', losses: '0' })).ok).toBe(true)
    expect(validateDeclaration(form({ trades: '0', losses: '1' })).errors.losses).toBeTruthy()
    expect(validateDeclaration(form({ trades: '0', losses: '0', net: '-5' })).errors.net).toBeTruthy()
    expect(validateDeclaration(form({ trades: '0', losses: '0', net: '0' })).ok).toBe(true)
  })
  it('records which declared figures are still the CSV prefill (provenance of the declaration)', () => {
    const p = prefillFromCsv(csvEvidenceOf(row()))
    const kept = validateDeclaration({ ...confirmCsvLosses(p.form), confirmAll: true })
    expect(kept.value.fromCsv).toEqual(['trades', 'gross'])
    const changed = validateDeclaration({ ...confirmCsvLosses(editField(p.form, 'gross', '120.00')), confirmAll: true })
    expect(changed.value.fromCsv).toEqual(['trades'])
    expect(declarationRecord(changed.value, 1)).toMatchObject({ status: 'complete', basis: 'csv-prefill', fromCsv: ['trades'], revision: 1 })
    expect(declarationRecord(validateDeclaration(form()).value, 2)).toMatchObject({ basis: 'manual', fromCsv: [] })
  })
  it('a stored declaration reopens as "saved" values; a derived net stays blank', () => {
    const rec = declarationRecord(validateDeclaration(form({ gross: '10', fees: '2' })).value, 1)
    const f = formFromDeclaration(rec)
    expect(f).toMatchObject({ trades: '3', losses: '1', gross: '10.00', fees: '2.00', net: '', confirmAll: false })
    expect(f.sources.trades).toBe('saved')
  })
})

describe('plan and stored document', () => {
  it('validates the plan (user-entered; never a limit)', () => {
    expect(validatePlan({ note: ' two setups ', instrument: 'ES', balance: '50,000' }).value).toEqual({ note: 'two setups', instrument: 'ES', balanceCents: 5000000 })
    expect(validatePlan({}).value).toEqual({ note: '', instrument: null, balanceCents: null })
    expect(validatePlan({ instrument: 'NQ' }).value.instrument).toBe('NQ') // pcplan: every registry root (planInstruments.test.js)
    expect(validatePlan({ instrument: 'ZB' }).errors.instrument).toBeTruthy()
    expect(validatePlan({ balance: '0' }).errors.balance).toBeTruthy()
    expect(validatePlan({ note: 'x'.repeat(501) }).errors.note).toBeTruthy()
    expect(planPatch({ note: 'n', instrument: null, balanceCents: null })).toEqual({ plan: { note: 'n', instrument: null, balanceCents: null } })
  })
  it('the document shape; consistent checks are not stored; reopen keeps the figures', () => {
    expect(newSessionDoc('2026-10-27')).toEqual({ tradeDate: '2026-10-27', source: 'session-declaration', sessionVersion: 1, plan: null, declaration: null, csvEvidence: null, journalAtConfirm: null, discrepancies: '' })
    const value = validateDeclaration(form()).value
    const journal = { records: 2, withOutcome: 2, pending: 0, losses: 1, netCents: 10, netComplete: true, byProvenance: { user: 1, broker: 1, unverified: 0 } }
    const p = confirmPatch({ value, revision: 1, csvEvidence: csvEvidenceOf(row()), journal, discrepancies: [{ key: 'a', kind: 'missing', text: 't' }, { key: 'b', kind: 'consistent', text: 't' }] })
    expect(confirmPatch({ value, revision: 1, discrepancies: [{ key: 'journal-trades', kind: 'missing', text: 't' }, { key: 'csv', kind: 'consistent', text: 't' }, { key: 'made-up', kind: 'conflict', text: 't' }] }).discrepancies).toBe('journal-trades:missing')
    expect(p.journalAtConfirm).toEqual({ records: 2, withOutcome: 2, pending: 0, losses: 1, netCents: 10, netComplete: true, user: 1, broker: 1, unverified: 0 })
    const stored = { ...newSessionDoc('2026-10-27'), ...p }
    expect(revisionOf(stored)).toBe(1)
    expect(declarationStatus(stored)).toBe('complete')
    const re = reopenPatch(stored)
    expect(re.declaration).toMatchObject({ status: 'reopened', trades: 3, revision: 2 })
    expect(declarationStatus({ ...stored, ...re })).toBe('reopened')
    expect(reopenPatch(newSessionDoc('2026-10-27'))).toBeNull()
    expect(revisionOf(null)).toBe(0)
    expect(declarationStatus(null)).toBe('not-declared')
  })
})

// V1.8 (owner / the reviewer 2026-11-03, CSV-first): the losing trades from the CSV — what is proven, and what only the owner says
describe('losing trades from the CSV (rule 6, V1.8)', () => {
  it('a before-fees count is never accepted as the after-commission count until the owner confirms or corrects it', () => {
    const p = prefillFromCsv(csvEvidenceOf(row())) // 1 gross loser, 2 gross winners, fees not $0
    const r = validateDeclaration({ ...p.form, confirmAll: true })
    expect(r.ok).toBe(false)
    expect(r.errors).toEqual({ losses: 'The CSV proves at least 1 before fees. Confirm 1 is your count after commission, or enter the right number.' })
    expect(validateDeclaration({ ...confirmCsvLosses(p.form), confirmAll: true }).value).toMatchObject({ trades: 3, losses: 1 })
    // a gross winner that became a net loser after fees: the owner corrects it — their number is declared
    const corrected = validateDeclaration({ ...editField(p.form, 'losses', '2'), confirmAll: true })
    expect(corrected.value).toMatchObject({ losses: 2, fromCsv: ['trades', 'gross'] })
  })
  it('exact only when provable: every trade lost before fees, or the day\'s fees are $0', () => {
    expect(csvLosses(csvEvidenceOf(row({ trades: 3, losersGross: 3, winnersGross: 0 })))).toEqual({ count: 3, exact: true, why: 'all-lost' })
    expect(csvLosses(csvEvidenceOf(row()), { feesCents: 0 })).toEqual({ count: 1, exact: true, why: 'no-fees' })
    // a day fee total (aggregate) is never allocated per trade: still a minimum
    expect(csvLosses(csvEvidenceOf(row()), { feesCents: 744 })).toEqual({ count: 1, exact: false, why: 'before-fees' })
    expect(csvLosses(csvEvidenceOf(row({ breakEvenGross: 1, winnersGross: 1 })), { feesCents: 500 })).toMatchObject({ exact: false })
    const exact = prefillFromCsv(csvEvidenceOf(row({ trades: 2, losersGross: 2, winnersGross: 0, grossCents: -5000 })))
    expect(exact.form.sources.losses).toBe('csv')
    expect(validateDeclaration({ ...exact.form, confirmAll: true }).ok).toBe(true)
    // with the Lab's typed fee of $0
    expect(prefillFromCsv(csvEvidenceOf(row()), emptyDeclarationForm(), { labFeesCents: 0 }).form.sources.losses).toBe('csv')
  })
  it('several account labels prefill their summed figures; provisional still prefills nothing; never over the owner\'s typing', () => {
    const multi = prefillFromCsv(csvEvidenceOf(row({ accounts: 2 })))
    expect(multi.blocked).toBeNull()
    expect(multi.form).toMatchObject({ trades: '3', losses: '1', gross: '125.50' })
    expect(prefillFromCsv(csvEvidenceOf(row({ provisional: 1 }))).form.losses).toBe('')
    const own = prefillFromCsv(csvEvidenceOf(row()), editField(emptyDeclarationForm(), 'losses', '2'))
    expect(own.form.losses).toBe('2'); expect(own.form.sources.losses).toBe('you')
  })
  it('no losing count is known without the before-fees figure', () => {
    expect(csvLosses(csvEvidenceOf({ trades: 2, provisional: 0, accounts: 1 }))).toBeNull()
    expect(prefillFromCsv(csvEvidenceOf({ trades: 2, provisional: 0, accounts: 1 })).form.losses).toBe('')
  })
})

describe('review: an exact CSV losing count is exact only for the facts it rested on (V1.8)', () => {
  it('changing the trade count or the fees turns it back into the before-fees minimum, to be confirmed', () => {
    const fee0 = prefillFromCsv(csvEvidenceOf(row()), emptyDeclarationForm(), { labFeesCents: 0 })
    expect(fee0.form.sources.losses).toBe('csv')
    const withFee = editField(fee0.form, 'fees', '4.50')
    expect(withFee.sources.losses).toBe('csv-min')
    expect(validateDeclaration({ ...withFee, confirmAll: true }).errors.losses).toMatch(/Confirm 1 is your count after commission/)
    const allLost = prefillFromCsv(csvEvidenceOf(row({ trades: 2, losersGross: 2, winnersGross: 0 })))
    expect(editField(allLost.form, 'trades', '3').sources.losses).toBe('csv-min')
    // the owner's own count is never downgraded
    expect(editField(editField(allLost.form, 'losses', '2'), 'trades', '3').sources.losses).toBe('you')
  })
})
