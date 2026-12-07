// FEE-1 final financial integrity gate: provenance words, source-scope rules at range edges, one answer across surfaces.
// SYNTHETIC figures only.
import fs from 'node:fs'
import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setDayFee, setBrokerSummaries, setFeeRates } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { resolveScope } from './scope.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot } from './executionSnapshot.js'
import { labDayCounts } from './dayCounts.js'
import { feeRow, feeCsv, longTrip, nextId } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate } from './feeRates.js'
import { feeLabels, feeLedger, cutFeeView, feeViewForScope, FEE_STATES } from './feeView.js'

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
const scopeRange = (s, from, to, account = 'Sim A') => { const lab = deriveLab(s); return feeViewForScope(lab, s, resolveScope(lab, s, { kind: 'range', account, from, to })) }
const rate = (cents, o = {}) => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: cents, den: 1 }, id: 'fr-000000000009', approvedAt: AT, ...o })
const summary = (o) => ({ id: 'bs-000000000001', account: 'Sim A', from: D(4), to: D(4), rows: null, grossCents: null, feesCents: null, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
const codes = (v) => v.limitations.map((l) => l.code)
const snapOf = (s) => { const lab = deriveLab(s); return executionSnapshot(lab, s, journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports }), { summaries: s.brokerSummaries || [] }).accounts.find((a) => a.account === 'Sim A') }

describe('1. provenance words', () => {
  it('a figure the owner typed is called supplied, never actual, verified or broker-reported', () => {
    expect(feeLabels('actual')).toEqual({ fees: 'User-supplied broker fees', net: 'Net P&L' })
    expect(feeLabels('actual', { typedOnly: true }).fees).toBe('User-supplied fees')
    expect(feeLabels('estimated')).toEqual({ fees: 'Estimated fees', net: 'Estimated net P&L' })
    expect(feeLabels('mixed')).toEqual({ fees: 'Mixed supplied and estimated fees', net: 'Net P&L, part estimated' })
    for (const st of FEE_STATES) for (const typedOnly of [false, true]) expect(JSON.stringify(feeLabels(st, { typedOnly }))).not.toMatch(/actual|verified|broker-reported/i)
  })
  it('a total of broker and day-typed figures is not called broker fees', () => {
    const s = setDayFee(setBrokerSummaries(imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) })]), [summary({ grossCents: 5000, feesCents: 100 })]), D(5), 200)
    expect(all(s).labels.fees).toBe('User-supplied fees')
    expect(all(s).typedOnly).toBe(false)
  })
  it('no fee screen says actual fees, broker-reported or verified fees', () => {
    for (const f of ['src/ui/review/CommissionCalibration.jsx', 'src/ui/review/OverviewSection.jsx', 'src/ui/review/LatestDay.jsx', 'src/ui/review/DailySection.jsx', 'src/ui/ExecutionPanel.jsx', 'src/ui/shell/TodayView.jsx', 'src/ui/review/copy.js', 'src/review/feeRates.js']) {
      const text = fs.readFileSync(f, 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
      expect(text, f).not.toMatch(/Actual fees|as actual fees|\bactual fee\b|actual figure|Broker-reported|Broker-verified fees|\$\{[^}]*\} actual\b|actual or typed|actual on \$/)
    }
  })
})

