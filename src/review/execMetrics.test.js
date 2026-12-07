// Execution metrics (S8 track 4, DRAFT, unregistered) — docs/cockpit2/EXECUTION_INTELLIGENCE_METRICS.md §4 test plan,
// cases 1–13, with the spec's hand-computed values. SYNTHETIC data only: every trip is built from invented
// Tradovate-format Performance rows through the real parser + FIFO reconstruction; every candle is invented.
// Times are ET wall clock on EST dates (UTC−5); bars are UTC bar-open instants.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  execMetricsForTrip, aggregateExecMetrics, EXEC_METRICS_VERSION, W_PRE_DEFAULT, CONTINUATION_HORIZONS,
  SYNTHETIC_LABEL, FILL_CONTRADICTION_TEXT, STATES,
} from './execMetrics.js'
import { buildTrades } from './reconstruct.js'
import { aggregate } from './candles.js'
import { tripMeasures, pointValueCents } from './performanceAnalytics.js'
import { PERF_RULES } from './perfConfig.js'
import { parse } from '../test/fixtures/review/fixtures.js'
import { builder, csvOf } from '../test/fixtures/review/perfFixtures.js'

const MIN = 60000
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ---- helpers --------------------------------------------------------------------------------------------------
const etMs = (day, hms) => Date.parse(`${day}T${hms.length === 5 ? `${hms}:00` : hms}-05:00`) // EST dates only
const D = '2026-03-03' // a Tuesday, EST
const CSV_DAY = '03/03/2026'
// bar at ET hh:mm on `day`: o = low, c = high unless given (both always inside [l, h])
const bar = (hhmm, h, l, o = l, c = h, day = D) => ({ t: etMs(day, hhmm), o, h, l, c, v: 10 })
const series = (bars, extra = {}) => ({
  provider: { id: 'synthetic', name: 'test (invented prices)' },
  instrument: { root: 'ES', contract: 'ESH6' }, interval: 1, timezone: 'UTC',
  bars, provenance: { source: 'test' }, entitlement: 'synthetic', cache: { status: 'none', at: null }, ...extra,
})
const mes = (s) => ({ ...s, instrument: { root: 'MES', contract: 'MESH6' } })
const OPT = { allowSynthetic: true } // tests / dev only

let ids = 900000000300
const b = () => builder((ids += 100))
// rows -> { trips, lots } through the accepted parser + FIFO reconstruction
function build(rows) {
  const p = parse(csvOf(rows))
  expect(p.ok).toBe(true)
  const out = buildTrades(p.lots)
  expect(out.issues).toEqual([])
  return { trips: out.trips, lots: p.lots }
}
const ts = (hms, day = CSV_DAY) => `${day} ${hms}`
const one = (rows) => { const { trips, lots } = build(rows); expect(trips).toHaveLength(1); return { trip: trips[0], lots } }
const run = (trip, lots, s, opts = {}) => execMetricsForTrip(trip, s, { ...OPT, lots, ...opts })
const br = (r) => [r.certain, r.bound] // ticks

// ---- case 1 ---------------------------------------------------------------------------------------------------
const CASE1_BARS = [bar('10:02', 5000.75, 4999.00), bar('10:03', 5001.50, 4999.75), bar('10:04', 5003.00, 5000.50), bar('10:05', 5002.50, 4999.50)]
function case1(dir = 'long', sym = 'ESH6') {
  const B = b()
  const a = B.next(), c = B.next()
  const row = dir === 'long'
    ? B.lot({ sym, buyId: a, sellId: c, buyPx: 5000, sellPx: 5002, buyTs: ts('10:02:10'), sellTs: ts('10:05:40') })
    : B.lot({ sym, buyId: c, sellId: a, buyPx: 5002, sellPx: 5000, buyTs: ts('10:05:40'), sellTs: ts('10:02:10') })
  return one([row])
}

describe('§4 case 1 — single fill inside bar extremes', () => {
  const { trip, lots } = case1()
  const r = run(trip, lots, [series(CASE1_BARS)])
  it('MAE [0.25, 1.00] pt = [1, 4] ticks, flagged; MFE 3.00 exact; capture 2/3; realized 2.00 = pointsPerContract', () => {
    expect(r.state).toBe('complete')
    expect(br(r.variantA.mae)).toEqual([1, 4])
    expect([r.variantA.mae.certainPoints, r.variantA.mae.boundPoints]).toEqual([0.25, 1])
    expect(r.variantA.mae.uncertain).toBe(true)
    expect(br(r.variantA.mfe)).toEqual([12, 12])
    expect(r.variantA.mfe.uncertain).toBe(false)
    expect(r.barResolutionUncertain).toBe(true)
    expect(r.chip).toBe('bar-resolution uncertain')
    expect(r.capture.atCertainMFE).toBeCloseTo(2 / 3, 12)
    expect(r.capture.atBoundMFE).toBeCloseTo(2 / 3, 12)
    expect(r.capture.hindsight).toBe(true)
    expect(r.variantA.realizedPointsPerContract).toBe(2)
    expect(r.variantA.realizedPointsPerContract).toBe(tripMeasures(trip).pointsPerContract)
  })
  it('one contract: the path variant equals the per-unit variant; holding-range locations (hindsight) from the certain range', () => {
    expect(br(r.variantB.pathMAE)).toEqual([1, 4])
    expect(br(r.variantB.pathMFE)).toEqual([12, 12])
    // certain range: fills 5000 / 5002 ∪ full bars 10:03, 10:04 -> H 5003.00, L 4999.75 (13 ticks)
    expect(r.holding).toMatchObject({ hindsight: true, highTicks: 20012, lowTicks: 19999 })
    expect(r.holding.entry).toBeCloseTo(1 / 13, 12) // (5000 − 4999.75) / 3.25
    expect(r.holding.exit).toBeCloseTo(9 / 13, 12) // (5002 − 4999.75) / 3.25
  })
  it('windows outside the delivered bars are not covered (per metric only)', () => {
    expect(r.preEntry).toMatchObject({ value: null, reason: 'not-covered', hindsight: false })
    for (const N of CONTINUATION_HORIZONS) expect(r.continuation.horizons[N]).toMatchObject({ available: false, reason: 'not-covered' })
  })
  it('labelled: version, synthetic label, descriptive copy', () => {
    expect(r.version).toBe(EXEC_METRICS_VERSION)
    expect(EXEC_METRICS_VERSION).toBe('EXEC-METRICS-0 (draft, unregistered)')
    expect(r.syntheticLabel).toBe(SYNTHETIC_LABEL)
    expect(r.descriptive).toBe('describes past prices, not a forecast')
  })
})

