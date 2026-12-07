// VISUAL-FIRST TERMINAL V2 — the centerpiece visuals draw the existing models only, and say what they cannot show:
//   * the session tape: trips in entry order from the snapshot, the existing re-entry pairs (a provisional trip never
//     bridged), the closed-trade path withheld on a provisional day, not-counted trips said, keyboard + table access;
//   * the underwater pane's deepest point equals the existing realizedPath drawdown (no second drawdown rule);
//   * the risk panel: the existing riskForStop / compareBudget figures, the size labelled a suggestion, the guard's own
//     words (a pause is never a broker lock, its end not a GO), and nothing invented when nothing was entered.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { tapeModel, SessionTape, holdText } from './SessionTape.jsx'
import DayTape from './DayTape.jsx'
import RiskPanel from './RiskPanel.jsx'
import { underwater } from '../dashboard/charts.jsx'
import { realizedPath } from '../../review/analytics.js'
import { riskForStop } from '../../session/contractRisk.js'

afterEach(cleanup)

const T = (hh, mm, ss = 0) => Date.UTC(2026, 2, 9, hh + 4, mm, ss) // ET (EDT, UTC-4) -> UTC ms
const row = (k, eh, em, xh, xm, g, extra = {}) => ({ tripKey: k, status: 'proven', day: '2026-03-09', entryMs: T(eh, em), exitMs: T(xh, xm), symbol: 'ESM6', direction: 'long', qty: 1, entryAvg: 5800, exitAvg: 5800 + g / 5000, grossCents: g, ...extra })
const block = (list, days = null) => ({ account: 'Sim A', list, days: days || [{ day: '2026-03-09', trips: list.length, grossCents: list.reduce((a, r) => a + r.grossCents, 0), wins: list.filter((r) => r.grossCents > 0).length, losses: list.filter((r) => r.grossCents < 0).length, notCounted: 0 }] })

describe('session tape model', () => {
  it('orders trips by entry, marks a next trade within the rapid window after a LOSING exit, and keeps the realized path', () => {
    const m = tapeModel(block([row('b', 10, 20, 10, 25, -5000), row('a', 10, 0, 10, 10, 2500), row('c', 10, 26, 10, 40, 7500)]), '2026-03-09', { rapidMin: 2 })
    expect(m.trips.map((t) => t.tripKey)).toEqual(['a', 'b', 'c'])
    expect(m.trips[1].gap).toMatchObject({ gapMin: 10, afterLoss: false, rapid: false })
    expect(m.trips[2].gap).toMatchObject({ gapMin: 1, afterLoss: true, rapid: true })
    expect(m.rapid).toBe(1)
    expect(m.path.closeCents).toBe(5000)
    expect(m.path.points.map((p) => p.cumCents)).toEqual([2500, -2500, 5000])
  })
  it('a provisional trip withholds the path and is never bridged by a re-entry pair; other days are not drawn', () => {
    const m = tapeModel(block([row('a', 10, 0, 10, 5, -2500), row('p', 10, 6, 10, 8, 1000, { status: 'provisional' }), row('c', 10, 9, 10, 12, 500), row('z', 11, 0, 11, 2, 99, { day: '2026-03-10' })]), '2026-03-09', { rapidMin: 5 })
    expect(m.trips).toHaveLength(3)
    expect(m.path).toBeNull()
    expect(m.provisional).toBe(1)
    expect(m.trips.every((t) => !t.gap || !t.gap.rapid)).toBe(true) // a -> p and p -> c are provisional pairs: skipped
  })
  it('hold text', () => {
    expect(holdText(45000)).toBe('45s'); expect(holdText(150000)).toBe('2m 30s'); expect(holdText(3 * 3600000 + 60000)).toBe('3h 01m')
  })
})

describe('session tape drawing', () => {
  it('keyboard selects trips in entry order and writes the selection out; the table lists every trip; not counted is said', () => {
    const opened = []
    const m = tapeModel(block([row('a', 10, 0, 10, 10, 2500), row('b', 10, 11, 10, 13, -1250, { status: 'check', direction: 'short', qty: 2 })]), '2026-03-09')
    render(<SessionTape model={m} id="t" onOpenTrip={(t) => opened.push(t.tripKey)} />)
    const svg = screen.getByTestId('t-svg')
    expect(svg.getAttribute('aria-label')).toMatch(/2 round trips, 1 counted/)
    expect(screen.getByTestId('tape-readout').textContent).toMatch(/Round trips2 · 1 not counted/)
    fireEvent.keyDown(svg, { key: 'End' })
    expect(screen.getByTestId('t-sel').textContent).toMatch(/^Trip 2 of 2 · Short 2 ESM6 · 10:11:00 → 10:13:00 ET · held 2m .*−\$12\.50 gross · not counted yet: waits for your export-boundary answer · entered 1m after the previous exit/)
    expect(screen.getByTestId('tape-readout').textContent).toMatch(/not counted yet/)
    fireEvent.keyDown(svg, { key: 'Enter' })
    expect(opened).toEqual(['b'])
    const det = screen.getByText('As a table').closest('details'); det.open = true; fireEvent(det, new Event('toggle'))
    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(2)
    expect(screen.getByText(/Not market prices/)).toBeTruthy()
  })
  it('DayTape: an empty history says so with the way forward and draws no data; a reconciliation failure draws nothing', () => {
    render(<DayTape execSnap={null} tradeDate="2026-03-09" id="d" onImport={() => {}} />)
    expect(screen.getByTestId('d-empty').textContent).toMatch(/No trades on this device yet.*placeholder, not data/)
    cleanup()
    render(<DayTape execSnap={{ status: 'withheld' }} tradeDate="2026-03-09" id="d" />)
    expect(screen.getByTestId('d-empty').textContent).toMatch(/Withheld: your CSV history does not reconcile yet/)
  })
  it('DayTape: steps between trading days that have rows, latest first', () => {
    const b = block([row('a', 10, 0, 10, 5, 100), row('z', 11, 0, 11, 2, 99, { day: '2026-03-10' })])
    render(<DayTape execSnap={{ status: 'ready', accounts: [b] }} tradeDate="2026-03-10" id="d" />)
    const nav = () => screen.getByRole('group', { name: 'Trading day shown' }) // the tape is redrawn for each day
    expect(nav().textContent).toMatch(/Tue, Mar 10 · today/)
    fireEvent.click(within(nav()).getByRole('button', { name: 'Previous trading day' }))
    expect(nav().textContent).toMatch(/Mon, Mar 9/)
    expect(within(nav()).getByRole('button', { name: 'Previous trading day' }).disabled).toBe(true)
  })
})

