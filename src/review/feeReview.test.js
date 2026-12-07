// Independent-review repairs: each test is a scenario the financial, isolation or backup review reproduced. SYNTHETIC only.
import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setDayFee, setBrokerSummaries, setFeeRates, setExternal } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { resolveScope, wholeDays } from './scope.js'
import { reconcileSummary } from './brokerSummary.js'
import { feeRow, feeCsv, longTrip, nextId } from '../test/fixtures/feeSynthetic.js'
import { assessCalibration, buildCalibratedRate, buildManualRate, rateEvidenceStatus, periodFacts, summaryMatch, summariesReplacedBy, feeRatesError, feeRateError, parseRateInput, saveRate } from './feeRates.js'
import { feeTiles } from '../ui/review/OverviewSection.jsx'
import { withoutWholeHistoryFigures } from './reportFigures.js'
import { feeLedger, cutFeeView, feeViewForScope, feeViewForRange } from './feeView.js'

const TZ = 'America/New_York'
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows)
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.errors || []).toEqual([])
  return addImport(state, parsed, meta).state
}
const D = (n) => `2026-05-${String(n).padStart(2, '0')}`
const AT = '2026-05-07T12:00:00.000Z'
const all = (s, a = 'Sim A') => feeLedger(deriveLab(s), s, a)
const summary = (o) => ({ id: 'bs-000000000001', account: 'Sim A', from: D(4), to: D(5), rows: null, grossCents: null, feesCents: null, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
const manual = (cents, o = {}) => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: cents, den: 1 }, id: 'fr-000000000009', approvedAt: AT, ...o })
const codes = (xs) => xs.map((x) => x.code)
const assess = (s, input) => assessCalibration({ account: 'Sim A', from: D(4), to: D(4), grossCents: null, feesCents: null, netCents: null, rows: null, winners: null, losers: null, ...input }, deriveLab(s), s)

describe('actual precedence holds in every view (review HIGH)', () => {
  const three = () => imp(emptyState(), [longTrip({ qty: 10, pts: 1, day: D(4) }), longTrip({ qty: 10, pts: 1, day: D(5) }), longTrip({ qty: 10, pts: 1, day: D(6) })])
  it('a summary wider than the traded days still stands: a cut to the traded days keeps the actual figure', () => {
    const s = setFeeRates(setBrokerSummaries(three(), [summary({ from: D(1), to: D(29), grossCents: 150000, feesCents: 15000 })]), [manual(400)])
    const v = cutFeeView(all(s), { from: D(4), to: D(6) })
    expect(v).toMatchObject({ state: 'actual', feesCents: 15000, actualNetCents: 135000 })
  })
  it('the summary wins over a typed fee in every view that holds it, so the parts equal the whole', () => {
    let s = setBrokerSummaries(three(), [summary({ grossCents: 100000, feesCents: 1000 })])
    s = setFeeRates(setDayFee(s, D(5), 30), [manual(160)])
    const whole = all(s)
    const a = cutFeeView(whole, { from: D(4), to: D(5) }), b = cutFeeView(whole, { from: D(6), to: D(6) })
    expect(whole.feesCents).toBe(a.feesCents + b.feesCents)
    expect(a).toMatchObject({ state: 'actual', feesCents: 1000 })
    expect(whole.days.find((d) => d.day === D(5))).toMatchObject({ provenance: 'actual-period', typedFeesCents: 30 })
    expect(whole.limitations.map((l) => l.code)).toContain('typed-inside-period')
  })
  it('two summaries that contradict stay unused even when a scope holds only one of them', () => {
    const s = setBrokerSummaries(three(), [summary({ from: D(4), to: D(4), grossCents: 50000, feesCents: 1000 }), summary({ id: 'bs-000000000002', grossCents: 100000, feesCents: 50000 })])
    const lab = deriveLab(s)
    expect(all(s).blocks).toEqual([])
    expect(feeViewForScope(lab, s, resolveScope(lab, s, { kind: 'range', account: 'Sim A', from: D(4), to: D(4) })).state).toBe('unknown')
    expect(feeViewForRange(lab, s, 'Sim A', D(4), D(4)).state).toBe('unknown')
  })
  it('two summaries of one set of trades with the same fees are one, whatever their dates', () => {
    const s = setBrokerSummaries(imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D(4) })]), [summary({ from: D(4), to: D(4), grossCents: 5000, feesCents: 800 }), summary({ id: 'bs-000000000002', from: D(1), to: D(29), grossCents: 5000, feesCents: 800 })])
    expect(all(s)).toMatchObject({ state: 'actual', feesCents: 800 })
  })
  it('coverage keeps typed and broker money apart', () => {
    let s = setBrokerSummaries(three(), [summary({ from: D(4), to: D(4), grossCents: 50000, feesCents: 800 })])
    s = setDayFee(s, D(5), 200)
    s = setFeeRates(s, [manual(100)])
    expect(all(s).coverage).toMatchObject({ summaryFeesCents: 800, typedFeesCents: 200, actualFeesCents: 1000, estimatedFeesCents: 1000 })
  })
})

