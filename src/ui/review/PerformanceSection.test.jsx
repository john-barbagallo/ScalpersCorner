// Performance section (V1.1) — UI behaviour on SYNTHETIC data. The figures themselves are pinned in
// src/review/performanceAnalytics.test.js; this checks what the trader can and cannot see.
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import PerformanceSection from './PerformanceSection.jsx'
import { builder, labOf, spread, WEEKDAYS_MAR } from '../../test/fixtures/review/perfFixtures.js'
import { setExternal, setDecisions } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { confirmIdea } from '../../review/ideas.js'

const mount = ({ state, lab }, props = {}) => render(<PerformanceSection lab={lab} state={state} {...props} />)
const panel = () => document.getElementById('perf-panel')

describe('Performance section', () => {
  it('withholds everything while reconciliation fails — no partial figures', () => {
    const { state } = labOf(spread({ b: builder(), n: 20, days: 5 }))
    const s = setExternal(state, { reportGrossCents: 1 })
    mount({ state: s, lab: deriveLab(s) })
    expect(screen.getByRole('status').textContent).toMatch(/withheld until Reconciliation passes/)
    expect(document.querySelector('.perf-filters')).toBeNull()
    expect(document.body.textContent).not.toMatch(/\$/)
  })

  it('a group under 10 trades shows "too few" and no dollar value', () => {
    const b = builder()
    mount(labOf(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 7, days: 3, hour: 13 }))))
    // a hidden group gets no table row: its COUNT is listed on one line under the table, with no value
    expect(within(panel()).getAllByRole('row').find((r) => r.textContent.startsWith('13:00–14:00 ET'))).toBeUndefined()
    const line = [...panel().querySelectorAll('.perf-hidden-list')].find((x) => /13:00–14:00 ET/.test(x.textContent))
    expect(line.textContent).toMatch(/Under 10 trades, values hidden: 13:00–14:00 ET \(7 trades\)/)
    expect(line.textContent).not.toMatch(/\$/)
  })

  it('best/worst cards say why they are missing; ranked cards carry the chance and past-trades notes', () => {
    const b = builder()
    const one = mount(labOf(spread({ b, n: 20, days: 5, hour: 10 })))
    expect(panel().textContent).toMatch(/Best \/ worst cards: needs at least 2 groups/)
    one.unmount()
    const b2 = builder()
    mount(labOf(spread({ b: b2, n: 20, days: 5, hour: 10 }).concat(spread({ b: b2, n: 20, days: 5, hour: 11, win: (i) => i % 4 === 0 }))))
    const cards = screen.getByRole('group', { name: /best and worst/ })
    expect(cards.textContent).toMatch(/Highest total/)
    expect(cards.textContent).toMatch(/Lowest total/)
    expect(cards.textContent).toMatch(/looks good partly by chance/)
    expect(cards.textContent).toMatch(/not a forecast/)
    expect(document.body.textContent).not.toMatch(/best time to trade|you should|\bedge\b/i)
  })

  it('views are a keyboard tablist (arrows, Home, End) and every view renders', () => {
    const b = builder()
    mount(labOf(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 12, days: 4, hour: 14, dir: 'short' }))))
    const tabs = within(screen.getByRole('tablist', { name: 'Performance views' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Time of day', 'Weekday', 'Long vs short', 'Holding & points', 'Trade setups', 'Habits & progress', 'Weekly review'])
    tabs[0].focus()
    for (let i = 1; i < tabs.length; i++) {
      fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' })
      expect(document.activeElement).toBe(tabs[i])
      expect(tabs[i].getAttribute('aria-selected')).toBe('true')
      expect(panel().textContent.length).toBeGreaterThan(20)
    }
    fireEvent.keyDown(document.activeElement, { key: 'Home' })
    expect(document.activeElement).toBe(tabs[0])
    fireEvent.keyDown(document.activeElement, { key: 'End' })
    expect(document.activeElement).toBe(tabs[6])
  })

  it('direction filter narrows every figure; net says why it is per-day only; reset restores', () => {
    const b = builder()
    mount(labOf(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 12, days: 4, hour: 14, dir: 'short' }))))
    const tiles = () => document.querySelector('.perf-dash').textContent
    expect(tiles()).toMatch(/^32closed trades/)
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'short' } })
    expect(tiles()).toMatch(/^12closed trades/)
    expect(tiles()).toMatch(/net is shown for whole trading days only/)
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(tiles()).toMatch(/^32closed trades/)
  })

  it('two accounts: starts on the most recent one, never combined until chosen, and says so when combined', () => {
    const b = builder()
    const a = labOf(spread({ b, n: 10, days: 2 }), { accountLabel: 'Eval A' })
    const both = labOf(spread({ b, n: 12, days: 3, dayList: WEEKDAYS_MAR.slice(5) }), { accountLabel: 'Eval B' }, a.state)
    mount(both)
    const sel = screen.getByLabelText('Account')
    expect(sel.value).toBe('Eval B')
    expect(document.querySelector('.perf-notes').textContent).toMatch(/Account: Eval B/)
    fireEvent.change(sel, { target: { value: '*' } })
    expect(document.querySelector('.perf-notes').textContent).toMatch(/Accounts combined: Eval A, Eval B — you chose this/)
  })

  it('weekly review questions open their evidence; idea links call back', () => {
    const b = builder()
    const rows = spread({ b, n: 10, days: 5 }).concat([b.trade({ day: '03/04/2026', entry: '11:00:00', exit: '11:01:00', px: 5000, out: 4990 })])
    const { state, lab } = labOf(rows)
    const d = confirmIdea(state.decisions, lab.trips.filter((t) => t.tradingDay === '2026-03-02').map((t) => t.tripKey), lab.tripsByKey).decisions
    const s = setDecisions(state, d)
    const shown = []
    mount({ state: s, lab: deriveLab(s) }, { onShowIdea: (id) => shown.push(id) })
    fireEvent.click(screen.getByRole('tab', { name: 'Weekly review' }))
    const qs = document.querySelector('.perf-questions')
    expect(qs.textContent).toMatch(/largest loss this week was a long ESH6 trade entered at 11:00 ET/)
    expect(within(qs).getAllByText(/The \d+ trades? behind this/).length).toBeGreaterThan(0)
    fireEvent.click(within(qs).getByRole('button', { name: /Show I1/ }))
    expect(shown).toEqual(['I1'])
  })
})

