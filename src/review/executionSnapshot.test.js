// V1.4 Execution analytics: what one Performance CSV establishes, per account, with its source and coverage — and the
// directive's known case (62 rows -> 53 round trips, 3 trading dates, +$2,825 gross, $365 commissions, +$2,460 net).
import { describe, it, expect } from 'vitest'
import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, setBrokerSummaries, brokerSummariesOf } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { journalCandidates } from './journalCandidates.js'
import { resolveScope, scopedAnalytics } from './scope.js'
import { executionSnapshot, streakRuns, BOUNDARY, ownerFlatId } from './executionSnapshot.js'
import { KNOWN_CASE_CSV, KNOWN_DAY_FEES, KNOWN_SUMMARY, KNOWN_DAYS, knownCaseTrips } from '../test/fixtures/v14Synthetic.js'
import { PERIOD_A_CSV, buildCsv } from '../test/fixtures/v12Synthetic.js'

const TZ = 'America/New_York'
const imp = (state, text, fileName, accountLabel = 'Sim Eval 1') => {
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.ok).toBe(true)
  return addImport(state, parsed, meta).state
}
// flat: true = the owner answered every flat check (all 'check' trips owner-proven)
const snap = (s, { flat = false } = {}) => {
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
  const ownerFlat = new Set(flat ? j.pending.map((c) => ownerFlatId(c.tripKey, c.check.key)) : [])
  return executionSnapshot(lab, s, j, { summaries: brokerSummariesOf(s), ownerFlat })
}
const withFees = (s, fees) => ({ ...s, external: { ...s.external, dayFeesCents: { ...fees } } })
const known = () => imp(emptyState(), KNOWN_CASE_CSV, 'known.csv')

