// Trading Intelligence V1.1 (App, SYNTHETIC observations only): the readiness & market observation log is downloaded with
// Daily notes & discipline, restored into a clean browser with a preview first, survives a reload, a repeat restore changes
// nothing, another sign-in's observations are never added, and erase removes them. Nothing goes to the cloud or console.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: vi.fn(async () => {}), recordOutcome: vi.fn(async () => {}), deleteEntry: vi.fn(async () => {}), importRoundTrip: vi.fn(async () => {}),
  addCsvTrips: vi.fn(async () => []),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: vi.fn(async () => {}), logExit: vi.fn(async () => {}) }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: { docs: [], count: 0 }, shadow: { docs: [], count: 0 }, fills: { docs: [], count: 0 } }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))

const { default: App } = await import('../App.jsx')
const fsMod = await import('../journal/firestore.js')
const shadowMod = await import('../shadow/firestore.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { obsLogKey, logRecord, readLog } = await import('../intel/observationLog.js')
const { eraseDeviceEntries } = await import('../session/entryStore.js')
const { etSessionDayKey } = await import('../account/tradeCount.js')
const { goTool } = await import('./nav.js')
const { prepareDeviceNotes } = await import('../backup/deviceNotes.js')
await import('../../docs/registry/PLAYBOOK.md?raw')

const UID = 'uid-synthetic-obs', OTHER_UID = 'uid-synthetic-other'
const key = (uid = UID) => obsLogKey(labStorageScope(uid))
const ob = (f, v, iso, extra = {}) => { const at = Date.parse(iso); return { f, v, at, d: etSessionDayKey(new Date(at)), h: null, e: null, ...extra } }
const LOG = [
  ob('focus', 7, '2026-06-03T13:30:00Z'), ob('stress', 4, '2026-06-03T13:31:00Z'), ob('sleep', 6, '2026-06-03T13:32:00Z'),
  ob('atr', 14.25, '2026-06-04T13:30:00Z'), ob('atrBaseline', 12, '2026-06-04T13:30:30Z'), ob('vix', 'LOW', '2026-06-04T13:31:00Z', { src: 'user' }),
  ob('focus', null, '2026-06-05T13:40:00Z'),
  ob('focus', 8, '2026-06-09T22:10:00Z'), // 18:10 ET on 06-09: trade date 2026-06-10 = TODAY below -> held
]
const PAST = LOG.filter((o) => o.d < '2026-06-10')
const WRITERS = [...['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips'].map((k) => fsMod[k]), shadowMod.submitCall, shadowMod.logExit]

let blobs, logs
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-10T02:00:00Z')) // 22:00 ET 06-09 = trade date 2026-06-10
  Element.prototype.scrollIntoView = vi.fn()
  window.localStorage.clear(); window.sessionStorage.clear()
  blobs = []
  vi.stubGlobal('URL', class extends URL { static createObjectURL(b) { blobs.push(b); return 'blob:x' } static revokeObjectURL() {} }) // a constructor: vitest 5 builds new URL for dynamic imports (SC-024)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  logs = ['log', 'info', 'warn', 'error'].map((k) => vi.spyOn(console, k))
  for (const w of WRITERS) w.mockClear()
})
afterEach(() => {
  cleanup()
  try {
    for (const w of WRITERS) expect(w).not.toHaveBeenCalled()
    for (const l of logs) expect(l).not.toHaveBeenCalled()
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() }
})

