// Commission calibration: the effective rate, its evidence and its record. SYNTHETIC figures only.
import { describe, it, expect } from 'vitest'
import { emptyState, addImport } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { resolveScope } from './scope.js'
import { labFigures } from './brokerSummary.js'
import { feeRow, feeCsv, longTrip, nextId } from '../test/fixtures/feeSynthetic.js'
import {
  assessCalibration, buildCalibratedRate, buildManualRate, saveRate, deactivateRate, reactivateRate, applicableRate, rateEvidenceStatus,
  estimateFeeCents, parseRateInput, rateText, feeRatesError, cleanFeeRate, contractVolume,
} from './feeRates.js'
import { GROSS_MATCH_TOLERANCE_CENTS } from './feeConfig.js'

const TZ = 'America/New_York'
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows)
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.errors || []).toEqual([])
  return addImport(state, parsed, meta).state
}
const D1 = '2026-05-04', D2 = '2026-05-05', D3 = '2026-05-06'
const assess = (s, input, opts) => assessCalibration({ account: 'Sim A', from: D1, to: D1, grossCents: null, feesCents: null, netCents: null, rows: null, winners: null, losers: null, ...input }, deriveLab(s), s, opts)
const codes = (xs) => xs.map((x) => x.code)

describe('contract volume: completed contract round trips, never rows, fills or trips', () => {
  it('fixture 1: a single ES contract round trip is 1', () => {
    const s = imp(emptyState(), [longTrip({ day: D1 })])
    expect(contractVolume(deriveLab(s).trips).total).toBe(1)
  })
  it('fixture 2: several contracts in one round trip count by quantity (one row, one trip, 5 contracts)', () => {
    const lab = deriveLab(imp(emptyState(), [longTrip({ qty: 5, day: D1 })]))
    expect(lab.trips).toHaveLength(1)
    expect(lab.lots).toHaveLength(1)
    expect(contractVolume(lab.trips).total).toBe(5)
  })
  it('fixture 3: partial fills: a 4-lot exit matched against two entries is 4 contracts, not 2 rows or 3 fills', () => {
    const b1 = nextId(), b2 = nextId(), x = nextId()
    const lab = deriveLab(imp(emptyState(), [
      feeRow({ buy: b1, sell: x, qty: 3, bp: 5000, sp: 5002, day: D1, at: '10:00:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x, qty: 1, bp: 5001, sp: 5002, day: D1, at: '10:01:00', out: '10:05:00' }),
    ]))
    expect(lab.trips).toHaveLength(1)
    expect(lab.trips[0].fillIds).toHaveLength(3)
    expect(contractVolume(lab.trips).total).toBe(4)
  })
  const scaled = () => {
    const b1 = nextId(), b2 = nextId(), x1 = nextId(), x2 = nextId()
    return [
      feeRow({ buy: b1, sell: x1, qty: 1, bp: 5000, sp: 5003, day: D1, at: '10:00:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x1, qty: 1, bp: 5001, sp: 5003, day: D1, at: '10:01:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x2, qty: 1, bp: 5001, sp: 5004, day: D1, at: '10:01:00', out: '10:06:00' }),
    ]
  }
  it('fixture 4: scale in and scale out: entries 1+2, exits 2+1 are 3 contracts; the opening and closing sides are not added', () => {
    const lab = deriveLab(imp(emptyState(), scaled()))
    expect(lab.recon.ok).toBe(true)
    expect(lab.trips).toHaveLength(1)
    expect(lab.lots).toHaveLength(3)
    expect(contractVolume(lab.trips).total).toBe(3)
  })
  it('for whole round trips the trip quantity equals the row quantity the broker summary comparison sums', () => {
    const lab = deriveLab(imp(emptyState(), [...scaled(), longTrip({ qty: 4, day: D1, at: '11:00:00', out: '11:01:00' })]))
    expect(contractVolume(lab.trips).total).toBe(labFigures(lab, 'Sim A', D1, D1).contracts)
  })
  it('fixture 6: one instrument across expiry codes is one instrument', () => {
    const s = imp(emptyState(), [longTrip({ sym: 'ESH6', qty: 2, day: D1 }), longTrip({ sym: 'ESM6', qty: 3, day: D1, at: '11:00:00', out: '11:01:00' })])
    expect(contractVolume(deriveLab(s).trips).byRoot).toEqual({ ES: { contracts: 5, grossCents: 25000 } })
  })
  it('fixture 8: an overlapping file adds no volume', () => {
    const rows = [longTrip({ qty: 2, day: D1 }), longTrip({ qty: 3, day: D1, at: '11:00:00', out: '11:01:00' })]
    const once = imp(emptyState(), rows)
    const twice = imp(once, [...rows, longTrip({ qty: 1, day: D2 })], 'Sim A', 'wider.csv')
    expect(contractVolume(resolveScope(deriveLab(twice), twice, { kind: 'range', account: 'Sim A', from: D1, to: D1 }).trips).total).toBe(5)
  })
})

describe('exact arithmetic', () => {
  it('rounds half up in integer cents, with no floating-point drift', () => {
    expect(estimateFeeCents(3, { num: 1001, den: 2 })).toBe(1502) // 1501.5 -> 1502
    expect(estimateFeeCents(1, { num: 1, den: 3 })).toBe(0)
    expect(estimateFeeCents(2, { num: 1, den: 3 })).toBe(1)
    expect(estimateFeeCents(100, { num: 115, den: 100 })).toBe(115)
    // the product (9007199270215970) is past 2^53 and stays exact; a result too large to hold exactly is refused
    expect(estimateFeeCents(9007199, { num: 1000000030, den: 3 })).toBe(3002399756738657)
    expect(estimateFeeCents(3, { num: Number.MAX_SAFE_INTEGER, den: 1 })).toBeNull()
  })
  it('parses a typed rate exactly, up to four decimals, and refuses anything else', () => {
    expect(parseRateInput('3.725')).toEqual({ num: 745, den: 2 })
    expect(parseRateInput('$1.20')).toEqual({ num: 120, den: 1 })
    for (const bad of ['', 'abc', '-1', '0', '0.00', '1.23456', '1,5']) expect(parseRateInput(bad).error).toBeTruthy()
  })
  it('shows a rate to four decimals without changing it', () => {
    expect(rateText({ num: 9100, den: 23 })).toBe('$3.9565')
  })
})

describe('calibration evidence', () => {
  const es = () => imp(emptyState(), [longTrip({ qty: 4, pts: 2, day: D1 }), longTrip({ qty: 6, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' })]) // gross 700.00, 10 contracts
  const mixed = () => imp(emptyState(), [longTrip({ qty: 4, pts: 2, day: D1 }), longTrip({ sym: 'MESM6', qty: 10, pts: 2, day: D1, at: '11:00:00', out: '11:01:00' })]) // 400 + 100
  it('fixture 9: an exact match gives the effective rate: fees / contracts', () => {
    const r = assess(es(), { grossCents: 70000, feesCents: 4700 })
    expect(r.ok).toBe(true)
    expect(r.refusals).toEqual([])
    expect(r.figures).toMatchObject({ csvGrossCents: 70000, grossDiffCents: 0, feesCents: 4700, feesBasis: 'typed', contracts: 10, rows: 2, roots: ['ES'] })
    expect(r.rates).toEqual([{ root: 'ES', num: 470, den: 1 }])
  })
  it('gross and net alone imply the fees: gross - net, said as such', () => {
    const r = assess(es(), { grossCents: 70000, netCents: 65300 })
    expect(r.ok).toBe(true)
    expect(r.figures).toMatchObject({ feesCents: 4700, feesBasis: 'gross-minus-net' })
  })
  it('refuses when the typed gross, fees and net disagree with each other', () => {
    expect(codes(assess(es(), { grossCents: 70000, feesCents: 4700, netCents: 60000 }).refusals)).toContain('figures-disagree')
  })
  it('fixture 10: a gross mismatch beyond the tolerance is refused and shows the difference', () => {
    const r = assess(es(), { grossCents: 70125, feesCents: 4700 })
    expect(r.ok).toBe(false)
    expect(codes(r.refusals)).toEqual(['gross-mismatch'])
    expect(r.figures.grossDiffCents).toBe(-125)
    expect(r.rates).toEqual([])
  })
  it('the tolerance covers a figure typed to the whole dollar, and is smaller than the smallest trade effect (one MES tick, $1.25)', () => {
    expect(GROSS_MATCH_TOLERANCE_CENTS).toBe(50)
    const near = assess(es(), { grossCents: 70050, feesCents: 4700 })
    expect(near.ok).toBe(true)
    expect(codes(near.cautions)).toContain('gross-rounded')
    expect(assess(es(), { grossCents: 70051, feesCents: 4700 }).ok).toBe(false)
  })
  it('refuses without a gross to match: the data sets cannot be shown to be the same', () => {
    expect(codes(assess(es(), { feesCents: 4700 }).refusals)).toContain('no-gross')
  })
  it('refuses without any fee figure', () => {
    expect(codes(assess(es(), { grossCents: 70000 }).refusals)).toContain('no-fees')
  })
  it('fixture 11: another account or other dates are refused: the rows are not there', () => {
    const s = es()
    expect(codes(assess(s, { account: 'Sim B', grossCents: 70000, feesCents: 4700 }).refusals)).toContain('no-rows')
    expect(codes(assess(s, { from: D2, to: D3, grossCents: 70000, feesCents: 4700 }).refusals)).toContain('no-rows')
  })
  it('a typed row count that differs is refused; one that agrees passes', () => {
    expect(codes(assess(es(), { grossCents: 70000, feesCents: 4700, rows: 3 }).refusals)).toContain('rows-mismatch')
    expect(assess(es(), { grossCents: 70000, feesCents: 4700, rows: 2 }).ok).toBe(true)
  })
  it('weekdays inside the range with no rows are a caution, never silently complete', () => {
    const r = assess(es(), { to: D2, grossCents: 70000, feesCents: 4700 })
    expect(r.ok).toBe(true)
    expect(codes(r.cautions)).toContain('empty-weekdays')
  })
  it('fixture 13: a zero fee total is refused as a rate (a saved $0 rate would read as fabricated)', () => {
    expect(codes(assess(es(), { grossCents: 70000, feesCents: 0 }).refusals)).toContain('zero-fees')
  })
  it('fixture 12: ES and MES under one fee total are underdetermined: refused, no rate for either', () => {
    const r = assess(mixed(), { grossCents: 50000, feesCents: 3000 })
    expect(r.ok).toBe(false)
    expect(codes(r.refusals)).toEqual(['blended'])
    expect(r.rates).toEqual([])
    expect(r.figures.byRoot).toEqual({ ES: { contracts: 4, grossCents: 40000 }, MES: { contracts: 10, grossCents: 10000 } })
  })
  it('fixture 12: with one instrument given by the owner, the other is solved exactly and says so', () => {
    const r = assess(mixed(), { grossCents: 50000, feesCents: 3000 }, { known: { root: 'MES', num: 120, den: 1 } })
    expect(r.ok).toBe(true)
    expect(r.rates).toEqual([{ root: 'ES', num: 450, den: 1 }]) // (3000 - 10 x 120) / 4 = 450 cents
    expect(codes(r.cautions)).toContain('solved-with-known')
  })
  it('a known rate that leaves nothing or a negative amount for the other instrument is refused', () => {
    expect(codes(assess(mixed(), { grossCents: 50000, feesCents: 1000 }, { known: { root: 'MES', num: 120, den: 1 } }).refusals)).toContain('known-rate-too-large')
  })
  it('fixture 18: a round trip cut by the period edge is refused; one entered before the period too', () => {
    const b = nextId(), x1 = nextId(), x2 = nextId()
    const cut = imp(emptyState(), [
      feeRow({ buy: b, sell: x1, qty: 1, bp: 5000, sp: 5001, day: D1, at: '15:00:00', out: '15:30:00' }),
      feeRow({ buy: b, sell: x2, qty: 1, bp: 5000, sp: 5002, day: D1, day2: D2, at: '15:00:00', out: '10:00:00' }),
    ])
    expect(codes(assess(cut, { grossCents: 5000, feesCents: 500 }).refusals)).toContain('cut-round-trip')
    const over = imp(emptyState(), [feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5000, sp: 5001, day: D1, day2: D2, at: '15:00:00', out: '10:00:00' })])
    expect(codes(assess(over, { from: D2, to: D2, grossCents: 5000, feesCents: 500 }).refusals)).toContain('entered-before-period')
  })
  it('fixture 18: a provisional round trip keeps its exact quantity but is a caution', () => {
    const s = imp(emptyState(), [
      feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5000, sp: 5001, day: D1, at: '10:00:00', out: '10:01:00' }),
      feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5001, sp: 5002, day: D1, at: '10:01:00', out: '10:02:00' }),
    ])
    expect(deriveLab(s).trips.some((t) => t.provisional)).toBe(true)
    const r = assess(s, { grossCents: 10000, feesCents: 900 })
    expect(r.ok).toBe(true)
    expect(r.figures.contracts).toBe(2)
    expect(r.figures.provisionalTrips).toBeGreaterThan(0)
    expect(codes(r.cautions)).toContain('provisional')
  })
  it('a history that does not reconcile cannot calibrate', () => {
    const b = nextId(), x = nextId()
    let s = imp(emptyState(), [feeRow({ buy: b, sell: x, qty: 1, bp: 5000, sp: 5001, day: D1, at: '10:00:00', out: '10:01:00' })])
    s = imp(s, [feeRow({ buy: b, sell: x, qty: 1, bp: 5000, sp: 5002, day: D1, at: '10:00:00', out: '10:01:00' })], 'Sim A', 'clash.csv')
    expect(codes(assess(s, { grossCents: 5000, feesCents: 500 }).refusals)).toContain('not-reconciled')
  })
  it('a very small volume is a caution', () => {
    expect(codes(assess(es(), { grossCents: 70000, feesCents: 4700 }).cautions)).toContain('small-volume')
  })
})