describe('2. source scope at range edges', () => {
  // ES entered D4, part closed D5, the rest closed D6 (the trip belongs to D6). A separate MES trip exits on D5.
  const spanning = () => {
    const b = nextId(), x1 = nextId(), x2 = nextId()
    return imp(emptyState(), [
      feeRow({ buy: b, sell: x1, qty: 1, bp: 5000, sp: 5001, day: D(4), day2: D(5), at: '15:00:00', out: '10:00:00' }),
      feeRow({ buy: b, sell: x2, qty: 1, bp: 5000, sp: 5002, day: D(4), day2: D(6), at: '15:00:00', out: '10:00:00' }),
      longTrip({ sym: 'MESM6', qty: 1, pts: 1, day: D(5), at: '11:00:00', out: '11:01:00' }),
    ])
  }
  it('a trade open across both edges: the fee typed for the middle day is not used, and net is unknown', () => {
    const s = setDayFee(spanning(), D(5), 900)
    const v = cutFeeView(all(s), { from: D(5), to: D(5) })
    expect(v.state).toBe('unknown')
    expect(v.feesCents).toBeNull()
    expect(v.actualNetCents).toBeNull()
    expect(codes(v)).toContain('crosses-range-edge')
    expect(scopeRange(s, D(5), D(5))).toMatchObject({ state: 'unknown', feesCents: null, actualNetCents: null })
  })
  it('a range holding the whole trade may use it', () => {
    const s = setDayFee(setDayFee(spanning(), D(5), 900), D(6), 100)
    expect(cutFeeView(all(s), { from: D(4), to: D(6) })).toMatchObject({ state: 'actual', feesCents: 1000 })
  })
  it('crossing only the left edge, and only the right', () => {
    const over = () => imp(emptyState(), [
      longTrip({ qty: 1, day: D(5) }),
      feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5000, sp: 5001, day: D(5), day2: D(6), at: '15:00:00', out: '10:00:00' }),
    ])
    const s = setDayFee(setDayFee(over(), D(5), 100), D(6), 100)
    for (const r of [{ from: D(5), to: D(5) }, { from: D(6), to: D(6) }]) {
      expect(cutFeeView(all(s), r).state, JSON.stringify(r)).toBe('unknown')
      expect(codes(cutFeeView(all(s), r))).toContain('crosses-range-edge')
    }
    expect(cutFeeView(all(s), { from: D(5), to: D(6) })).toMatchObject({ state: 'actual', feesCents: 200 })
  })
  it('an unrelated day beside a crossing trade keeps its typed fee', () => {
    const s0 = imp(emptyState(), [
      longTrip({ qty: 1, day: D(4) }),
      feeRow({ buy: nextId(), sell: nextId(), qty: 1, bp: 5000, sp: 5001, day: D(5), day2: D(6), at: '15:00:00', out: '10:00:00' }),
    ])
    const s = setDayFee(s0, D(4), 100)
    expect(cutFeeView(all(s), { from: D(4), to: D(4) })).toMatchObject({ state: 'actual', feesCents: 100 })
  })
  it('scale-in on one day and scale-out on the next: same rule, and the volume is the trade once', () => {
    const b1 = nextId(), b2 = nextId(), x1 = nextId(), x2 = nextId()
    const s0 = imp(emptyState(), [
      feeRow({ buy: b1, sell: x1, qty: 1, bp: 5000, sp: 5003, day: D(4), day2: D(6), at: '10:00:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x1, qty: 1, bp: 5001, sp: 5003, day: D(5), day2: D(6), at: '10:01:00', out: '10:05:00' }),
      feeRow({ buy: b2, sell: x2, qty: 1, bp: 5001, sp: 5004, day: D(5), day2: D(6), at: '10:01:00', out: '10:06:00' }),
      longTrip({ sym: 'MESM6', qty: 2, pts: 1, day: D(5), at: '11:00:00', out: '11:01:00' }),
    ])
    const s = setFeeRates(setDayFee(setDayFee(s0, D(5), 900), D(6), 300), [rate(100), rate(40, { id: 'fr-000000000008', root: 'MES' })])
    expect(all(s)).toMatchObject({ state: 'actual', feesCents: 1200, contracts: 5 })
    // D5 alone: the ES trade is open across it. The typed fee is not used; the MES contracts there have their own rate.
    const d5 = cutFeeView(all(s), { from: D(5), to: D(5) })
    expect(d5).toMatchObject({ state: 'estimated', feesCents: 80, contracts: 2 })
    expect(codes(d5)).toContain('crosses-range-edge')
  })
  it('estimated when a supplied figure cannot be used; supplied when it can', () => {
    const s = setFeeRates(setDayFee(setDayFee(imp(emptyState(), [
      longTrip({ qty: 2, day: D(4) }),
      feeRow({ buy: nextId(), sell: nextId(), qty: 3, bp: 5000, sp: 5001, day: D(4), day2: D(5), at: '15:00:00', out: '10:00:00' }),
    ]), D(4), 111), D(5), 222), [rate(100)])
    expect(all(s)).toMatchObject({ state: 'actual', feesCents: 333 })
    const d4 = cutFeeView(all(s), { from: D(4), to: D(4) })
    expect(d4).toMatchObject({ state: 'estimated', feesCents: 200 })
    expect(d4.days[0].typedFeesCents).toBe(111) // kept, not used
  })
  it('partial coverage: a day with no source leaves no total and no net, and what is known stays apart', () => {
    const s = setDayFee(imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) })]), D(4), 100)
    expect(all(s)).toMatchObject({ state: 'unknown', feesCents: null, actualNetCents: null, estimatedNetCents: null, knownFeesCents: 100 })
    expect(all(s).coverage).toMatchObject({ actualDays: 1, unknownDays: 1 })
  })
  it('a fee is never split: no day or trade receives part of a period total', () => {
    const s = setFeeRates(setBrokerSummaries(imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) })]), [summary({ to: D(5), grossCents: 10000, feesCents: 777 })]), [rate(100)])
    const v = all(s)
    expect(v.feesCents).toBe(777)
    expect(v.days.every((d) => d.feesCents === null && d.actualNetCents === null && d.estimatedNetCents === null)).toBe(true)
  })
  it('precedence: broker summary, then typed day fee, then rate', () => {
    const s0 = imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) }), longTrip({ qty: 1, day: D(6) })])
    let s = setBrokerSummaries(s0, [summary({ grossCents: 5000, feesCents: 500 })])
    s = setFeeRates(setDayFee(setDayFee(s, D(4), 1), D(5), 200), [rate(300)])
    expect(all(s).days.map((d) => [d.provenance, d.feesCents])).toEqual([['actual-period', null], ['actual', 200], ['estimated', 300]])
    expect(all(s)).toMatchObject({ state: 'mixed', feesCents: 1000 })
  })
})

