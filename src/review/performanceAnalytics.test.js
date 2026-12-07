// V1.1 Performance analytics — golden tests. Every fixture is SYNTHETIC and goes through the accepted parser and FIFO
// reconstruction. Expected values are computed by hand in the comments. The registered thresholds are asserted
// here so that changing one fails loudly (a change needs a new registration).
import { describe, it, expect } from 'vitest'
import {
  performanceView, tripMeasures, groupStats, clockBuckets, sessionBuckets, weekdayBuckets, directionBuckets, durationBuckets,
  pointsDistribution, pointBin, bestWorst, netForView, clusteredRange, ideaIntelligence, afterResultDetail, progress, accountProgression,
  weekOf, weeklyReview, passes, DEFAULT_FILTERS, defaultAccount, accountsOf, tripRisk, ALL, etEntryMinutes,
} from './performanceAnalytics.js'
import { etMinutesOfMs } from './time.js'
import { PERF_RULES, DURATION_BUCKETS, POINT_BINS } from './perfConfig.js'
import { afterResult, ideaStats, confirmedIdeaStats } from './analytics.js'
import { confirmIdea, annotateTrip } from './ideas.js'
import { setDecisions, setDayFee, setExternal } from './store.js'
import { deriveLab } from './index.js'
import { dateCoverage } from './coverage.js'
import { builder, labOf, spread, WEEKDAYS_MAR } from '../test/fixtures/review/perfFixtures.js'

const settledMeasures = (lab, state) => lab.trips.filter((t) => !t.provisional).map((t) => tripMeasures(t, state.decisions.tripNotes))
const view = (rows, filters, opts) => { const { state, lab } = labOf(rows, opts); return performanceView(lab, state, filters) }

describe('registered thresholds (changing one needs a new registration)', () => {
  it('sample rules', () => {
    expect(PERF_RULES).toEqual({ SHOW_MIN_N: 10, RANK_MIN_N: 20, RANK_MIN_DAYS: 5, CARDS_MIN_ELIGIBLE: 2, CONSISTENCY_MIN_DAYS: 10, R_MIN_STOPS: 20, CI_MIN_CLUSTERS: 5 })
  })
  it('duration buckets and point bins', () => {
    expect(DURATION_BUCKETS.map((b) => b.max)).toEqual([1, 2, 5, 15, 30, 60, Infinity])
    expect(POINT_BINS.map((b) => b.key)).toEqual(['l10', 'l5', 'l3', 'l2', 'l1', 'l0', 'z', 'g0', 'g1', 'g2', 'g3', 'g5', 'g10'])
  })
})