describe('the known case, from one CSV and nothing else', () => {
  it('62 platform rows, 53 round trips, 3 trading dates, +$2,825 gross — no fees: no net, and says so', () => {
    const x = snap(known())
    expect(x.status).toBe('ready')
    const [a] = x.accounts
    expect(a.account).toBe('Sim Eval 1')
    expect(a.selfAttributed).toBe(true)
    expect(a.coverage).toMatchObject({ files: 1, rows: 62, trips: 53, days: 3, firstDay: KNOWN_DAYS[0], lastDay: KNOWN_DAYS[2], roots: ['ES'] })
    expect(a.coverage.fills).toBeGreaterThan(53)
    expect(a.money.grossCents).toBe(282500)
    expect(a.money.rowGrossCents).toBe(282500)
    expect(a.money.netCents).toBeNull()
    expect(a.money.fees).toMatchObject({ mode: 'none', feesCents: null, knownDays: 0, days: 3 })
    expect(a.days.map((d) => d.day)).toEqual([...KNOWN_DAYS])
    expect(a.days.every((d) => d.feesCents === null && d.netCents === null)).toBe(true)
  })
  it('$365 typed as day fees for all three days -> +$2,460 net, basis "day fees"', () => {
    const [a] = snap(withFees(known(), KNOWN_DAY_FEES)).accounts
    expect(a.money.fees).toMatchObject({ mode: 'days', feesCents: 36500, knownDays: 3, days: 3 })
    expect(a.money.netCents).toBe(246000)
    expect(a.money.netBasis).toBe('day-fees')
  })
  it('$365 from a matching broker summary -> +$2,460 net, basis "broker summary"; the summary is never filled from the CSV', () => {
    const s = setBrokerSummaries(known(), [{ id: 'bs-0000000000ab', account: 'Sim Eval 1', note: '', enteredAt: '2026-04-23T12:00:00.000Z', ...KNOWN_SUMMARY }])
    const [a] = snap(s).accounts
    expect(a.money.netCents).toBe(246000)
    expect(a.money.netBasis).toBe('broker-summary')
    expect(brokerSummariesOf(s)[0]).toMatchObject(KNOWN_SUMMARY) // typed values untouched
  })
  it('fees for only some days: no account net (never a zero fee for a missing day); the typed day has its own net', () => {
    const [a] = snap(withFees(known(), { '2026-04-15': 18800 })).accounts
    expect(a.money.fees).toMatchObject({ mode: 'partial', feesCents: null, knownDays: 1, days: 3 })
    expect(a.money.netCents).toBeNull()
    const d = Object.fromEntries(a.days.map((x) => [x.day, x]))
    expect(d['2026-04-15'].netCents).toBe(d['2026-04-15'].grossCents - 18800)
    expect(d['2026-04-16'].feesCents).toBeNull()
    expect(d['2026-04-16'].netCents).toBeNull()
  })
  it("once every trip's boundary is proven, equals the Lab's own figures for the same account (one truth)", () => {
    const s = withFees(known(), KNOWN_DAY_FEES)
    const lab = deriveLab(s)
    const res = resolveScope(lab, s, { kind: 'all', account: 'Sim Eval 1' })
    const o = scopedAnalytics(lab, s, res, { singleAccount: true }).overview
    const [a] = snap(s, { flat: true }).accounts
    expect([a.money.grossCents, a.money.netCents, a.trips.n, a.trips.wins, a.trips.losses, a.trips.winRate]).toEqual([o.totalCents, o.netCents, o.roundTrips - o.provisionalTrips, o.wins, o.losses, o.winRate])
    expect(a.trips.avgCents).toBe(o.avgCents) // gross expectancy per settled round trip
  })
  it('every round trip has exactly one boundary status, and the list carries no fee, stop or rule field', () => {
    const [a] = snap(known()).accounts
    expect([...BOUNDARY, 'owner'].reduce((n, k) => n + a.coverage.boundary[k], 0)).toBe(53)
    // one export: the middle day is proven by the file; the first and last day need ONE flat check (start + end) for
    // this account, contract and file — every one of those trips shares it
    expect(a.coverage.boundary).toMatchObject({ proven: 20, check: 33, owner: 0, edge: 0, provisional: 0, ineligible: 0 })
    expect(new Set(a.list.filter((t) => t.status === 'check').map((t) => t.checkKey)).size).toBe(1)
    expect(a.list).toHaveLength(53)
    for (const t of a.list) {
      expect(BOUNDARY).toContain(t.status)
      for (const k of ['feesCents', 'stop', 'plannedStop', 'rules', 'followedRules', 'setup', 'netCents']) expect(t).not.toHaveProperty(k)
    }
    expect(a.list.reduce((n, t) => n + t.grossCents, 0)).toBe(282500)
    expect(a.list.reduce((n, t) => n + t.rows, 0)).toBe(62)
  })
  it('before the flat check, win/loss counts ONLY the 20 proven trips; the 33 unproven are described apart, gross still exact (fin HIGH 1)', () => {
    const [a] = snap(known()).accounts
    expect(a.coverage.counted).toBe(20)
    expect(a.trips.n).toBe(20)
    expect(a.apart.n).toBe(33)
    expect(a.money.grossCents).toBe(282500)
    const proven = a.list.filter((t) => t.status === 'proven')
    expect(a.apart.grossCents + proven.reduce((n, t) => n + t.grossCents, 0)).toBe(282500)
    expect(a.trips.wins).toBe(proven.filter((t) => t.grossCents > 0).length)
    expect(a.time.hourly.reduce((n, b) => n + b.n, 0)).toBe(20)
    // the first and last day's sessions hold a trip not counted: their path (drop, giveback) is not known
    expect(a.days.filter((d) => d.pathUnavailable).map((d) => d.day)).toEqual([KNOWN_DAYS[0], KNOWN_DAYS[2]])
    expect(a.sequence.drawdownDaysUnavailable).toBe(2)
    expect(a.sequence.giveback.pathUnavailable).toBe(2)
  })
  it("the owner's flat check moves those trips to 'owner' — owner-confirmed, never broker-verified", () => {
    const [a] = snap(known(), { flat: true }).accounts
    expect(a.coverage.boundary).toMatchObject({ proven: 20, owner: 33, check: 0 })
    expect(a.coverage.counted).toBe(53)
  })
  it('no day with a known path: the biggest drop is null (not known), never $0', () => {
    const [a] = snap(known()).accounts
    const all = snap(imp(emptyState(), buildCsv(knownCaseTrips().slice(0, 3), { firstId: 900000600000 }), 'one-day.csv')).accounts[0]
    expect(all.sequence.drawdownCents).toBeNull()
    expect(a.sequence.drawdownCents).not.toBeNull()
  })
  it('time-of-day and session buckets, streaks, re-entry and giveback come from the timestamps alone', () => {
    const [a] = snap(known(), { flat: true }).accounts
    expect(a.time.sessions.reduce((n, b) => n + b.n, 0)).toBe(a.trips.n)
    expect(a.time.hourly.reduce((n, b) => n + b.n, 0)).toBe(a.trips.n)
    expect(a.sequence.streaks.win).toBeGreaterThan(0)
    expect(a.sequence.streaks.loss).toBeGreaterThan(0)
    expect(a.sequence.reentry.pairs).toBe(53 - 3) // consecutive pairs within each of the 3 sessions
    expect(a.sequence.giveback.sessions).toBe(3)
  })
})