// ---- case 2 ---------------------------------------------------------------------------------------------------
const CASE2_BARS = [bar('10:02', 5000.25, 4999.75), bar('10:03', 5000.00, 4998.50), bar('10:04', 5000.50, 4998.75), bar('10:05', 5001.75, 5000.00), bar('10:06', 5001.25, 5000.50)]
function case2(sym = 'ESH6') {
  const B = b()
  const a = B.next(), c = B.next(), x = B.next()
  return one([
    B.lot({ sym, buyId: a, sellId: x, buyPx: 5000, sellPx: 5001, buyTs: ts('10:02:10'), sellTs: ts('10:06:20') }),
    B.lot({ sym, buyId: c, sellId: x, buyPx: 4999, sellPx: 5001, buyTs: ts('10:03:30'), sellTs: ts('10:06:20') }),
  ])
}

describe('§4 case 2 — scale-in', () => {
  const { trip, lots } = case2()
  const r = run(trip, lots, [series(CASE2_BARS)])
  it('(A) unit 1 MAE 1.50 / MFE 1.75 exact; unit 2 MAE [0.25, 0.50], MFE 2.75; trip MAE [0.875, 1.00], MFE 2.25', () => {
    expect(r.state).toBe('complete')
    expect(trip).toMatchObject({ qty: 2, maxPosition: 2 })
    const [u1, u2] = r.variantA.units
    expect(br(u1.mae)).toEqual([6, 6])
    expect(br(u1.mfe)).toEqual([7, 7])
    expect(br(u2.mae)).toEqual([1, 2])
    expect(br(u2.mfe)).toEqual([11, 11])
    expect([r.variantA.mae.certainPoints, r.variantA.mae.boundPoints]).toEqual([0.875, 1])
    expect([r.variantA.mfe.certainPoints, r.variantA.mfe.boundPoints]).toEqual([2.25, 2.25])
    expect(r.variantA.unitSource).toBe('csv-lots')
  })
  it('weighted realized 1.50 = pointsPerContract', () => {
    expect(r.variantA.realizedPointsPerContract).toBe(1.5)
    expect(r.variantA.realizedPointsPerContract).toBe(tripMeasures(trip).pointsPerContract)
  })
  it('(B) pathMAE [1.50, 2.00] point-contracts ($75–$100), pathMFE 4.50; per max-position contract MAE [0.75, 1.00]; A ≠ B', () => {
    expect([r.variantB.pathMAE.certainPoints, r.variantB.pathMAE.boundPoints]).toEqual([1.5, 2])
    expect([r.variantB.pathMAE.certainCents, r.variantB.pathMAE.boundCents]).toEqual([7500, 10000])
    expect([r.variantB.pathMFE.certainPoints, r.variantB.pathMFE.boundPoints]).toEqual([4.5, 4.5])
    expect([r.variantB.pathMAE.perMaxPositionContract.certainPoints, r.variantB.pathMAE.perMaxPositionContract.boundPoints]).toEqual([0.75, 1])
    expect(r.variantB.finalPointContracts).toBe(3)
    expect(r.variantB.finalCents).toBe(trip.grossCents)
    // A ≠ B: the excursion brackets differ (MAE certain 0.875 per contract in A vs 0.75 per max-position contract in B;
    // the MFE happens to coincide here, 2.25 in both — A and B are still separate outputs, never mixed)
    expect(r.variantA.mae.certainPoints).toBe(0.875)
    expect(r.variantA.mae.certainPoints).not.toBe(r.variantB.pathMAE.perMaxPositionContract.certainPoints)
    expect(r.variantA.mae).not.toEqual(r.variantB.pathMAE.perMaxPositionContract)
  })
  it('units rebuilt from the legs (no lots supplied) are the same FIFO pairing', () => {
    const r2 = execMetricsForTrip(trip, [series(CASE2_BARS)], OPT)
    expect(r2.variantA.unitSource).toBe('fifo-from-legs')
    expect(r2.variantA.units.map((u) => [u.qty, u.entryTicks, u.exitTicks, u.inMs, u.outMs, br(u.mae), br(u.mfe)]))
      .toEqual(r.variantA.units.map((u) => [u.qty, u.entryTicks, u.exitTicks, u.inMs, u.outMs, br(u.mae), br(u.mfe)]))
  })
})

// ---- case 3 ---------------------------------------------------------------------------------------------------
describe('§4 case 3 — scale-out (short)', () => {
  const B = b()
  const s = B.next(), c1 = B.next(), c2 = B.next()
  const { trip, lots } = one([
    B.lot({ buyId: c1, sellId: s, buyPx: 4998, sellPx: 5000, buyTs: ts('10:01:30'), sellTs: ts('10:00:05') }),
    B.lot({ buyId: c2, sellId: s, buyPx: 5001, sellPx: 5000, buyTs: ts('10:03:45'), sellTs: ts('10:00:05') }),
  ])
  // the spec gives only the 10:02 spike (h 5004); the other bars are chosen to hold the fills
  const bars = [bar('10:00', 5000.25, 4999.75), bar('10:01', 5000.00, 4997.75), bar('10:02', 5004.00, 5000.50), bar('10:03', 5002.00, 5000.75)]
  const r = run(trip, lots, [series(bars)])
  it("unit 1's interval ends 10:01:30 (the spike never enters it); unit 2 MAE ≥ 4.00", () => {
    expect(trip).toMatchObject({ direction: 'short', qty: 2, maxPosition: 2 })
    const [u1, u2] = r.variantA.units
    expect(u1.outMs).toBe(etMs(D, '10:01:30'))
    // unit 1: fills 5000 / 4998 only certain (10:00, 10:01 partial) -> MAE [0, 1], MFE [8, 9] ticks
    expect(br(u1.mae)).toEqual([0, 1])
    expect(br(u1.mfe)).toEqual([8, 9])
    // unit 2: full bars 10:01, 10:02 -> MAE 5004 − 5000 = 16 ticks exact; MFE 5000 − 4997.75 = 9 ticks exact
    expect(u2.mae.certainPoints).toBeGreaterThanOrEqual(4)
    expect(br(u2.mae)).toEqual([16, 16])
    expect(br(u2.mfe)).toEqual([9, 9])
    expect([r.variantA.mae.certainPoints, r.variantA.mae.boundPoints]).toEqual([2, 2.125])
  })
  it('path E at the spike = +2 − 1·4 = −2 -> pathMAE ≥ 2.00; pointsPerContract 0.50', () => {
    expect(r.variantB.pathMAE.certainPoints).toBeGreaterThanOrEqual(2)
    expect(br(r.variantB.pathMAE)).toEqual([8, 8])
    // pathMFE certain 4.00 (E at the 10:01:30 fill: 10000 − 2·4998), bound 4.50 (10:01 low with the 2-lot state)
    expect([r.variantB.pathMFE.certainPoints, r.variantB.pathMFE.boundPoints]).toEqual([4, 4.5])
    expect(tripMeasures(trip).pointsPerContract).toBe(0.5)
    expect(r.variantA.realizedPointsPerContract).toBe(0.5)
    expect(r.variantB.finalPointContracts).toBe(1)
  })
})

