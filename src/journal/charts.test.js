import { describe, it, expect } from 'vitest'
import {
  chartTrades, cumulativeR, bySessionWindow, maxDrawdownR, roundTripFillIds, isManualR, isBuilding, CHART_MIN_SAMPLE,
} from './charts.js'

// journal-entry factory (graded by default). `ts` drives the ET session-window bucket.
function entry(over = {}) {
  return {
    outcomeRecorded: true,
    outcome: { resultR: 1, pnl: 100 },
    ts: '2026-07-13T14:30:00Z', // 10:30am ET (window A)
    source: 'manual',
    ...over,
  }
}

describe('cumulativeR — running total (the equity curve)', () => {
  it('accumulates in order', () => {
    expect(cumulativeR([{ r: 1 }, { r: -0.5 }, { r: 2 }])).toEqual([1, 0.5, 2.5])
  })
  it('empty and single-point render sanely (no throw, no NaN)', () => {
    expect(cumulativeR([])).toEqual([])
    expect(cumulativeR([{ r: 2.27 }])).toEqual([2.27])
  })
})

describe('maxDrawdownR — largest peak-to-trough drop (against a 0 baseline)', () => {
  it('is 0 for an empty or monotonically-rising curve', () => {
    expect(maxDrawdownR([])).toBe(0)
    expect(maxDrawdownR([1, 2, 3])).toBe(0)
    expect(maxDrawdownR([2])).toBe(0) // single point
  })
  it('measures the deepest drop from a running peak', () => {
    expect(maxDrawdownR([2, 5, 1, 4, 0])).toBe(5) // peak 5 → trough 0
  })
  it('counts a drop below the 0 starting baseline (equity opens flat)', () => {
    expect(maxDrawdownR([-1, -2, -3])).toBe(3) // 0 high-water → -3
  })
})

describe('chartTrades — grading, ordering, and exclusions', () => {
  it('keeps graded finite-R trades and orders them chronologically', () => {
    const rows = chartTrades([
      entry({ ts: '2026-07-13T18:00:00Z', outcome: { resultR: 2 } }),
      entry({ ts: '2026-07-13T14:00:00Z', outcome: { resultR: 1 } }),
    ])
    expect(rows.map((t) => t.r)).toEqual([1, 2]) // sorted by ts ascending
  })
  it('excludes unrecorded outcomes and null-R (calibration hasR parity)', () => {
    const rows = chartTrades([
      entry({ outcomeRecorded: false }),
      entry({ outcome: { resultR: null } }),
      entry({ outcome: { resultR: '' } }),
      entry({ outcome: { resultR: 0 } }), // 0 is a real result — kept
    ])
    expect(rows.map((t) => t.r)).toEqual([0])
  })

  it('EXCLUDES an orphaned single-fill record whose id is inside a round-trip (double-count phantom)', () => {
    const journal = [
      // the paired round-trip carrying fills 7 + 8
      entry({ source: 'tradovate-roundtrip', importedFillIds: [7, 8], importedTripKey: '42:7:8', outcome: { resultR: 1.5 }, roundTrip: { proposedR: 1.5 } }),
      // an orphaned single-fill record for fill 7 — same fill recorded twice; must NOT chart
      entry({ importedFillId: 7, outcome: { resultR: 0 } }),
    ]
    const rows = chartTrades(journal)
    expect(rows).toHaveLength(1)
    expect(rows[0].r).toBe(1.5) // only the round-trip; the orphan is dropped
  })
  it('roundTripFillIds unions importedFillIds across the journal', () => {
    expect([...roundTripFillIds([{ importedFillIds: [1, 2] }, { importedFillIds: [2, 3] }, {}])].sort()).toEqual([1, 2, 3])
  })
})

describe('bySessionWindow — reuses the ET + window config (A/B/C + outside)', () => {
  it('attributes trades to the right window by ET minutes and buckets the rest as outside', () => {
    const rows = bySessionWindow([
      { r: 2, tsMin: 10 * 60 + 30 }, // 10:30 → A (morning 10:00–11:30)
      { r: 1, tsMin: 15 * 60 }, //      15:00 → B (afternoon 14:00–16:00)
      { r: 3, tsMin: 19 * 60 }, //      19:00 → C (evening 18:00–20:00)
      { r: -1, tsMin: 12 * 60 }, //     12:00 → outside
    ])
    const A = rows.find((b) => b.key === 'A'), B = rows.find((b) => b.key === 'B')
    const C = rows.find((b) => b.key === 'C'), out = rows.find((b) => b.key === 'outside')
    expect([A.n, B.n, C.n, out.n]).toEqual([1, 1, 1, 1])
    expect(A.avgR).toBe(2)
    expect(out.avgR).toBe(-1)
  })
  it('empty input yields all-zero buckets (renders sanely, no NaN avg)', () => {
    const rows = bySessionWindow([])
    expect(rows.every((b) => b.n === 0 && b.avgR === null)).toBe(true)
    expect(rows.map((b) => b.key)).toEqual(['A', 'B', 'C', 'outside'])
  })
  it('trades with no time land in outside (never mis-bucketed)', () => {
    const rows = bySessionWindow([{ r: 1, tsMin: null }])
    expect(rows.find((b) => b.key === 'outside').n).toBe(1)
  })
})

describe('manual-vs-inferred R', () => {
  it('EXACT flag wins: outcome.rSource decides regardless of the heuristic', () => {
    // an overridden proposal — heuristic would wrongly say "inferred" (proposedR set); the flag says manual
    expect(isManualR({ source: 'tradovate-roundtrip', roundTrip: { proposedR: 1.5 }, outcome: { rSource: 'manual' } })).toBe(true)
    // a manual-path entry explicitly marked inferred (hypothetical) honors the flag
    expect(isManualR({ source: 'manual', outcome: { rSource: 'inferred' } })).toBe(false)
  })
  it('LEGACY fallback (no flag): round-trip proposedR set → inferred, null → manual; non-round-trip → manual', () => {
    expect(isManualR({ source: 'tradovate-roundtrip', roundTrip: { proposedR: 1.5 } })).toBe(false)
    expect(isManualR({ source: 'tradovate-roundtrip', roundTrip: { proposedR: null } })).toBe(true)
    expect(isManualR({ source: 'manual' })).toBe(true)
  })
})

describe('building threshold — shared with calibration MIN_SAMPLE', () => {
  it(`flags building below ${CHART_MIN_SAMPLE} and not at/above`, () => {
    expect(isBuilding(CHART_MIN_SAMPLE - 1)).toBe(true)
    expect(isBuilding(CHART_MIN_SAMPLE)).toBe(false)
  })
})
