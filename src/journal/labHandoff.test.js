import { describe, it, expect } from 'vitest'
import { labPrefillFor, csvTradeDateOf } from './labHandoff.js'
import { labTripNotes } from '../review/tripNotesOut.js'
import { declaredNetByDate } from './declaredNet.js'
import { prefillFromCsv, validateDeclaration, declarationRecord, editField } from '../session/declaration.js'

const rec = (extra = {}) => ({
  id: 'c1', source: 'tradovate-csv', ts: '2026-10-28T14:05:00.000Z', accountLabel: 'Eval-1', instrument: 'MESZ6', direction: 'long', setupTag: '',
  importedTripKey: 'Eval-1|MESZ6|1|2', importedFillIds: ['1', '2'],
  roundTrip: { entryAvg: 5000.25, exitAvg: 5002.75, grossPnl: 25, qty: 2, maxPosition: 2, entryTs: '2026-10-28T14:00:00.000Z', exitTs: '2026-10-28T14:05:00.000Z' },
  outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'] }, outcomeRecorded: false,
  csvSource: { syncId: 'c1', fingerprint: 'fp', tradingDay: '2026-10-28' }, ...extra,
})
const note = (extra = {}) => ({ 'Eval-1|MESZ6|1|2': { account: 'Eval-1', day: '2026-10-28', stop: 4998.25, rules: true, setup: 'ORB pullback', feesCents: 990, ...extra } })

describe('Lab -> Journal prefill (D1): coverage checks', () => {
  it('an unconfirmed trip on the same account and trade date gets the stop, setup and fee (labelled lab); the rules answer is only a hint', () => {
    const p = labPrefillFor(rec(), note())
    expect(p.form).toEqual({ stop: '4998.25', setupTag: 'ORB pullback', fees: '9.90' })
    expect(p.sources).toEqual({ stop: 'lab', setupTag: 'lab', fees: 'lab' })
    expect(p.hint).toEqual({ ruleAdherence: true }) // never filled in: the owner answers in the Journal
  })
  it('a different account label or trade date offers nothing', () => {
    expect(labPrefillFor(rec(), note({ account: 'Eval-2' })).form).toEqual({})
    expect(labPrefillFor(rec(), note({ day: '2026-10-27' })).form).toEqual({})
  })
  it('a confirmed trip (or one marked the same trade) is never prefilled — a confirmation is never overwritten', () => {
    const confirmed = rec({ csvConfirm: { version: 1, revision: 1, stopPrice: 4990, ruleAdherence: false, fingerprint: 'fp' }, outcomeRecorded: true })
    expect(labPrefillFor(confirmed, note())).toBeNull()
    expect(labPrefillFor(rec({ csvConfirm: { version: 1, revision: 1, duplicateOf: 'm1', fingerprint: 'fp' } }), note())).toBeNull()
  })
  it('a stop the confirmation would refuse (wrong side, off tick) is skipped and said why; an unanswered rules note gives nothing', () => {
    const p = labPrefillFor(rec(), note({ stop: 5001, rules: null }))
    expect(p.form.stop).toBeUndefined()
    expect(p.form.ruleAdherence).toBeUndefined()
    expect(p.hint.ruleAdherence).toBeUndefined()
    expect(p.skipped[0]).toMatch(/stop 5001/)
    expect(labPrefillFor(rec(), note({ stop: 4998.3 })).form.stop).toBeUndefined()
  })
  it('a non-CSV record, or no note for this trip, gives null', () => {
    expect(labPrefillFor({ ...rec(), source: 'manual-entry' }, note())).toBeNull()
    expect(labPrefillFor(rec({ importedTripKey: 'other' }), note())).toBeNull()
  })
  it('the trade date is the stored Lab trading day, else the exit (18:00 ET roll)', () => {
    expect(csvTradeDateOf(rec())).toBe('2026-10-28')
    expect(csvTradeDateOf(rec({ csvSource: { fingerprint: 'fp' }, roundTrip: { ...rec().roundTrip, exitTs: '2026-10-28T22:30:00.000Z' } }))).toBe('2026-10-29')
  })
})