describe('realized points per contract (B1)', () => {
  it('long ES and short MES: points are the same unit for both contracts', () => {
    const b = builder()
    const { state, lab } = labOf([
      b.trade({ dir: 'long', px: 5000, out: 5002.5, entry: '10:00:00', exit: '10:01:00' }), // +2.5 pt × $50 = +$125
      b.trade({ dir: 'short', qty: 2, px: 5010, out: 5006, sym: 'MESH6', entry: '10:00:00', exit: '10:02:00' }), // +4 pt × 2 × $5 = +$40
    ])
    const ms = settledMeasures(lab, state)
    const es = ms.find((m) => m.root === 'ES'), mes = ms.find((m) => m.root === 'MES')
    expect([es.grossCents, es.pointsPerContract]).toEqual([12500, 2.5])
    expect([mes.grossCents, mes.pointsPerContract, mes.qty]).toEqual([4000, 4, 2])
  })
  it('scale-in: points = quantity-weighted exit − entry (not dollars ÷ an arbitrary count)', () => {
    const b = builder()
    const [a1, a2, x] = [b.next(), b.next(), b.next()]
    // buy 1 @5000, buy 1 @5002, sell 2 @5004 (one exit fill on two rows): VWAP entry 5001 -> +3 pt; gross (4+2)×50 = $300
    const { state, lab } = labOf([
      b.lot({ buyId: a1, sellId: x, qty: 1, buyPx: 5000, sellPx: 5004, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:03:00' }),
      b.lot({ buyId: a2, sellId: x, qty: 1, buyPx: 5002, sellPx: 5004, buyTs: '03/03/2026 10:01:00', sellTs: '03/03/2026 10:03:00' }),
    ])
    expect(lab.trips).toHaveLength(1)
    const m = settledMeasures(lab, state)[0]
    expect([m.qty, m.grossCents, m.pointsPerContract]).toEqual([2, 30000, 3])
  })
  it('scale-out partial exits stay one trade in one entry bucket', () => {
    const b = builder()
    const [e, x1, x2] = [b.next(), b.next(), b.next()]
    // buy 2 @5000; sell 1 @5001 at 10:05, sell 1 @5003 at 10:40 -> +2 pt avg; entry 10:00 bucket
    const { state, lab } = labOf([
      b.lot({ buyId: e, sellId: x1, buyPx: 5000, sellPx: 5001, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:05:00' }),
      b.lot({ buyId: e, sellId: x2, buyPx: 5000, sellPx: 5003, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:40:00' }),
    ])
    const ms = settledMeasures(lab, state)
    expect(ms).toHaveLength(1)
    expect(ms[0].pointsPerContract).toBe(2)
    expect(ms[0].durationMin).toBe(40)
    expect(clockBuckets(ms, 30).map((r) => [r.key, r.n])).toEqual([[600, 1]])
  })
  it('reversal: one fill closing a long and opening a short gives two trades with their own points', () => {
    const b = builder()
    const [a, r, c] = [b.next(), b.next(), b.next()]
    // buy 1 @5000 (a); sell 2 @5004 (r) closes the long (+4) and opens a short; buy 1 @5001 (c) closes it (+3)
    const { state, lab } = labOf([
      b.lot({ buyId: a, sellId: r, buyPx: 5000, sellPx: 5004, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:02:00' }),
      b.lot({ buyId: c, sellId: r, buyPx: 5001, sellPx: 5004, buyTs: '03/03/2026 10:06:00', sellTs: '03/03/2026 10:02:00' }),
    ])
    const ms = settledMeasures(lab, state).sort((x, y) => x.entryMs - y.entryMs)
    expect(ms.map((m) => [m.direction, m.pointsPerContract, m.grossCents])).toEqual([['long', 4, 20000], ['short', 3, 15000]])
    expect(lab.trips[1].reversalIn).toBe(true)
  })
  it('a genuine $0 trade is a scratch: in n, neither win nor loss, its own points bin', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 9, days: 3 }).concat([b.trade({ day: '03/10/2026', px: 5000, out: 5000 })]))
    const g = groupStats(settledMeasures(lab, state))
    expect([g.n, g.wins, g.losses, g.scratches]).toEqual([10, 5, 4, 1])
    expect(pointBin(0)).toBe('z')
  })
  it('point bins by magnitude on the side of the sign', () => {
    expect([pointBin(-10), pointBin(-9.75), pointBin(-1), pointBin(-0.25), pointBin(0.25), pointBin(1), pointBin(2.99), pointBin(10)])
      .toEqual(['l10', 'l5', 'l1', 'l0', 'g0', 'g1', 'g2', 'g10'])
  })
})

describe('ET entry time, DST and the 18:00 roll (A1, A2)', () => {
  it('etEntryMinutes equals time.js etMinutesOfMs for every minute of both 2026 DST change days and around midnight', () => {
    const starts = [Date.UTC(2026, 2, 7, 12), Date.UTC(2026, 10, 0, 12), Date.UTC(2026, 0, 15, 0), Date.UTC(2026, 6, 4, 0)]
    for (const s0 of starts) for (let ms = s0; ms < s0 + 36 * 3600000; ms += 60000 + 7) expect(etEntryMinutes(ms)).toBe(etMinutesOfMs(ms))
  })
  it('09:29:59 and 09:30:00 fall in different 30-minute buckets; a 15:55 -> 16:10 trade is bucketed by entry', () => {
    const b = builder()
    const { state, lab } = labOf([
      b.trade({ entry: '09:29:59', exit: '09:31:00' }),
      b.trade({ entry: '09:30:00', exit: '09:30:30', day: '03/04/2026' }),
      b.trade({ entry: '15:55:00', exit: '16:10:00', day: '03/05/2026' }),
    ])
    const rows = clockBuckets(settledMeasures(lab, state), 30)
    expect(rows.map((r) => [r.label, r.n])).toEqual([['09:00–09:30 ET', 1], ['09:30–10:00 ET', 1], ['15:30–16:00 ET', 1]])
  })
  it('DST: 10:00 ET on both sides of the March 8 2026 change lands in the same hour bucket', () => {
    const b = builder()
    const { state, lab } = labOf([b.trade({ day: '03/06/2026', entry: '10:00:00', exit: '10:01:00' }), b.trade({ day: '03/09/2026', entry: '10:00:00', exit: '10:01:00' })])
    const ms = settledMeasures(lab, state)
    expect(ms.map((m) => m.entryMin)).toEqual([600, 600])
    expect(new Set(ms.map((m) => m.entryMs - Date.parse(`2026-03-0${m.entryDay === '2026-03-06' ? 6 : 9}T00:00:00Z`))).size).toBe(2) // different UTC offsets
  })
  it('17:59:59 and 18:00:00 belong to different trading days; Sunday 18:05 is Monday', () => {
    const b = builder()
    const { state, lab } = labOf([
      b.trade({ day: '03/03/2026', entry: '17:59:59', exit: '17:59:59' === '' ? '' : '18:30:00' }),
      b.trade({ day: '03/04/2026', entry: '18:00:00', exit: '18:20:00' }),
      b.trade({ day: '03/08/2026', entry: '18:05:00', exit: '18:15:00' }), // Sunday evening
    ])
    const ms = settledMeasures(lab, state).sort((a, c) => a.entryMs - c.entryMs)
    expect(ms.map((m) => m.entryDay)).toEqual(['2026-03-03', '2026-03-05', '2026-03-09'])
    // the first enters Tuesday and exits after the roll: weekday by ENTRY, counted in the cross-day footnote
    expect(ms[0].exitDay).toBe('2026-03-04')
    const wd = weekdayBuckets(ms)
    expect(wd.rows.map((r) => [r.label, r.n])).toEqual([['Monday', 1], ['Tuesday', 1], ['Wednesday', 0], ['Thursday', 1], ['Friday', 0]])
    expect(wd.crossDay).toBe(1)
  })
  it('session windows reuse the cockpit windows (read-only) and every settled trade lands in exactly one', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 12, days: 4, hour: 9, startMin: 31 }).concat(spread({ b, n: 6, days: 3, hour: 14 })))
    const ms = settledMeasures(lab, state)
    const s = sessionBuckets(ms)
    expect(s.reduce((a, r) => a + r.n, 0)).toBe(ms.length)
  })
})

