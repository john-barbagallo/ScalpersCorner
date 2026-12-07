// 2026-11-14 import-destination gate (blind tester: typed "Sim Eval 1", saw "Importing into Sim Eval 3", the file went to
// Sim Eval 3). The "Account name" field is a LABEL for the CSV's trades; the destination is always the account history
// shown in the Review (only the current one takes imports, re-checked just before the import). These tests pin that
// semantics end to end with two evaluations whose names are alike, and the new statement / warning in the importer.
// SYNTHETIC data only (fixtures), browser-local histories in fake-indexeddb.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { BODY, toCsv } from './fixtures/review/fixtures.js'
import TradeReviewLab from '../ui/review/TradeReviewLab.jsx'
import { go as goNav, goTool } from './nav.js'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))
const { default: App } = await import('../App.jsx')
const auth = () => ({ user: { uid: 'synthetic-owner', email: 'synthetic-owner@test' }, projectId: 'test', signOut: () => {} })
vi.setConfig({ testTimeout: 90000 })

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false // IndexedDB callbacks update the UI outside act; the tests wait for the DOM
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const lab = () => document.getElementById('view-panel-lab')
const accts = () => document.querySelector('.ah-panel')
const csvFile = (text, name) => new File([text], name, { type: 'text/csv' })
const DAY1 = toCsv(BODY.filter((r) => !/03\/(09|10)\/2026/.test(r)))
const DAY2 = toCsv(BODY.filter((r) => /03\/(09|10)\/2026/.test(r)))
const fileInput = () => within(lab()).getByLabelText('Performance CSV file')
const label = (v) => fireEvent.change(within(lab()).getByLabelText('Account label'), { target: { value: v } })
const savedInLab = () => waitFor(() => expect(lab().querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 15000 })
const shown = () => lab().querySelector('.lab-acct').textContent

// Review V2.1: with a history, the importer opens from the Import CSV button (closed, it is hidden)
const openImporter = () => { const a = document.querySelector('.lab-add'); if (a && a.hidden) fireEvent.click(document.getElementById('lab-importbar-btn')) }

