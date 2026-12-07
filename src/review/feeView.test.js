// The fee selector: which fees a set of trades has, and where they come from. SYNTHETIC figures only.
import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setDayFee, setBrokerSummaries, setFeeRates, feeRatesOf } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { resolveScope, scopedAnalytics } from './scope.js'
import { labDayCounts } from './dayCounts.js'
import { journalCandidates } from './journalCandidates.js'
import { labTripNotes } from './tripNotesOut.js'
import { summaryForScope } from './brokerSummary.js'
import { executionSnapshot } from './executionSnapshot.js'
import { feeRow, feeCsv, longTrip, nextId } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate, buildCalibratedRate, assessCalibration, saveRate, deactivateRate } from './feeRates.js'
import { feeViewForScope, feeLedger, cutFeeView, feeViewForRange, FEE_STATES, feeLabels } from './feeView.js'

const TZ = 'America/New_York'
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows)
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.errors || []).toEqual([])
  return addImport(state, parsed, meta).state
}
const D1 = '2026-05-04', D2 = '2026-05-05', D3 = '2026-05-06'
const AT = '2026-05-07T12:00:00.000Z'
let n = 1
const rid = () => `fr-${String(n++).padStart(12, '0')}`
const rate = (cents, o = {}) => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: cents, den: 1 }, id: rid(), approvedAt: AT, ...o })
const withRates = (s, ...rs) => setFeeRates(s, rs.reduce((l, r) => saveRate(l, r), []))
const all = (s, account = 'Sim A') => feeLedger(deriveLab(s), s, account)
const three = () => imp(emptyState(), [
  longTrip({ qty: 2, pts: 2, day: D1 }), // +200, 2 contracts
  longTrip({ qty: 3, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' }), // +150, 3
  longTrip({ qty: 1, pts: -2, day: D2 }), // -100, 1
  longTrip({ qty: 4, pts: 1, day: D3 }), // +200, 4
]) // gross +450.00, 10 contracts

describe('unknown stays unknown', () => {
  it('no rate and no fee: fees and net unknown, never $0', () => {
    const v = all(three())
    expect(v.state).toBe('unknown')
    expect(v).toMatchObject({ grossCents: 45000, contracts: 10, feesCents: null, actualNetCents: null, estimatedNetCents: null })
    expect(v.days.every((d) => d.provenance === 'unknown' && d.feesCents === null)).toBe(true)
    expect(feeLabels(v.state)).toEqual({ fees: 'Fees unknown', net: 'Net P&L unknown' })
  })
  it('a history that does not reconcile gives nothing', () => {
    const b = nextId(), x = nextId()
    let s = imp(emptyState(), [feeRow({ buy: b, sell: x, qty: 1, bp: 5000, sp: 5001, day: D1, at: '10:00:00', out: '10:01:00' })])
    s = imp(s, [feeRow({ buy: b, sell: x, qty: 1, bp: 5000, sp: 5002, day: D1, at: '10:00:00', out: '10:01:00' })], 'Sim A', 'clash.csv')
    const v = all(withRates(s, rate(400)))
    expect(v.status).toBe('withheld')
    expect(v.state).toBe('unknown')
    expect(v.feesCents).toBeNull()
  })
})

describe('estimated', () => {
  it('fixture 1 / 2: contracts x rate, per day, labelled estimated, with the rate named', () => {
    const r = rate(450)
    const v = all(withRates(three(), r))
    expect(v.state).toBe('estimated')
    expect(v.feesCents).toBe(4500)
    expect(v.estimatedNetCents).toBe(40500)
    expect(v.actualNetCents).toBeNull()
    expect(v.days.map((d) => [d.day, d.contracts, d.feesCents, d.estimatedNetCents, d.provenance])).toEqual([
      [D1, 5, 2250, 32750, 'estimated'], [D2, 1, 450, -10450 + 0, 'estimated'], [D3, 4, 1800, 18200, 'estimated'],
    ].map(([a, b, c, , e], i) => [a, b, c, [32750, -10450, 18200][i], e]))
    expect(v.rates.map((x) => x.id)).toEqual([r.id])
    expect(feeLabels('estimated')).toEqual({ fees: 'Estimated fees', net: 'Estimated net P&L' })
  })
  it('fixture 22: the days add up to the period, across days, whatever the fraction', () => {
    const s = withRates(three(), buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: 10000, den: 23 }, id: rid(), approvedAt: AT }))
    const v = all(s)
    expect(v.feesCents).toBe(v.days.reduce((a, d) => a + d.feesCents, 0))
    expect(v.estimatedNetCents).toBe(v.days.reduce((a, d) => a + d.estimatedNetCents, 0))
    expect(v.grossCents - v.feesCents).toBe(v.estimatedNetCents)
    // deterministic: the same input gives the same output
    expect(all(s)).toEqual(v)
  })
  it('fixture 14 / 15: fees past a small winner and a gross winner turned net loser; win/loss stays gross and unchanged', () => {
    const s = imp(emptyState(), [longTrip({ qty: 3, pts: 0.25, day: D1 })]) // +37.50 on 3 contracts
    const v = all(withRates(s, rate(1500))) // $45.00 of estimated fees
    expect(v.days[0]).toMatchObject({ grossCents: 3750, feesCents: 4500, estimatedNetCents: -750 })
    const lab = deriveLab(withRates(s, rate(1500)))
    expect(lab.analytics.overview.wins).toBe(1)
    expect(lab.analytics.overview.losses).toBe(0)
    expect(lab.trips[0].grossCents).toBe(3750)
  })
  it('fixture 5: ES and MES each use their own rate; a day missing one is not called complete', () => {
    const s = imp(emptyState(), [longTrip({ qty: 2, pts: 1, day: D1 }), longTrip({ sym: 'MESM6', qty: 5, pts: 2, day: D1, at: '11:00:00', out: '11:01:00' }), longTrip({ qty: 1, pts: 1, day: D2 })])
    const both = all(withRates(s, rate(450), rate(120, { root: 'MES' })))
    expect(both.state).toBe('estimated')
    expect(both.days[0].byRoot).toMatchObject({ ES: { contracts: 2, feesCents: 900 }, MES: { contracts: 5, feesCents: 600 } })
    expect(both.feesCents).toBe(900 + 600 + 450)
    const esOnly = all(withRates(s, rate(450)))
    expect(esOnly.state).toBe('unknown')
    expect(esOnly.feesCents).toBeNull()
    expect(esOnly.estimatedNetCents).toBeNull()
    expect(esOnly.knownFeesCents).toBe(450) // only what could be estimated: the ES-only day
    expect(esOnly.days[0]).toMatchObject({ provenance: 'unknown', missingRoots: ['MES'] })
    expect(esOnly.coverage).toMatchObject({ days: 2, estimatedDays: 1, unknownDays: 1, contractsUnknown: 7 })
    expect(esOnly.limitations.map((l) => l.code)).toContain('partial')
  })
  it('fixture 7: a rate never crosses to another account', () => {
    const s = imp(imp(emptyState(), [longTrip({ qty: 2, day: D1 })], 'Sim A'), [longTrip({ qty: 3, day: D1, at: '12:00:00', out: '12:01:00' })], 'Sim B', 'b.csv')
    const x = withRates(s, rate(450))
    expect(all(x, 'Sim A').state).toBe('estimated')
    expect(all(x, 'Sim B').state).toBe('unknown')
    expect(all(x, 'Sim B').feesCents).toBeNull()
  })
  it('fixture 8: overlapping imports charge once', () => {
    const rows = [longTrip({ qty: 2, day: D1 }), longTrip({ qty: 3, day: D1, at: '11:00:00', out: '11:01:00' })]
    const once = withRates(imp(emptyState(), rows), rate(450))
    const twice = imp(once, rows.concat(longTrip({ qty: 1, day: D2 })), 'Sim A', 'wider.csv')
    expect(all(once).feesCents).toBe(2250)
    expect(cutFeeView(all(twice), { from: D1, to: D1 }).feesCents).toBe(2250)
  })
  it('fixture 3 / 4: a scaled position is charged per contract once', () => {
    const b1 = nextId(), b2 = nextId(), x1 = nextId(), x2 = nextId()
    const s = imp(emptyState(), [
      feeRow({ buy: b1, sell: x1, qty: 1, bp: 5000, sp: 5003, day: D1, at: '10:00:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x1, qty: 1, bp: 5001, sp: 5003, day: D1, at: '10:01:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x2, qty: 1, bp: 5001, sp: 5004, day: D1, at: '10:01:00', out: '10:06:00' }),
    ])
    expect(all(withRates(s, rate(450))).feesCents).toBe(1350)
  })
  it('fixture 18: provisional trades keep their exact volume and are disclosed', () => {
    const s = imp(emptyState(), [
      feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5000, sp: 5001, day: D1, at: '10:00:00', out: '10:01:00' }),
      feeRow({ buy: nextId(), sell: nextId(), qty: 2, bp: 5001, sp: 5002, day: D1, at: '10:01:00', out: '10:02:00' }),
    ])
    const v = all(withRates(s, rate(450)))
    expect(v.state).toBe('estimated')
    expect(v.feesCents).toBe(1350)
    expect(v.coverage.provisionalTrips).toBeGreaterThan(0)
    expect(v.limitations.map((l) => l.code)).toContain('provisional')
  })
  it('fixture 19: deactivating the rate returns the days to unknown', () => {
    const r = rate(450)
    const s = withRates(three(), r)
    const off = setFeeRates(s, deactivateRate(feeRatesOf(s), r.id, AT))
    expect(all(off).state).toBe('unknown')
    expect(all(off).feesCents).toBeNull()
  })
  it('fixture 21: a new rate changes the estimates and names itself; no stored row, fee or day count changes', () => {
    const a = rate(450), b = rate(500, { approvedAt: '2026-05-08T12:00:00.000Z' })
    const before = withRates(three(), a)
    const after = setFeeRates(before, saveRate(feeRatesOf(before), b))
    expect(all(before).feesCents).toBe(4500)
    expect(all(after).feesCents).toBe(5000)
    expect(all(after).rates.map((x) => x.id)).toEqual([b.id])
    expect(after.lots).toBe(before.lots)
    expect(after.external).toBe(before.external)
  })
  it('a rate with a later start leaves earlier days unknown', () => {
    const v = all(withRates(three(), rate(450, { appliesFrom: D2 })))
    expect(v.days.map((d) => d.provenance)).toEqual(['unknown', 'estimated', 'estimated'])
    expect(v.state).toBe('unknown')
  })
  it('a calibrated rate stops applying when its evidence no longer matches the saved rows, and says so', () => {
    const base = imp(emptyState(), [longTrip({ qty: 10, pts: 1, day: D1 })]) // +500
    const lab = deriveLab(base)
    const assessed = assessCalibration({ account: 'Sim A', from: D1, to: D1, grossCents: 50000, feesCents: 4700, netCents: null, rows: null, winners: null, losers: null }, lab, base)
    const r = buildCalibratedRate(assessed, { root: 'ES', id: rid(), approvedAt: AT })
    const s = withRates(base, r)
    expect(all(s).state).toBe('estimated')
    const more = imp(s, [longTrip({ qty: 1, day: D1, at: '11:00:00', out: '11:01:00' })], 'Sim A', 'late.csv')
    const v = all(more)
    expect(v.state).toBe('unknown')
    expect(v.limitations.map((l) => l.code)).toContain('rate-evidence-changed')
  })
})

