import { describe, it, expect } from 'vitest'
import { journalDayOf, sessionDiscrepancies, sessionStatus, sessionRows, provenanceOf } from './sessionReconcile.js'
import { csvEvidenceOf, validateDeclaration, emptyDeclarationForm, declarationRecord } from './declaration.js'

const D = '2026-10-20'
// SYNTHETIC Journal records of every provenance
const manual = (id, pnl, r, over = {}) => ({ id, source: 'manual-entry', tradeDate: D, ts: `${D}T15:0${id.length}:00Z`, outcomeRecorded: true, outcome: { pnl, resultR: r, pnlBasis: 'net', ruleAdherence: true }, manual: { fees: 1, riskUsd: 20 }, ...over })
const snapshot = (id, pnl) => ({ id, ts: `${D}T16:00:00Z`, inputsSnapshot: { provenanceVersion: 2, tradeDate: D }, outcomeRecorded: true, outcome: { pnl, resultR: null } })
const roundtrip = (id, pnl, verified = true) => ({ id, source: 'tradovate-roundtrip', ts: `${D}T17:00:00Z`, accountId: verified ? 7 : undefined, attribution: verified ? 'order-join' : 'unverified', outcomeRecorded: true, outcome: { pnl, resultR: null } })
const csvRec = (id) => ({ id, source: 'tradovate-csv', ts: `${D}T17:30:00Z`, outcomeRecorded: true, outcome: { pnl: 5, resultR: null } })
const decl = (over = {}) => declarationRecord(validateDeclaration({ ...emptyDeclarationForm(), trades: '3', losses: '1', confirmAll: true, ...over }).value, 1)

describe('journalDayOf: the Journal for one trade date, with provenance', () => {
  it('counts records, outcomes, losses and the net only when every outcome is net', () => {
    const j = journalDayOf([manual('a', -20, -1), manual('bb', 45.5, 2.3), { id: 'p', source: 'manual-entry', tradeDate: D }, manual('x', 1, 0.1, { tradeDate: '2026-10-21' })], D)
    expect(j).toMatchObject({ records: 3, withOutcome: 2, pending: 1, losses: 1, wins: 1, netCents: 2550, netN: 2, netComplete: true, byProvenance: { user: 3, broker: 0, unverified: 0 } })
  })
  it('a Log trade outcome has no money basis: the day\'s net is partial; gross-only is counted', () => {
    const j = journalDayOf([manual('a', -20, -1), snapshot('s', 30), manual('g', 10, 0.5, { outcome: { pnl: 10, resultR: 0.5, pnlBasis: 'gross' } })], D)
    expect(j).toMatchObject({ withOutcome: 3, netN: 1, basisUnknown: 1, grossOnly: 1, netComplete: false, netCents: -2000 })
  })
  it('provenance classes', () => {
    expect(provenanceOf(manual('a', 1, 1))).toBe('user')
    expect(provenanceOf(snapshot('s', 1))).toBe('user')
    expect(provenanceOf(roundtrip('r', 1))).toBe('broker')
    expect(provenanceOf(roundtrip('u', 1, false))).toBe('unverified')
    expect(provenanceOf(csvRec('c'))).toBe('unverified')
    expect(journalDayOf([roundtrip('r', 10), roundtrip('u', -5, false), csvRec('c')], D).byProvenance).toEqual({ user: 0, broker: 1, unverified: 2 })
  })
})

