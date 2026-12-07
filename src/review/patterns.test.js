// V1.6 Performance Intelligence: the patterns of one account label, from SYNTHETIC histories only (v16Synthetic.js) —
// overlapping exports, a session with same-second fills, fees for some days, a second label with one short export.
// Every expected number below is counted by hand from the fixture's comments.
import { describe, it, expect } from 'vitest'
import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, setBrokerSummaries, brokerSummariesOf } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot, ownerFlatId } from './executionSnapshot.js'
import { patternsFor, feeDrag, sessionsOf, tripGroup } from './patterns.js'
import { V16_FILE_1, V16_FILE_2, V16_DAY_FEES, V16_OTHER_FILE, V16_DAYS } from '../test/fixtures/v16Synthetic.js'
import { KNOWN_CASE_CSV, KNOWN_SUMMARY } from '../test/fixtures/v14Synthetic.js'

const TZ = 'America/New_York'
const [D1, D2, D3, D4, D5, D6] = V16_DAYS
const imp = (s, text, fileName, accountLabel) => {
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.ok).toBe(true)
  return addImport(s, parsed, meta).state
}
const history = ({ fees = true, reversed = false } = {}) => {
  const files = [[V16_FILE_1, 'may-a.csv'], [V16_FILE_2, 'may-b.csv']]
  let s = emptyState()
  for (const [t, n] of reversed ? files.reverse() : files) s = imp(s, t, n, 'Sim Eval 1')
  s = imp(s, V16_OTHER_FILE, 'other.csv', 'Sim Eval 2')
  return fees ? { ...s, external: { ...s.external, dayFeesCents: { ...V16_DAY_FEES } } } : s
}
// flat: the owner answered every flat check (owner-confirmed, never broker-verified)
const snap = (s, { flat = false } = {}) => {
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
  return executionSnapshot(lab, s, j, { summaries: brokerSummariesOf(s), ownerFlat: new Set(flat ? j.pending.map((c) => ownerFlatId(c.tripKey, c.check.key)) : []) })
}
const acct = (x, name) => x.accounts.find((a) => a.account === name)
const ns = (groups) => groups.map((g) => g.n)

describe('the fixture: two overlapping exports, imported once', () => {
  it('35 round trips over 6 trading days, gross −$12.50; the shared day is counted once', () => {
    const a = acct(snap(history()), 'Sim Eval 1')
    expect(a.coverage).toMatchObject({ trips: 35, days: 6, files: 2 })
    expect(a.money.grossCents).toBe(-1250)
    expect(a.patterns.sessions).toBe(6)
  })
})

describe('order-based figures use only sessions whose every round trip is proven', () => {
  it('without flat checks: the file-edge days (May 4, May 11) and the same-second day (May 8) are left out, and named', () => {
    const p = acct(snap(history()), 'Sim Eval 1').patterns
    expect(p.counted).toBe(26)
    expect(p.notCounted).toBe(9)
    expect(p.provenSessions).toBe(3)
    expect(p.leftOutSessions).toEqual([D1, D5, D6])
    expect(ns(p.tradeNumber).reduce((x, y) => x + y)).toBe(8 + 12 + 5) // May 5, 6, 7 only
  })
  it('with every flat check answered: only May 8 (fills in the same second) stays out', () => {
    const p = acct(snap(history(), { flat: true }), 'Sim Eval 1').patterns
    expect(p.counted).toBe(33)
    expect(p.provenSessions).toBe(5)
    expect(p.leftOutSessions).toEqual([D5])
  })
})