describe('D1 instrument default in the view', () => {
  it('opens on the dominant instrument; a tie asks first and shows no figure', () => {
    const b = builder()
    const r = mount(labOf(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 10, days: 5, hour: 11, sym: 'MESH6' }))))
    expect(screen.getByLabelText('Instrument').value).toBe('ES')
    expect(document.querySelector('.perf-dash').textContent).toMatch(/^20closed trades/)
    r.unmount()
    const b2 = builder()
    mount(labOf(spread({ b: b2, n: 10, days: 5, hour: 10 }).concat(spread({ b: b2, n: 10, days: 5, hour: 11, sym: 'MESH6' }))))
    expect(document.querySelector('.perf-dash')).toBeNull()
    expect(document.querySelector('.perf-choose').textContent).toMatch(/traded ES and MES equally often \(ES 10 · MES 10/)
    fireEvent.click(screen.getByRole('button', { name: /Both \(compare by points/ }))
    expect(document.querySelector('.perf-dash').textContent).toMatch(/^20closed trades/)
    expect(screen.getByLabelText('Instrument').value).toBe('*')
  })
})

describe('SC-015 (Split ruling, 2026-12-03): Habits says which next trade it counts', () => {
  it('the next trade is one entered at or after the earlier trade closed', () => {
    const b = builder()
    mount(labOf(spread({ b, n: 20, days: 5, hour: 10 })))
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Performance views' })).getAllByRole('tab').find((t) => t.textContent === 'Habits & progress'))
    expect(screen.getByTestId('perf-habits-rule').textContent).toMatch(/entered at or after the earlier trade closed — a trade opened while it was still open is not counted/)
  })
})
