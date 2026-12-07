// V1.2 Performance Intelligence & Account Reconciliation — engine tests (scope.js, brokerSummary.js, sessionIntel.js).
// SYNTHETIC data only (src/test/fixtures/v12Synthetic.js): generated fills, prices, dates and amounts.

import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, setBrokerSummaries, brokerSummariesOf, setDayFee } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { prepareArchive, parseArchive } from './archive.js'
import { afterResult, lossStreaks, overview } from './analytics.js'
import { scopeOptions, normalizeScope, resolveScope, scopedAnalytics, scopedExternal, scopeFees, scopedDecisions, accountImports } from './scope.js'
import { performanceView, defaultFilters } from './performanceAnalytics.js'
import { confirmIdea } from './ideas.js'
import { reconcileSummary, summaryForScope, summaryError, summariesError, emptyWeekdays, labFigures } from './brokerSummary.js'
import { sessionIntel, nextTradePairs, sessionGiveback } from './sessionIntel.js'
import { RAPID_REENTRY_MIN } from './sessionConfig.js'
import { buildCsv, PERIOD_A_CSV, PERIOD_B_CSV, PERIOD_B_SUMMARY, periodBTrips } from '../test/fixtures/v12Synthetic.js'

const TZ = 'America/New_York'
const ACCT = 'Sim Eval 1'
function imp(state, text, fileName, accountLabel = ACCT, timeZone = TZ) {
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.ok).toBe(true)
  return addImport(state, parsed, meta).state
}
const history = () => imp(imp(emptyState(), PERIOD_A_CSV, 'earlier.csv'), PERIOD_B_CSV, 'later.csv')
const view = (state, req) => { const lab = deriveLab(state); const opts = scopeOptions(lab, state, req && req.account); const sc = normalizeScope(req, opts); return { lab, opts, sc, res: resolveScope(lab, state, sc) } }
const SUM = { id: 'bs-0000000000aa', account: ACCT, note: '', enteredAt: '2026-04-23T12:00:00.000Z', ...PERIOD_B_SUMMARY }
const ARCH = { archiveId: 'th-' + 'a'.repeat(32), revision: 1, savedAt: '2026-04-23T12:00:00.000Z', commit: 'test' }

describe('synthetic fixtures have the intended shapes', () => {
  it('period A: 9 rows -> 11 round trips, +$1,400; period B: 62 rows -> 53 round trips, +$2,325, 30 / 32 rows, 110 contracts', () => {
    const a = deriveLab(imp(emptyState(), PERIOD_A_CSV, 'a.csv'))
    expect([a.lots.length, a.trips.length, a.trips.reduce((s, t) => s + t.grossCents, 0)]).toEqual([9, 8, 140000])
    const b = deriveLab(imp(emptyState(), PERIOD_B_CSV, 'b.csv'))
    expect([b.lots.length, b.trips.length, b.lots.reduce((s, l) => s + l.grossCents, 0)]).toEqual([62, 53, 232500])
    expect([b.lots.filter((l) => l.grossCents > 0).length, b.lots.filter((l) => l.grossCents < 0).length]).toEqual([30, 32])
    expect(b.lots.reduce((s, l) => s + l.qty, 0)).toBe(110)
    expect(new Set(b.trips.map((t) => t.tradingDay)).size).toBe(3)
    expect(a.recon.ok && b.recon.ok).toBe(true)
  })
})