describe('registered sample rules (statistical safeguards)', () => {
  it('n = 9: values hidden; n = 10: building; 20 over 4 days: not ranked; 20 over 5 days: eligible', () => {
    const b = builder()
    const g = (n, days) => groupStats(settledMeasures(...Object.values(labOf(spread({ b, n, days }))).reverse()))
    const nine = g(9, 3)
    expect(nine.status).toBe('hidden')
    expect(nine).not.toHaveProperty('totalCents')
    expect(nine).not.toHaveProperty('winRate')
    expect(g(10, 5).status).toBe('building')
    expect(g(20, 4).status).toBe('building')
    expect(g(20, 5).status).toBe('eligible')
  })
  it('one eligible bucket shows no cards; two do; 30-minute rows are never ranked (no cards object)', () => {
    const b = builder()
    const one = view(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 9, days: 3, hour: 11 })))
    expect(one.time.hourlyCards.shown).toBe(false)
    const b2 = builder()
    const two = view(spread({ b: b2, n: 20, days: 5, hour: 10 }).concat(spread({ b: b2, n: 20, days: 5, hour: 11, win: (i) => i % 4 === 0 })))
    expect(two.time.hourlyCards.shown).toBe(true)
    const card = (k) => two.time.hourlyCards.cards.find((c) => c.key === k)
    expect(card('total').winners).toEqual(['10:00–11:00 ET']) // 10 × +$100 − 10 × $50 = +$500 vs 5×100 − 15×50 = −$250
    expect(card('lowTotal').winners).toEqual(['11:00–12:00 ET'])
    expect(card('consistent').withheld).toMatch(/10\+ days/) // only 5 days each
    expect(two.time).not.toHaveProperty('halfHourCards')
  })
  it('ties are reported as ties, never broken silently', () => {
    const b = builder()
    const v = view(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 20, days: 5, hour: 11 })))
    const c = v.time.hourlyCards.cards.find((x) => x.key === 'avg')
    expect(c.tie).toBe(true)
    expect(c.winners).toEqual(['10:00–11:00 ET', '11:00–12:00 ET'])
  })
  it('mixed ES and MES (one market): dollar cards withheld, points / win rate / counts still compared', () => {
    const b = builder()
    const v = view(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 20, days: 5, hour: 11, sym: 'MESH6' })))
    expect(v.header.mixedInstruments).toBe(true)
    const cards = Object.fromEntries(v.time.hourlyCards.cards.map((c) => [c.key, c]))
    expect(cards.total.withheld).toMatch(/mixed instruments/)
    expect(cards.avg.withheld).toMatch(/mixed/)
    expect(cards.points.winners).toBeTruthy()
    expect(cards.winRate.winners).toBeTruthy()
  })
  it('profit factor with no losses is undefined (null), never infinite', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 10, days: 5, win: () => true }))
    expect(groupStats(settledMeasures(lab, state)).profitFactor).toBeNull()
  })
})

describe('golden figures on a frozen synthetic history', () => {
  // 20 long winners/losers alternating at 10:xx over 5 days (+2 / −1 pt ES) and 10 shorts at 14:xx over 5 days (all −1 pt)
  const b = builder()
  const rows = spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 10, days: 5, hour: 14, dir: 'short', win: () => false }))
  const v = view(rows)
  it('overall', () => {
    const o = v.header.overall
    // longs: 10 × +$100 + 10 × −$50 = +$500; shorts: 10 × −$50 = −$500 -> total $0, 10 wins / 20 losses
    expect([o.n, o.wins, o.losses, o.totalCents, o.days]).toEqual([30, 10, 20, 0, 5])
    expect(o.winRate).toBeCloseTo(1 / 3, 12)
    expect(o.avgWinCents).toBe(10000)
    expect(o.avgLossCents).toBe(-5000)
    expect(o.profitFactor).toBeCloseTo(100000 / 100000, 12)
    expect(o.avgPoints).toBeCloseTo((10 * 2 - 10 - 10) / 30, 12)
  })
  it('long vs short', () => {
    const [l, s] = v.direction
    expect([l.n, l.totalCents, l.winRate, l.avgPoints, l.status]).toEqual([20, 50000, 0.5, 0.5, 'eligible'])
    expect([s.n, s.totalCents, s.winRate, s.avgPoints, s.status, s.profitFactor]).toEqual([10, -50000, 0, -1, 'building', 0])
  })
  it('bucket totals add up to the settled gross', () => {
    const total = v.header.overall.totalCents
    for (const set of [v.time.hourly, v.time.halfHour, v.time.sessions, v.direction, v.duration]) {
      expect(set.reduce((a, r) => a + (r.totalCents ?? 0), 0)).toBe(total) // all shown groups here have n ≥ 10
    }
    expect(v.weekday.rows.reduce((a, r) => a + r.n, 0)).toBe(30)
  })
  it('time × direction', () => {
    expect(v.timeByDirection.map((r) => [r.label, r.long.n, r.short.n])).toEqual([['10:00–11:00 ET', 20, 0], ['14:00–15:00 ET', 0, 10]])
  })
  it('duration: every trade is 30 s', () => {
    expect(v.duration.find((r) => r.key === 'lt1').n).toBe(30)
  })
  it('points distribution: counts only, by direction', () => {
    const bins = Object.fromEntries(v.points.bins.map((x) => [x.key, x]))
    expect([bins.g2.n, bins.l1.n, bins.l1.long, bins.l1.short]).toEqual([10, 20, 10, 10])
    expect(v.points.bins.reduce((a, x) => a + x.n, 0)).toBe(30)
  })
  it('clustered ±range (by trading day) is reported only for rankable groups', () => {
    // every day of the long set has the same mix (2 wins, 2 losses): residuals cancel, so no range is shown
    expect(v.direction[0].avgCi).toBeNull() // identical days: the range is not estimable (never shown as ± 0)
    expect(v.direction[1].avgCi).toBeNull()
    // days that differ: days 1-2 all winners (+$100), days 3-5 all losers (−$50); mean $10; day residual sums
    // (cents) 4×(+9000) twice and 4×(−6000) three times -> s = 2×36000² + 3×24000²; se = sqrt(5/4 × s)/20
    const b2 = builder()
    const v2 = view(spread({ b: b2, n: 20, days: 5, win: (i) => i % 5 < 2 }))
    expect(v2.direction[0].avgCents).toBe(1000)
    expect(v2.direction[0].avgCi).toBeCloseTo(2.776 * Math.sqrt(1.25 * (2 * 36000 ** 2 + 3 * 24000 ** 2)) / 20, 9)
  })
})