describe('evidence (review HIGH / MEDIUM)', () => {
  it('a trade entered inside the period and closed after it is refused, like its mirror', () => {
    const s = imp(emptyState(), [
      longTrip({ qty: 1, pts: 1, day: D(4) }),
      feeRow({ buy: nextId(), sell: nextId(), qty: 9, bp: 5000, sp: 5001, day: D(4), at: '17:50:00', out: '18:10:00' }), // exits after the 18:00 roll: next trading day
    ])
    const r = assess(s, { grossCents: 5000, feesCents: 2350 })
    expect(r.ok).toBe(false)
    expect(codes(r.refusals)).toContain('carried-past-period')
    expect(summaryMatch(summary({ from: D(4), to: D(4), grossCents: 5000, feesCents: 2350 }), deriveLab(s), s).ok).toBe(false)
  })
  it('fees implied from a rounded gross are refused: gross - net would carry the rounding', () => {
    const s = imp(emptyState(), [longTrip({ qty: 9, pts: 0.25, day: D(4) })]) // +112.50
    const r = assess(s, { grossCents: 11300, netCents: 10800 })
    expect(codes(r.refusals)).toContain('implied-from-rounded')
    expect(assess(s, { grossCents: 11300, feesCents: 500 }).ok).toBe(true)
  })
  it('negative implied fees have their own message', () => {
    const s = imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D(4) })])
    expect(codes(assess(s, { grossCents: 5000, netCents: 6000 }).refusals)).toEqual(['negative-fees'])
  })
  it('without a typed row count the owner is told gross alone cannot see a missing break-even trade', () => {
    const s = imp(emptyState(), [longTrip({ qty: 5, pts: 1, day: D(4) })])
    expect(codes(assess(s, { grossCents: 25000, feesCents: 4000 }).cautions)).toContain('rows-not-checked')
    expect(codes(assess(s, { grossCents: 25000, feesCents: 4000, rows: 1 }).cautions)).not.toContain('rows-not-checked')
  })
  it('integration review M1: a summary corrected in gross, rows or dates stops its rate, not only a changed fee', () => {
    const base = imp(emptyState(), [longTrip({ qty: 7, pts: 1, day: D(4) })])
    const sum = summary({ from: D(4), to: D(4), grossCents: 35000, feesCents: 7000 })
    const withSum = setBrokerSummaries(base, [sum])
    const rate = buildCalibratedRate(assessCalibration({ ...sum }, deriveLab(withSum), withSum), { root: 'ES', id: 'fr-000000000009', approvedAt: AT, summaryId: sum.id })
    for (const changed of [{ grossCents: 70000 }, { rows: 99 }, { winners: 7 }, { from: D(3) }]) {
      const s = setFeeRates(setBrokerSummaries(base, [{ ...sum, ...changed }]), [rate])
      expect(rateEvidenceStatus(rate, deriveLab(s), s)).toMatchObject({ ok: false, code: 'evidence-removed' })
    }
  })
  it('integration review L1 / L2: a rate under one cent or over $1,000 is refused, typed or restored', () => {
    const s = imp(emptyState(), [longTrip({ qty: 30, pts: 1, day: D(4) })])
    expect(codes(assess(s, { grossCents: 150000, feesCents: 10 }).refusals)).toContain('rate-out-of-bounds')
    const m = (num, den) => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num, den }, id: 'fr-000000000010', approvedAt: AT })
    expect(feeRateError(m(1, 3))).toBeTruthy()
    expect(feeRateError(m(900719925474099, 1))).toBeTruthy()
    expect(feeRateError(m(100000, 1))).toBeNull()
    expect(feeRateError(m(1, 1))).toBeNull()
  })
  it('integration review M3: a legacy report fee is never silently ignored: the view says it is not used, and any cut keeps saying so', () => {
    const s = setExternal(imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D(4) })]), { reportFeesCents: 1234 })
    const v = feeLedger(deriveLab(s), s, 'Sim A')
    expect(v.limitations.map((l) => l.code)).toContain('report-fee-not-used')
    expect(cutFeeView(v, { from: D(4), to: D(4) }).limitations.map((l) => l.code)).toContain('report-fee-not-used')
    const shown = withoutWholeHistoryFigures(s) // the view every Lab computation uses: the fee is hidden from it, its existence is not
    expect(feeLedger(deriveLab(shown), shown, 'Sim A').limitations.map((l) => l.code)).toContain('report-fee-not-used')
  })
  it('a rate stops applying when its broker summary is removed or corrected', () => {
    const base = imp(emptyState(), [longTrip({ qty: 7, pts: 1, day: D(4) })])
    const sum = summary({ from: D(4), to: D(4), grossCents: 35000, feesCents: 7000 })
    const withSum = setBrokerSummaries(base, [sum])
    const rate = buildCalibratedRate(assessCalibration({ ...sum }, deriveLab(withSum), withSum), { root: 'ES', id: 'fr-000000000001', approvedAt: AT, summaryId: sum.id })
    const s = setFeeRates(withSum, [rate])
    expect(rateEvidenceStatus(rate, deriveLab(s), s).ok).toBe(true)
    const removed = setBrokerSummaries(s, [])
    expect(rateEvidenceStatus(rate, deriveLab(removed), removed)).toMatchObject({ ok: false, code: 'evidence-removed' })
    const corrected = setBrokerSummaries(s, [{ ...sum, feesCents: 700 }])
    expect(rateEvidenceStatus(rate, deriveLab(corrected), corrected)).toMatchObject({ ok: false, code: 'evidence-removed' })
    const later = imp(removed, [longTrip({ qty: 1, day: D(5) })], 'Sim A', 'later.csv')
    expect(all(later).state).toBe('unknown')
  })
})

