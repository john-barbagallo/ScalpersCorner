// UX safety follow-up B (the reviewer, 2026-10-16): the calibration, chart and Journal display helpers read a stored R / P&L
// under the SAME rule as the journal save (journal/outcome.js optionalNumber): a blank or whitespace-only string, a
// boolean, an array or hex is MISSING — never a legitimate 0 — while a genuine numeric 0 stays 0. SYNTHETIC records.
import { describe, it, expect } from 'vitest'
import { strictNumber, stats, byPlaybookTag, byReadiness } from './calibration.js'
import { chartTrades } from './charts.js'
import { describe as describeEntry, pnlIsImportedNet } from './journalView.js'
import { optionalNumber } from './outcome.js'

const ODD = [null, undefined, '', ' ', '   ', '\t', '\n', ' ', ' ', '﻿', true, false, [], [5], {}, new Date(0), 10n, '0x10', '1,000', 'abc', '٥', NaN, Infinity, -Infinity, '1e400']
const GOOD = [0, -0, 0.0, '0', ' 0 ', '-0', ' -0 ', '1.', '+.5', ' 5 ', '-1.5', '+2', '.5', '1e-3', 42.52, -18.74, '12.50']

describe('one rule for stored numbers', () => {
  it('calibration\'s local strictNumber is exactly the journal\'s optionalNumber (parity)', () => {
    for (const v of [...ODD, ...GOOD]) expect(strictNumber(v)).toBe(optionalNumber(v))
  })
  it('blank / whitespace / boolean / malformed are missing; a genuine 0 is 0', () => {
    for (const v of ODD) expect(strictNumber(v)).toBeNull()
    expect(strictNumber(0)).toBe(0)
    expect(strictNumber('0')).toBe(0)
    expect(strictNumber(' 0 ')).toBe(0)
  })
})

const rec = (outcome, extra = {}) => ({ outcomeRecorded: true, outcome: { ruleAdherence: true, ...outcome }, ts: '2026-10-14T14:30:00.000Z', ...extra })

describe('calibration', () => {
  it('a whitespace-only P&L is left out of the $ expectancy (was $0); a genuine $0 counts', () => {
    const s = stats([rec({ resultR: 1, pnl: 100 }), rec({ resultR: 1, pnl: ' ' }), rec({ resultR: 1, pnl: 0 })])
    expect(s.nUsd).toBe(2)
    expect(s.expectancyUsd).toBe(50) // (100 + 0) / 2 — the blank one is not a $0 trade
  })
  it('a whitespace-only or boolean R is left out of the R stats (was 0R / 1R); a genuine 0R counts', () => {
    const s = stats([rec({ resultR: 2 }), rec({ resultR: ' ' }), rec({ resultR: true }), rec({ resultR: 0 })])
    expect(s.n).toBe(2)
    expect(s.avgR).toBe(1)
  })
  it('the tag table and the readiness buckets follow the same rule', () => {
    const t = byPlaybookTag([rec({ resultR: ' ' }, { setupTag: 'orb' }), rec({ resultR: 1 }, { setupTag: 'orb' })])
    expect(t.find((r) => r.tag === 'orb')).toMatchObject({ jN: 1, n: 1, avgR: 1 })
    const rd = byReadiness([rec({ resultR: ' ', pnl: ' ' }), rec({ resultR: 1, pnl: 10 })])
    expect(rd.find((r) => r.bucket === 'Readiness n/a')).toMatchObject({ n: 1, nUsd: 1, avgR: 1, expectancyUsd: 10 })
  })
  it('with ordinary numbers the results are exactly as before (property)', () => {
    let seed = 11
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (let k = 0; k < 100; k++) {
      const trades = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => rec({ resultR: Math.round((rnd() - 0.5) * 60) / 10, pnl: Math.round((rnd() - 0.5) * 50000) / 100 }))
      const rs = trades.map((t) => t.outcome.resultR), ps = trades.map((t) => t.outcome.pnl)
      const s = stats(trades)
      expect(s.n).toBe(rs.length)
      expect(s.avgR).toBeCloseTo(rs.reduce((a, b) => a + b, 0) / rs.length, 12)
      expect(s.expectancyUsd).toBeCloseTo(ps.reduce((a, b) => a + b, 0) / ps.length, 12)
    }
  })
})

describe('charts', () => {
  it('a whitespace-only or boolean R is not charted; a genuine 0R is', () => {
    const t = chartTrades([rec({ resultR: ' ' }), rec({ resultR: true }), rec({ resultR: 0 }), rec({ resultR: '1.5' })])
    expect(t.map((x) => x.r)).toEqual([0, 1.5])
  })
})

describe('Journal display', () => {
  const trip = (pnl) => ({ source: 'tradovate-roundtrip', outcomeRecorded: true, ts: '2026-10-14T14:30:00.000Z', instrument: 'MESZ6', direction: 'long', roundTrip: { grossPnl: 0, commission: 0 }, outcome: { resultR: null, pnl, ruleAdherence: true, notes: '', tags: [] } })
  it('a whitespace-only P&L is not shown as +$0.00; a genuine $0 is', () => {
    expect(JSON.stringify(describeEntry(trip(' ')))).not.toMatch(/\$0\.00/)
    expect(JSON.stringify(describeEntry(trip(0)))).toMatch(/\$0\.00/)
  })
  it('a whitespace-only P&L cannot be told apart from the imported net (null), a genuine $0 can', () => {
    expect(pnlIsImportedNet(trip(' '))).toBeNull()
    expect(pnlIsImportedNet(trip(0))).toBe(true)
  })
})

describe('the suspect-0R audit (read-only)', () => {
  it('lists a stored manual 0R without a proposed R, but not a whitespace R (that is a missing R, not a 0R)', async () => {
    const { suspectFabricatedZeroR } = await import('./calibration.js')
    const rt = (resultR) => ({ source: 'tradovate-roundtrip', outcomeRecorded: true, roundTrip: { proposedR: null }, outcome: { resultR, rSource: 'manual' } })
    expect(suspectFabricatedZeroR([rt(0), rt('0'), rt(' '), rt(null), rt(true)])).toHaveLength(2)
  })
})
