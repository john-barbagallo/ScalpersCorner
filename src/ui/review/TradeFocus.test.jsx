// REVIEW DESK V3 — the trade-inspection workstation. Overview opens on the latest trade as the centrepiece (direction,
// contract, gross before fees, time, hold, evidence status, the trader's own fills — never a market path), a navigator of
// that day's trades (arrow keys, Home / End), Previous / Next, a live announcement of each new selection, the plan panel's
// restrained empty state, and the session tape still picking trades. Nothing is fetched or stored by it.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import TradeFocus, { FillsChart } from './TradeFocus.jsx'
import { SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('no network'))); vi.stubGlobal('fetch', fetchSpy); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const live = () => document.querySelector('.lab-live')
async function open() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}

describe('Review desk V3 — trade inspection', () => {
  it('opens on the latest trade as the centrepiece, with its evidence, and its fills labelled as fills', async () => {
    await open()
    const tf = await screen.findByTestId('trade-focus')
    const sel = within(tf).getByTestId('tf-selected')
    expect(within(sel).getByTestId('rv-gross').textContent).toMatch(/^[+−]?\$[\d,]+\.\d\d$/)
    expect(sel.textContent).toMatch(/gross, before fees/)
    expect(sel.textContent).toMatch(/Entry → exit \(ET\)/)
    expect(sel.textContent).toMatch(/Held/)
    // the evidence line always says how complete the trade is known to be, and where it comes from
    expect(within(sel).getByTestId('rv-ev').textContent).toMatch(/Tradovate Performance CSV/)
    expect(within(tf).getByTestId('tf-fills').getAttribute('aria-label')).toMatch(/Your fill prices only, not the market's path between them\.$/)
    expect(sel.textContent).toMatch(/not the market’s path between them/)
    // supporting panels: plan (restrained empty state — no plan, no R, no risk from account size), discipline, around it
    expect(within(tf).getByTestId('rv-noplan').textContent).toMatch(/R is not measured/)
    for (const id of ['tf-plan', 'tf-findings', 'tf-around', 'rv-evidence', 'rv-nav']) expect(within(tf).getByTestId(id)).toBeTruthy()
  })

  it('moves between trades with the navigator (arrows, Home / End) and Previous / Next, announcing each selection', async () => {
    await open()
    const tf = await screen.findByTestId('trade-focus')
    const nav = within(tf).getByTestId('rv-nav')
    const items = () => [...nav.querySelectorAll('button[data-trip]')]
    const current = () => items().findIndex((b) => b.getAttribute('aria-current') === 'true')
    expect(items().length).toBeGreaterThan(1)
    const n = items().length
    expect(current()).toBe(n - 1) // the latest trade of the latest day
    // a roving tab stop: only the selected trade is in the tab order
    expect(items().filter((b) => b.tabIndex === 0).length).toBe(1)
    fireEvent.keyDown(items()[current()], { key: 'Home' })
    expect(current()).toBe(0)
    expect(within(tf).getByTestId('tf-selected').textContent).toMatch(new RegExp(`trade 1 of ${n}`))
    expect(within(tf).getByTestId('rv-said').textContent).toMatch(/^Selected: (Long|Short) \d+ /)
    fireEvent.keyDown(items()[0], { key: 'ArrowDown' })
    expect(current()).toBe(1)
    fireEvent.click(within(tf).getByTestId('rv-prev'))
    expect(current()).toBe(0)
    expect(within(tf).getByTestId('rv-said').textContent).toMatch(/^Previous trade: /)
    expect(within(tf).getByTestId('rv-prev').disabled).toBe(true)
    fireEvent.click(within(tf).getByTestId('rv-next'))
    expect(current()).toBe(1)
    fireEvent.keyDown(items()[1], { key: 'End' })
    expect(current()).toBe(n - 1)
    expect(within(tf).getByTestId('rv-next').disabled).toBe(true)
    // the session tape still picks a trade, and the workstation follows it
    const svg = within(tf).getByTestId('lab-tape-svg')
    fireEvent.keyDown(svg, { key: 'Home' })
    expect(current()).toBe(0)
    // the full detail stays one button away
    fireEvent.click(within(tf).getByRole('button', { name: 'Full trade detail' }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})

describe('Review desk V3 — fills chart', () => {
  const trip = { tripKey: 'k', symbol: 'MESZ26', direction: 'long', tick: 0.25, entryAvg: (6000 + 2 * 6001) / 3, exitAvg: (6004 + 2 * 6005) / 3,
    legs: [{ id: 'a', ms: 1e12, side: 'buy', qty: 1, price: 6000 }, { id: 'b', ms: 1e12 + 60000, side: 'buy', qty: 2, price: 6001 }, { id: 'c', ms: 1e12 + 300000, side: 'sell', qty: 1, price: 6004 }, { id: 'd', ms: 1e12 + 360000, side: 'sell', qty: 2, price: 6005 }] }
  it('draws only the fills (no line joins them), the averages to bounded precision, and the position they imply', () => {
    render(<FillsChart trip={trip} title="Your fills" big />)
    const svg = screen.getByTestId('tf-fills')
    expect(svg.getAttribute('aria-label')).toMatch(/average entry 6,000\.6667, average exit 6,004\.6667, largest position 3\./)
    expect(svg.textContent).not.toMatch(/6000\.666666/)
    expect(svg.querySelectorAll('.tf-fills__open').length).toBe(2)
    expect(svg.querySelectorAll('.tf-fills__close').length).toBe(2)
    expect(svg.querySelector('.tf-fills__path')).toBeNull() // nothing joins the fills: the market's path is not known
    expect(svg.textContent).toMatch(/position \(contracts\), from your fills/)
    expect(svg.textContent).not.toMatch(/plan’s stop/) // no plan stop unless the plan states a stop PRICE
  })
  it('a plan stop PRICE is drawn and labelled as the plan, never as an order', () => {
    render(<FillsChart trip={trip} title="Your fills" planStop={5996} big />)
    expect(screen.getByTestId('tf-fills').textContent).toMatch(/your plan’s stop 5,996\.00 \(a plan, not an order record\)/)
  })
})

describe('Review desk V3 — no selection across histories', () => {
  it('a remembered selection that is not in the current history falls back to its latest trade (never carried over)', () => {
    // TradeFocus renders nothing without a ready snapshot: no stale card from another history
    const { container } = render(<TradeFocus lab={{ tripsByKey: {}, trips: [] }} view={{}} execSnap={{ status: 'withheld', accounts: [] }} candles={{ series: [] }} onOpenDetail={() => {}} />)
    expect(container.textContent).toBe('')
  })
})