describe('actual takes precedence', () => {
  it('fixture 13: a typed $0 is a real figure: user-supplied, net = gross', () => {
    const s = setDayFee(imp(emptyState(), [longTrip({ qty: 2, pts: 2, day: D1 })]), D1, 0)
    const v = all(s)
    expect(v.state).toBe('actual')
    expect(v).toMatchObject({ feesCents: 0, actualNetCents: 20000, estimatedNetCents: null })
    expect(v.days[0]).toMatchObject({ provenance: 'actual', source: 'typed', feesCents: 0 })
    expect(feeLabels('actual', { typedOnly: true })).toEqual({ fees: 'User-supplied fees', net: 'Net P&L' })
  })
  it('fixture 16: a typed day fee supersedes the estimate for that day, and the estimate stays visible beside nothing', () => {
    let s = withRates(three(), rate(450))
    s = setDayFee(setDayFee(setDayFee(s, D1, 1000), D2, 200), D3, 300)
    const v = all(s)
    expect(v.state).toBe('actual')
    expect(v.feesCents).toBe(1500)
    expect(v.actualNetCents).toBe(43500)
    expect(v.estimatedNetCents).toBeNull()
    expect(v.days.every((d) => d.source === 'typed')).toBe(true)
  })
  it('fixture 17: a period holding both says mixed, with the coverage; the net is not called actual', () => {
    const s = setDayFee(withRates(three(), rate(450)), D1, 1000)
    const v = all(s)
    expect(v.state).toBe('mixed')
    expect(v.feesCents).toBe(1000 + 450 + 1800)
    expect(v.actualNetCents).toBeNull()
    expect(v.estimatedNetCents).toBe(45000 - 3250)
    expect(v.coverage).toMatchObject({ days: 3, actualDays: 1, estimatedDays: 2, unknownDays: 0, actualFeesCents: 1000, estimatedFeesCents: 2250 })
    expect(feeLabels('mixed').fees).toBe('Mixed supplied and estimated fees')
  })
  it('actual plus a day with nothing: unknown, with what is known kept apart', () => {
    const s = setDayFee(three(), D1, 1000)
    const v = all(s)
    expect(v.state).toBe('unknown')
    expect(v.feesCents).toBeNull()
    expect(v.knownFeesCents).toBe(1000)
  })
  const summary = (o) => ({ id: 'bs-000000000001', account: 'Sim A', from: D1, to: D2, rows: null, grossCents: 25000, feesCents: 1800, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
  it('a matched broker summary is the actual fee of its whole period, never split to days; later days use the rate', () => {
    const s = setBrokerSummaries(withRates(three(), rate(450)), [summary()])
    const v = all(s)
    expect(v.state).toBe('mixed')
    expect(v.blocks).toEqual([expect.objectContaining({ summaryId: 'bs-000000000001', from: D1, to: D2, feesCents: 1800, days: [D1, D2] })])
    expect(v.feesCents).toBe(1800 + 1800)
    expect(v.days.slice(0, 2).every((d) => d.provenance === 'actual-period' && d.feesCents === null && d.actualNetCents === null)).toBe(true)
    expect(v.days[2]).toMatchObject({ provenance: 'estimated', feesCents: 1800 })
    expect(cutFeeView(v, { from: D1, to: D2 })).toMatchObject({ state: 'actual', feesCents: 1800, actualNetCents: 25000 - 1800 })
    expect(feeLabels('actual').fees).toBe('User-supplied broker fees')
  })
  it('a range that cuts a summary period cannot use its total: those days fall back to the rate', () => {
    const s = setBrokerSummaries(withRates(three(), rate(450)), [summary()])
    const v = cutFeeView(all(s), { from: D2, to: D3 })
    expect(v.blocks).toEqual([])
    expect(v.state).toBe('estimated')
    expect(v.feesCents).toBe(450 + 1800)
  })
  it('a summary whose gross does not match is not actual; two overlapping summaries with different fees give neither', () => {
    expect(all(setBrokerSummaries(three(), [summary({ grossCents: 99900 })])).blocks).toEqual([])
    const two = setBrokerSummaries(three(), [summary(), summary({ id: 'bs-000000000002', from: D1, to: D1, grossCents: 35000, feesCents: 500 })])
    expect(all(two).blocks).toEqual([])
  })
  it('gross and net typed without fees still give the actual fee: gross - net', () => {
    const s = setBrokerSummaries(three(), [summary({ feesCents: null, netCents: 23500 })])
    expect(cutFeeView(all(s), { from: D1, to: D2 })).toMatchObject({ state: 'actual', feesCents: 1500, actualNetCents: 23500 })
  })
  it('agrees with the existing engines wherever they already have a net', () => {
    // every day typed
    let s = three(); for (const [d, c] of [[D1, 1000], [D2, 200], [D3, 300]]) s = setDayFee(s, d, c)
    const lab = deriveLab(s), res = resolveScope(lab, s, { kind: 'all', account: 'Sim A' })
    expect(feeViewForScope(lab, s, res).actualNetCents).toBe(scopedAnalytics(lab, s, res).overview.netCents)
    // a broker summary with rows and gross covering exactly the scope
    const full = setBrokerSummaries(three(), [summary({ to: D3, rows: 4, grossCents: 45000, feesCents: 2000 })])
    const lab2 = deriveLab(full), res2 = resolveScope(lab2, full, { kind: 'all', account: 'Sim A' })
    const fit = summaryForScope(full.brokerSummaries, lab2, res2)
    const net = scopedAnalytics(lab2, full, res2, { summaryFees: fit.summary.feesCents }).overview.netCents
    expect(feeViewForScope(lab2, full, res2).actualNetCents).toBe(net)
  })
  it('a typed fee for a date another account also traded is not split: the account falls back to its estimate and says why', () => {
    let s = imp(imp(emptyState(), [longTrip({ qty: 2, day: D1 })], 'Sim A'), [longTrip({ qty: 3, day: D1, at: '12:00:00', out: '12:01:00' })], 'Sim B', 'b.csv')
    s = setDayFee(withRates(s, rate(450)), D1, 999)
    const v = all(s, 'Sim A')
    expect(v.state).toBe('estimated')
    expect(v.feesCents).toBe(900)
    expect(v.limitations.map((l) => l.code)).toContain('typed-not-split')
    expect(all(s, 'Sim B').state).toBe('unknown')
  })
  it('a typed fee is withheld when a trade crosses the edge of the range (the netForView rule), on both sides', () => {
    const s0 = imp(emptyState(), [
      longTrip({ qty: 1, day: D2 }), // exits on D2
      feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5000, sp: 5001, day: D2, day2: D3, at: '15:00:00', out: '10:00:00' }), // entered D2, exits D3
    ])
    const s = setDayFee(setDayFee(s0, D2, 100), D3, 100)
    expect(all(s)).toMatchObject({ state: 'actual', feesCents: 200 })
    for (const range of [{ from: D3, to: D3 }, { from: D2, to: D2 }]) {
      const v = cutFeeView(all(s), range)
      expect(v.limitations.map((l) => l.code)).toContain('crosses-range-edge')
      expect(v.state).toBe('unknown')
      expect(v.actualNetCents).toBeNull()
    }
  })
})