describe('clustered range (hand-computed)', () => {
  it('CR1 sandwich over day clusters', () => {
    // values 1..10, two per cluster c0..c4 -> mean 5.5; cluster residual sums: (1+2-11)=-8, (3+4-11)=-4, 0, 4, 8
    // s = 64+16+0+16+64 = 160; se = sqrt(5/4 × 160)/10 = sqrt(200)/10
    const r = clusteredRange([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], ['a', 'a', 'b', 'b', 'c', 'c', 'd', 'd', 'e', 'e'])
    expect(r.mean).toBe(5.5)
    expect(r.halfWidth).toBeCloseTo(2.776 * Math.sqrt(200) / 10, 12)
    expect(clusteredRange([1, 2, 3, 4], ['a', 'b', 'c', 'd'])).toBeNull() // fewer than 5 clusters
  })
})

describe('R: only from a typed stop, same formula as ideaStats', () => {
  it('missing R is excluded and counted; wrong-side stop is reported, not used', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 12, days: 4 }))
    const k = lab.trips.map((t) => t.tripKey)
    let d = state.decisions
    d = annotateTrip(d, k[0], { plannedStop: 4998 }).decisions // long @5000 stop 4998 -> risk 8 ticks × $12.50 = $100
    d = annotateTrip(d, k[1], { plannedStop: 5003 }).decisions // wrong side
    const s2 = setDecisions(state, d)
    const ms = deriveLab(s2).trips.map((t) => tripMeasures(t, d.tripNotes))
    const m0 = ms.find((m) => m.tripKey === k[0])
    expect([m0.riskCents, m0.r]).toEqual([10000, m0.grossCents / 10000])
    expect(ms.find((m) => m.tripKey === k[1]).stopIssue).toMatch(/not on the losing side/)
    const g = groupStats(ms)
    expect(g.withStop).toBe(1)
    expect(g.avgR).toBeNull() // fewer than 20 trades with a stop
  })
  it('parity with analytics.js ideaStats for every attempt with a stop', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 6, days: 1 }))
    const keys = lab.trips.map((t) => t.tripKey)
    let d = confirmIdea(state.decisions, keys, lab.tripsByKey).decisions
    keys.forEach((k, i) => { d = annotateTrip(d, k, { plannedStop: 4999 - i * 0.25 }).decisions })
    const st = ideaStats(Object.values(d.ideas)[0], lab.tripsByKey, d.tripNotes)
    for (const a of st.attempts) {
      const own = tripRisk(lab.tripsByKey[a.tripKey], d.tripNotes[a.tripKey])
      expect([own.riskCents, own.r]).toEqual([a.riskCents, a.r])
    }
  })
})

describe('net: header only, never per bucket, never inferred', () => {
  const b = builder()
  const rows = spread({ b, n: 10, days: 2 }).concat(spread({ b, n: 10, days: 2, hour: 14, dir: 'short' }))
  it('no fees -> unavailable; partial -> unavailable with k of N; all days -> value; narrowing filter -> per-day only', () => {
    const { state, lab } = labOf(rows)
    expect(performanceView(lab, state).header.net.state).toBe('none')
    const s1 = setDayFee(state, '2026-03-02', 1000)
    expect(performanceView(deriveLab(s1), s1).header.net).toMatchObject({ state: 'partial', netCents: null })
    const s2 = setDayFee(s1, '2026-03-03', 2000)
    const v2 = performanceView(deriveLab(s2), s2)
    expect(v2.header.net).toMatchObject({ state: 'days', feesCents: 3000, netCents: v2.header.overall.totalCents - 3000 })
    const v3 = performanceView(deriveLab(s2), s2, { direction: 'long' })
    expect(v3.header.net.state).toBe('filtered')
    expect(v3.direction[0]).not.toHaveProperty('netCents') // no bucket ever carries net
  })
  it('report fee total applies only to the unfiltered history', () => {
    const { state } = labOf(spread({ b: builder(), n: 30, days: 3 }))
    const s = setExternal(state, { reportFeesCents: 5000 })
    expect(performanceView(deriveLab(s), s).header.net.state).toBe('report')
    expect(performanceView(deriveLab(s), s, { from: '2026-03-03' }).header.net.state).toBe('none')
  })
})

describe('provisional trips, reconciliation, isolation, overlapping imports', () => {
  it('a provisional trip is excluded from every figure and counted in the header', () => {
    const b = builder()
    const [a, x, y, z] = [b.next(), b.next(), b.next(), b.next()]
    const rows = spread({ b, n: 10, days: 5 }).concat([
      // long closed and a new short opened in the SAME second on opposite sides -> provisional (order from fill ids)
      b.lot({ buyId: a, sellId: x, buyPx: 5000, sellPx: 5001, buyTs: '03/20/2026 11:00:00', sellTs: '03/20/2026 11:01:00' }),
      b.lot({ buyId: z, sellId: y, buyPx: 5000, sellPx: 5003, buyTs: '03/20/2026 11:01:00', sellTs: '03/20/2026 11:01:00' }),
    ])
    const { state, lab } = labOf(rows)
    const prov = lab.trips.filter((t) => t.provisional).length
    expect(prov).toBeGreaterThan(0)
    const v = performanceView(lab, state)
    expect(v.header.provisionalExcluded).toBe(prov)
    expect(v.header.trades).toBe(lab.trips.length - prov)
  })
  it('reconciliation failure withholds the whole section (no partial figures)', () => {
    const { state, lab } = labOf(spread({ b: builder(), n: 10, days: 2 }))
    const s = setExternal(state, { reportGrossCents: 1 })
    const v = performanceView(deriveLab(s), s)
    expect(v).toEqual({ withheld: true, reason: expect.stringMatching(/withheld until Reconciliation passes/) })
    expect(lab.recon.ok).toBe(true)
  })
  it('two account labels: the view starts on ONE (most recently traded), never combined silently; filter isolates', () => {
    const b = builder()
    const first = labOf(spread({ b, n: 10, days: 2 }), { accountLabel: 'Eval A' })
    const both = labOf(spread({ b, n: 12, days: 3, dayList: WEEKDAYS_MAR.slice(5) }), { accountLabel: 'Eval B' }, first.state)
    expect(accountsOf(both.lab.trips)).toEqual(['Eval B', 'Eval A'])
    expect(defaultAccount(both.lab.trips)).toBe('Eval B')
    expect(defaultAccount(first.lab.trips)).toBe(ALL) // one label: nothing to choose
    const vb = performanceView(both.lab, both.state, { account: 'Eval B' })
    expect([vb.header.trades, vb.header.accounts]).toEqual([12, ['Eval B']])
    const va = performanceView(both.lab, both.state, { account: 'Eval A' })
    expect([va.header.trades, va.header.accounts]).toEqual([10, ['Eval A']])
    expect(performanceView(both.lab, both.state, { account: ALL }).header.accounts).toEqual(['Eval A', 'Eval B'])
  })
  it('importing the same CSV again (or an overlapping one) leaves every figure unchanged', () => {
    const b = builder()
    const rows = spread({ b, n: 20, days: 5 })
    const once = labOf(rows)
    const twice = labOf(rows.slice(5), {}, once.state) // overlap: rows already present are counted once
    const strip = (v) => JSON.stringify({ ...v, weekly: null })
    expect(strip(performanceView(twice.lab, twice.state))).toBe(strip(performanceView(once.lab, once.state)))
  })
})

