// V2.1 ACCOUNT LIFECYCLE in the App: which account history is open (header chip + archived bar on every screen, with the
// way back), a reused account label held by its dates, an archived day's notes read-only, the corrected Start fresh words.
// Firestore and the account API are inert doubles; IndexedDB is fake-indexeddb (one fresh "browser profile" per test).
// SYNTHETIC data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { BODY, toCsv, row } from './fixtures/review/fixtures.js'
import { go as goNav, goTool } from './nav.js'
import CsvExecutions from '../ui/CsvExecutions.jsx'
import { v17Snapshot, acct } from './fixtures/execSnap.js'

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

const auth = (uid = 'synthetic-owner') => ({ user: { uid, email: `${uid}@test` }, projectId: 'test', signOut: () => {} })
vi.setConfig({ testTimeout: 60000 })

let logs
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((k) => vi.spyOn(console, k))
})
afterEach(() => {
  cleanup()
  for (const l of logs) expect(l).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const panel = (key) => document.getElementById(`view-panel-${key}`)
const lab = () => panel('lab')
const accts = () => document.querySelector('.ah-panel')
const csvFile = (text, name) => new File([text], name, { type: 'text/csv' })
const FIRST = toCsv(BODY.filter((r) => !/03\/(09|10)\/2026/.test(r)))

async function importInLab(text, name, { label = null } = {}) {
  goNav('Trade Review Lab')
  const input = await waitFor(() => within(lab()).getByLabelText('Performance CSV file'), { timeout: 15000 })
  if (label) fireEvent.change(within(lab()).getByLabelText('Account label'), { target: { value: label } })
  // 2026-11-14: a label that is another history's name asks its own explicit confirmation first (the hold still follows)
  fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from|^Import into .* anyway, labelled/ }))
  fireEvent.change(input, { target: { files: [csvFile(text, name)] } })
}
const savedInLab = () => waitFor(() => expect(lab().querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 15000 })
async function startFresh({ prev, name }) {
  goTool('Accounts & backup')
  await waitFor(() => expect(within(accts()).getByRole('button', { name: 'Start fresh account' })).toBeTruthy())
  fireEvent.click(within(accts()).getByRole('button', { name: 'Start fresh account' }))
  const form = accts().querySelector('.ah-fresh')
  if (prev != null) fireEvent.change(within(form).getByLabelText('Name for your current history'), { target: { value: prev } })
  fireEvent.change(within(form).getByLabelText('New account name'), { target: { value: name } })
  fireEvent.click(within(form).getByRole('button', { name: 'Start fresh account' }))
  await waitFor(() => expect(accts().querySelector('.ah-card--current').textContent).toMatch(new RegExp(name)))
}
async function oldThenFresh() {
  vi.stubGlobal('indexedDB', new IDBFactory())
  render(<App auth={auth()} />)
  await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
  await importInLab(FIRST, 'old.csv', { label: 'Eval 2' })
  await savedInLab()
}