describe('sequence, by hand from the fixture (all flat checks answered)', () => {
  const p = acct(snap(history(), { flat: true }), 'Sim Eval 1').patterns
  const all = new Set(acct(snap(history(), { flat: true }), 'Sim Eval 1').list.filter((t) => t.day === D5).map((t) => t.tripKey))
  it('trade number in the session: 15 · 9 · 6 · 2', () => {
    expect(ns(p.tradeNumber)).toEqual([15, 9, 6, 2])
    expect(p.tradeNumber[0]).toMatchObject({ status: 'building', wins: 10, losses: 5, totalCents: 55000 })
    expect(p.tradeNumber[1]).toMatchObject({ status: 'hidden', wins: null, totalCents: null, winRate: null }) // count only
  })
  it('what came right before: first 5 · after a win 12 · after one loss 7 · after 2+ losses in a row 8', () => {
    expect(p.afterLosses.groups.map((g) => [g.key, g.n])).toEqual([['first', 5], ['after-win', 12], ['after-loss', 7], ['after-run', 8]])
    expect(p.afterLosses.overlapping).toBe(0)
  })
  it('re-entries: 2 within 2 min of a loss (May 5), one of them larger than the loss before it', () => {
    const r = Object.fromEntries(p.reentry.groups.map((g) => [g.key, g.n]))
    expect(r).toEqual({ 'loss-rapid': 2, 'loss-later': 13, 'win-rapid': 0, 'win-later': 12 })
    expect(p.reentry.sizedUpAfterLoss).toHaveLength(1)
  })
  it('sessions: 3 finished up (May 4, 7, 11), 2 down (May 5, 6); busy-ness 1 · 2 · 1 · 1 sessions', () => {
    const [up, down] = p.compare
    expect([up.n, down.n]).toEqual([3, 2])
    expect(up.days).toEqual([D1, D4, D6])
    expect(down.days).toEqual([D2, D3])
    expect(up.status).toBe('hidden') // fewer than 5 sessions: count only
    expect(up.avgTrades).toBe(null)
    expect(ns(p.sessionSize)).toEqual([1, 2, 1, 1])
    expect(p.sessionSize.map((g) => g.trades)).toEqual([3, 9, 8, 12])
  })
  it('no group ever holds a round trip that is not proven (the same-second day May 8 is in none)', () => {
    const groups = [...p.tradeNumber, ...p.afterLosses.groups, ...p.reentry.groups, ...p.sessionSize, ...p.compare]
    for (const g of groups) for (const k of g.tripKeys) expect(all.has(k)).toBe(false)
    // trip-level time groups: the one proven May 8 trade is in (its own start and end are proven), the two same-second ones are not
    const timeKeys = p.time.hours.flatMap((g) => g.tripKeys)
    expect(timeKeys).toHaveLength(33)
    expect(timeKeys.filter((k) => all.has(k))).toHaveLength(1)
    expect(p.time.windows.reduce((n, g) => n + g.n, 0)).toBe(33)
    expect(p.time.hold.reduce((n, g) => n + g.n, 0)).toBe(33)
  })
})

describe('fee drag: only from fees that exist, never spread across trades', () => {
  it('day fees for May 4–7: gross −$237.50, fees $116.00 (29 contracts, $4.00 each); May 7 made money before fees, not after', () => {
    const f = acct(snap(history()), 'Sim Eval 1').patterns.fee
    expect(f).toMatchObject({ basis: 'day-fees', available: true, days: 6, daysWithFees: 4, grossCents: -23750, feesCents: 11600, netCents: -35350, contracts: 29, feePerContractCents: 400, shareOfGross: null })
    expect(f.greenToRed).toEqual([{ day: D4, grossCents: 1250, feesCents: 2000 }])
    expect(f.missingDays).toEqual([D5, D6])
  })
  it('no fees typed: not available, and says why', () => {
    expect(acct(snap(history({ fees: false })), 'Sim Eval 1').patterns.fee).toMatchObject({ available: false, reason: 'no-fees', daysWithFees: 0 })
  })
  it('a broker summary: its whole range only (net, fees per contract, share of gross) — no per-day claim', () => {
    let s = imp(emptyState(), KNOWN_CASE_CSV, 'known.csv', 'Sim Eval 1')
    s = setBrokerSummaries(s, [{ id: 'bs-0000000000ab', account: 'Sim Eval 1', note: '', enteredAt: '2026-04-23T12:00:00.000Z', ...KNOWN_SUMMARY }])
    const a = snap(s).accounts[0]
    const f = a.patterns.fee
    expect(f).toMatchObject({ basis: 'broker-summary', available: true, grossCents: 282500, feesCents: 36500, netCents: 246000, greenToRed: [], missingDays: [] })
    expect(f.feePerContractCents).toBeCloseTo(36500 / f.contracts, 6)
    expect(f.shareOfGross).toBeCloseTo(36500 / 282500, 6)
  })
  it('a fee typed for a date that also covers another label is not used for this label, and is named as shared (not "missing")', () => {
    const days = [{ day: D1, grossCents: 100, feesCents: null, feeWithheld: true }]
    expect(feeDrag([], days, { netBasis: null, fees: {}, grossCents: 100 })).toMatchObject({ available: false, reason: 'shared-fee', sharedDays: [D1], missingDays: [] })
    const two = [{ day: D1, grossCents: 100, feesCents: 400, feeWithheld: false }, { day: D2, grossCents: 50, feesCents: null, feeWithheld: true }, { day: D3, grossCents: 10, feesCents: null, feeWithheld: false }]
    expect(feeDrag([], two, { netBasis: null, fees: {}, grossCents: 160 })).toMatchObject({ daysWithFees: 1, sharedDays: [D2], missingDays: [D3] })
  })
  // financial review 2026-11-02, M3: the report total typed for the whole history is a fee basis like a broker summary
  it('a report-total fee (whole history) is used for the whole range, never per day', () => {
    const f = feeDrag([{ tradingDay: D1, qty: 4, symbol: 'ESM6' }], [{ day: D1, grossCents: 1000, feesCents: null }], { netBasis: 'report', fees: { feesCents: 1600 }, grossCents: 1000, netCents: -600 })
    expect(f).toMatchObject({ basis: 'report', available: true, feesCents: 1600, netCents: -600, feePerContractCents: 400, greenToRed: [] })
  })
  it('fees per contract are not shown when the account traded more than one instrument (ES and MES fees differ)', () => {
    const trips = [{ tradingDay: D1, qty: 2, symbol: 'ESM6' }, { tradingDay: D1, qty: 10, symbol: 'MESM6' }]
    const f = feeDrag(trips, [{ day: D1, grossCents: 1000, feesCents: 600, feeWithheld: false }], { netBasis: 'day-fees', fees: {}, grossCents: 1000 })
    expect(f).toMatchObject({ available: true, mixedRoots: true, feePerContractCents: null, feesCents: 600, contracts: 12 })
  })
})

