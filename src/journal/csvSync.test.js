// CSV -> Journal plan and record shape. Synthetic data only; nothing touches Firestore here.
import { describe, it, expect } from 'vitest'
import { planCsvSync, csvJournalDoc, CSV_SOURCE, withFlatChecks, writable, watchConflicts } from './csvSync.js'
import { recordKind, describe as describeRecord } from './journalView.js'
import { gradedTrades, trustedEntries } from './calibration.js'
import { pendingRoundTrips } from '../account/import.js'
import { deriveLab } from '../review/index.js'
import { emptyState } from '../review/store.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { BRACKETED_CSV, importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

const st = importText(emptyState(), BRACKETED_CSV).state
const cands = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports }).candidates
const C = (open) => cands.find((c) => c.openFillId === open)
const stored = (c, extra = {}) => ({ id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }), ...extra })
const broker = (fillIds, extra = {}) => ({ id: 'auto' + fillIds[0], source: 'tradovate-roundtrip', importedTripKey: '123:' + fillIds[0] + ':' + fillIds[fillIds.length - 1], importedFillIds: fillIds.map(Number), instrument: 'ESH6', direction: 'long', ...extra })

describe('planCsvSync — matching by fill ids only', () => {
  it('empty Journal: every candidate is new', () => {
    const p = planCsvSync(cands, [])
    expect(p.new).toHaveLength(cands.length)
    expect(p.recorded).toEqual([]); expect(p.conflicts).toEqual([])
  })
  it('existing manual "Log trade" records (no fills) never match anything', () => {
    const manual = { id: 'm1', inputsSnapshot: { tradeDate: '2026-03-03' }, direction: 'long', strategy: 'x', outcome: { resultR: 1 } }
    expect(planCsvSync(cands, [manual]).new).toHaveLength(cands.length)
  })
  it('a repeated sync: the CSV record already there -> recorded, nothing new (idempotent)', () => {
    const c = C('900000000101')
    const p = planCsvSync([c], [stored(c)])
    expect(p.recorded).toHaveLength(1); expect(p.new).toEqual([])
  })
  it('a corrected CSV (same opening fill, different trade) -> conflict "changed", never a rewrite', () => {
    const c = C('900000000101')
    const old = stored({ ...c, fingerprint: 'old' })
    const p = planCsvSync([c], [old])
    expect(p.conflicts[0]).toMatchObject({ reason: 'changed' })
  })
  it('a broker round trip with exactly these fills -> already recorded (same contract and direction)', () => {
    const c = C('900000000101')
    expect(planCsvSync([c], [broker(['900000000101', '900000000102', '900000000103'])]).recorded).toHaveLength(1)
  })
  it('partial overlap with any record -> conflict "overlap" (a longer export of the same position, or a broker trip)', () => {
    const c = C('900000000101')
    expect(planCsvSync([c], [broker(['900000000101', '900000000102'])]).conflicts[0].reason).toBe('overlap')
  })
  it('same fills under another contract, direction or account label -> conflict "mismatch" (never cross-matched)', () => {
    const c = C('900000000101')
    const ids = ['900000000101', '900000000102', '900000000103']
    expect(planCsvSync([c], [broker(ids, { instrument: 'NQH6' })]).conflicts[0].reason).toBe('mismatch')
    expect(planCsvSync([c], [broker(ids, { direction: 'short' })]).conflicts[0].reason).toBe('mismatch')
    const otherAcct = { ...stored(c), id: 'x', accountLabel: 'Eval B' }
    expect(planCsvSync([c], [otherAcct]).conflicts[0].reason).toBe('mismatch')
  })
  it('two records already holding these fills -> conflict "duplicate-in-journal"', () => {
    const c = C('900000000101')
    const ids = ['900000000101', '900000000102', '900000000103']
    expect(planCsvSync([c], [broker(ids), broker(ids, { id: 'dup' })]).conflicts[0].reason).toBe('duplicate-in-journal')
  })
  it('reversal: the first trade recorded does not block the second (one shared boundary fill)', () => {
    const a = C('900000000111'), b = C('900000000112')
    const p = planCsvSync([b], [stored(a)])
    expect(p.new.map((x) => x.syncId)).toEqual([b.syncId])
  })
  it('a fill shared with the reversal partner beyond the boundary is still a conflict', () => {
    const b = C('900000000112')
    const p = planCsvSync([b], [broker(['900000000112', '900000000113'], { direction: 'short' })])
    expect(p.conflicts).toHaveLength(1)
  })
})