describe('V2.1: which account history is open, on every screen', () => {
  it('no chip for one unnamed history; after a fresh start the chip names the current one; viewing an archived one shows the bar everywhere and the way back', async () => {
    await oldThenFresh()
    expect(screen.queryByTestId('hist-chip')).toBeNull()
    // the Start fresh form says what is kept and what is not
    goTool('Accounts & backup')
    await waitFor(() => expect(within(accts()).getByRole('button', { name: 'Start fresh account' })).toBeTruthy())
    fireEvent.click(within(accts()).getByRole('button', { name: 'Start fresh account' }))
    const points = accts().querySelector('.ah-fresh__points').textContent
    expect(points).toMatch(/archived and read-only/)
    expect(points).toMatch(/Commission rates belong to a history/)
    expect(points).toMatch(/not per history/)
    expect(points).not.toMatch(/no trades, fees, notes or P&L carry over/) // the old, overstated promise
    fireEvent.click(within(accts().querySelector('.ah-fresh')).getByRole('button', { name: 'Cancel' }))
    await startFresh({ prev: 'Eval 2', name: 'Eval 3' })

    await waitFor(() => expect(screen.getByTestId('hist-chip').textContent).toMatch(/Eval 3.*Current/))
    expect(screen.queryByTestId('archived-bar')).toBeNull()

    fireEvent.click(within(accts()).getByRole('button', { name: 'View Eval 2 in the Lab' }))
    const bar = await waitFor(() => screen.getByTestId('archived-bar'))
    expect(bar.textContent).toMatch(/Looking back at an archived account: “Eval 2” — read-only/)
    expect(bar.textContent).toMatch(/Session Check and the day counts in Journal sessions and Risk still come from your current account “Eval 3”/)
    expect(bar.textContent).toMatch(/cloud Journal, commitments and notes are not split by account history/)
    await waitFor(() => expect(screen.getByTestId('hist-chip').textContent).toMatch(/Eval 2.*Archived/))
    // the bar is on every screen, not only in the Lab
    goNav('Session Check')
    expect(screen.getByTestId('archived-bar')).toBeTruthy()
    goNav('Today')
    expect(screen.getByTestId('archived-bar')).toBeTruthy()

    fireEvent.click(within(screen.getByTestId('archived-bar')).getByRole('button', { name: 'Back to current account' }))
    await waitFor(() => expect(screen.queryByTestId('archived-bar')).toBeNull())
    await waitFor(() => expect(screen.getByTestId('hist-chip').textContent).toMatch(/Eval 3.*Current/))
    // the chip opens Tools & accounts
    fireEvent.click(screen.getByTestId('hist-chip'))
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('acct-h'))
  })

  it('a reused label inside the archived evaluation\'s dates is held, even with fills never seen before', async () => {
    await oldThenFresh()
    await startFresh({ prev: 'Eval 2', name: 'Eval 3' })
    goNav('Trade Review Lab')
    await waitFor(() => expect(within(lab()).getByText('Start: import a Performance CSV')).toBeTruthy())
    // new fill ids, but dated inside the archived evaluation (Mar 2026) and under its label
    const reused = toCsv([row({ sym: 'ESH6', dur: '', buy: '880001', sell: '880002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:04:00' })])
    await importInLab(reused, 'reused.csv', { label: 'Eval 2' })
    expect(within(lab()).getByTestId('lab-dest-clash').textContent).toMatch(/“Eval 2” is also the name of your archived account history Eval 2/)
    const held = await waitFor(() => { const h = lab().querySelector('.lab-held'); expect(h).toBeTruthy(); return h })
    expect(held.textContent).toMatch(/1 trade of 1 is labelled “Eval 2” and dated on or before .*2026, the last trading day of archived history Eval 2/)
    expect(held.textContent).toMatch(/One account is not in two evaluations at once/)
    expect(held.textContent).toMatch(/give its imports a label of their own \(for example “Eval 3”\)/)
    expect(held.textContent).not.toMatch(/already in archived history/) // no matching fills here
    fireEvent.click(within(held).getByRole('button', { name: /Cancel — do not import/ }))
    await waitFor(() => expect(lab().querySelector('.lab-held')).toBeNull())
    // the same trade under the NEW label is the new evaluation's: imported without a hold
    await importInLab(reused, 'reused.csv', { label: 'Eval 3' })
    await waitFor(() => expect(within(lab()).getByText('Add a trading day')).toBeTruthy())
    expect(lab().querySelector('.lab-held')).toBeNull()
  })
})

describe('V2.1: an archived history\'s day notes are read-only', () => {
  const { snap } = v17Snapshot()
  const a = acct(snap, 'Sim Eval 1')
  const day = a.list[0].day
  const note = { [`Sim Eval 1|${day}`]: { plan: 'partly', text: 'Synthetic note: waited for the pullback.', atMs: 1 } }
  const discipline = { commitments: {}, assessments: {}, reflections: { [`Sim Eval 1|${day}`]: { happened: 'Synthetic: chased one entry.', intended: '', differently: 'Wait for the close.', finding: null, findingTitle: null, atMs: 1 } } }
  const props = { snap, focusDay: day, focusAccount: 'Sim Eval 1', dayNotes: note, onSaveDayNote: vi.fn(), discipline, onSaveReflection: vi.fn(), onAddCommitment: vi.fn(), onEditCommitment: vi.fn(), onRetireCommitment: vi.fn() }
  it('archived: the note and reflection are shown, with no form to change them', () => {
    render(<CsvExecutions {...props} archivedName="Eval 2" />)
    const rec = screen.getByTestId('archived-day-record')
    expect(rec.textContent).toMatch(/From the archived account “Eval 2”, shown read-only here/)
    expect(rec.textContent).toMatch(/same label on this day, it is the same note/)
    expect(rec.textContent).toMatch(/Plan followed: Partly/)
    expect(rec.textContent).toMatch(/waited for the pullback/)
    expect(rec.textContent).toMatch(/chased one entry/)
    expect(screen.queryByTestId('day-note')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save note' })).toBeNull()
    expect(document.querySelector('textarea')).toBeNull()
  })
  it('current: the note form, as before', () => {
    render(<CsvExecutions {...props} />)
    expect(screen.queryByTestId('archived-day-record')).toBeNull()
    expect(screen.getByTestId('day-note')).toBeTruthy()
  })
})
