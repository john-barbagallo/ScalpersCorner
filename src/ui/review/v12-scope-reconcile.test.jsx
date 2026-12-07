// V1.2 Lab UI: account-period scope, broker-summary reconciliation and session patterns, driven through the real Lab
// (TradeReviewLab) with SYNTHETIC exports (src/test/fixtures/v12Synthetic.js). jsdom has no IndexedDB (no device copy);
// saving / restoring summaries is covered in src/review/v12-perf-intel.test.js.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { PERIOD_A_CSV, PERIOD_B_CSV } from '../../test/fixtures/v12Synthetic.js'
import { summaryFromForm } from './BrokerSummarySection.jsx'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const live = () => document.querySelector('.lab-live')
async function importCsv(text, name) {
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
async function twoPeriods() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 1' } })
  await importCsv(PERIOD_A_CSV, 'earlier.csv')
  await importCsv(PERIOD_B_CSV, 'later.csv')
  // Review V2.1: the scope is one line above the figures; its options open on request
  await waitFor(() => expect(screen.getByTestId('lab-showing')).toBeTruthy())
  fireEvent.click(screen.getByTestId('lab-showing-change'))
  await waitFor(() => expect(screen.getByTestId('lab-scope')).toBeTruthy())
}
const now = () => screen.getByTestId('lab-scope-now').textContent.replace(/\s+/g, ' ')
const overviewHead = () => document.querySelector('#lab-overview .sl-h3').textContent.replace(/\s+/g, ' ')
const tile = (name) => [...document.querySelectorAll('#lab-overview .sl-tile')].find((t) => t.querySelector('.sl-tile__name').textContent === name)

describe('V1.2 — scope bar', () => {
  // Review V2.1 (2026-11-15): opens on ALL SAVED HISTORY, said beside the figures; the latest import is named on the line
  // under it and one tap away (the incident 2026-10-30 rule: a total is never unlabelled)
  it('opens on ALL SAVED HISTORY, labelled beside the figures, the latest import one tap away; separates every scope', async () => {
    await twoPeriods()
    expect(screen.getByRole('radio', { name: 'All saved history' }).checked).toBe(true)
    expect(screen.getByTestId('lab-showing-what').textContent).toBe('All saved history')
    expect(screen.getByTestId('lab-showing-latest').textContent).toMatch(/^Latest import later\.csv · 53 round trips · gross \+\$2,325\.00/)
    fireEvent.click(screen.getByRole('radio', { name: 'All saved history' }))
    expect(now()).toMatch(/All saved history · 71 platform rows · 61 round trips · 4 trading days \(2026-04-14 – 2026-04-22\) · gross \+\$3,725\.00/)
    expect(tile('Gross P&L').querySelector('.sl-tile__v').textContent).toBe('+$3,725.00')

    fireEvent.click(screen.getByRole('radio', { name: 'Latest import' }))
    expect(now()).toMatch(/Latest import: later\.csv · 62 platform rows · 53 round trips · 3 trading days/)
    expect(now()).toMatch(/\+\$2,325\.00/)
    expect(overviewHead()).toMatch(/Latest import: later\.csv · 53 round trips · 3 trading days/)
    expect(tile('Gross P&L').querySelector('.sl-tile__v').textContent).toBe('+$2,325.00')
    expect(screen.getByTestId('lab-scope').textContent).toMatch(/9 more rows of this account are kept in your saved history/)

    fireEvent.click(screen.getByRole('radio', { name: 'Date range' }))
    fireEvent.change(screen.getByLabelText('From trading day'), { target: { value: '2026-04-14' } })
    fireEvent.change(screen.getByLabelText('To trading day'), { target: { value: '2026-04-14' } })
    expect(now()).toMatch(/Trading days 2026-04-14 to 2026-04-14 · 9 platform rows · 8 round trips · 1 trading day/)

    fireEvent.click(screen.getByRole('radio', { name: 'One import' }))
    fireEvent.change(screen.getByLabelText('Import'), { target: { value: screen.getByLabelText('Import').options[0].value } })
    expect(now()).toMatch(/Import: earlier\.csv · 9 platform rows/)
  })

  it('the same scope drives Daily review and Performance; Trade ideas and Backup are unscoped', async () => {
    await twoPeriods()
    fireEvent.click(screen.getByRole('radio', { name: 'Latest import' }))
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
    expect(screen.getByTestId('lab-scope')).toBeTruthy()
    const daily = document.getElementById('lab-panel-daily')
    expect(within(daily).getByTestId('lab-sessions').textContent).toMatch(/3 sessions/)
    expect(daily.textContent).not.toMatch(/2026-04-14/)
    fireEvent.click(screen.getByRole('tab', { name: /^Trade setups/ }))
    expect(screen.queryByTestId('lab-scope')).toBeNull()
  })
})

