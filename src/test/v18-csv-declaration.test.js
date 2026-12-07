// V1.8 CSV-first (owner / the reviewer 2026-11-03), SYNTHETIC CSVs only: Performance CSV -> reconstruction -> per-day counts
// (review/dayCounts.js) -> the Lab bridge -> the Session declaration's evidence and prefill. For every scenario the test
// states the distinct figures: raw export rows, reconstructed round trips, losing round trips BEFORE fees, losing AFTER
// fees only when provable, no broker / evaluation-firm count, and the owner's declared values. The live Session Check
// comparison (discipline.js) is unchanged.
import { describe, it, expect, afterEach } from 'vitest'
import { parsePerformanceCsv } from '../review/performance.js'
import { emptyState, addImport } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { labDayCounts } from '../review/dayCounts.js'
import { setLabDayCounts, getLabDayCounts } from '../ui/review/labBridge.js'
import { csvEvidenceOf, prefillFromCsv, csvLosses, validateDeclaration, editField, confirmCsvLosses, declarationRecord, formFromDeclaration, emptyDeclarationForm } from '../session/declaration.js'
import { sessionDiscrepancies, journalDayOf } from '../session/sessionReconcile.js'
import { reconcileWithCsv } from '../session/discipline.js'
import { buildCsv } from './fixtures/v12Synthetic.js'

const D = '2026-06-09'
const T = (atMin, dir, qty, exits) => ({ day: D, atMin, dir, qty, entry: 5000, exits })
// Account label A: a +4 pt winner, a −2 pt loser, a 2-contract trade closed in TWO rows that share the entry fill id
// (+1 pt and −0.5 pt: +$25 gross — a small winner a fee can turn into a loss) and a break-even.
const A_TRIPS = [T(600, 'long', 1, [[1, 4]]), T(620, 'short', 1, [[1, -2]]), T(640, 'long', 2, [[1, 1], [1, -0.5]]), T(660, 'long', 1, [[1, 0]])]
const A_CSV = buildCsv(A_TRIPS, { firstId: 900005000000 })
// Account label B: a −1 pt loser, and a trade that LOOKS like A's first (same time, contract, prices, P&L) — other fill ids
const B_CSV = buildCsv([T(600, 'long', 1, [[1, 4]]), T(700, 'long', 1, [[1, -1]])], { firstId: 900006000000 })

