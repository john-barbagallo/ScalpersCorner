// V1.2 release gate (2026-10-31): full trading-history backup -> clear -> restore -> broker-summary reconciliation,
// through the real Lab with SYNTHETIC exports. Every scope and every typed reference figure must come back exactly; the
// smaller "Export / Save review" file says it does not carry broker summaries, and loading one keeps them.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { PERIOD_A_CSV, PERIOD_B_CSV } from '../../test/fixtures/v12Synthetic.js'

let saved
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  saved = null
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (blob) => { saved = blob; return 'blob:x' }, revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const live = () => document.querySelector('.lab-live')
const liveNode = () => live().firstElementChild
const blobText = (b) => new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(b) })
const view = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const historyPanel = () => document.getElementById('lab-history')
const norm = (t) => t.replace(/\s+/g, ' ').trim()
const now = () => norm(screen.getByTestId('lab-scope-now').textContent)
const tile = (name) => [...document.querySelectorAll('#lab-overview .sl-tile')].find((t) => t.querySelector('.sl-tile__name').textContent === name)
const tileV = (name) => tile(name).querySelector('.sl-tile__v').textContent

async function importCsv(text, name) {
  const before = liveNode()
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(liveNode()).not.toBe(before))
}
async function addSummary(fields) {
  fireEvent.click(screen.getByRole('button', { name: 'Add a broker summary' }))
  const form = screen.getByTestId('lab-bs-form')
  for (const [label, v] of Object.entries(fields)) fireEvent.change(within(form).getByLabelText(label), { target: { value: v } })
  const before = liveNode()
  fireEvent.click(within(form).getByRole('button', { name: 'Save and compare' }))
  await waitFor(() => expect(liveNode()).not.toBe(before))
}
async function download(button) {
  saved = null
  fireEvent.click(button)
  await waitFor(() => expect(saved).toBeTruthy())
  return blobText(saved)
}

// everything the trader can read about the summaries and every scope, as text
function snapshot() {
  view('Overview')
  const cards = screen.getAllByTestId('lab-bs').map((c) => norm(c.textContent))
  const out = { cards }
  for (const kind of ['Latest import', 'All saved history']) {
    fireEvent.click(screen.getByRole('radio', { name: kind }))
    out[kind] = { now: now(), gross: tileV('Gross P&L'), net: tileV('Net P&L') }
  }
  fireEvent.click(within(screen.getAllByTestId('lab-bs')[0]).getByRole('button', { name: 'Show this period' }))
  out.period = { now: now(), gross: tileV('Gross P&L'), net: tileV('Net P&L'), fees: norm(tile('User-supplied broker fees').textContent) }
  fireEvent.click(screen.getByRole('radio', { name: 'Latest import' }))
  return out
}

const MATCHING = {
  'Summary first trading day': '2026-04-15', 'Summary last trading day': '2026-04-22',
  'Summary trade rows': '62', 'Summary winners': '30', 'Summary losers': '32',
  'Summary gross P&L': '+$2,325.00', 'Summary fees': '440', 'Summary net P&L': '$1,885.00', 'Summary note': 'synthetic period B',
}
const PARTIAL = { 'Summary first trading day': '2026-04-14', 'Summary last trading day': '2026-04-22', 'Summary trade rows': '62', 'Summary gross P&L': '2325' }

describe('V1.2 release gate — backup, restore, reconcile', () => {
  it('a trading history backup restores every broker summary and every scope exactly; the review file omits summaries and says so', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 1' } })
    await importCsv(PERIOD_A_CSV, 'earlier.csv')
    await importCsv(PERIOD_B_CSV, 'later.csv')
    fireEvent.click(await waitFor(() => screen.getByTestId('lab-showing-change'))) // Review V2.1: the options open on request
    await waitFor(() => expect(screen.getByTestId('lab-scope')).toBeTruthy())
    await addSummary(MATCHING)
    await addSummary(PARTIAL)
    expect(screen.getAllByTestId('lab-bs-verdict').map((v) => v.textContent)).toEqual(['Matches your broker summary', 'Does not match your broker summary'])
    const before = snapshot()
    expect(before['Latest import']).toMatchObject({ gross: '+$2,325.00', net: '+$1,885.00' })
    expect(before['All saved history']).toMatchObject({ gross: '+$3,725.00', net: 'unknown' })
    expect(before.period.net).toBe('+$1,885.00')

    // the smaller review file: says, before and after the download, that it does not carry the summaries
    view('Backup & restore')
    expect(screen.getByTestId('lab-pkg-no-summaries').textContent).toMatch(/Not in this file: your 2 broker summaries\. They are kept in the trading history file/)
    const pkgText = await download(screen.getByRole('button', { name: 'Export / Save review' }))
    expect(pkgText).not.toMatch(/brokerSummar|bs-[0-9a-f]{12}/)
    expect(live().textContent).toMatch(/Your broker summaries are not in this file; they stay in the trading history\./)

    // the full backup carries them, figure for figure (integer cents, untyped figures null, the note)
    const r1 = await download(within(historyPanel()).getByRole('button', { name: 'Save trading history' }))
    const typed = JSON.parse(r1).payload.brokerSummaries
    expect(typed.map(({ id, enteredAt, ...x }) => x)).toEqual([
      { account: 'Sim Eval 1', from: '2026-04-15', to: '2026-04-22', rows: 62, grossCents: 232500, feesCents: 44000, netCents: 188500, winners: 30, losers: 32, note: 'synthetic period B' },
      { account: 'Sim Eval 1', from: '2026-04-14', to: '2026-04-22', rows: 62, grossCents: 232500, feesCents: null, netCents: null, winners: null, losers: null, note: '' },
    ])

    // as after a reload on another device: empty Lab, restore the file alone (no CSV)
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear everything' }))
    await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeNull())
    fireEvent.change(within(historyPanel()).getByLabelText('Trading history file'), { target: { files: [new File([r1], 'trading-history-r1.json', { type: 'application/json' })] } })
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored: revision 1/))
    await waitFor(() => expect(screen.getByTestId('lab-scope')).toBeTruthy())
    expect(screen.getByRole('radio', { name: 'Latest import' }).checked).toBe(true) // opens on the latest import again
    expect(snapshot()).toEqual(before) // same verdicts, same per-figure checks, same figures in every scope

    // saving the restored history writes the same summaries back
    view('Backup & restore')
    const r2 = await download(within(historyPanel()).getByRole('button', { name: 'Save trading history' }))
    expect(JSON.parse(r2).payload.brokerSummaries).toEqual(typed)

    // loading the smaller review file replaces ideas / notes / typed fees only: the summaries stay
    fireEvent.change(screen.getAllByLabelText('Saved review file').at(-1), { target: { files: [new File([pkgText], 'review.json', { type: 'application/json' })] } })
    const replace = screen.queryByRole('button', { name: 'Replace' })
    if (replace) fireEvent.click(replace)
    await waitFor(() => expect(live().textContent).toMatch(/Saved review loaded/))
    expect(snapshot()).toEqual(before)
  }, 60_000)

  it('with no summaries the review section still says where summaries are kept', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 1' } })
    await importCsv(PERIOD_B_CSV, 'later.csv')
    view('Backup & restore')
    expect(screen.getByTestId('lab-pkg-no-summaries').textContent).toMatch(/Broker summaries are not in this file: they are kept in the trading history file/)
  })
})
