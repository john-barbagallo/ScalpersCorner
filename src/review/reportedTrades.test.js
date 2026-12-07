// Saved NinjaTrader TRADES reports — source-reported matched trades, never lots, fills or round trips.
// SYNTHETIC files only (invented accounts, prices and figures).
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ntTradesCsv, DAY_A, DAY_B } from '../test/fixtures/ntTradesSynthetic.js'
import { ntSummaryCsv } from '../test/fixtures/ntSummarySynthetic.js'
import { SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'
import {
  readReportedTrades, buildReportedRecord, reportedRecordError, reportedTradesError, admitReported, coverageRelations,
  reportedTradeList, reportedStats, reportedByInstrument, reportedAccounts, cleanReportedTrades,
} from './reportedTrades.js'
import { readSummaryForSave, buildSummaryRecord } from './platformSummary.js'
import { emptyState, addImport, setReportedTrades, reportedTradesOf, setPlatformSummaries } from './store.js'
import { buildArchive, serializeArchive, parseArchive, ARCHIVE_VERSION, ARCHIVE_VERSION_SUMMARIES, ARCHIVE_VERSION_REPORTED_TRADES } from './archive.js'
import { checkRecord, STORE_SCHEMA } from './localHistory.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { ROOTS, TICK_SIZES, POINT_VALUES } from '../instruments/registry.js'

const NY = 'America/New_York'
const SAVED_AT = '2026-11-04T22:00:00.000Z'
const read = (text, timeZone = NY) => readReportedTrades(text, { timeZone })
const save = (text, account = 'Eval A', o = {}) => {
  const r = read(text, o.timeZone)
  if (!r.ok) throw new Error(r.reason)
  const b = buildReportedRecord(r.draft, { account, fileName: o.fileName || 'trades.csv', savedAt: SAVED_AT })
  if (b.error) throw new Error(b.error)
  return b.record
}
const meta = { archiveId: 'th-' + 'b'.repeat(32), revision: 1, savedAt: '2026-11-04T23:00:00.000Z', commit: 'test' }
const tradovateState = () => {
  const m = { importId: sha256Hex(SYNTHETIC_CSV), fileName: 't.csv', accountLabel: 'Eval A', timeZone: NY }
  return addImport(emptyState(), parsePerformanceCsv(SYNTHETIC_CSV, m), m).state
}

describe('reading a NinjaTrader Trades report', () => {
  it('the committed V2.3 fixture: four matched trades, Profit net of Commission (by the file\'s own arithmetic)', () => {
    const r = read(fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-trades.synthetic.csv'), 'utf8'))
    expect(r.ok).toBe(true)
    const d = r.draft
    expect(d.profitMeaning).toBe('net')
    expect(d.fileAccount).toBe('SimSynthetic1')
    expect(d.feeColumns).toEqual(['Clearing Fee', 'Exchange Fee', 'IP Fee', 'NFA Fee'])
    expect(d.trades.map((t) => [t.side, t.qty, t.entryPrice, t.exitPrice, t.profitCents, t.commissionCents, t.computedGrossCents, t.grossCents, t.netCents])).toEqual([
      ['long', 1, 6000, 6004, 1876, 124, 2000, 2000, 1876],
      ['long', 2, 6001, 6004, 2752, 248, 3000, 3000, 2752],
      ['short', 1, 6010, 6008, 876, 124, 1000, 1000, 876],
      ['long', 1, 6012, 6011, -624, 124, -500, -500, -624],
    ])
    // NinjaTrader's own split of the scale-in is kept: two trades, no fills, no position path
    expect(d.trades[0]).not.toHaveProperty('buyFillId')
    expect(d.trades[0].instrument).toEqual({ native: 'MES 12-26', root: 'MES', symbol: 'MESZ26', known: true })
    expect(d.trades[0].entryWall).toBe('2026-11-02T10:00:00')
    expect(d.trades[0].entryMs).toBe(Date.parse('2026-11-02T15:00:00Z')) // EST after the Nov 1 change
  })

  it('gross / net / commission strictly as the file defines them', () => {
    // Profit = gross (the commission listed is not taken off)
    const g = read(ntTradesCsv(DAY_A, { meaning: 'gross' })).draft
    expect(g.profitMeaning).toBe('gross')
    expect(g.trades[0]).toMatchObject({ profitCents: 2000, grossCents: 2000, netCents: 1876, commissionCents: 124 })
    // no cost listed: Profit is gross and net
    const z = read(ntTradesCsv(DAY_A.map((t) => ({ ...t, comm: 0 })))).draft
    expect(z.profitMeaning).toBe('no-costs')
    expect(z.trades[0]).toMatchObject({ profitCents: 2000, grossCents: 2000, netCents: 2000 })
    // fee columns are costs too (net = gross - commission - fees)
    const f = read(ntTradesCsv([{ ...DAY_A[0], fee: 38 }])).draft
    expect(f.trades[0]).toMatchObject({ profitCents: 2000 - 124 - 38, feeCents: 38, grossCents: 2000, netCents: 1838 })
    expect(f.trades[0].feeParts).toEqual([['Clearing Fee', 0], ['Exchange Fee', 38], ['IP Fee', 0], ['NFA Fee', 0]])
    // older layout: no fee columns -> fees "not stated" (null), never 0
    const o = read(ntTradesCsv(DAY_A, { fees: false }))
    expect(o.draft.trades[0].feeCents).toBeNull()
    expect(o.warnings.map((w) => w.message).join(' ')).toMatch(/only Commission is listed/)
  })

  it('a file whose Profit fits neither meaning, or both meanings in different rows, is refused (cannot be saved)', () => {
    const bad = read(ntTradesCsv([{ ...DAY_A[0], profit: 1500 }]))
    expect(bad.ok).toBe(false)
    expect(bad.reason).toMatch(/do not add up/)
    const mixed = read(ntTradesCsv([DAY_A[0], { ...DAY_A[2], profit: 1000 }]))
    expect(mixed.ok).toBe(false)
    expect(mixed.reason).toMatch(/no single meaning/)
  })

  it('all 16 registry roots parse, with gross from the registry point value', () => {
    expect(ROOTS).toHaveLength(16)
    const dec = (t) => (String(t).split('.')[1] || '').length
    const rows = ROOTS.map((root, i) => ({
      inst: `${root} 12-26`, pos: 'Long', qty: 1, ep: '100', xp: (100 + 4 * TICK_SIZES[root]).toFixed(dec(TICK_SIZES[root])),
      et: `11/2/2026 ${10 + Math.floor(i / 6)}:${String((i % 6) * 10).padStart(2, '0')}:00 AM`, xt: `11/2/2026 ${10 + Math.floor(i / 6)}:${String((i % 6) * 10 + 5).padStart(2, '0')}:00 AM`, comm: 100,
    }))
    const r = read(ntTradesCsv(rows))
    expect(r.ok, r.reason).toBe(true)
    expect(r.draft.trades.map((t) => t.instrument.root)).toEqual([...ROOTS])
    for (const t of r.draft.trades) expect(t.computedGrossCents).toBe(Math.round(4 * TICK_SIZES[t.instrument.root] * POINT_VALUES[t.instrument.root] * 100))
    expect(r.draft.profitMeaning).toBe('net')
  })

  it('an instrument outside the registry is kept and labelled, never given a gross', () => {
    const r = read(ntTradesCsv([DAY_A[0], { inst: 'ZB 12-26', pos: 'Long', qty: 1, ep: '115.5', xp: '116', et: '11/2/2026 2:00:00 PM', xt: '11/2/2026 2:10:00 PM', comm: 200, profit: 30000 }]))
    expect(r.ok).toBe(true)
    const zb = r.draft.trades[1]
    expect(zb.instrument).toEqual({ native: 'ZB 12-26', root: null, symbol: null, known: false })
    expect(zb.computedGrossCents).toBeNull()
    expect(zb.relation).toBeNull()
    // its Profit is kept exactly, as reported: the file's meaning (net, proved by the MES row) is NOT applied to it (L1)
    expect(r.draft.profitMeaning).toBe('net')
    expect(zb).toMatchObject({ profitCents: 30000, netCents: null, grossCents: null })
    expect(reportedStats(r.draft.trades.map((t) => ({ ...t, profitMeaning: 'net' })))).toMatchObject({ grossCents: null, netCents: null })
    // costs listed only beside an unrecognised instrument: never "no costs" (L1)
    const zc = read(ntTradesCsv([{ ...DAY_A[0], comm: 0 }, { inst: 'ZB 12-26', pos: 'Long', qty: 1, ep: '115.5', xp: '116', et: '11/2/2026 2:00:00 PM', xt: '11/2/2026 2:10:00 PM', comm: 200, profit: 30000 }]))
    expect(zc.ok).toBe(true)
    expect(zc.draft.profitMeaning).toBe('as-reported')
    expect(zc.draft.trades.map((t) => [t.grossCents, t.netCents])).toEqual([[null, null], [null, null]])
    expect(zc.warnings.map((w) => w.message).join(' ')).toMatch(/costs are listed only beside instruments outside the supported list/)
    expect(r.warnings.map((w) => w.message).join(' ')).toMatch(/ZB 12-26: not in the supported instrument list/)
    // only unknown instruments: Profit is "as reported", never called gross or net
    const only = read(ntTradesCsv([{ inst: 'ZB 12-26', pos: 'Long', qty: 1, ep: '115.5', xp: '116', et: '11/2/2026 2:00:00 PM', xt: '11/2/2026 2:10:00 PM', comm: 200, profit: 30000 }])).draft
    expect(only.profitMeaning).toBe('as-reported')
    expect(only.trades[0]).toMatchObject({ grossCents: null, netCents: null, profitCents: 30000 })
  })

  it('daylight-saving: times are read in the declared zone; a skipped time is refused; a repeated time is flagged', () => {
    const t = (et, xt) => ntTradesCsv([{ ...DAY_A[0], et, xt }])
    const before = read(t('3/6/2026 10:00:00 AM', '3/6/2026 10:05:00 AM')).draft.trades[0]
    const after = read(t('3/9/2026 10:00:00 AM', '3/9/2026 10:05:00 AM')).draft.trades[0]
    expect(before.entryMs).toBe(Date.parse('2026-03-06T15:00:00Z'))
    expect(after.entryMs).toBe(Date.parse('2026-03-09T14:00:00Z'))
    const gap = read(t('3/8/2026 2:30:00 AM', '3/8/2026 3:05:00 AM'))
    expect(gap.ok).toBe(false)
    expect(gap.reason).toMatch(/does not exist in America\/New_York/)
    const rep = read(t('11/1/2026 1:30:00 AM', '11/1/2026 1:40:00 AM'))
    expect(rep.ok).toBe(true)
    expect(rep.draft.trades[0].ambiguousTime).toBe(true)
    expect(rep.draft.trades[0].entryMs).toBe(Date.parse('2026-11-01T05:30:00Z')) // the earlier (EDT) one
    expect(rep.warnings.map((w) => w.message).join(' ')).toMatch(/happens twice/)
    // another declared zone moves the instants, never the wall clock as written
    const chi = read(t('3/9/2026 10:00:00 AM', '3/9/2026 10:05:00 AM'), 'America/Chicago').draft.trades[0]
    expect(chi.entryMs).toBe(Date.parse('2026-03-09T15:00:00Z'))
    expect(chi.entryWall).toBe(after.entryWall)
  })

  it('backtest / playback rows are left out; a file of several accounts is refused', () => {
    const r = read(ntTradesCsv([DAY_A[0], { ...DAY_A[2], account: 'Playback101' }]))
    expect(r.draft.trades).toHaveLength(1)
    expect(r.draft.excluded[0].reason).toMatch(/backtest\/playback/)
    const two = read(ntTradesCsv([DAY_A[0], { ...DAY_A[2], account: 'Other1' }]))
    expect(two.ok).toBe(false)
    expect(two.reason).toMatch(/2 NinjaTrader accounts/)
  })
})

describe('the record: built from the trader\'s choices, re-derived from its own file', () => {
  it('the account is the trader-confirmed destination; the file\'s Account is kept as provenance', () => {
    const r = save(ntTradesCsv(DAY_A))
    expect(r.account).toBe('Eval A')
    expect(r.fileAccount).toBe('SimSynthetic1')
    expect(r.id).toMatch(/^rt-[0-9a-f]{12}$/)
    expect(r.timeZone).toBe(NY)
    expect(r.coverage).toMatchObject({ firstEntryWall: '2026-11-02T10:00:00', lastExitWall: '2026-11-02T13:03:00' })
    expect(reportedRecordError(r)).toBeNull()
    expect(buildReportedRecord(read(ntTradesCsv(DAY_A)).draft, { account: 'a|b', fileName: 'x', savedAt: SAVED_AT }).error).toMatch(/choose the account/)
  })
  it('an edited figure, trade, zone, account, id or file is refused', () => {
    const r = save(ntTradesCsv(DAY_A))
    const edit = (f) => { const x = JSON.parse(JSON.stringify(r)); f(x); return reportedRecordError(x) }
    expect(edit((x) => { x.trades[0].profitCents = 1 })).toMatch(/do not match its own file/)
    expect(edit((x) => { x.trades.pop() })).toMatch(/do not match its own file/)
    expect(edit((x) => { x.profitMeaning = 'gross' })).toMatch(/do not match its own file/)
    expect(edit((x) => { x.timeZone = 'America/Chicago' })).toMatch(/do not match its own file/)
    expect(edit((x) => { x.account = 'Eval B' })).toMatch(/id does not match/)
    expect(edit((x) => { x.sourceText = x.sourceText.replace('6004', '6005') })).toMatch(/fingerprint/)
    expect(edit((x) => { x.timeZone = 'Mars/Base' })).toMatch(/time zone is malformed/)
  })
})

describe('duplicates, revisions, overlap and accounts', () => {
  const A = ntTradesCsv(DAY_A)
  it('the identical file again: already saved', () => {
    const a = save(A)
    expect(admitReported([a], save(A))).toMatchObject({ kind: 'duplicate', with: { id: a.id } })
  })
  it('the same trades re-exported (other trade numbers, line endings, row order): already saved', () => {
    const a = save(A)
    const again = ntTradesCsv([...DAY_A].reverse(), { crlf: true, numberFrom: 41 })
    expect(again).not.toBe(A)
    expect(admitReported([a], save(again))).toMatchObject({ kind: 'duplicate' })
  })
  it('a revised report for the same span (a trade changed): conflict, held', () => {
    const a = save(A)
    const revised = ntTradesCsv([DAY_A[0], DAY_A[1], { ...DAY_A[2], xp: '6007' }, DAY_A[3]])
    expect(admitReported([a], save(revised))).toMatchObject({ kind: 'conflict', with: { id: a.id } })
  })
  it('a longer export overlapping a saved one: held, never added twice; once the superseded report is removed it saves', () => {
    const a = save(A)
    const longer = save(ntTradesCsv([...DAY_A, ...DAY_B]))
    const adm = admitReported([a], longer)
    expect(adm.kind).toBe('overlap')
    expect(adm.with.map((x) => x.id)).toEqual([a.id])
    // the stored list never holds both
    expect(reportedTradesError([a, longer])).toMatch(/overlap or repeat/)
    // reconciliation: remove the superseded report, then save
    expect(admitReported([], longer)).toEqual({ kind: 'new' })
    expect(reportedTradesError([longer])).toBeNull()
  })
  it('the next day (no overlap) is new; the same file or the same trades under another account are held', () => {
    const a = save(A)
    expect(admitReported([a], save(ntTradesCsv(DAY_B)))).toEqual({ kind: 'new' })
    expect(admitReported([a], save(A, 'Eval B'))).toMatchObject({ kind: 'other-account', with: { account: 'Eval A' } })
    expect(admitReported([a], save(ntTradesCsv(DAY_A, { crlf: true }), 'Eval B'))).toMatchObject({ kind: 'other-account' })
  })
  it('different accounts with their own files on the same day never interact', () => {
    const a = save(A)
    const b = save(ntTradesCsv(DAY_A.map((t) => ({ ...t, xp: String(Number(t.xp) + 1) })), { account: 'SimSynthetic2' }), 'Eval B')
    expect(admitReported([a], b)).toEqual({ kind: 'new' })
    expect(reportedTradesError([a, b])).toBeNull()
    const sa = reportedStats(reportedTradeList([a, b], { account: 'Eval A' }))
    expect(sa.trades).toBe(4)
    expect(sa.profitCents).toBe(1876 + 2752 + 876 - 624)
    expect(reportedAccounts([a, b])).toEqual(['Eval A', 'Eval B'])
  })
})

describe('analysis computed only from the reported trades', () => {
  it('list filters by account, date and instrument; totals as reported; by instrument', () => {
    const a = save(ntTradesCsv(DAY_A)), b = save(ntTradesCsv(DAY_B))
    const all = reportedTradeList([a, b], { account: 'Eval A' })
    expect(all).toHaveLength(6)
    expect(reportedTradeList([a, b], { account: 'Eval A', from: '2026-11-03' })).toHaveLength(2)
    expect(reportedTradeList([a, b], { account: 'Eval A', to: '2026-11-02' })).toHaveLength(4)
    expect(reportedTradeList([a, b], { account: 'Eval A', instrument: 'NQ' })).toHaveLength(1)
    const s = reportedStats(all)
    expect(s).toMatchObject({ trades: 6, winners: 4, losers: 2, even: 0, profitMeaning: 'net', commissionCents: 620 + 382 })
    expect(s.winShare).toBeCloseTo(4 / 6)
    expect(s.netCents).toBe(s.profitCents)
    expect(s.grossCents).toBe(s.netCents + s.commissionCents + s.feeCents)
    const by = reportedByInstrument(all)
    expect(by.map((x) => [x.instrument, x.trades])).toEqual([['MES', 5], ['NQ', 1]])
  })
  it('reports whose Profit means different things are not added together', () => {
    const a = save(ntTradesCsv(DAY_A)), b = save(ntTradesCsv(DAY_B, { meaning: 'gross' }))
    const s = reportedStats(reportedTradeList([a, b], { account: 'Eval A' }))
    expect(s.profitMeaning).toBe('mixed')
    expect(s.profitCents).toBeNull()
    expect(s.winShare).toBeNull() // L4: a gross winner can be a net loser
    // gross and net exist on every trade (each derived from its own report's figures), so they still add up
    expect(s.grossCents).not.toBeNull()
  })
  it('coverage relationships: reconstructed trades and performance summaries of the same account and span are named, never combined', () => {
    const base = tradovateState()
    const lots = Object.values(base.lots)
    const first = Math.min(...lots.map((l) => l.entryMs)), last = Math.max(...lots.map((l) => l.exitMs))
    const rec = save(ntTradesCsv(DAY_A))
    // the record's span moved onto the reconstructed trades' span (same account): named as also covered
    const shifted = { ...rec, coverage: { ...rec.coverage, firstEntryMs: first, lastExitMs: last } }
    expect(coverageRelations(shifted, base).reconstructed.count).toBe(lots.length)
    expect(coverageRelations({ ...shifted, account: 'Eval Z' }, base).reconstructed).toBeNull()
    const sr = readSummaryForSave(ntSummaryCsv({ sd: '11/2/2026', ed: '11/2/2026', st: '9:30 AM', et: '4:00 PM' }))
    const sum = buildSummaryRecord(sr.draft, { account: 'Eval A', fileName: 's.csv', dateOrder: 'mdy', savedAt: SAVED_AT }).record
    const withSum = setPlatformSummaries(emptyState(), [sum])
    expect(coverageRelations(rec, withSum).summaries.map((s) => s.id)).toEqual([sum.id])
    expect(coverageRelations(save(ntTradesCsv(DAY_B)), withSum).summaries).toEqual([])
  })
})

describe('kept in the trading history: archive version 4, backup and restore, device copy, no trade contamination', () => {
  const A = () => save(ntTradesCsv(DAY_A)), B = () => save(ntTradesCsv(DAY_B), 'Eval B')
  it('histories without reports are written exactly as before (version 1; version 3 with summaries)', () => {
    const s = tradovateState()
    expect(buildArchive(s, meta).schemaVersion).toBe(ARCHIVE_VERSION)
    expect(buildArchive(s, meta).payload.reportedTrades).toBeUndefined()
    const sr = readSummaryForSave(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))
    const withSum = setPlatformSummaries(s, [buildSummaryRecord(sr.draft, { account: 'Eval A', fileName: 's.csv', savedAt: SAVED_AT }).record])
    expect(buildArchive(withSum, meta).schemaVersion).toBe(ARCHIVE_VERSION_SUMMARIES)
    // the same state with an empty list is byte-identical to the state without one
    expect(serializeArchive(buildArchive(setReportedTrades(s, []), meta))).toBe(serializeArchive(buildArchive(s, meta)))
  })
  it('analytics invariance: trips, reconciliation, analytics, manifest counts and gross are identical with and without reports', () => {
    const base = tradovateState()
    const s = setReportedTrades(base, [A(), B()])
    const l0 = deriveLab(base), l1 = deriveLab(s)
    expect(l1.trips).toEqual(l0.trips)
    expect(l1.recon).toEqual(l0.recon)
    expect(l1.analytics).toEqual(l0.analytics)
    expect(Object.keys(l1).sort()).toEqual(Object.keys(l0).sort())
    expect(buildArchive(s, meta).manifest.counts).toEqual(buildArchive(base, meta).manifest.counts)
    expect(buildArchive(s, meta).manifest.grossCents).toBe(buildArchive(base, meta).manifest.grossCents)
    expect(buildArchive(s, meta).manifest.accounts).toEqual(buildArchive(base, meta).manifest.accounts)
  })
  it('save -> backup file -> restore keeps every report exactly (with summaries too); a history of reports only restores', () => {
    const sr = readSummaryForSave(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))
    const sum = buildSummaryRecord(sr.draft, { account: 'Eval A', fileName: 's.csv', savedAt: SAVED_AT }).record
    const s = setPlatformSummaries(setReportedTrades(tradovateState(), [A(), B()]), [sum])
    const arc = buildArchive(s, meta)
    expect(arc.schemaVersion).toBe(ARCHIVE_VERSION_REPORTED_TRADES)
    const back = parseArchive(serializeArchive(arc))
    expect(back.error).toBeUndefined()
    expect(reportedTradesOf(back.restored.state)).toEqual([A(), B()].map(cleanReportedTrades))
    expect(back.restored.state.platformSummaries).toHaveLength(1)
    expect(deriveLab(back.restored.state).trips).toEqual(deriveLab(tradovateState()).trips)
    const only = parseArchive(serializeArchive(buildArchive(setReportedTrades(emptyState(), [A()]), meta)))
    expect(only.error).toBeUndefined()
    expect(reportedTradesOf(only.restored.state)).toHaveLength(1)
    expect(deriveLab(only.restored.state).trips).toEqual([])
  })
  it('device copy (IndexedDB record): the same archive text is checked and restored with its reports', () => {
    const arc = buildArchive(setReportedTrades(tradovateState(), [A()]), meta)
    const text = serializeArchive(arc)
    const r = checkRecord({ storeSchema: STORE_SCHEMA, localRevision: 1, archiveText: text, archiveId: arc.archiveId, payloadSha256: arc.manifest.payloadSha256 })
    expect(r.kind).toBe('ok')
    expect(reportedTradesOf(r.restored.state)).toHaveLength(1)
  })
  it('a tampered backup is refused whole; reports cannot appear in older versions; a version-4 file must hold one', () => {
    const s = setReportedTrades(tradovateState(), [A()])
    const edited = JSON.parse(serializeArchive(buildArchive(s, meta)))
    edited.payload.reportedTrades[0].trades[0].profitCents = 1
    expect(parseArchive(JSON.stringify(edited)).error).toBeTruthy()
    for (const v of [1, 2, 3]) {
      const x = JSON.parse(serializeArchive(buildArchive(s, meta)))
      x.schemaVersion = v
      expect(parseArchive(JSON.stringify(x)).error).toBeTruthy()
    }
    const v3 = JSON.parse(serializeArchive(buildArchive(s, meta)))
    v3.schemaVersion = 3
    expect(parseArchive(JSON.stringify(v3)).error).toMatch(/version-3 history must hold|Trades reports appear in a history saved before/)
    const empty = JSON.parse(serializeArchive(buildArchive(tradovateState(), meta)))
    empty.schemaVersion = 4
    expect(parseArchive(JSON.stringify(empty)).error).toMatch(/version-4 history must hold a saved Trades report, a NinjaTrader Executions import, a replaced report or an identity link/)
  })
  it('rollback: an older reader meets version 4 as "saved by a newer version" (kept, read-only), never a partial restore', () => {
    // An older build's parseArchive reads versions 1-3 and answers any other with "unsupported archive version N"; its
    // device-copy check (checkRecord) turns exactly that wording into "incompatible" (kept untouched, autosave off).
    // Verified against the main 5632af6 reader in docs/cockpit2/NINJATRADER_TRADES_REPORTS.md; here the same path is
    // exercised with a version this build does not read.
    const arc = JSON.parse(serializeArchive(buildArchive(setReportedTrades(tradovateState(), [A()]), meta)))
    expect(arc.schemaVersion).toBe(4)
    expect([1, 2, 3]).not.toContain(arc.schemaVersion)
    arc.schemaVersion = 5
    const text = JSON.stringify(arc)
    expect(parseArchive(text).error).toMatch(/^unsupported archive version 5/)
    expect(checkRecord({ storeSchema: STORE_SCHEMA, localRevision: 1, archiveText: text, archiveId: arc.archiveId, payloadSha256: arc.manifest.payloadSha256 }).kind).toBe('incompatible')
  })
})
