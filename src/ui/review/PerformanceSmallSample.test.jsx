// Performance — small-sample states on SYNTHETIC data (every fill id, price and time is invented). The registered
// thresholds (PERF_RULES) are unchanged: these tests check that a short history shows what it can — the trades
// themselves and how far each rule still is — and that no total, average, rate or ranking of fewer than 10 trades
// ever appears.
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import PerformanceSection from './PerformanceSection.jsx'
import { builder, labOf, spread } from '../../test/fixtures/review/perfFixtures.js'
import { performanceView, sampleReadiness, tripMeasures } from '../../review/performanceAnalytics.js'
import { PERF_RULES } from '../../review/perfConfig.js'

const mount = ({ state, lab }, props = {}) => render(<PerformanceSection lab={lab} state={state} {...props} />)
const text = () => document.getElementById('lab-performance').textContent
// an aggregate would show as a percentage, a ranked card, or money outside a single trade's own card
const NO_AGGREGATE = /\d%|Highest |Lowest |profit factor \d/
const outsideCards = () => [...document.querySelectorAll('.perf-trade')].reduce((t, c) => t.replace(c.textContent, ''), text())

// one invented trade shaped like a single 2-contract entry and a single 2-contract exit: +14.50 points = +$1,450.00
const oneTrade = () => {
  const b = builder()
  return labOf([b.trade({ day: '03/03/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 5000, out: 5014.5 })])
}

describe('sampleReadiness (counts only)', () => {
  it('reports what each registered rule still needs, from counts alone', () => {
    const { state, lab } = labOf(spread({ b: builder(), n: 14, days: 3, hour: 10 }))
    const ms = lab.trips.map((t) => tripMeasures(t, state.decisions.tripNotes))
    const s = sampleReadiness(ms)
    expect(s.values).toEqual({ need: PERF_RULES.SHOW_MIN_N, have: 14, met: true })
    expect(s.ranking).toMatchObject({ needTrades: 20, needDays: 5, needGroups: 2, rankableHours: 0, met: false })
    expect(s.ranking.closest).toEqual({ label: '10:00–11:00 ET', startMin: 600, n: 14, days: 3 })
    expect(s.stops).toEqual({ need: 20, have: 0 })
    expect(s.progress).toEqual({ needTrades: 40, needDays: 20, haveTrades: 14, haveDays: 3 })
    // nothing in it is money, a rate or an average
    expect(JSON.stringify(s)).not.toMatch(/Cents|rate|avg/i)
  })
})

describe('zero trades', () => {
  it('filters that exclude every trade show one notice with Reset, not seven empty views', async () => {
    mount(labOf(spread({ b: builder(), n: 12, days: 3, hour: 10 })))
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'short' } })
    const n = document.querySelector('.perf-none')
    expect(n.textContent).toMatch(/No closed trades match these filters/)
    expect(screen.queryByRole('tablist', { name: 'Performance views' })).toBeNull()
    expect(document.querySelector('.perf-dash')).toBeNull()
    fireEvent.click(within(n).getByRole('button', { name: 'Reset filters' }))
    expect(document.querySelector('.perf-dash').textContent).toMatch(/^12closed trades/)
    // combined UX review: the button that was clicked is gone, so focus goes to the Performance heading, not <body>
    await new Promise((res) => setTimeout(res, 0))
    expect(document.activeElement.id).toBe('perf-h')
  })

  it('an account whose only trades are provisional says so and lists nothing', () => {
    const b = builder()
    const [a, x, y, z] = [b.next(), b.next(), b.next(), b.next()]
    const { state, lab } = labOf([
      b.lot({ buyId: a, sellId: x, buyPx: 5000, sellPx: 5001, buyTs: '03/20/2026 11:00:00', sellTs: '03/20/2026 11:01:00' }),
      b.lot({ buyId: z, sellId: y, buyPx: 5000, sellPx: 5003, buyTs: '03/20/2026 11:01:00', sellTs: '03/20/2026 11:01:00' }),
    ])
    expect(lab.trips.every((t) => t.provisional)).toBe(true)
    mount({ state, lab })
    expect(document.querySelector('.perf-none').textContent).toMatch(/No settled closed trades in this account yet: its 2 trades are provisional/)
    expect(document.querySelector('.perf-none button')).toBeNull()
    expect(text()).not.toMatch(/\$/)
  })
})

describe('one trade', () => {
  it('lists the trade with its own facts; no total, average, rate or ranking', () => {
    const { state, lab } = oneTrade()
    const v = performanceView(lab, state)
    expect(v.early).toBe(true)
    expect(v.earlyTrades).toHaveLength(1)
    mount({ state, lab })
    const card = document.querySelector('.perf-trade')
    expect(card.textContent).toMatch(/long 2 ESH6/)
    expect(card.textContent).toMatch(/entered 2026-03-03 09:41:12 ET/)
    expect(card.textContent).toMatch(/Gross\+\$1,450\.00/)
    expect(card.textContent).toMatch(/Points per contract\+14\.50 pt/)
    expect(card.textContent).toMatch(/Held6\.5 min/)
    expect(card.textContent).toMatch(/Exit09:47:40 ET/)
    expect(card.textContent).toMatch(/Trade ideanone confirmed/)
    // the header carries the count only — the empty gross / net / win-rate tiles are not drawn
    expect(document.querySelector('.perf-dash').textContent).toMatch(/^1closed trades.*1 trading day · 2026-03-03$/)
    expect(document.querySelector('.perf-dash').textContent).not.toMatch(/gross|net|win rate/i)
    // what each rule still needs, in counts
    const ready = document.querySelector('.perf-ready').textContent
    expect(ready).toMatch(/Totals, averages and win rates shown from 10 closed trades · 1 in this view/)
    expect(ready).toMatch(/Best \/ worst cards.*0 such hours in this view; the busiest, 09:00–10:00 ET, has 1 trade over 1 day/)
    expect(ready).toMatch(/not a target to trade toward/)
    expect(ready).not.toMatch(/\bneed\b/)
    expect(ready).toMatch(/Average R shown from 20 trades with a planned stop you typed · 0 in this view/)
    // outside the trade card the only money is that trade's own figure — never a sum, average or rate of trades
    expect(outsideCards()).not.toMatch(/\$\d/)
    expect(text()).not.toMatch(NO_AGGREGATE)
    // the detail views stay reachable, collapsed
    expect(document.querySelector('.perf-early__more').open).toBe(false)
  })

  it('the collapsed detail views show counts only: hidden groups are one line, no empty tables', () => {
    mount(oneTrade())
    const more = document.querySelector('.perf-early__more')
    // combined reviews: the label says what is inside — group figures held back, weekly and account totals shown
    expect(more.querySelector('summary').textContent).toBe('Detail views (group figures held back until 10 trades; weekly and account totals shown)')
    more.open = true
    const panel = document.getElementById('perf-panel')
    expect(panel.querySelector('table')).toBeNull()
    expect(panel.textContent).toMatch(/Every group here has fewer than 10 trades, so no values are shown: 09:00–10:00 ET \(1 trade\)/)
    fireEvent.click(screen.getByRole('tab', { name: 'Long vs short' }))
    expect(panel.querySelector('table')).toBeNull()
    expect(panel.textContent).toMatch(/Long: 1 trade · Short: 0 trades\. Values appear at 10 trades on a side/)
    fireEvent.click(screen.getByRole('tab', { name: 'Holding & points' }))
    expect(panel.querySelector('table')).toBeNull()
    expect(panel.textContent).toMatch(/5–15 min \(1 trade\)/)
    expect(panel.textContent).toMatch(/No trades: < 1 min · 1–2 min · 2–5 min · 15–30 min · 30–60 min · ≥ 60 min/)
    fireEvent.click(screen.getByRole('tab', { name: 'Habits & progress' }))
    expect(panel.textContent).toMatch(/No next-trade pairs yet/)
    expect(panel.textContent).toMatch(/Not compared yet:Last 20 trades vs the 20 before — needs 40 settled trades \(1 in this view\)/)
    expect(panel.querySelectorAll('.perf-h4').length).toBe(0) // no empty comparison blocks
    expect(panel.textContent).not.toMatch(NO_AGGREGATE)
  })
})

describe('several trades', () => {
  it('five trades: all five listed in entry order, each with its own result; still no aggregate', () => {
    const b = builder()
    const rows = spread({ b, n: 5, days: 3, hour: 10 })
    mount(labOf(rows))
    const cards = [...document.querySelectorAll('.perf-trade')]
    expect(cards).toHaveLength(5)
    const entries = cards.map((c) => /entered (\S+ \S+)/.exec(c.textContent)[1])
    expect([...entries].sort()).toEqual(entries)
    expect(cards.filter((c) => /Gross\+\$100\.00/.test(c.textContent))).toHaveLength(3) // winners: +2 pt × $50
    expect(cards.filter((c) => /Gross-\$50\.00/.test(c.textContent))).toHaveLength(2) // losers: −1 pt × $50
    expect(document.querySelector('.perf-dash').textContent).toMatch(/^5closed trades.*3 trading days · 2026-03-02 – 2026-03-04$/)
    expect(outsideCards()).not.toMatch(/\$\d/)
    expect(text()).not.toMatch(NO_AGGREGATE)
  })

  it('a filter that narrows a LARGER history below 10 lists no trades: a hidden group stays hidden', () => {
    const b = builder()
    mount(labOf(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 4, days: 2, hour: 14, dir: 'short' }))))
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'short' } })
    expect(document.querySelector('.perf-trade')).toBeNull()
    expect(document.querySelector('.perf-dash').textContent).toMatch(/^4closed trades/)
    expect(document.querySelector('.perf-dash').textContent).toMatch(/values appear at 10 trades/)
    const panel = document.getElementById('perf-panel')
    expect(panel.querySelector('table')).toBeNull()
    expect(panel.textContent).toMatch(/14:00–15:00 ET \(4 trades\)/)
    expect(panel.textContent).not.toMatch(/\$/)
  })
})