describe('filters', () => {
  it('every visible metric derives from the same filtered set', () => {
    const b = builder()
    const v = view(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 10, days: 5, hour: 14, dir: 'short' })), { direction: 'short' })
    expect(v.header.trades).toBe(10)
    expect(v.direction.map((r) => r.n)).toEqual([0, 10])
    expect(v.time.hourly.map((r) => r.n)).toEqual([10])
    expect(v.points.n).toBe(10)
  })
  it('entry-time window: inclusive start, exclusive end, wraps midnight', () => {
    const m = (entryMin) => ({ ...DEFAULT_FILTERS, entryMin, account: 'x', entryDay: '2026-03-03', root: 'ES', symbol: 'ESH6', direction: 'long', ideaId: null })
    const f = { ...DEFAULT_FILTERS, timeFrom: 570, timeTo: 600 }
    expect([passes(m(569), f), passes(m(570), f), passes(m(599), f), passes(m(600), f)]).toEqual([false, true, true, false])
    const night = { ...DEFAULT_FILTERS, timeFrom: 1080, timeTo: 120 }
    expect([passes(m(1100), night), passes(m(60), night), passes(m(600), night)]).toEqual([true, true, false])
  })
})

describe('trade-idea intelligence (C)', () => {
  it('attempt figures, recovery after an initial loss, repeats that added loss', () => {
    const b = builder()
    // idea 1 (day 1): −1, −1, +2 pt -> first loss, recovered (gross 0 ≥ 0), repeats added +$50... later sum +$50 > 0
    // idea 2 (day 2): −1, −1 -> repeats added loss; idea 3 (day 3): +2 single
    const day = (d, wins) => wins.map((w, k) => b.trade({ day: d, entry: `10:0${2 * k}:00`, exit: `10:0${2 * k}:30`, px: 5000, out: w ? 5002 : 4999 }))
    const rows = [...day('03/02/2026', [false, false, true]), ...day('03/03/2026', [false, false]), ...day('03/04/2026', [true])]
    const { state, lab } = labOf(rows)
    let d = state.decisions
    for (const dayKey of ['2026-03-02', '2026-03-03', '2026-03-04']) d = confirmIdea(d, lab.trips.filter((t) => t.tradingDay === dayKey).map((t) => t.tripKey), lab.tripsByKey).decisions
    const s = setDecisions(state, d)
    const lab2 = deriveLab(s)
    const ms = Object.fromEntries(lab2.trips.map((t) => [t.tripKey, tripMeasures(t, d.tripNotes)]))
    const intel = ideaIntelligence(confirmedIdeaStats(d, lab2.trips), ms)
    const [i1, i2, i3] = intel.rows
    expect([i1.attempts, i1.grossCents, i1.totalPoints, i1.afterFirstLossCents, i1.recoveredAfterInitialLoss, i1.repeatsAddedLoss]).toEqual([3, 0, 0, 5000, true, false])
    expect([i2.attempts, i2.grossCents, i2.recoveredAfterInitialLoss, i2.repeatsAddedLoss, i2.afterFirstLossCents]).toEqual([2, -10000, false, true, -5000])
    expect([i3.attempts, i3.recoveredAfterInitialLoss, i3.repeatsAddedLoss, i3.afterFirstLossCents]).toEqual([1, null, null, null])
    expect([intel.single.ideas, intel.multi.ideas, intel.lostFirst, intel.recovered, intel.repeatsAddedLoss]).toEqual([1, 2, 2, 1, 1])
    expect(i1.committedMin).toBeCloseTo(4.5, 12) // 10:00:00 -> 10:04:30
    expect(i1.riskState).toBe('needs a stop on every attempt')
  })
})

