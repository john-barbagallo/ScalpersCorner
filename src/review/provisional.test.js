// Provisional round trips (same-second opposite-side fills, ordered by fill id) — the reviewer's MEDIUM repair.
// Their gross stays in every money total; they are kept out of everything that counts, orders or sequences
// round trips, and an idea containing one has no attempt figures.
import { describe, it, expect } from 'vitest'
import { confirmIdea } from './ideas.js'
import { setDecisions, setExternal, setDayFee, emptyState } from './store.js'
import { deriveLab } from './index.js'
import { SEQUENCE_UNAVAILABLE } from './analytics.js'
import { syntheticState, importText, toCsv, row, SYNTHETIC_CSV, BODY } from '../test/fixtures/review/fixtures.js'
import GOLDEN from '../test/fixtures/review/golden-nonprovisional.json'

const labOf = (rows) => deriveLab(importText(emptyState(), toCsv(rows)).state)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

describe('a same-second reversal with ambiguous boundaries', () => {
  // short 1 at 10:00 (fill S0); at 10:05:00 a buy of 2 (B) and a sell of 1 (S1) in the SAME second. Read B
  // first, it is a reversal (short closed, long opened, then closed by S1): two trades. Read S1 first, it is
  // one short of 2 closed by B: one trade. The report cannot say which — fill ids decide, and both readings
  // must come out provisional, with the same exact gross and no attempt/timing figure built on them.
  const lots = (b, s1) => [
    row({ buy: b, sell: '300', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: '03/03/2026 10:05:00', st: '03/03/2026 10:00:00' }),
    row({ buy: b, sell: s1, bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:05:00', st: '03/03/2026 10:05:00' }),
  ]
  const asReversal = labOf(lots('301', '302')) // B's id first -> reversal
  const asOne = labOf(lots('302', '301')) // S1's id first -> one short trade

  it('the two id orders give different boundaries, every trade flagged provisional', () => {
    expect(asReversal.trips.map((t) => t.direction)).toEqual(['short', 'long'])
    expect(asOne.trips.map((t) => [t.direction, t.qty])).toEqual([['short', 2]])
    for (const t of [...asReversal.trips, ...asOne.trips]) expect(t.provisional).toBe(true)
  })

  it('exact gross is kept and reconciles either way', () => {
    for (const lab of [asReversal, asOne]) {
      expect(lab.recon.ok).toBe(true)
      expect(lab.analytics.overview.totalCents).toBe(15000)
      expect(lab.analytics.daily[0].grossCents).toBe(15000)
    }
  })

  it('nothing boundary- or sequence-sensitive is built on them', () => {
    for (const lab of [asReversal, asOne]) {
      const a = lab.analytics
      expect(a.overview).toMatchObject({ n: 0, wins: 0, losses: 0, winRate: null, roundTrips: lab.trips.length, provisionalTrips: lab.trips.length })
      expect(a.daily[0]).toMatchObject({ wins: 0, losses: 0, pathUnavailable: true, drawdownCents: null, points: [] })
      expect(sum(a.timeOfDay.byWindow.map((w) => w.n))).toBe(0)
      expect(a.timeOfDay.byHour).toEqual([])
      expect(a.afterResult.map((r) => r.n)).toEqual([0, 0])
      expect(a.provisional.trips).toBe(lab.trips.length)
    }
  })
})

describe('a confirmed idea containing a provisional trade', () => {
  // synthetic fixture + one clean losing long at 10:30 on 2026-03-10, before the provisional 11:00 / 11:05 pair
  const rows = [...BODY, row({ buy: '900000000130', sell: '900000000131', bp: '5040.00', sp: '5038.00', pnl: '$(100.00)', bt: '03/10/2026 10:30:00', st: '03/10/2026 10:40:00' })]
  const s0 = importText(emptyState(), toCsv(rows)).state
  const lab0 = deriveLab(s0)
  const key = (f) => lab0.trips.find((t) => t.legs[0].id === f).tripKey
  const [kClean, kP1, kP2] = ['900000000130', '900000000120', '900000000122'].map(key)
  const decisions = confirmIdea(s0.decisions, [kClean, kP1, kP2], lab0.tripsByKey).decisions
  const lab = deriveLab(setDecisions(s0, decisions))
  const a = lab.analytics
  const I1 = a.ideas.find((i) => i.id === 'I1')

  it('the fixture is what the test assumes: one clean trade, two provisional', () => {
    expect([kClean, kP1, kP2].map((k) => lab.tripsByKey[k].provisional)).toEqual([false, true, true])
  })

  it('attempt-sensitive figures are unavailable, with the reason', () => {
    expect(I1.sequenceUnavailable).toBe(SEQUENCE_UNAVAILABLE)
    expect(I1).toMatchObject({
      firstResultCents: null, laterResultsCents: null, firstWinAttempt: null, lossesBeforeFirstWinCents: null,
      noWinner: null, worstCumulativeCents: null, finalRecovered: null, plannedRiskCents: null, provisionalTrips: 2,
    })
    expect(I1.grossCents).toBe(-10000 + 0 + 10000) // plain sum of its trades, exact
  })

  it('no misleading attempt renumbering: the trades are listed but NOT numbered, no gaps, no "after loss"', () => {
    expect(I1.attempts.map((x) => x.tripKey)).toEqual([kClean, kP1, kP2])
    for (const x of I1.attempts) expect(x).toMatchObject({ n: null, gapMinFromPrev: null, prevWasLoss: null, riskCents: null, r: null })
  })

  it('the idea is left out of every attempt aggregate (the clean trade is NOT counted as a first attempt)', () => {
    const without = deriveLab(s0).analytics // same data, no ideas confirmed
    expect(a.attempts.map((b) => [b.key, b.n, b.totalCents])).toEqual(without.attempts.map((b) => [b.key, b.n, b.totalCents]))
    expect(a.attempts.every((b) => b.n === 0)).toBe(true)
    expect(a.reentry.n).toBe(0)
    expect(a.ideaSummary).toMatchObject({ ideas: 0, attempts: 0, excludedIdeas: 1, grossCents: 0 })
    expect(a.overview.largestLosingIdea).toBeNull()
    expect(a.overview.ideasWithProvisional).toBe(1)
    expect(a.provisional).toEqual({ trips: 2, ideasAffected: ['I1'] })
  })

  it('a clean idea next to it is unaffected', () => {
    const k104 = key('900000000104'), k106 = key('900000000106'), k108 = key('900000000108')
    const d = confirmIdea(decisions, [k104, k106, k108], lab0.tripsByKey).decisions
    const b = deriveLab(setDecisions(s0, d)).analytics
    expect(b.ideas.find((i) => i.id === 'I2')).toMatchObject({ sequenceUnavailable: null, firstWinAttempt: 3, lossesBeforeFirstWinCents: -17500 })
    expect(b.attempts.map((x) => x.n)).toEqual([1, 1, 1])
    expect(b.ideaSummary).toMatchObject({ ideas: 1, excludedIdeas: 1, grossCents: 57500 })
  })
})

describe('no provisional contamination of streaks, after-a-loss, time of day or the daily path', () => {
  // one trading day: clean loss · provisional scratch · provisional loss · clean loss. The 10:15:00 sell (404)
  // and buy (405) share a second -> both middle trades provisional.
  const lab = labOf([
    row({ buy: '401', sell: '402', bp: '5000.00', sp: '4999.00', pnl: '$(50.00)', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:05:00' }),
    row({ buy: '403', sell: '404', bp: '5000.00', sp: '5000.00', pnl: '$0.00', bt: '03/03/2026 10:10:00', st: '03/03/2026 10:15:00' }),
    row({ buy: '405', sell: '406', bp: '5000.00', sp: '4999.00', pnl: '$(50.00)', bt: '03/03/2026 10:15:00', st: '03/03/2026 10:20:00' }),
    row({ buy: '407', sell: '408', bp: '5000.00', sp: '4999.00', pnl: '$(50.00)', bt: '03/03/2026 10:30:00', st: '03/03/2026 10:35:00' }),
  ])
  const a = lab.analytics

  it('fixture: middle two provisional, outer two clean', () => {
    expect(lab.trips.map((t) => t.provisional)).toEqual([false, true, true, false])
  })
  it('a provisional loss never joins a losing streak (it breaks the run)', () => {
    expect(a.streaks.streaks).toEqual([]) // without the repair: provisional loss + clean loss = a 2-loss streak
    expect(a.streaks.maxLength).toBe(1)
  })
  it('after-a-loss skips every pair with a provisional trade on either side (no bridging)', () => {
    expect(a.afterResult.map((r) => [r.key, r.n])).toEqual([['loss', 0], ['win', 0]])
  })
  it('time of day counts the two clean entries only', () => {
    expect(a.timeOfDay.excludedProvisional).toBe(2)
    expect(a.timeOfDay.byHour).toEqual([expect.objectContaining({ hour: 10, n: 2, totalCents: -10000 })])
  })
  it('the day keeps its full gross; W/L counts the clean trades; the realized path is unavailable', () => {
    expect(a.daily[0]).toMatchObject({ grossCents: -15000, roundTrips: 4, provisionalTrips: 2, wins: 0, losses: 2, pathUnavailable: true, highCents: null, drawdownCents: null })
    expect(a.overview).toMatchObject({ totalCents: -15000, n: 2, losses: 2, worstDayDrawdownCents: 0, drawdownDaysUnavailable: 1 })
  })
})

describe('all trades non-provisional: outputs identical to before the repair', () => {
  // GOLDEN = analytics produced by the pre-repair code (bce6b81) for the synthetic fixture WITHOUT its
  // same-second pair, with ideas confirmed (multi-attempt + independents), a typed stop and supplied fees.
  // fields the repair ADDED (overview.roundTrips is new; daily rows always had roundTrips)
  const REPAIR_FIELDS = new Set(['provisional', 'provisionalTrips', 'pathUnavailable', 'drawdownDaysUnavailable', 'excludedIdeas', 'excludedProvisional', 'sequenceUnavailable', 'ideasWithProvisional'])
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !REPAIR_FIELDS.has(k)).map(([k, x]) => [k, strip(x)]))
    return v
  }
  const stripOverview = (o) => { const { roundTrips: _new, ...rest } = o; return rest }
  const text = SYNTHETIC_CSV.split('\n').filter((l) => l && !/,90000000012[0-3],/.test(l)).join('\n') + '\n'
  let s = importText(emptyState(), text, { fileName: 'perf.csv' }).state
  s = setExternal(setDecisions(s, GOLDEN.decisions), GOLDEN.external)
  for (const [day, cents] of Object.entries(GOLDEN.external.dayFeesCents)) s = setDayFee(s, day, cents)
  const lab = deriveLab(s)
  const a = lab.analytics

  it('no trade is provisional and every repair field reports nothing excluded', () => {
    expect(lab.trips.some((t) => t.provisional)).toBe(false)
    expect(a.provisional).toEqual({ trips: 0, ideasAffected: [] })
    expect(a.overview).toMatchObject({ provisionalTrips: 0, drawdownDaysUnavailable: 0, ideasWithProvisional: 0, roundTrips: lab.trips.length })
    expect(a.ideaSummary.excludedIdeas).toBe(0)
    expect(a.timeOfDay.excludedProvisional).toBe(0)
    expect(a.daily.every((d) => d.provisionalTrips === 0 && d.pathUnavailable === false)).toBe(true)
    expect(a.ideas.every((i) => i.sequenceUnavailable === null)).toBe(true)
  })

  it('every pre-existing figure is exactly the pre-repair value', () => {
    const { study, ...pre } = a // S7 addition — not a pre-existing figure
    expect(study.version).toBe('IDEA-METRICS-1')
    const now = JSON.parse(JSON.stringify({
      ...pre,
      daily: a.daily.map(({ trips, ...x }) => ({ ...x, tripKeys: trips.map((t) => t.tripKey) })),
      ideas: a.ideas.map(({ idea, ...x }) => ({ ...x, ideaTripKeys: idea.tripKeys })),
    }))
    expect(strip({ ...now, overview: stripOverview(now.overview) })).toEqual(GOLDEN.analytics)
  })

  it('the golden exercises the sequence paths (so the equality above means something)', () => {
    expect(GOLDEN.analytics.ideas.some((i) => i.attemptCount >= 3)).toBe(true)
    expect(GOLDEN.analytics.reentry.n).toBeGreaterThan(0)
    expect(GOLDEN.analytics.streaks.streaks.length).toBeGreaterThan(0)
    expect(GOLDEN.analytics.ideas.some((i) => i.plannedRiskCents != null)).toBe(true)
  })
})

describe('the full synthetic fixture (one provisional pair)', () => {
  it('limitations data: 2 trades excluded, gross total unchanged', () => {
    const lab = deriveLab(syntheticState())
    expect(lab.analytics.provisional).toEqual({ trips: 2, ideasAffected: [] })
    expect(lab.analytics.overview).toMatchObject({ totalCents: 243000, roundTrips: 12, n: 10 })
  })
})