describe('scope: latest import, one import, date range, all saved history', () => {
  it('all saved history = both periods: 71 rows, 61 round trips, 4 trading days, +$3,725 (nothing dropped)', () => {
    const { res } = view(history(), { kind: 'all' })
    expect([res.rows, res.trips.length, res.days.length, res.tripGrossCents, res.partialTrips.length]).toEqual([71, 61, 4, 372500, 0])
  })
  it('latest import = the later file only: 62 rows, 53 round trips, +$2,325; the earlier rows stay saved, counted outside', () => {
    const { res, opts } = view(history(), { kind: 'latest' })
    expect(opts.imports.map((i) => i.fileName)).toEqual(['earlier.csv', 'later.csv'])
    expect([res.rows, res.trips.length, res.tripGrossCents, res.outsideRows]).toEqual([62, 53, 232500, 9])
    expect(res.label).toBe('Latest import: later.csv')
  })
  it('one import: the earlier file', () => {
    const s = history()
    const first = accountImports(s, ACCT)[0]
    const { res } = view(s, { kind: 'import', importId: first.importId })
    expect([res.rows, res.trips.length, res.tripGrossCents]).toEqual([9, 8, 140000])
  })
  it('date range by exit trading day, inclusive; swapped dates are put in order and said so', () => {
    const s = history()
    expect(view(s, { kind: 'range', from: '2026-04-15', to: '2026-04-22' }).res.tripGrossCents).toBe(232500)
    expect(view(s, { kind: 'range', from: '2026-04-14', to: '2026-04-14' }).res.trips).toHaveLength(8)
    const sw = view(s, { kind: 'range', from: '2026-04-22', to: '2026-04-15' })
    expect([sw.sc.from, sw.sc.to, sw.res.rows]).toEqual(['2026-04-15', '2026-04-22', 62])
    expect(sw.sc.note).toMatch(/swapped/)
  })
  it('the latest import keeps rows it shares with an earlier overlapping file (its full content)', () => {
    // later file re-exports the earlier period too: 71 rows, 9 already known
    const both = PERIOD_A_CSV + PERIOD_B_CSV.split('\n').slice(1).join('\n')
    const s = imp(imp(emptyState(), PERIOD_A_CSV, 'a.csv'), both, 'a-and-b.csv')
    const { res } = view(s, { kind: 'latest' })
    expect([res.rows, res.trips.length, res.outsideRows]).toEqual([71, 61, 0])
    expect(s.imports[1]).toMatchObject({ added: 62, alreadyKnown: 9 })
  })
  it('re-importing the same file adds nothing and the latest import is still that file', () => {
    let s = history()
    const before = view(s, { kind: 'all' }).res
    s = imp(s, PERIOD_B_CSV, 'later (copy).csv') // same bytes -> same importId: refused as already imported
    expect(view(s, { kind: 'all' }).res.rows).toBe(before.rows)
    expect(s.imports).toHaveLength(2)
  })
  it('accounts are never combined: another account is counted outside, its rows never enter the figures', () => {
    let s = history()
    s = imp(s, buildCsv(periodBTrips(), { firstId: 700000000000 }), 'other.csv', 'Sim Eval 2')
    const v = view(s, { kind: 'all', account: ACCT })
    expect([v.res.rows, v.res.otherAccountRows]).toEqual([71, 62])
    expect(v.opts.accounts).toContain('Sim Eval 2')
    const v2 = view(s, { kind: 'all', account: 'Sim Eval 2' })
    expect([v2.res.rows, v2.res.tripGrossCents]).toEqual([62, 232500])
  })
  it('a round trip cut by the range edge is left out whole and listed (rows on both sides of the 18:00 ET roll)', () => {
    // entry 17:58 ET, exits 17:59 (day X) and 18:00 (day X+1): one trip, two rows on two trading days
    const csv = buildCsv([{ day: '2026-04-15', dir: 'long', qty: 2, entry: 5000, exits: [[1, 2], [1, 3]], atMin: 17 * 60 + 58 }], { firstId: 800000000000 })
    const s = imp(emptyState(), csv, 'roll.csv')
    const lab = deriveLab(s)
    expect(lab.trips).toHaveLength(1)
    expect(lab.trips[0].tradingDay).toBe('2026-04-16')
    const { res } = view(s, { kind: 'range', from: '2026-04-15', to: '2026-04-15' })
    expect([res.rows, res.trips.length, res.partialTrips.length, res.partialGrossCents]).toEqual([1, 0, 1, 25000])
  })
  it('the DST fall-back and the 18:00 roll place rows on the right trading day', () => {
    // 2026-11-01 (Sunday) 18:30 ET after the fall-back = trading day Monday 2026-11-02
    const csv = buildCsv([{ day: '2026-11-01', dir: 'short', qty: 2, entry: 5000, exits: [[2, 1]], atMin: 18 * 60 + 30 }], { firstId: 810000000000 })
    const s = imp(emptyState(), csv, 'dst.csv')
    expect(view(s, { kind: 'range', from: '2026-11-02', to: '2026-11-02' }).res.trips).toHaveLength(1)
    expect(view(s, { kind: 'range', from: '2026-11-01', to: '2026-11-01' }).res.trips).toHaveLength(0)
  })
  it('scoped analytics are the existing engines on the scope\'s trips (gross, counts, daily)', () => {
    const s = history()
    const { lab, res } = view(s, { kind: 'latest' })
    const a = scopedAnalytics(lab, s, res)
    expect(a.overview).toEqual(overview(res.trips, s.decisions, scopedExternal(lab, s.external, res)))
    expect([a.overview.totalCents, a.overview.roundTrips, a.overview.tradingDays, a.daily.length]).toEqual([232500, 53, 3, 3])
    expect(a.overview.netCents).toBeNull() // no fees typed: net stays unavailable
  })
  it('day fees count only for the scope\'s own days; a whole-history report fee only in "all"', () => {
    let s = setDayFee(history(), '2026-04-14', 7200)
    s = { ...s, external: { ...s.external, reportFeesCents: 50000 } }
    const { lab, res } = view(s, { kind: 'latest' })
    const ext = scopedExternal(lab, s.external, res)
    expect(ext.dayFeesCents).toEqual({})
    expect(ext.reportFeesCents).toBeNull()
    expect(scopedExternal(lab, s.external, view(s, { kind: 'all' }).res).reportFeesCents).toBe(50000)
    expect(scopedExternal(lab, s.external, view(s, { kind: 'all' }).res, { singleAccount: false }).reportFeesCents).toBeNull()
  })
  it('analytics stay withheld when the whole history does not reconcile', () => {
    const s = { ...history(), conflicts: [{ lotUid: 'x', reason: 'r', kept: {}, other: {} }] }
    const lab = deriveLab(s)
    expect(lab.analytics).toBeNull()
    expect(scopedAnalytics(lab, s, resolveScope(lab, s, { kind: 'all', account: ACCT }))).toBeNull()
  })
})

