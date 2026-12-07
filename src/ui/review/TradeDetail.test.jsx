// Trade detail panel, through the whole Lab, on the SYNTHETIC fixture CSV. Read-only, focus-managed, local only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import TradeDetail from './TradeDetail.jsx'
import { SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'
import { builder, labOf } from '../../test/fixtures/review/perfFixtures.js'
import { tradeDetail } from '../../review/tradeDetail.js'

let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const live = () => document.querySelector('.lab-live')
async function openLab() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
}
const openFirstDay = () => {
  fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
  fireEvent.click(screen.getAllByRole('button', { name: /^Details for / })[0])
}

describe('Trade detail in the Lab', () => {
  it('opens from a Daily review trade, is read-only, and Escape returns focus to the button', async () => {
    await openLab()
    openFirstDay()
    const btn = screen.getAllByRole('button', { name: /^Details: / })[0]
    btn.focus()
    fireEvent.click(btn)
    const dlg = screen.getByRole('dialog')
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement.id).toBe('td-title')
    // read-only: nothing in it can be typed into or chosen
    // read-only about the trade: the only input is the candle-file picker (it loads candles into memory, edits nothing)
    expect([...dlg.querySelectorAll('input, select, textarea')].map((e) => e.type)).toEqual(['file'])
    for (const h of ['The trade', 'Fills', 'Your notes', 'Historical chart', 'Where this comes from']) expect(within(dlg).getByRole('heading', { name: new RegExp(`^${h}`) })).toBeTruthy()
    expect(dlg.textContent).toMatch(/Unavailable: no candle file is loaded\. This app has no market-data connection/)
    expect(dlg.textContent).toMatch(/No candles are drawn, estimated or fetched/)
    expect(dlg.textContent).toMatch(/Performance\.csv \(times read as America\/New_York\): CSV line/)
    fireEvent.keyDown(dlg, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(btn)
  })

  it('UX review: after focus leaves the dialog (a tap on its text) Escape and Tab still work; the page behind is inert and does not scroll', async () => {
    await openLab()
    openFirstDay()
    const btn = screen.getAllByRole('button', { name: /^Details: / })[0]
    btn.focus()
    fireEvent.click(btn)
    const dlg = screen.getByRole('dialog')
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.querySelector('.lab-tabs').closest('[inert]')).not.toBeNull()
    expect(dlg.closest('[inert]')).toBeNull()
    // focus lands outside the dialog (what a tap on plain text does in a browser)
    document.body.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(dlg.contains(document.activeElement)).toBe(true)
    document.body.focus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(document.querySelector('[inert]')).toBeNull()
    expect(document.activeElement).toBe(btn)
  })

  it('Tab stays inside the dialog; Close closes it', async () => {
    await openLab()
    openFirstDay()
    fireEvent.click(screen.getAllByRole('button', { name: /^Details: / })[0])
    const dlg = screen.getByRole('dialog')
    const close = within(dlg).getByRole('button', { name: 'Close' })
    const focusables = [...dlg.querySelectorAll('button, [href], summary, [tabindex]:not([tabindex="-1"])')]
    focusables.at(-1).focus()
    fireEvent.keyDown(dlg, { key: 'Tab' })
    expect(document.activeElement).toBe(focusables[0])
    fireEvent.keyDown(dlg, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(focusables.at(-1))
    fireEvent.click(close)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opening it changes nothing: no unsaved flag, the same trades and totals afterwards', async () => {
    await openLab()
    const tabsBefore = screen.getByRole('tablist', { name: 'Trade Review Lab views' }).textContent
    const overviewBefore = document.getElementById('lab-panel-overview').textContent
    openFirstDay()
    fireEvent.click(screen.getAllByRole('button', { name: /^Details: / })[0])
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    // V1.2: the scope bar lives in the ACTIVE scoped tab only — compare the Overview panel with Overview shown again
    fireEvent.click(screen.getByRole('tab', { name: /^Overview/ }))
    expect(screen.getByRole('tablist', { name: 'Trade Review Lab views' }).textContent).toBe(tabsBefore)
    expect(document.getElementById('lab-panel-overview').textContent).toBe(overviewBefore)
  })
})

describe('TradeDetail component', () => {
  it('one invented 2-contract trade: every display line, and no per-trade net without a fee', () => {
    const { state, lab } = labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 6800, out: 6814.5, sym: 'ESZ6' })])
    render(<TradeDetail detail={tradeDetail(lab, state, lab.trips[0].tripKey)} onClose={() => {}} />)
    const t = screen.getByRole('dialog').textContent
    expect(t).toMatch(/long 2 ESZ6 trade detail · read-only/)
    expect(t).toMatch(/ContractESZ6 · ES December 2026/)
    expect(t).toMatch(/Entry2026-10-16 09:41:12 ET/)
    expect(t).toMatch(/Exit2026-10-16 09:47:40 ET/)
    expect(t).toMatch(/Held6\.5 min/)
    expect(t).toMatch(/Average entry \/ exit6,800\.00 \/ 6,814\.50/)
    expect(t).toMatch(/Points per contract\+14\.50 pt/)
    expect(t).toMatch(/Gross P&L\+\$1,450\.00/)
    expect(t).toMatch(/Fees \/ netnot shown: fees are typed per trading day; none typed for 2026-10-16/)
    expect(t).toMatch(/point value: \$50\.00 for ES/)
    expect(t).toMatch(/1 entry fill · 1 exit fill/)
    expect(t).toMatch(/No notes on this trade/)
    expect(t).toMatch(/CSV P&L on those rows \+\$1,450\.00, the same as the gross from prices/)
    expect(t).toMatch(/First trade of this contract in the data/)
    expect(t).toMatch(/Unavailable: this trade is not in the current history\. No candles are drawn, estimated or fetched/)
  })

  it('a trade that is no longer in this history says so', () => {
    render(<TradeDetail detail={null} onClose={() => {}} />)
    expect(screen.getByRole('status').textContent).toMatch(/not in this account history any more/)
  })
})
