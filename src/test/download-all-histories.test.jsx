// Phase 2A — "Download all histories" (App, browser-local histories): every history, current and archived, in one zip
// that is read back and verified before the download; never claimed to be on disk until the trader says so; an
// unreadable history refuses the whole file. Firestore and the account API are inert doubles; IndexedDB is fake-indexeddb.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IDBFactory } from 'fake-indexeddb'
import { BODY, SYNTHETIC_CSV, toCsv } from './fixtures/review/fixtures.js'
import { sha256Hex } from '../review/sha256.js'
import { brokerStatus } from '../account/brokerStatus.js'
import TradeReviewLab from '../ui/review/TradeReviewLab.jsx'
import { flushReviewLab } from '../ui/review/labBridge.js'
import { go as goNav, goTool } from './nav.js'

let brokerMode = 'off'
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => (brokerMode === 'off' ? { connected: false, reason: 'http-500' } : { connected: true, asOf: new Date().toISOString(), accounts: [{ id: 11, name: 'TPT-EVAL-SIM', archived: false }], balances: [{ accountId: 11, amount: 50000 }], positions: [] }),
  fetchAccountFills: async () => (brokerMode === 'off' ? { connected: false, reason: 'http-500' } : { connected: true, asOf: new Date().toISOString(), fills: [], openPosition: null, roundTrips: [] }),
}))
const { default: App } = await import('../App.jsx')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const auth = (uid = 'synthetic-owner') => ({ user: { uid, email: `${uid}@test` }, projectId: 'test', signOut: () => {} })
vi.setConfig({ testTimeout: 60000 })

let fetchSpy, logs
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false // IndexedDB callbacks update the UI outside act; the tests wait for the DOM
  brokerMode = 'off'
  Element.prototype.scrollIntoView = vi.fn()
  fetchSpy = vi.fn(() => Promise.reject(new Error('no network in tests')))
  vi.stubGlobal('fetch', fetchSpy)
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((k) => vi.spyOn(console, k))
})
afterEach(() => {
  cleanup()
  for (const l of logs) expect(l).not.toHaveBeenCalled() // no trade records in the console
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const primary = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) })
const go = (name) => goNav(name)
const panel = (key) => document.getElementById(`view-panel-${key}`)
const moreTab = (name) => goTool(name) // Concept C: the account menu's tools (Journal / Insights are main views)
const lab = () => panel('lab')
const accts = () => document.querySelector('.ah-panel')
const csvFile = (text, name) => new File([text], name, { type: 'text/csv' })
const FIRST = toCsv(BODY.filter((r) => !/03\/(09|10)\/2026/.test(r)))

async function importInLab(text, name, { label = null } = {}) {
  go('Trade Review Lab')
  const input = await waitFor(() => within(lab()).getByLabelText('Performance CSV file'), { timeout: 15000 })
  if (label) fireEvent.change(within(lab()).getByLabelText('Account label'), { target: { value: label } })
  expect(input.disabled).toBe(true) // not until the destination is confirmed
  fireEvent.click(within(lab()).getByRole('checkbox', { name: /This CSV is from/ }))
  expect(input.disabled).toBe(false)
  fireEvent.change(input, { target: { files: [csvFile(text, name)] } })
}
const savedInLab = () => waitFor(() => expect(lab().querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 15000 })

async function startFresh({ prev, name, type }) {
  moreTab('Accounts & backup')
  await waitFor(() => expect(within(accts()).getByRole('button', { name: 'Start fresh account' })).toBeTruthy())
  fireEvent.click(within(accts()).getByRole('button', { name: 'Start fresh account' }))
  const form = accts().querySelector('.ah-fresh')
  if (prev != null) fireEvent.change(within(form).getByLabelText('Name for your current history'), { target: { value: prev } })
  fireEvent.change(within(form).getByLabelText('New account name'), { target: { value: name } })
  if (type) fireEvent.change(within(form).getByLabelText('Account type'), { target: { value: type } })
  fireEvent.click(within(form).getByRole('button', { name: 'Start fresh account' }))
}