describe('broker summary reconciliation', () => {
  it('a typed summary for the later period MATCHES even with the earlier period saved in the same history', () => {
    const s = history()
    const lab = deriveLab(s)
    const r = reconcileSummary(SUM, lab)
    expect(r.status).toBe('matches')
    for (const k of ['rows', 'grossCents', 'winners', 'losers', 'netCents']) expect(r.figures[k].status, k).toBe('match')
    expect(r.figures.netCents.lab).toBe(188500) // the Lab's gross − the typed fees
    expect([r.lab.roundTrips, r.lab.rows, r.lab.contracts]).toEqual([53, 62, 110]) // round trips reported beside, not compared
    expect(r.coverage).toMatchObject({ rowsBefore: 9, daysBefore: ['2026-04-14'], rowsAfter: 0 })
    expect(r.coverage.emptyWeekdays).toEqual(['2026-04-17', '2026-04-20', '2026-04-21'])
    expect(lab.recon.ok).toBe(true) // a summary never touches reconciliation
  })
  it('the same figures typed for a range that includes the earlier day DIFFER, with the extra rows named', () => {
    const r = reconcileSummary({ ...SUM, from: '2026-04-14' }, deriveLab(history()))
    expect(r.status).toBe('differs')
    expect(r.figures.rows).toMatchObject({ status: 'differs', diff: 9 })
    expect(r.figures.grossCents).toMatchObject({ status: 'differs', diff: 140000 })
    expect(r.explain.join(' ')).toMatch(/9 more rows/)
  })
  it('a missing export: fewer rows in the Lab than the summary, said as such', () => {
    const s = imp(emptyState(), PERIOD_B_CSV, 'later.csv')
    const r = reconcileSummary({ ...SUM, from: '2026-04-14', rows: 71, grossCents: 372500, netCents: null, winners: null, losers: null }, deriveLab(s))
    expect(r.figures.rows).toMatchObject({ status: 'differs', diff: -9 })
    expect(r.explain.join(' ')).toMatch(/9 fewer rows/)
  })
  it('figures not typed are "not supplied" — never assumed; net without fees is not comparable', () => {
    const r = reconcileSummary({ ...SUM, rows: null, winners: null, losers: null, feesCents: null, netCents: 188500 }, deriveLab(history()))
    expect(r.figures.rows.status).toBe('not-supplied')
    expect(r.figures.feesCents.status).toBe('not-supplied')
    expect(r.figures.netCents).toMatchObject({ status: 'not-comparable', lab: null })
    expect(r.status).toBe('matches') // gross matched; nothing else typed that could be compared
    const none = reconcileSummary({ ...SUM, rows: null, winners: null, losers: null, grossCents: null, feesCents: null, netCents: null }, deriveLab(history()))
    expect(none.status).toBe('nothing-to-compare')
  })
  it('typed figures that disagree with each other are flagged (gross − fees ≠ net)', () => {
    const r = reconcileSummary({ ...SUM, netCents: 188400 }, deriveLab(history()))
    expect(r.status).toBe('differs')
    expect(r.consistency.join(' ')).toMatch(/typed net/)
    expect(r.figures.netCents).toMatchObject({ status: 'differs', diff: 100 })
  })
  it('a different account never matches another account\'s rows', () => {
    const r = reconcileSummary({ ...SUM, account: 'Nobody' }, deriveLab(history()))
    expect(r.lab.rows).toBe(0)
    expect(r.explain[0]).toMatch(/no rows of this account/)
  })
  it('rows and round trips are distinct counts: a mixed two-row trip is one winning trip but one winning and one losing row', () => {
    const f = labFigures(deriveLab(history()), ACCT, '2026-04-15', '2026-04-22')
    expect([f.winners, f.losers]).toEqual([30, 32])
    expect(f.tripWinners + f.tripLosers).toBe(53)
    expect(f.tripWinners).not.toBe(f.winners)
  })
  it('a summary supplies fees to a scope only when it covers exactly the scope\'s rows and matches', () => {
    const s = setBrokerSummaries(history(), [SUM])
    const latest = view(s, { kind: 'latest' })
    const fit = summaryForScope(brokerSummariesOf(s), latest.lab, latest.res)
    expect(fit && fit.summary.id).toBe(SUM.id)
    const a = scopedAnalytics(latest.lab, s, latest.res, { summaryFees: fit.summary.feesCents })
    expect([a.overview.fees.mode, a.overview.fees.feesCents, a.overview.netCents]).toEqual(['report', 44000, 188500])
    const all = view(s, { kind: 'all' })
    expect(summaryForScope(brokerSummariesOf(s), all.lab, all.res)).toBeNull() // different rows: net stays unavailable
    const off = setBrokerSummaries(history(), [{ ...SUM, grossCents: 172400 }])
    const v = view(off, { kind: 'latest' })
    expect(summaryForScope(brokerSummariesOf(off), v.lab, v.res)).toBeNull() // a summary that does not match supplies nothing
  })
  it('validation: malformed summaries are refused; ids are unique', () => {
    expect(summaryError(SUM)).toBeNull()
    expect(summaryError({ ...SUM, from: '2026-04-23' })).toMatch(/date range/)
    expect(summaryError({ ...SUM, feesCents: -1 })).toMatch(/amount/)
    expect(summaryError({ ...SUM, rows: 1.5 })).toMatch(/count/)
    expect(summaryError({ ...SUM, id: 'x' })).toMatch(/id/)
    expect(summariesError([SUM, SUM])).toMatch(/share an id/)
    expect(summariesError(undefined)).toBeNull()
  })
  it('empty weekdays skip weekends', () => {
    expect(emptyWeekdays('2026-04-17', '2026-04-20', [])).toEqual(['2026-04-17', '2026-04-20'])
  })
})