describe('range and scope', () => {
  it('a cut of the ledger equals the view built for that range', () => {
    const s = setDayFee(withRates(three(), rate(450)), D1, 1000)
    const lab = deriveLab(s)
    const a = cutFeeView(feeLedger(lab, s, 'Sim A'), { from: D2, to: D3 })
    const b = feeViewForRange(lab, s, 'Sim A', D2, D3)
    for (const k of ['state', 'grossCents', 'contracts', 'feesCents', 'estimatedNetCents', 'actualNetCents']) expect(a[k]).toEqual(b[k])
    expect(a.days).toEqual(b.days)
  })
  it('an empty range is unknown, with nothing invented', () => {
    const v = cutFeeView(all(withRates(three(), rate(450))), { from: '2027-01-01', to: '2027-01-02' })
    expect(v).toMatchObject({ state: 'unknown', grossCents: 0, contracts: 0, feesCents: null })
  })
  it('only the four states exist', () => {
    expect([...FEE_STATES]).toEqual(['actual', 'estimated', 'mixed', 'unknown'])
  })
})

describe('an analytical overlay only', () => {
  it('rates change no day count, journal candidate, trip note or snapshot day figure', () => {
    const plain = three()
    const rated = withRates(plain, rate(450))
    const a = deriveLab(plain), b = deriveLab(rated)
    const ja = journalCandidates(a, { lotImports: plain.lotImports, imports: plain.imports }), jb = journalCandidates(b, { lotImports: rated.lotImports, imports: rated.imports })
    expect(jb).toEqual(ja)
    expect(labDayCounts(b, jb, rated.external.dayFeesCents)).toEqual(labDayCounts(a, ja, plain.external.dayFeesCents))
    expect(labTripNotes(b.trips, rated.decisions, rated.external.dayFeesCents)).toEqual(labTripNotes(a.trips, plain.decisions, plain.external.dayFeesCents))
    expect(b.analytics.overview).toEqual(a.analytics.overview)
    expect(b.analytics.daily).toEqual(a.analytics.daily)
    const sa = executionSnapshot(a, plain, ja, {}), sb = executionSnapshot(b, rated, jb, {})
    expect(sb.accounts[0].days).toEqual(sa.accounts[0].days)
    expect(sb.accounts[0].money).toEqual(sa.accounts[0].money)
  })
  it('the snapshot carries the ledger beside its figures, for each label on its own', () => {
    const s = withRates(three(), rate(450))
    const lab = deriveLab(s)
    const snap = executionSnapshot(lab, s, journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports }), {})
    expect(snap.accounts[0].feeLedger).toMatchObject({ state: 'estimated', account: 'Sim A', feesCents: 4500 })
  })
})
