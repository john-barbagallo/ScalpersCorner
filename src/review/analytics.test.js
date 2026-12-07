import { describe, it, expect } from 'vitest'
import { resultStats, realizedPath, feeCoverage, ideaStats, ideaSummary, attemptBuckets, reentryAfterLoss, lossStreaks, afterResult, timeOfDay, overview, dailyStats } from './analytics.js'
import { confirmIdea, annotateTrip, markIndependent } from './ideas.js'
import { setExternal, setDayFee, emptyState } from './store.js'
import { deriveLab } from './index.js'
import { syntheticState } from '../test/fixtures/review/fixtures.js'

const s0 = syntheticState()
const lab = deriveLab(s0)
const T = lab.tripsByKey
const key = (f) => lab.trips.find((t) => t.legs[0].id === f).tripKey
const idea = confirmIdea(s0.decisions, [key('900000000104'), key('900000000106'), key('900000000108')], T).decisions

describe('resultStats', () => {
  it('wins, losses, scratches, PF and ratios over gross cents', () => {
    const r = resultStats([30000, -10000, -7500, 0])
    expect(r).toMatchObject({ n: 4, wins: 1, losses: 2, scratches: 1, winRate: 0.25, totalCents: 12500, avgWinCents: 30000, avgLossCents: -8750, largestLossCents: -10000 })
    expect(r.profitFactor).toBeCloseTo(30000 / 17500)
    expect(r.winLossRatio).toBeCloseTo(30000 / 8750)
  })
  it('no losses -> profit factor is null (undefined), never Infinity; empty is all-null', () => {
    expect(resultStats([100]).profitFactor).toBeNull()
    expect(resultStats([])).toMatchObject({ n: 0, winRate: null, avgCents: null, building: true })
  })
})

describe('realizedPath — closed-trade P&L only', () => {
  it('high, low, peak-to-trough drawdown and recovery from the low', () => {
    const p = realizedPath([300, -100, -75, 750].map((g, i) => ({ grossCents: g * 100, exitMs: i, tripKey: String(i) })))
    expect(p.points.map((x) => x.cumCents)).toEqual([30000, 20000, 12500, 87500])
    expect(p).toMatchObject({ highCents: 87500, lowCents: 0, drawdownCents: 17500, recoveryFromLowCents: 87500, closeCents: 87500 })
  })
  it('a day that starts with losses: low below zero, drawdown from the 0 start', () => {
    const p = realizedPath([-150, -150, 1500].map((g, i) => ({ grossCents: g * 100, exitMs: i, tripKey: String(i) })))
    expect(p).toMatchObject({ lowCents: -30000, drawdownCents: 30000, recoveryFromLowCents: 150000, closeCents: 120000 })
  })
  it('zero trades', () => {
    expect(realizedPath([])).toMatchObject({ points: [], drawdownCents: 0, closeCents: 0 })
  })
})

describe('daily performance (trading days, 18:00 ET roll)', () => {
  const days = dailyStats(lab.trips, idea, s0.external)
  it('three trading days with rows, trips and confirmed ideas counted', () => {
    expect(days.map((d) => [d.day, d.sourceRows, d.roundTrips, d.grossCents, d.confirmedIdeas])).toEqual([
      ['2026-03-03', 8, 6, 112500, 1],
      ['2026-03-09', 3, 3, 120000, 0],
      ['2026-03-10', 3, 3, 10500, 0],
    ])
  })
  it('keeps the ET calendar dates distinct from the trading day', () => {
    expect(days[0].calendarDaysEt).toEqual(['2026-03-02', '2026-03-03'])
    expect(days[1].calendarDaysEt).toEqual(['2026-03-08', '2026-03-09'])
  })
  it('day stats: drawdown + recovery', () => {
    expect(days[0]).toMatchObject({ wins: 4, losses: 2, highCents: 112500, drawdownCents: 17500 })
    expect(days[1]).toMatchObject({ lowCents: -30000, drawdownCents: 30000, recoveryFromLowCents: 150000 })
  })
  it('fees/net only for days with a supplied fee', () => {
    const s = setDayFee(s0, '2026-03-03', 2480)
    const d = dailyStats(lab.trips, idea, s.external)
    expect(d[0]).toMatchObject({ feesCents: 2480, netCents: 110020 })
    expect(d[1]).toMatchObject({ feesCents: null, netCents: null })
  })
})