describe('saved history: summaries are kept, older histories are unchanged', () => {
  it('a history without summaries saves exactly as before V1.2 (no new key, same checksum)', () => {
    const s = history()
    const p = prepareArchive(s, ARCH, {})
    expect(p.error).toBeUndefined()
    expect(Object.keys(p.archive.payload)).not.toContain('brokerSummaries')
    expect(setBrokerSummaries(s, [])).toEqual(s)
    expect(prepareArchive(setBrokerSummaries(s, []), ARCH, {}).text).toBe(p.text)
  })
  it('summaries round-trip through the archive and restore exactly; trades are untouched', () => {
    const s = setBrokerSummaries(history(), [SUM])
    const p = prepareArchive(s, ARCH, {})
    const r = parseArchive(p.text)
    expect(r.error).toBeUndefined()
    expect(r.restored.state).toEqual(s)
    expect(brokerSummariesOf(r.restored.state)).toEqual([SUM])
    expect(deriveLab(r.restored.state).trips).toEqual(deriveLab(history()).trips)
  })
  it('a malformed summary in a file is refused (the archive does not restore)', () => {
    const s = setBrokerSummaries(history(), [SUM])
    const p = prepareArchive(s, ARCH, {})
    const o = JSON.parse(p.text)
    o.payload.brokerSummaries[0].rows = -3
    expect(parseArchive(JSON.stringify(o)).error).toBeTruthy() // checksum or validation: never accepted
  })
})