// ---- case 4 ---------------------------------------------------------------------------------------------------
describe('§4 case 4 — reversal', () => {
  const B = b()
  const a = B.next(), x = B.next(), c = B.next()
  const { trips, lots } = build([
    B.lot({ buyId: a, sellId: x, buyPx: 5000, sellPx: 5002, buyTs: ts('10:00:10'), sellTs: ts('10:02:30') }),
    B.lot({ buyId: c, sellId: x, buyPx: 5001, sellPx: 5002, buyTs: ts('10:04:00'), sellTs: ts('10:02:30') }),
  ])
  const bars = [bar('10:00', 5000.50, 4999.75), bar('10:01', 5001.50, 5000.00), bar('10:02', 5003.00, 5001.50), bar('10:03', 5002.50, 5000.75), bar('10:04', 5001.50, 5000.50)]
  it('two trips; the 10:02 bar is partial for both; flags reversalOut / reversalIn', () => {
    expect(trips).toHaveLength(2)
    const [t1, t2] = trips
    expect(t1).toMatchObject({ direction: 'long', reversalOut: true })
    expect(t2).toMatchObject({ direction: 'short', reversalIn: true })
    const r1 = run(t1, lots, [series(bars)])
    const r2 = run(t2, lots, [series(bars)])
    expect(r1).toMatchObject({ reversalOut: true, state: 'complete' })
    expect(r2).toMatchObject({ reversalIn: true, state: 'complete' })
    // trip 1 long @5000 [10:00:10, 10:02:30]: full 10:01 only. MAE [0, 1] (10:00 low 4999.75 partial), MFE [8, 12]
    // (the 5002 fill certain; the 10:02 high 5003 only in the bound)
    expect(br(r1.variantA.mae)).toEqual([0, 1])
    expect(br(r1.variantA.mfe)).toEqual([8, 12])
    // trip 2 short @5002 [10:02:30, 10:04:00]: certain = fills ∪ the 10:03 bar ONLY (every bar ≤ 10:02 excluded):
    // MAE 5002.50 − 5002 = 2 ticks (with the 10:02 high it would be 4); bound 4; MFE certain 5002 − 5000.75 = 5,
    // bound 5002 − 5000.50 (10:04 partial) = 6
    expect(br(r2.variantA.mae)).toEqual([2, 4])
    expect(br(r2.variantA.mfe)).toEqual([5, 6])
    expect(r2.variantA.units).toHaveLength(1)
    expect(r2.variantA.units[0].inMs).toBe(etMs(D, '10:02:30'))
  })
})

// ---- case 5 ---------------------------------------------------------------------------------------------------
describe('§4 case 5 — gaps', () => {
  it('(a) a missing 10:03 inside the trade -> incomplete, certain only, excluded from aggregates', () => {
    const { trip, lots } = case1()
    const r = run(trip, lots, [series(CASE1_BARS.filter((x) => x.t !== etMs(D, '10:03')))])
    expect(r.state).toBe('incomplete')
    expect(r.missingMinutes).toBe(1)
    expect(r.text).toBe('at least · 1 minute of data missing')
    expect(r.chip).toBe('incomplete')
    expect(br(r.variantA.mae)).toEqual([0, null])
    expect(br(r.variantA.mfe)).toEqual([12, null])
    expect(br(r.variantB.pathMAE)).toEqual([0, null])
    expect(r.aggregateEligible).toBe(false)
    expect(r.holding).toMatchObject({ entry: null, exit: null, reason: 'incomplete' })
    expect(r.capture).toMatchObject({ atCertainMFE: null, reason: 'incomplete' })
    const complete = run(trip, lots, [series(CASE1_BARS)])
    const agg = aggregateExecMetrics([r, complete])
    expect(agg).toMatchObject({ complete: 1, settled: 2, header: '1 of 2 trades have complete candles', byState: { incomplete: 1, complete: 1 } })
  })
  it('(b) held 16:58 -> 18:02 across the halt (closed) -> complete', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '16:58:10', exit: '18:02:30', px: 5000, out: 5001 })])
    const bars = [bar('16:58', 5000.50, 4999.50), bar('16:59', 5000.75, 4999.75), bar('18:00', 5001.50, 5000.00), bar('18:01', 5001.25, 5000.25), bar('18:02', 5001.50, 5000.75)]
    const r = run(trip, lots, [series(bars)])
    expect(r.state).toBe('complete')
    expect(r.missingMinutes).toBe(0)
    // certain: full 16:59, 18:00, 18:01 -> low 4999.75 (MAE 1 tick), high 5001.50 (MFE 6); bound adds 16:58 low 4999.50
    expect(br(r.variantA.mae)).toEqual([1, 2])
    expect(br(r.variantA.mfe)).toEqual([6, 6])
  })
  it('(c) barsOnlyOnTrades + coverage, absent 10:03 -> no-trades -> complete', () => {
    const { trip, lots } = case1()
    const s = series(CASE1_BARS.filter((x) => x.t !== etMs(D, '10:03')), { barsOnlyOnTrades: true, coverage: [{ from: etMs(D, '10:00'), to: etMs(D, '10:10') }] })
    const r = run(trip, lots, [s])
    expect(r.state).toBe('complete')
    // certain: fills ∪ 10:04 -> MAE 0, MFE 12; bound adds 10:02 low 4999.00 -> MAE 4
    expect(br(r.variantA.mae)).toEqual([0, 4])
    expect(br(r.variantA.mfe)).toEqual([12, 12])
  })
  it('(d) a holiday-shaped gap (an early-close-like hole outside the scheduled halt) -> missing, never closed', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '12:58:10', exit: '13:20:30', px: 5000, out: 5000.5 })])
    const r = run(trip, lots, [series([bar('12:58', 5000.50, 4999.50), bar('12:59', 5000.50, 4999.75), bar('13:20', 5001.00, 5000.00)])])
    expect(r.state).toBe('incomplete')
    expect(r.missingMinutes).toBe(20)
    expect(r.text).toBe('at least · 20 minutes of data missing')
  })
})