describe('3. one answer across surfaces', () => {
  const carried = () => imp(emptyState(), [
    longTrip({ qty: 1, pts: 1, day: D(4) }),
    feeRow({ buy: nextId(), sell: nextId(), qty: 9, bp: 5000, sp: 5001, day: D(4), at: '17:50:00', out: '18:10:00' }),
  ])
  it('the reproduced mismatch: a summary the contract refuses gives no net in Insights either', () => {
    const s = setBrokerSummaries(carried(), [summary({ rows: 1, grossCents: 5000, feesCents: 800 })])
    const b = snapOf(s)
    const lab = deriveLab(s)
    expect(feeViewForScope(lab, s, resolveScope(lab, s, { kind: 'all', account: 'Sim A' })).state).toBe('unknown')
    expect(b.money.netCents).toBeNull()
    expect(b.money.netBasis).toBeNull()
    expect(b.money.fees.feesCents).toBeNull()
  })
  const evidence = {
    'nothing': (s) => s,
    'every day typed': (s) => setDayFee(setDayFee(s, D(4), 100), D(5), 200),
    'some days typed': (s) => setDayFee(s, D(4), 100),
    'summary with rows': (s) => setBrokerSummaries(s, [summary({ to: D(5), rows: 2, grossCents: 10000, feesCents: 400 })]),
    'summary without rows': (s) => setBrokerSummaries(s, [summary({ to: D(5), grossCents: 10000, feesCents: 400 })]),
    'summary and typed': (s) => setDayFee(setDayFee(setBrokerSummaries(s, [summary({ to: D(5), grossCents: 10000, feesCents: 400 })]), D(4), 100), D(5), 200),
    'part summary, part typed': (s) => setDayFee(setBrokerSummaries(s, [summary({ grossCents: 5000, feesCents: 400 })]), D(5), 200),
    'a rate': (s) => setFeeRates(s, [rate(100)]),
    'rate and part typed': (s) => setFeeRates(setDayFee(s, D(4), 100), [rate(100)]),
    'contradicting summaries': (s) => setBrokerSummaries(s, [summary({ grossCents: 5000, feesCents: 400 }), summary({ id: 'bs-000000000002', to: D(5), grossCents: 10000, feesCents: 900 })]),
    'summary with a wrong gross': (s) => setBrokerSummaries(s, [summary({ to: D(5), rows: 2, grossCents: 99900, feesCents: 400 })]),
  }
  it.each(Object.keys(evidence))('same account and evidence, same state and net in the Lab scope, the ledger and the snapshot: %s', (name) => {
    const s = evidence[name](imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) })]))
    const lab = deriveLab(s)
    const scope = feeViewForScope(lab, s, resolveScope(lab, s, { kind: 'all', account: 'Sim A' }))
    const ledger = feeLedger(lab, s, 'Sim A')
    const b = snapOf(s)
    for (const k of ['state', 'feesCents', 'actualNetCents', 'estimatedNetCents']) expect(ledger[k], k).toEqual(scope[k])
    expect(b.feeLedger.state).toBe(scope.state)
    expect(b.money.netCents).toBe(scope.state === 'actual' ? scope.actualNetCents : null)
    expect(b.money.fees.feesCents).toBe(scope.state === 'actual' ? scope.feesCents : null)
    for (const d of b.days) {
      const f = scope.days.find((x) => x.day === d.day)
      expect(d.netCents, d.day).toBe(f.provenance === 'actual' ? f.actualNetCents : null)
    }
  })
  it('Session Check counts do not move with any of it', () => {
    const base = imp(emptyState(), [longTrip({ qty: 1, day: D(4) }), longTrip({ qty: 1, day: D(5) })])
    const counts = (s) => { const lab = deriveLab(s); return labDayCounts(lab, journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports }), s.external.dayFeesCents) }
    const plain = counts(base)
    for (const name of ['a rate', 'summary with rows', 'summary without rows', 'contradicting summaries']) expect(counts(evidence[name](base)), name).toEqual(plain)
  })
})