describe('session patterns', () => {
  const day = '2026-04-15'
  // trips one after another: points per trip at 2 contracts ($100 / point); spacing = minutes between entries
  const seq = (pts, { spacing = 5, start = 9 * 60 + 35, d = day } = {}) => pts.map((p, i) => ({ day: d, dir: 'long', qty: 2, entry: 5000, exits: [[2, p]], atMin: start + i * spacing }))
  const tripsOf = (trips, firstId = 600000000000) => deriveLab(imp(emptyState(), buildCsv(trips, { firstId }), 's.csv')).trips

  it('giveback: peak +$500 after two trades, then three losers back to $0', () => {
    const t = tripsOf(seq([3, 2, -2, -2, -1]))
    const si = sessionIntel(t)
    const g = si.sessions[0]
    expect([g.peakCents, g.closeCents, g.givebackCents, g.givebackShare, g.peakAfterTrade, g.tradesAfterPeak]).toEqual([50000, 0, 50000, 1, 2, 3])
    expect(si.summary).toMatchObject({ peakedAboveZero: 1, gaveBackMost: 1, peakedThenRed: 0, givebackCents: 50000, closedAtPeak: 0 })
    expect(si.summary.afterPeak).toMatchObject({ n: 3, losses: 3, totalCents: -50000 })
  })
  it('a session up then red is named; a session never above 0 has no peak to give back', () => {
    const si = sessionIntel([...tripsOf(seq([1, -3])), ...tripsOf(seq([-1, -1], { d: '2026-04-16' }), 610000000000)])
    expect(si.summary).toMatchObject({ sessions: 2, peakedAboveZero: 1, peakedThenRed: 1 })
    const never = si.sessions.find((x) => x.day === '2026-04-16')
    expect([never.peakCents, never.givebackCents, never.givebackShare]).toEqual([0, null, null])
  })
  it('a session with a provisional trade has its path withheld (counted, never guessed)', () => {
    const t = tripsOf(seq([3, -1])).map((x, i) => (i === 0 ? { ...x, provisional: true } : x))
    const g = sessionGiveback({ account: ACCT, day, trips: t })
    expect([g.pathUnavailable, g.givebackCents]).toEqual([true, null])
    expect(sessionIntel(t).summary.pathUnavailable).toBe(1)
  })
  it('rapid re-entry: within the configured minutes after a loss vs later', () => {
    expect(RAPID_REENTRY_MIN).toBe(2)
    // spacing 2 min, each trade lasts 1 min -> 1 min gap (rapid); spacing 10 -> 9 min gap
    const rapid = tripsOf(seq([-1, 2, -1, 1], { spacing: 2 }))
    const later = tripsOf(seq([-1, -1], { spacing: 10, d: '2026-04-16' }), 620000000000)
    const r = sessionIntel([...rapid, ...later]).reentry
    const g = Object.fromEntries(r.groups.map((x) => [x.key, x]))
    expect([g['loss-rapid'].n, g['loss-rapid'].totalCents]).toEqual([2, 30000])
    expect([g['loss-later'].n, g['loss-later'].totalCents]).toEqual([1, -10000])
    expect(g['win-rapid'].n).toBe(1)
    expect(r.pairs).toBe(4)
  })
  it('re-entry pairs follow afterResult\'s rule exactly (same pairs, same counts)', () => {
    const t = deriveLab(history()).trips
    const pairs = nextTradePairs(t)
    const [loss, win] = afterResult(t)
    expect(pairs.filter((p) => p.prev.grossCents < 0).length).toBe(loss.n)
    expect(pairs.filter((p) => p.prev.grossCents > 0).length).toBe(win.n)
    const si = sessionIntel(t).reentry.groups
    expect(si[0].n + si[1].n).toBe(loss.n)
    expect(si[2].n + si[3].n).toBe(win.n)
  })
  it('loss streaks reuse lossStreaks; no "trade after a streak" figure (it could only ever be a non-loss)', () => {
    const t = tripsOf(seq([-1, -1, -2, 3, -1, -1]))
    const st = sessionIntel(t).streaks
    expect(st.maxLength).toBe(lossStreaks(t).maxLength)
    expect([st.count, st.long, st.maxLength, st.lossCents]).toEqual([2, 1, 3, -60000])
    expect(st).not.toHaveProperty('nextTrade')
    expect(st.endedSession).toBe(1) // the second run ended the session
  })
  it('sessions are per account: the same day on two accounts is two sessions', () => {
    const a = tripsOf(seq([1, -1]))
    const b = tripsOf(seq([1, -1]), 630000000000).map((t) => ({ ...t, accountLabel: 'Other', tripKey: 'Other|' + t.tripKey }))
    expect(sessionIntel([...a, ...b]).summary.sessions).toBe(2)
  })
})

