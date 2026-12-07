// V2.0 Dashboard model — reconciled against the execution snapshot it reads (the same object Insights › Execution shows),
// on SYNTHETIC histories only. Every figure here must equal, or sum to, a figure the existing engines already produce.
import { describe, it, expect } from 'vitest'
import { dashboardModel, emptyModel, distributionOf } from './model.js'
import { v17Snapshot, acct, snapshotOf, V17_FILES } from '../test/fixtures/execSnap.js'
import { buildCsv } from '../test/fixtures/v12Synthetic.js'
import { V17_DAYS, V17_GIVEBACK, V17_FILE_1, V17_FILE_2 } from '../test/fixtures/v17Synthetic.js'
import { resultStats } from '../review/analytics.js'
import { PERF_RULES } from '../review/perfConfig.js'
import { isCounted } from '../review/executionSnapshot.js'

// flat: the owner answered the flat checks of the export edges (D1, D5), so every round trip is counted ('proven' | 'owner')
const { snap } = v17Snapshot({ flat: true })
const A = acct(snap, 'Sim Eval 1')
const ALL = { preset: 'all' }
const at = (range, tradeDate = '2026-06-09') => dashboardModel(A, range, { tradeDate })
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

describe('scope and reconciliation (all history)', () => {
  const m = at(ALL)
  it('names the label, the bounds and the counts; it is one label, never combined', () => {
    expect(m.account).toBe('Sim Eval 1')
    expect(m.bounds).toEqual({ from: V17_DAYS[0], to: V17_DAYS[4] })
    expect(m.empty).toBe(false)
    expect(m.kpis.tradingDays).toBe(5)
    expect(m.kpis.roundTrips).toEqual({ n: A.coverage.trips, counted: A.coverage.counted, notProven: A.coverage.trips - A.coverage.counted })
  })
  it('gross = Σ daily bars = the snapshot\'s exact gross (every round trip, provisional included)', () => {
    expect(m.kpis.grossCents).toBe(A.money.grossCents)
    expect(sum(m.days.map((d) => d.grossCents))).toBe(m.kpis.grossCents)
    expect(m.kpis.grossCents).toBe(-10000) // hand-counted from the fixture points × $50
  })
  it('win rate, avg win / loss, profit factor and avg per trip are resultStats over COUNTED trips — the Execution figures', () => {
    const s = m.kpis.stats
    for (const k of ['n', 'wins', 'losses', 'scratches', 'winRate', 'avgCents', 'avgWinCents', 'avgLossCents', 'profitFactor', 'largestWinCents', 'largestLossCents', 'building']) expect(s[k]).toEqual(A.trips[k])
    expect(s).toEqual(resultStats(A.list.filter((t) => isCounted(t.status)).map((t) => t.grossCents)))
    expect(m.counted.every((t) => isCounted(t.status))).toBe(true)
  })
  it('net is Not known when fees are not entered for every day in range; never 0', () => {
    expect(m.kpis.net).toMatchObject({ state: 'unknown', cents: null, feesCents: null, labels: { fees: 'Fees unknown', net: 'Net P&L unknown' } })
  })
  it('the cumulative curve is realizedPath over the day rows: starts at 0, ends at the gross, largest drop from a running peak', () => {
    const c = m.curve
    expect(c.points.map((p) => p.day)).toEqual(V17_DAYS)
    expect(c.points[c.points.length - 1].cumCents).toBe(-10000)
    expect(c.points[0].cumCents).toBe(15000) // D1 +$150
    expect(c.highCents).toBe(40000) // after D4: 150 + 25 + 75 + 150
    expect(c.drawdownCents).toBe(50000) // D5 from the peak
    expect(m.kpis.drawdown).toEqual({ cents: 50000, peakDay: V17_DAYS[3], lowDay: V17_DAYS[4] })
  })
  it('hour-of-entry and direction groups: resultStats per group under PERF_RULES (n < 10 hidden, < 20 building)', () => {
    expect(m.hours.every((h) => h.n < PERF_RULES.SHOW_MIN_N ? h.status === 'hidden' && h.stats === null : h.stats !== null)).toBe(true)
    expect(sum(m.hours.map((h) => h.n))).toBe(m.counted.length)
    expect(m.hours.map((h) => h.key)).toEqual(['09', '10'])
    expect(m.hours[0].label).toBe('09:00–09:59 ET')
    const long = m.direction.find((d) => d.key === 'long'), short = m.direction.find((d) => d.key === 'short')
    expect(long.n + short.n).toBe(m.counted.length)
    expect(short.n).toBe(5)
    expect(short.status).toBe('hidden') // 5 < SHOW_MIN_N: count and threshold only
    expect(short.stats).toBeNull()
    expect(long.status).toBe('building') // 10 ≤ n < 20
    expect(long.stats.n).toBe(long.n)
    expect(long.tripKeys).toHaveLength(long.n)
  })
  it('the outcome distribution has equal-width dollar bins that together hold every counted trip', () => {
    const d = m.distribution
    expect(d.n).toBe(m.counted.length)
    expect(sum(d.bins.map((b) => b.n))).toBe(d.n)
    expect(d.bins.every((b) => b.toCents - b.fromCents === d.stepCents)).toBe(true)
    for (let i = 1; i < d.bins.length; i++) expect(d.bins[i].fromCents).toBe(d.bins[i - 1].toCents)
    expect(d.stepCents % 2500).toBe(0)
    const worst = d.bins[0]
    expect(worst.fromCents).toBeLessThanOrEqual(-50000) // the −$500 trip
    expect(worst.label).toMatch(/^−\$/)
  })
  it('session giveback rows use the snapshot\'s own per-day peak / close / giveback; unknown paths are counted, never 0', () => {
    const g = m.giveback
    const d5 = g.rows.find((r) => r.day === V17_GIVEBACK.day)
    expect(d5).toEqual({ day: V17_GIVEBACK.day, peakCents: V17_GIVEBACK.peakCents, closeCents: V17_GIVEBACK.grossCents, givebackCents: V17_GIVEBACK.givebackCents, tradesAfterPeak: V17_GIVEBACK.tradesAfterPeak })
    expect(g.rows.every((r) => r.peakCents > 0)).toBe(true)
    expect(g.unknownDays).toBe(A.days.filter((d) => d.pathUnavailable).length)
  })
  it('activity per day and the longest runs equal the snapshot\'s sequence streaks for the whole history', () => {
    expect(m.activity.days.map((d) => d.trips)).toEqual(A.days.map((d) => d.trips))
    expect(m.activity.runs.win.length).toBe(A.sequence.streaks.win)
    expect(m.activity.runs.loss.length).toBe(A.sequence.streaks.loss)
    expect(m.activity.runs.loss.day).toBe(V17_GIVEBACK.day)
    expect(m.activity.runs.loss.tripKeys).toHaveLength(A.sequence.streaks.loss)
  })
})