async function boot(uid = UID) {
  render(<App auth={{ user: { uid, email: 'u@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  await waitFor(() => expect(document.querySelector('.pb-hash')).not.toBe(null)) // the bundled playbook settles inside act (SC-024)
  goTool('Accounts & backup')
}
const reboot = async (uid) => { cleanup(); await boot(uid) }
const panel = () => screen.getByRole('region', { name: 'Daily notes & discipline' })
async function downloadFile() {
  fireEvent.click(within(panel()).getByRole('button', { name: 'Download daily notes & discipline' }))
  expect(blobs).toHaveLength(1)
  return new Promise((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blobs[0]) })
}
async function choose(text) {
  fireEvent.click(within(panel()).getByText('Restore daily notes & discipline from a file'))
  const input = within(panel()).getByLabelText('Daily notes & discipline file to restore')
  await act(async () => { fireEvent.change(input, { target: { files: [new File([text], 'daily-notes.json', { type: 'application/json' })] } }) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
const stored = (uid) => readLog(window.localStorage.getItem(key(uid)))

describe('observations: backup -> clean browser -> restore', () => {
  it('the file carries them; a clean browser gets every one back exactly; reload keeps them; a repeat restore changes nothing', async () => {
    window.localStorage.setItem(key(), logRecord(PAST))
    await boot()
    expect(within(panel()).getByTestId('bk-obs-facts').textContent).toBe('7 readiness & market observations (Trading Intelligence)')
    expect(screen.getByRole('region', { name: 'What is saved where' }).textContent).toMatch(/Trading Intelligence readiness & market observations/)
    const text = await downloadFile()
    expect(within(panel()).getByRole('status').textContent).toMatch(/Download started: daily-notes-2026-06-10-0200\.json — 7 readiness & market observations\./)
    const file = JSON.parse(text)
    expect(file.version).toBe(1)
    expect(file.counts.observations).toBe(7)
    expect(file.observations.owner).toBe(labStorageScope(UID))
    expect(file.observations.obs).toEqual(PAST)
    // a clean browser
    window.localStorage.clear()
    await reboot()
    expect(within(panel()).queryByTestId('bk-obs-facts')).toBeNull()
    await choose(text)
    const ask = within(panel()).getByRole('group', { name: /^Restore from daily-notes\.json\?/ })
    const line = within(ask).getByTestId('bk-plan-obs').textContent
    expect(line).toMatch(/7 readiness & market observations will be added \(trade dates 2026-06-03 to 2026-06-05\)\. Each keeps the time, account and evaluation it was entered with\./)
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 7 observations' }))
    await waitFor(() => expect(within(panel()).getByRole('status').textContent).toMatch(/Added 7 readiness & market observations with their original times\. Nothing already on this device was changed or removed\./))
    expect(stored().obs).toEqual(PAST)
    // reload
    await reboot()
    expect(within(panel()).getByTestId('bk-obs-facts').textContent).toBe('7 readiness & market observations (Trading Intelligence)')
    expect(stored().obs).toEqual(PAST)
    // the same file again: nothing new
    await choose(text)
    expect(within(panel()).getByRole('status').textContent).toMatch(/Everything in daily-notes\.json is already on this device\. Nothing was changed\./)
    expect(stored().obs).toEqual(PAST)
  })

  it('a reading from the current trade date is held (never mixed into the Session Check log of today) and said so', async () => {
    const text = prepareDeviceNotes({ dayNotes: {}, flatChecks: {}, observations: { obs: LOG, owner: labStorageScope(UID) } }, { createdAt: '2026-06-10T01:00:00.000Z', commit: 'test' }).text
    await boot()
    await choose(text)
    const ask = within(panel()).getByRole('group', { name: /^Restore from daily-notes\.json\?/ })
    expect(within(ask).getByTestId('bk-plan-obs').textContent).toMatch(/7 readiness & market observations will be added.*1 reading from today was not added — today's readings belong to the Session Check on the device where you entered them\. Restore this file again after 6 pm ET/)
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 7 observations' }))
    await waitFor(() => expect(within(panel()).getByRole('status').textContent).toMatch(/Added 7 readiness & market observations with their original times\. 1 reading from today was not added/))
    expect(stored().obs).toEqual(PAST)
  })

  it('another sign-in\'s file: its observations are named and never added', async () => {
    window.localStorage.setItem(key(), logRecord(LOG))
    await boot()
    const text = await downloadFile()
    window.localStorage.clear()
    await reboot(OTHER_UID)
    await choose(text)
    const ask = within(panel()).getByRole('group', { name: /^Restore from daily-notes\.json\?/ })
    expect(within(ask).getByTestId('bk-plan-obs').textContent).toMatch(/^Not added: the readiness & market observations in this file belong to another sign-in\./)
    expect(window.localStorage.getItem(key(OTHER_UID))).toBeNull()
  })

  it('an unreadable log on this device is never written over, and is not put in a download', async () => {
    window.localStorage.setItem(key(), '{"v":1,"obs":[],"check":"tampered"}')
    await boot()
    expect(within(panel()).getByTestId('bk-obs-unreadable')).toBeTruthy()
    expect(within(panel()).getByRole('button', { name: 'Download daily notes & discipline' }).disabled).toBe(true)
    expect(window.localStorage.getItem(key())).toBe('{"v":1,"obs":[],"check":"tampered"}')
  })

  it('erase removes the observation log with the other device records', () => {
    window.localStorage.setItem(key(), logRecord(LOG))
    eraseDeviceEntries(window.localStorage, labStorageScope(UID))
    expect(window.localStorage.getItem(key())).toBeNull()
  })
})
