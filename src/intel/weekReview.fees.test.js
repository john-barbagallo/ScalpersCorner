// Weekly Trading Review V1 — Gate 1 pre-check: fee coverage for the selected week. SYNTHETIC Tradovate CSVs only.
// A known net exists ONLY when every trading day of the week has a fee source that covers exactly this account's trades
// of that day, and the fee view describes exactly the trades the week's gross describes. Incomplete, mismatched or crossing
// coverage gives no net; fees typed for days outside the week change nothing.
import { describe, it, expect } from 'vitest'
import { csvOf } from '../test/fixtures/v24Synthetic.js'
import { snapshotOf } from '../test/fixtures/execSnap.js'
import { statusIndex } from '../execution/evidence.js'
import { weekReview, weekNet } from './weekReview.js'

const W = '2026-11-02' // Mon Nov 2 – Sun Nov 8
const day = (d) => [
  { day: d, atMin: 580, hold: 2, dir: 'long', pts: 1 },
  { day: d, atMin: 600, hold: 2, dir: 'long', pts: -1 },
  { day: d, atMin: 660, hold: 2, dir: 'long', pts: 0.5 },
]
const bracket = (d) => ({ day: d, atMin: 580, hold: 2, dir: 'long', pts: 1 })
// account A: trades on Tue Nov 3 and Wed Nov 4 inside the week; brackets outside it (Oct 30, Nov 10)
const A_CSV = csvOf([bracket('2026-10-30'), ...day('2026-11-03'), ...day('2026-11-04'), bracket('2026-11-10')], 791000000000)
// account B: trades on Tue Nov 3 too (a fee typed for that DATE would cover both accounts)
const B_CSV = csvOf([bracket('2026-10-30'), ...day('2026-11-03'), bracket('2026-11-10')], 792000000000)
// a trade entered Sunday Nov 1 17:50 ET (trading day Nov 1, previous week) and closed 18:10 ET (trading day Nov 2)
const CROSS_CSV = csvOf([bracket('2026-10-30'), { day: '2026-11-01', atMin: 17 * 60 + 50, hold: 20, dir: 'long', pts: 2 }, ...day('2026-11-03'), ...day('2026-11-04'), bracket('2026-11-10')], 793000000000)

function week(files, dayFees) {
  const { state, lab, snap } = snapshotOf(files, { flat: true, dayFees })
  return weekReview({ lab, state, index: statusIndex(snap), account: 'Sim Eval A', week: W })
}
const A = [[A_CSV, 'a.csv', 'Sim Eval A']]

describe('week net — complete matching coverage gives the user-supplied net', () => {
  it('a fee typed for every trading day of the week, covering only this account: Net P&L = gross − those fees', () => {
    const w = week(A, { '2026-11-03': 412, '2026-11-04': 388 })
    expect(w.results.days).toBe(2)
    expect(w.fees.state).toBe('actual')
    expect(w.fees.sameTrades).toBe(true)
    expect(w.fees.feesCents).toBe(800)
    expect(w.fees.netCents).toBe(w.results.grossCents - 800)
    expect(w.fees.estimatedNetCents).toBeNull()
    expect(w.fees.labels.net).toBe('Net P&L')
  })

  it('extra fees typed for traded days OUTSIDE the week change nothing', () => {
    const exact = week(A, { '2026-11-03': 412, '2026-11-04': 388 })
    const extra = week(A, { '2026-10-30': 999, '2026-11-03': 412, '2026-11-04': 388, '2026-11-10': 777 })
    expect(extra.fees.state).toBe('actual')
    expect(extra.fees.netCents).toBe(exact.fees.netCents)
    expect(extra.fees.feesCents).toBe(800)
  })

  it('a fee typed for a date with no trades at all: the history does not reconcile, so the whole week is withheld (never a figure)', () => {
    const w = week(A, { '2026-11-03': 412, '2026-11-04': 388, '2026-11-20': 555 })
    expect(w.withheld).toBe(true)
    expect(w.fees).toBeUndefined()
    expect(w.reason).toMatch(/Reconciliation/)
  })
})

describe('week net — incomplete, mismatched or crossing coverage gives NO net', () => {
  it('incomplete: one trading day of the week has no fee source -> unknown, no net (gross only)', () => {
    const w = week(A, { '2026-11-03': 412 })
    expect(w.fees.state).toBe('unknown')
    expect(w.fees.netCents).toBeNull()
    expect(w.fees.estimatedNetCents).toBeNull()
    expect(w.conclusions.uncertain.some((u) => u.key === 'fees' && /no net figure — gross only/.test(u.text))).toBe(true)
  })

  it('no fee source at all -> unknown, no net', () => {
    const w = week(A, {})
    expect(w.fees.state).toBe('unknown')
    expect(w.fees.netCents).toBeNull()
  })

  it('mismatched: a fee typed for a date that also holds another account’s trades is not used -> no net', () => {
    const w = week([...A, [B_CSV, 'b.csv', 'Sim Eval B']], { '2026-11-03': 412, '2026-11-04': 388 })
    expect(w.fees.state).not.toBe('actual')
    expect(w.fees.netCents).toBeNull()
    expect(w.fees.estimatedNetCents).toBeNull()
    expect(w.fees.limitations.some((t) => /also covers trades outside this view/.test(t))).toBe(true)
  })

  it('crossing: a trade with fills outside the week makes its day’s typed fee unusable -> no net, even with every day typed', () => {
    const w = week([[CROSS_CSV, 'x.csv', 'Sim Eval A']], { '2026-11-02': 300, '2026-11-03': 412, '2026-11-04': 388 })
    expect(w.results.carriedIn).toHaveLength(1)
    expect(w.fees.netCents).toBeNull()
    expect(w.fees.estimatedNetCents).toBeNull()
  })
})

describe('weekNet — the rule itself (pure)', () => {
  const fv = (over) => ({ state: 'actual', grossCents: 10000, actualNetCents: 9200, estimatedNetCents: null, ...over })
  it('a net only for the same trades and a state that has one', () => {
    expect(weekNet(fv(), 10000)).toEqual({ sameTrades: true, netCents: 9200, estimatedNetCents: null })
    expect(weekNet(fv(), 10050)).toEqual({ sameTrades: false, netCents: null, estimatedNetCents: null }) // different trades
    expect(weekNet(fv({ state: 'unknown', actualNetCents: null }), 10000).netCents).toBeNull()
    expect(weekNet(null, 10000)).toEqual({ sameTrades: false, netCents: null, estimatedNetCents: null })
  })
  it('estimated and mixed are estimated nets (never an actual one); a missing figure is never invented', () => {
    expect(weekNet(fv({ state: 'estimated', actualNetCents: null, estimatedNetCents: 9300 }), 10000)).toEqual({ sameTrades: true, netCents: null, estimatedNetCents: 9300 })
    expect(weekNet(fv({ state: 'mixed', actualNetCents: null, estimatedNetCents: 9250 }), 10000).estimatedNetCents).toBe(9250)
    expect(weekNet(fv({ state: 'mixed', actualNetCents: null, estimatedNetCents: 9250 }), 9999).estimatedNetCents).toBeNull()
    expect(weekNet(fv({ actualNetCents: null }), 10000).netCents).toBeNull()
  })
})