describe('range filtering', () => {
  it('a sub-range keeps only its days and trips, and every figure follows', () => {
    const m = at({ preset: 'custom', from: V17_DAYS[0], to: V17_DAYS[2] })
    expect(m.days.map((d) => d.day)).toEqual(V17_DAYS.slice(0, 3))
    expect(m.kpis.grossCents).toBe(15000 + 2500 + 7500)
    expect(m.kpis.tradingDays).toBe(3)
    expect(m.curve.points).toHaveLength(3)
    expect(m.curve.drawdownCents).toBe(0) // never below the running peak in D1–D3? D2 ends +$25 after +$150 → drop 0 at day level: +150, +175, +250
    expect(m.trips.every((t) => t.day <= V17_DAYS[2])).toBe(true)
    expect(m.giveback.rows.every((r) => r.day <= V17_DAYS[2])).toBe(true)
    expect(m.activity.runs.loss.day).not.toBe(V17_GIVEBACK.day)
  })
  it('this month / last 30 days use the trade date given (the roll already applied by the app)', () => {
    expect(at({ preset: 'month' }, '2026-06-09').days).toHaveLength(5)
    expect(at({ preset: 'month' }, '2026-07-01').days).toHaveLength(0)
    expect(at({ preset: '30d' }, '2026-07-03').days.map((d) => d.day)).toEqual(['2026-06-08', '2026-06-09'])
  })
  it('an empty range is an explicit empty model (no zeros pretending to be results)', () => {
    const m = at({ preset: 'custom', from: '2026-01-01', to: '2026-01-31' })
    expect(m.empty).toBe(true)
    expect(m.kpis.grossCents).toBeNull()
    expect(m.kpis.stats).toBeNull()
    expect(m.kpis.net.cents).toBeNull()
    expect(m.curve.points).toEqual([])
    expect(m.hours).toEqual([])
    expect(m.distribution.bins).toEqual([])
    expect(emptyModel(null).empty).toBe(true)
    expect(dashboardModel(null, ALL, { tradeDate: '2026-06-09' }).empty).toBe(true)
  })
})