describe('the fast period facts agree with the existing engines', () => {
  it('same rows, gross, counts, trips and cut trips as reconcileSummary and resolveScope', () => {
    const b = nextId(), x1 = nextId(), x2 = nextId()
    const s = imp(emptyState(), [
      longTrip({ qty: 2, pts: 1, day: D(4) }), longTrip({ qty: 1, pts: -1, day: D(4), at: '11:00:00', out: '11:01:00' }), longTrip({ sym: 'MESM6', qty: 3, pts: 1, day: D(5) }),
      feeRow({ buy: b, sell: x1, qty: 1, bp: 5000, sp: 5001, day: D(5), at: '15:00:00', out: '15:30:00' }),
      feeRow({ buy: b, sell: x2, qty: 1, bp: 5000, sp: 5002, day: D(5), day2: D(6), at: '15:00:00', out: '10:00:00' }),
    ])
    const lab = deriveLab(s)
    for (const [from, to] of [[D(4), D(4)], [D(4), D(5)], [D(5), D(6)], [D(1), D(29)], [D(10), D(11)]]) {
      const f = periodFacts(lab, 'Sim A', from, to)
      const r = reconcileSummary({ id: 'x', account: 'Sim A', from, to, rows: null, grossCents: null, feesCents: null, netCents: null, winners: null, losers: null }, lab)
      const res = resolveScope(lab, s, { kind: 'range', account: 'Sim A', from, to })
      expect({ rows: f.rows, gross: f.grossCents, w: f.winners, l: f.losers, days: f.days }).toEqual({ rows: r.lab.rows, gross: r.lab.grossCents, w: r.lab.winners, l: r.lab.losers, days: r.lab.days })
      expect(f.trips.map((t) => t.tripKey).sort()).toEqual(res.trips.map((t) => t.tripKey).sort())
      expect(f.partialTrips).toBe(res.partialTrips.length)
    }
    expect(wholeDays).toBeTruthy()
  })
})

