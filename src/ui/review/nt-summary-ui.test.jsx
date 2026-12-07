// A NinjaTrader Performance SUMMARY selected in the Lab's import: named for what it is, never imported AS TRADES, and —
// owner direction 2026-09-24 — kept on request as an ACCOUNT PERFORMANCE SUMMARY (aggregate evidence) for the account the
// trader chose. SYNTHETIC files only (invented figures).
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import TradeReviewLab from './TradeReviewLab.jsx'
import { createAutosave } from '../../review/autosave.js'
import { ntSummaryCsv, ntSummaryCsvB } from '../../test/fixtures/ntSummarySynthetic.js'
import { SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'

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
function open() {
  render(<TradeReviewLab defaultOpen />)
  setAccount('Eval A')
}
const day = (d, o = {}) => ntSummaryCsv({ sd: `9/${d}/2026`, ed: `9/${d}/2026`, ...o })
const saveBtn = () => screen.getByTestId('import-summary-save-btn')
async function saveSummary(text, name) {
  await choose(text, name)
  await screen.findByTestId('import-summary')
  fireEvent.click(saveBtn())
  await waitFor(() => expect(screen.queryByTestId('import-summary')).toBeNull())
}

describe('NinjaTrader Performance summary in the import', () => {
  for (const [label, id] of [['Tradovate (the default)', null], ['NinjaTrader — Executions', 'ninjatrader-executions-v1'], ['NinjaTrader — Trades', 'ninjatrader-trades-v1']]) {
    it(`chosen platform ${label}: named as a summary, no trades imported, offered as a performance summary`, async () => {
      open()
      if (id) pick(id)
      await choose(day(23), 'summary.csv')
      const card = await screen.findByTestId('import-summary')
      expect(within(card).getByRole('heading', { name: 'NinjaTrader Performance summary' })).toBeTruthy()
      expect(card.textContent).toMatch(/is a Performance summary: totals for a period, with no individual trades/)
      expect(card.textContent).toMatch(/never counted as trades\. Nothing has been saved yet\./)
      expect(within(card).getByTestId('import-summary-account').textContent).toBe('Eval A')
      expect(within(card).getByRole('button', { name: "Save as Eval A's performance summary" }).disabled).toBe(false)
      // never worded as a broken or malformed file
      expect(document.body.textContent).not.toMatch(/missing|malformed|not a supported report|rows that do not fit/i)
      expect(document.querySelector('.lab-problems')).toBeNull()
      // nothing imported: no tabs, no trade preview, nothing saved yet
      expect(screen.queryByRole('tablist')).toBeNull()
      expect(screen.queryByTestId('import-preview')).toBeNull()
      expect(screen.queryByTestId('account-performance')).toBeNull()
      expect(document.activeElement.id).toBe('imp-summary-h')
    })
  }

  it('the totals are labelled as the file states them, with its own unclear fee arithmetic; nothing is subtracted', async () => {
    open()
    await choose(day(23), 'summary.csv')
    const totals = await screen.findByTestId('import-summary-totals')
    expect(totals.textContent).toMatch(/Trades5 \(3 winning, 2 losing, 0 even\)/)
    expect(totals.textContent).toMatch(/Commission listed\$6\.20/)
    expect(totals.textContent).toMatch(/Total net profit, as stated\+?\$50\.00/)
    expect(screen.getByTestId('import-summary-fees').textContent).toMatch(/does not say whether fees are included/)
    // the exports for individual trades are still explained
    expect(screen.getByTestId('import-summary').textContent).toMatch(/Executions \(preferred\)/)
  })

  it('Close returns to the form; a Tradovate Performance CSV then imports as before', async () => {
    open()
    await choose(day(23), 'summary.csv')
    fireEvent.click(within(await screen.findByTestId('import-summary')).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('import-summary')).toBeNull()
    await choose(SYNTHETIC_CSV, 'Performance.csv')
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
  })
})

describe('saving a summary as account performance', () => {
  it('saves for the chosen account, shows it under Account performance, and imports no trades', async () => {
    open()
    await saveSummary(day(23), 'report-a.csv')
    expect(live().textContent).toMatch(/report-a\.csv saved as Eval A's performance summary \(9\/23\/2026 9:31 AM → 9\/23\/2026 11:05 AM\)\. It is kept beside your trades, not counted as trades\./)
    const sec = screen.getByTestId('account-performance')
    expect(within(sec).getByRole('heading', { name: 'Eval A' })).toBeTruthy()
    expect(sec.textContent).toMatch(/They are not trades/)
    expect(sec.textContent).toMatch(/Total net profit, as reported\+?\$50\.00/)
    expect(sec.textContent).toMatch(/subtracts nothing/)
    // still no trades: the Lab did not open its tabs
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('the identical file again: already saved, nothing new', async () => {
    open()
    await saveSummary(day(23), 'report-a.csv')
    await choose(day(23), 'report-a (1).csv')
    expect((await screen.findByTestId('import-summary-dup')).textContent).toMatch(/Already saved: report-a\.csv/)
    expect(saveBtn().disabled).toBe(true)
    expect(screen.getAllByTestId('aps-report')).toHaveLength(1)
  })

  it('an overlapping or conflicting period is held for reconciliation, never added; removing the old one lets it in', async () => {
    open()
    await saveSummary(ntSummaryCsv({ sd: '9/22/2026', st: '9:30 AM', ed: '9/23/2026', et: '4:00 PM' }), 'two-days.csv')
    await choose(day(23, { net: '$80.00', gp: '$150.00' }), 'one-day.csv')
    expect((await screen.findByTestId('import-summary-dup')).textContent).toMatch(/overlaps a report already saved for Eval A.*never added together/)
    expect(saveBtn().disabled).toBe(true)
    fireEvent.click(within(screen.getByTestId('import-summary')).getByRole('button', { name: 'Close' }))
    // reconcile: remove the earlier report (in-page confirmation, no browser dialog), then save
    fireEvent.click(screen.getByTestId('aps-remove'))
    fireEvent.click(screen.getByTestId('aps-remove-yes'))
    await waitFor(() => expect(screen.queryByTestId('account-performance')).toBeNull())
    await saveSummary(day(23, { net: '$80.00', gp: '$150.00' }), 'one-day.csv')
    expect(screen.getAllByTestId('aps-report')).toHaveLength(1)
  })

  it('same day, two accounts: each kept, compared side by side, never added together', async () => {
    open()
    await saveSummary(day(23), 'report-a.csv')
    setAccount('Eval B')
    await saveSummary(ntSummaryCsvB({ sd: '9/23/2026', ed: '9/23/2026', net: '$80.00', gp: '$150.00' }), 'report-b.csv')
    const cmp = screen.getByTestId('aps-compare')
    expect(cmp.textContent).toMatch(/Accounts are never added together/)
    expect(within(cmp).getAllByRole('row')).toHaveLength(3)
    expect(cmp.textContent).toMatch(/Eval A.*\+\$50\.00/)
    expect(cmp.textContent).toMatch(/Eval B.*\+\$80\.00/)
    expect(cmp.textContent).not.toMatch(/\$130\.00/)
  })

  it('the same file cannot be saved under a second account', async () => {
    open()
    await saveSummary(day(23), 'report-a.csv')
    setAccount('Eval B')
    await choose(day(23), 'report-a.csv')
    expect((await screen.findByTestId('import-summary-dup')).textContent).toMatch(/already saved as Eval A's report/)
    expect(saveBtn().disabled).toBe(true)
  })

  it('ambiguous dates: the trader says how they are written before saving', async () => {
    open()
    await choose(ntSummaryCsv({ sd: '3/4/2026', ed: '3/4/2026' }), 'ambiguous.csv')
    expect(screen.getByTestId('import-summary-order')).toBeTruthy()
    expect(saveBtn().disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/Day first/))
    expect(saveBtn().disabled).toBe(false)
    fireEvent.click(saveBtn())
    await waitFor(() => expect(screen.getByTestId('account-performance').textContent).toMatch(/2026-04-03 09:31–11:05|3\/4\/2026 9:31 AM/))
  })

  it('a report whose counts do not add up is shown but cannot be saved', async () => {
    open()
    await choose(day(23, { w: '4' }), 'bad.csv')
    expect((await screen.findByTestId('import-summary-cannot')).textContent).toMatch(/cannot be kept as a performance summary: its trade counts do not add up/)
    expect(screen.queryByTestId('import-summary-save-btn')).toBeNull()
  })

  it('changing the account name after reading the report closes it: it is never saved under a name not shown (review L4)', async () => {
    open()
    await choose(day(23), 'report-a.csv')
    expect(screen.getByTestId('import-summary-account').textContent).toBe('Eval A')
    setAccount('Eval B')
    expect(screen.queryByTestId('import-summary')).toBeNull()
    expect(screen.queryByTestId('account-performance')).toBeNull()
  })

  it('no account name: the file cannot even be chosen', () => {
    render(<TradeReviewLab defaultOpen />)
    setAccount('')
    expect(fileInput().disabled).toBe(true)
  })

  it('beside imported trades: the trade figures are exactly the same before and after; the summary shows in the Overview', async () => {
    open()
    await choose(SYNTHETIC_CSV, 'Performance.csv')
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    const panel = () => document.getElementById('lab-panel-overview')
    const tradeFigures = () => (document.querySelector('[data-testid="lab-overview"]') || panel().querySelector('.lab-section')).textContent
    const before = tradeFigures()
    // open the importer from the daily bar
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await waitFor(() => expect(fileInput()).toBeTruthy())
    await saveSummary(day(23), 'report-a.csv')
    expect(tradeFigures()).toBe(before)
    expect(within(panel()).getByTestId('account-performance')).toBeTruthy()
  })
})

describe('kept on this device (reload) and per history', () => {
  const profile = (db) => { const idb = new IDBFactory(); return { idb, mk: (name = db) => () => createAutosave({ idb, dbName: name, channel: null, commit: 'test' }) } }
  async function mount(mk) {
    render(<StrictMode><TradeReviewLab defaultOpen createPersistence={mk} /></StrictMode>)
    await waitFor(() => expect(document.querySelector('.lab-booting')).toBeNull(), { timeout: 10000 })
  }
  it('survives a reload, and another history (evaluation) on the same device does not see it', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
    const p = profile('tcrl-eval-a')
    await mount(p.mk())
    setAccount('Eval A')
    await saveSummary(day(23), 'report-a.csv')
    await waitFor(() => expect(document.querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 10000 })
    cleanup()
    await mount(p.mk())
    await waitFor(() => expect(screen.getByTestId('account-performance').textContent).toMatch(/Eval A/))
    expect(screen.queryByRole('tablist')).toBeNull()
    cleanup()
    await mount(p.mk('tcrl-eval-b'))
    expect(screen.queryByTestId('account-performance')).toBeNull()
  })
})