// ---- case 6 ---------------------------------------------------------------------------------------------------
describe('§4 case 6 — fill at / outside extremes; O6 boundary stamps', () => {
  it('entry 4999.00 = bar low -> that bar contributes 0 to the MAE bound', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:02:10', exit: '10:04:30', px: 4999, out: 5000 })])
    const r = run(trip, lots, [series([bar('10:02', 4999.75, 4999.00), bar('10:03', 5000.25, 4999.25), bar('10:04', 5000.50, 4999.50)])])
    expect(r.state).toBe('complete')
    expect(br(r.variantA.mae)).toEqual([0, 0])
    expect(br(r.variantA.mfe)).toEqual([5, 6])
  })
  it('entry 5001.00 with bar h 5000.75 -> fill-contradiction, every metric unavailable', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:02:10', exit: '10:04:30', px: 5001, out: 5000 })])
    const r = run(trip, lots, [series([bar('10:02', 5000.75, 4999.75), bar('10:03', 5000.25, 4999.25), bar('10:04', 5000.50, 4999.50)])])
    expect(r.state).toBe('fill-contradiction')
    expect(r.text).toBe(FILL_CONTRADICTION_TEXT)
    expect(r.fillContradictions).toHaveLength(1)
    expect(r.fillContradictions[0]).toMatchObject({ price: 5001, bar: { h: 5000.75 } })
    for (const k of ['variantA', 'variantB', 'preEntry', 'holding', 'capture', 'continuation']) expect(r[k]).toBeUndefined()
    expect(r.chip).toBe('unavailable: fill-contradiction')
    expect(r.aggregateEligible).toBe(false)
  })
  it('a fill in a minute with no bar is a contradiction (an own fill is a trade)', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:02:10', exit: '10:04:30', px: 5000, out: 5000 })])
    const s = series([bar('10:02', 5000.75, 4999.75), bar('10:03', 5000.25, 4999.25)], { barsOnlyOnTrades: true, coverage: [{ from: etMs(D, '10:00'), to: etMs(D, '10:10') }] })
    const r = run(trip, lots, [s])
    expect(r.state).toBe('fill-contradiction')
    expect(r.fillContradictions[0]).toMatchObject({ bar: null })
  })
  it('a fill stamped 10:03:00 (O6 open): the chart rule judges it with the 10:02 bar too; strict judges its own minute only', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:03:00', exit: '10:04:30', px: 5001, out: 5000 })])
    const s = series([bar('10:02', 5001.25, 5000.50), bar('10:03', 5000.75, 4999.75), bar('10:04', 5000.50, 4999.50)])
    expect(run(trip, lots, [s]).state).toBe('complete') // default 'chart-2s'
    expect(run(trip, lots, [s], { fillTolerance: 'strict' }).state).toBe('fill-contradiction')
    // the same price stamped mid-minute is outside its bar under either rule
    const B2 = b()
    const late = one([B2.trade({ entry: '10:03:30', exit: '10:04:30', px: 5001, out: 5000 })])
    expect(run(late.trip, late.lots, [s]).state).toBe('fill-contradiction')
  })
})

// ---- case 7 ---------------------------------------------------------------------------------------------------
describe('§4 case 7 — same-minute trade', () => {
  it('buy 5000 10:02:05, sell 5000.50 10:02:50, bar h 5001.00 l 4999.50 -> MAE [0, 0.50], MFE [0.50, 1.00]', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:02:05', exit: '10:02:50', px: 5000, out: 5000.5 })])
    const r = run(trip, lots, [series([bar('10:02', 5001.00, 4999.50)])])
    expect(r.state).toBe('complete')
    expect([r.variantA.mae.certainPoints, r.variantA.mae.boundPoints]).toEqual([0, 0.5])
    expect([r.variantA.mfe.certainPoints, r.variantA.mfe.boundPoints]).toEqual([0.5, 1])
  })
})

