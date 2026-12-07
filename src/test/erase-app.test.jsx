// Erase in the real App: another tab's erase locks this tab (broadcast, or on focus when the broadcast was missed);
// nothing this tab held is written back; the owner's own erase from "Accounts & backup" locks the cockpit behind the
// result. Firestore and the account API are inert doubles; IndexedDB is fake-indexeddb. SYNTHETIC data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { BODY, toCsv } from './fixtures/review/fixtures.js'
import { goTool } from './nav.js'

const journalWrites = []
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { journalWrites.push(d) }, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {}, addCsvTrips: async () => [],
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))
const { default: App } = await import('../App.jsx')
const { runErase } = await import('../erase/run.js')
const { inventoryLocal } = await import('../erase/local.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { CONFIRM_PHRASE_LOCAL } = await import('../erase/catalog.js')

const UID = 'synthetic-owner'
const SCOPE = labStorageScope(UID)
const auth = { user: { uid: UID, email: 'owner@test' }, projectId: 'test', signOut: () => {}, owner: true } // V2.1: erase is offered to the proven owner only
vi.setConfig({ testTimeout: 60000 })

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  vi.stubGlobal('indexedDB', new IDBFactory())
  journalWrites.length = 0
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const tab = (name) => screen.queryByRole('tab', { name: new RegExp(`^${name}`) })
const go = (name) => fireEvent.click(tab(name))
const panel = (key) => document.getElementById(`view-panel-${key}`)
const lab = () => panel('lab')
const FIRST = toCsv(BODY.filter((r) => !/03\/(09|10)\/2026/.test(r)))

async function importAndSave() {
  render(<App auth={auth} />)
  await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
  go('Trade Review Lab')
  const input = await waitFor(() => within(lab()).getByLabelText('Performance CSV file'), { timeout: 15000 })
  fireEvent.change(within(lab()).getByLabelText('Account label'), { target: { value: 'Eval 2' } })
  fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from/ }))
  fireEvent.change(input, { target: { files: [new File([FIRST], 'day1.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(lab().querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 15000 })
  expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBeGreaterThan(0)
}

describe('another tab erases', () => {
  it('this tab hears it and locks: only the lock screen, nothing written back', async () => {
    await importAndSave()
    const res = await runErase({ mode: 'device', idb: indexedDB, scope: SCOPE }) // its own channel, as another tab would
    expect(res.receipt.complete).toBe(true)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'This device’s Lab histories were erased — read back empty' })).toBeTruthy()) // a device-only erase says so
    expect(screen.getByRole('alert').textContent).toMatch(/It ran in another tab or window/)
    expect(tab('Trade Review Lab')).toBeNull() // the Lab (and every panel) is gone from this tab
    await new Promise((r) => setTimeout(r, 300))
    expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBe(0)
  })
  it('a tab that missed the broadcast locks when it is focused again', async () => {
    await importAndSave()
    await runErase({ mode: 'device', idb: indexedDB, scope: SCOPE, channel: null }) // no broadcast reaches this tab
    expect(tab('Trade Review Lab')).not.toBeNull()
    fireEvent.focus(window)
    await waitFor(() => expect(screen.getByRole('heading', { name: /^This device’s Lab histories were erased/ })).toBeTruthy())
  })
  it('an unfinished erase (interrupted) locks a newly opened tab and offers resume, which finishes it', async () => {
    await importAndSave()
    cleanup()
    await runErase({ mode: 'device', idb: indexedDB, scope: SCOPE, channel: null, _interruptAfter: 'tombstone' })
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'An erase of your trading data did not finish' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /Resume the erase/ }))
    const dlg = await screen.findByRole('dialog')
    await within(dlg).findByRole('table')
    fireEvent.change(within(dlg).getByLabelText(/To erase permanently, type/), { target: { value: CONFIRM_PHRASE_LOCAL } })
    fireEvent.click(within(dlg).getByRole('button', { name: 'Erase permanently' }))
    await within(dlg).findByText('This device’s Lab histories were read back empty.', {}, { timeout: 15000 })
    expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBe(0)
  })
})