describe('habits, progress, progression, weekly review (D, G)', () => {
  it('after-a-result pairs use the same rule as analytics.js afterResult', () => {
    const b = builder()
    const { lab } = labOf(spread({ b, n: 30, days: 5, win: (i) => i % 3 === 0 }))
    const mine = afterResultDetail(lab.trips)
    const theirs = afterResult(lab.trips)
    expect([mine.loss.n, mine.win.n]).toEqual([theirs[0].n, theirs[1].n])
  })
  it('progress compares equal windows only when both halves are complete; no "improved" wording', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 44, days: 11, win: (i) => i >= 22 }))
    const p = progress(settledMeasures(lab, state))
    expect(p[0]).toMatchObject({ size: 20, available: true })
    expect(p[1]).toMatchObject({ size: 50, available: false, reason: 'needs 100 settled trades (44 in this view)' })
    expect(p[2]).toMatchObject({ kind: 'days', available: false })
    expect(p[0].recent.n).toBe(20)
    expect(JSON.stringify(p)).not.toMatch(/improv|better|worse/i)
  })
  it('account progression stays per account label and per history', () => {
    const b = builder()
    const first = labOf(spread({ b, n: 4, days: 2 }), { accountLabel: 'Eval A' })
    const both = labOf(spread({ b, n: 4, days: 2, dayList: WEEKDAYS_MAR.slice(5) }), { accountLabel: 'Eval B' }, first.state)
    const pr = accountProgression(both.lab.trips.map((t) => tripMeasures(t)))
    expect(pr.map((p) => [p.account, p.days, p.points[0].cumCents])).toEqual([['Eval A', 2, 20000], ['Eval B', 2, 20000]]) // day 1 = two +$100 winners
    expect(pr[1].points[0].day).toBe('2026-03-09') // Eval B never starts from Eval A's running total
  })
  it('weekly review: factual, every question names its trades or idea', () => {
    const b = builder()
    const rows = spread({ b, n: 10, days: 5 }).concat([b.trade({ day: '03/04/2026', entry: '11:00:00', exit: '11:01:00', px: 5000, out: 4990 })])
    const { state, lab } = labOf(rows)
    const ms = settledMeasures(lab, state)
    expect(weekOf('2026-03-04')).toBe('2026-03-02')
    const w = weeklyReview(ms, ms, [], state.external, '2026-03-02')
    expect(w.trades).toBe(11)
    expect(w.losers[0].grossCents).toBe(-50000)
    expect(w.questions.length).toBe(3)
    for (const q of w.questions) expect(q.tripKeys.length + (q.ideaId ? 1 : 0)).toBeGreaterThan(0)
    expect(w.questions[0].text).toMatch(/largest loss/)
    expect(JSON.stringify(w.questions)).not.toMatch(/you should|edge|best time|feel|emotion|tilt|revenge/i)
  })
})

describe('coverage and weekday no-trade days', () => {
  it('no-trade days come from import coverage for the selected account', () => {
    const b = builder()
    // trades on Mon 03/02 and Wed 03/04: Tuesday 03/03 is inside the import span but has no trades
    const { state, lab } = labOf([b.trade({ day: '03/02/2026' }), b.trade({ day: '03/04/2026' })])
    const cov = dateCoverage(state, lab.trips)
    const v = performanceView(lab, state, {}, cov)
    expect(v.weekday.rows.find((r) => r.label === 'Tuesday').noTradeDays).toBe(1)
  })
})

// Building a large synthetic history is CPU-heavy; in the parallel suite it starves other timing tests. The regular
// suite checks 5,000 trades; the 20,000-trade benchmark runs on its own with PERF_BENCH=1 (reported in the release notes).
function bigHistory(n) {
  const b = builder()
  const rows = []
  const days = []
  for (let d = 0; d < 400; d++) { const dt = new Date(Date.UTC(2024, 0, 1) + d * 86400000); const w = dt.getUTCDay(); if (w > 0 && w < 6) days.push(`${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${String(dt.getUTCDate()).padStart(2, '0')}/${dt.getUTCFullYear()}`) }
  for (let i = 0; i < n; i++) {
    const day = days[i % days.length], k = Math.floor(i / days.length)
    const h = 9 + Math.floor(k / 30), m = (k % 30) * 2
    rows.push(b.trade({ day, entry: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`, exit: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:40`, dir: i % 3 ? 'long' : 'short', px: 5000, out: i % 3 ? (i % 2 ? 5001.5 : 4999.25) : 4998 }))
  }
  return labOf(rows)
}
function timedView({ state, lab }) {
  const t0 = performance.now()
  const v = performanceView(lab, state)
  v.weekly(v.weeks[v.weeks.length - 1])
  return { v, ms: performance.now() - t0 }
}

describe('performance budget (large synthetic history)', () => {
  it('5,000 trades: one full view (every bucket set, cards, ideas, progress, a weekly review) under 1.5 s', () => {
    const h = bigHistory(5000)
    const { v, ms } = timedView(h)
    expect(v.header.trades).toBe(5000)
    expect(ms).toBeLessThan(1500)
  }, 120000)
  it.skipIf(!process.env.PERF_BENCH)('BENCH 20,000 trades: one full view under 2 s (run alone: PERF_BENCH=1)', () => {
    const h = bigHistory(20000)
    expect(h.lab.trips.length).toBe(20000)
    const { v, ms } = timedView(h)
    // eslint-disable-next-line no-console
    console.log(`PERF_BENCH 20000 trades: performanceView + weekly = ${ms.toFixed(0)} ms`)
    expect(v.header.trades).toBe(20000)
    expect(ms).toBeLessThan(2000)
  }, 300000)
})