// ---- case 8 ---------------------------------------------------------------------------------------------------
describe('§4 case 8 — contract / interval / entitlement / tick; the §2.1 order (first failure wins)', () => {
  it('ESH7 candles for an ESZ6 trade -> wrong-contract (never substituted), before the entitlement check', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ sym: 'ESZ6', entry: '10:02:10', exit: '10:05:40', px: 5000, out: 5002 })])
    const s = series(CASE1_BARS, { instrument: { root: 'ES', contract: 'ESH7' } })
    expect(run(trip, lots, [s]).state).toBe('wrong-contract')
    expect(execMetricsForTrip(trip, [s], { lots }).state).toBe('wrong-contract') // synthetic not allowed: still the earlier state
  })
  it('a 5-minute series -> wrong-interval; a pack holding 1- and 5-minute series uses the 1-minute one, never the 5-minute', () => {
    const { trip, lots } = case1()
    const one1 = series(CASE1_BARS)
    const five = aggregate(one1, 5)
    expect(run(trip, lots, [five]).state).toBe('wrong-interval')
    const plain5 = series([bar('10:00', 5003, 4999), bar('10:05', 5002.5, 4999.5)], { interval: 5 })
    expect(run(trip, lots, [plain5]).state).toBe('wrong-interval')
    const both = run(trip, lots, [plain5, one1])
    expect(both.seriesRef.interval).toBe(1)
    expect(both).toEqual(run(trip, lots, [one1]))
  })
  it('unknown / provider-session entitlement -> not-entitled; synthetic only with allowSynthetic; licensed-local without it', () => {
    const { trip, lots } = case1()
    expect(run(trip, lots, [series(CASE1_BARS, { entitlement: 'unknown' })]).state).toBe('not-entitled')
    expect(run(trip, lots, [series(CASE1_BARS, { entitlement: 'provider-session' })]).state).toBe('not-entitled')
    expect(execMetricsForTrip(trip, [series(CASE1_BARS)], { lots }).state).toBe('not-entitled')
    const lic = execMetricsForTrip(trip, [series(CASE1_BARS, { entitlement: 'licensed-local' })], { lots })
    expect(lic.state).toBe('complete')
    expect(lic.synthetic).toBe(false)
    expect(lic.syntheticLabel).toBeNull()
  })
  it('trip tick 0.5 -> tick-mismatch', () => {
    const { trip, lots } = case1()
    expect(run({ ...trip, tick: 0.5 }, lots, [series(CASE1_BARS)]).state).toBe('tick-mismatch')
  })
  it('no-candles, invalid-series and not-covered (entry -> exit)', () => {
    const { trip, lots } = case1()
    expect(run(trip, lots, []).state).toBe('no-candles')
    expect(run(trip, lots, null).state).toBe('no-candles')
    expect(run(trip, lots, [series([{ ...CASE1_BARS[0], h: 5000.8 }])]).state).toBe('invalid-series')
    expect(run(trip, lots, [series(CASE1_BARS.slice(0, 2))]).state).toBe('not-covered')
  })
  it('STATES lists §2.1 in order', () => {
    expect(STATES).toEqual(['no-candles', 'invalid-series', 'wrong-contract', 'wrong-interval', 'not-entitled', 'tick-mismatch', 'not-covered', 'fill-contradiction', 'incomplete', 'complete'])
  })
})

// ---- case 9 ---------------------------------------------------------------------------------------------------
describe('§4 case 9 — MES parity', () => {
  it('case 2 as MES: ticks and points identical; path $ ÷ 10', () => {
    const es = case2('ESH6'), m = case2('MESH6')
    const rE = run(es.trip, es.lots, [series(CASE2_BARS)])
    const rM = run(m.trip, m.lots, [mes(series(CASE2_BARS))])
    expect(rM.state).toBe('complete')
    expect(rM.variantA.mae).toEqual(rE.variantA.mae)
    expect(rM.variantA.mfe).toEqual(rE.variantA.mfe)
    expect(rM.variantA.realizedPointsPerContract).toBe(rE.variantA.realizedPointsPerContract)
    expect(br(rM.variantB.pathMAE)).toEqual(br(rE.variantB.pathMAE))
    expect([rM.variantB.pathMAE.certainCents, rM.variantB.pathMAE.boundCents]).toEqual([750, 1000])
    expect(rM.variantB.pathMAE.certainCents * 10).toBe(rE.variantB.pathMAE.certainCents)
    expect(rM.variantB.finalCents * 10).toBe(rE.variantB.finalCents)
    expect(rM.variantB.finalPointContracts).toBe(rE.variantB.finalPointContracts)
  })
})

// ---- case 10 --------------------------------------------------------------------------------------------------
// after the case-1 exit (10:05:40 @ 5002): 10:06 h 5003 l 5001.5 c 5002.5; 10:07 h 5004 l 5002 c 5003.5; 10:08 h 5003.75
// l 5001 c 5001.25; 10:09 h 5002 l 5000.25 c 5000.5; 10:10 h 5001.5 l 5000 c 5001; 10:11–10:14 h 5001.5 l 5000.5 c 5001;
// 10:15 h 5006 l 5000.75 c 5005; 10:16–10:40 h 5005.5 l 5004.5 c 5005.
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const AFTER_BARS = [
  bar('10:06', 5003.00, 5001.50, 5002, 5002.5), bar('10:07', 5004.00, 5002.00, 5002.5, 5003.5), bar('10:08', 5003.75, 5001.00, 5003.5, 5001.25),
  bar('10:09', 5002.00, 5000.25, 5001.25, 5000.5), bar('10:10', 5001.50, 5000.00, 5000.5, 5001),
  ...[11, 12, 13, 14].map((m) => bar(hm(600 + m), 5001.5, 5000.5, 5001, 5001)),
  bar('10:15', 5006.00, 5000.75, 5001, 5005),
  ...Array.from({ length: 25 }, (_, i) => bar(hm(616 + i), 5005.5, 5004.5, 5005, 5005)),
]
describe('§4 case 10 — post-exit continuation (hindsight; points / ticks only)', () => {
  const s = series([...CASE1_BARS, ...AFTER_BARS])
  it('exit 10:05:40 @5002; N = 5 -> LTP at 10:11:00 (close of the 10:10 bar)', () => {
    const { trip, lots } = case1()
    const r = run(trip, lots, [s])
    const c5 = r.continuation.horizons[5]
    expect(c5).toMatchObject({ available: true, hindsight: true, ltpBarT: etMs(D, '10:10'), contTicks: -4, contPoints: -1, postMFETicks: 8, postMAETicks: 8 })
    expect(r.continuation.horizons[15]).toMatchObject({ available: true, ltpBarT: etMs(D, '10:20'), contPoints: 3, postMFEPoints: 4, postMAEPoints: 2 })
    expect(r.continuation.horizons[30]).toMatchObject({ available: true, ltpBarT: etMs(D, '10:35'), contPoints: 3, postMFEPoints: 4, postMAEPoints: 2 })
    // never money
    expect(JSON.stringify(r.continuation)).not.toMatch(/cents|usd|\$/i)
    expect(r.continuation.text).toBe('after you were flat: this information did not exist when you exited')
  })
  it('a short exit at the same price and time: the sign flips', () => {
    const { trip, lots } = case1('short')
    const r = run(trip, lots, [s])
    expect(r.continuation.horizons[5]).toMatchObject({ contPoints: 1, postMFEPoints: 2, postMAEPoints: 2 })
    expect(r.continuation.horizons[15]).toMatchObject({ contPoints: -3, postMFEPoints: 2, postMAEPoints: 4 })
  })
  it('a missing 10:08 -> unavailable', () => {
    const { trip, lots } = case1()
    const r = run(trip, lots, [series([...CASE1_BARS, ...AFTER_BARS.filter((x) => x.t !== etMs(D, '10:08'))])])
    expect(r.state).toBe('complete')
    for (const N of [5, 15, 30]) expect(r.continuation.horizons[N]).toMatchObject({ available: false, reason: 'missing-data' })
  })
  it('exit 16:50 with N = 15 -> crosses the halt -> unavailable (N = 5 stays available)', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '16:45:10', exit: '16:50:20', px: 5000, out: 5000.5 })])
    const flat = (m) => bar(hm(m), 5001, 4999.5, 5000, 5000.5)
    const bars = [...Array.from({ length: 20 }, (_, i) => flat(16 * 60 + 40 + i)), ...Array.from({ length: 41 }, (_, i) => flat(18 * 60 + i))]
    const r = run(trip, lots, [series(bars)])
    expect(r.continuation.horizons[5]).toMatchObject({ available: true, contTicks: 0 })
    expect(r.continuation.horizons[15]).toMatchObject({ available: false, reason: 'crosses-halt' })
    expect(r.continuation.horizons[30]).toMatchObject({ available: false, reason: 'crosses-halt' })
  })
  it('coverage ending 10:09 -> not-covered', () => {
    const { trip, lots } = case1()
    const r = run(trip, lots, [series([...CASE1_BARS, ...AFTER_BARS.filter((x) => x.t < etMs(D, '10:09'))])])
    for (const N of [5, 15, 30]) expect(r.continuation.horizons[N]).toMatchObject({ available: false, reason: 'not-covered' })
  })
})