describe('the owner erases from Accounts & backup', () => {
  it('device erase: the cockpit locks behind the dialog; the result is verified; reload offered', async () => {
    await importAndSave()
    goTool('Accounts & backup')
    const btn = await waitFor(() => { const b = screen.getByRole('button', { name: /Erase this device’s Lab histories/ }); expect(b).toBeEnabled(); return b })
    fireEvent.click(btn)
    const dlg = await screen.findByRole('dialog')
    await within(dlg).findByRole('table')
    fireEvent.change(within(dlg).getByLabelText(/To erase permanently, type/), { target: { value: CONFIRM_PHRASE_LOCAL } })
    fireEvent.click(within(dlg).getByRole('button', { name: 'Erase permanently' }))
    await within(dlg).findByText('This device’s Lab histories were read back empty.', {}, { timeout: 15000 })
    expect(tab('Trade Review Lab')).toBeNull()
    expect(within(dlg).getByRole('button', { name: 'Reload the cockpit' })).toBeTruthy()
    expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBe(0)
    // Escape after the run does nothing: the per-store result stays on screen (UX review H2); no Cancel any more
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(within(dlg).queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(document.querySelector('.app-inert').hasAttribute('inert')).toBe(true) // the cockpit behind stays inert
  })
})

describe('a refused erase never locks the cockpit (UX review H1)', () => {
  it('cancel before typing: nothing locked, nothing erased, focus back on the launcher', async () => {
    await importAndSave()
    goTool('Accounts & backup')
    const btn = await waitFor(() => { const b = screen.getByRole('button', { name: /Erase my trading data/ }); expect(b).toBeEnabled(); return b })
    btn.focus()
    fireEvent.click(btn)
    const dlg = await screen.findByRole('dialog')
    expect(document.querySelector('.app-inert').hasAttribute('inert')).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(dlg.isConnected).toBe(false)
    expect(tab('Trade Review Lab')).not.toBeNull()
    expect(document.activeElement).toBe(btn)
    expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBeGreaterThan(0)
  })
})

describe('V2.1: erase is the proven owner\'s only (security review LOW-3)', () => {
  it('an admitted account that is NOT the backend-proven owner is offered no erase, even in an erase-enabled build', async () => {
    render(<App auth={{ ...auth, owner: false }} />)
    goTool('Accounts & backup')
    await waitFor(() => expect(document.querySelector('.ah-panel')).toBeTruthy())
    expect(screen.queryByRole('button', { name: /Erase/ })).toBeNull()
  })
})

// Weekly Review V1 evidence protection: the erase also removes records kept only on this device (daily notes, discipline,
// observations, plans, guard rules, adopted findings, limit history). The dialog names them and offers their own verified
// file before anything is erased — the same file "Daily notes & discipline" makes, restorable after the erase.
describe('the erase names the device-only records and offers their file first', () => {
  it('lists them and downloads a file that holds them; nothing is erased by downloading', async () => {
    const { dayNoteKey, dayNotesRecord } = await import('../journal/dayNoteStore.js')
    const { parseDeviceNotes } = await import('../backup/deviceNotes.js')
    window.localStorage.clear()
    window.localStorage.setItem(dayNoteKey(SCOPE), dayNotesRecord({ 'Eval 2|2026-03-03': { plan: 'yes', text: 'Synthetic: waited for the open.', atMs: Date.parse('2026-03-03T21:00:00Z') } }))
    const blobs = []
    vi.stubGlobal('URL', class extends URL { static createObjectURL(b) { blobs.push(b); return 'blob:x' } static revokeObjectURL() {} }) // a constructor: vitest 5 builds new URL for dynamic imports (SC-024)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await importAndSave()
    goTool('Accounts & backup')
    const btn = await waitFor(() => { const b = screen.getByRole('button', { name: /Erase this device’s Lab histories/ }); expect(b).toBeEnabled(); return b })
    fireEvent.click(btn)
    const dlg = await screen.findByRole('dialog')
    await within(dlg).findByRole('table')
    const sec = within(dlg).getByTestId('erase-notes')
    expect(sec.textContent).toMatch(/Kept only on this device — erased too/)
    expect(sec.textContent).toMatch(/1 daily note/)
    fireEvent.click(within(sec).getByRole('button', { name: 'Download the daily notes & discipline file' }))
    expect(within(sec).getByTestId('erase-notes-state').textContent).toMatch(/^Download started: /)
    const text = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blobs[blobs.length - 1]) })
    expect(parseDeviceNotes(text).dayNotes['Eval 2|2026-03-03'].text).toBe('Synthetic: waited for the open.')
    expect(window.localStorage.getItem(dayNoteKey(SCOPE))).not.toBeNull() // downloading erases nothing
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }))
  })
})