describe('financial review repairs (2026-10-17) — each reproduces the reviewer\'s scenario', () => {
  it('#1/#4 the weekly review carries no net (header only), even with fees typed', () => {
    const b = builder()
    const { state } = labOf(spread({ b, n: 10, days: 5 }).concat(spread({ b, n: 10, days: 5, hour: 14, dir: 'short' })))
    let s = state
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) s = setDayFee(s, d, 1000)
    const v = performanceView(deriveLab(s), s, { direction: 'long' })
    expect(v.header.net.state).toBe('filtered')
    const w = v.weekly(v.weeks[0])
    expect(w).not.toHaveProperty('netCents')
    expect(JSON.stringify(w)).not.toMatch(/net/i)
  })
  it('#2 header net and the gross shown beside it use the same trades (provisional included)', () => {
    const b = builder()
    const [a, x, y, z] = [b.next(), b.next(), b.next(), b.next()]
    const rows = spread({ b, n: 10, days: 5 }).concat([
      b.lot({ buyId: a, sellId: x, buyPx: 5000, sellPx: 5001, buyTs: '03/06/2026 11:00:00', sellTs: '03/06/2026 11:01:00' }),
      b.lot({ buyId: z, sellId: y, buyPx: 5000, sellPx: 5003, buyTs: '03/06/2026 11:01:00', sellTs: '03/06/2026 11:01:00' }),
    ])
    const { state } = labOf(rows)
    let s = state
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) s = setDayFee(s, d, 100)
    const v = performanceView(deriveLab(s), s)
    expect(v.header.provisionalExcluded).toBeGreaterThan(0)
    expect(v.header.net.grossCents).toBe(v.header.grossInView)
    expect(v.header.net.netCents).toBe(v.header.grossInView - 500)
    expect(v.header.grossInView).not.toBe(v.header.overall.totalCents) // settled-only total differs and is labelled as such
  })
  it('#3 a date range whose edge a trade crosses (held through the 18:00 roll) withholds net', () => {
    const b = builder()
    const rows = spread({ b, n: 36, days: 6 }).concat([b.trade({ day: '03/04/2026', entry: '17:30:00', exit: '18:30:00', px: 5000, out: 5010 })])
    const { state } = labOf(rows)
    let s = state
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-09']) s = setDayFee(s, d, 100)
    const lab = deriveLab(s)
    expect(performanceView(lab, s, { from: '2026-03-02', to: '2026-03-04' }).header.net.state).toBe('edge') // entered 03-04, exits 03-05
    expect(performanceView(lab, s, { from: '2026-03-02', to: '2026-03-05' }).header.net.state).toBe('days') // range holds both days
  })
  it('#5 weekly "next trade after a loss" never bridges a provisional trip', () => {
    const b = builder()
    const [a, x, y, z] = [b.next(), b.next(), b.next(), b.next()]
    const rows = spread({ b, n: 10, days: 5 }).concat([
      b.trade({ day: '03/04/2026', entry: '10:50:00', exit: '10:55:00', px: 5000, out: 4999 }), // loss
      b.lot({ buyId: a, sellId: x, buyPx: 5000, sellPx: 5001, buyTs: '03/04/2026 11:00:00', sellTs: '03/04/2026 11:01:00' }),
      b.lot({ buyId: z, sellId: y, buyPx: 5000, sellPx: 5003, buyTs: '03/04/2026 11:01:00', sellTs: '03/04/2026 11:01:00' }),
      b.trade({ day: '03/04/2026', entry: '11:02:00', exit: '11:03:00', px: 5000, out: 5002 }),
    ])
    const { state, lab } = labOf(rows)
    const v = performanceView(lab, state)
    const lossKey = lab.trips.find((t) => !t.provisional && t.entryMs === Date.parse('2026-03-04T15:50:00Z')).tripKey
    expect(v.afterResult.loss.tripKeys).not.toContain(lab.trips.find((t) => t.entryMs === Date.parse('2026-03-04T16:02:00Z')).tripKey)
    const w = v.weekly('2026-03-02')
    expect(w.afterLoss.tripKeys).not.toContain(lab.trips.find((t) => t.entryMs === Date.parse('2026-03-04T16:02:00Z')).tripKey)
    expect(lossKey).toBeTruthy()
  })
  it('#6 a filter never creates a false "next trade": the real next trade (a short) is kept', () => {
    const b = builder()
    const rows = [
      b.trade({ day: '03/03/2026', entry: '10:00:00', exit: '10:01:00', dir: 'long', px: 5000, out: 4999 }),
      b.trade({ day: '03/03/2026', entry: '10:10:00', exit: '10:11:00', dir: 'short', px: 5000, out: 4999 }),
      b.trade({ day: '03/03/2026', entry: '10:20:00', exit: '10:21:00', dir: 'long', px: 5000, out: 5001 }),
    ]
    const { state, lab } = labOf(rows)
    const v = performanceView(lab, state, { direction: 'long' })
    expect(v.afterResult.loss.n).toBe(1)
    expect(v.afterResult.loss.sameDirection).toBe(0) // the next trade after the long loss was the short
  })
  it('#7 account progression ignores direction/time filters for one account and for all accounts alike', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 10, days: 5 }).concat(spread({ b, n: 10, days: 5, hour: 14, dir: 'short' })))
    const all = performanceView(lab, state).progression
    expect(performanceView(lab, state, { direction: 'long' }).progression).toEqual(all)
    expect(performanceView(lab, state, { direction: 'long', account: 'Eval A' }).progression).toEqual(all)
  })
  it('minor: net is withheld under 10 settled trades (gross cannot be derived from net + fees)', () => {
    const b = builder()
    const { state } = labOf(spread({ b, n: 3, days: 3 }))
    let s = state
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04']) s = setDayFee(s, d, 100)
    expect(performanceView(deriveLab(s), s).header.net).toMatchObject({ netCents: null, state: 'low-sample' })
  })
})

