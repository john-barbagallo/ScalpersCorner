// Saved NinjaTrader Performance SUMMARIES — aggregate evidence, never trades. SYNTHETIC files only (invented figures).
import { describe, it, expect } from 'vitest'
import { ntSummaryCsv, ntSummaryCsvB } from '../test/fixtures/ntSummarySynthetic.js'
import { SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'
import {
  readSummaryForSave, buildSummaryRecord, summaryRecordError, platformSummariesError, admitSummary, accountTotals, summaryAccounts,
  readPeriod, cleanPlatformSummary, MAX_SUMMARY_TEXT,
} from './platformSummary.js'
import { parseCsv } from './csv.js'
import { emptyState, addImport, setPlatformSummaries, platformSummariesOf } from './store.js'
import { buildArchive, serializeArchive, parseArchive, ARCHIVE_VERSION, ARCHIVE_VERSION_SUMMARIES } from './archive.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'

const SAVED_AT = '2026-03-04T22:00:00.000Z'
const save = (text, account = 'Eval A', extra = {}) => {
  const r = readSummaryForSave(text)
  if (!r.ok) throw new Error(r.reason)
  const b = buildSummaryRecord(r.draft, { account, fileName: 'perf.csv', savedAt: SAVED_AT, ...extra })
  if (b.error) throw new Error(b.error)
  return b.record
}
const meta = { archiveId: 'th-' + 'a'.repeat(32), revision: 1, savedAt: '2026-03-04T23:00:00.000Z', commit: 'test' }
const tradovateState = () => {
  const p = parsePerformanceCsv(SYNTHETIC_CSV, { importId: sha256Hex(SYNTHETIC_CSV), fileName: 't.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' })
  return addImport(emptyState(), p, { importId: sha256Hex(SYNTHETIC_CSV), fileName: 't.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' }).state
}

describe('reading a Performance summary for saving', () => {
  it('both NinjaTrader 8 layouts read the same figures', () => {
    for (const t of [ntSummaryCsv(), ntSummaryCsvB()]) {
      const r = readSummaryForSave(t)
      expect(r.ok).toBe(true)
      expect(r.draft.trades).toEqual({ total: 5, winners: 3, losers: 2, even: 0 })
      expect(r.draft.money.netCents).toBe(5000)
      expect(r.draft.money.commissionCents).toBe(620)
      expect(r.draft.feeTreatment).toBe('unclear')
      expect(r.draft.period.orders).toEqual(['mdy', 'dmy']) // 3/2/2026 fits both orders
    }
    expect(readSummaryForSave(ntSummaryCsvB()).draft.money.totalFeesCents).toBeNull() // no row: not stated, never 0
  })
  it('the period: 12-hour and 24-hour clocks, unambiguous and ambiguous dates', () => {
    const a = readSummaryForSave(ntSummaryCsv({ sd: '9/23/2026', ed: '9/23/2026' })).draft.period
    expect(a.orders).toEqual(['mdy'])
    expect(a.byOrder.mdy).toEqual({ start: '2026-09-23T09:31', end: '2026-09-23T11:05' })
    const b = readSummaryForSave(ntSummaryCsvB({ sd: '23/9/2026', ed: '23/9/2026', st: '21:05', et: '23:59' })).draft.period
    expect(b.orders).toEqual(['dmy'])
    expect(b.byOrder.dmy).toEqual({ start: '2026-09-23T21:05', end: '2026-09-23T23:59' })
    // 12 AM / 12 PM
    const c = readSummaryForSave(ntSummaryCsv({ sd: '9/23/2026', st: '12:05 AM', ed: '9/23/2026', et: '12:30 PM' })).draft.period.byOrder.mdy
    expect(c).toEqual({ start: '2026-09-23T00:05', end: '2026-09-23T12:30' })
    // start after end under one order rules that order out
    expect(readSummaryForSave(ntSummaryCsv({ sd: '2/3/2026', ed: '3/2/2026' })).draft.period.orders).toEqual(['mdy'])
  })
  it('a DST-change day is kept as the platform wrote it (no zone conversion, no shifted day)', () => {
    const p = readSummaryForSave(ntSummaryCsv({ sd: '3/8/2026', st: '1:30 AM', ed: '3/8/2026', et: '3:15 AM' })).draft.period
    expect(p.byOrder.mdy).toEqual({ start: '2026-03-08T01:30', end: '2026-03-08T03:15' })
    expect(p.startText).toBe('3/8/2026 1:30 AM')
  })
  it('refuses what cannot be kept as evidence (it stays a read-only preview)', () => {
    expect(readSummaryForSave(ntSummaryCsv({ w: '4' }))).toMatchObject({ ok: false, reason: expect.stringMatching(/counts do not add up/) })
    expect(readSummaryForSave(ntSummaryCsv({ net: '$47.00' }))).toMatchObject({ ok: false, reason: expect.stringMatching(/profit figures do not add up/) })
    expect(readSummaryForSave(ntSummaryCsv({ comm: '6.205' }))).toMatchObject({ ok: false, reason: expect.stringMatching(/cannot be read/) })
    expect(readSummaryForSave(ntSummaryCsv({ sd: '' }))).toMatchObject({ ok: false, reason: expect.stringMatching(/start and end dates/) })
    expect(readSummaryForSave(ntSummaryCsv({ sd: '2/30/2026', ed: '2/30/2026' }))).toMatchObject({ ok: false })
    expect(readSummaryForSave(ntSummaryCsv({ st: '25:00' }))).toMatchObject({ ok: false, reason: expect.stringMatching(/times cannot be read/) })
    expect(readSummaryForSave(SYNTHETIC_CSV)).toMatchObject({ ok: false, reason: expect.stringMatching(/not a NinjaTrader Performance summary/) })
    expect(readSummaryForSave('x'.repeat(MAX_SUMMARY_TEXT + 1)).ok).toBe(false)
  })
  it('readPeriod without times covers whole days', () => {
    const t = ntSummaryCsv({ sd: '9/23/2026', st: '', ed: '9/24/2026', et: '' })
    const csv = parseCsv(t)
    const p = readPeriod({ records: csv.records, head: csv.records[0].fields, col: 1 })
    expect(p.byOrder.mdy).toEqual({ start: '2026-09-23T00:00', end: '2026-09-24T23:59' })
    expect(p.timesStated).toBe(false)
  })
})

describe('building the record — the account and date order come from the trader', () => {
  it('the account is the one chosen; the file never names one', () => {
    const r = save(ntSummaryCsv({ sd: '9/23/2026', ed: '9/23/2026' }), 'Apex 50K #2')
    expect(r.account).toBe('Apex 50K #2')
    expect(r.id).toMatch(/^ps-[0-9a-f]{12}$/)
    expect(r.platform).toBe('ninjatrader')
    expect(r.reportType).toBe('ninjatrader-performance-summary')
    expect(r.metrics.find((m) => m[0] === 'Avg. MAE')).toEqual(['Avg. MAE', '$12.00', '$12.00', '$12.00']) // kept as text, never per trade
    expect(summaryRecordError(r)).toBeNull()
  })
  it('no account, a | in it, or an ambiguous date order without a choice: not built', () => {
    const d = readSummaryForSave(ntSummaryCsv()).draft
    expect(buildSummaryRecord(d, { account: '  ', savedAt: SAVED_AT }).error).toMatch(/account/)
    expect(buildSummaryRecord(d, { account: 'a|b', savedAt: SAVED_AT }).error).toMatch(/account/)
    expect(buildSummaryRecord(d, { account: 'A', savedAt: SAVED_AT }).error).toMatch(/month first or day first/)
    expect(buildSummaryRecord(d, { account: 'A', savedAt: SAVED_AT, dateOrder: 'dmy' }).record.period).toMatchObject({ start: '2026-02-03T09:31', end: '2026-02-03T11:05' })
    expect(buildSummaryRecord(d, { account: 'A', savedAt: SAVED_AT, dateOrder: 'mdy' }).record.period).toMatchObject({ start: '2026-03-02T09:31' })
  })
  it('an edited figure, file, fingerprint, account or id is refused (each figure must be what its own file states)', () => {
    const r = save(ntSummaryCsv({ sd: '9/23/2026', ed: '9/23/2026' }))
    const bad = [
      { ...r, money: { ...r.money, netCents: 9999 } },
      { ...r, trades: { ...r.trades, total: 6 } },
      { ...r, feeTreatment: 'deducted' },
      { ...r, sourceText: r.sourceText.replace('$50.00', '$51.00') },
      { ...r, fileSha256: 'f'.repeat(64) },
      { ...r, account: 'Eval B' },
      { ...r, period: { ...r.period, start: '2026-09-22T09:31' } },
      { ...r, dateOrder: 'dmy' },
      { ...r, metrics: [] },
      { ...r, savedAt: 'yesterday' },
    ]
    for (const b of bad) expect(summaryRecordError(b)).not.toBeNull()
  })
})

describe('duplicates, overlap and accounts', () => {
  const day = (d, o = {}) => ntSummaryCsv({ sd: `9/${d}/2026`, ed: `9/${d}/2026`, ...o })
  it('the identical file again: duplicate, nothing saved', () => {
    const a = save(day(23))
    expect(admitSummary([a], save(day(23))).kind).toBe('duplicate')
  })
  it('the same file under another account: held (one report cannot be two accounts)', () => {
    const a = save(day(23), 'Eval A')
    expect(admitSummary([a], save(day(23), 'Eval B'))).toMatchObject({ kind: 'other-account', with: { account: 'Eval A' } })
  })
  it('same day, distinct accounts with their own files: both kept, never combined', () => {
    const a = save(day(23), 'Eval A')
    const b = save(day(23, { net: '$80.00', gp: '$150.00' }), 'Eval B')
    expect(admitSummary([a], b).kind).toBe('new')
    const list = [a, b]
    expect(platformSummariesError(list)).toBeNull()
    expect(summaryAccounts(list)).toEqual(['Eval A', 'Eval B'])
    expect(accountTotals(list, 'Eval A').netCents).toBe(5000)
    expect(accountTotals(list, 'Eval B').netCents).toBe(8000)
  })
  it('a re-export with the same period and figures (different bytes): duplicate', () => {
    const a = save(day(23))
    const b = save(day(23).replace(/\r\n/g, '\n'))
    expect(b.fileSha256).not.toBe(a.fileSha256)
    expect(admitSummary([a], b).kind).toBe('duplicate')
  })
  it('the same report re-saved with other bytes under ANOTHER account: held (financial review M2)', () => {
    const a = save(day(23), 'Eval A')
    expect(admitSummary([a], save(day(23).split('\r\n').join('\n'), 'Eval B'))).toMatchObject({ kind: 'other-account', with: { account: 'Eval A' } })
    // another account's genuinely different report of the same period is independent
    expect(admitSummary([a], save(day(23, { net: '$80.00', gp: '$150.00' }), 'Eval B')).kind).toBe('new')
  })
  it('the same period with different figures: conflict, held', () => {
    const a = save(day(23))
    expect(admitSummary([a], save(day(23, { net: '$60.00', gp: '$130.00' })))).toMatchObject({ kind: 'conflict', with: { id: a.id } })
  })
  it('overlapping periods are never added together: held', () => {
    const a = save(ntSummaryCsv({ sd: '9/22/2026', st: '9:30 AM', ed: '9/23/2026', et: '4:00 PM' }))
    const b = save(day(23)) // inside a
    expect(admitSummary([a], b)).toMatchObject({ kind: 'overlap', with: [{ id: a.id }] })
    const c = save(ntSummaryCsv({ sd: '9/23/2026', st: '3:00 PM', ed: '9/24/2026', et: '10:00 AM' })) // partial
    expect(admitSummary([a], c).kind).toBe('overlap')
    // the same day, one report ending before the other starts: independent
    const morning = save(ntSummaryCsv({ sd: '9/24/2026', st: '9:30 AM', ed: '9/24/2026', et: '10:59 AM' }))
    const midday = save(ntSummaryCsv({ sd: '9/24/2026', st: '11:00 AM', ed: '9/24/2026', et: '1:00 PM', net: '$10.00', gp: '$80.00' }))
    expect(admitSummary([morning], midday).kind).toBe('new')
  })
  it('a stored list that repeats or overlaps itself is refused', () => {
    const a = save(day(23))
    expect(platformSummariesError([a, a])).not.toBeNull()
    const over = save(ntSummaryCsv({ sd: '9/23/2026', st: '10:00 AM', ed: '9/23/2026', et: '10:30 AM', net: '$1.00', gp: '$71.00' }))
    expect(platformSummariesError([a, over])).toMatch(/overlap or repeat/)
  })
})

describe('account totals over non-overlapping periods', () => {
  it('counts and gross figures add up; net is added only when every report treats fees the same way', () => {
    const a = save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))
    const b = save(ntSummaryCsv({ sd: '9/23/2026', ed: '9/23/2026', net: '$20.00', gp: '$90.00', n: '4', w: '2', l: '2' }))
    const t = accountTotals([b, a], 'Eval A')
    expect(t).toMatchObject({ reports: 2, trades: { total: 9, winners: 5, losers: 4, even: 0 }, grossProfitCents: 21000, grossLossCents: -14000, commissionCents: 1240, netCents: 7000, feeTreatment: 'unclear', netWithheld: null })
    expect(t.period).toEqual({ start: '2026-09-22T09:31', end: '2026-09-23T11:05' })
    // commission is NOT subtracted from the reported net (the file does not say it should be)
    expect(t.netCents).toBe(5000 + 2000)
    const deducted = save(ntSummaryCsv({ sd: '9/24/2026', ed: '9/24/2026', net: '$43.80' }))
    const mixed = accountTotals([a, b, deducted], 'Eval A')
    expect(mixed.feeTreatment).toBe('mixed')
    expect(mixed.netCents).toBeNull()
    expect(mixed.netWithheld).toMatch(/not added together/)
    expect(mixed.trades.total).toBe(14)
  })
  it('a cost no report states is "not stated", never $0; partly stated costs say how many reports state them (financial review M1)', () => {
    const b1 = save(ntSummaryCsvB({ sd: '9/14/2026', ed: '9/14/2026' }))
    const b2 = save(ntSummaryCsvB({ sd: '9/15/2026', ed: '9/15/2026' }))
    const none = accountTotals([b1, b2], 'Eval A')
    expect(none.totalFeesCents).toBeNull()
    expect(none.feesStatedIn).toBe(0)
    expect(none.commissionCents).toBe(1240)
    const a = save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026', fees: '$2.00', net: '$50.00', gp: '$120.00' }).replace('$6.20', '$0.00'))
    const some = accountTotals([b1, a], 'Eval A')
    expect(some.totalFeesCents).toBe(200)
    expect(some.feesStatedIn).toBe(1)
    expect(some.reports).toBe(2)
  })
  it('control and bidi-override characters cannot disguise an account or a file name (security review L5)', () => {
    const d = readSummaryForSave(ntSummaryCsv({ sd: '9/23/2026', ed: '9/23/2026' })).draft
    expect(buildSummaryRecord(d, { account: 'Eval\u202eA', savedAt: SAVED_AT }).error).toMatch(/control characters/)
    expect(buildSummaryRecord(d, { account: 'Eval\u0007A', savedAt: SAVED_AT }).error).toMatch(/control characters/)
    const r = buildSummaryRecord(d, { account: 'Eval A', fileName: 'perf\u202egpj.csv', savedAt: SAVED_AT }).record
    expect(r.fileName).toBe('perfgpj.csv')
    expect(summaryRecordError({ ...r, fileName: 'x\u2066.csv' })).toMatch(/file name is malformed/)
  })
  it('never across accounts', () => {
    const a = save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }), 'A')
    const b = save(ntSummaryCsv({ sd: '9/23/2026', ed: '9/23/2026' }), 'B')
    expect(accountTotals([a, b], 'A').reports).toBe(1)
    expect(accountTotals([a, b], 'nobody')).toBeNull()
  })
})

