// V2.0 — the dashboard on a realistic-sized SYNTHETIC history: reconciliation against independent totals, the evening
// trade's trade date, the export gap, the fee-covered stretch, and the model's cost (it must not be the slow part).
import { describe, it, expect } from 'vitest'
import { snapshotOf, acct } from '../test/fixtures/execSnap.js'
import { V20_FILES, V20_TOTALS, V20_DAY_FEES, V20_DAYS_1, V20_DAYS_2, V20_GAP, V20_EVENING, V20_LOSS_RUN_DAY, V20_GIVEBACK_DAY } from '../test/fixtures/v20Synthetic.js'
import { dashboardModel } from './model.js'
import { monthGrid } from './calendar.js'

const { snap } = snapshotOf(V20_FILES, { dayFees: V20_DAY_FEES, flat: true })
const A = acct(snap, 'Sim Eval 1'), B = acct(snap, 'Sim Eval 2')
const TODAY = '2026-06-22'
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

describe('V2.0 on ~900 synthetic round trips', () => {
  it('the fixture is the size it claims and both labels reconcile to the sums of their rows', () => {
    expect(A.coverage.trips + B.coverage.trips).toBeGreaterThan(700)
    expect(A.money.grossCents).toBe(V20_TOTALS['Sim Eval 1'].grossCents)
    expect(B.money.grossCents).toBe(V20_TOTALS['Sim Eval 2'].grossCents)
    expect(A.coverage.rows).toBe(V20_TOTALS['Sim Eval 1'].rows) // the overlap days were imported once
    expect(B.coverage.roots).toEqual(['MES'])
    expect(A.coverage.roots).toEqual(['ES'])
  })
  it('all history: gross = Σ daily bars; the evening trade sits on the NEXT trade date; the gap has no rows', () => {
    const m = dashboardModel(A, { preset: 'all' }, { tradeDate: TODAY })
    expect(sum(m.days.map((d) => d.grossCents))).toBe(A.money.grossCents)
    expect(m.kpis.grossCents).toBe(A.money.grossCents)
    expect(m.days.map((d) => d.day)).toEqual(V20_DAYS_1)
    expect(m.trips.filter((t) => t.day === V20_EVENING.tradeDate).some((t) => new Date(t.entryMs).toISOString().startsWith(V20_EVENING.fillsOn))).toBe(true)
    expect(m.days.some((d) => d.day >= V20_GAP[0] && d.day <= V20_GAP[1])).toBe(false)
    expect(m.kpis.stats.n).toBe(A.coverage.counted)
    expect(m.kpis.net.cents).toBeNull() // fees typed for January only
    expect(m.kpis.net.coverage.actualDays).toBe(Object.keys(V20_DAY_FEES).length)
    expect(m.activity.runs.loss.length).toBeGreaterThanOrEqual(5)
    expect(m.giveback.rows.find((r) => r.day === V20_GIVEBACK_DAY).givebackCents).toBeGreaterThan(0)
    expect(m.hours.length).toBeGreaterThanOrEqual(3)
    expect(m.distribution.bins.length).toBeGreaterThanOrEqual(6)
  })
  it('January (fees typed for every day) shows a net; February does not', () => {
    const jan = dashboardModel(A, { preset: 'custom', from: '2026-01-01', to: '2026-01-31' }, { tradeDate: TODAY })
    expect(jan.kpis.net.cents).toBe(jan.kpis.grossCents - 1800 * jan.days.length)
    expect(jan.kpis.net.basis).toBe('day-fees')
    const feb = dashboardModel(A, { preset: 'custom', from: '2026-02-01', to: '2026-02-28' }, { tradeDate: TODAY })
    expect(feb.kpis.net).toMatchObject({ cents: null, state: 'unknown' })
    expect(feb.activity.runs.loss.day).toBe(V20_LOSS_RUN_DAY)
  })
  it('the other label never leaks in: its model holds only MES trips of its own days', () => {
    const m = dashboardModel(B, { preset: 'all' }, { tradeDate: TODAY })
    expect(m.days.map((d) => d.day)).toEqual(V20_DAYS_2)
    expect(m.trips.every((t) => t.symbol.startsWith('MES'))).toBe(true)
    expect(m.kpis.grossCents).toBe(B.money.grossCents)
  })
  it('the March grid shows the gap as "no rows" inside coverage, never as 0', () => {
    const m = dashboardModel(A, { preset: 'all' }, { tradeDate: TODAY })
    const g = monthGrid({ month: '2026-03', days: m.days, coverage: A.coverage, tradeDate: TODAY })
    const cells = g.weeks.flat().filter((c) => c.date >= V20_GAP[0] && c.date <= V20_GAP[1])
    expect(cells.every((c) => c.kind === 'no-rows' && c.grossCents === null)).toBe(true)
    expect(g.totals.noRows).toBe(10)
  })
  it('cost: a whole-history model of ~700 trips under 50 ms and a month grid under 5 ms (best of 20: the code, not the machine load)', () => {
    const best = (fn) => { let b = Infinity; for (let i = 0; i < 20; i++) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t) } return b }
    const m = dashboardModel(A, { preset: 'all' }, { tradeDate: TODAY })
    expect(best(() => dashboardModel(A, { preset: 'all' }, { tradeDate: TODAY }))).toBeLessThan(50)
    expect(best(() => monthGrid({ month: '2026-05', days: m.days, coverage: A.coverage, tradeDate: TODAY }))).toBeLessThan(5)
  })
})