describe('financial review fixes', () => {
  it('two candidates with the same id: neither is offered', () => {
    const c = C('900000000101')
    const p = planCsvSync([c, { ...c, qty: 1, fingerprint: 'x' }], [])
    expect(p.new).toEqual([])
    expect(p.conflicts.map((x) => x.reason)).toEqual(['duplicate-id', 'duplicate-id'])
  })
  it('the own-id record under another account label -> mismatch, not recorded', () => {
    const c = C('900000000101')
    expect(planCsvSync([c], [{ ...stored(c), accountLabel: 'Eval B' }]).conflicts[0].reason).toBe('mismatch')
  })
  it('a shared fill in the MIDDLE of another record is not a reversal boundary', () => {
    const b = C('900000000112')
    const mid = broker(['900000000050', '900000000112', '900000000060'], { direction: 'short' })
    expect(planCsvSync([b], [mid]).conflicts).toHaveLength(1)
  })
  it('an early single-fill record (importedFillId) also blocks the trade', () => {
    const c = C('900000000101')
    const single = { id: 'f1', source: 'tradovate-fill', importedFillId: 900000000102 }
    expect(planCsvSync([c], [single]).conflicts[0].reason).toBe('overlap')
  })
})

describe('fill-id namespace not verified: a broker round trip of the same contract during the trade blocks it', () => {
  it('no fill matches, but a broker trip exited inside the trade span -> conflict, never new', () => {
    const c = C('900000000101')
    const nearBroker = { id: 'b9', source: 'tradovate-roundtrip', importedFillIds: [123, 456], instrument: 'ESH6', direction: 'long', ts: new Date(c.exitMs - 5000).toISOString() }
    const p = planCsvSync([c], [nearBroker])
    expect(p.new).toEqual([])
    expect(p.conflicts[0].reason).toBe('possible-broker-duplicate')
  })
  it('a broker trip with a blank or unresolved instrument, or an early single-fill record, in the span also blocks', () => {
    const c = C('900000000101')
    const at = new Date(c.exitMs).toISOString()
    for (const e of [
      { id: 'x1', source: 'tradovate-roundtrip', importedFillIds: [9], instrument: '', ts: at },
      { id: 'x2', source: 'tradovate-roundtrip', importedFillIds: [9], instrument: 'contract#3570918', ts: at },
      { id: 'x3', source: 'tradovate-fill', importedFillId: 9, ts: at },
    ]) expect(planCsvSync([c], [e]).conflicts[0].reason).toBe('possible-broker-duplicate')
  })
  it('a broker contract written with a 4-digit year still matches its root', () => {
    const c = C('900000000101')
    const e = { id: 'y', source: 'tradovate-roundtrip', importedFillIds: [9], instrument: 'ESZ2026', ts: new Date(c.exitMs).toISOString() }
    expect(planCsvSync([c], [e]).conflicts[0].reason).toBe('possible-broker-duplicate')
  })
  it('a broker trip of another contract, or well outside the span, does not block', () => {
    const c = C('900000000101')
    const other = { id: 'b8', source: 'tradovate-roundtrip', importedFillIds: [1], instrument: 'NQH6', ts: new Date(c.exitMs).toISOString() }
    const later = { id: 'b7', source: 'tradovate-roundtrip', importedFillIds: [2], instrument: 'ESH6', ts: new Date(c.exitMs + 3600000).toISOString() }
    expect(planCsvSync([c], [other, later]).new).toHaveLength(1)
  })
})

describe('csvJournalDoc — only what the CSV states', () => {
  const c = C('900000000101')
  const d = csvJournalDoc(c, { historyId: 'h1', appCommit: 'abc1234' })
  it('preserves fill ids, contract, direction, quantities, prices and times', () => {
    expect(d).toMatchObject({ source: CSV_SOURCE, importedFillIds: ['900000000101', '900000000102', '900000000103'], instrument: 'ESH6', direction: 'long', accountLabel: 'Eval A' })
    expect(d.roundTrip).toMatchObject({ entryAvg: 5000, exitAvg: 5003, grossPnl: 300, qty: 2 })
    expect(d.ts).toBe(new Date(c.exitMs).toISOString())
    expect(d.roundTrip.entryTs).toBe(new Date(c.entryMs).toISOString())
  })
  it('never invents fees, stop, R, notes, tag or rule adherence', () => {
    expect(d.roundTrip.commission).toBeNull()
    expect(d.roundTrip.stopPrice).toBeNull()
    expect(d.sizeSuggestion.stopPts).toBeNull()
    expect(d.outcome).toEqual({ resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null })
    expect(d.setupTag).toBe('')
    expect(d.outcomeRecorded).toBe(false)
  })
  it('traceable to the imported source', () => {
    expect(d.csvSource).toMatchObject({ syncId: c.syncId, fingerprint: c.fingerprint, historyId: 'h1', appCommit: 'abc1234' })
    expect(d.csvSource.sources.map((s) => s.line)).toEqual([5, 6]) // lines 5-6 of the bracketed file (two bracketing rows come first)
  })
})