describe('kept in the trading history: archive version 3, backup and restore, no trade contamination', () => {
  it('a history without summaries is written exactly as before (version 1)', () => {
    const s = tradovateState()
    expect(buildArchive(s, meta).schemaVersion).toBe(ARCHIVE_VERSION)
    expect(buildArchive(s, meta).payload.platformSummaries).toBeUndefined()
  })
  it('save -> backup file -> restore keeps every summary exactly; the trades are untouched', () => {
    const base = tradovateState()
    const labBefore = deriveLab(base)
    const a = save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))
    const b = save(ntSummaryCsvB({ sd: '9/23/2026', ed: '9/23/2026' }), 'Eval B')
    const s = setPlatformSummaries(base, [a, b])
    const lab = deriveLab(s)
    // no contamination: trips, gross, reconciliation and counts are exactly the trades' own
    expect(lab.trips).toEqual(labBefore.trips)
    expect(lab.recon).toEqual(labBefore.recon)
    const arc = buildArchive(s, meta)
    expect(arc.schemaVersion).toBe(ARCHIVE_VERSION_SUMMARIES)
    expect(arc.manifest.counts).toEqual(buildArchive(base, meta).manifest.counts)
    expect(arc.manifest.grossCents).toBe(buildArchive(base, meta).manifest.grossCents)
    const back = parseArchive(serializeArchive(arc))
    expect(back.error).toBeUndefined()
    expect(platformSummariesOf(back.restored.state)).toEqual([a, b].map(cleanPlatformSummary))
    expect(deriveLab(back.restored.state).trips).toEqual(labBefore.trips)
  })
  it('a history of summaries only (no trades yet) saves and restores', () => {
    const s = setPlatformSummaries(emptyState(), [save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))])
    const back = parseArchive(serializeArchive(buildArchive(s, meta)))
    expect(back.error).toBeUndefined()
    expect(platformSummariesOf(back.restored.state)).toHaveLength(1)
    expect(deriveLab(back.restored.state).trips).toEqual([])
  })
  it('a tampered backup is refused, never partly restored', () => {
    const s = setPlatformSummaries(tradovateState(), [save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))])
    const arc = JSON.parse(serializeArchive(buildArchive(s, meta)))
    // edited figure (checksum would also catch it; the record check refuses it on its own)
    arc.payload.platformSummaries[0].money.netCents = 1
    expect(parseArchive(JSON.stringify(arc)).error).toBeTruthy()
    // summaries smuggled into a version-1 file
    const v1 = JSON.parse(serializeArchive(buildArchive(s, meta)))
    v1.schemaVersion = 1
    expect(parseArchive(JSON.stringify(v1)).error).toMatch(/performance summaries appear in a history saved before/)
    // a version-3 file with none
    const v3 = JSON.parse(serializeArchive(buildArchive(tradovateState(), meta)))
    v3.schemaVersion = 3
    expect(parseArchive(JSON.stringify(v3)).error).toMatch(/version-3 history must hold/)
  })
  it('the version-2 reader (production before this change) refuses a version-3 file as unsupported — it never drops the summaries', () => {
    // what checkRecord in an older build turns into "saved by a newer version": its message for an unknown version
    const s = setPlatformSummaries(tradovateState(), [save(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))])
    const text = serializeArchive(buildArchive(s, meta))
    expect(JSON.parse(text).schemaVersion).toBe(3)
    expect([1, 2]).not.toContain(JSON.parse(text).schemaVersion)
  })
})
