// Trade detail (read-only) on SYNTHETIC data: every fill id, price and time is invented. The detail must repeat the
// accepted reconstruction exactly (no new pairing, pricing or fee logic) and stay inside ONE history.
import { describe, it, expect } from 'vitest'
import { tradeDetail, contractOf } from './tradeDetail.js'
import { tripMeasures } from './performanceAnalytics.js'
import { deriveLab } from './index.js'
import { setDayFee, setDecisions, setExternal } from './store.js'
import { confirmIdea, annotateTrip } from './ideas.js'
import { builder, labOf, spread } from '../test/fixtures/review/perfFixtures.js'
import { syntheticState } from '../test/fixtures/review/fixtures.js'

// one invented trade: one 2-contract entry, one 2-contract exit, +14.50 points = +$1,450.00 gross
const oneTrade = () => labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 6800, out: 6814.5, sym: 'ESZ6' })])

describe('one trade', () => {
  it('shows the reconstruction as it is: contract, fills, gross, points, holding time', () => {
    const { state, lab } = oneTrade()
    const t = lab.trips[0]
    const d = tradeDetail(lab, state, t.tripKey)
    expect(d).toMatchObject({ symbol: 'ESZ6', root: 'ES', contract: { root: 'ES', month: 'December', year: 2026 }, direction: 'long', qty: 2, maxPosition: 2 })
    expect(d.grossCents).toBe(145000)
    expect(d.grossCents).toBe(t.grossCents)
    expect(d.reportedPnlCents).toBe(145000)
    expect(d.pointsPerContract).toBe(14.5)
    expect(d.durationMin).toBeCloseTo(6 + 28 / 60, 10)
    expect([d.entryAvg, d.exitAvg]).toEqual([6800, 6814.5])
    expect(d.fills.map((f) => [f.side, f.qty, f.price, f.opening])).toEqual([['buy', 2, 6800, true], ['sell', 2, 6814.5, false]])
    expect(d.files).toEqual([{ importId: state.imports[0].importId, fileName: 'perf.csv', timeZone: 'America/New_York', lines: [2] }])
    expect(d.rows).toBe(1)
    expect(d.chart).toEqual({ status: 'not-connected' })
  })

  it('net: none without a fee; the day net when it is the only trade of its day; never split otherwise', () => {
    const { state, lab } = oneTrade()
    const k = lab.trips[0].tripKey
    expect(tradeDetail(lab, state, k).net).toMatchObject({ state: 'no-fee' })
    const s = setDayFee(state, '2026-10-16', 840)
    expect(tradeDetail(deriveLab(s), s, k).net).toMatchObject({ state: 'only-trade', netCents: 145000 - 840, feesCents: 840 })
    // a second trade the same day: the fee belongs to the day, so no per-trade net
    const b = builder(930000000000)
    const two = labOf([b.trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 6800, out: 6814.5, sym: 'ESZ6' }), b.trade({ day: '10/16/2026', entry: '11:00:00', exit: '11:02:00', px: 6810, out: 6808, sym: 'ESZ6' })])
    const s2 = setDayFee(two.state, '2026-10-16', 1260)
    const d2 = tradeDetail(deriveLab(s2), s2, two.lab.trips[0].tripKey)
    expect(d2.net).toMatchObject({ state: 'shared', trades: 2, dayNetCents: 145000 - 10000 - 1260 })
    expect(d2.net.netCents).toBeUndefined()
    // a report-level fee total is never turned into a trade's net
    const s3 = setExternal(state, { reportFeesCents: 500 })
    expect(tradeDetail(deriveLab(s3), s3, k).net.state).toBe('no-fee')
  })
})

describe('equals the accepted reconstruction for every trade (golden)', () => {
  it('synthetic CSV fixture: gross, prices, quantities, points and duration match the trip and its measures', () => {
    const state = syntheticState()
    const lab = deriveLab(state)
    expect(lab.trips.length).toBeGreaterThan(3)
    for (const t of lab.trips) {
      const d = tradeDetail(lab, state, t.tripKey)
      const m = tripMeasures(t)
      expect([d.grossCents, d.entryAvg, d.exitAvg, d.qty, d.entryMs, d.exitMs, d.direction, d.symbol]).toEqual([t.grossCents, t.entryAvg, t.exitAvg, t.qty, t.entryMs, t.exitMs, t.direction, t.symbol])
      expect(d.pointsPerContract).toBe(m.pointsPerContract)
      expect(d.durationMin).toBe(m.durationMin)
      // the fills are the trip's own legs: entry and exit quantities each add up to the trip size
      const q = (open) => d.fills.filter((f) => f.opening === open).reduce((a, f) => a + f.qty, 0)
      expect([q(true), q(false)]).toEqual([t.qty, t.qty])
      expect(d.provisional).toBe(t.provisional)
      expect(d.files.flatMap((f) => f.lines).sort((a, b) => a - b)).toEqual(t.sourceLines.map((s) => s.line).sort((a, b) => a - b))
    }
  })

  it('reads and never writes: the Lab state is unchanged after building every detail', () => {
    const state = syntheticState()
    const lab = deriveLab(state)
    const before = JSON.stringify(state)
    for (const t of lab.trips) tradeDetail(lab, state, t.tripKey)
    expect(JSON.stringify(state)).toBe(before)
  })
})

