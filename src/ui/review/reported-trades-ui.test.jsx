// A NinjaTrader TRADES report in the Lab's import: previewed, then saved as SOURCE-REPORTED MATCHED TRADES for the account
// the trader confirmed — never as fills or round trips — and shown in Review › Overview beside Account performance.
// SYNTHETIC files only (invented accounts, prices and figures).
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import TradeReviewLab from './TradeReviewLab.jsx'
import { createAutosave } from '../../review/autosave.js'
import { ntTradesCsv, DAY_A, DAY_B } from '../../test/fixtures/ntTradesSynthetic.js'
import { SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'

let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); globalThis.IS_REACT_ACT_ENVIRONMENT = true })
vi.setConfig({ testTimeout: 30000 })

const NT_TRADES = 'ninjatrader-trades-v1'
const live = () => document.querySelector('.lab-live')
const fileInput = () => document.querySelector('#lab-import input[type="file"]')
async function choose(text, name) {
  const before = live().textContent
  fireEvent.change(fileInput(), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const pick = (id) => fireEvent.change(screen.getByLabelText('Platform and export'), { target: { value: id } })
const setAccount = (v) => fireEvent.change(screen.getByLabelText('Account label'), { target: { value: v } })
function open(account = 'Eval A') {
  render(<TradeReviewLab defaultOpen />)
  setAccount(account)
  pick(NT_TRADES)
}
const saveBtn = () => screen.getByTestId('import-reported-save-btn')
async function saveReport(text, name) {
  await choose(text, name)
  await screen.findByTestId('import-reported')
  expect(saveBtn().disabled).toBe(false)
  fireEvent.click(saveBtn())
  await waitFor(() => expect(screen.queryByTestId('import-reported')).toBeNull())
}
const A = ntTradesCsv(DAY_A)

describe('NinjaTrader Trades report: preview -> confirm -> save as reported trades', () => {
  it('the platform list says it can be saved as reported trades (not a preview-only dead end)', () => {
    open()
    const opt = [...screen.getByLabelText('Platform and export').options].find((o) => o.value === NT_TRADES)
    expect(opt.textContent).toBe('NinjaTrader — Trades (saved as reported trades)')
    expect(document.getElementById('lab-preview-only')).toBeNull()
    expect(document.getElementById('lab-reported-mode').textContent).toMatch(/kept apart from your reconstructed trades/)
    expect(screen.getByLabelText('Report time zone')).toBeTruthy()
  })

  it('reads the file with its figures as the file defines them; nothing saved until the trader saves', async () => {
    open()
    await choose(A, 'NinjaTrader Grid_Trades.csv')
    const card = await screen.findByTestId('import-reported')
    expect(document.activeElement.id).toBe('imp-reported-h')
    expect(card.textContent).toMatch(/Source-reported matched trades — not execution-reconstructed flat-to-flat positions/)
    const facts = within(card).getByTestId('import-reported-facts')
    expect(within(facts).getByTestId('import-reported-account').textContent).toBe('Eval A')
    expect(facts.textContent).toMatch(/Account in the fileSimSynthetic1/)
    expect(facts.textContent).toMatch(/Trades4 \(3 winning, 1 losing, 0 even\)/)
    expect(facts.textContent).toMatch(/Profit \(net, as reported\)\+?\$48\.80/)
    expect(facts.textContent).toMatch(/Commission listed\$6\.20/)
    expect(facts.textContent).toMatch(/read as America\/New_York/)
    expect(screen.getByTestId('import-reported-meaning').textContent).toMatch(/Profit in this report is net/)
    expect(live().textContent).toMatch(/Nothing has been saved yet/)
    expect(screen.queryByTestId('reported-trades')).toBeNull()
    expect(screen.queryByTestId('import-preview')).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-import-h'))
    expect(screen.queryByTestId('reported-trades')).toBeNull()
  })

  it('saves for the confirmed account; the view lists the trades, labels them, and imports no trades', async () => {
    open()
    await saveReport(A, 'day-a.csv')
    expect(live().textContent).toMatch(/day-a\.csv saved as Eval A's reported trades/)
    const view = screen.getByTestId('reported-trades')
    expect(within(view).getByTestId('rpt-label').textContent).toBe('Source-reported matched trades — not execution-reconstructed flat-to-flat positions')
    expect(within(view).getByTestId('rpt-list').querySelectorAll('tbody tr')).toHaveLength(4)
    expect(within(view).getByTestId('rpt-stats').textContent).toMatch(/Winning share \(by reported Profit\)75%/)
    expect(within(view).getByTestId('rpt-stats-profit').textContent).toMatch(/\$48\.80/)
    expect(screen.queryByRole('tablist')).toBeNull() // no reconstructed trade history was created
  })

  it('the identical file again, and the same trades re-exported: already saved, nothing new', async () => {
    open()
    await saveReport(A, 'day-a.csv')
    await choose(A, 'day-a.csv')
    expect((await screen.findByTestId('import-reported-dup')).textContent).toMatch(/Already saved/)
    expect(saveBtn().disabled).toBe(true)
    await choose(ntTradesCsv([...DAY_A].reverse(), { crlf: true, numberFrom: 9 }), 'day-a-again.csv')
    expect((await screen.findByTestId('import-reported-dup')).textContent).toMatch(/Already saved/)
    expect(saveBtn().disabled).toBe(true)
  })

  it('a revised / overlapping report is held; removing the superseded one (in-page confirmation) lets it in', async () => {
    open()
    await saveReport(A, 'day-a.csv')
    const longer = ntTradesCsv([...DAY_A, ...DAY_B])
    await choose(longer, 'two-days.csv')
    expect((await screen.findByTestId('import-reported-dup')).textContent).toMatch(/overlaps a Trades report already saved for Eval A/)
    expect(saveBtn().disabled).toBe(true)
    fireEvent.click(within(screen.getByTestId('import-reported')).getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByTestId('rpt-remove'))
    expect(screen.getByRole('group', { name: /Confirm removal of day-a\.csv/ })).toBeTruthy()
    fireEvent.click(screen.getByTestId('rpt-remove-yes'))
    await waitFor(() => expect(screen.queryByTestId('reported-trades')).toBeNull())
    await saveReport(longer, 'two-days.csv')
    expect(within(screen.getByTestId('rpt-list')).getAllByRole('row')).toHaveLength(1 + 6)
  })

  it('two accounts are kept apart; filters narrow the list by date and instrument', async () => {
    open()
    await saveReport(ntTradesCsv([...DAY_A, ...DAY_B]), 'a.csv')
    setAccount('Eval B')
    await saveReport(ntTradesCsv([DAY_A[0]], { account: 'SimSynthetic2' }), 'b.csv')
    const view = screen.getByTestId('reported-trades')
    expect(within(view).getByTestId('rpt-count').textContent).toMatch(/^6 reported trades for Eval A/)
    fireEvent.change(screen.getByLabelText('Reported trades account'), { target: { value: 'Eval B' } })
    expect(within(view).getByTestId('rpt-count').textContent).toMatch(/^1 reported trade for Eval B/)
    fireEvent.change(screen.getByLabelText('Reported trades account'), { target: { value: 'Eval A' } })
    fireEvent.change(screen.getByLabelText('Reported trades instrument'), { target: { value: 'NQ' } })
    expect(within(view).getByTestId('rpt-count').textContent).toMatch(/^1 reported trade for Eval A \(filtered\)/)
    fireEvent.change(screen.getByLabelText('Reported trades instrument'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Reported trades from date'), { target: { value: '2026-11-03' } })
    expect(within(view).getByTestId('rpt-count').textContent).toMatch(/^2 reported trades for Eval A \(filtered\)/)
    expect(within(view).getByTestId('rpt-by-instrument').textContent).toMatch(/MES/)
  })

  it('a file whose figures do not add up is shown but cannot be saved', async () => {
    open()
    await choose(ntTradesCsv([{ ...DAY_A[0], profit: 1500 }]), 'bad.csv')
    expect((await screen.findByTestId('import-reported-cannot')).textContent).toMatch(/do not add up/)
    expect(screen.queryByTestId('import-reported-save-btn')).toBeNull()
  })

  it('changing the account name or the time zone after reading closes the card (never saved under what was not shown)', async () => {
    open()
    await choose(A, 'a.csv')
    await screen.findByTestId('import-reported')
    setAccount('Eval C')
    expect(screen.queryByTestId('import-reported')).toBeNull()
    await choose(A, 'a2.csv')
    await screen.findByTestId('import-reported')
    fireEvent.change(screen.getByLabelText('Report time zone'), { target: { value: 'America/Chicago' } })
    expect(screen.queryByTestId('import-reported')).toBeNull()
  })

  it('beside reconstructed trades of the same account and day: "also covered by", and the trade figures are unchanged', async () => {
    render(<TradeReviewLab defaultOpen />)
    setAccount('Eval A')
    await choose(SYNTHETIC_CSV, 'Performance.csv')
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    const panel = () => document.getElementById('lab-panel-overview')
    const tradeFigures = () => (document.querySelector('[data-testid="lab-overview"]') || panel().querySelector('.lab-section')).textContent
    const before = tradeFigures()
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await waitFor(() => expect(fileInput()).toBeTruthy())
    pick(NT_TRADES)
    // a reported trade at the same time as the synthetic Tradovate fill pair (ESH6 3/3/2026 10:20 -> 10:40, New York)
    const same = ntTradesCsv([{ inst: 'ES 03-26', pos: 'Long', qty: 1, ep: '5008', xp: '5015', et: '3/3/2026 10:20:00 AM', xt: '3/3/2026 10:40:00 AM', comm: 258 }])
    await choose(same, 'nt.csv')
    const also = await screen.findByTestId('import-reported-also')
    expect(also.textContent).toMatch(/Also covered by \d+ reconstructed fill pairs? for Eval A from Performance\.csv/)
    expect(also.textContent).toMatch(/never added together/)
    fireEvent.click(saveBtn())
    await waitFor(() => expect(screen.queryByTestId('import-reported')).toBeNull())
    expect(tradeFigures()).toBe(before)
    const view = within(panel()).getByTestId('reported-trades')
    expect(within(view).getByTestId('rpt-also').textContent).toMatch(/reconstructed fill pairs? for Eval A/)
  })
})

describe('kept on this device (reload) and per history', () => {
  const profile = (db) => { const idb = new IDBFactory(); return { mk: (name = db) => () => createAutosave({ idb, dbName: name, channel: null, commit: 'test' }) } }
  async function mount(mk) {
    render(<StrictMode><TradeReviewLab defaultOpen createPersistence={mk} /></StrictMode>)
    await waitFor(() => expect(document.querySelector('.lab-booting')).toBeNull(), { timeout: 10000 })
  }
  it('survives a reload, and another history on the same device does not see it', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
    const p = profile('tcrl-rpt-a')
    await mount(p.mk())
    setAccount('Eval A')
    pick(NT_TRADES)
    await saveReport(A, 'day-a.csv')
    await waitFor(() => expect(document.querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 10000 })
    cleanup()
    await mount(p.mk())
    await waitFor(() => expect(screen.getByTestId('reported-trades').textContent).toMatch(/Eval A/))
    expect(screen.getByTestId('rpt-list').querySelectorAll('tbody tr')).toHaveLength(4)
    cleanup()
    await mount(p.mk('tcrl-rpt-b'))
    expect(screen.queryByTestId('reported-trades')).toBeNull()
  })
})