describe('session tape clock (review HIGH 2026-11-21)', () => {
  it('an overnight trade is drawn across an axis break, and "now" after the window is never placed on the previous evening', () => {
    const night = { tripKey: 'n', status: 'proven', day: '2026-03-09', entryMs: Date.UTC(2026, 2, 8, 22, 30), exitMs: Date.UTC(2026, 2, 8, 22, 40), symbol: 'ESM6', direction: 'long', qty: 1, entryAvg: 5800, exitAvg: 5801, grossCents: 5000 } // 18:30–18:40 ET the evening before
    const m = tapeModel(block([night, row('a', 10, 0, 10, 10, 2500), row('b', 10, 20, 10, 30, -1250)]), '2026-03-09')
    const { container } = render(<SessionTape model={m} id="o" window={{ opensAt: 600, closesAt: 900 }} nowMs={T(17, 30)} />)
    expect(container.querySelectorAll('.term-break')).toHaveLength(1)
    expect(container.querySelector('.term-now')).toBeNull() // 17:30 is after the window and long after the last trade
    expect(screen.getByText(/a break: more than 60 min without a trade/)).toBeTruthy()
    cleanup()
    const { container: c2 } = render(<SessionTape model={m} id="o" window={{ opensAt: 600, closesAt: 900 }} nowMs={T(10, 50)} />)
    expect(c2.querySelector('.term-now')).toBeTruthy() // inside the window, 20 min after the last exit: drawn
  })
})

describe('underwater pane', () => {
  it('its deepest point is the existing realizedPath drawdown over the day closes (from $0)', () => {
    const grosses = [5000, -12000, 3000, 9000, -4000, -6000, 15000]
    let cum = 0
    const points = grosses.map((g, i) => ({ day: `d${i}`, grossCents: g, cumCents: (cum += g) }))
    const uw = underwater(points)
    expect(Math.min(...uw)).toBe(-realizedPath(grosses.map((g, i) => ({ grossCents: g, exitMs: i, tripKey: String(i) }))).drawdownCents)
    expect(uw.every((v) => v <= 0)).toBe(true)
  })
})

describe('risk & guard panel', () => {
  it('draws the existing figures, the budget gauge, the size as a suggestion and the guard in its own words', () => {
    const r = riskForStop('ES', '4', '2', 'points')
    render(<RiskPanel root="ES" risk={{ stop: '4', qty: '2', unit: 'points', budget: '300' }} size={{ contracts: 1, stopPts: 5, label: 'suggestion — confirm before entry', capped: false }}
      guard={{ state: 'on', on: ['5 min pause after a losing trade'], pause: { label: 'Voluntary pause', until: '11:40 ET' } }} onOpenCheck={() => {}} onShowGuard={() => {}} />)
    const p = screen.getByTestId('term-risk')
    expect(r.totalCents).toBe(40000)
    expect(p.textContent).toMatch(/Planned risk\$400\.00/)
    expect(screen.getByTestId('term-risk-gauge').textContent).toMatch(/Over your budget by \$100\.00 \(budget \$300\.00\)/)
    expect(screen.getByTestId('term-risk-size').textContent).toMatch(/^Size suggestion — confirm before entry: 1 contract/)
    expect(screen.getByTestId('term-risk-guard').textContent).toMatch(/Voluntary pause until 11:40 ET.*5 min pause after a losing trade/)
    expect(p.textContent).toMatch(/not a broker lock; its end is not a GO/)
    expect(p.textContent).not.toMatch(/you may trade|ready to trade|\bGO\b(?! *\.)/)
  })
  it('nothing entered: no figures, no gauge, the way to enter them', () => {
    render(<RiskPanel root="MES" risk={{ stop: null, qty: null, unit: 'points', budget: null }} guard={{ state: 'none' }} onOpenCheck={() => {}} />)
    expect(screen.getByTestId('term-risk-empty').textContent).toMatch(/No planned stop for today yet/)
    expect(screen.queryByTestId('term-risk-gauge')).toBeNull()
    expect(screen.getByRole('button', { name: 'Set your stop in Session Check' })).toBeTruthy()
    expect(screen.getByTestId('term-risk-guard').textContent).toMatch(/no rules saved/)
  })
})