describe('account labels stay apart', () => {
  it('Sim Eval 2 (one short export, every trade at a file edge): nothing counted until the flat check, and it says so', () => {
    const p = acct(snap(history()), 'Sim Eval 2').patterns
    expect(p).toMatchObject({ counted: 0, notCounted: 3, provenSessions: 0, leftOutSessions: ['2026-05-08'] })
    const rel = Object.fromEntries(p.reliability.map((r) => [r.key, r.status]))
    expect(rel).toMatchObject({ gross: 'reliable', net: 'unavailable', time: 'unavailable', sequence: 'unavailable', risk: 'unavailable', excursion: 'unavailable', broker: 'unavailable' })
  })
  it('Sim Eval 1’s groups never hold a Sim Eval 2 round trip, even on the day both traded (May 8)', () => {
    const x = snap(history(), { flat: true })
    const other = new Set(acct(x, 'Sim Eval 2').list.map((t) => t.tripKey))
    const p = acct(x, 'Sim Eval 1').patterns
    for (const g of [...p.tradeNumber, ...p.time.hours, ...p.compare]) for (const k of g.tripKeys) expect(other.has(k)).toBe(false)
  })
})

describe('deterministic', () => {
  it('the same history imported in the other order gives the same patterns', () => {
    const a = acct(snap(history(), { flat: true }), 'Sim Eval 1').patterns
    const b = acct(snap(history({ reversed: true }), { flat: true }), 'Sim Eval 1').patterns
    expect(b).toEqual(a)
  })
})

