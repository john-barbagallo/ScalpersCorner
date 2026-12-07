// One trade date's fees across account labels (Session Declaration and per-day displays), built ONLY on the fee selector.
// SYNTHETIC figures only (feeSynthetic.js) — no real statement.
import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setDayFee, setBrokerSummaries, setFeeRates } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate, saveRate } from './feeRates.js'
import { feeLedger, cutFeeView } from './feeView.js'
import { tradeDateFees, accountDateFee } from './tradeDateFees.js'

const TZ = 'America/New_York'
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows)
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
const D1 = '2026-05-04', D2 = '2026-05-05', D3 = '2026-05-06'
const AT = '2026-05-07T12:00:00.000Z'
let n = 1
const rid = () => `fr-${String(n++).padStart(12, '0')}`
const rate = (cents, o = {}) => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: cents, den: 1 }, id: rid(), approvedAt: AT, ...o })
const withRates = (s, ...rs) => setFeeRates(s, rs.reduce((l, r) => saveRate(l, r), []))
const summary = (o) => ({ id: 'bs-000000000001', account: 'Sim A', from: D1, to: D1, rows: null, grossCents: 35000, feesCents: 2250, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
const ledgers = (s, accounts = ['Sim A']) => { const lab = deriveLab(s); return Object.fromEntries(accounts.map((a) => [a, feeLedger(lab, s, a)])) }
// D1: +200 (2 ES) and +150 (3 ES) = +350, 5 contracts; D2: -100 (1 ES); D3: +200 (4 ES)
const base = () => imp(emptyState(), [
  longTrip({ qty: 2, pts: 2, day: D1 }), longTrip({ qty: 3, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' }),
  longTrip({ qty: 1, pts: -2, day: D2 }), longTrip({ qty: 4, pts: 1, day: D3 }),
])

describe('one broker summary dated exactly one day (the 12 Nov case, synthetic)', () => {
  it('is that day\'s supplied fee and net; the period total counts it once; nothing is split', () => {
    const s = setBrokerSummaries(withRates(base(), rate(450)), [summary()])
    const L = ledgers(s)['Sim A']
    const d1 = L.days.find((d) => d.day === D1)
    expect(d1).toMatchObject({ provenance: 'actual-period', summaryDayFeesCents: 2250, summaryDayNetCents: 35000 - 2250, feesCents: null })
    // every other day: no summary-day figure
    expect(L.days.filter((d) => d.day !== D1).every((d) => d.summaryDayFeesCents === null && d.summaryDayNetCents === null)).toBe(true)
    // the ledger total: the summary once (2250) + estimates D2 (1 x 450) + D3 (4 x 450) — no double subtraction
    expect(L).toMatchObject({ state: 'mixed', feesCents: 2250 + 450 + 1800 })
    expect(tradeDateFees({ 'Sim A': L }, D1)).toMatchObject({ state: 'supplied', suppliedFeesCents: 2250, estimatedFeesCents: null, grossCents: 35000 })
    expect(accountDateFee(L, D1)).toMatchObject({ state: 'supplied', source: 'broker-summary', feesCents: 2250 })
  })
  it('a summary covering two days is never split: each of its days is "in-period-summary", nothing supplied for a single date', () => {
    const s = setBrokerSummaries(base(), [summary({ to: D2, grossCents: 25000, feesCents: 1800 })])
    const L = ledgers(s)['Sim A']
    expect(L.days.slice(0, 2).every((d) => d.provenance === 'actual-period' && d.summaryDayFeesCents === null)).toBe(true)
    expect(accountDateFee(L, D1)).toMatchObject({ state: 'unknown', reason: 'in-period-summary', period: { from: D1, to: D2 } })
    // with a rate, that date is estimated (the summary still cannot be split)
    const r = setBrokerSummaries(withRates(base(), rate(450)), [summary({ to: D2, grossCents: 25000, feesCents: 1800 })])
    expect(tradeDateFees(ledgers(r), D1)).toMatchObject({ state: 'estimated', suppliedFeesCents: null, estimatedFeesCents: 5 * 450 })
  })
})

describe('precedence for one date', () => {
  it('estimate on a second day: never offered as supplied', () => {
    const s = setBrokerSummaries(withRates(base(), rate(450)), [summary()])
    expect(tradeDateFees(ledgers(s), D2)).toMatchObject({ state: 'estimated', suppliedFeesCents: null, estimatedFeesCents: 450, grossCents: -10000 })
    expect(tradeDateFees(ledgers(s), D2).accounts[0].rates[0].text).toMatch(/4\.50/)
  })
  it('a typed day fee is supplied and beats the estimate', () => {
    const s = setDayFee(withRates(base(), rate(450)), D2, 777)
    expect(tradeDateFees(ledgers(s), D2)).toMatchObject({ state: 'supplied', suppliedFeesCents: 777 })
    expect(accountDateFee(ledgers(s)['Sim A'], D2).source).toBe('typed')
  })
  it('a one-day summary and a typed fee that AGREE: supplied; that DISAGREE: conflict, nothing offered', () => {
    const agree = setDayFee(setBrokerSummaries(base(), [summary()]), D1, 2250)
    expect(tradeDateFees(ledgers(agree), D1)).toMatchObject({ state: 'supplied', suppliedFeesCents: 2250 })
    const differ = setDayFee(setBrokerSummaries(base(), [summary()]), D1, 2000)
    expect(tradeDateFees(ledgers(differ), D1)).toMatchObject({ state: 'conflict', suppliedFeesCents: null, estimatedFeesCents: null })
    expect(accountDateFee(ledgers(differ)['Sim A'], D1)).toMatchObject({ summaryFeesCents: 2250, typedFeesCents: 2000 })
  })
  it('missing fees stay unknown, never $0', () => {
    expect(tradeDateFees(ledgers(base()), D2)).toMatchObject({ state: 'unknown', suppliedFeesCents: null, estimatedFeesCents: null })
    expect(accountDateFee(ledgers(base())['Sim A'], D2)).toMatchObject({ reason: 'no-source', feesCents: null })
  })
  it('a date with no trade gives null', () => {
    expect(tradeDateFees(ledgers(base()), '2026-05-08')).toBe(null)
  })
  it('effective date: a rate starting on D2 leaves D1 unknown and estimates D2', () => {
    const s = withRates(base(), rate(450, { appliesFrom: D2 }))
    expect(tradeDateFees(ledgers(s), D1).state).toBe('unknown')
    expect(tradeDateFees(ledgers(s), D2)).toMatchObject({ state: 'estimated', estimatedFeesCents: 450 })
  })
  it('older and newer rates: the latest start on or before the date applies', () => {
    const s = withRates(base(), rate(400), rate(500, { appliesFrom: D3 }))
    expect(tradeDateFees(ledgers(s), D2).estimatedFeesCents).toBe(400)
    expect(tradeDateFees(ledgers(s), D3).estimatedFeesCents).toBe(4 * 500)
  })
})

describe('instruments and accounts', () => {
  it('ES rate never prices MES: a mixed ES/MES date without an MES rate is unknown', () => {
    const s = withRates(imp(base(), [longTrip({ sym: 'MESM6', qty: 2, pts: 1, day: D2, at: '12:00:00', out: '12:01:00' })], 'Sim A', 'mes.csv'), rate(450))
    expect(tradeDateFees(ledgers(s), D2)).toMatchObject({ state: 'unknown', estimatedFeesCents: null })
    const both = withRates(imp(base(), [longTrip({ sym: 'MESM6', qty: 2, pts: 1, day: D2, at: '12:00:00', out: '12:01:00' })], 'Sim A', 'mes.csv'), rate(450), rate(150, { root: 'MES' }))
    expect(tradeDateFees(ledgers(both), D2)).toMatchObject({ state: 'estimated', estimatedFeesCents: 450 + 2 * 150 })
  })
  it('several account labels on one date: supplied only when every label is supplied; never one label for all', () => {
    let s = imp(base(), [longTrip({ qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv')
    s = setBrokerSummaries(withRates(s, rate(450)), [summary()])
    const L = ledgers(s, ['Sim A', 'Sim B'])
    // Sim B has no rate (the rate is Sim A's): the date is unknown, Sim A's supplied fee is not passed off as the date's
    expect(tradeDateFees(L, D1)).toMatchObject({ state: 'unknown', suppliedFeesCents: null })
    expect(tradeDateFees(L, D1).accounts.map((a) => [a.account, a.state])).toEqual([['Sim A', 'supplied'], ['Sim B', 'unknown']])
    // a Sim B rate: supplied + estimated = mixed, an estimate only
    const m = setFeeRates(s, saveRate(s.feeRates, buildManualRate({ account: 'Sim B', root: 'ES', rate: { num: 450, den: 1 }, id: rid(), approvedAt: AT })))
    expect(tradeDateFees(ledgers(m, ['Sim A', 'Sim B']), D1)).toMatchObject({ state: 'mixed', suppliedFeesCents: null, estimatedFeesCents: 2250 + 450 })
  })
  it('overlapping CSV imports charge once', () => {
    const rows = [longTrip({ qty: 2, pts: 1, day: D1 })]
    const once = withRates(imp(emptyState(), rows), rate(450))
    const twice = withRates(imp(imp(emptyState(), rows), rows, 'Sim A', 'again.csv'), rate(450))
    const money = (t) => [t.state, t.suppliedFeesCents, t.estimatedFeesCents, t.grossCents, t.accounts.map((a) => a.contracts)]
    expect(money(tradeDateFees(ledgers(twice), D1))).toEqual(money(tradeDateFees(ledgers(once), D1)))
    expect(tradeDateFees(ledgers(twice), D1).estimatedFeesCents).toBe(900)
  })
  it('agrees with the fee selector cut to that date, for every date', () => {
    const s = setBrokerSummaries(withRates(base(), rate(450)), [summary()])
    const L = ledgers(s)['Sim A']
    for (const d of [D1, D2, D3]) {
      const v = cutFeeView(L, { from: d, to: d })
      const t = tradeDateFees({ 'Sim A': L }, d)
      expect(t.state === 'supplied' ? t.suppliedFeesCents : t.estimatedFeesCents).toBe(v.feesCents)
    }
  })
})