describe('many trades', () => {
  it('a full sample keeps the normal tables and cards; only empty / hidden rows collapse', () => {
    const b = builder()
    mount(labOf(spread({ b, n: 20, days: 5, hour: 10 }).concat(spread({ b, n: 20, days: 5, hour: 11, win: (i) => i % 4 === 0 })).concat(spread({ b, n: 3, days: 2, hour: 15 }))))
    expect(document.querySelector('.perf-trade')).toBeNull()
    expect(document.querySelector('.perf-ready')).toBeNull() // every rule the cards need is met
    expect(screen.getByRole('group', { name: /best and worst/ }).textContent).toMatch(/Highest total/)
    const panel = document.getElementById('perf-panel')
    const rows = within(panel.querySelector('table')).getAllByRole('row').map((r) => r.textContent)
    expect(rows.some((r) => r.startsWith('10:00–11:00 ET'))).toBe(true)
    expect(rows.some((r) => r.startsWith('15:00–16:00 ET'))).toBe(false)
    expect(panel.querySelector('.perf-hidden-list').textContent).toMatch(/Under 10 trades, values hidden: 15:00–16:00 ET \(3 trades\)/)
  })

  it('cards that cannot rank yet say why; the busiest hour is named once, in the held-back list', () => {
    mount(labOf(spread({ b: builder(), n: 14, days: 3, hour: 10 })))
    expect(document.querySelector('.perf-cards-off').textContent).toMatch(/needs at least 2 groups with 20\+ trades over 5\+ trading days \(0 in this view\)\.$/)
    expect(document.querySelector('.perf-ready').textContent).toMatch(/the busiest, 10:00–11:00 ET, has 14 trades over 3 days/)
  })
})

describe('combined review 2026-10-18: Weekly trade links and wording', () => {
  it('a Weekly trade link says it opens the trade detail dialog, and no line says net appears only in the header', () => {
    const shown = []
    mount(labOf(spread({ b: builder(), n: 12, days: 3, hour: 10 })), { onShowTrade: (k) => shown.push(k) })
    fireEvent.click(screen.getByRole('tab', { name: 'Weekly review' }))
    const link = document.querySelector('.perf-trip-link')
    expect(link.getAttribute('aria-haspopup')).toBe('dialog')
    expect(link.textContent).toMatch(/ — details$/)
    fireEvent.click(link)
    expect(shown.length).toBe(1)
    expect(text()).toMatch(/Net is shown only for whole trading days, never per week\./)
    expect(text()).not.toMatch(/Net is shown only in the header|Net per trade is never shown/)
  })
})