describe('Lab side: the notes it publishes', () => {
  const trip = (k, day, extra = {}) => ({ tripKey: k, accountLabel: 'Eval-1', tradingDay: day, provisional: false, ...extra })
  const decisions = { ideas: { I1: { id: 'I1', tripKeys: ['a'], setupTag: 'ORB' } }, tripNotes: { a: { plannedStop: 4990, followedRules: 'yes' }, b: { followedRules: null, plannedStop: null }, c: { followedRules: 'no' } } }
  it('a day fee goes to a trip only when that day holds exactly one round trip (provisional ones count)', () => {
    const notes = labTripNotes([trip('a', 'd1'), trip('b', 'd2'), trip('c', 'd2'), trip('e', 'd3'), trip('p', 'd3', { provisional: true })], decisions, { d1: 500, d2: 900, d3: 700 })
    expect(notes.a).toEqual({ account: 'Eval-1', day: 'd1', stop: 4990, rules: true, setup: 'ORB', feesCents: 500 })
    expect(notes.b).toBeUndefined() // nothing typed for it, and its day has two trips (no fee)
    expect(notes.c.feesCents).toBeNull()
    expect(notes.c.rules).toBe(false)
    expect(notes.e).toBeUndefined() // d3 has a provisional trip too: the fee is not this trip's alone
    expect(notes.p).toBeUndefined()
  })
})

describe('declaration: the Lab fee prefill (UI provenance only) and declared net', () => {
  const ev = { trades: 4, losersMin: 1, grossCents: 105000, provisional: 0, accounts: 1, unproven: 0 }
  it('fees prefill from the Lab under rule 5; the stored record keeps fromCsv = trades/gross only', () => {
    const p = prefillFromCsv(ev, undefined, { labFeesCents: 1980 })
    expect(p.form.fees).toBe('19.80')
    expect(p.form.sources.fees).toBe('lab')
    expect(p.prefilled).toEqual(['trades', 'gross', 'fees', 'losses']) // V1.8: losers before fees, a minimum
    expect(p.form.sources.losses).toBe('csv-min')
    const v = validateDeclaration({ ...editField(p.form, 'losses', '1'), confirmAll: true })
    expect(v.ok).toBe(true)
    expect(v.value.netCents).toBe(105000 - 1980)
    expect(declarationRecord(v.value, 1).fromCsv).toEqual(['trades', 'gross'])
  })
  it('an uncertain (provisional) CSV day prefills nothing, fees included; V1.8: several labels prefill (summed, listed)', () => {
    expect(prefillFromCsv({ ...ev, accounts: 2 }, undefined, { labFeesCents: 1980 }).form.fees).toBe('19.80')
    expect(prefillFromCsv({ ...ev, provisional: 1 }, undefined, { labFeesCents: 1980 }).form.fees).toBe('')
  })
  it('declared net sums complete declarations in range; reopened ones are left out and counted', () => {
    const sessions = {
      '2026-10-27': { declaration: { status: 'complete', trades: 3, grossCents: 10000, feesCents: 1000, netCents: 9000 } },
      '2026-10-28': { declaration: { status: 'complete', trades: 2, grossCents: -5000, feesCents: 500, netCents: -5500 } },
      '2026-10-29': { declaration: { status: 'reopened', trades: 1, grossCents: 100, feesCents: 0, netCents: 100 } },
      '2026-10-30': { plan: { note: 'x' } },
    }
    const d = declaredNetByDate(sessions, { from: '2026-10-27', to: null })
    expect(d).toMatchObject({ days: 2, netDays: 2, netCents: 3500, feesCents: 1500, grossCents: 5000, reopened: 1 })
    expect(declaredNetByDate(sessions, { from: '2026-10-28', to: '2026-10-28' }).netCents).toBe(-5500)
  })
})

describe('review fixes', () => {
  const trip = (k, day, extra = {}) => ({ tripKey: k, accountLabel: 'Eval-1', tradingDay: day, entryTradingDay: day, provisional: false, ...extra })
  it('a day fee is not a trip\'s when an overnight trip entered that day or the trip itself entered earlier (fin L5)', () => {
    const d = { ideas: {}, tripNotes: {} }
    const notes = labTripNotes([trip('s', 'd1'), trip('t', 'd2', { entryTradingDay: 'd1' })], d, { d1: 500, d2: 600 })
    expect(notes.s).toBeUndefined() // d1 also holds t's opening side
    expect(notes.t).toBeUndefined() // t entered on d1: d2's fee is not all its own
    expect(labTripNotes([trip('s', 'd1')], d, { d1: 500 }).s.feesCents).toBe(500)
  })
  it('declared fees are shown only when every day with a net declares them (fin L9)', () => {
    const d = declaredNetByDate({ a: null, '2026-10-27': { declaration: { status: 'complete', trades: 1, grossCents: 100, feesCents: null, netCents: 100 } }, '2026-10-28': { declaration: { status: 'complete', trades: 1, grossCents: 100, feesCents: 10, netCents: 90 } } })
    expect(d.netCents).toBe(190)
    expect(d.feesCents).toBeNull()
  })
})
