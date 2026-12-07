// One coherent import experience across the four saveable formats (docs/cockpit2/IMPORT_DESTINATIONS.md): each format's
// destination and evidence kind is said BEFORE saving, where to find it AFTER saving, and when several report types
// cover the same account and dates the relationship is named ("also covered by …") — never added together.
// SYNTHETIC files only (invented accounts, prices and figures).
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { ntTradesCsv, DAY_A } from '../../test/fixtures/ntTradesSynthetic.js'
import { ntSummaryCsv } from '../../test/fixtures/ntSummarySynthetic.js'

let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); globalThis.IS_REACT_ACT_ENVIRONMENT = true })
vi.setConfig({ testTimeout: 30000 })

const live = () => document.querySelector('.lab-live')
const fileInput = () => document.querySelector('#lab-import input[type="file"]')
async function choose(text, name) {
  const before = live().textContent
  fireEvent.change(fileInput(), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const pick = (id) => fireEvent.change(screen.getByLabelText('Platform and export'), { target: { value: id } })
const setAccount = (v) => fireEvent.change(screen.getByLabelText('Account label'), { target: { value: v } })
const destination = () => screen.getByTestId('import-destination').textContent

// NinjaTrader Executions on 2026-11-02, the day the Trades fixture DAY_A and the summary below describe
const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const R = (action, qty, price, time, id, pos) => `MES 12-26,${action},${qty},${price},${time},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
const EXEC = [HEAD,
  R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'x1', '1 L'), R('Buy', 2, 6001, '11/2/2026 10:01:00 AM', 'x2', '3 L'),
  R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'x3', '2 L'), R('Sell', 2, 6004, '11/2/2026 10:05:30 AM', 'x4', '-'),
  R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'x5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'x6', '-'),
].join('\n') + '\n'
const SUMMARY = ntSummaryCsv({ sd: '11/2/2026', st: '9:30 AM', ed: '11/2/2026', et: '4:00 PM' })

describe('each format says where it goes, before saving', () => {
  it('Tradovate, NT Executions, NT Trades: "Saved as …" for the account; TopstepX: preview only, and why', () => {
    render(<TradeReviewLab defaultOpen />)
    setAccount('Eval A')
    expect(destination()).toMatch(/^Destination: Saved as reconstructed trades \(flat-to-flat round trips rebuilt from the file's fill pairs\) in Eval A\./)
    pick('ninjatrader-executions-v1')
    expect(destination()).toMatch(/Saved as reconstructed trades \(flat-to-flat round trips rebuilt from the fills, each fill with its identity provenance\) in Eval A\. Not sent to the Journal\./)
    expect(screen.getByTestId('import-summary-hint').textContent).toMatch(/Performance Summary file is recognised from its contents.*it can be saved as an account performance summary/)
    pick('ninjatrader-trades-v1')
    expect(destination()).toMatch(/Saved as reported trades \(NinjaTrader's own matched trades, a separate record\) in Eval A — never added to your reconstructed trades\./)
    pick('topstepx-trades-v1')
    expect(destination()).toMatch(/Preview only — nothing is saved: whether TopstepX keeps a trade's Id in a later export, and what its Fees column includes, are not confirmed/)
    // no permanent "preview only" wording for the three saveable NinjaTrader formats
    const options = [...screen.getByLabelText('Platform and export').querySelectorAll('option')].map((o) => o.textContent)
    for (const o of options.filter((x) => /NinjaTrader/.test(x))) expect(o).not.toMatch(/preview/i)
    expect(options.find((x) => /TopstepX/.test(x))).toMatch(/preview only/)
  })
  it('the supported-platforms directory: no NinjaTrader format is marked preview only', () => {
    render(<TradeReviewLab defaultOpen />)
    const nt = within(screen.getByTestId('platform-directory')).getByRole('region', { name: 'NinjaTrader Desktop' })
    expect(nt.textContent).not.toMatch(/Preview only/)
    expect(nt.textContent).toMatch(/Saved as reported trades/)
    expect(nt.textContent).toMatch(/Saved as an account summary/)
  })
})

describe('three report types for the same account and day: named, never added together', () => {
  it('Trades report, then Summary, then NT Executions: each preview names the others; Review names them; totals stay apart', async () => {
    render(<TradeReviewLab defaultOpen />)
    setAccount('Eval A')
    // 1. the Trades report: destination line in the card; after saving, where to find it
    pick('ninjatrader-trades-v1')
    await choose(ntTradesCsv(DAY_A), 'trades-renamed.csv')
    const card = await screen.findByTestId('import-reported')
    expect(within(card).getByTestId('import-destination').textContent).toMatch(/Saved as reported trades .* in Eval A/)
    fireEvent.click(screen.getByTestId('import-reported-save-btn'))
    await waitFor(() => expect(live().textContent).toMatch(/saved as Eval A's reported trades .* Find them in Review › Overview › Reported trades\./))
    // 2. the Summary (recognised from its contents whatever is chosen): destination + "also covered by" the Trades report
    await choose(SUMMARY, 'export (2).csv')
    const sum = await screen.findByTestId('import-summary')
    expect(within(sum).getByTestId('import-destination').textContent).toMatch(/Saved as an account performance summary .* in Eval A — never counted as trades\./)
    // 11/2/2026 reads both ways: the trader says how dates are written (never guessed) — then the relation can be checked
    expect(within(sum).queryByTestId('import-summary-also')).toBeNull()
    fireEvent.click(within(sum).getByLabelText(/Month first/))
    expect(within(sum).getByTestId('import-summary-also').textContent).toMatch(/Also covered by 1 saved NinjaTrader Trades report \(trades-renamed\.csv\) — under Reported trades\. .*never added together\./)
    fireEvent.click(screen.getByTestId('import-summary-save-btn'))
    await waitFor(() => expect(live().textContent).toMatch(/saved as Eval A's performance summary .* Find it in Review › Overview › Account performance\./))
    // 3. NT Executions for the same account and day: saved as reconstructed trades; the result names both others
    pick('ninjatrader-executions-v1')
    await choose(EXEC, 'whatever-name.csv')
    const pv = await screen.findByTestId('import-exec-preview') // checked before saving: the preview names the others too
    expect(within(pv).getByTestId('import-exec-destination').textContent).toMatch(/Saved as reconstructed trades .* in Eval A/)
    expect(within(pv).getByTestId('import-exec-also').textContent).toMatch(/Also covered for Eval A by 1 saved NinjaTrader Trades report \(trades-renamed\.csv\)/)
    fireEvent.click(within(pv).getByTestId('import-exec-save'))
    const where = await screen.findByTestId('import-where')
    expect(where.textContent).toMatch(/Saved as reconstructed trades with identity provenance in Eval A\. Find them in Review: Overview, Performance and Daily review/)
    const also = screen.getByTestId('import-also')
    expect(also.textContent).toMatch(/Also covered for Eval A by 1 saved NinjaTrader Trades report \(trades-renamed\.csv\) — under Reported trades and 1 saved Performance summary \(11\/2\/2026 9:30 AM → 11\/2\/2026 4:00 PM\) — under Account performance\./)
    // Review › Overview: each section names the others
    const overview = document.getElementById('lab-panel-overview')
    expect(within(overview).getByTestId('lab-also-covered').textContent).toMatch(/Eval A: your reconstructed trades here are also covered by .*The figures above count reconstructed trades only\./)
    expect(within(overview).getByTestId('aps-also').textContent).toMatch(/Also covered by \d+ reconstructed fill pairs? for Eval A from whatever-name\.csv and 1 saved NinjaTrader Trades report/)
    expect(within(overview).getByTestId('rpt-also').textContent).toMatch(/Also covered by \d+ reconstructed fill pairs? for Eval A .* and 1 saved Performance summary/)
  })
})