describe('statistical review repairs (2026-10-17)', () => {
  it('A1: the ± range uses t with G − 1 degrees of freedom (conservative between table rows)', async () => {
    const { t95 } = await import('./performanceAnalytics.js')
    expect([t95(4), t95(9), t95(11), t95(29), t95(500)]).toEqual([2.776, 2.262, 2.228, 2.06, 1.98])
  })
  it('idea groups follow the sample rules (hidden under 10 ideas, values stripped)', () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({ attempts: 2, grossCents: -100, totalPoints: -1, committedMin: 3, firstResultCents: -100, laterResultsCents: [0], id: `I${i}` }))
    const single = Array.from({ length: 12 }, (_, i) => ({ id: `S${i}`, attempts: 1, grossCents: 100, firstResultCents: 100, laterResultsCents: [], attemptsWithPlannedStop: 0, attemptCount: 1, sequenceUnavailable: null, attempts_: [] }))
    expect(rows.length).toBe(3)
    const fake = (list) => list.map((r) => ({ id: r.id, sequenceUnavailable: null, attempts: Array.from({ length: r.attempts }, (_, k) => ({ n: k + 1, tripKey: `${r.id}-${k}`, grossCents: k ? 0 : r.grossCents })), attemptCount: r.attempts, grossCents: r.grossCents, firstResultCents: r.firstResultCents, laterResultsCents: r.laterResultsCents, attemptsWithPlannedStop: 0, plannedRiskCents: null, direction: 'long', symbol: 'ESH6', tradingDay: '2026-03-03' }))
    const intel = ideaIntelligence(fake(rows).concat(fake(single)), {})
    expect(intel.multi).toEqual({ ideas: 3, status: 'hidden' })
    expect(intel.single.status).toBe('building')
    expect(intel.single.winRate).toBe(1)
  })
  it('weekly re-entry question lists only the re-entries within 2 minutes, all of them', () => {
    const b = builder()
    const rows = spread({ b, n: 10, days: 5 }).concat([
      b.trade({ day: '03/04/2026', entry: '11:00:00', exit: '11:01:00', px: 5000, out: 4999 }),
      b.trade({ day: '03/04/2026', entry: '11:02:00', exit: '11:03:00', px: 5000, out: 4999 }), // 1 min after a loss
      b.trade({ day: '03/04/2026', entry: '11:20:00', exit: '11:21:00', px: 5000, out: 5001 }), // 17 min after a loss
    ])
    const { state, lab } = labOf(rows)
    const w = performanceView(lab, state).weekly('2026-03-02')
    const q = w.questions.find((x) => /within 2 minutes/.test(x.text))
    const key1102 = lab.trips.find((t) => t.entryMs === Date.parse('2026-03-04T16:02:00Z')).tripKey
    expect(q.tripKeys).toContain(key1102)
    expect(q.tripKeys).not.toContain(lab.trips.find((t) => t.entryMs === Date.parse('2026-03-04T16:20:00Z')).tripKey)
  })
  it('weekly baseline rates are withheld when either side has fewer than 10 trades', () => {
    const b = builder()
    const rows = spread({ b, n: 4, days: 2 }).concat(spread({ b, n: 12, days: 4, dayList: WEEKDAYS_MAR.slice(5) }))
    const { state, lab } = labOf(rows)
    const w = performanceView(lab, state).weekly('2026-03-09')
    expect(w.baseline).toEqual({ weeks: 1, n: 4, tooFew: true })
  })
  it('hidden groups carry their trade count only (no days, no long/short split)', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 7, days: 3 }))
    expect(groupStats(settledMeasures(lab, state))).toEqual({ n: 7, status: 'hidden' })
  })
})

describe('D1 instrument default (owner ruling 2026-10-17)', () => {
  it('defaults to the selected account\'s most traded instrument; a tie or no trades needs an explicit choice', async () => {
    const { dominantRoot, defaultFilters, CHOOSE } = await import('./performanceAnalytics.js')
    const b = builder()
    const esMost = labOf(spread({ b, n: 12, days: 4, hour: 10 }).concat(spread({ b, n: 5, days: 5, hour: 11, sym: 'MESH6' })))
    expect(dominantRoot(esMost.lab.trips)).toEqual({ root: 'ES', counts: { ES: 12, MES: 5 } })
    expect(defaultFilters(esMost.lab.trips).root).toBe('ES')
    const b2 = builder()
    const tie = labOf(spread({ b: b2, n: 6, days: 3, hour: 10 }).concat(spread({ b: b2, n: 6, days: 3, hour: 11, sym: 'MESH6' })))
    expect(dominantRoot(tie.lab.trips).root).toBeNull()
    const f = defaultFilters(tie.lab.trips)
    expect(f.root).toBe(CHOOSE)
    const v = performanceView(tie.lab, tie.state, f)
    expect(v.needsInstrument).toBe(true)
    expect(v).not.toHaveProperty('header') // no figure at all until a choice
    expect(dominantRoot([]).root).toBeNull()
  })
  it('the dominant instrument is per account', async () => {
    const { dominantRoot } = await import('./performanceAnalytics.js')
    const b = builder()
    const a = labOf(spread({ b, n: 10, days: 2 }), { accountLabel: 'Eval A' })
    const both = labOf(spread({ b, n: 12, days: 3, dayList: WEEKDAYS_MAR.slice(5), sym: 'MESH6' }), { accountLabel: 'Eval B' }, a.state)
    expect(dominantRoot(both.lab.trips, 'Eval A').root).toBe('ES')
    expect(dominantRoot(both.lab.trips, 'Eval B').root).toBe('MES')
  })
})

describe('final review repairs (2026-10-17)', () => {
  it('MEDIUM: on a one-instrument history the D1 default instrument does not hide net', async () => {
    const { defaultFilters } = await import('./performanceAnalytics.js')
    const b = builder()
    const { state } = labOf(spread({ b, n: 20, days: 5 }))
    let s = state
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) s = setDayFee(s, d, 100)
    const lab = deriveLab(s)
    const f = defaultFilters(lab.trips)
    expect(f.root).toBe('ES')
    expect(performanceView(lab, s, f).header.net).toMatchObject({ state: 'days', feesCents: 500 })
  })
  it('a filter that removes trades still withholds net (ES chosen in an ES + MES history; direction)', () => {
    const b = builder()
    const { state } = labOf(spread({ b, n: 20, days: 5 }).concat(spread({ b, n: 10, days: 5, hour: 14, sym: 'MESH6' })))
    let s = state
    for (const d of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) s = setDayFee(s, d, 100)
    const lab = deriveLab(s)
    expect(performanceView(lab, s, { root: 'ES' }).header.net.state).toBe('filtered')
    expect(performanceView(lab, s, { root: '*', direction: 'long' }).header.net.state).toBe('days') // every trade is long: removes nothing
    expect(performanceView(lab, s, { root: '*' }).header.net.state).toBe('days')
  })
})
