// JOURNAL PERFORMANCE + Journal filters — missing values never become 0, the same trusted records as calibration,
// cents-exact sums, ranges by ES trade date. SYNTHETIC records only.
import { describe, it, expect } from 'vitest'
import { performanceSummary, rangeBounds, rBlock, usdBlock, streaks, rHistogram, R_BINS, MIN_SAMPLE } from './performance.js'
import { filterJournal, journalFacets, filteredTotals, instrumentRootOf, isFiltered, EMPTY_FILTERS, NO_SETUP } from './journalFilters.js'

let seq = 0
const t = (date, r, pnl, over = {}) => ({
  id: `m${++seq}`, source: 'manual-entry', tradeDate: date, ts: `${date}T15:${String(seq % 60).padStart(2, '0')}:00.000Z`, instrument: 'MESZ6', instrumentRoot: 'MES', direction: 'long', setupTag: 'orb',
  outcomeRecorded: true, outcome: { resultR: r, pnl, pnlBasis: 'net', ruleAdherence: true, notes: '', tags: [] }, ...over,
})
const pt = (r, pnl, gross = false) => ({ r, pnl, gross })

describe('R and $ blocks', () => {
  it('a missing R / P&L is left out, never counted as 0; a real 0 is a scratch', () => {
    const r = rBlock([pt(1, 10), pt(null, 5), pt(0, 0), pt(-1, -10)])
    expect(r).toMatchObject({ n: 3, wins: 1, losses: 1, scratches: 1, winRate: 1 / 3, expectancy: 0, total: 0, avgWin: 1, avgLoss: -1 })
    const u = usdBlock([pt(1, 10.1), pt(null, null), pt(0, 0.2), pt(-1, -10.2)])
    expect(u).toMatchObject({ n: 3, net: 0.1, grossProfit: 10.3, grossLoss: 10.2, largestWin: 10.1, largestLoss: -10.2 })
    expect(u.profitFactor).toBeCloseTo(10.3 / 10.2, 10)
  })
  it('cents-exact: 0.1 + 0.2 is $0.30; sub-cent amounts round half away from zero like a manual trade', () => {
    expect(usdBlock([pt(null, 0.1), pt(null, 0.2)]).net).toBe(0.3)
    expect(usdBlock([pt(null, -0.005)]).net).toBe(-0.01)
    expect(usdBlock([pt(null, 1.005)]).net).toBe(1.01)
  })
  it('profit factor is null (not infinite) without a losing trade; empty blocks are null, building', () => {
    expect(usdBlock([pt(1, 5)]).profitFactor).toBeNull()
    expect(rBlock([])).toMatchObject({ n: 0, winRate: null, expectancy: null, building: true })
    expect(usdBlock([])).toMatchObject({ n: 0, net: null, maxDrawdown: null })
  })
  it('max drawdown of the $ path, from the starting 0', () => {
    expect(usdBlock([pt(null, 100), pt(null, -30), pt(null, -50), pt(null, 60), pt(null, -100)]).maxDrawdown).toBe(120)
    expect(usdBlock([pt(null, -20), pt(null, 10)]).maxDrawdown).toBe(20)
  })
  it('gross-only P&Ls are counted and reported', () => {
    expect(usdBlock([pt(null, 5, true), pt(null, 5)]).nGross).toBe(1)
  })
  it('building below MIN_SAMPLE', () => {
    expect(rBlock(Array.from({ length: MIN_SAMPLE - 1 }, () => pt(1, 1))).building).toBe(true)
    expect(rBlock(Array.from({ length: MIN_SAMPLE }, () => pt(1, 1))).building).toBe(false)
  })
})

describe('streaks and the R distribution', () => {
  it('a scratch or a trade with neither R nor P&L ends a streak; P&L decides when there is no R', () => {
    const s = streaks([pt(1, 1), pt(null, 5), pt(2, 1), pt(0, 0), pt(-1, -1), pt(-1, -1), pt(null, null), pt(-1, -1)])
    expect(s).toEqual({ longestWin: 3, longestLoss: 2, current: { kind: 'loss', len: 1 } })
  })
  it('half-R bins with open tails; edges belong to the bin they close', () => {
    const h = rHistogram([pt(-3), pt(-3.01), pt(-2.5), pt(0), pt(0.01), pt(0.5), pt(3), pt(3.01), pt(null)].map((p) => ({ ...p, pnl: null })))
    const n = (label) => h.find((b) => b.label === label).n
    expect(h.length).toBe(R_BINS.length)
    expect(n('≤ −3R')).toBe(2)
    expect(n('-3…-2.5R')).toBe(1)
    expect(n('-0.5…0R')).toBe(0) // exactly 0 is not a loss band
    expect(n('0R (scratch)')).toBe(1)
    expect(n('0…0.5R')).toBe(2)
    expect(h.find((b) => b.zero).sign).toBe(0)
    expect(h.filter((b) => b.sign < 0).every((b) => b.hi <= 0)).toBe(true)
    expect(n('2.5…3R')).toBe(1)
    expect(n('> 3R')).toBe(1)
    expect(h.reduce((a, b) => a + b.n, 0)).toBe(8)
  })
})

