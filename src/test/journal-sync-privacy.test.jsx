// review gate E (2026-10-19): importing a CSV into the Lab and browsing the app NEVER writes to Firebase. Only the
// explicit, confirmed selected-trade sync may write — and a failed sync leaves the browser-local history intact.
// The real App with the real Lab; the Journal module is mocked (spies), nothing reaches Firestore.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { BRACKETED_CSV } from './fixtures/review/fixtures.js'
import { goView, goJournal, goTool } from './nav.js'

const spies = vi.hoisted(() => ({}))
vi.mock('../journal/firestore.js', () => {
  const s = {
    subscribeJournal: vi.fn((uid, onData) => { onData([]); return () => {} }),
    logTrade: vi.fn(async () => {}), recordOutcome: vi.fn(async () => {}), deleteEntry: vi.fn(async () => {}),
    importRoundTrip: vi.fn(async () => {}),
    addCsvTrips: vi.fn(async (uid, docs) => docs.map((d) => ({ id: d.id, status: 'created' }))),
  }
  Object.assign(spies, s)
  return s
})
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: vi.fn(async () => {}), logExit: vi.fn(async () => {}) }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: vi.fn(async () => ({ journal: [], shadow: [] })) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const WRITES = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const writes = () => WRITES.reduce((n, k) => n + spies[k].mock.calls.length, 0)
const go = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const panel = (key) => document.getElementById(`view-panel-${key}`)
const sync = () => document.getElementById('jsync')
let fetchSpy

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  for (const k of WRITES) spies[k].mockClear()
  fetchSpy = vi.fn(async () => { throw new Error('network is not allowed in this test') })
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function importIntoLab() {
  render(<App auth={auth} />)
  go('Trade Review Lab')
  const lab = panel('lab')
  fireEvent.change(within(lab).getByLabelText('Account label'), { target: { value: 'Eval A' } })
  fireEvent.change(within(lab).getByLabelText('Performance CSV file'), { target: { files: [new File([BRACKETED_CSV], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(lab.querySelector('.lab-jsync__line')?.textContent || '').toMatch(/ready to add to Journal/), { timeout: 8000 })
  return lab
}

describe('Lab privacy boundary with Journal sync', () => {
  it('importing and browsing every view writes nothing to the Journal and makes no network request', async () => {
    const lab = await importIntoLab()
    for (const t of within(lab).getAllByRole('tab')) fireEvent.click(t) // every Lab tab
    for (const v of ['Today', 'Session Check', 'Journal', 'Insights', 'Trade Review Lab']) goView(v)
    goTool('My Playbook')
    goJournal('sync')
    expect(sync()).toBeTruthy() // the review is visible…
    expect(writes()).toBe(0) // …and nothing has been written
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('opening the review, ticking, Add and Cancel write nothing; only Add + Write writes, once, the selected trades', async () => {
    const lab = await importIntoLab()
    fireEvent.click(within(lab).getByRole('button', { name: 'Review trades for the Journal' }))
    await waitFor(() => expect(sync()).toBeTruthy())
    fireEvent.click(within(sync()).getAllByRole('checkbox')[0])
    fireEvent.click(within(sync()).getByRole('button', { name: /^Add \d+ trades? to Journal$/ }))
    fireEvent.click(within(sync()).getByRole('button', { name: 'Cancel' }))
    expect(writes()).toBe(0)
    fireEvent.click(within(sync()).getByRole('button', { name: /^Add \d+ trades? to Journal$/ }))
    fireEvent.click(within(sync()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(spies.addCsvTrips).toHaveBeenCalledTimes(1))
    expect(writes()).toBe(1)
    const docs = spies.addCsvTrips.mock.calls[0][1]
    // only the trade data the CSV states: never the file name or a raw CSV line
    const json = JSON.stringify(docs)
    expect(json).not.toMatch(/Performance\.csv/)
    expect(json).not.toMatch(/ESH6,-2,0,0\.25/)
    expect(docs.every((d) => /^csv-[0-9a-f]{40}$/.test(d.id) && d.data.source === 'tradovate-csv')).toBe(true)
  })

  it('a failed sync leaves the browser-local history intact and says the trades were not confirmed', async () => {
    spies.addCsvTrips.mockImplementationOnce(async () => { throw Object.assign(new Error('unavailable'), { code: 'unavailable' }) })
    const lab = await importIntoLab()
    const tripsBefore = lab.querySelector('.lab-jsync__line').textContent
    fireEvent.click(within(lab).getByRole('button', { name: 'Review trades for the Journal' }))
    fireEvent.click(within(sync()).getByRole('button', { name: /^Add \d+ trades? to Journal$/ }))
    fireEvent.click(within(sync()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(sync().querySelector('.jsync__result').textContent).toMatch(/not confirmed/))
    go('Trade Review Lab')
    expect(within(panel('lab')).getByRole('tab', { name: /^Trade setups/ })).toBeTruthy() // the import is still there
    expect(lab.querySelector('.lab-jsync__line').textContent).toBe(tripsBefore) // same trades still ready
  })
})
