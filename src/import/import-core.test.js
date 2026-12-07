// V2.3 import core: canonical records, Tradovate as the regression baseline, detection, cross-source holds.
// SYNTHETIC data only (the Tradovate fixture is the existing synthetic Performance file).
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { parsePerformanceCsv } from '../review/performance.js'
import { addImport, emptyState } from '../review/store.js'
import { buildTrades } from '../review/reconstruct.js'
import { EVIDENCE, PNL_MEANING, ADAPTER_STATUS, validateCanonical, reconcileRecord, rowFingerprint, SUPPORTED_METRICS } from './canonical.js'
import { tradovatePerformance } from './adapters/tradovatePerformance.js'
import { detectReport, registerAdapter, canSave, adapterById } from './registry.js'
import { crossSourceOverlaps, crossSourceDecision } from './crossSource.js'

const CSV = fs.readFileSync(path.resolve('src/test/fixtures/review/synthetic-performance.csv'), 'utf8')
const META = { importId: 'imp-1', fileName: 'perf.csv', accountLabel: 'Synthetic 50K', timeZone: 'America/New_York' }

describe('Tradovate Performance adapter = the regression baseline', () => {
  it('lots, errors, warnings and row count are byte-identical to the existing parser', () => {
    const base = parsePerformanceCsv(CSV, META)
    const viaAdapter = tradovatePerformance.parse(CSV, META)
    expect(base.ok).toBe(true)
    expect(JSON.stringify({ ...viaAdapter, records: undefined })).toBe(JSON.stringify({ ...base, records: undefined }))
  })
  it('the store and reconstruction give the same figures from the adapter output', () => {
    const a = addImport(emptyState(), parsePerformanceCsv(CSV, META), META).state
    const b = addImport(emptyState(), tradovatePerformance.parse(CSV, META), META).state
    expect(JSON.stringify(buildTrades(Object.values(b.lots)))).toBe(JSON.stringify(buildTrades(Object.values(a.lots))))
    expect(b.imports[0].variantId).toBe('tradovate-performance-v1') // the id saved histories already carry
  })
  it('every canonical record validates, keeps its provenance and reconciles gross exactly', () => {
    const r = tradovatePerformance.parse(CSV, META)
    expect(r.records).toHaveLength(r.lots.length)
    for (const rec of r.records) {
      expect(validateCanonical(rec)).toEqual([])
      expect(rec.source).toMatchObject({ platform: 'tradovate', reportType: 'performance', adapterId: 'tradovate-performance-v1', adapterStatus: 'validated', importId: 'imp-1', fileName: 'perf.csv' })
      expect(rec.source.rowText).toMatch(/^M?ES[HMUZ]\d/)
      expect(rec.source.rowFingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect(rec.nativeIds.buyFillId).toMatch(/^\d+$/)
      expect(rec.evidence).toBe(EVIDENCE.EXECUTION_PAIRED)
      expect(rec.reported.pnlMeaning).toBe(PNL_MEANING.GROSS)
      expect(rec.reported.feeCents).toBeNull() // the report has no fee column: never invented
      expect(rec.timeZone).toEqual({ zone: 'America/New_York', source: 'user-declared' })
      expect(reconcileRecord(rec)).toEqual({ kind: 'gross-match' })
    }
  })
  it('a row fingerprints the same in two overlapping exports (line number and file name do not count)', () => {
    const [head, ...rows] = CSV.trim().split(/\r?\n/)
    const a = tradovatePerformance.parse([head, ...rows].join('\n'), META).records
    const b = tradovatePerformance.parse([head, ...rows.slice(3), rows[0]].join('\n'), { ...META, importId: 'imp-2', fileName: 'other.csv' }).records
    const fp = (rs) => new Set(rs.map((r) => r.source.rowFingerprint))
    expect(fp(b)).toEqual(fp(a.filter((r) => fp(b).has(r.source.rowFingerprint))))
    expect(rowFingerprint('tradovate', 'performance', [' a ', 'b'])).toBe(rowFingerprint('tradovate', 'performance', ['a', 'b']))
    expect(rowFingerprint('tradovate', 'performance', ['a'])).not.toBe(rowFingerprint('ninjatrader', 'performance', ['a']))
  })
})

describe('canonical money: meanings are never mixed', () => {
  const rec = (meaning, pnl, fee = null) => ({ reported: { pnlCents: pnl, pnlMeaning: meaning, feeCents: fee }, computedGrossCents: 10000 })
  it('gross must equal the computed gross; net implies fees (never subtracted again); unknown is shown, not computed', () => {
    expect(reconcileRecord(rec('gross', 10000))).toEqual({ kind: 'gross-match' })
    expect(reconcileRecord(rec('gross', 9000))).toMatchObject({ kind: 'gross-mismatch' })
    expect(reconcileRecord(rec('net', 9500))).toEqual({ kind: 'net', impliedFeeCents: 500 })
    expect(reconcileRecord(rec('net', 9500, 500))).toEqual({ kind: 'net', impliedFeeCents: 500 })
    expect(reconcileRecord(rec('net', 9500, 400))).toEqual({ kind: 'net-fee-mismatch', impliedFeeCents: 500, reportedFeeCents: 400 })
    expect(reconcileRecord(rec('unknown', 9500))).toMatchObject({ kind: 'unknown-meaning' })
    expect(reconcileRecord(rec('gross', null))).toEqual({ kind: 'no-reported-pnl' })
  })
  it('a source-reported trade supports P&L only: sequencing, flat checks and giveback are withheld', () => {
    expect(SUPPORTED_METRICS[EVIDENCE.SOURCE_TRADE]).toEqual({ pnl: true, sequencing: false, flatChecks: false, giveback: false })
    expect(SUPPORTED_METRICS[EVIDENCE.EXECUTION_PAIRED]).toEqual({ pnl: true, sequencing: true, flatChecks: true, giveback: true })
  })
  it('validation refuses a record without a stated P&L meaning, account, zone or evidence', () => {
    const ok = tradovatePerformance.parse(CSV, META).records[0]
    expect(validateCanonical({ ...ok, reported: { ...ok.reported, pnlMeaning: undefined } })).toContain('the meaning of the reported P&L must be stated (gross, net or unknown)')
    expect(validateCanonical({ ...ok, account: { label: ' ' } })).toContain('missing account')
    expect(validateCanonical({ ...ok, timeZone: { zone: null } })).toContain('time-zone interpretation missing')
    expect(validateCanonical({ ...ok, exitMs: ok.entryMs - 1 })).toContain('exit is before entry')
  })
})

describe('detection reads the header only', () => {
  it('the Tradovate Performance header is detected (column order does not matter)', () => {
    const d = detectReport(CSV)
    expect(d.kind).toBe('detected')
    expect(d.adapter.id).toBe('tradovate-performance-v1')
    const [h, ...rows] = CSV.split('\n')
    const cols = h.split(','); const rev = [...cols].reverse()
    const reorder = (line) => { const f = line.split(','); return rev.map((c) => f[cols.indexOf(c)]).join(',') }
    expect(detectReport([rev.join(','), reorder(rows[0])].join('\n')).adapter.id).toBe('tradovate-performance-v1')
  })
  it('an unknown header is unknown — a platform is named only when most of its columns are there', () => {
    expect(detectReport('Date,Symbol,Qty,Price\n1,2,3,4')).toMatchObject({ kind: 'unknown', closest: null })
    const near = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp\n'
    expect(detectReport(near)).toMatchObject({ kind: 'unknown', closest: { missing: ['duration'] } })
  })
  it('unreadable files and repeated columns are refused before any adapter runs', () => {
    expect(detectReport('')).toMatchObject({ kind: 'unreadable' })
    expect(detectReport('a,a\n1,2')).toMatchObject({ kind: 'unreadable', message: 'the header repeats the column "a"' })
    expect(detectReport('a,"b\n1')).toMatchObject({ kind: 'unreadable' })
  })
  it('two adapters that both match = ambiguous (the user chooses); sample-required adapters can never save', () => {
    const fake = { ...tradovatePerformance, id: 'test-twin', platform: 'test', status: ADAPTER_STATUS.SAMPLE_REQUIRED }
    const off = registerAdapter(fake)
    try {
      const d = detectReport(CSV)
      expect(d.kind).toBe('ambiguous')
      expect(d.candidates.map((a) => a.id).sort()).toEqual(['test-twin', 'tradovate-performance-v1'])
      expect(canSave(adapterById('test-twin'))).toBe(false)
      expect(canSave(adapterById('tradovate-performance-v1'))).toBe(true)
      expect(() => registerAdapter(fake)).toThrow(/already registered/)
    } finally { off() }
    expect(detectReport(CSV).kind).toBe('detected')
  })
})

describe('the same activity from two sources is held, never counted twice', () => {
  const T = Date.UTC(2026, 2, 3, 15, 20)
  const act = (adapterId, o = {}) => ({ adapterId, platform: adapterId.split('-')[0], accountLabel: 'A', root: 'ES', direction: 'long', qty: 1, entryMs: T, exitMs: T + 600_000, entryPrice: 5000, exitPrice: 5002, ...o })
  it('an identical trade from another platform -> held', () => {
    const r = crossSourceOverlaps([act('tradovate-performance-v1')], [act('ninjatrader-trades')])
    expect(r.matches).toHaveLength(1)
    const d = crossSourceDecision(r)
    expect(d.hold).toBe(true)
    expect(d.message).toMatch(/counted twice/)
  })
  it('the same trades read in another time zone (whole-hour shift) -> held, and the shift is named', () => {
    const r = crossSourceOverlaps([act('tradovate-performance-v1')], [act('ninjatrader-trades', { entryMs: T + 3_600_000, exitMs: T + 4_200_000 })])
    expect(r.matches[0]).toMatchObject({ kind: 'zone-shift', hours: 1 })
    expect(crossSourceDecision(r).message).toMatch(/shifted by 1 h/)
  })
  it('a different report over the same account, instrument and period (no twin) -> held: nothing proves they differ', () => {
    const r = crossSourceOverlaps([act('tradovate-performance-v1')], [act('ninjatrader-executions', { entryPrice: 5001, entryMs: T + 60_000, exitMs: T + 120_000 })])
    expect(r.matches).toHaveLength(0)
    expect(r.windows).toHaveLength(1)
    expect(crossSourceDecision(r).hold).toBe(true)
  })
  it('re-importing the same source is NOT a cross-source case (the store dedupes it by id); other accounts and periods pass', () => {
    expect(crossSourceDecision(crossSourceOverlaps([act('tradovate-performance-v1')], [act('tradovate-performance-v1')])).hold).toBe(false)
    expect(crossSourceDecision(crossSourceOverlaps([act('tradovate-performance-v1')], [act('ninjatrader-trades', { accountLabel: 'B', entryPrice: 5001 })])).hold).toBe(false)
    expect(crossSourceDecision(crossSourceOverlaps([act('tradovate-performance-v1')], [act('ninjatrader-trades', { entryMs: T + 86_400_000 * 3, exitMs: T + 86_400_000 * 3 + 60_000, entryPrice: 5001 })])).hold).toBe(false)
  })
})

describe('history backup / restore across report types', () => {
  it('a Tradovate history round-trips exactly; one naming another report type is refused, never re-read as Tradovate', async () => {
    const { prepareArchive, parseArchive } = await import('../review/archive.js')
    const { importText } = await import('../test/fixtures/review/fixtures.js')
    const AMETA = { archiveId: 'th-' + 'b'.repeat(32), revision: 1, savedAt: '2026-11-08T00:00:00.000Z', commit: 'test' }
    const s = importText(emptyState(), CSV, { fileName: 'perf.csv' }).state
    const ok = prepareArchive(s, AMETA, {})
    expect(ok.error).toBeUndefined()
    const back = parseArchive(ok.text)
    expect(back.error).toBeUndefined()
    expect(Object.keys(back.restored.state.lots).sort()).toEqual(Object.keys(s.lots).sort())
    const foreign = { ...s, imports: s.imports.map((i) => ({ ...i, variantId: 'ninjatrader-trades-v1' })) }
    const f = prepareArchive(foreign, AMETA, {})
    const p = f.error ? { error: f.error } : parseArchive(f.text)
    expect(p.error).toMatch(/"ninjatrader-trades-v1" report without its source file/)
  })
})
