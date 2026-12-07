import { describe, it, expect } from 'vitest'
import { riskIntelligence } from './riskIntelligence.js'
import { declarationRecord, validateDeclaration, emptyDeclarationForm } from '../session/declaration.js'

const limits = { maxTrades: 3, maxLosses: 2 }
let n = 0
// SYNTHETIC records. A manual trade with a stop carries riskUsd (its 1R) and R from the stop.
const manual = (date, time, pnl, r, { adherence = true, risk = 20, gross = false } = {}) => ({
  id: 'm' + (++n), source: 'manual-entry', tradeDate: date, ts: `${date}T${time}:00Z`, outcomeRecorded: true,
  outcome: { pnl, resultR: r, pnlBasis: gross ? 'gross' : 'net', ruleAdherence: adherence }, manual: { riskUsd: risk, fees: gross ? null : 1 },
})
const logged = (date, time, pnl, r) => ({ id: 'l' + (++n), ts: `${date}T${time}:00Z`, inputsSnapshot: { provenanceVersion: 2, tradeDate: date }, outcomeRecorded: true, outcome: { pnl, resultR: r, ruleAdherence: true } })
const unverified = (date, pnl) => ({ id: 'u' + (++n), source: 'tradovate-roundtrip', ts: `${date}T18:00:00Z`, attribution: 'unverified', outcomeRecorded: true, outcome: { pnl, resultR: null } })
const decl = (trades, losses, extra = {}) => ({ declaration: declarationRecord(validateDeclaration({ ...emptyDeclarationForm(), trades: String(trades), losses: String(losses), confirmAll: true, ...extra }).value, 1) })

const entries = [
  // 10-20: four recorded trades — the 4th is past the trade limit; two losses then a trade after the loss limit
  manual('2026-10-20', '14:00', -20, -1), manual('2026-10-20', '14:30', -26, -1.3), manual('2026-10-20', '15:00', 40, 2), manual('2026-10-20', '15:30', 10, 0.5, { adherence: false }),
  // 10-21: a losing session
  manual('2026-10-21', '14:00', -20, -1), logged('2026-10-21', '15:00', -5, -0.25),
  // 10-22: winning session, a broken-rules winner
  manual('2026-10-22', '14:00', 60, 3, { adherence: false }),
  unverified('2026-10-22', -500),
]
const sessions = {
  '2026-10-20': { ...decl(4, 2), plan: { note: '', instrument: 'MES', balanceCents: 200000 } }, // over the trade limit, at the loss limit
  '2026-10-21': { ...decl(2, 2, { net: '-25' }), plan: { note: '', instrument: 'MES', balanceCents: 100000 } },
  '2026-10-22': { ...decl(1, 0), plan: { note: '', instrument: 'ES', balanceCents: 100000 } },
}