describe('Journal schema compatibility', () => {
  const c = C('900000000101')
  const e = stored(c)
  it('shown as a CSV round trip with its gross labelled gross (not as legacy, not as net P&L)', () => {
    expect(recordKind(e)).toBe('csv')
    const v = describeRecord(e)
    expect(v.title).toBe('Long 2 × ESH6')
    expect(v.result).toBe('+$300.00 gross (CSV)')
  })
  it('stays out of calibration until the trader records an outcome; never an unverified broker record', () => {
    expect(gradedTrades([e])).toEqual([])
    expect(trustedEntries([e]).unverified).toEqual([])
  })
  it('a broker draft sharing these fills is held back (no double record across sources)', () => {
    const draft = { tripKey: '123:900000000101:900000000103', fillIds: [900000000101, 900000000102, 900000000103] }
    expect(pendingRoundTrips([draft], [e])).toEqual([])
  })
})

describe('withFlatChecks / writable — same-day trades need the trader’s check, fact by fact', () => {
  const pend = (key, needsStart, needsEnd, open = '1') => ({ syncId: 'csv-' + open, fillIds: [open], check: { key, needsStart, needsEnd } })
  const data = { reconciled: true, candidates: [{ syncId: 'csv-p', fillIds: ['9'], completeness: { basis: 'covered-days' } }], pending: [pend('g1', true, true, '1'), pend('g1', true, false, '2'), pend('g2', false, true, '3')] }
  const basis = (xs) => Object.fromEntries(xs.map((c) => [c.syncId, c.completeness ? c.completeness.basis : null]))
  it('no check: only the proven trade is writable', () => {
    const xs = withFlatChecks(data, {})
    expect(xs).toHaveLength(4)
    expect(xs.filter(writable).map((c) => c.syncId)).toEqual(['csv-p'])
  })
  it('a start-only tick lets through only the trades that need nothing else', () => {
    const xs = withFlatChecks(data, { g1: { coverage: true, coverageAtMs: 1, start: true, startAtMs: 1 } })
    expect(basis(xs)).toEqual({ 'csv-p': 'covered-days', 'csv-1': null, 'csv-2': 'owner-flat-check', 'csv-3': null })
  })
  it('a check for one group never lets another group through', () => {
    const xs = withFlatChecks(data, { g1: { coverage: true, coverageAtMs: 3, start: true, end: true, startAtMs: 1, endAtMs: 2 } })
    expect(xs.filter(writable).map((c) => c.syncId)).toEqual(['csv-p', 'csv-1', 'csv-2'])
    const owner = { basis: 'owner-flat-check', verifiedBy: 'owner', brokerVerified: false, exportCoverageConfirmedAt: new Date(3).toISOString() }
    expect(xs.find((c) => c.syncId === 'csv-1').completeness).toEqual({ ...owner, flatAtStartConfirmedAt: new Date(1).toISOString(), flatAtRangeEndConfirmedAt: new Date(2).toISOString() })
    // a fact the trade did not need is null — never read as "was not flat"
    expect(xs.find((c) => c.syncId === 'csv-2').completeness).toEqual({ ...owner, flatAtStartConfirmedAt: new Date(1).toISOString(), flatAtRangeEndConfirmedAt: null })
  })
  it('the export-coverage confirmation is always required: position facts alone offer nothing', () => {
    expect(withFlatChecks(data, { g1: { start: true, end: true, startAtMs: 1, endAtMs: 2 } }).filter(writable).map((c) => c.syncId)).toEqual(['csv-p'])
    expect(withFlatChecks(data, { g1: { coverage: true, coverageAtMs: 1 } }).filter(writable).map((c) => c.syncId)).toEqual(['csv-p'])
  })
  it('a tick without a time does not count (no blank basis can be written)', () => {
    expect(withFlatChecks(data, { g1: { start: true, end: true } }).filter(writable).map((c) => c.syncId)).toEqual(['csv-p'])
  })
  it('a history that does not reconcile offers nothing, checked or not', () => {
    expect(withFlatChecks({ ...data, reconciled: false }, { g1: { start: true, end: true, startAtMs: 1, endAtMs: 1 } })).toEqual([])
  })
  it('a candidate without a stated basis is never writable', () => {
    expect(writable({ syncId: 'x' })).toBe(false)
    expect(writable({ syncId: 'x', completeness: { basis: 'assumed' } })).toBe(false)
  })
  it('the record states the basis; fees, R and net stay empty', () => {
    const c = { ...C('900000000101'), completeness: { basis: 'owner-flat-check', flatAtStartConfirmedAt: '2026-10-20T15:00:00.000Z', flatAtRangeEndConfirmedAt: null } }
    const doc = csvJournalDoc(c, { historyId: 'h1' })
    expect(doc.csvSource.completeness).toEqual(c.completeness)
    expect(doc.roundTrip.commission).toBeNull()
    expect(doc.outcome.pnl).toBeNull()
    expect(doc.outcome.resultR).toBeNull()
    expect(doc.csvSource.fingerprint).toBe(C('900000000101').fingerprint) // the basis is never part of the trade's identity
  })
})

