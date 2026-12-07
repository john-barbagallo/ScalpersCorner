// V2.0 × FEE-1: the dashboard's financial KPIs read the fee selector and nothing else. Hand-counted on the SYNTHETIC V1.7 history:
// Sim Eval 1 trades 4 / 6 / 3 / 5 / 5 = 23 contract round trips over five days (one round trip on Jun 8 holds 2 contracts); gross −$100.
import { describe, it, expect } from 'vitest'
import { dashboardModel } from './model.js'
import { snapshotOf, V17_FILES, acct } from '../test/fixtures/execSnap.js'
import { V17_DAYS } from '../test/fixtures/v17Synthetic.js'
import { buildManualRate } from '../review/feeRates.js'
import { cutFeeView } from '../review/feeView.js'

const AT = '2026-06-10T12:00:00.000Z'
const rate = (cents, account = 'Sim Eval 1', root = 'ES', id = 'fr-000000000001') => buildManualRate({ account, root, rate: { num: cents, den: 1 }, id, approvedAt: AT })
const at = (opts, name = 'Sim Eval 1') => acct(snapshotOf(V17_FILES, opts).snap, name)
const model = (block, range = { preset: 'all' }) => dashboardModel(block, range, { tradeDate: '2026-06-09' })
const oneLabel = (opts) => acct(snapshotOf(V17_FILES.slice(0, 2), opts).snap, 'Sim Eval 1')
const NONE = at({})
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

describe('the four states on the KPIs', () => {
  it('unknown: no total, no net, never $0', () => {
    expect(model(NONE).kpis.net).toMatchObject({ state: 'unknown', cents: null, feesCents: null, labels: { fees: 'Fees unknown', net: 'Net P&L unknown' } })
  })
  it('estimated: 23 contracts × $4.25 = $97.75; −$100 − $97.75 = −$197.75; labelled, with the rate', () => {
    const n = model(at({ rates: [rate(425)] })).kpis.net
    expect(n).toMatchObject({ state: 'estimated', feesCents: 9775, cents: -19775, labels: { fees: 'Estimated fees', net: 'Estimated net P&L' } })
    expect(n.rates.map((r) => r.root)).toEqual(['ES'])
    expect(n.coverage).toMatchObject({ estimatedDays: 5, actualDays: 0, unknownDays: 0 })
  })
  it('mixed: a $10 fee typed for Jun 1 replaces its 4 × $4.25; 19 × $4.25 = $80.75; total $90.75; net −$190.75; never "Net P&L"', () => {
    const n = model(at({ rates: [rate(425)], dayFees: { '2026-06-01': 1000 } })).kpis.net
    expect(n).toMatchObject({ state: 'mixed', feesCents: 9075, cents: -19075, labels: { fees: 'Mixed supplied and estimated fees', net: 'Net P&L, part estimated' } })
    expect(n.coverage).toMatchObject({ actualFeesCents: 1000, estimatedFeesCents: 8075, actualDays: 1, estimatedDays: 4 })
  })
  it('actual takes precedence over a rate on every day', () => {
    const fees = Object.fromEntries(V17_DAYS.map((d) => [d, 1000]))
    const n = model(oneLabel({ rates: [rate(425)], dayFees: fees })).kpis.net
    expect(n).toMatchObject({ state: 'actual', feesCents: 5000, cents: -15000, labels: { fees: 'User-supplied fees', net: 'Net P&L' } })
  })
  it('$0 typed for every day is an actual $0, not unknown', () => {
    const fees = Object.fromEntries(V17_DAYS.map((d) => [d, 0]))
    expect(model(oneLabel({ dayFees: fees })).kpis.net).toMatchObject({ state: 'actual', feesCents: 0, cents: -10000 })
  })
  it('a fee typed for a date another label also traded is not used for either label: it cannot belong to these trades alone', () => {
    const fees = Object.fromEntries(V17_DAYS.map((d) => [d, 1000]))
    const n = model(at({ dayFees: fees })).kpis.net
    expect(n).toMatchObject({ state: 'unknown', cents: null, feesCents: null, coverage: { actualDays: 4, unknownDays: 1 } })
    expect(n.limitations.map((l) => l.code)).toContain('typed-not-split')
  })
  it('a rate for the wrong instrument leaves ES unknown; a rate never crosses to another label', () => {
    expect(model(at({ rates: [rate(125, 'Sim Eval 1', 'MES')] })).kpis.net.state).toBe('unknown')
    expect(model(at({ rates: [rate(425)] }, 'Sim Eval 2')).kpis.net.state).toBe('unknown')
  })
})

describe('reconciliation and ranges', () => {
  const E = at({ rates: [rate(425)] })
  it('every state: net = gross − fees, and a range is the sum of its days', () => {
    for (const r of [{ preset: 'all' }, { preset: 'custom', from: V17_DAYS[1], to: V17_DAYS[2] }]) {
      const m = model(E, r), n = m.kpis.net
      expect(n.cents).toBe(m.kpis.grossCents - n.feesCents)
      expect(sum(m.days.map((d) => d.fee.feesCents))).toBe(n.feesCents)
      expect(sum(m.days.map((d) => d.fee.netCents))).toBe(n.cents)
    }
    expect(model(E, { preset: 'custom', from: V17_DAYS[1], to: V17_DAYS[2] }).kpis.net.feesCents).toBe((6 + 3) * 425)
  })
  it('the model\'s figures are the selector\'s own: nothing is recalculated', () => {
    const r = { preset: 'custom', from: V17_DAYS[0], to: V17_DAYS[2] }
    const v = cutFeeView(E.feeLedger, { from: V17_DAYS[0], to: V17_DAYS[2] })
    expect(model(E, r).kpis.net).toMatchObject({ state: v.state, feesCents: v.feesCents, cents: v.estimatedNetCents, labels: v.labels })
  })
  it('fees are an overlay: gross, stats, curve, groups, giveback and activity are identical with and without a rate', () => {
    const a = model(NONE), b = model(E)
    const strip = (m) => ({ g: m.kpis.grossCents, s: m.kpis.stats, c: m.curve, h: m.hours, d: m.direction, dist: m.distribution, gb: m.giveback, act: m.activity, drop: m.kpis.drawdown })
    expect(strip(b)).toEqual(strip(a))
    expect(E.money).toEqual(NONE.money)
    expect(E.days).toEqual(NONE.days)
  })
  it('a broker-summary period is never split to a day and an unknown day never reads $0', () => {
    const m = model(NONE)
    expect(m.days.every((d) => d.fee.provenance === 'unknown' && d.fee.feesCents === null && d.fee.netCents === null)).toBe(true)
  })
  it('survives the bridge: JSON clone + deep freeze gives the same figures (the shape the app holds)', () => {
    const freeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o) } return o }
    const frozen = freeze(JSON.parse(JSON.stringify(E)))
    for (const r of [{ preset: 'all' }, { preset: 'custom', from: V17_DAYS[1], to: V17_DAYS[3] }]) expect(model(frozen, r).kpis.net).toEqual(model(E, r).kpis.net)
  })
})
