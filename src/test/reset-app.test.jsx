// SERVER RESET in the real App: a tab open BEFORE a reset made elsewhere locks on focus; a newly opened tab on a device
// whose Lab copies predate the reset locks until they are cleared, then starts clean; writes carry the generation.
// Firestore and the account API are inert doubles; the reset server is the in-memory double; IndexedDB is
// fake-indexeddb. SYNTHETIC data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { BODY, toCsv } from './fixtures/review/fixtures.js'
import { fakeResetServer } from './fixtures/erase.js'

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
const UID = 'synthetic-owner'
const server = { f: null }
vi.mock('../erase/appCloud.js', async () => {
  const { createResetClient } = await import('../erase/resetClient.js')
  const { createResetMetaReader } = await import('../erase/resetMeta.js')
  return {
    appResetClient: () => createResetClient({ call: (b) => server.f.call(b), readMetaDoc: () => server.f.readMetaDoc(), pollBroker: () => server.f.pollBroker(), reauthenticate: async () => {} }),
    // the erase watch's read-only reader (every build) — same synthetic server
    appResetWatch: () => createResetMetaReader(() => server.f.readMetaDoc()),
  }
})
const { default: App } = await import('../App.jsx')
const { inventoryLocal, readResetAck } = await import('../erase/local.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { CONFIRM_PHRASE_LOCAL } = await import('../erase/catalog.js')
const { getWriteGen, setWriteGen } = await import('../erase/writeGen.js')

const SCOPE = labStorageScope(UID)
const auth = { user: { uid: UID, email: 'owner@test' }, projectId: 'test', signOut: () => {}, owner: true } // V2.1: the reset / erase actions are the proven owner's only
vi.setConfig({ testTimeout: 60000 })

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  vi.stubGlobal('indexedDB', new IDBFactory())
  journalWrites.length = 0
  server.f = fakeResetServer({ authUid: UID, owner: UID })
  setWriteGen(null)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setWriteGen(null) })

const tab = (name) => screen.queryByRole('tab', { name: new RegExp(`^${name}`) })
const go = (name) => fireEvent.click(tab(name))
const lab = () => document.getElementById('view-panel-lab')
const FIRST = toCsv(BODY.filter((r) => !/03\/(09|10)\/2026/.test(r)))

async function importAndSave() {
  render(<App auth={auth} />)
  await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy(), { timeout: 15000 })
  go('Trade Review Lab')
  const input = await waitFor(() => within(lab()).getByLabelText('Performance CSV file'), { timeout: 15000 })
  fireEvent.change(within(lab()).getByLabelText('Account label'), { target: { value: 'Eval 2' } })
  fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from/ }))
  fireEvent.change(input, { target: { files: [new File([FIRST], 'day1.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(lab().querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 15000 })
  expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBeGreaterThan(0)
}

describe('a reset made on another device', () => {
  it('an open tab (from before) locks on focus; a new tab locks until this device is cleared, then starts clean', async () => {
    await importAndSave()
    await waitFor(() => expect(getWriteGen()).toBe(0), { timeout: 15000 }) // no reset ever: writes carry generation 0
    // the reset runs elsewhere (another device): the cloud generation becomes 1
    server.f.setMeta({ generation: 1, state: 'done' })
    fireEvent.focus(window)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your trading data was reset from another tab or device' })).toBeTruthy(), { timeout: 15000 })
    expect(tab('Trade Review Lab')).toBeNull()
    expect(getWriteGen()).toBe(null)
    cleanup()
    // a newly opened tab on THIS device: its Lab copies predate the reset
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'This device still holds Lab copies from before a reset' })).toBeTruthy(), { timeout: 15000 })
    expect((await inventoryLocal(indexedDB, SCOPE)).histories.trips).toBeGreaterThan(0) // never erased automatically
    fireEvent.click(screen.getByRole('button', { name: /Clear this device’s Lab copies/ }))
    const dlg = await screen.findByRole('dialog')
    await within(dlg).findByRole('table')
    // ruling E: ONE click (no phrase) — after the device read the finished reset from the server itself
    expect(within(dlg).queryByLabelText(/To erase permanently, type/)).toBeNull()
    const readsBefore = server.f.calls.length
    fireEvent.click(within(dlg).getByRole('button', { name: 'Clear this device’s Lab copies' }))
    await within(dlg).findByText('This device’s Lab histories were read back empty.', {}, { timeout: 15000 })
    expect(await readResetAck(indexedDB, SCOPE)).toEqual({ generation: 1 })
    expect(server.f.calls.length).toBe(readsBefore) // a device clear never calls the reset endpoint
    expect(server.f.calls.some((c) => c.action === 'reset')).toBe(false) // a device clear never calls the server
    cleanup()
    render(<App auth={auth} />)
    await waitFor(() => expect(tab('Trade Review Lab')).not.toBeNull(), { timeout: 15000 })
    await waitFor(() => expect(getWriteGen()).toBe(1), { timeout: 15000 }) // the clean tab writes under the new generation
  })
  it('a reset still running locks a new tab and offers to continue it', async () => {
    server.f.setMeta({ generation: 1, state: 'failed', requestId: 'erase-00000000000000aa' })
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'A reset of your trading data is running or did not finish' })).toBeTruthy(), { timeout: 15000 })
    fireEvent.click(screen.getByRole('button', { name: 'Continue the reset…' }))
    const dlg = await screen.findByRole('dialog')
    await within(dlg).findByText(/A reset of your cloud records did not finish. Erasing now continues it./)
  })
  it('V2.1: an account that is NOT the proven owner still sees the lock (it protects) but is offered no reset or erase action', async () => {
    server.f.setMeta({ generation: 1, state: 'failed', requestId: 'erase-00000000000000aa' })
    render(<App auth={{ ...auth, owner: false }} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'A reset of your trading data is running or did not finish' })).toBeTruthy(), { timeout: 15000 })
    expect(screen.queryByRole('button', { name: 'Continue the reset…' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Clear this device|Resume the erase|Finish the reset/ })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