describe('the rate record', () => {
  const s0 = () => imp(emptyState(), [longTrip({ qty: 4, pts: 2, day: D1 }), longTrip({ qty: 6, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' })])
  const AT = '2026-05-07T12:00:00.000Z'
  const cal = (s = s0(), fees = 4700, extra = {}) => buildCalibratedRate(assess(s, { grossCents: 70000, feesCents: fees }), { root: 'ES', id: 'fr-000000000001', approvedAt: AT, summaryId: 'bs-000000000001', ...extra })
  const manual = (o = {}) => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: 400, den: 1 }, id: 'fr-000000000002', approvedAt: AT, ...o })
  it('keeps the account, instrument, period and evidence that produced it, and validates', () => {
    const r = cal()
    expect(r).toMatchObject({ id: 'fr-000000000001', account: 'Sim A', root: 'ES', source: 'calibrated', num: 470, den: 1, appliesFrom: null, status: 'active', approvedAt: AT })
    expect(r.evidence).toMatchObject({ summaryId: 'bs-000000000001', from: D1, to: D1, csvGrossCents: 70000, brokerGrossCents: 70000, feesCents: 4700, feesBasis: 'typed', contracts: 10, rows: 2 })
    expect(feeRatesError([r])).toBeNull()
  })
  it('a rate cannot be built from a refused assessment', () => {
    expect(() => buildCalibratedRate(assess(s0(), { grossCents: 1, feesCents: 4700 }), { root: 'ES', id: 'fr-000000000001', approvedAt: AT })).toThrow()
  })
  it('validates hostile records and drops unknown keys', () => {
    const r = cal()
    expect(feeRatesError(undefined)).toBeNull()
    for (const bad of [{ ...r, id: 'x' }, { ...r, root: 'ZB' }, { ...r, num: -1 }, { ...r, num: 0 }, { ...r, den: 0 }, { ...r, num: 1.5 }, { ...r, account: '' }, { ...r, status: 'maybe' }, { ...r, source: 'broker' }, { ...r, appliesFrom: 'soon' }, { ...r, approvedAt: 'never' }, { ...r, evidence: null }]) {
      expect(feeRatesError([bad])).toBeTruthy()
    }
    expect(feeRatesError([r, r])).toBeTruthy()
    expect(cleanFeeRate({ ...r, surprise: 1 })).not.toHaveProperty('surprise')
    const m = manual({ root: 'MES', rate: { num: 120, den: 1 } })
    expect(m).toMatchObject({ source: 'manual', evidence: null })
    expect(feeRatesError([m])).toBeNull()
  })
  it('fixture 19: saving a rate for the same account, instrument and start replaces the old one, which stays on record inactive', () => {
    const list = saveRate([cal()], manual({ approvedAt: '2026-05-08T12:00:00.000Z' }))
    expect(list.map((r) => [r.id, r.status])).toEqual([['fr-000000000001', 'inactive'], ['fr-000000000002', 'active']])
    expect(list[0].endedAt).toBe('2026-05-08T12:00:00.000Z')
    expect(applicableRate(list, 'Sim A', 'ES', D1).id).toBe('fr-000000000002')
  })
  it('fixture 19: deactivate and reactivate', () => {
    const a = cal()
    const off = deactivateRate([a], a.id, '2026-05-08T12:00:00.000Z')
    expect(off[0].status).toBe('inactive')
    expect(applicableRate(off, 'Sim A', 'ES', D1)).toBeNull()
    const on = reactivateRate(off, a.id, '2026-05-09T12:00:00.000Z')
    expect(on[0]).toMatchObject({ status: 'active', endedAt: null })
    expect(applicableRate(on, 'Sim A', 'ES', D1).id).toBe(a.id)
  })
  it('reactivating an old rate ends whichever rate took its place', () => {
    const a = cal()
    const list = saveRate([a], manual({ approvedAt: '2026-05-08T12:00:00.000Z' }))
    const back = reactivateRate(list, a.id, '2026-05-09T12:00:00.000Z')
    expect(back.map((r) => [r.id, r.status])).toEqual([['fr-000000000001', 'active'], ['fr-000000000002', 'inactive']])
  })
  it('never applies across an account or an instrument; a later start applies from that day only', () => {
    const a = manual({ id: 'fr-000000000001' })
    const later = manual({ rate: { num: 500, den: 1 }, appliesFrom: D2 })
    const list = saveRate([a], later)
    expect(applicableRate(list, 'Sim B', 'ES', D1)).toBeNull()
    expect(applicableRate(list, 'Sim A', 'MES', D1)).toBeNull()
    expect(applicableRate(list, 'Sim A', 'ES', D1).id).toBe(a.id)
    expect(applicableRate(list, 'Sim A', 'ES', D2).id).toBe(later.id)
    expect(list.every((r) => r.status === 'active')).toBe(true)
  })
  it('a calibrated rate whose evidence no longer matches the rows is reported as changed; a manual rate has none to check', () => {
    const s = s0()
    const r = cal(s, 4700, { summaryId: null })
    expect(rateEvidenceStatus(r, deriveLab(s), s).ok).toBe(true)
    const more = imp(s, [longTrip({ qty: 2, pts: 1, day: D1, at: '12:00:00', out: '12:01:00' })], 'Sim A', 'more.csv')
    const st = rateEvidenceStatus(r, deriveLab(more), more)
    expect(st.ok).toBe(false)
    expect(st.code).toBe('evidence-changed')
    expect(rateEvidenceStatus(manual(), deriveLab(more), more).ok).toBe(true)
  })
})