// ---- case 11 --------------------------------------------------------------------------------------------------
// 09:47–10:01 h 5001 l 5000 except 09:55 h 5002 l 4999 (H_pre 5002, L_pre 4999, 12 ticks); 09:46 (outside W_PRE = 15)
// h 5020 l 4980; the entry bar 10:02 h 5010 l 4990 — neither may be used.
const PRE_BARS = [
  bar('09:46', 5020, 4980),
  ...Array.from({ length: 15 }, (_, i) => (i === 8 ? bar('09:55', 5002, 4999) : bar(hm(9 * 60 + 47 + i), 5001, 5000))),
  bar('10:02', 5010, 4990), bar('10:03', 5004.5, 5002.5), bar('10:04', 5004.25, 4998.75),
]
describe('§4 case 11 — pre-entry location (no lookahead)', () => {
  it('entry 10:02:10 uses bars closing ≤ 10:02:10 (10:01 and earlier, never 10:02); a breakout entry yields > 1', () => {
    expect(W_PRE_DEFAULT).toBe(15)
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:02:10', exit: '10:04:30', px: 5003, out: 5004 })])
    const r = run(trip, lots, [series(PRE_BARS)])
    expect(r.preEntry).toMatchObject({ hindsight: false, wPre: 15, reason: null })
    expect(r.preEntry.value).toBeCloseTo(4 / 3, 12) // (5003 − 4999) / 3
    expect(r.preEntry.value).toBeGreaterThan(1)
    expect(r.preEntry.units[0]).toMatchObject({ highTicks: 20008, lowTicks: 19996, bars: 15, windowFrom: etMs(D, '09:47'), windowTo: etMs(D, '10:02') })
    // changing the entry bar (lookahead) changes nothing
    const alt = PRE_BARS.map((x) => (x.t === etMs(D, '10:02') ? { ...x, h: 5050, c: 5050 } : x))
    expect(run(trip, lots, [series(alt)]).preEntry.value).toBe(r.preEntry.value)
  })
  it('an entry stamped exactly 10:02:00 still uses 10:01 and earlier (the 10:01 bar closed at 10:02:00)', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ entry: '10:02:00', exit: '10:04:30', px: 5003, out: 5004 })])
    expect(run(trip, lots, [series(PRE_BARS)]).preEntry.units[0]).toMatchObject({ windowFrom: etMs(D, '09:47'), windowTo: etMs(D, '10:02') })
  })
  it('short: (H − e)/(H − L); W_PRE is a parameter; a missing slot or an uncovered window -> null', () => {
    const B = b()
    const { trip, lots } = one([B.trade({ dir: 'short', entry: '10:02:10', exit: '10:04:30', px: 5000, out: 4999 })])
    expect(run(trip, lots, [series(PRE_BARS)]).preEntry.value).toBeCloseTo(2 / 3, 12) // (5002 − 5000) / 3
    const B2 = b()
    const lg = one([B2.trade({ entry: '10:02:10', exit: '10:04:30', px: 5003, out: 5004 })])
    expect(run(lg.trip, lg.lots, [series(PRE_BARS)], { wPre: 5 }).preEntry.value).toBe(3) // 09:57–10:01: (5003 − 5000) / 1
    expect(run(lg.trip, lg.lots, [series(PRE_BARS.filter((x) => x.t !== etMs(D, '09:50')))]).preEntry).toMatchObject({ value: null, reason: 'missing-data' })
    expect(run(lg.trip, lg.lots, [series(PRE_BARS.filter((x) => x.t >= etMs(D, '09:55')))]).preEntry).toMatchObject({ value: null, reason: 'not-covered' })
  })
})

