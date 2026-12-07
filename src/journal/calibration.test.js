import { describe, it, expect } from 'vitest'
import {
  MIN_SAMPLE,
  UNCATEGORIZED,
  gradedTrades,
  stats,
  byPlaybookTag,
  byReadiness,
  byAdherence,
  calibrationSummary,
} from './calibration.js'

// T4.3 — calibration analytics. Pure tallies over journal docs; INFORMS, never tunes.
// Sample-size honesty is the headline behavior under test: low-N buckets are flagged.

// Minimal journal-doc factory matching the §7 shape the journal actually writes.
function trade({ setupTag, resultR = 1, pnl = 100, ruleAdherence = true, readiness, recorded = true } = {}) {
  return {
    setupTag,
    outcomeRecorded: recorded,
    outcome: { resultR, pnl, ruleAdherence, notes: '', tags: [] },
    inputsSnapshot: readiness ? { readiness } : {},
  }
}

describe('gradedTrades — only recorded outcomes count', () => {
  it('excludes logged-but-no-outcome trades', () => {
    const entries = [trade({ recorded: true }), trade({ recorded: false }), { foo: 'bar' }]
    expect(gradedTrades(entries)).toHaveLength(1)
  })
  it('tolerates empty / undefined input', () => {
    expect(gradedTrades()).toEqual([])
    expect(gradedTrades([])).toEqual([])
  })
})

describe('stats — win-rate / avg-R / expectancy', () => {
  it('computes win-rate, avg-R and $ expectancy', () => {
    const s = stats([
      trade({ resultR: 2, pnl: 200 }),
      trade({ resultR: -1, pnl: -100 }),
      trade({ resultR: 2, pnl: 200 }),
      trade({ resultR: -1, pnl: -100 }),
    ])
    expect(s.n).toBe(4)
    expect(s.wins).toBe(2)
    expect(s.winRate).toBe(0.5)
    expect(s.avgR).toBe(0.5) // (2-1+2-1)/4
    expect(s.expectancyUsd).toBe(50) // (200-100+200-100)/4
  })
  it('avgR equals expectancy in R (mean R per trade)', () => {
    const s = stats([trade({ resultR: 3 }), trade({ resultR: 0 }), trade({ resultR: -1.5 })])
    expect(s.avgR).toBeCloseTo(0.5, 10)
  })
  it('empty bucket is null/zero, not NaN', () => {
    const s = stats([])
    expect(s.n).toBe(0)
    expect(s.winRate).toBeNull()
    expect(s.avgR).toBeNull()
    expect(s.expectancyUsd).toBeNull()
    expect(s.enough).toBe(false)
  })
})

describe('sample-size honesty — the headline rule', () => {
  it(`flags enough=false below MIN_SAMPLE (${MIN_SAMPLE}) and true at/above it`, () => {
    const below = Array.from({ length: MIN_SAMPLE - 1 }, () => trade({ resultR: 1 }))
    const at = Array.from({ length: MIN_SAMPLE }, () => trade({ resultR: 1 }))
    expect(stats(below).enough).toBe(false)
    expect(stats(at).enough).toBe(true)
  })
  it('a tiny lucky streak still reports enough=false (never trustworthy)', () => {
    const s = stats([trade({ resultR: 5 }), trade({ resultR: 5 }), trade({ resultR: 5 })])
    expect(s.winRate).toBe(1)
    expect(s.enough).toBe(false) // 100% off N=3 is NOT an edge
  })
})

describe('byPlaybookTag — free-text buckets: journal (real) + shadow (paper) reps per tag, in R', () => {
  const VALR = 'VAL reject'
  const VWAP = 'vwap reclaim'
  it('buckets journal outcomes by free-text setupTag and merges shadow graded calls', () => {
    const journal = [
      trade({ setupTag: VALR, resultR: 2 }),
      trade({ setupTag: VALR, resultR: 1 }),
      trade({ setupTag: VWAP, resultR: -1, pnl: -50 }), // SC-014 (D1 = A): the P&L decides; the helper's default +$100 would make this a win
      trade({ setupTag: VALR, resultR: 0.5, recorded: false }), // ignored, no outcome
    ]
    const shadow = [{ setupTag: VALR, netR: 3 }, { setupTag: 'discretionary', netR: -0.5 }]
    const rows = byPlaybookTag(journal, shadow)
    const v = rows.find((r) => r.tag === VALR)
    expect(v.jN).toBe(2) // two recorded journal reps
    expect(v.sN).toBe(1) // one shadow rep
    expect(v.n).toBe(3)
    expect(v.avgR).toBeCloseTo((2 + 1 + 3) / 3, 10)
    const w = rows.find((r) => r.tag === VWAP)
    expect(w.n).toBe(1)
    expect(w.winRate).toBe(0)
  })
  it('creates a bucket ONLY for tags actually present (no fixed list)', () => {
    const rows = byPlaybookTag([trade({ setupTag: VALR, resultR: 1 })], [])
    expect(rows.map((r) => r.tag)).toEqual([VALR]) // exactly one bucket
  })
  it('does not split identical distinct tags and keeps distinct ones apart', () => {
    const rows = byPlaybookTag(
      [trade({ setupTag: VALR, resultR: 1 }), trade({ setupTag: VALR, resultR: 1 }), trade({ setupTag: VWAP, resultR: 1 })],
      [],
    )
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.tag === VALR).n).toBe(2)
  })
  it('most-used tag sorts first; uncategorized sinks last', () => {
    const rows = byPlaybookTag(
      [
        trade({ resultR: 1 }), // untagged → uncategorized
        trade({ setupTag: VALR, resultR: 1 }),
        trade({ setupTag: VALR, resultR: 1 }),
      ],
      [],
    )
    expect(rows[0].tag).toBe(VALR)
    expect(rows[rows.length - 1].tag).toBe(UNCATEGORIZED)
  })
})