describe('financial review 2026-10-20: a wrong same-day check is caught by the next day’s file (one file per day)', () => {
  const day = (d, tt) => `03/${d}/2026 ${tt}`
  const run = (...files) => {
    let s = emptyState()
    for (const [text, opts] of files) s = importText(s, text, opts).state
    const lab = deriveLab(s)
    return { lab, out: journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports }) }
  }
  const tickAll = (out) => Object.fromEntries(out.checks.map((g) => [g.key, { coverage: true, start: true, end: true, coverageAtMs: 1, startAtMs: 1, endAtMs: 1 }]))
  // real (FIFO): 03/03 buy 2 at 10:00 (A), sell 1 at 10:05 (B); the runner stays open overnight; 03/04 sell 1 at 09:35
  const d1 = toCsv([row({ buy: '900000005001', sell: '900000005002', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('03', '10:00:00'), st: day('03', '10:05:00') })])
  const d2 = toCsv([
    row({ buy: '900000005001', sell: '900000005003', bp: '5000.00', sp: '4990.00', pnl: '-$500.00', bt: day('03', '10:00:00'), st: day('04', '09:35:00') }),
    row({ buy: '900000005010', sell: '900000005011', bp: '4990.00', sp: '4991.00', pnl: '$50.00', bt: day('04', '10:00:00'), st: day('04', '10:05:00') }),
  ])
  const r1 = run([d1, { fileName: 'd1.csv' }])
  const w = planCsvSync(withFlatChecks(r1.out, tickAll(r1.out)), []).new.filter(writable) // the trader ticked wrongly
  const stored = { id: w[0].syncId, ...csvJournalDoc(w[0], { historyId: 'h1' }) }

  it('the wrongly confirmed record (1 contract, +$100) is listed as changed once the 03/04-only file is imported', () => {
    expect(w[0]).toMatchObject({ qty: 1, grossCents: 10000 })
    const r2 = run([d1, { fileName: 'd1.csv' }], [d2, { fileName: 'd2.csv' }])
    expect(r2.lab.recon.ok).toBe(true)
    const truth = r2.out.watch.find((c) => c.openFillId === '900000005001')
    expect(truth).toMatchObject({ qty: 2, syncId: stored.id })
    const wc = watchConflicts(r2.out, [stored])
    expect(wc.map((x) => [x.c.openFillId, x.reason])).toEqual([['900000005001', 'changed']])
    // and never offered: the watched trip is not new or writable anywhere
    expect(planCsvSync(withFlatChecks(r2.out, tickAll(r2.out)), [stored]).new.some((c) => c.openFillId === '900000005001')).toBe(false)
  })
  it('finding 3: the 03/04 start check is not asked — the data shows a position carried in from 03/03', () => {
    const r2 = run([d1, { fileName: 'd1.csv' }], [d2, { fileName: 'd2.csv' }])
    expect(r2.out.checks.filter((g) => g.firstDay === '2026-03-04' && g.needsStart)).toEqual([])
    expect(r2.out.ineligible.find((x) => x.tripKey.split('|')[2] === '900000005010').reason).toBe('export-edge')
  })
  it('a watched trip with no stored record, or an identical one, raises nothing', () => {
    const r2 = run([d1, { fileName: 'd1.csv' }], [d2, { fileName: 'd2.csv' }])
    expect(watchConflicts(r2.out, [])).toEqual([])
    const same = r2.out.watch.find((c) => c.openFillId === '900000005001')
    expect(watchConflicts(r2.out, [{ id: same.syncId, ...csvJournalDoc(same, { historyId: 'h1' }) }])).toEqual([])
    expect(watchConflicts({ ...r2.out, reconciled: false }, [stored])).toEqual([])
  })
})