describe('ideas, notes, provenance', () => {
  it('a confirmed idea is named with the attempt number; notes appear exactly as typed', () => {
    const b = builder()
    const { state, lab } = labOf(spread({ b, n: 3, days: 1 }))
    const keys = lab.trips.map((t) => t.tripKey)
    let dec = confirmIdea(state.decisions, keys, lab.tripsByKey).decisions
    dec = annotateTrip(dec, keys[1], { entryReason: 'pullback to VWAP', plannedStop: 4998, followedRules: 'yes' }).decisions
    const s = setDecisions(state, dec)
    const d = tradeDetail(deriveLab(s), s, keys[1])
    expect(d.idea).toEqual({ id: 'I1', attempt: 2, attempts: 3, sequenceUnavailable: false })
    expect(d.notes).toEqual([{ field: 'entryReason', label: 'Entry reason', value: 'pullback to VWAP' }, { field: 'plannedStop', label: 'Planned stop', value: 4998 }, { field: 'followedRules', label: 'Followed rules', value: 'yes' }])
    expect(tradeDetail(deriveLab(s), s, keys[0]).idea.attempt).toBe(1)
  })

  it('reconciliation failure withholds net (no figure from an unreconciled history)', () => {
    const { state } = oneTrade()
    const s = setExternal(state, { reportGrossCents: 1 })
    const lab = deriveLab(s)
    expect(lab.analytics).toBeNull()
    expect(tradeDetail(lab, s, lab.trips[0].tripKey).net).toEqual({ state: 'unreconciled', text: 'withheld: reconciliation has not passed' })
  })
})

describe('account isolation', () => {
  it('a trade key from another history, a missing key or a built-in name is not found (null)', () => {
    const a = oneTrade()
    const other = labOf(spread({ b: builder(950000000000), n: 2, days: 1 }), { accountLabel: 'Eval B' })
    expect(tradeDetail(a.lab, a.state, other.lab.trips[0].tripKey)).toBeNull()
    expect(tradeDetail(other.lab, other.state, a.lab.trips[0].tripKey)).toBeNull()
    for (const k of ['constructor', 'toString', '__proto__', '', 'nope']) expect(tradeDetail(a.lab, a.state, k)).toBeNull()
  })
})

describe('contractOf (display only)', () => {
  it('resolves the one-digit year from the trade date; non-quarterly or unknown symbols are not guessed', () => {
    const at = (iso) => Date.parse(iso)
    expect(contractOf('ESZ6', at('2026-10-16T13:41:12Z'))).toEqual({ root: 'ES', month: 'December', year: 2026 })
    expect(contractOf('ESZ6', at('2026-12-15T15:00:00Z'))).toEqual({ root: 'ES', month: 'December', year: 2026 })
    expect(contractOf('ESH7', at('2026-12-15T15:00:00Z'))).toEqual({ root: 'ES', month: 'March', year: 2027 })
    expect(contractOf('MESH0', at('2029-12-20T15:00:00Z'))).toEqual({ root: 'MES', month: 'March', year: 2030 })
    expect(contractOf('ESX6', at('2026-10-16T13:00:00Z'))).toBeNull()
    expect(contractOf('ZBZ6', at('2026-10-16T13:00:00Z'))).toBeNull()
    expect(contractOf('ESZ6', NaN)).toBeNull()
  })
})