describe('fee coverage — never allocated, never invented', () => {
  const days = ['a', 'b']
  it.each([
    [{ reportFeesCents: null, dayFeesCents: {} }, 'none', null],
    [{ reportFeesCents: null, dayFeesCents: { a: 5 } }, 'partial', null],
    [{ reportFeesCents: null, dayFeesCents: { a: 5, b: 7 } }, 'days', 12],
    [{ reportFeesCents: 19125, dayFeesCents: {} }, 'report', 19125],
  ])('%o', (ext, mode, fees) => {
    expect(feeCoverage(days, ext)).toMatchObject({ mode, feesCents: fees })
  })
  it('overview: net = gross - report fees; fee share of gross', () => {
    const s = setExternal(s0, { reportFeesCents: 24300 })
    const o = overview(lab.trips, idea, s.external)
    expect(o).toMatchObject({ totalCents: 243000, netCents: 218700 })
    expect(o.feesPctOfGross).toBeCloseTo(0.1)
  })
  it('overview without fees: net null', () => {
    expect(overview(lab.trips, idea, s0.external).netCents).toBeNull()
  })
})

describe('entry-attempt analysis (confirmed ideas only)', () => {
  const st = ideaStats(idea.ideas.I1, T, idea.tripNotes)
  it('attempts, losses before the first winner, net, recovery', () => {
    expect(st.attempts.map((a) => a.grossCents)).toEqual([-10000, -7500, 75000])
    expect(st).toMatchObject({
      attemptCount: 3, firstResultCents: -10000, laterResultsCents: [-7500, 75000], firstWinAttempt: 3,
      lossesBeforeFirstWinCents: -17500, noWinner: false, grossCents: 57500, totalLossCents: -17500,
      worstCumulativeCents: -17500, finalRecovered: true, plannedRiskCents: null,
    })
    expect(st.attempts.map((a) => a.gapMinFromPrev)).toEqual([null, 2.5, 8])
  })
  it('an idea that never wins reports all its losses and noWinner', () => {
    const d = confirmIdea(s0.decisions, [key('900000000114'), key('900000000116')], T).decisions
    const s = ideaStats(d.ideas.I1, T, {})
    expect(s).toMatchObject({ noWinner: true, lossesBeforeFirstWinCents: -30000, finalRecovered: false, firstWinAttempt: null })
  })
  it('risk and R exist ONLY where the owner typed a planned stop; wrong-side stops are reported, not used', () => {
    let d = annotateTrip(idea, key('900000000104'), { plannedStop: '5008' }).decisions // long @5010, 8 ticks
    d = annotateTrip(d, key('900000000106'), { plannedStop: '5012' }).decisions // above a long entry
    const s = ideaStats(d.ideas.I1, T, d.tripNotes)
    expect(s.attempts[0]).toMatchObject({ riskCents: 10000, r: -1 })
    expect(s.attempts[1]).toMatchObject({ riskCents: null, r: null })
    expect(s.attempts[1].stopIssue).toMatch(/not on the losing side/)
    expect(s.attempts[2].riskCents).toBeNull()
    expect(s).toMatchObject({ plannedRiskCents: 10000, attemptsWithPlannedStop: 1 })
  })
})