// ---- case 12 --------------------------------------------------------------------------------------------------
// k one-lot trips (buy 5000, sell 5000.50, one minute apart) over the given EST trading days; flat bars 09:30–10:59
// (h 5001, l 4999.50) hold every fill.
const DAYS = [['02/23/2026', '2026-02-23'], ['02/24/2026', '2026-02-24'], ['02/25/2026', '2026-02-25'], ['02/26/2026', '2026-02-26'], ['02/27/2026', '2026-02-27']]
function sample(perDay, { provisional = 0, incompleteDay = null } = {}) {
  const B = b()
  const rows = []
  perDay.forEach((n, di) => {
    for (let j = 0; j < n; j++) rows.push(B.trade({ day: DAYS[di][0], entry: `10:${String(2 * j).padStart(2, '0')}:10`, exit: `10:${String(2 * j + 1).padStart(2, '0')}:20`, px: 5000, out: 5000.5 }))
  })
  // one longer trip 10:40:10 -> 10:43:20 on `incompleteDay`, with the 10:41 bar missing inside it (no fill in that minute)
  if (incompleteDay != null) rows.push(B.trade({ day: DAYS[incompleteDay][0], entry: '10:40:10', exit: '10:43:20', px: 5000, out: 5000.5 }))
  // same-second opposite-side fills: provisional (direction from fill-id order)
  for (let j = 0; j < provisional; j++) rows.push(B.trade({ day: DAYS[0][0], entry: `10:5${j}:30`, exit: `10:5${j}:30`, px: 5000, out: 5000.5 }))
  const bars = []
  perDay.forEach((_, di) => {
    for (let m = 9 * 60 + 30; m < 11 * 60; m++) {
      if (incompleteDay === di && m === 10 * 60 + 41) continue // the missing minute inside the longer trip
      bars.push(bar(hm(m), 5001, 4999.5, 5000, 5000.5, DAYS[di][1]))
    }
  })
  const { trips, lots } = build(rows)
  return trips.map((t) => run(t, lots, [series(bars)]))
}
describe('§4 case 12 — sample rules (PERF_RULES unchanged)', () => {
  const NO_RANKING = /best|worst|rank|optimal|edge|should|missed|efficien|target|stop/i
  it('9 complete trips -> count only', () => {
    const agg = aggregateExecMetrics(sample([3, 3, 3]))
    expect(PERF_RULES.SHOW_MIN_N).toBe(10)
    expect(agg).toMatchObject({ status: 'count-only', complete: 9, settled: 9, header: '9 of 9 trades have complete candles' })
    expect(agg.metrics).toBeUndefined()
    expect(JSON.stringify(agg)).not.toMatch(NO_RANKING)
  })
  it('25 over 4 entry days -> building; certain and bound means separately; provisional excluded and counted', () => {
    const rs = sample([7, 6, 6, 6], { provisional: 1 })
    expect(rs.filter((r) => r.provisional)).toHaveLength(1)
    const agg = aggregateExecMetrics(rs)
    expect(agg).toMatchObject({ status: 'building', complete: 25, settled: 25, days: 4, provisionalExcluded: 1, header: '25 of 25 trades have complete candles' })
    const m = agg.metrics['variantA.mae']
    expect(m.n).toBe(25)
    // every trip: fills 5000 / 5000.50, entry minute and exit minute partial (low 4999.50) -> MAE [0, 0.50]
    expect(m.certainMeanPoints).toBe(0)
    expect(m.boundMeanPoints).toBe(0.5)
    expect(m.certainRangePoints).toBeNull() // building: no ±range
    expect(agg.metrics['variantA.mfe']).toMatchObject({ certainMeanPoints: 0.5, boundMeanPoints: 1 })
    expect(JSON.stringify(agg)).not.toMatch(NO_RANKING)
    expect(JSON.stringify(agg)).not.toMatch(/midpoint|"mean"/i)
  })
  it('"k of n complete" counts incomplete trips in n only; 25 over 5 days -> sample met, still no ranking or card', () => {
    const rs = sample([5, 5, 5, 5, 5], { incompleteDay: 4 })
    const agg = aggregateExecMetrics(rs)
    expect(agg).toMatchObject({ status: 'sample-met', complete: 25, settled: 26, days: 5, header: '25 of 26 trades have complete candles', byState: { complete: 25, incomplete: 1 } })
    // identical values on every trip -> the clustered range is exactly 0 and therefore withheld (never "± 0")
    expect(agg.metrics['variantA.mae'].certainRangePoints).toBeNull()
    expect(JSON.stringify(agg)).not.toMatch(NO_RANKING)
  })
})

// ---- case 13 --------------------------------------------------------------------------------------------------
// Property tests over seeded random synthetic trips, built through the parser + FIFO reconstruction.
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) }
const fmtTs = (ms) => {
  const d = new Date(ms - 5 * 3600000) // EST wall clock
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}
function randomCase(seed) {
  const r = rng(seed)
  const ri = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1))
  const sym = r() < 0.3 ? 'MESH6' : 'ESH6'
  const long = r() < 0.5
  const t0 = etMs(D, '10:00') + ri(0, 59) * 1000
  // bars: a random walk 10:00 − 60 min … 11:40, in ticks
  const bars = []
  let px = 20000
  for (let t = etMs(D, '09:00'); t < etMs(D, '11:40'); t += MIN) {
    const o = px, c = o + ri(-6, 6)
    bars.push({ t, o: o / 4, h: (Math.max(o, c) + ri(0, 4)) / 4, l: (Math.min(o, c) - ri(0, 4)) / 4, c: c / 4, v: 10 })
    px = c
  }
  const barAt = new Map(bars.map((x) => [x.t, x]))
  const priceAt = (ms) => { const x = barAt.get(Math.floor(ms / MIN) * MIN); return ri(Math.round(x.l * 4), Math.round(x.h * 4)) / 4 }
  // fills: open, then random adds / partial closes, then close the rest; distinct seconds
  const fills = []
  let t = t0, pos = 0, id = 950000000000 + seed * 100
  const add = (opening, qty) => { fills.push({ id: String(id++), opening, qty, ms: t, price: priceAt(t) }); pos += opening ? qty : -qty; t += ri(1, 240) * 1000 }
  add(true, ri(1, 3))
  for (let k = ri(0, 5); k > 0; k--) { if (r() < 0.5 || pos === 1) add(true, ri(1, 2)); else add(false, ri(1, pos - 1)) }
  add(false, pos)
  // FIFO lots, as Tradovate's Performance report pairs them
  const queue = fills.filter((f) => f.opening).map((f) => ({ f, left: f.qty }))
  const rows = []
  const B = builder()
  const opens = []
  for (const f of fills) {
    if (f.opening) { opens.push(queue.shift()); continue }
    let q = f.qty
    while (q > 0) {
      const o = opens[0], take = Math.min(q, o.left)
      const [bf, sf] = long ? [o.f, f] : [f, o.f]
      rows.push(B.lot({ sym, buyId: bf.id, sellId: sf.id, qty: take, buyPx: bf.price, sellPx: sf.price, buyTs: fmtTs(bf.ms), sellTs: fmtTs(sf.ms) }))
      o.left -= take; q -= take
      if (!o.left) opens.shift()
    }
  }
  const { trip, lots } = one(rows)
  const s = (bs, extra) => { const x = series(bs, extra); return sym.startsWith('MES') ? mes(x) : x }
  return { trip, lots, bars, s }
}