describe('sessionDiscrepancies: every gap named, money on the same basis only', () => {
  const kinds = (xs) => Object.fromEntries(xs.map((x) => [x.key, x.kind]))
  it('Journal missing trades, pending outcomes, more losses than declared', () => {
    const j = journalDayOf([manual('a', -20, -1), manual('bb', -10, -0.5), { id: 'p', source: 'manual-entry', tradeDate: D }], D)
    const k = kinds(sessionDiscrepancies({ declaration: decl({ trades: '4' }), journal: j }))
    expect(k).toMatchObject({ 'journal-trades': 'missing', 'journal-pending': 'missing', 'journal-losses': 'conflict' })
  })
  it('more Journal records than declared is a conflict', () => {
    const j = journalDayOf([manual('a', 1, 1), manual('bb', 1, 1), manual('ccc', 1, 1), manual('dddd', 1, 1)], D)
    expect(kinds(sessionDiscrepancies({ declaration: decl(), journal: j }))['journal-trades']).toBe('conflict')
  })
  it('net compared only when the Journal is complete and net; else "not verified"', () => {
    const j = journalDayOf([manual('a', -20, -1), manual('bb', 45.5, 2), manual('ccc', 10, 0.5)], D)
    expect(kinds(sessionDiscrepancies({ declaration: decl({ net: '35.50' }), journal: j }))['journal-net']).toBe('consistent')
    expect(kinds(sessionDiscrepancies({ declaration: decl({ net: '30' }), journal: j }))['journal-net']).toBe('conflict')
    const partial = journalDayOf([manual('a', -20, -1), snapshot('s', 30), manual('ccc', 10, 0.5)], D)
    expect(kinds(sessionDiscrepancies({ declaration: decl({ net: '20' }), journal: partial }))['journal-net']).toBe('unverified')
  })
  it('CSV: trades compared; losses only against the before-fees MINIMUM; gross with gross; net never with the CSV gross', () => {
    const csv = csvEvidenceOf({ trades: 3, losersGross: 2, provisional: 0, accounts: 1, grossCents: 12550 })
    const j = journalDayOf([], D)
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '3', losses: '1' }), csv, journal: j }))['csv-losses']).toBe('conflict')
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '3', losses: '2' }), csv, journal: j }))['csv-losses']).toBe('consistent')
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '3', losses: '3' }), csv, journal: j }))['csv-losses']).toBe('consistent') // fees may add losers
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '2', losses: '2' }), csv, journal: j }))['csv-trades']).toBe('conflict')
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '3', losses: '2', gross: '125.50' }), csv, journal: j }))['csv-gross']).toBe('consistent')
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '3', losses: '2', gross: '100' }), csv, journal: j }))['csv-gross']).toBe('conflict')
    expect(kinds(sessionDiscrepancies({ declaration: decl({ trades: '3', losses: '2', net: '118' }), csv, journal: j }))['csv-gross']).toBe('unverified')
  })
  it('an unproven CSV day (one-day export) is compared, with the caution listed', () => {
    const csv = csvEvidenceOf({ trades: 3, losersGross: 1, provisional: 0, accounts: 1, unproven: 3, grossCents: 100 })
    const xs = sessionDiscrepancies({ declaration: decl({ trades: '2', losses: '1' }), csv, journal: journalDayOf([], D) })
    expect(xs.find((x) => x.key === 'csv-unproven')).toMatchObject({ kind: 'unverified', text: expect.stringMatching(/cannot prove its round trips complete/) })
    expect(xs.find((x) => x.key === 'csv-trades').kind).toBe('conflict')
  })
  it('an uncertain CSV is not compared at all', () => {
    const csv = csvEvidenceOf({ trades: 9, losersGross: 9, provisional: 1, accounts: 1 })
    const xs = sessionDiscrepancies({ declaration: decl(), csv, journal: journalDayOf([], D) })
    expect(xs.filter((x) => x.key.startsWith('csv'))).toEqual([expect.objectContaining({ key: 'csv', kind: 'unverified' })])
  })
  it('unverified Journal records are named', () => {
    const j = journalDayOf([roundtrip('u', -5, false), csvRec('c'), manual('a', 1, 1)], D)
    expect(sessionDiscrepancies({ declaration: decl(), journal: j }).find((x) => x.key === 'journal-unverified')).toMatchObject({ kind: 'unverified', text: expect.stringMatching(/^2 Journal records are not verified/) })
  })
})

describe('today: the declaration against the live Session Check counts (shown, never applied)', () => {
  it('missing, conflict or consistent', async () => {
    const { liveCountsDiscrepancy } = await import('./sessionReconcile.js')
    expect(liveCountsDiscrepancy(decl(), { trades: null, losses: null }).kind).toBe('unverified') // V1.3: noted, the declaration is the record
    expect(liveCountsDiscrepancy(decl(), { trades: 2, losses: 1 })).toMatchObject({ kind: 'conflict', text: expect.stringMatching(/\(2 trades, 1 losing\) differ from this declaration \(3, 1\)/) })
    expect(liveCountsDiscrepancy(decl(), { trades: 3, losses: 1 }).kind).toBe('consistent')
    expect(sessionStatus({ session: { declaration: decl({ trades: '0', losses: '0' }) }, journal: journalDayOf([], D), live: { trades: 1, losses: 0 } })).toMatchObject({ status: 'attention', conflicts: 1 })
  })
})

describe('sessionStatus and sessionRows', () => {
  it('not declared until confirmed; attention when anything conflicts or is missing', () => {
    const j = journalDayOf([manual('a', -20, -1)], D)
    expect(sessionStatus({ session: null, journal: j }).status).toBe('not-declared')
    expect(sessionStatus({ session: { declaration: { ...decl(), status: 'reopened' } }, journal: j }).status).toBe('reopened')
    expect(sessionStatus({ session: { declaration: decl() }, journal: j })).toMatchObject({ status: 'attention', missing: 1 })
    expect(sessionStatus({ session: { declaration: decl({ trades: '1', losses: '1' }) }, journal: j }).status).toBe('complete')
  })
  it('rows: every date with a record, a session or a CSV day; stored CSV evidence wins over this device\'s', () => {
    const entries = [manual('a', -20, -1), manual('b', 5, 1, { tradeDate: '2026-10-21' })]
    const sessions = { '2026-10-22': { declaration: decl({ trades: '0', losses: '0' }) }, [D]: { declaration: decl({ trades: '1', losses: '1' }), csvEvidence: csvEvidenceOf({ trades: 1, losersGross: 1, provisional: 0, accounts: 1 }) } }
    const csvDays = { '2026-10-23': { trades: 2, losersGross: 0, provisional: 0, accounts: 1 }, [D]: { trades: 5, losersGross: 5, provisional: 0, accounts: 1 } }
    const rows = sessionRows({ entries, sessions, csvDays })
    expect(rows.map((r) => [r.date, r.status])).toEqual([['2026-10-23', 'not-declared'], ['2026-10-22', 'complete'], ['2026-10-21', 'not-declared'], [D, 'complete']])
    const d = rows.find((r) => r.date === D)
    expect(d.csv.trades).toBe(1) // the evidence stored at confirmation
    expect(d.liveCsv.trades).toBe(5) // this device's current CSV, kept apart
    expect(sessionRows({ entries, sessions, csvDays, from: '2026-10-21', to: '2026-10-22' }).map((r) => r.date)).toEqual(['2026-10-22', '2026-10-21'])
  })
})