describe('entry timing review', () => {
  let d = markIndependent(idea, key('900000000101'), T).decisions
  d = markIndependent(d, key('900000000118'), T).decisions
  const ideas = Object.values(d.ideas).map((i) => ideaStats(i, T, {}))
  it('first / second / third+ with the number of distinct ideas (correlation disclosed)', () => {
    const b = attemptBuckets(ideas)
    expect(b.map((x) => [x.key, x.n, x.ideas, x.totalCents])).toEqual([['1', 3, 3, -10000 + 30000 + 150000], ['2', 1, 1, -7500], ['3+', 1, 1, 75000]])
    expect(b[0].building).toBe(true)
  })
  it('idea summary: what the early entries cost, attempts to the first winner, recoveries', () => {
    expect(ideaSummary(ideas)).toMatchObject({
      ideas: 3, multiAttemptIdeas: 1, attempts: 5, firstAttemptLossCents: -10000, lossesBeforeFirstWinCents: -17500,
      ideasWithWinner: 3, avgAttemptsToFirstWin: 5 / 3, ideasNeverWon: 0, ideasWithPriorLoss: 1, ideasFinalAttemptRecovered: 1,
      worstIdeaDownsideCents: -17500, grossCents: 57500 + 30000 + 150000, building: true,
    })
    expect(ideaSummary([])).toMatchObject({ ideas: 0, avgAttemptsToFirstWin: null, worstIdeaDownsideCents: null })
  })
  it('re-entry after a losing attempt, bucketed by minutes since that exit', () => {
    const r = reentryAfterLoss(ideas)
    expect(r.n).toBe(2)
    expect(r.medianGapMin).toBe(5.25)
    expect(r.buckets.map((x) => [x.key, x.n])).toEqual([['lt2', 0], ['2to5', 1], ['5to15', 1], ['ge15', 0]])
  })
  it('time of day by ET entry: named session windows + clock hours', () => {
    const t = timeOfDay(lab.trips)
    const w = Object.fromEntries(t.byWindow.map((x) => [x.key, x.n]))
    // A = 10:00-11:30 holds the 10:0x and 11:0x entries; the two PROVISIONAL 11:00 / 11:05 trades (same-second
    // tie) are left out, so A counts 5 of its 7 entries
    expect(w).toEqual({ A: 5, B: 2, C: 3, outside: 0 })
    expect(t.excludedProvisional).toBe(2)
    expect(t.byHour.find((h) => h.hour === 10).n).toBe(4)
  })
  it('consecutive-loss sequences within a trading day', () => {
    const s = lossStreaks(lab.trips)
    expect(s.maxLength).toBe(2)
    expect(s.streaks.map((x) => [x.day, x.length, x.lossCents])).toEqual([['2026-03-03', 2, -17500], ['2026-03-09', 2, -30000]])
  })
  it('behaviour after a loss vs after a win (next trade, same day)', () => {
    const [loss, win] = afterResult(lab.trips)
    expect(loss).toMatchObject({ key: 'loss', n: 4 })
    expect(win).toMatchObject({ key: 'win', n: 3 }) // MES win -> provisional ES trade is skipped (was 4)
    expect(loss.sizedUp).toBe(2) // 1 -> 2 contracts (scale-in trade) and 1 -> 3 after the Sunday losses
  })
})

describe('reconciliation gate blocks aggregates', () => {
  it('a row pnl that disagrees with prices -> no analytics at all', () => {
    const s = { ...s0, lots: { ...s0.lots } }
    const k = 'Eval A::900000000104|900000000105'
    s.lots[k] = { ...s.lots[k], reportedPnlCents: -9000 }
    const d = deriveLab(s)
    expect(d.recon.ok).toBe(false)
    expect(d.recon.checks.find((c) => c.id === 'row-pnl').detail).toMatch(/line 5/)
    expect(d.analytics).toBeNull()
    expect(d.trips).toHaveLength(12) // trades stay visible
  })
  it('a typed reference that disagrees fails; one that agrees passes', () => {
    expect(deriveLab(setExternal(s0, { reportRows: 14, reportGrossCents: 243000 })).recon.ok).toBe(true)
    const bad = deriveLab(setExternal(s0, { reportGrossCents: 243050 }))
    expect(bad.recon.ok).toBe(false)
    expect(bad.recon.checks.find((c) => c.id === 'ref-gross').status).toBe('fail')
  })
  it('daily fees that do not add up to the report fees fail', () => {
    let s = setExternal(s0, { reportFeesCents: 1000 })
    for (const day of ['2026-03-03', '2026-03-09', '2026-03-10']) s = setDayFee(s, day, 300)
    expect(deriveLab(s).recon.checks.find((c) => c.id === 'fees-agree').status).toBe('fail')
  })
  it('nothing imported -> not ok, no analytics', () => {
    const d = deriveLab(emptyState())
    expect(d.recon.ok).toBe(false)
    expect(d.analytics).toBeNull()
  })
  it('a single trade reconciles and yields analytics', () => {
    const one = { ...s0, lots: { [Object.keys(s0.lots)[0]]: Object.values(s0.lots)[0] } }
    // the 108/110 lot alone is half of a 2-lot exit: its fill 110 appears with qty 1 only -> still balanced
    const d = deriveLab(one)
    expect(d.trips).toHaveLength(1)
    expect(d.analytics.overview).toMatchObject({ n: 1, wins: 1 })
  })
})