describe('coverage and uncertainty stay visible', () => {
  it('two account labels are two blocks, never combined', () => {
    let s = imp(known(), PERIOD_A_CSV, 'other.csv', 'Sim Eval 2')
    s = withFees(s, { ...KNOWN_DAY_FEES, '2026-04-14': 900 })
    const x = snap(s)
    expect(x.accounts.map((b) => b.account).sort()).toEqual(['Sim Eval 1', 'Sim Eval 2'])
    const a1 = x.accounts.find((b) => b.account === 'Sim Eval 1')
    expect(a1.money.grossCents).toBe(282500)
    expect(a1.coverage.rows).toBe(62)
    const a2 = x.accounts.find((b) => b.account === 'Sim Eval 2')
    expect(a2.coverage.rows).toBe(9)
  })
  it('an overlapping second export adds no duplicate row, trip or dollar', () => {
    const overlap = buildCsv(knownCaseTrips().slice(0, 12), { firstId: 900000400000 }) // the first 12 trips again, same fill ids
    const s = imp(known(), overlap, 'again.csv')
    const [a] = snap(s).accounts
    expect([a.coverage.rows, a.coverage.trips, a.money.grossCents, a.coverage.files]).toEqual([62, 53, 282500, 2])
  })
  it('an evening trade after 18:00 ET belongs to the NEXT trading date (the roll), also across the DST change', () => {
    const csv = buildCsv([
      { day: '2026-10-28', dir: 'long', qty: 1, entry: 5000, exits: [[1, 2]], atMin: 10 * 60 },
      { day: '2026-10-28', dir: 'short', qty: 1, entry: 5000, exits: [[1, 1]], atMin: 18 * 60 + 30 }, // Wed 18:30 EDT -> Thu
      { day: '2026-11-01', dir: 'long', qty: 1, entry: 5000, exits: [[1, -1]], atMin: 18 * 60 + 15 }, // Sun 18:15 EST (after DST ends) -> Mon
    ], { firstId: 900000500000 })
    const [a] = snap(imp(emptyState(), csv, 'roll.csv')).accounts
    expect(a.days.map((d) => [d.day, d.trips])).toEqual([['2026-10-28', 1], ['2026-10-29', 1], ['2026-11-02', 1]])
  })
  it('nothing imported -> null', () => {
    expect(snap(emptyState())).toBeNull()
  })
  it('streak runs stop at a provisional trip or a scratch and never bridge sessions', () => {
    const t = (day, ms, g, provisional = false) => ({ tripKey: `${day}-${ms}`, accountLabel: 'A', tradingDay: day, exitMs: ms, grossCents: g, provisional })
    expect(streakRuns([t('d1', 1, 5), t('d1', 2, 5), t('d1', 3, 0), t('d1', 4, 5), t('d2', 5, 5), t('d2', 6, -1), t('d2', 7, -1, true), t('d2', 8, -1)])).toEqual({ win: 2, loss: 1 })
  })
})