describe('cost and shape', () => {
  const big = () => {
    const rows = []
    for (let d = 0; d < 100; d++) {
      const day = new Date(Date.UTC(2026, 0, 5 + d)).toISOString().slice(0, 10)
      for (let i = 0; i < 20; i++) rows.push(longTrip({ day, at: `${String(9 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00`, out: `${String(9 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10 + 5).padStart(2, '0')}:00` }))
    }
    return imp(emptyState(), rows)
  }
  it('2,000 rows with ten summaries: the overlay stays small and a second read is free', () => {
    const base = big()
    const list = Array.from({ length: 10 }, (_, i) => summary({ id: `bs-00000000000${i}`, from: '2026-01-05', to: '2026-01-05', grossCents: 100000 + i, feesCents: 100 }))
    const s = setBrokerSummaries(base, list)
    const d0 = performance.now()
    const lab = deriveLab(s)
    const derive = performance.now() - d0 // the same machine under the same load: a suite running in parallel slows both
    const t0 = performance.now()
    const a = feeLedger(lab, s, 'Sim A')
    const t1 = performance.now()
    const b = feeLedger(lab, s, 'Sim A')
    const t2 = performance.now()
    expect(a.contracts).toBe(2000)
    expect(b).toBe(a)
    expect(t1 - t0).toBeLessThan(Math.max(1500, derive * 3))
    expect(t2 - t1).toBeLessThan(5)
  }, 60000)
  it('a ledger survives the JSON round trip of the Lab bridge, and can still be cut', () => {
    const s = setFeeRates(imp(emptyState(), [longTrip({ qty: 2, day: D(4) }), longTrip({ qty: 3, day: D(5) })]), [manual(100)])
    const led = all(s)
    const copy = JSON.parse(JSON.stringify(led))
    expect(cutFeeView(copy, { from: D(5), to: D(5) })).toMatchObject({ state: 'estimated', feesCents: 300 })
    expect(cutFeeView(copy, { from: D(5), to: D(5) }).days).toEqual(cutFeeView(led, { from: D(5), to: D(5) }).days)
  })
})

describe('validator (review LOW)', () => {
  const r = manual(400)
  it('refuses arrays where strings belong, an impossible date, two active rates in one slot, and a rate under one cent', () => {
    for (const bad of [{ ...r, id: [r.id] }, { ...r, appliesFrom: [D(4)] }, { ...r, appliesFrom: '2026-99-99' }, { ...r, approvedAt: `${AT} (${'x'.repeat(100)})` }]) expect(feeRatesError([bad])).toBeTruthy()
    expect(feeRatesError([r, { ...r, id: 'fr-000000000008' }])).toBeTruthy()
    expect(feeRatesError(saveRate([r], { ...r, id: 'fr-000000000008' }))).toBeNull()
    expect(parseRateInput('0.0001').error).toBeTruthy()
    expect(parseRateInput('99999999999999999999.99').error).toMatch(/too large/)
  })
  it('a calibrated rate must equal its own evidence', () => {
    const s = imp(emptyState(), [longTrip({ qty: 10, pts: 1, day: D(4) })])
    const c = buildCalibratedRate(assess(s, { grossCents: 50000, feesCents: 4700 }), { root: 'ES', id: 'fr-000000000001', approvedAt: AT })
    expect(feeRatesError([c])).toBeNull()
    expect(feeRatesError([{ ...c, num: 1 }])).toMatch(/evidence/)
  })
})