describe('the rules, on hand-made round trips', () => {
  let n = 0
  const T = (day, startMin, endMin, gross, extra = {}) => ({ tripKey: `t${++n}`, accountLabel: 'X', tradingDay: day, entryMs: Date.UTC(2026, 4, 4, 13, 0) + startMin * 60000, exitMs: Date.UTC(2026, 4, 4, 13, 0) + endMin * 60000, grossCents: gross, qty: 1, provisional: false, ...extra })
  const money = { netBasis: null, fees: {}, grossCents: 0 }
  it('a trade entered while the previous one was still open has no "before" (not counted as after a loss)', () => {
    const trips = [T('2026-05-04', 0, 10, -100), T('2026-05-04', 5, 12, 50), T('2026-05-04', 20, 21, 40)]
    const p = patternsFor(trips, [], money)
    expect(p.afterLosses.overlapping).toBe(1)
    expect(p.afterLosses.groups.map((g) => g.n)).toEqual([1, 1, 0, 0])
  })
  it('losses in a row are counted in exit order (the results as they became known), across overlapping trades', () => {
    const trips = [T('2026-05-04', 0, 1, -100), T('2026-05-04', 2, 10, -100), T('2026-05-04', 5, 11, -100), T('2026-05-04', 15, 16, 100)]
    const p = patternsFor(trips, [], money)
    expect(p.afterLosses.overlapping).toBe(1) // the third, entered while the second was open
    expect(p.afterLosses.groups.find((g) => g.key === 'after-loss').n).toBe(1) // the second, after the first
    expect(p.afterLosses.groups.find((g) => g.key === 'after-run').n).toBe(1) // the fourth, after three closed losses
  })
  // financial review 2026-11-02, M2: an overlap is judged against EVERY earlier trip (ES + MES at once)
  it('a trade entered while an earlier, longer trade was still open has no "before", even if the previous one closed', () => {
    const trips = [T('2026-05-04', 0, 30, -100), T('2026-05-04', 1, 5, 50), T('2026-05-04', 10, 12, 40)]
    const p = patternsFor(trips, [], money)
    expect(p.afterLosses.overlapping).toBe(2)
    expect(p.afterLosses.groups.map((g) => g.n)).toEqual([1, 0, 0, 0])
  })
  it('"before" is the trade that closed LAST, not the one entered last', () => {
    // A (win) closes at 20, B (loss) entered after A but closed at 5: C at 25 follows A's win
    const trips = [T('2026-05-04', 0, 20, 100), T('2026-05-04', 1, 5, -100), T('2026-05-04', 25, 26, 10)]
    const p = patternsFor(trips, [], money)
    const C = trips[2].tripKey
    expect(p.afterLosses.groups.find((g) => g.key === 'after-win').tripKeys).toEqual([C])
  })
  // financial review 2026-11-02, M1: re-entries only from proven sessions, never a trade entered before the loss closed
  it('re-entries never come from a session that is left out, nor from an overlapping trade', () => {
    const P = T('2026-05-04', 0, 1, 10, { provisional: true })
    const L = T('2026-05-04', 10, 20, -500)
    const R = T('2026-05-04', 15, 25, 100)
    const p = patternsFor([P, L, R], [], money)
    expect(p.leftOutSessions).toEqual(['2026-05-04'])
    expect(p.reentry.groups.every((g) => g.n === 0)).toBe(true)
    const q = patternsFor([T('2026-05-05', 0, 10, -500), T('2026-05-05', 5, 15, 100, { qty: 2 })], [], money)
    expect(q.reentry.groups.every((g) => g.n === 0)).toBe(true)
    expect(q.reentry.sizedUpAfterLoss).toEqual([])
  })
  // financial review LOW 3: the median first entry counts from the 18:00 ET session start
  it('median first entry across the 18:00 roll: 23:00, 01:00, 09:00 ET -> 01:00 ET', () => {
    const at = (h, m) => Date.UTC(2026, 4, 4, h + 4, m) // ET = UTC-4 in May
    const mk = (day, h, gross) => ({ tripKey: `m${++n}`, accountLabel: 'X', tradingDay: day, entryMs: at(h, 0), exitMs: at(h, 1), grossCents: gross, qty: 1, provisional: false })
    const days = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08']
    const hours = [23, 1, 9, 1, 23]
    const [, down] = patternsFor(days.map((d, i) => mk(d, hours[i], -100)), [], money).compare
    expect(down.medianFirstEntryMin).toBe(60)
  })
  it('session figures appear from 5 sessions; "2 or more losses in a row" and the rapid re-entry are counted per session', () => {
    const days = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08']
    const trips = days.flatMap((d, i) => [T(d, 0, 1, -100), T(d, i < 2 ? 2 : 10, i < 2 ? 3 : 11, -100), T(d, 20, 21, 50)])
    const [, down] = patternsFor(trips, [], money).compare
    expect(down).toMatchObject({ n: 5, status: 'building', withLossRun: 5, withRapidAfterLoss: 2, avgTrades: 3, avgCents: -150 })
  })
  it('a hidden group shows its count only; a session left out is one with any not-proven trip', () => {
    expect(tripGroup('k', 'L', [T('2026-05-04', 0, 1, 10)])).toMatchObject({ n: 1, status: 'hidden', totalCents: null, wins: null })
    const s = sessionsOf([T('2026-05-04', 0, 1, 10), T('2026-05-04', 2, 3, 10, { provisional: true })])
    expect(s[0].proven).toBe(false)
  })
})