function imp(state, text, fileName, accountLabel) {
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
function dayRow(state) {
  const lab = deriveLab(state)
  const jc = journalCandidates(lab, { lotImports: state.lotImports, imports: state.imports })
  setLabDayCounts(labDayCounts(lab, jc, state.external.dayFeesCents)) // through the bridge, as the app does
  return (getLabDayCounts() || {})[D] || null
}
const withFee = (s, cents) => ({ ...s, external: { ...s.external, dayFeesCents: { ...s.external.dayFeesCents, [D]: cents } } })
const decl = (form) => validateDeclaration({ ...form, confirmAll: true })
afterEach(() => setLabDayCounts(null))

describe('one account label: rows, round trips, losers before and after fees', () => {
  const s = imp(emptyState(), A_CSV, 'a.csv', 'Sim Eval 1')
  it('5 export rows -> 4 round trips (the two rows sharing an entry fill are one trip); 1 loser before fees; $125 gross', () => {
    const r = dayRow(s)
    expect(r).toMatchObject({ rows: 5, trades: 4, losersGross: 1, winnersGross: 2, breakEvenGross: 1, grossCents: 12500, accounts: 1, byAccount: { 'Sim Eval 1': 4 }, feesEntered: 0, provisional: 0 })
    expect(r.unproven).toBeGreaterThan(0) // a one-day export: its first and last trips are not proven complete by the file
  })
  it('missing fees: losers prefilled as the before-fees MINIMUM (1), never as the after-commission count', () => {
    const ev = csvEvidenceOf(dayRow(s))
    const p = prefillFromCsv(ev)
    expect(p.form).toMatchObject({ trades: '4', losses: '1', gross: '125.00', fees: '', net: '' })
    expect(p.form.sources).toMatchObject({ trades: 'csv', gross: 'csv', losses: 'csv-min' })
    expect(p.caution).toBe('unproven')
    expect(decl(p.form).ok).toBe(false) // a minimum is not confirmed by default
  })
  it('an aggregate day fee ($40): no per-trade allocation — still a minimum; the owner declares 3 (the $25 winner and the break-even lost after fees)', () => {
    const r = dayRow(withFee(s, 4000))
    expect(r).toMatchObject({ feesEntered: 1, feesCents: 4000 })
    const lo = csvLosses(csvEvidenceOf(r), { feesCents: r.feesCents })
    expect(lo).toEqual({ count: 1, exact: false, why: 'before-fees' })
    const p = prefillFromCsv(csvEvidenceOf(r), emptyDeclarationForm(), { labFeesCents: r.feesCents })
    expect(p.form).toMatchObject({ losses: '1', fees: '40.00' })
    const v = decl(editField(p.form, 'losses', '3'))
    expect(v.value).toMatchObject({ trades: 4, losses: 3, grossCents: 12500, feesCents: 4000, netCents: 8500, netDerived: true, fromCsv: ['trades', 'gross'] })
    // the stored evidence keeps the CSV's minimum beside the owner's count — and nothing else (no firm/broker count)
    expect(Object.keys(csvEvidenceOf(r)).sort()).toEqual(['accounts', 'breakEvenGross', 'feesEntered', 'grossCents', 'losersMin', 'provisional', 'trades', 'unproven', 'winnersGross'])
    expect(csvEvidenceOf(r).losersMin).toBe(1)
  })
  it('the day\'s fees known to be $0: the CSV count is exact after commission too', () => {
    const r = dayRow(withFee(s, 0))
    const p = prefillFromCsv(csvEvidenceOf(r), emptyDeclarationForm(), { labFeesCents: 0 })
    expect(p.form.sources.losses).toBe('csv')
    expect(decl(p.form).value).toMatchObject({ trades: 4, losses: 1, grossCents: 12500, feesCents: 0, netCents: 12500 })
  })
  it('every round trip lost before fees: exact after commission whatever the fees', () => {
    const allLost = imp(emptyState(), buildCsv([T(600, 'long', 1, [[1, -1]]), T(630, 'short', 1, [[1, -0.25]])], { firstId: 900007000000 }), 'l.csv', 'Sim Eval 1')
    const r = dayRow(withFee(allLost, 900))
    expect(r).toMatchObject({ rows: 2, trades: 2, losersGross: 2, grossCents: -6250 })
    expect(csvLosses(csvEvidenceOf(r), { feesCents: 900 })).toEqual({ count: 2, exact: true, why: 'all-lost' })
  })
  it('duplicate and overlapping imports change nothing', () => {
    const before = dayRow(s)
    let again = imp(s, A_CSV, 'a (copy).csv', 'Sim Eval 1')
    const overlap = buildCsv([...A_TRIPS, T(700, 'short', 1, [[1, 3]])], { firstId: 900005000000 }) // A's rows + one more trip
    again = imp(again, overlap, 'a-wider.csv', 'Sim Eval 1')
    const after = dayRow(again)
    expect(after).toMatchObject({ rows: before.rows + 1, trades: before.trades + 1, losersGross: before.losersGross, grossCents: before.grossCents + 15000 })
  })
})

describe('several account labels on one trade date', () => {
  const s = imp(imp(emptyState(), A_CSV, 'a.csv', 'Sim Eval 1'), B_CSV, 'b.csv', 'Sim Eval 2')
  it('summed from each label\'s own round trips; look-alike trades stay apart; the labels are listed', () => {
    const r = dayRow(s)
    expect(r).toMatchObject({ rows: 7, trades: 6, losersGross: 2, grossCents: 12500 + 20000 - 5000, accounts: 2, byAccount: { 'Sim Eval 1': 4, 'Sim Eval 2': 2 } })
    const p = prefillFromCsv(csvEvidenceOf(r))
    expect(p.blocked).toBeNull()
    expect(p.form).toMatchObject({ trades: '6', losses: '2', gross: '275.00' })
  })
  it('the same fills under two labels are never merged: a conflict withholds every figure (nothing prefilled)', () => {
    const clash = imp(imp(emptyState(), A_CSV, 'a.csv', 'Sim Eval 1'), A_CSV.replace('\n', '\n') + '', 'a.csv', 'Sim Eval 2') // identical file: a no-op
    expect(dayRow(clash)).toMatchObject({ byAccount: { 'Sim Eval 1': 4 } })
    const wider = buildCsv([...A_TRIPS, T(700, 'short', 1, [[1, 3]])], { firstId: 900005000000 })
    const c = imp(imp(emptyState(), A_CSV, 'a.csv', 'Sim Eval 1'), wider, 'a-wider.csv', 'Sim Eval 2')
    expect(c.conflicts.length).toBeGreaterThan(0)
    expect(dayRow(c)).toBe(null) // reconciliation fails: no day counts cross, so no prefill
  })
  it('the live Session Check comparison is unchanged: several accounts are still not compared with the live counts', () => {
    const r = dayRow(s)
    expect(reconcileWithCsv(r, { trades: 6, losses: 2 })).toMatchObject({ tradesMatch: null, notComparedWhy: 'accounts' })
    expect(reconcileWithCsv({ ...r, accounts: 1 }, { trades: 6, losses: 2 })).toMatchObject({ tradesMatch: true }) // the same counts, one label: compared
  })
})

describe('only an explicit confirmation completes; a later import never rewrites the declaration', () => {
  const s = imp(emptyState(), A_CSV, 'a.csv', 'Sim Eval 1')
  it('the owner\'s figures stand; the new CSV evidence is shown as a discrepancy', () => {
    const r1 = dayRow(s)
    const p = prefillFromCsv(csvEvidenceOf(r1))
    expect(validateDeclaration(confirmCsvLosses(p.form)).errors).toEqual({ confirmAll: expect.any(String) }) // the tick is still the owner's
    const v = decl(confirmCsvLosses(p.form)).value
    const stored = declarationRecord(v, 1)
    expect(stored).toMatchObject({ status: 'complete', trades: 4, losses: 1, basis: 'csv-prefill', fromCsv: ['trades', 'gross'] })
    // later, a second account's CSV is imported for the same trade date
    const r2 = dayRow(imp(s, B_CSV, 'b.csv', 'Sim Eval 2'))
    const reopened = formFromDeclaration(stored)
    expect(reopened).toMatchObject({ trades: '4', losses: '1' })
    expect(Object.values(reopened.sources)).toEqual(['saved', 'saved', 'saved', 'saved', 'saved']) // never re-prefilled
    const disc = sessionDiscrepancies({ declaration: stored, csv: csvEvidenceOf(r2), journal: journalDayOf([], D) })
    expect(disc.find((x) => x.key === 'csv-trades')).toMatchObject({ kind: 'conflict', text: 'The CSV shows 6 round trips; you declared 4.' })
    expect(disc.find((x) => x.key === 'csv-losses')).toMatchObject({ kind: 'conflict' }) // the CSV proves at least 2 before fees
  })
})