describe('empty-tag handling — grouped as uncategorized, never dropped', () => {
  it('an untagged graded trade lands in the uncategorized bucket', () => {
    const rows = byPlaybookTag([trade({ resultR: 2 })], []) // setupTag undefined
    const u = rows.find((r) => r.tag === UNCATEGORIZED)
    expect(u.n).toBe(1)
    expect(u.avgR).toBe(2)
  })
  it("a blank-string tag also groups as uncategorized (not its own '' bucket)", () => {
    const rows = byPlaybookTag([trade({ setupTag: '   ', resultR: 1 })], [])
    expect(rows.map((r) => r.tag)).toEqual([UNCATEGORIZED])
  })
})

describe('byReadiness — split via the FROZEN readiness gate (worst-of floor)', () => {
  // config floors (v0.4): focus/sleep floor & stress ceiling. Use clearly-OK vs
  // clearly-low values so the test is robust to the exact floor numbers.
  const okReadiness = { focus: 9, stress: 1, sleep: 9 } // passes worst-of
  const lowReadiness = { focus: 1, stress: 9, sleep: 1 } // fails worst-of
  it('routes trades by the gate verdict on their snapshot', () => {
    const rows = byReadiness([
      trade({ resultR: 2, readiness: okReadiness }),
      trade({ resultR: 1, readiness: okReadiness }),
      trade({ resultR: -1, readiness: lowReadiness }),
    ])
    const ok = rows.find((r) => r.bucket === 'Readiness OK')
    const low = rows.find((r) => r.bucket === 'Readiness low')
    expect(ok.n).toBe(2)
    expect(ok.avgR).toBe(1.5)
    expect(low.n).toBe(1)
    expect(low.avgR).toBe(-1)
  })
  it('docs without a readiness snapshot fall into an n/a row, not OK/low', () => {
    const rows = byReadiness([trade({ resultR: 1 })]) // no readiness
    const na = rows.find((r) => r.bucket === 'Readiness n/a')
    expect(na?.n).toBe(1)
  })
})

describe('byAdherence — did following the rules pay?', () => {
  it('splits followed vs broke', () => {
    const rows = byAdherence([
      trade({ resultR: 2, ruleAdherence: true }),
      trade({ resultR: -1, ruleAdherence: false }),
      trade({ resultR: -2, ruleAdherence: false }),
    ])
    expect(rows.find((r) => r.bucket === 'Followed rules').n).toBe(1)
    expect(rows.find((r) => r.bucket === 'Broke rules').n).toBe(2)
    expect(rows.find((r) => r.bucket === 'Broke rules').avgR).toBe(-1.5)
  })
})

describe('calibrationSummary — totals + honesty fields', () => {
  it('reports logged / graded / pending and the min-sample threshold', () => {
    const summary = calibrationSummary([
      trade({ recorded: true }),
      trade({ recorded: true }),
      trade({ recorded: false }), // pending
    ])
    expect(summary.totalLogged).toBe(3)
    expect(summary.totalGraded).toBe(2)
    expect(summary.pending).toBe(1)
    expect(summary.minSample).toBe(MIN_SAMPLE)
    // two untagged graded trades collapse into a single uncategorized bucket
    expect(summary.byPlaybookTag).toHaveLength(1)
    expect(summary.byPlaybookTag[0].tag).toBe(UNCATEGORIZED)
  })
})

describe('confirm-gate — nothing enters per-tag stats until confirmed (recorded outcome)', () => {
  const TAG = 'VAL reject'
  it('unconfirmed (outcomeRecorded=false) is never counted — no bucket is created', () => {
    const rows = byPlaybookTag([trade({ setupTag: TAG, resultR: 2, recorded: false })], [])
    expect(rows).toHaveLength(0)
  })
  it('a confirmed round-trip with a null R (no stop) logs but is excluded from R stats', () => {
    const rows = byPlaybookTag([
      trade({ setupTag: TAG, resultR: null }), // pnl logged, R blank -> excluded from R stats
      trade({ setupTag: TAG, resultR: 1.5 }), // confirmed R -> counted
    ], [])
    const t = rows.find((r) => r.tag === TAG)
    expect(t.n).toBe(1) // only the finite-R rep counts
    expect(t.avgR).toBe(1.5)
  })
})
