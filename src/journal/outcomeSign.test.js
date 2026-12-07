// SC-014 (SC-R3, owner ruling D1 = A, 2026-12-03): ONE rule decides whether a recorded trade won or lost, everywhere —
// its recorded P&L when it has one, else its R (and that is said); exactly 0 is neither a win nor a loss. The audit
// example: three MES trades of +0.06R gross that each lost $1.23 after fees were counted as 3 wins, 0 losses. SYNTHETIC.
import { describe, it, expect } from 'vitest'
import { outcomeSign } from './outcomeSign.js'
import { performanceSummary } from './performance.js'
import { stats, byPlaybookTag } from './calibration.js'
import { riskIntelligence } from '../risk/riskIntelligence.js'
import { journalDayOf } from '../session/sessionReconcile.js'
import { config } from '../engine/config.js'

const T0 = Date.UTC(2026, 5, 9, 15, 0, 0)
const mk = (i, r, pnl, date = '2026-06-09') => ({ id: 'm' + i, schemaVersion: 2, source: 'manual', ts: new Date(T0 + i * 600000).toISOString(), tradeDate: date, instrument: 'ESU6', instrumentRoot: 'ES', direction: 'long', strategy: 'manual: ES', manual: { entryTs: new Date(T0 + i * 600000 - 60000).toISOString(), exitTs: new Date(T0 + i * 600000).toISOString(), rBasis: 'stop' }, outcomeRecorded: true, outcome: { resultR: r, pnl, pnlBasis: 'net', ruleAdherence: true, notes: '', tags: [] } })
const audit = () => [mk(0, 0.06, -1.23), mk(1, 0.06, -1.23), mk(2, 0.06, -1.23)]
const day = (es) => journalDayOf(es, '2026-06-09')
const risk = (es) => riskIntelligence({ entries: es, sessions: {}, limits: config.gates.lossLimit, riskPct: 0.01, today: '2026-06-09' })
const perf = (es) => performanceSummary(es, { today: '2026-06-09' })

describe('SC-014: one sign rule for a recorded trade', () => {
  it('the recorded P&L decides; R only when there is no P&L; exactly 0 is neither', () => {
    expect(outcomeSign({ pnl: -1.23, r: 0.06 })).toEqual({ sign: -1, from: 'pnl' })
    expect(outcomeSign({ pnl: 2, r: -0.1 })).toEqual({ sign: 1, from: 'pnl' })
    expect(outcomeSign({ pnl: 0, r: 0.5 })).toEqual({ sign: 0, from: 'pnl' })
    expect(outcomeSign({ pnl: null, r: 0.5 })).toEqual({ sign: 1, from: 'r' })
    expect(outcomeSign({ pnl: null, r: 0 })).toEqual({ sign: 0, from: 'r' })
    expect(outcomeSign({ pnl: null, r: null })).toEqual({ sign: null, from: null })
  })
  it('the audit example: three net losers are three losses in every module that counts wins and losses', () => {
    const es = audit()
    expect(day(es)).toMatchObject({ losses: 3, wins: 0 })
    expect(stats(es)).toMatchObject({ wins: 0, losses: 3 })
    const p = perf(es)
    expect(p.r).toMatchObject({ wins: 0, losses: 3, scratches: 0 })
    expect(p.streaks).toMatchObject({ longestWin: 0, longestLoss: 3, current: { kind: 'loss', len: 3 } })
    const ri = risk(es)
    expect(ri.streaks || ri.streakBlock).toMatchObject({ longestLosingTrades: 3, current: { kind: 'loss', len: 3 } })
    expect(ri.recordedPastLimits.afterLossLimit.n).toBe(1) // the loss limit is 2: the third trade came after it
  })
  it('parity: on the same trades every module reaches the same wins and losses', () => {
    const es = [mk(0, 0.06, -1.23), mk(1, 1.5, 30), mk(2, -1, -25), mk(3, 0.4, 0), mk(4, 2, null), mk(5, -0.5, null), mk(6, null, -4)]
    const want = { wins: 2, losses: 3 } // +30, R 2 | -1.23, -25, R -0.5; then $0 and the -$4 trade without R
    expect(day(es)).toMatchObject({ wins: 2, losses: 4, scratches: 1 }) // the day counts every trade, the -$4 one too
    expect(stats(es)).toMatchObject(want) // calibration: trades with an R only
    expect(perf(es).r).toMatchObject({ ...want, scratches: 1 })
  })
  it('the per-tag rows: a journal trade by its P&L, a paper Shadow call (R only, net of costs) by its R', () => {
    const es = audit().map((e) => ({ ...e, setupTag: 'P1' }))
    const row = byPlaybookTag(es, [{ setupTag: 'P1', netR: 1.2 }]).find((x) => x.tag === 'p1' || x.bucket.includes('P1'))
    expect(row).toMatchObject({ jN: 3, sN: 1, n: 4, wins: 1, losses: 3 })
  })
  it('a sign taken from R (no P&L recorded) is counted and said', () => {
    const es = [mk(0, 2, null), mk(1, -0.5, null), mk(2, 0.06, -1.23)]
    expect(perf(es).r).toMatchObject({ wins: 1, losses: 2, signFromR: 2 })
    expect(stats(es)).toMatchObject({ signFromR: 2 })
  })
})

describe('SC-014: the rule is said where wins and losses are shown', () => {
  it('Performance states the P&L rule and how many trades took their result from R', async () => {
    const { render, screen, cleanup } = await import('@testing-library/react')
    const React = await import('react')
    const { default: PerformancePanel } = await import('../ui/PerformancePanel.jsx')
    render(React.createElement(PerformancePanel, { entries: [mk(0, 2, null), mk(1, -0.5, null), mk(2, 0.06, -1.23)], today: '2026-06-09' }))
    const t = screen.getByTestId('pf-sign-rule').textContent
    expect(t).toMatch(/decided by the trade’s P&L/); expect(t).toMatch(/\$0 is neither/); expect(t).toMatch(/2 trades have no P&L and take their result from R/)
    cleanup()
  })
})