describe('net: the day fee is a trade\'s only when every fill of that day is the trade\'s (financial review 2026-10-18)', () => {
  it('a trade entered before the 18:00 roll leaves both days shared; an early partial exit too', () => {
    const b = builder(960000000000)
    // Y: 10/15 10:00-10:05 (trading day 10/15). X: enters 10/15 17:30 ET, exits 10/15 18:10 ET (trading day 10/16)
    const { state } = labOf([b.trade({ day: '10/15/2026', entry: '10:00:00', exit: '10:05:00', px: 6800, out: 6801, sym: 'ESZ6' }), b.trade({ day: '10/15/2026', entry: '17:30:00', exit: '18:10:00', px: 6800, out: 6803, sym: 'ESZ6' })])
    const s = setDayFee(setDayFee(state, '2026-10-15', 500), '2026-10-16', 250)
    const lab = deriveLab(s)
    const [y, x] = lab.trips
    expect([y.tradingDay, x.entryTradingDay, x.tradingDay]).toEqual(['2026-10-15', '2026-10-15', '2026-10-16'])
    expect(tradeDetail(lab, s, y.tripKey).net).toMatchObject({ state: 'shared', text: expect.stringMatching(/another trade has fills on 2026-10-15/) })
    expect(tradeDetail(lab, s, x.tripKey).net).toMatchObject({ state: 'shared', text: expect.stringMatching(/this trade has fills on another trading day/) })
    expect(tradeDetail(lab, s, x.tripKey).net.netCents).toBeUndefined()
  })
  it('a lone provisional trade says so beside its net', () => {
    const b = builder(970000000000)
    const [a, x, y, z] = [b.next(), b.next(), b.next(), b.next()]
    const { state } = labOf([
      b.lot({ sym: 'ESZ6', buyId: a, sellId: x, buyPx: 6800, sellPx: 6801, buyTs: '10/16/2026 11:00:00', sellTs: '10/16/2026 11:01:00' }),
      b.lot({ sym: 'ESZ6', buyId: z, sellId: y, buyPx: 6800, sellPx: 6803, buyTs: '10/16/2026 11:01:00', sellTs: '10/16/2026 11:01:00' }),
    ])
    const s = setDayFee(state, '2026-10-16', 300)
    const lab = deriveLab(s)
    for (const t of lab.trips) expect(tradeDetail(lab, s, t.tripKey).net.state).toBe('shared') // two trips that day
  })
  it('contractOf never resolves a year more than one ahead; uses the ET date', () => {
    expect(contractOf('ESZ6', Date.parse('2027-01-01T04:00:00Z'))).toEqual({ root: 'ES', month: 'December', year: 2026 }) // Dec 31 ET (UTC Jan 1): 2026, never 2036
    expect(contractOf('ESZ5', Date.parse('2026-01-15T15:00:00Z'))).toBeNull()
    expect(contractOf('ESH7', Date.parse('2027-01-01T04:00:00Z'))).toEqual({ root: 'ES', month: 'March', year: 2027 })
  })
})

describe('combined review 2026-10-18: a day net never mixes accounts', () => {
  it('two accounts trading the same day: the trade shows no day net (it would include the other account)', () => {
    const a = labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 6800, out: 6814.5, sym: 'ESZ6' })], { accountLabel: 'Eval A' })
    const b = labOf([builder(960000000000).trade({ day: '10/16/2026', entry: '10:41:12', exit: '10:47:40', qty: 1, px: 6800, out: 6780, sym: 'ESZ6' })], { accountLabel: 'Eval B' }, a.state)
    const s = setDayFee(b.state, '2026-10-16', 840)
    const lab = deriveLab(s)
    const tA = lab.trips.find((t) => t.accountLabel === 'Eval A')
    const net = tradeDetail(lab, s, tA.tripKey).net
    expect(net.state).toBe('shared')
    expect(net.crossAccount).toBe(true)
    expect(net.dayNetCents).toBeNull()
    expect(net.text).toMatch(/more than one account/)
  })
})

describe('combined re-review 2026-10-18: another account with only an ENTRY fill that day also counts', () => {
  it('account B enters on D and exits on D+1: account A’s only trade on D shows no day net', () => {
    const a = labOf([builder().trade({ day: '10/15/2026', entry: '09:41:12', exit: '09:47:40', qty: 1, px: 6800, out: 6810, sym: 'ESZ6' })], { accountLabel: 'Eval A' })
    const b = labOf([builder(960000000000).trade({ day: '10/15/2026', entry: '15:00:00', exitDay: '10/16/2026', exit: '09:35:00', qty: 1, px: 6800, out: 6790, sym: 'ESZ6' })], { accountLabel: 'Eval B' }, a.state)
    const s = setDayFee(b.state, '2026-10-15', 500)
    const lab = deriveLab(s)
    const tA = lab.trips.find((t) => t.accountLabel === 'Eval A')
    const tB = lab.trips.find((t) => t.accountLabel === 'Eval B')
    expect(tB.tradingDay).not.toBe(tA.tradingDay) // B settles on the next trading day
    const net = tradeDetail(lab, s, tA.tripKey).net
    expect(net.crossAccount).toBe(true)
    expect(net.dayNetCents).toBeNull()
  })
})
