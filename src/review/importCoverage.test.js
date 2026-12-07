// Coherent import across the four saveable populations (docs/cockpit2/IMPORT_DESTINATIONS.md). SYNTHETIC data only.
//   1. coverage relationships are NAMED (summary, import of reconstructed trades, per account) — never combined
//   2. no total ever adds two populations: Review/Overview totals and the Insights / Dashboard inputs (Journal candidates,
//      execution snapshot, day counts) are identical when a Trades report and a Summary for the same account and dates are
//      added on top of reconstructed trips
//   3. archive v4 holds ONE history with an NT Executions import + a Trades report + a Summary; v1 / v3 histories are
//      still written byte for byte as main 5632af6 wrote them
import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setReportedTrades, setPlatformSummaries, reportedTradesOf, platformSummariesOf } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { parsePerformanceCsv } from './performance.js'
import { buildArchive, serializeArchive, parseArchive, prepareArchive, canonical, ARCHIVE_VERSION, ARCHIVE_VERSION_SUMMARIES, ARCHIVE_VERSION_V4 } from './archive.js'
import { checkRecord, STORE_SCHEMA } from './localHistory.js'
import { readSummaryForSave, buildSummaryRecord, cleanPlatformSummary } from './platformSummary.js'
import { readReportedTrades, buildReportedRecord, cleanReportedTrades, coverageRelations } from './reportedTrades.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot } from './executionSnapshot.js'
import { labDayCounts } from './dayCounts.js'
import { withoutWholeHistoryFigures } from './reportFigures.js'
import { summaryCoverage, importCoverage, reconstructedCoverage } from './importCoverage.js'
import { planImport } from '../import/pipeline.js'
import { detectReport } from '../import/registry.js'
import { ninjatraderExecutions } from '../import/adapters/ninjatraderExecutions.js'
import { tradovatePerformance } from '../import/adapters/tradovatePerformance.js'
import { identitySummary } from '../import/executionIdentity.js'
import { destinationLine, findItLine, FORMAT_DESTINATION, SUMMARY_FORMAT } from '../import/destinations.js'
import { adapters, canSave } from '../import/registry.js'
import { ntTradesCsv, DAY_A, DAY_B } from '../test/fixtures/ntTradesSynthetic.js'
import { ntSummaryCsv } from '../test/fixtures/ntSummarySynthetic.js'
import { ntExecutionsCsv, tradovateCsv } from '../test/fixtures/ntCrossSynthetic.js'
import { SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'

const NY = 'America/New_York'
const SAVED_AT = '2026-11-20T12:00:00.000Z'
const AMETA = { archiveId: 'th-' + 'c'.repeat(32), revision: 1, savedAt: '2026-11-20T13:00:00.000Z', commit: 'test' }

// NinjaTrader Executions on 2026-11-02 (the same day the Trades fixture DAY_A describes): a scale-in long and a short
const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const R = (action, qty, price, time, id, pos) => `MES 12-26,${action},${qty},${price},${time},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
const EXEC = [HEAD,
  R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'x1', '1 L'), R('Buy', 2, 6001, '11/2/2026 10:01:00 AM', 'x2', '3 L'),
  R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'x3', '2 L'), R('Sell', 2, 6004, '11/2/2026 10:05:30 AM', 'x4', '-'),
  R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'x5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'x6', '-'),
].join('\n') + '\n'

function saveExec(state, text, account = 'Eval A', fileName = 'exec.csv') {
  const m = { importId: sha256Hex(text), fileName, accountLabel: account, timeZone: NY }
  const plan = planImport(state, ninjatraderExecutions, text, m)
  expect(plan.kind).toBe('ready')
  return addImport(state, plan.parsed, m).state
}
function saveTradovate(state, account = 'Eval T') {
  const m = { importId: sha256Hex(SYNTHETIC_CSV), fileName: 'tv.csv', accountLabel: account, timeZone: NY }
  return addImport(state, parsePerformanceCsv(SYNTHETIC_CSV, m), m).state
}
const reported = (rows, account = 'Eval A', fileName = 'trades.csv') => {
  const r = readReportedTrades(ntTradesCsv(rows), { timeZone: NY })
  expect(r.ok).toBe(true)
  return buildReportedRecord(r.draft, { account, fileName, savedAt: SAVED_AT }).record
}
const summary = (v, account = 'Eval A', fileName = 'summary.csv') => {
  const r = readSummaryForSave(ntSummaryCsv(v))
  expect(r.ok).toBe(true)
  return buildSummaryRecord(r.draft, { account, fileName, dateOrder: 'mdy', savedAt: SAVED_AT }).record
}
const DAY_SUMMARY = { sd: '11/2/2026', st: '9:30 AM', ed: '11/2/2026', et: '4:00 PM' }

// what the Lab hands Review/Overview and the shell (Insights, Dashboard, Today) — computed exactly as TradeReviewLab does
function outputs(state) {
  const lab = deriveLab(state)
  const view = withoutWholeHistoryFigures(state)
  const jcand = state.imports.length ? journalCandidates(lab, { historyId: 'h1', readOnly: false, lotImports: state.lotImports, imports: state.imports }) : null
  return {
    trips: lab.trips, recon: lab.recon, analytics: lab.analytics, lots: lab.lots,
    jcand, execSnap: executionSnapshot(lab, view, jcand, { summaries: [] }), dayCounts: labDayCounts(lab, jcand, state.external.dayFeesCents),
  }
}

describe('destinations: one plain-English line per format, before and after saving', () => {
  it('every registered adapter and the summary have a destination; only the saveable ones say "Saved as"', () => {
    for (const a of adapters()) {
      const d = FORMAT_DESTINATION[a.id]
      expect(d, a.id).toBeTruthy()
      const line = destinationLine(a.id, 'Eval A')
      if (canSave(a) || a.id === 'ninjatrader-trades-v1') {
        expect(line).toMatch(/^Saved as .* in Eval A/)
        expect(findItLine(a.id)).toMatch(/^Find (them|it) in Review/)
      } else {
        expect(line).toMatch(/^Preview only — nothing is saved: /)
        expect(findItLine(a.id)).toBe('')
      }
    }
    expect(destinationLine(SUMMARY_FORMAT, 'Eval A')).toMatch(/account performance summary .* in Eval A — never counted as trades/)
    expect(findItLine(SUMMARY_FORMAT)).toMatch(/Account performance/)
    expect(destinationLine('ninjatrader-trades-v1', 'Eval A')).toMatch(/never added to your reconstructed trades/)
    expect(destinationLine('ninjatrader-executions-v1', '')).toMatch(/flat-to-flat .* identity provenance\) in this account/)
  })
  it('detection is header-based: a renamed file is detected exactly the same (content decides, never the name)', () => {
    const files = { exec: EXEC, trades: ntTradesCsv(DAY_A), summary: ntSummaryCsv(DAY_SUMMARY), tradovate: SYNTHETIC_CSV }
    // detection takes the text only (no file name parameter exists)
    for (const [k, text] of Object.entries(files)) expect(detectReport(text).kind, k).toBe(k === 'summary' ? 'summary' : 'detected')
    // the same bytes under two unrelated names: the same plan, the same lots
    const p1 = planImport(emptyState(), ninjatraderExecutions, EXEC, { importId: sha256Hex(EXEC), fileName: 'executions.csv', accountLabel: 'A', timeZone: NY })
    const p2 = planImport(emptyState(), ninjatraderExecutions, EXEC, { importId: sha256Hex(EXEC), fileName: 'my-tradovate-report (3).csv', accountLabel: 'A', timeZone: NY })
    expect(p2.kind).toBe(p1.kind)
    expect(p2.parsed.lots.map((l) => l.lotKey)).toEqual(p1.parsed.lots.map((l) => l.lotKey))
    expect(detectReport(SYNTHETIC_CSV).adapter.id).toBe('tradovate-performance-v1')
    expect(detectReport(EXEC).adapter.id).toBe('ninjatrader-executions-v1')
    expect(detectReport(ntTradesCsv(DAY_A)).adapter.id).toBe('ninjatrader-trades-v1')
  })
})

describe('coverage relationships are named, per account and overlapping dates', () => {
  const base = saveExec(emptyState(), EXEC)
  const rep = reported(DAY_A)
  const sum = summary(DAY_SUMMARY)
  const full = setPlatformSummaries(setReportedTrades(base, [rep]), [sum])
  it('an NT Executions import is also covered by the Trades report and the Summary of the same account and day', () => {
    const rel = importCoverage(full, base.imports[0].importId)
    expect(rel.account).toBe('Eval A')
    expect(rel.reported.map((r) => r.id)).toEqual([rep.id])
    expect(rel.summaries.map((s) => s.id)).toEqual([sum.id])
    // before either was saved: nothing to name
    expect(importCoverage(base, base.imports[0].importId)).toEqual({ account: 'Eval A', reported: [], summaries: [] })
  })
  it('a Summary (before saving) names the reconstructed fill pairs and the Trades report; a Trades report names both others', () => {
    const rel = summaryCoverage(sum, setReportedTrades(base, [rep]))
    expect(rel.reconstructed.count).toBe(Object.keys(base.lots).length)
    expect(rel.reconstructed.files).toEqual(['exec.csv'])
    expect(rel.reported.map((r) => r.id)).toEqual([rep.id])
    const back = coverageRelations(rep, full) // workstream B's relation, reused
    expect(back.reconstructed.count).toBe(Object.keys(base.lots).length)
    expect(back.summaries.map((s) => s.id)).toEqual([sum.id])
  })
  it('per account in Review › Overview: the reconstructed trades name both other populations', () => {
    expect(reconstructedCoverage(full)).toEqual([{ account: 'Eval A', lots: Object.keys(base.lots).length, reported: [rep], summaries: [sum] }])
    expect(reconstructedCoverage(base)).toEqual([])
  })
  it('another account, or other dates, never relate', () => {
    const other = setPlatformSummaries(setReportedTrades(base, [reported(DAY_A, 'Eval B')]), [summary(DAY_SUMMARY, 'Eval B')])
    expect(importCoverage(other, base.imports[0].importId)).toEqual({ account: 'Eval A', reported: [], summaries: [] })
    expect(reconstructedCoverage(other)).toEqual([])
    const later = setPlatformSummaries(setReportedTrades(base, [reported(DAY_B)]), [summary({ sd: '11/3/2026', st: '9:30 AM', ed: '11/3/2026', et: '4:00 PM' })])
    expect(reconstructedCoverage(later)).toEqual([])
    expect(summaryCoverage(summary({ sd: '11/3/2026', st: '9:30 AM', ed: '11/3/2026', et: '4:00 PM' }), base).reconstructed).toBeNull()
  })
  it('a summary period ending one minute before the first fill does not relate; one ending on its minute does (both ends included)', () => {
    expect(summaryCoverage(summary({ sd: '11/2/2026', st: '8:00 AM', ed: '11/2/2026', et: '9:59 AM' }), base).reconstructed).toBeNull()
    expect(summaryCoverage(summary({ sd: '11/2/2026', st: '8:00 AM', ed: '11/2/2026', et: '10:00 AM' }), base).reconstructed.count).toBeGreaterThan(0)
  })
})

describe('no total ever adds two populations together', () => {
  it('Review/Overview totals and the Insights / Dashboard inputs are unchanged by a Trades report + a Summary for the same account and dates', () => {
    // reconstructed trips from BOTH reconstructed sources (Tradovate for one account, NT Executions for another)
    const base = saveExec(saveTradovate(emptyState()), EXEC)
    const plus = setPlatformSummaries(setReportedTrades(base, [reported(DAY_A), reported(DAY_A, 'Eval T', 't2.csv')]), [summary(DAY_SUMMARY), summary(DAY_SUMMARY, 'Eval T', 's2.csv')])
    expect(reconstructedCoverage(plus).map((r) => r.account)).toContain('Eval A') // the relationship exists ...
    const a = outputs(base), b = outputs(plus)
    expect(b.trips).toEqual(a.trips) // ... and changes nothing that is counted
    expect(b.recon).toEqual(a.recon)
    expect(b.analytics).toEqual(a.analytics)
    expect(b.lots).toEqual(a.lots)
    expect(b.jcand).toEqual(a.jcand)
    expect(b.execSnap).toEqual(a.execSnap)
    expect(b.dayCounts).toEqual(a.dayCounts)
    expect(a.analytics).toBeTruthy()
    // the reported trades and the summary stay in their own lists, with their own figures
    expect(reportedTradesOf(plus)).toHaveLength(2)
    expect(platformSummariesOf(plus)).toHaveLength(2)
  })
  it('cross-platform duplicates stay held: the same trades from Tradovate after NT Executions are never saved twice', () => {
    const NT = ntExecutionsCsv(), TV = tradovateCsv()
    const s = saveExec(emptyState(), NT, 'X', 'nt.csv')
    const m = { importId: sha256Hex(TV), fileName: 'tv.csv', accountLabel: 'X', timeZone: NY }
    const plan = planImport(s, tradovatePerformance, TV, m)
    expect(plan.kind).toBe('held')
    expect(plan.decision.message).toBeTruthy()
  })
})

describe('archive version 4: one history holding an NT Executions import, a Trades report and a Summary', () => {
  const base = saveExec(saveTradovate(emptyState()), EXEC)
  const rep = reported(DAY_A)
  const sum = summary(DAY_SUMMARY)
  const full = setPlatformSummaries(setReportedTrades(base, [rep]), [sum])
  it('build -> serialize -> parse -> restore keeps all three populations, their counts, checksums and the identity summary', () => {
    const out = prepareArchive(full, AMETA, {})
    expect(out.error).toBeUndefined()
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION_V4)
    expect(out.archive.manifest.payloadSha256).toBe(sha256Hex(canonical(out.archive.payload)))
    expect(out.archive.manifest.fillIdentity).toEqual(identitySummary(full))
    const back = parseArchive(out.text)
    expect(back.error).toBeUndefined()
    const st = back.restored.state
    expect(reportedTradesOf(st)).toEqual([cleanReportedTrades(rep)])
    expect(platformSummariesOf(st)).toEqual([cleanPlatformSummary(sum)])
    expect(st.imports.map((i) => [i.fileName, i.accountLabel, i.added])).toEqual(full.imports.map((i) => [i.fileName, i.accountLabel, i.added]))
    expect(Object.keys(st.lots).sort()).toEqual(Object.keys(full.lots).sort())
    expect(identitySummary(st)).toEqual(identitySummary(full))
    expect(back.restored.manifest.fillIdentity).toEqual(out.archive.manifest.fillIdentity)
    expect(back.restored.manifest.counts).toEqual(out.archive.manifest.counts)
    expect(back.restored.manifest.payloadSha256).toBe(out.archive.manifest.payloadSha256)
    expect(deriveLab(st).trips).toEqual(deriveLab(full).trips)
    // a second save of the restored history is the same file, byte for byte
    expect(serializeArchive(buildArchive(st, AMETA))).toBe(out.text)
    // the relationships survive too
    expect(importCoverage(st, st.imports.find((i) => i.fileName === 'exec.csv').importId).reported).toHaveLength(1)
  })
  it('the device copy (IndexedDB record) checks and restores the same three populations', () => {
    const out = prepareArchive(full, AMETA, {})
    const r = checkRecord({ storeSchema: STORE_SCHEMA, localRevision: 1, archiveText: out.text, archiveId: out.archive.archiveId, payloadSha256: out.archive.manifest.payloadSha256 })
    expect(r.kind).toBe('ok')
    expect(reportedTradesOf(r.restored.state)).toHaveLength(1)
    expect(platformSummariesOf(r.restored.state)).toHaveLength(1)
    expect(identitySummary(r.restored.state)).toEqual(identitySummary(full))
  })
  it('an edited figure in any of the three is refused whole', () => {
    const text = prepareArchive(full, AMETA, {}).text
    for (const edit of [(o) => { o.payload.reportedTrades[0].trades[0].profitCents += 1 }, (o) => { o.payload.platformSummaries[0].money.netCents += 1 }, (o) => { o.manifest.fillIdentity.fills.fingerprint += 1 }]) {
      const o = JSON.parse(text)
      edit(o)
      expect(parseArchive(JSON.stringify(o)).error).toBeTruthy()
    }
  })
  it('v1 (Tradovate only) and v3 (+ a Summary) histories are written byte for byte as main 5632af6 wrote them', () => {
    // pinned 2026-11-20 by running main 5632af6's own buildArchive/serializeArchive on these exact states (extracted tree)
    const m = { importId: sha256Hex(SYNTHETIC_CSV), fileName: 't.csv', accountLabel: 'Eval A', timeZone: NY }
    const s1 = addImport(emptyState(), parsePerformanceCsv(SYNTHETIC_CSV, m), m).state
    const meta = { archiveId: 'th-' + 'b'.repeat(32), revision: 1, savedAt: '2026-11-04T23:00:00.000Z', commit: 'test' }
    const r = readSummaryForSave(ntSummaryCsv({ sd: '9/22/2026', ed: '9/22/2026' }))
    const s3 = setPlatformSummaries(s1, [buildSummaryRecord(r.draft, { account: 'Eval A', fileName: 's.csv', dateOrder: 'mdy', savedAt: '2026-11-04T22:00:00.000Z' }).record])
    const t1 = serializeArchive(buildArchive(s1, meta)), t3 = serializeArchive(buildArchive(s3, meta))
    expect(buildArchive(s1, meta).schemaVersion).toBe(ARCHIVE_VERSION)
    expect(buildArchive(s3, meta).schemaVersion).toBe(ARCHIVE_VERSION_SUMMARIES)
    expect([t1.length, sha256Hex(t1)]).toEqual([6443, '8945345b900cb3481003dedb3b8b2fa7418a4f1e9198e5d7e02051f9e9388072'])
    expect([t3.length, sha256Hex(t3)]).toEqual([10074, 'b08d74e0ec780a66fd05cd82610f5b1df9a635dbb2e010abe2ea56570ae82a65'])
    // empty lists of the newer record types change nothing
    expect(serializeArchive(buildArchive(setReportedTrades(setPlatformSummaries(s1, []), []), meta))).toBe(t1)
  })
})