describe('financial review fixes (2026-10-31): fees and ideas follow the scope', () => {
  const MORNING = buildCsv(periodBTrips().slice(0, 4).map((t) => ({ ...t, day: '2026-04-15' })), { firstId: 900000100000 })
  it('BLOCKER 1: Performance under a scope never uses a whole-history report fee (same rule as Overview)', () => {
    let s = history()
    s = { ...s, external: { ...s.external, reportFeesCents: 50000 } }
    const lab = deriveLab(s)
    for (const req of [{ kind: 'latest' }, { kind: 'range', from: '2026-04-15', to: '2026-04-22' }]) {
      const { res } = view(s, req)
      const a = scopedAnalytics(lab, s, res)
      const pv = performanceView({ ...lab, trips: res.trips }, { ...s, external: a.external, decisions: a.decisions }, defaultFilters(res.trips))
      expect(a.overview.netCents).toBeNull()
      expect(pv.header.net.netCents).toBeNull()
    }
    const all = view(s, { kind: 'all' })
    expect(scopedAnalytics(lab, s, all.res).overview.netCents).toBe(372500 - 50000)
  })
  it('HIGH 2: a day fee is withheld from a scope that holds only part of that day (the typed fee is untouched)', () => {
    let s = imp(emptyState(), MORNING, 'morning.csv')
    s = imp(s, PERIOD_B_CSV, 'full.csv')
    s = setDayFee(s, '2026-04-15', 4000)
    const first = accountImports(s, ACCT)[0]
    const { lab, res } = view(s, { kind: 'import', importId: first.importId })
    const f = scopeFees(lab, s.external, res)
    expect(f.withheldFeeDays).toEqual(['2026-04-15'])
    expect(f.external.dayFeesCents).toEqual({})
    expect(scopedAnalytics(lab, s, res).daily[0].netCents).toBeNull()
    expect(s.external.dayFeesCents['2026-04-15']).toBe(4000)
    expect(res.cutDays).toEqual(['2026-04-15'])
    const full = view(s, { kind: 'range', from: '2026-04-15', to: '2026-04-15' })
    expect(scopeFees(full.lab, s.external, full.res).external.dayFeesCents).toEqual({ '2026-04-15': 4000 })
    expect(full.res.cutDays).toEqual([])
  })
  it('HIGH 3: a day fee for a day two accounts traded is not charged to either account alone', () => {
    let s = history()
    s = imp(s, buildCsv(periodBTrips().slice(0, 3).map((t) => ({ ...t, day: '2026-04-14' })), { firstId: 700000000000 }), 'other.csv', 'Sim Eval 2')
    s = setDayFee(s, '2026-04-14', 8000)
    for (const account of [ACCT, 'Sim Eval 2']) {
      const { lab, res } = view(s, { kind: 'all', account })
      const a = scopedAnalytics(lab, s, res, { singleAccount: false })
      expect(a.withheldFeeDays).toEqual(['2026-04-14'])
      expect(a.daily.find((d) => d.day === '2026-04-14').netCents).toBeNull()
    }
  })
  it('MEDIUM 4: an idea counts in a scope only when all its trades are in it; idea analytics are recomputed on the scope', () => {
    const s0 = history()
    const lab = deriveLab(s0)
    const day14 = lab.trips.filter((t) => t.tradingDay === '2026-04-14')
    const pair = day14.filter((t) => t.direction === day14[0].direction).slice(0, 2).map((t) => t.tripKey)
    const r = confirmIdea(s0.decisions, pair, lab.tripsByKey)
    const decisions = r.decisions || r
    expect(Object.keys(decisions.ideas)).toHaveLength(1)
    const s = { ...s0, decisions }
    const latest = view(s, { kind: 'latest' })
    expect(Object.keys(scopedDecisions(s.decisions, latest.res).decisions.ideas)).toHaveLength(0)
    expect(scopedAnalytics(deriveLab(s), s, latest.res).ideas).toHaveLength(0)
    // its trips are not "unreviewed": they were grouped, only left out of this view's idea figures
    const cross = [...pair.slice(0, 1), lab.trips.find((t) => t.tradingDay === '2026-04-15' && t.direction === day14[0].direction).tripKey]
    // (an idea spanning two days, as a loaded review may hold — built directly: confirmIdea keeps ideas within one day)
    const s2 = { ...s0, decisions: { ...s0.decisions, ideas: { I9: { id: 'I9', tripKeys: cross } } } }
    const a2 = scopedAnalytics(deriveLab(s2), s2, view(s2, { kind: 'latest' }).res)
    expect(a2.overview.unreviewedTrips).toBe(52)
    expect(a2.edgeIdeas).toBe(1)
    const all = view(s, { kind: 'all' })
    expect(scopedAnalytics(deriveLab(s), s, all.res).ideas).toHaveLength(1)
  })
  it('LOW 7: two matching summaries with different fees for the same rows give no net', () => {
    const s = setBrokerSummaries(history(), [SUM, { ...SUM, id: 'bs-0000000000bb', feesCents: 40000, netCents: 192500 }])
    const v = view(s, { kind: 'latest' })
    expect(summaryForScope(brokerSummariesOf(s), v.lab, v.res)).toBeNull()
  })
})