describe('re-review repairs', () => {
  const carried = () => imp(emptyState(), [
    longTrip({ qty: 1, pts: 1, day: D(4) }),
    feeRow({ buy: nextId(), sell: nextId(), qty: 9, bp: 5000, sp: 5001, day: D(4), at: '17:50:00', out: '18:10:00' }),
  ])
  it('the Overview tiles say unknown whenever the selector does, even if the older summary rule would fit', () => {
    const s = setBrokerSummaries(carried(), [summary({ from: D(4), to: D(4), rows: 1, grossCents: 5000, feesCents: 800 })])
    const lab = deriveLab(s), res = resolveScope(lab, s, { kind: 'range', account: 'Sim A', from: D(4), to: D(4) })
    const fv = feeViewForScope(lab, s, res)
    expect(fv.state).toBe('unknown')
    const t = feeTiles({ netCents: 4200, fees: { mode: 'report', feesCents: 800 } }, 'from your broker summary', fv)
    expect(t.fees.value).toBe('unknown')
    expect(t.net.value).toBe('unknown')
  })
  it('the source line names a summary only when that summary is the figure', () => {
    const s0 = imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D(4) }), longTrip({ qty: 1, pts: 1, day: D(5) })])
    const s = setDayFee(setBrokerSummaries(s0, [summary({ from: D(4), to: D(4), grossCents: 5000, feesCents: 100 })]), D(5), 200)
    const fv = all(s)
    const t = feeTiles({ netCents: null, fees: { mode: 'none' } }, 'from your broker summary (x)', fv, 'bs-00000000000f')
    expect(t.fees.sub).not.toMatch(/\(x\)/)
    expect(t.fees.sub).toMatch(/\$1\.00 from your broker summary .* \$2\.00 you typed/)
  })
  it('a typed $0 is never credited to a broker summary', () => {
    const s = setFeeRates(setDayFee(imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) })]), D(4), 0), [manual(100)])
    expect(feeTiles({ netCents: null, fees: { mode: 'none' } }, null, all(s)).fees.sub).toMatch(/^\$0\.00 you typed/)
  })
  it('only a summary that would really clash is superseded: never a fee-less or a refused one, and not another account', () => {
    const s = imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D(4) }), longTrip({ qty: 1, pts: 1, day: D(5) })])
    const lab = deriveLab(s)
    const input = { account: 'Sim A', from: D(4), to: D(4) }
    const feeless = summary({ id: 'bs-00000000000a', from: D(1), to: D(29), rows: 2, grossCents: 10000, note: 'month' })
    const wrongGross = summary({ id: 'bs-00000000000b', from: D(4), to: D(4), grossCents: 99900, feesCents: 900 })
    const other = summary({ id: 'bs-00000000000c', account: 'Sim B', from: D(4), to: D(4), grossCents: 5000, feesCents: 900 })
    const agrees = summary({ id: 'bs-00000000000d', from: D(4), to: D(4), grossCents: 5000, feesCents: 470 })
    const clashes = summary({ id: 'bs-00000000000e', from: D(4), to: D(5), grossCents: 10000, feesCents: 900 })
    const got = summariesReplacedBy(input, 470, [feeless, wrongGross, other, agrees, clashes], lab)
    expect(got.map((x) => x.id)).toEqual(['bs-00000000000e'])
  })
  it('a rate stops when a later import makes its evidence refusable (a trade carried past the period)', () => {
    const base = imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D(4) })])
    const r = buildCalibratedRate(assess(base, { grossCents: 5000, feesCents: 470 }), { root: 'ES', id: 'fr-000000000001', approvedAt: AT })
    const later = imp(base, [feeRow({ buy: nextId(), sell: nextId(), qty: 9, bp: 5000, sp: 5001, day: D(4), at: '17:50:00', out: '18:10:00' })], 'Sim A', 'late.csv')
    expect(rateEvidenceStatus(r, deriveLab(later), later)).toMatchObject({ ok: false, code: 'evidence-changed' })
  })
  it('a suspended rate gives its own reason', () => {
    const base = imp(emptyState(), [longTrip({ qty: 7, pts: 1, day: D(4) })])
    const sum = summary({ from: D(4), to: D(4), grossCents: 35000, feesCents: 7000 })
    const withSum = setBrokerSummaries(base, [sum])
    const r = buildCalibratedRate(assessCalibration({ ...sum }, deriveLab(withSum), withSum), { root: 'ES', id: 'fr-000000000001', approvedAt: AT, summaryId: sum.id })
    const v = all(setBrokerSummaries(setFeeRates(withSum, [r]), []))
    expect(v.limitations.find((l) => l.code === 'rate-evidence-changed').text).toMatch(/was removed/)
  })
  it('an implied fee too large to hold exactly is refused at assessment', () => {
    const s = imp(emptyState(), [longTrip({ qty: 1, pts: 6, day: D(4) })])
    expect(assess(s, { grossCents: 30000, netCents: -9007199254740000 }).ok).toBe(false)
  })
})
