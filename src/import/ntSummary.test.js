// NinjaTrader Performance SUMMARY: recognised and explained, never read as trades. SYNTHETIC files only.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { isNinjaTraderSummary, readNinjaTraderSummary, feeTreatment, SUMMARY_REPORT_ID } from './ntSummary.js'
import { detectReport, adapters } from './registry.js'
import { resolveAdapter, planImport } from './pipeline.js'
import { parseCsv } from '../review/csv.js'
import { ntSummaryCsv } from '../test/fixtures/ntSummarySynthetic.js'
import { SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'

const fx = (n) => fs.readFileSync(path.resolve('src/import/fixtures', n), 'utf8')
const EMPTY_STATE = { imports: [], lots: {} }
const meta = { importId: 'x', fileName: 'f.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' }

describe('NinjaTrader Performance summary — detection', () => {
  it('is recognised as a summary, whichever platform the trader chose', () => {
    const t = ntSummaryCsv()
    expect(isNinjaTraderSummary(parseCsv(t).records)).toBe(true)
    const d = detectReport(t)
    expect(d.kind).toBe('summary')
    expect(d.summary.reportId).toBe(SUMMARY_REPORT_ID)
    for (const a of adapters()) expect(resolveAdapter(t, a.id).kind).toBe('summary')
  })
  it('LF-only, BOM and quoted thousands still read as a summary', () => {
    const t = '﻿' + ntSummaryCsv({ gp: '$1,250.00', net: '$1,180.00' }).replace(/\r\n/g, '\n')
    expect(detectReport(t).kind).toBe('summary')
    expect(readNinjaTraderSummary(t).money.grossProfitCents).toBe(125000)
  })
  it('trade exports are detected exactly as before (never mistaken for a summary)', () => {
    expect(detectReport(SYNTHETIC_CSV)).toMatchObject({ kind: 'detected', adapter: { id: 'tradovate-performance-v1' } })
    expect(detectReport(fx('ninjatrader-executions.synthetic.csv'))).toMatchObject({ kind: 'detected', adapter: { id: 'ninjatrader-executions-v1' } })
    expect(detectReport(fx('ninjatrader-trades.synthetic.csv'))).toMatchObject({ kind: 'detected', adapter: { id: 'ninjatrader-trades-v1' } })
  })
  it('a "Performance" header without the statistics rows is not called a summary', () => {
    const t = 'Performance,All trades,Long trades,Short trades,\r\nTotal net profit,$1.00,$1.00,$0.00,\r\nGross profit,$1.00,$1.00,$0.00,\r\n'
    expect(detectReport(t).kind).toBe('unknown')
    expect(readNinjaTraderSummary(t)).toBeNull()
  })
  it('no adapter can turn a summary into trades or a saveable plan, even with the save gate forced open', () => {
    const t = ntSummaryCsv()
    for (const a of adapters()) {
      const plan = planImport(EMPTY_STATE, a, t, meta, { saveAllowed: () => true })
      expect(plan.kind).toBe('rejected')
      expect(plan.parsed.lots || []).toEqual([])
    }
  })
})

describe('NinjaTrader Performance summary — aggregate read (read only)', () => {
  it('reads the All trades totals and the trade counts', () => {
    const s = readNinjaTraderSummary(ntSummaryCsv())
    expect(s.money).toEqual({ netCents: 5000, grossProfitCents: 12000, grossLossCents: -7000, commissionCents: 620, totalFeesCents: 0 })
    expect(s.trades).toEqual({ total: 5, winners: 3, losers: 2, even: 0, consistent: true })
    expect(s.period).toEqual({ start: '3/2/2026 9:31 AM', end: '3/2/2026 11:05 AM' })
    expect(s.columns).toEqual(['All trades', 'Long trades', 'Short trades'])
  })
  it('counts that do not add up are flagged, never repaired', () => {
    expect(readNinjaTraderSummary(ntSummaryCsv({ w: '4' })).trades.consistent).toBe(false)
  })
  it("fee treatment is the file's own arithmetic — an unclear file is called unclear", () => {
    // net = gross profit + gross loss while a commission is listed: unclear (the file does not say)
    expect(readNinjaTraderSummary(ntSummaryCsv()).feeTreatment).toBe('unclear')
    // net = gross − commission − fees: deducted
    expect(readNinjaTraderSummary(ntSummaryCsv({ net: '$43.80' })).feeTreatment).toBe('deducted')
    expect(readNinjaTraderSummary(ntSummaryCsv({ net: '$41.80', fees: '$2.00' })).feeTreatment).toBe('deducted')
    // nothing listed
    expect(readNinjaTraderSummary(ntSummaryCsv({ comm: '$0.00' })).feeTreatment).toBe('none-listed')
    // adds up neither way
    expect(readNinjaTraderSummary(ntSummaryCsv({ net: '$47.00' })).feeTreatment).toBe('inconsistent')
    // a needed figure unreadable
    expect(readNinjaTraderSummary(ntSummaryCsv({ net: 'n/a' })).feeTreatment).toBe('unreadable')
  })
  it('a Commission or Total Fees row that cannot be read is unreadable, never "no fee listed" (financial review M1)', () => {
    expect(readNinjaTraderSummary(ntSummaryCsv({ comm: '6.205' })).feeTreatment).toBe('unreadable')
    expect(readNinjaTraderSummary(ntSummaryCsv({ comm: '$0.00', fees: 'EUR 1' })).feeTreatment).toBe('unreadable')
  })
  it('the period is read from the All trades column', () => {
    const t = ntSummaryCsv().replace('Performance,All trades,Long trades,Short trades,', 'Performance,Long trades,All trades,Short trades,')
      .replace(/^(Start date|Start time|End date|End time),([^,]*),,,/gm, '$1,,$2,,')
    expect(readNinjaTraderSummary(t).period).toEqual({ start: '3/2/2026 9:31 AM', end: '3/2/2026 11:05 AM' })
  })
  it('feeTreatment edge cases', () => {
    expect(feeTreatment({ netCents: 100, grossProfitCents: 100, grossLossCents: 0, commissionCents: null, totalFeesCents: null })).toBe('none-listed')
    expect(feeTreatment({ netCents: 90, grossProfitCents: 100, grossLossCents: 0, commissionCents: 0, totalFeesCents: 0 })).toBe('inconsistent')
  })
})