describe('fees and provisional handling', () => {
  it('net appears only when EVERY day in range has a net; a partly covered range says how many days are known', () => {
    const fees = { '2026-06-01': 1200, '2026-06-02': 1800, '2026-06-03': 900 }
    const { snap: s2 } = snapshotOf([[V17_FILE_1, 'jun-a.csv', 'Sim Eval 1'], [V17_FILE_2, 'jun-b.csv', 'Sim Eval 1']], { dayFees: fees })
    const a = acct(s2, 'Sim Eval 1')
    const part = dashboardModel(a, { preset: 'custom', from: '2026-06-01', to: '2026-06-03' }, { tradeDate: '2026-06-09' })
    expect(part.kpis.net).toMatchObject({ state: 'actual', cents: 15000 + 2500 + 7500 - 3900, feesCents: 3900, typedOnly: true, basis: 'day-fees', labels: { fees: 'User-supplied fees', net: 'Net P&L' } })
    const all = dashboardModel(a, { preset: 'all' }, { tradeDate: '2026-06-09' })
    expect(all.kpis.net).toMatchObject({ state: 'unknown', cents: null, feesCents: null, coverage: { actualDays: 3, unknownDays: 2 } })
  })
  it('a broker summary covering the whole label gives its net, the same figure Execution holds; it is never split to part of its rows', () => {
    const sum = { id: 'bs-0000000000aa', account: 'Sim Eval 1', from: V17_DAYS[0], to: V17_DAYS[4], rows: 22, grossCents: -10000, feesCents: 5000, netCents: -15000, winners: null, losers: null, note: '', enteredAt: null }
    const b = acct(snapshotOf(V17_FILES.slice(0, 2), { summaries: [sum] }).snap, 'Sim Eval 1')
    expect(dashboardModel(b, ALL, { tradeDate: '2026-06-09' }).kpis.net).toMatchObject({ state: 'actual', cents: -15000, feesCents: 5000, basis: 'broker-summary', labels: { fees: 'User-supplied broker fees', net: 'Net P&L' } })
    expect(b.money.netCents).toBe(-15000)
    const part = dashboardModel(b, { preset: 'custom', from: V17_DAYS[0], to: V17_DAYS[1] }, { tradeDate: '2026-06-09' })
    expect(part.kpis.net.cents).toBeNull()
  })
  it('a range holding every row answers as the whole label does, even when a trade opened before its first date', () => {
    const T = (day, atMin, pts) => ({ day, atMin, dir: 'long', qty: 1, entry: 5000, exits: [[1, pts]] })
    const csv = buildCsv([T('2026-06-01', 17 * 60 + 59, 2), T('2026-06-02', 600, 1), T('2026-06-03', 600, 1)], { firstId: 900009100000 })
    const b = acct(snapshotOf([[csv, 'edge2.csv', 'Sim Edge']], { dayFees: { '2026-06-02': 500, '2026-06-03': 500 } }).snap, 'Sim Edge')
    const r = dashboardModel(b, { preset: 'custom', from: '2026-06-02', to: '2026-06-03' }, { tradeDate: '2026-06-09' }).kpis.net
    expect(r).toEqual(dashboardModel(b, ALL, { tradeDate: '2026-06-09' }).kpis.net)
    expect(r).toMatchObject({ state: 'actual', feesCents: 1000 })
  })
  it('a trip crossing the range edge: FEE-1 does not use the fee typed for its day, and says so', () => {
    // entered 17:59 ET on Jun 1, exited 18:00: its trade date is Jun 2
    const T = (day, atMin, pts) => ({ day, atMin, dir: 'long', qty: 1, entry: 5000, exits: [[1, pts]] })
    const csv = buildCsv([T('2026-06-01', 600, 2), T('2026-06-01', 17 * 60 + 59, 20), T('2026-06-02', 600, 1), T('2026-06-03', 600, 1)], { firstId: 900009000000 })
    const { snap: x } = snapshotOf([[csv, 'edge.csv', 'Sim Edge']], { dayFees: { '2026-06-01': 500, '2026-06-02': 500, '2026-06-03': 500 } })
    const b = acct(x, 'Sim Edge')
    expect(dashboardModel(b, ALL, { tradeDate: '2026-06-09' }).kpis.net).toMatchObject({ state: 'actual', feesCents: 1500 })
    const m = dashboardModel(b, { preset: 'custom', from: '2026-06-02', to: '2026-06-03' }, { tradeDate: '2026-06-09' })
    expect(m.kpis.net).toMatchObject({ state: 'unknown', cents: null, feesCents: null })
    expect(m.kpis.net.limitations.map((l) => l.code)).toContain('crosses-range-edge')
    expect(m.days.find((d) => d.day === '2026-06-02').fee.provenance).toBe('unknown')
    expect(dashboardModel(b, { preset: 'custom', from: '2026-06-03', to: '2026-06-03' }, { tradeDate: '2026-06-09' }).kpis.net).toMatchObject({ state: 'actual', feesCents: 500 })
  })
  it('a drop from $0 at the start of the range has no peak day; the within-day measure counts unknown days, never 0', () => {
    const raw = acct(v17Snapshot().snap, 'Sim Eval 1')
    const m = dashboardModel(raw, { preset: 'custom', from: V17_DAYS[4], to: V17_DAYS[4] }, { tradeDate: '2026-06-09' })
    expect(m.kpis.drawdown).toEqual({ cents: 50000, peakDay: null, lowDay: V17_DAYS[4] })
    expect(m.kpis.dayDrop).toEqual({ cents: null, unknownDays: 1 })
  })
  it('flat trips are marked apart in their bin; a huge spread never makes thousands of bins', () => {
    const t = (k, g) => ({ tripKey: k, status: 'proven', grossCents: g })
    const d = distributionOf([t('a', 0), t('b', 0), t('c', 5000), t('d', -5000)])
    expect(d.bins.find((b) => b.fromCents === 0)).toMatchObject({ flat: 2, label: expect.stringMatching(/^\$0 to under/) })
    expect(distributionOf([t('a', -5000000000), t('b', 5000000000)]).bins.length).toBeLessThanOrEqual(41)
  })
  it('without the flat checks the edge days\' trips are NOT counted: gross unchanged, stats over 13, their days\' paths unknown', () => {
    const raw = acct(v17Snapshot().snap, 'Sim Eval 1')
    const m = dashboardModel(raw, ALL, { tradeDate: '2026-06-09' })
    const notCounted = m.trips.filter((t) => !isCounted(t.status))
    expect(notCounted).toHaveLength(9)
    expect(m.kpis.roundTrips).toEqual({ n: 22, counted: 13, notProven: 9 })
    expect(m.kpis.grossCents).toBe(-10000)
    expect(sum(m.trips.map((t) => t.grossCents))).toBe(m.kpis.grossCents)
    expect(m.kpis.stats.n).toBe(13)
    expect(m.giveback.unknownDays).toBe(2)
    expect(m.giveback.rows.map((r) => r.day)).toEqual(['2026-06-02', '2026-06-03', '2026-06-08'])
    expect(m.activity.days.filter((d) => d.notCounted).map((d) => d.day)).toEqual([V17_DAYS[0], V17_DAYS[4]])
    expect(m.activity.runs.loss.length).toBe(raw.sequence.streaks.loss)
    expect(m.curve.points[4].cumCents).toBe(-10000) // the curve is gross by day, provisional included, as Execution's gross is
  })
})