describe('§4 case 13 — invariants (seeded random synthetic trips)', () => {
  const cases = Array.from({ length: 120 }, (_, i) => randomCase(1000 + i))
  it('certain ≤ bound; MAE_i ≥ max(0, −realized_i); MFE_i ≥ max(0, realized_i); parity with pointsPerContract and gross', () => {
    let multiUnit = 0, uncertain = 0
    for (const { trip, lots, bars, s } of cases) {
      const r = run(trip, lots, [s(bars)])
      expect(r.state).toBe('complete')
      expect(r.provisional).toBe(false)
      if (r.variantA.units.length > 1) multiUnit++
      if (r.barResolutionUncertain) uncertain++
      for (const u of r.variantA.units) {
        for (const x of [u.mae, u.mfe]) { expect(Number.isInteger(x.certain) && Number.isInteger(x.bound)).toBe(true); expect(x.certain).toBeLessThanOrEqual(x.bound) }
        expect(u.mae.certain).toBeGreaterThanOrEqual(Math.max(0, -u.realizedTicks))
        expect(u.mfe.certain).toBeGreaterThanOrEqual(Math.max(0, u.realizedTicks))
      }
      for (const x of [r.variantA.mae, r.variantA.mfe, r.variantB.pathMAE, r.variantB.pathMFE, r.variantB.pathMAE.perMaxPositionContract, r.variantB.pathMFE.perMaxPositionContract]) {
        expect(x.certain).toBeLessThanOrEqual(x.bound)
        expect(x.certain).toBeGreaterThanOrEqual(0)
      }
      // the path's final open equity is the trade's gross, exactly
      expect(r.variantB.finalCents).toBe(trip.grossCents)
      expect(r.variantB.finalPointContracts).toBe(trip.grossCents / pointValueCents(trip))
      // qty-weighted realized == pointsPerContract, exactly
      expect(r.variantA.realizedPointsPerContract).toBe(tripMeasures(trip).pointsPerContract)
      // a final flat path's MFE covers a winning trade's gross, its MAE a losing one's
      expect(r.variantB.pathMFE.certain).toBeGreaterThanOrEqual(Math.max(0, r.variantB.finalTicks))
      expect(r.variantB.pathMAE.certain).toBeGreaterThanOrEqual(Math.max(0, -r.variantB.finalTicks))
      // FIFO from the legs == the CSV's own lots
      const legs = execMetricsForTrip(trip, [s(bars)], OPT)
      expect(legs.variantA.units.map((u) => [u.qty, u.entryTicks, u.exitTicks, u.inMs, u.outMs])).toEqual(r.variantA.units.map((u) => [u.qty, u.entryTicks, u.exitTicks, u.inMs, u.outMs]))
    }
    expect(multiUnit).toBeGreaterThan(30) // the generator really exercises scale-ins / outs
    expect(uncertain).toBeGreaterThan(30)
  })
  it('metrics unchanged when bars outside the trip window (pre-entry window ∪ trip ∪ longest horizon) are added or removed', () => {
    const r0 = rng(77)
    for (const { trip, lots, bars, s } of cases) {
      const lo = Math.floor(trip.entryMs / MIN) * MIN - W_PRE_DEFAULT * MIN
      const hi = Math.floor(trip.exitMs / MIN) * MIN + (Math.max(...CONTINUATION_HORIZONS) + 1) * MIN
      const inside = (x) => x.t >= lo && x.t < hi
      // adding: more bars before 09:00 and after 11:40
      const extra = [
        ...Array.from({ length: 30 }, (_, i) => ({ t: etMs(D, '08:00') + i * MIN, o: 5000, h: 5100, l: 4900, c: 5000, v: 1 })),
        ...Array.from({ length: 30 }, (_, i) => ({ t: etMs(D, '11:40') + i * MIN, o: 5000, h: 5100, l: 4900, c: 5000, v: 1 })),
      ]
      const added = [...extra.slice(0, 30), ...bars, ...extra.slice(30)]
      expect(run(trip, lots, [s(added)])).toEqual(run(trip, lots, [s(bars)]))
      // removing: with declared coverage (bars only on trades), drop random bars outside the window
      const cov = { barsOnlyOnTrades: true, coverage: [{ from: etMs(D, '09:00'), to: etMs(D, '11:40') }] }
      const thinned = bars.filter((x) => inside(x) || r0() < 0.4)
      expect(thinned.length).toBeLessThan(bars.length)
      expect(run(trip, lots, [s(thinned, cov)])).toEqual(run(trip, lots, [s(bars, cov)]))
    }
  })
})

// ---- isolation (static) ---------------------------------------------------------------------------------------
describe('isolation — execMetrics.js is reached by nothing and reaches nothing it must not', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  it('no app / UI / review file imports execMetrics.js (tests excluded)', () => {
    const offenders = walk(SRC)
      .filter((f) => /\.(js|jsx)$/.test(f) && !/\.test\.(js|jsx)$/.test(f) && !f.split(path.sep).includes('test'))
      .filter((f) => !f.endsWith(`${path.sep}execMetrics.js`))
      .filter((f) => /execMetrics/.test(fs.readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
  it('execMetrics.js imports nothing from ui / engine / session / journal / account / feed / shadow and has no network or storage primitive', () => {
    const text = fs.readFileSync(path.join(SRC, 'review', 'execMetrics.js'), 'utf8')
    const imports = [...text.matchAll(/(?:^|\n)\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
    expect(imports.sort()).toEqual(['./candlePack.js', './candles.js', './perfConfig.js', './performanceAnalytics.js'])
    for (const i of imports) expect(i).not.toMatch(/(^|\/)(ui|engine|session|journal|account|feed|shadow)\//)
    expect(text).not.toMatch(/\bimport\s*\(|\brequire\s*\(/)
    expect(text).not.toMatch(/\b(fetch|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|sendBeacon)\b/)
    expect(imports.some((i) => /react/i.test(i))).toBe(false)
  })
  it('the constants live in the module (not src/engine/config.js) and are marked for registration (O3)', () => {
    const text = fs.readFileSync(path.join(SRC, 'review', 'execMetrics.js'), 'utf8')
    expect((text.match(/\/\/ REGISTER before any real outcome is viewed \(O3\)/g) || []).length).toBeGreaterThanOrEqual(2)
    expect(fs.readFileSync(path.join(SRC, 'engine', 'config.js'), 'utf8')).not.toMatch(/W_PRE|CONTINUATION_HORIZONS/)
  })
})