const { verifyHistoryBundle, readZip } = await import('../review/historyBundle.js')
const blobBytes = (b) => new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(new Uint8Array(fr.result)); fr.readAsArrayBuffer(b) })
let blobs
function captureDownloads() {
  blobs = []
  vi.stubGlobal('URL', class extends URL { static createObjectURL(b) { blobs.push(b); return 'blob:x' } static revokeObjectURL() {} }) // a constructor: vitest 5 builds new URL for dynamic imports (SC-024)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
}
const bundleBox = () => accts().querySelector('.ah-bundle')

describe('Download all histories', () => {
  it('one verified zip with the current and the archived history; confirmation is the trader’s, for this visit only', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    captureDownloads()
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await waitFor(() => expect(document.querySelector('.pb-hash')).not.toBe(null)) // the bundled playbook settles inside act (SC-024)
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    await startFresh({ prev: 'TPT 50K Eval #2', name: 'TPT 50K Eval #3', type: 'tpt-eval' })
    await waitFor(() => expect(within(accts()).getByRole('status').textContent).toMatch(/Started/))
    const btn = within(bundleBox()).getByRole('button', { name: 'Download all histories' })
    fireEvent.click(btn)
    await waitFor(() => expect(blobs.length).toBe(1), { timeout: 15000 })
    expect(blobs[0].type).toBe('application/zip')
    const bytes = await blobBytes(blobs[0])
    const v = verifyHistoryBundle(bytes)
    expect(v.ok).toBe(true)
    expect(v.manifest.counts).toEqual({ histories: 2, files: 1, empty: 1 }) // the new account has nothing saved yet
    expect(v.manifest.accountList.histories.map((h) => [h.label, h.status])).toEqual([['TPT 50K Eval #3', 'active'], ['TPT 50K Eval #2', 'archived']])
    expect(readZip(bytes).entries.map((e) => e.name)).toContain(v.files[0].name)
    const st = within(bundleBox()).getByRole('status')
    expect(st.textContent).toMatch(/^Download started: trading-histories-\d{4}-\d{2}-\d{2}-\d{4}\.zip — 2 histories checked \(1 history file, 1 with nothing saved yet\)\. There are no trade screenshots on this device\. Your browser saves it; the cockpit cannot see whether it arrived\./)
    expect(st.textContent).not.toMatch(/\bsaved to|is in your downloads|backed up\b/i)
    await waitFor(() => expect(document.activeElement).toBe(st)) // UX review: focus moves to the message
    expect(within(st).queryByRole('button')).toBeNull() // the buttons are outside the live region
    fireEvent.click(within(bundleBox()).getByRole('button', { name: 'I found it in my downloads' }))
    expect(within(bundleBox()).getByRole('status').textContent).toMatch(/You confirmed trading-histories-.*\.zip is in your downloads .*This is noted for this visit only/)
  })

  it('a history that cannot be read refuses the whole file and names it; nothing is downloaded', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    captureDownloads()
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await waitFor(() => expect(document.querySelector('.pb-hash')).not.toBe(null)) // the bundled playbook settles inside act (SC-024)
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    await waitFor(() => expect(within(accts()).getByRole('status').textContent).toMatch(/Started/))
    // damage the archived history's stored copy (its file text cut short) directly in the fake browser storage
    const { openLocalHistory } = await import('../review/localHistory.js')
    const dbs = await indexedDB.databases()
    const primaryName = dbs.map((d) => d.name).find((n) => /^tcrl-/.test(n) && !/-h-[0-9a-f]{16}$/.test(n))
    const o = await openLocalHistory(indexedDB, primaryName)
    await new Promise((res, rej) => {
      const tx = o.db.transaction(['history'], 'readwrite')
      const st = tx.objectStore('history')
      const g = st.get('current')
      g.onsuccess = () => { const rec = g.result; st.put({ ...rec, archiveText: rec.archiveText.slice(0, -40) }) }
      tx.oncomplete = res; tx.onerror = () => rej(tx.error)
    })
    o.db.close()
    fireEvent.click(within(bundleBox()).getByRole('button', { name: 'Download all histories' }))
    await waitFor(() => expect(within(accts()).getByRole('alert').textContent).toMatch(/^No file downloaded: “Eval 2” could not be read/), { timeout: 15000 })
    expect(within(accts()).getByRole('alert').textContent).toMatch(/Nothing was changed\.$/)
    expect(blobs.length).toBe(0)
  })
})
