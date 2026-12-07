// S8 — the S5 historical chart reached from an S7 idea: each attempt's Details opens its own read-only Trade detail,
// where a candle file of the EXACT contract draws the chart (another contract: Unavailable). Opening it, loading
// candles and closing it change nothing in the grouping, the idea figures or the Session Check count. SYNTHETIC
// trades (s7Cases) and SYNTHETIC candles (candles.js syntheticSeries); no network, no browser storage.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { s7Csv, ACCOUNT } from '../../test/fixtures/review/s7Cases.js'
import { importText } from '../../test/fixtures/review/fixtures.js'
import { emptyState } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { syntheticSeries, planCandleRequests } from '../../review/candles.js'
import { buildCandlePack } from '../../review/candlePack.js'

let fetchSpy, setItemSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(setItemSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const lab = deriveLab(importText(emptyState(), s7Csv(), { fileName: 's7.csv', accountLabel: ACCOUNT }).state)
// SYNTHETIC candles over the ESZ6 trade windows (the idea's contract), labelled with the given contract
const packAs = (contract) => buildCandlePack(planCandleRequests(lab.trips).requests
  .filter((r) => r.contract === 'ESZ6')
  .map((r, i) => syntheticSeries({ contract, fromMs: r.from, toMs: r.to, startPrice: 5000, seed: 3 + i })), { createdAt: '2026-10-22T00:00:00.000Z' })
const live = () => document.querySelector('.lab-live')
const card = (id) => document.getElementById(`lab-idea-${id}`)
const ideaIds = () => [...document.querySelectorAll('.lab-idea')].map((c) => c.id.replace('lab-idea-', ''))
const load = (dlg, text, name) => fireEvent.change(within(dlg).getByLabelText('Load candle file'), { target: { files: [new File([text], name, { type: 'application/json' })] } })

async function openIdea() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: ACCOUNT } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([s7Csv()], 's7.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview')) // the first import has landed on Overview
  fireEvent.click(screen.getByRole('tab', { name: /^Trade setups/ }))
  fireEvent.click(within(document.querySelectorAll('.lab-sugg')[0]).getByRole('button', { name: 'Same setup' }))
  return card('I1')
}
const snapshot = () => ({ ids: ideaIds(), card: card('I1').querySelector('.lab-idea__sum').textContent, attempts: card('I1').querySelectorAll('tbody tr').length })

describe('S8: an idea attempt opens its Trade detail with the historical chart', () => {
  it('each attempt has Details; the summary says where the chart is and which contract it needs', async () => {
    const c = await openIdea()
    for (const n of [1, 2, 3, 4]) expect(within(c).getByRole('button', { name: `Details: attempt ${n} of I1` })).toBeTruthy()
    expect(within(c).getByRole('list', { name: 'Summary of I1' }).textContent).toMatch(/Chart: open an attempt's Details and load a candle file of ESZ6 there/)
  })

  it('Details opens that attempt; exact-contract candles draw it, another contract is Unavailable; closing returns focus and changes no grouping', async () => {
    const c = await openIdea()
    const before = snapshot()
    expect(before.card).toMatch(/Session Check: 4 trades \(each attempt counts\)/)
    const btn = within(c).getByRole('button', { name: 'Details: attempt 2 of I1' })
    btn.focus()
    fireEvent.click(btn)
    const dlg = screen.getByRole('dialog')
    const trip2 = lab.trips.filter((t) => t.symbol === 'ESZ6').sort((a, b) => a.entryMs - b.entryMs)[1]
    expect(within(dlg).getByRole('heading', { level: 3 }).textContent).toMatch(/ESZ6/)
    expect(dlg.textContent).toMatch(/Unavailable: no candle file is loaded/)
    // another contract's candles are never substituted
    load(dlg, packAs('ESH7'), 'other-month.json')
    await waitFor(() => expect(dlg.textContent).toMatch(/Candle file: other-month\.json/), { timeout: 5000 })
    expect(dlg.querySelector('figure.tc:not(.tc--off)')).toBeNull()
    expect(dlg.textContent).toMatch(/Unavailable/)
    // the exact contract draws the chart, labelled synthetic
    load(dlg, packAs('ESZ6'), 'exact.json')
    await waitFor(() => expect(dlg.querySelector('figure.tc:not(.tc--off)')).toBeTruthy(), { timeout: 5000 })
    const fig = dlg.querySelector('figure.tc')
    expect(fig.textContent).toMatch(/ESZ6 · 1-minute/)
    expect(fig.textContent).toMatch(/SYNTHETIC prices/)
    const drawn = fig.querySelectorAll('path.tc__fill').length
    expect(drawn).toBeGreaterThan(0)
    expect(fig.querySelectorAll('.tc__table tbody tr').length).toBe(drawn) // every fill drawn is listed
    // the chart is attempt 2's own trade: its entry fill time (ET, to the second) is in the chart's fills table
    const entryEt = new Date(trip2.entryMs).toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour12: false })
    expect(fig.querySelector('.tc__table tbody').textContent).toContain(entryEt)
    fireEvent.keyDown(dlg, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(btn)
    expect(snapshot()).toEqual(before)
    // the loaded file stays in memory for the session: the next attempt's chart draws without a reload
    fireEvent.click(within(c).getByRole('button', { name: 'Details: attempt 3 of I1' }))
    await waitFor(() => expect(screen.getByRole('dialog').querySelector('figure.tc:not(.tc--off)')).toBeTruthy(), { timeout: 5000 })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(snapshot()).toEqual(before)
  })
})
