// SC-015 (SC-R3, owner ruling D2 = A, 2026-12-03): "the next trade after a loss" is a trade entered AT OR AFTER that loss
// closed — the Discipline Guard's rule (guard/detect.js lastClosed). A trade entered while the loss was still open was
// never "after" it; a trade entered while another position is open is still after the latest close, and is counted apart
// (overlap). Split ruling (owner, 2026-12-03): the registered "Next trade (entry order)" metric (reentryMetrics.js, V1.6)
// keeps its own written rule on Execution › Sequence — pinned here too; every other "after a loss" figure moves. SYNTHETIC.
import { describe, it, expect } from 'vitest'
import { afterPairs, afterResultClosed } from './afterTrade.js'
import { afterResultDetail } from './performanceAnalytics.js'
import { afterResult } from './analytics.js'
import { sessionIntel, nextTradePairs } from './sessionIntel.js'
import { dayFindings } from './dayFindings.js'
import { patternsFor } from './patterns.js'
import { executionIntel } from '../execution/insights.js'
import { guardReview } from '../guard/detect.js'
import { PRESET_RULES } from '../guard/rules.js'

const T0 = Date.UTC(2026, 5, 9, 15, 0, 0) // 11:00 ET
const trip = (k, e, x, g, o = {}) => ({ tripKey: k, accountLabel: 'A', symbol: 'ESU6', direction: 'long', qty: 1, maxPosition: 1, entryMs: T0 + e * 60000, exitMs: T0 + x * 60000, tradingDay: '2026-06-09', entryTradingDay: '2026-06-09', grossCents: g, tick: 0.25, tickValueCents: 1250, provisional: false, legs: [{ id: k + 'a', side: 'buy', qty: 1, priceTicks: 20000, ms: T0 + e * 60000 }, { id: k + 'b', side: 'sell', qty: 1, priceTicks: 20000, ms: T0 + x * 60000 }], lotUids: [], fillIds: [k + 'a', k + 'b'], ...o })
const proven = (ts) => new Map(ts.map((t) => [t.tripKey, { status: 'proven' }]))
const dayList = (ts) => ts.map((t) => ({ tripKey: t.tripKey, day: t.tradingDay, entryMs: t.entryMs, exitMs: t.exitMs, qty: t.qty, grossCents: t.grossCents, status: 'proven' }))
const guardN = (ts) => guardReview(ts, proven(ts), { rules: PRESET_RULES }).afterLoss.n
const insights = (ts) => executionIntel({ trips: ts, tripsByKey: {} }, { lots: {} }, [], {}).rows.map((r) => `${r.tripKey}:${r.after}`).sort().join(' ')

describe('SC-015: the next trade after a loss is entered at or after the loss closed', () => {
  it('the audit example: a trade opened 25 minutes BEFORE the loss closed is not "after" it, in any module', () => {
    const ts = [trip('es', 0, 30, -50000), trip('nq', 5, 10, 20000, { symbol: 'NQU6', qty: 2 })]
    expect(guardN(ts)).toBe(0)
    expect(afterResultDetail(ts).loss).toMatchObject({ n: 0, within2Min: 0, largerSize: 0 })
    expect(afterResultClosed(ts)[0]).toMatchObject({ n: 0, sizedUp: 0 })
    expect(dayFindings('A', dayList(ts), '2026-06-09').findings.map((f) => f.key)).not.toContain('size-up')
    // the registered metric is unchanged and says it: one pair, entered before the previous one closed
    expect(afterResult(ts)[0]).toMatchObject({ n: 1, sizedUp: 1 })
    expect(sessionIntel(ts).reentry).toMatchObject({ metric: 'next-trade', pairs: 1, enteredBeforePrevClosed: 1 })
  })
  it('a trade entered at the very moment the loss closed (a reversal) is after it: one label everywhere', () => {
    const c = trip('c', 15, 20, 10000, { direction: 'short', reversalIn: true, legs: [{ id: 'c1', side: 'sell', qty: 1, priceTicks: 20000, ms: T0 + 15 * 60000 }, { id: 'c2', side: 'buy', qty: 1, priceTicks: 20000, ms: T0 + 20 * 60000 }] })
    const ts = [trip('a', 0, 5, 30000), trip('b', 10, 15, -40000), c]
    expect(insights(ts)).toBe('a:first b:win c:loss')
    expect(insights(ts.slice(1))).toBe('b:first c:loss')
    expect(patternsFor(ts, [], { netBasis: null, fees: {}, grossCents: 0, netCents: null }).afterLosses.groups.find((g) => g.key === 'after-loss').tripKeys).toEqual(['c'])
    expect(afterResultDetail(ts).loss).toMatchObject({ n: 1, tripKeys: ['c'] })
    expect(guardN(ts)).toBe(1)
  })
  it('a trade entered after the loss closed while another position is open is still after it, and is counted apart', () => {
    const ts = [trip('l', 0, 10, -20000), trip('x', 12, 40, 5000), trip('y', 15, 20, 7000)]
    const p = afterPairs(ts)
    expect(p.map((q) => `${q.prev.tripKey}>${q.t.tripKey}${q.overlap ? '*' : ''}`)).toEqual(['l>x', 'l>y*'])
    expect(afterResultDetail(ts).loss).toMatchObject({ n: 2, overlapping: 1 })
    expect(afterResultClosed(ts)[0]).toMatchObject({ n: 2, overlapping: 1 })
    expect(guardN(ts)).toBe(2)
  })
  it('a pair never bridges a provisional trade; different accounts and days never pair', () => {
    const ts = [trip('l', 0, 10, -20000), trip('p', 11, 12, 100, { provisional: true }), trip('n', 13, 14, 500), trip('o', 20, 21, 1, { accountLabel: 'B' })]
    expect(afterPairs(ts).map((q) => `${q.prev.tripKey}>${q.t.tripKey}`)).toEqual([])
    expect(afterResultClosed(ts).map((r) => r.n)).toEqual([0, 0])
    expect(nextTradePairs(ts).map((q) => `${q.prev.tripKey}>${q.t.tripKey}`)).toEqual([]) // the registered pairs skip it too
  })
})