describe('V1.2 — broker summary check', () => {
  async function addSummary(fields) {
    fireEvent.click(screen.getByRole('button', { name: 'Add a broker summary' }))
    const form = screen.getByTestId('lab-bs-form')
    for (const [label, v] of Object.entries(fields)) fireEvent.change(within(form).getByLabelText(label), { target: { value: v } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save and compare' }))
  }

  it('a typed summary for the later period (rows, gross, fees, net, winning / losing rows) matches with the earlier period still saved', async () => {
    await twoPeriods()
    await addSummary({
      'Summary first trading day': '2026-04-15', 'Summary last trading day': '2026-04-22',
      'Summary trade rows': '62', 'Summary winners': '30', 'Summary losers': '32',
      'Summary gross P&L': '+$2,325.00', 'Summary fees': '440', 'Summary net P&L': '$1,885.00',
    })
    const card = await screen.findByTestId('lab-bs')
    expect(within(card).getByTestId('lab-bs-verdict').textContent).toBe('Matches your broker summary')
    for (const k of ['rows', 'winners', 'losers', 'grossCents', 'netCents']) expect(within(card).getByTestId(`lab-bs-${k}`).textContent, k).toMatch(/Matches/)
    expect(card.textContent).toMatch(/53 round trips/)
    expect(card.textContent).toMatch(/outside these dates \(kept, not part of this check\): 2026-04-14: 9 rows \(earlier\.csv\)/)
    expect(live().textContent).toMatch(/Broker summary added/)
    // the analytics are never blocked; the view's figures are unchanged (Review V2.1: all saved history)
    expect(now()).toMatch(/All saved history · 71 platform rows/)
    // "Show this period" scopes the views to it, and the summary's fees then give a net for exactly that scope
    fireEvent.click(within(card).getByRole('button', { name: 'Show this period' }))
    expect(now()).toMatch(/Trading days 2026-04-15 to 2026-04-22 · 62 platform rows · 53 round trips/)
    expect(tile('Net P&L').querySelector('.sl-tile__v').textContent).toBe('+$1,885.00')
    expect(tile('User-supplied broker fees').textContent).toMatch(/from your broker summary \(2026-04-15 – 2026-04-22\)/)
    // the latest import is exactly the same rows: the same net
    fireEvent.click(screen.getByRole('radio', { name: 'Latest import' }))
    expect(tile('Net P&L').querySelector('.sl-tile__v').textContent).toBe('+$1,885.00')
    // all saved history is NOT covered by the summary: net stays unavailable (never estimated)
    fireEvent.click(screen.getByRole('radio', { name: 'All saved history' }))
    expect(tile('Net P&L').querySelector('.sl-tile__v').textContent).toBe('unknown')
  })

  it('a summary that differs names the difference and does not block anything; removing it asks first', async () => {
    await twoPeriods()
    await addSummary({ 'Summary first trading day': '2026-04-14', 'Summary last trading day': '2026-04-22', 'Summary trade rows': '62', 'Summary gross P&L': '2325' })
    const card = await screen.findByTestId('lab-bs')
    expect(within(card).getByTestId('lab-bs-verdict').textContent).toBe('Does not match your broker summary')
    expect(within(card).getByTestId('lab-bs-rows').textContent).toMatch(/Differs: Lab has 9 more/)
    expect(within(card).getByTestId('lab-bs-grossCents').textContent).toMatch(/Differs: Lab has \$1,400\.00 more/)
    expect(within(card).getByTestId('lab-bs-feesCents').textContent).toMatch(/not typed/)
    expect(card.textContent).toMatch(/9 more rows than the summary/)
    expect(tile('Gross P&L')).toBeTruthy() // analytics still shown
    fireEvent.click(within(card).getByRole('button', { name: 'Remove' }))
    expect(screen.getByTestId('lab-bs')).toBeTruthy() // asked first, nothing removed yet
    fireEvent.click(within(card).getByRole('button', { name: 'Yes, remove' }))
    await waitFor(() => expect(screen.queryByTestId('lab-bs')).toBeNull())
    expect(now()).toMatch(/All saved history · 71 platform rows/) // saved trades unchanged
  })

  it('form errors are explained; no figure is required except the account and dates', async () => {
    await twoPeriods()
    fireEvent.click(screen.getByRole('button', { name: 'Add a broker summary' }))
    const form = screen.getByTestId('lab-bs-form')
    fireEvent.change(within(form).getByLabelText('Summary trade rows'), { target: { value: '5.5' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save and compare' }))
    expect(within(form).getByRole('alert').textContent).toMatch(/Trade rows: type a whole number/)
    expect(within(form).getByLabelText('Summary trade rows').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(within(form).getByLabelText('Summary trade rows'))
  })
})

describe('summaryFromForm', () => {
  const base = { account: 'A', from: '2026-04-15', to: '2026-04-22', rows: '', winners: '', losers: '', gross: '', fees: '', net: '', note: '' }
  it('empty figures stay null (never 0)', () => {
    const r = summaryFromForm(base, 'bs-000000000001', '2026-04-23T00:00:00.000Z')
    expect(r.summary).toMatchObject({ rows: null, grossCents: null, feesCents: null, netCents: null, winners: null, losers: null })
  })
  it('Tradovate money formats are read: +$2,325.00, $(12.50) as a loss, plain numbers', () => {
    const r = summaryFromForm({ ...base, gross: '+$2,325.00', net: '$(12.50)', fees: '440' }, 'bs-000000000001', null)
    expect(r.summary).toMatchObject({ grossCents: 232500, netCents: -1250, feesCents: 44000 })
  })
  it('refuses negative fees, reversed dates and a missing account', () => {
    expect(summaryFromForm({ ...base, fees: '-4' }, 'bs-000000000001', null).error).toMatch(/Fees: type them as a positive amount/)
    expect(summaryFromForm({ ...base, from: '2026-04-23' }, 'bs-000000000001', null).error).toMatch(/after the last/)
    expect(summaryFromForm({ ...base, account: '' }, 'bs-000000000001', null).error).toMatch(/account/)
  })
})
