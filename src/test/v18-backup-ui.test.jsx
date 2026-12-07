// V1.8 Local data resilience (App, SYNTHETIC notes only): More › Accounts & backup says what is saved where; the daily
// notes kept only in this browser are downloaded as one verified file and restored in a fresh browser; an existing
// browser keeps its own differing notes unless the owner then replaces exactly those; a damaged file changes nothing.
// Nothing is written to the cloud; nothing is logged.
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
const { readDayNotes, dayNotesRecord } = await import('../journal/dayNoteStore.js')
const { readFlat, flatRecord } = await import('../journal/flatStore.js')
const { goTool } = await import('./nav.js')

const UID = 'u-synthetic'
const noteKey = () => `tc-day-notes-${labStorageScope(UID)}`
const flatK = () => `tc-flat-checks-${labStorageScope(UID)}`
const at = (d, h = 21) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00Z`)
const NOTES = {
  'Sim Eval 1|2026-06-08': { plan: 'yes', text: 'Synthetic: waited for the open.', atMs: at('2026-06-08') },
  'Sim Eval 1|2026-06-09': { plan: 'no', text: 'Synthetic: gave back the morning.', atMs: at('2026-06-09') },
  'Sim Eval 2|2026-06-09': { plan: 'partly', text: '', atMs: at('2026-06-09', 22) },
}
const FLAT = { 'flat-v1|Sim Eval 1|ESM6|2026-06-01|2026-06-09|abc': { coverage: true, coverageAtMs: at('2026-06-10') } }
const WRITERS = [...['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips'].map((k) => fsMod[k]), shadowMod.submitCall, shadowMod.logExit]

let blobs, logs
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-10T02:00:00Z'))
  Element.prototype.scrollIntoView = vi.fn()
  window.localStorage.clear(); window.sessionStorage.clear()
  blobs = []
  // still a constructor (a subclass of the real URL): vitest 5's module runner builds `new URL(...)` for every dynamic import,
  // so a plain object here made the App's bundled-playbook import fail mid-test (SC-024); only the two statics are faked
  vi.stubGlobal('URL', class extends URL { static createObjectURL(b) { blobs.push(b); return 'blob:x' } static revokeObjectURL() {} })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  logs = ['log', 'info', 'warn', 'error'].map((k) => vi.spyOn(console, k))
  for (const w of WRITERS) w.mockClear()
})
afterEach(() => {
  cleanup()
  for (const w of WRITERS) expect(w).not.toHaveBeenCalled() // nothing goes to the cloud
  for (const l of logs) expect(l).not.toHaveBeenCalled() // no notes in the console
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks()
})

async function boot() {
  render(<App auth={{ user: { uid: UID, email: 'u@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  // the App's start-up work settles before the test moves on: the Research Library's playbook shows the bundled document
  // (a dynamic import, which under vitest 5 settles after a varying delay; waitFor keeps its update inside act). SC-024.
  await waitFor(() => expect(document.querySelector('.pb-hash')).not.toBe(null))
  goTool('Accounts & backup')
}
const notesPanel = () => screen.getByRole('region', { name: 'Daily notes & discipline' })
const choose = async (text, name = 'daily-notes.json') => {
  const input = within(notesPanel()).getByLabelText('Daily notes & discipline file to restore')
  await act(async () => { fireEvent.change(input, { target: { files: [new File([text], name, { type: 'application/json' })] } }) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
const stored = () => readDayNotes(window.localStorage.getItem(noteKey()))
async function downloadFile() {
  fireEvent.click(within(notesPanel()).getByRole('button', { name: 'Download daily notes & discipline' }))
  expect(blobs).toHaveLength(1)
  return new Promise((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blobs[0]) })
}

describe('what is saved where', () => {
  it('names each store, what it holds, how to back it up, and what to do before clearing or moving', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES))
    await boot()
    const w = screen.getByRole('region', { name: 'What is saved where' })
    expect(w.textContent).toMatch(/Trade history\s*This browser on this device/)
    expect(w.textContent).toMatch(/Daily notes & discipline\s*This browser on this device.*\(3 notes now\).*None of them are in the history files/)
    expect(w.textContent).toMatch(/Cloud Journal\s*The cloud, with your sign-in — on any device/)
    expect(w.textContent).toMatch(/Before clearing this site’s data, or moving to another browser or device:.*Download all histories and Download daily notes & discipline/)
    // the cloud export no longer claims to be "all data"
    expect(screen.queryByRole('button', { name: 'Export all data' })).toBe(null)
    expect(screen.getByRole('button', { name: 'Export cloud records' })).toBeTruthy()
    expect(document.querySelector('.export-panel').textContent).toMatch(/does not hold your trade histories or daily notes/)
    expect(within(notesPanel()).getByTestId('bk-notes-facts').textContent).toMatch(/3 daily notes across 2 account labels.*Last note saved Jun 9, 2026/)
  })
})

describe('daily notes: backup -> fresh browser -> restore -> compare', () => {
  it('a fresh browser gets back every note and flat answer exactly', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES))
    window.localStorage.setItem(flatK(), flatRecord(FLAT))
    await boot()
    const text = await downloadFile()
    expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Download started: daily-notes-2026-06-10-0200\.json — 3 daily notes and 1 flat-check answer/)
    cleanup(); window.localStorage.clear(); window.sessionStorage.clear() // a new browser
    await boot()
    expect(within(notesPanel()).getByTestId('bk-notes-facts').textContent).toMatch(/No daily notes on this device yet/)
    expect(within(notesPanel()).getByRole('button', { name: 'Download daily notes & discipline' }).disabled).toBe(true)
    await choose(text)
    const ask = within(notesPanel()).getByRole('group', { name: /Restore from daily-notes\.json/ })
    expect(ask.textContent).toMatch(/3 daily notes and 1 flat-check answer/)
    expect(ask.textContent).toMatch(/Sim Eval 1: 2 notes · Jun 8, 2026 → Jun 9, 2026/)
    expect(ask.textContent).toMatch(/3 notes will be added/)
    expect(stored()).toEqual({}) // nothing yet: the preview writes nothing
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 3 notes and 1 flat answer' }))
    expect(stored()).toEqual(NOTES)
    expect(readFlat(window.localStorage.getItem(flatK()))).toEqual(FLAT)
    expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Added 3 daily notes and 1 flat-check answer from daily-notes\.json\. Nothing already on this device was changed or removed\./)
    expect(within(notesPanel()).getByTestId('bk-notes-facts').textContent).toMatch(/3 daily notes across 2 account labels/)
  })
  it('an existing browser: new notes added, its own differing note kept; replacing it is a separate, named choice', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES))
    await boot()
    const text = await downloadFile()
    cleanup()
    const mine = { 'Sim Eval 1|2026-06-09': { plan: 'partly', text: 'Synthetic: my newer wording.', atMs: at('2026-06-10', 1) }, 'Sim Eval 3|2026-06-10': { plan: 'yes', text: 'only here', atMs: at('2026-06-10', 1) } }
    window.localStorage.setItem(noteKey(), dayNotesRecord(mine))
    await boot()
    await choose(text)
    const ask = within(notesPanel()).getByRole('group', { name: /Restore from/ })
    expect(ask.textContent).toMatch(/2 notes will be added/)
    expect(ask.textContent).toMatch(/1 record \(1 note\) differs from this device’s — yours is kept/)
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 2 notes' }))
    expect(stored()['Sim Eval 1|2026-06-09']).toEqual(mine['Sim Eval 1|2026-06-09'])
    expect(stored()['Sim Eval 3|2026-06-10']).toEqual(mine['Sim Eval 3|2026-06-10'])
    expect(Object.keys(stored())).toHaveLength(4)
    const diff = within(notesPanel()).getByRole('group', { name: /1 record in daily-notes\.json differs/ })
    expect(diff.textContent).toMatch(/Sim Eval 1 · Jun 9, 2026/)
    fireEvent.click(within(diff).getByRole('button', { name: 'Use the file’s version…' }))
    expect(stored()['Sim Eval 1|2026-06-09']).toEqual(mine['Sim Eval 1|2026-06-09']) // asking is not replacing
    fireEvent.click(within(diff).getByRole('button', { name: 'Replace 1 record' }))
    expect(stored()['Sim Eval 1|2026-06-09']).toEqual(NOTES['Sim Eval 1|2026-06-09'])
    expect(stored()['Sim Eval 3|2026-06-10']).toEqual(mine['Sim Eval 3|2026-06-10'])
    expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Replaced 1 record \(1 daily note\) .* Your other notes were not changed\./)
  })
  it('a damaged, altered or wrong file changes nothing and says why', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES))
    await boot()
    const text = await downloadFile()
    const before = window.localStorage.getItem(noteKey())
    for (const [bad, why] of [
      [text.replace('waited for the open', 'waited for the clos'), /checksum mismatch/],
      [text.slice(0, -20), /not complete JSON/],
      ['{"kind":"trading-cockpit/trading-history-archive"}', /trading history file/],
    ]) {
      await choose(bad, 'x.json')
      expect(within(notesPanel()).getByRole('alert').textContent).toMatch(why)
      expect(within(notesPanel()).getByRole('alert').textContent).toMatch(/Nothing was changed\./)
      expect(window.localStorage.getItem(noteKey())).toBe(before)
    }
  })
  it('a file already fully on this device: nothing to do, nothing written', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES))
    await boot()
    const text = await downloadFile()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    await choose(text)
    expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Everything in daily-notes\.json is already on this device\. Nothing was changed\./)
    expect(setItem.mock.calls.filter(([k]) => k === noteKey())).toEqual([])
  })
  it('the device refuses the write (storage full): reported, and nothing claimed as restored', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES))
    await boot()
    const text = await downloadFile()
    cleanup(); window.localStorage.clear()
    await boot()
    await choose(text)
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) { if (k === noteKey()) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v) })
    fireEvent.click(within(notesPanel()).getByRole('button', { name: /^Add 3 notes/ }))
    await waitFor(() => expect(within(notesPanel()).getByRole('alert').textContent).toMatch(/Not restored: this device refused to save them \(storage full or blocked\)\. Nothing was changed\./))
    expect(window.localStorage.getItem(noteKey())).toBe(null)
  })
})

describe('review: more than 400 notes are written beside the original key first (never lost on a failed write)', () => {
  it('the second key refusing the write leaves the device exactly as it was; with room, all 401 are kept', async () => {
    const many = {}
    for (let i = 0; i < 400; i++) many[`Sim Eval 1|${new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10)}`] = { plan: 'yes', text: `n${i}`, atMs: 1000 + i }
    window.localStorage.setItem(noteKey(), dayNotesRecord(many))
    await boot()
    const { prepareDeviceNotes } = await import('../backup/deviceNotes.js')
    const f = prepareDeviceNotes({ dayNotes: { 'Sim Eval 2|2026-06-09': { plan: 'no', text: 'newest', atMs: 99999999 } }, flatChecks: {} }, { createdAt: '2026-06-10T02:00:00.000Z', commit: 't' })
    await choose(f.text)
    const before = window.localStorage.getItem(noteKey())
    const moreKey = `tc-day-notes-more-${labStorageScope(UID)}`
    const real = Storage.prototype.setItem
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) { if (k === moreKey) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v) })
    fireEvent.click(within(notesPanel()).getByRole('button', { name: 'Add 1 note' }))
    await waitFor(() => expect(within(notesPanel()).getByRole('alert').textContent).toMatch(/Not restored: this device refused to save them/))
    expect(window.localStorage.getItem(noteKey())).toBe(before)
    expect(window.localStorage.getItem(moreKey)).toBe(null)
    spy.mockRestore()
    await choose(f.text)
    fireEvent.click(within(notesPanel()).getByRole('button', { name: 'Add 1 note' }))
    const { readAllDayNotes } = await import('../journal/dayNoteStore.js')
    expect(Object.keys(readAllDayNotes(window.localStorage.getItem(noteKey()), window.localStorage.getItem(moreKey)))).toHaveLength(401)
    expect(Object.keys(readDayNotes(window.localStorage.getItem(noteKey())))).toHaveLength(400) // what an older build reads
  })
})