describe('Risk Intelligence over SYNTHETIC evidence', () => {
  const ri = riskIntelligence({ entries, sessions, limits, riskPct: 0.01, today: '2026-10-27' })
  it('scope: trusted trades only; unverified counted and left out', () => {
    expect(ri.scope).toMatchObject({ trades: 7, unverified: 1, csvExcluded: 0 })
  })
  it('completeness from declarations', () => {
    expect(ri.completeness).toMatchObject({ dates: 3, declared: 3, notDeclared: 0 })
    const partial = riskIntelligence({ entries, sessions: { '2026-10-20': sessions['2026-10-20'] }, limits, riskPct: 0.01 })
    expect(partial.completeness).toMatchObject({ dates: 3, declared: 1, notDeclared: 2 })
  })
  it('limits come from the declarations only', () => {
    expect(ri.limitsBlock).toMatchObject({ declared: 3, withinLimits: 2, stoppedByLosses: 2, overLossLimit: [] })
    expect(ri.limitsBlock.overTradeLimit).toEqual([{ date: '2026-10-20', trades: 4 }])
  })
  it('trades RECORDED past a limit (Journal, time order)', () => {
    expect(ri.recordedPastLimits.pastTradeLimit).toMatchObject({ n: 1, dates: ['2026-10-20'], totalR: 0.5, netCents: 1000 })
    expect(ri.recordedPastLimits.afterLossLimit).toMatchObject({ n: 2, totalR: 2.5 }) // the 3rd and 4th trades of 10-20
  })
  it('rule adherence: manual trades only; Log trade outcomes left out', () => {
    expect(ri.adherence).toMatchObject({ n: 6, followed: 4, broke: 2, loggedLeftOut: 1 })
    expect(ri.adherence.brokeR.expectancy).toBeCloseTo(1.75)
  })
  it('streaks and session drawdown', () => {
    expect(ri.streaks).toMatchObject({ longestLosingTrades: 2, longestLosingSessions: 1, sessions: 3 })
    // day nets: 10-20 +4.00, 10-21 −25.00, 10-22 +60.00 -> peak 4, trough −21 -> drawdown $25
    expect(ri.drawdown).toMatchObject({ maxCents: 2500, from: '2026-10-20', to: '2026-10-21', currentCents: 0, worstSession: { date: '2026-10-21', cents: -2500 } })
    expect(ri.drawdown.maxR).toBeCloseTo(2.3) // −1, −1.3 from the start
  })
  it('planned vs realized: losses beyond the planned 1R are flagged', () => {
    expect(ri.plannedVsRealized).toMatchObject({ n: 6, losers: 3, withoutStop: 1 })
    expect(ri.plannedVsRealized.beyondPlan.map((x) => x.r)).toEqual([-1.3])
    expect(ri.plannedVsRealized.avgLoserR).toBeCloseTo(-1.1)
  })
  it('risk use: slice and derived budget only where the plan states a balance; declared net wins', () => {
    const byDate = Object.fromEntries(ri.riskUse.rows.map((r) => [r.date, r]))
    expect(byDate['2026-10-20']).toMatchObject({ sliceCents: 2000, budgetCents: 4000, realizedCents: 400, realizedFrom: 'journal', overBudget: false, aboveSlice: 0 })
    expect(byDate['2026-10-21']).toMatchObject({ sliceCents: 1000, budgetCents: 2000, realizedCents: -2500, realizedFrom: 'declared', overBudget: true, aboveSlice: 1 })
    expect(byDate['2026-10-21'].used).toBeCloseTo(1.25)
    expect(ri.riskUse).toMatchObject({ sessions: 3, overBudget: 1, tradesAboveSlice: 2 })
  })
  it('a range narrows every block', () => {
    const r = riskIntelligence({ entries, sessions, limits, riskPct: 0.01, range: { preset: 'custom', from: '2026-10-21', to: '2026-10-22' } })
    expect(r.completeness.dates).toBe(2)
    expect(r.scope.trades).toBe(3)
    expect(r.recordedPastLimits.pastTradeLimit.n).toBe(0)
  })
  it('fin review: risk use never mixes gross into a net result; realized money is net only', () => {
    const g = [manual('2026-10-23', '14:00', -995, -1, { gross: true })]
    const r = riskIntelligence({ entries: g, sessions: { '2026-10-23': { plan: { note: '', instrument: 'MES', balanceCents: 5000000 } } }, limits, riskPct: 0.01 })
    expect(r.riskUse.rows[0]).toMatchObject({ realizedCents: null, realizedFrom: 'not-net', used: null, overBudget: null })
    expect(r.plannedVsRealized).toMatchObject({ realizedCents: null, realizedN: 0, grossOnlyLeftOut: 1 })
  })
  it('fin review: CSV round trips (duplicates of hand-entered trades) do not count past a limit; order is by ENTRY time', () => {
    const csv = (date, time) => ({ id: 'c' + (++n), source: 'tradovate-csv', ts: `${date}T${time}:00Z`, outcomeRecorded: true, outcome: { pnl: -5, resultR: null } })
    const xs = [manual('2026-10-24', '14:00', -20, -1), manual('2026-10-24', '15:00', 10, 0.5), csv('2026-10-24', '14:01'), csv('2026-10-24', '15:01')]
    expect(riskIntelligence({ entries: xs, sessions: {}, limits, riskPct: 0.01 }).recordedPastLimits.pastTradeLimit.n).toBe(0)
    // exit order differs from entry order: the trade ENTERED third is the one past a 2-trade limit
    const a = manual('2026-10-25', '16:00', -20, -1), b = manual('2026-10-25', '15:00', -20, -1), c = manual('2026-10-25', '15:30', 30, 1.5)
    a.manual.entryTs = '2026-10-25T14:00:00Z'; b.manual.entryTs = '2026-10-25T14:10:00Z'; c.manual.entryTs = '2026-10-25T14:20:00Z'
    const r = riskIntelligence({ entries: [a, b, c], sessions: {}, limits: { maxTrades: 2, maxLosses: 2 }, riskPct: 0.01 })
    expect(r.recordedPastLimits.pastTradeLimit.totalR).toBe(1.5)
    expect(r.recordedPastLimits.afterLossLimit.totalR).toBe(1.5)
  })
  it('fin re-review: a record still waiting for its outcome keeps the day not-net; round trips order by entry time', () => {
    const pending = { id: 'p' + (++n), source: 'manual-entry', tradeDate: '2026-10-26', ts: '2026-10-26T15:00:00Z' }
    const r = riskIntelligence({ entries: [manual('2026-10-26', '14:00', -500, -1), pending], sessions: { '2026-10-26': { plan: { note: '', instrument: 'MES', balanceCents: 5000000 } } }, limits, riskPct: 0.01 })
    expect(r.riskUse.rows[0]).toMatchObject({ realizedCents: null, realizedFrom: 'not-net' })
    const rt = (time, entry, r2) => ({ id: 't' + (++n), source: 'tradovate-roundtrip', accountId: 7, attribution: 'order-join', ts: `2026-10-28T${time}:00Z`, roundTrip: { entryTs: `2026-10-28T${entry}:00Z` }, outcomeRecorded: true, outcome: { pnl: r2 * 20, resultR: r2 } })
    const q = riskIntelligence({ entries: [rt('16:00', '14:00', -1), rt('15:00', '14:10', -1), rt('15:30', '14:20', 2)], sessions: {}, limits: { maxTrades: 2, maxLosses: 2 }, riskPct: 0.01 })
    expect(q.recordedPastLimits.pastTradeLimit.totalR).toBe(2)
  })
  it('nothing recorded: every figure is empty, never 0 money', () => {
    const r = riskIntelligence({ entries: [], sessions: {}, limits, riskPct: 0.01 })
    expect(r.drawdown).toMatchObject({ maxCents: null, maxR: null, worstSession: null })
    expect(r.plannedVsRealized).toMatchObject({ n: 0, plannedRiskCents: null, realizedCents: null, avgLoserR: null })
    expect(r.adherence.share).toBeNull()
    expect(r.completeness.share).toBeNull()
  })
})