describe('the importer states WHERE the trades go and WHAT the account name is (TradeReviewLab)', () => {
  const history = { id: 'h-3', label: 'Sim Eval 3', typeLabel: 'TPT Evaluation', status: 'active', brokerLinked: false, activeLabel: 'Sim Eval 3', others: [{ label: 'Sim Eval 1', status: 'archived' }, { label: 'Sim Eval 11', status: 'archived' }] }
  it('before any file: the destination history and the label are both stated; the label never routes', () => {
    render(<TradeReviewLab defaultOpen history={history} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 3 – Tradovate' } })
    const how = screen.getByTestId('lab-dest-how').textContent
    expect(how).toMatch(/Saved into the account history Sim Eval 3 \(current\) — the one open in the Review\./)
    expect(how).toMatch(/Trades labelled “Sim Eval 3 – Tradovate”: the account name is a label only, it does not choose where they are saved\./)
    expect(screen.queryByTestId('lab-dest-clash')).toBe(null)
    expect(screen.getByRole('checkbox', { name: /This CSV is from Sim Eval 3's trading account/ })).toBeTruthy()
  })
  it('a label that is ANOTHER history\'s name (case/spacing ignored) is flagged and needs its own explicit confirmation; alike names are not', () => {
    render(<TradeReviewLab defaultOpen history={history} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: '  sim  eval 1 ' } })
    const clash = screen.getByTestId('lab-dest-clash').textContent
    expect(clash).toMatch(/“sim  eval 1” is also the name of your archived account history Sim Eval 1\./)
    expect(clash).toMatch(/This file would still be saved into Sim Eval 3, not into Sim Eval 1\. If it is Sim Eval 1's file, do not import it here/)
    const box = screen.getByRole('checkbox', { name: /Import into Sim Eval 3 anyway, labelled “sim eval 1”/ })
    expect(box.getAttribute('aria-describedby')).toBe('lab-dest-clash')
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(true)
    fireEvent.click(box)
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(false)
    // changing the label is a new statement: the confirmation is asked again
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 1A' } })
    expect(screen.queryByTestId('lab-dest-clash')).toBe(null) // alike, not the same: no clash
    expect(screen.getByRole('checkbox', { name: /This CSV is from Sim Eval 3's trading account/ }).checked).toBe(false)
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(true)
    // the history's own name is never a clash
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 3' } })
    expect(screen.queryByTestId('lab-dest-clash')).toBe(null)
  })
  it('a clash that appears WITHOUT the label changing (another history renamed) un-ticks the confirmation it replaces', () => {
    const { rerender } = render(<TradeReviewLab defaultOpen history={{ ...history, others: [] }} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 2' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /This CSV is from Sim Eval 3's trading account/ }))
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(false)
    rerender(<TradeReviewLab defaultOpen history={{ ...history, others: [{ label: 'Sim Eval 2', status: 'archived' }] }} />)
    expect(screen.getByTestId('lab-dest-clash')).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /Import into Sim Eval 3 anyway, labelled “Sim Eval 2”/ }).checked).toBe(false)
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(true)
  })
})

describe('two evaluations with alike names (App, browser-local histories)', () => {
  it('cancel, switch just before the import, import, re-import and reload: every trade lands in the history shown, never the one named', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const first = render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    // evaluation 1: day one, labelled "Sim Eval 1"
    goNav('Trade Review Lab')
    await waitFor(() => fileInput(), { timeout: 15000 })
    label('Sim Eval 1')
    fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from/ }))
    fireEvent.change(fileInput(), { target: { files: [csvFile(DAY1, 'day1.csv')] } })
    await savedInLab()
    // a fresh evaluation, "Sim Eval 3", becomes current; "Sim Eval 1" is archived
    goTool('Accounts & backup')
    await waitFor(() => expect(within(accts()).getByRole('button', { name: 'Start fresh account' })).toBeTruthy())
    fireEvent.click(within(accts()).getByRole('button', { name: 'Start fresh account' }))
    const form = accts().querySelector('.ah-fresh')
    fireEvent.change(within(form).getByLabelText('Name for your current history'), { target: { value: 'Sim Eval 1' } })
    fireEvent.change(within(form).getByLabelText('New account name'), { target: { value: 'Sim Eval 3' } })
    fireEvent.change(within(form).getByLabelText('Account type'), { target: { value: 'tpt-eval' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Start fresh account' }))
    await waitFor(() => expect(accts().querySelector('.ah-list')).toBeTruthy())
    goNav('Trade Review Lab')
    await waitFor(() => expect(shown()).toMatch(/Sim Eval 3.*Current/), { timeout: 15000 })
    await waitFor(() => fileInput(), { timeout: 15000 })

    // 1. the old evaluation's name typed as the label: flagged; CANCEL = not confirming -> nothing can be chosen or imported
    label('Sim Eval 1')
    expect(within(lab()).getByTestId('lab-dest-clash').textContent).toMatch(/also the name of your archived account history Sim Eval 1/)
    expect(fileInput().disabled).toBe(true)
    // 2. confirmed, then the trader switches to the archived evaluation just before choosing the file
    fireEvent.click(within(lab()).getByRole('checkbox', { name: /Import into Sim Eval 3 anyway, labelled “Sim Eval 1”/ }))
    expect(fileInput().disabled).toBe(false)
    goTool('Accounts & backup')
    fireEvent.click(await within(accts()).findByRole('button', { name: 'View Sim Eval 1 in the Lab' }))
    await waitFor(() => expect(shown()).toMatch(/Sim Eval 1.*Archived/), { timeout: 15000 })
    expect(within(lab()).queryByLabelText('Performance CSV file')).toBe(null) // archived: no importer, nothing can land there
    await waitFor(() => expect(lab().querySelector('#lab-readonly-note').textContent).toMatch(/CSV imports, restores and new notes go to your current account, Sim Eval 3/), { timeout: 15000 })
    // back to the current one: the earlier confirmation does not carry over
    fireEvent.click(within(lab()).getByRole('button', { name: 'Open the current account' }))
    await waitFor(() => expect(shown()).toMatch(/Sim Eval 3.*Current/), { timeout: 15000 })
    await waitFor(() => fileInput(), { timeout: 15000 })
    expect(fileInput().disabled).toBe(true)
    expect(within(lab()).getByRole('checkbox', { name: /This CSV is from Sim Eval 3's trading account|Import into Sim Eval 3 anyway/ }).checked).toBe(false)

    // 3. day two, labelled for the new evaluation, goes into Sim Eval 3
    label('Sim Eval 3')
    expect(within(lab()).queryByTestId('lab-dest-clash')).toBe(null)
    fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from Sim Eval 3's trading account/ }))
    fireEvent.change(fileInput(), { target: { files: [csvFile(DAY2, 'day2.csv')] } })
    await waitFor(() => expect(within(lab()).getByTestId('lab-ctx-facts').textContent).toMatch(/1 CSV file/), { timeout: 15000 })
    await savedInLab()
    // 4. the same file again: identical, nothing changes
    await waitFor(() => fileInput(), { timeout: 15000 })
    openImporter()
    fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from Sim Eval 3's trading account/ }))
    fireEvent.change(fileInput(), { target: { files: [csvFile(DAY2, 'day2.csv')] } })
    await waitFor(() => expect(lab().textContent).toMatch(/day2\.csv was already imported \(identical file\)/), { timeout: 15000 })
    expect(within(lab()).getByTestId('lab-ctx-facts').textContent).toMatch(/1 CSV file/)
    const facts3 = within(lab()).getByTestId('lab-ctx-facts').textContent

    // 5. reload: Sim Eval 3 is current with only its own file; Sim Eval 1 still holds only day one
    first.unmount()
    render(<App auth={auth()} />)
    goNav('Trade Review Lab')
    await waitFor(() => expect(shown()).toMatch(/Sim Eval 3.*Current/), { timeout: 15000 })
    await waitFor(() => expect(within(lab()).getByTestId('lab-ctx-facts').textContent).toBe(facts3), { timeout: 15000 })
    goTool('Accounts & backup')
    fireEvent.click(await within(accts()).findByRole('button', { name: 'View Sim Eval 1 in the Lab' }))
    await waitFor(() => expect(shown()).toMatch(/Sim Eval 1.*Archived/), { timeout: 15000 })
    await waitFor(() => expect(within(lab()).getByTestId('lab-ctx-facts').textContent).toMatch(/1 CSV file/), { timeout: 15000 })
    const facts1 = within(lab()).getByTestId('lab-ctx-facts').textContent
    expect(facts1).not.toBe(facts3) // different trading days: day one only, not day two
  })
})