describe('performanceSummary: trusted records, ranges, groups', () => {
  const entries = [
    t('2026-10-12', 1, 50), t('2026-10-13', -1, -40, { direction: 'short' }), t('2026-10-14', null, 20, { outcome: { resultR: null, pnl: 20, pnlBasis: 'gross' } }),
    t('2026-09-01', 2, 100, { instrumentRoot: 'ES', instrument: 'ESU6' }),
    { id: 'csv1', source: 'tradovate-csv', ts: '2026-10-14T15:00:00Z', outcomeRecorded: true, outcome: { resultR: 5, pnl: 500 } },
    { id: 'rt1', source: 'tradovate-roundtrip', attribution: 'legacy-unchecked', ts: '2026-10-14T15:00:00Z', outcomeRecorded: true, outcome: { resultR: 5, pnl: 500 } },
    { id: 'open', source: 'manual-entry', tradeDate: '2026-10-14', outcomeRecorded: false, outcome: {} },
  ]
  it('CSV round trips and unverified broker trades are counted out, not added in', () => {
    const s = performanceSummary(entries, { today: '2026-10-26' })
    expect(s.scope).toMatchObject({ graded: 4, inRange: 4, unverified: 1, csvExcluded: 1, pending: 1 })
    expect(s.r).toMatchObject({ n: 3, total: 2 })
    expect(s.usd).toMatchObject({ n: 4, net: 130, nGross: 1 })
  })
  it('ranges by trade date: last 30 days drops September', () => {
    const s = performanceSummary(entries, { range: { preset: '30d' }, today: '2026-10-26' })
    expect(s.scope.inRange).toBe(3)
    expect(s.usd.net).toBe(30)
    expect(s.equity.map((p) => p.cum)).toEqual([50, 10, 30])
  })
  it('groups: weekday of the trade date, instrument root, direction', () => {
    const s = performanceSummary(entries, { today: '2026-10-26' })
    expect(s.byWeekday.map((r) => [r.label, r.n])).toEqual([['Monday', 1], ['Tuesday', 2], ['Wednesday', 1]])
    expect(s.byInstrument.map((r) => [r.key, r.n, r.net])).toEqual([['ES', 1, 100], ['MES', 3, 30]])
    expect(s.byDirection.map((r) => [r.key, r.n])).toEqual([['long', 3], ['short', 1]])
  })
  it('a ranged view leaves out undated trades and says how many', () => {
    const s = performanceSummary([...entries, t(null, 1, 1, { ts: null })], { range: { preset: 'ytd' }, today: '2026-10-26' })
    expect(s.scope.undatedOut).toBe(1)
  })
  it('range bounds', () => {
    expect(rangeBounds({ preset: '30d' }, '2026-03-10')).toEqual({ from: '2026-02-09', to: '2026-03-10' })
    expect(rangeBounds({ preset: 'ytd' }, '2026-03-10')).toEqual({ from: '2026-01-01', to: '2026-03-10' })
    expect(rangeBounds({ preset: 'custom', from: '2026-05-01', to: '2026-04-01' })).toEqual({ from: '2026-04-01', to: '2026-05-01' })
    expect(rangeBounds({ preset: 'custom', from: 'nope', to: '' })).toEqual({ from: null, to: null })
    expect(rangeBounds({ preset: '30d' }, undefined)).toEqual({ from: null, to: null })
  })
})

describe('Journal filters and totals', () => {
  const list = [
    t('2026-10-14', 1, 45, { outcome: { resultR: 1, pnl: 45, pnlBasis: 'gross', notes: 'held above VWAP', tags: ['a+'] } }),
    t('2026-10-14', null, -20, { direction: 'short', setupTag: '', instrumentRoot: 'ES', instrument: 'ES' }),
    { id: 's1', ts: '2026-10-13T14:00:00Z', inputsSnapshot: { provenanceVersion: 3, tradeDate: '2026-10-13', instrument: 'MES' }, outcomeRecorded: false, outcome: { resultR: 0, pnl: 0 } },
    { id: 'rt', source: 'tradovate-roundtrip', instrument: 'contract#3570918', strategy: 'round-trip: contract#3570918', direction: 'long', ts: '2026-10-13T15:00:00Z', outcomeRecorded: true, outcome: { resultR: null, pnl: 10 } },
  ]
  it('instrument roots are read, never guessed', () => {
    expect(list.map(instrumentRootOf)).toEqual(['MES', 'ES', 'MES', null])
    expect(instrumentRootOf({ instrument: 'ESPRESSO' })).toBeNull()
    expect(instrumentRootOf({ strategy: 'round-trip: MESZ6' })).toBe('MES')
  })
  it('facets', () => {
    expect(journalFacets(list)).toEqual({ days: ['2026-10-14', '2026-10-13'], instruments: ['ES', 'MES'], setups: ['orb'], noSetup: true })
  })
  it('each filter, and a word search over notes, setups and tags', () => {
    const ids = (f) => filterJournal(list, { ...EMPTY_FILTERS, ...f }).map((e) => e.id)
    expect(ids({ type: 'manual' })).toHaveLength(2)
    expect(ids({ instrument: 'ES' })).toEqual([list[1].id])
    expect(ids({ direction: 'short' })).toEqual([list[1].id])
    expect(ids({ setup: 'orb' })).toEqual([list[0].id])
    expect(ids({ setup: NO_SETUP })).toEqual([list[1].id, 's1', 'rt'])
    expect(ids({ status: 'open' })).toEqual(['s1'])
    expect(ids({ q: 'VWAP held' })).toEqual([list[0].id])
    expect(ids({ q: 'a+' })).toEqual([list[0].id])
    expect(ids({ day: '2026-10-13' })).toEqual(['s1', 'rt'])
    expect(isFiltered(EMPTY_FILTERS)).toBe(false)
    expect(isFiltered({ ...EMPTY_FILTERS, q: 'x' })).toBe(true)
  })
  it('totals count recorded outcomes only; missing values are not 0; gross is counted', () => {
    expect(filteredTotals(list)).toEqual({ shown: 4, recorded: 3, pnl: 35, nPnl: 3, nGross: 1, rSum: 1, nR: 1, notInInsights: 1 })
    expect(filteredTotals([list[2]])).toMatchObject({ recorded: 0, pnl: null, rSum: null })
  })
})
