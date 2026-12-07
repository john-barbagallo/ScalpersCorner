// Trade Review Lab — automatic device copy (IndexedDB via fake-indexeddb): the daily journey through reloads,
// startup gating, corrupt copies, other tabs and the sign-out flag. SYNTHETIC rows only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import TradeReviewLab, { labReducer, labInitial, legacyOfferAllowed, persistenceOptions } from './TradeReviewLab.jsx'
import { hasUnsavedReview } from './labBridge.js'
import { createAutosave } from '../../review/autosave.js'
import { openLocalHistory, quarantineCount, LEGACY_DB_NAME } from '../../review/localHistory.js'
import { labStorageScope, scopeDbName } from '../../review/storageScope.js'
import { SYNTHETIC_CSV, BODY, toCsv } from '../../test/fixtures/review/fixtures.js'
import { parsePerformanceCsv } from '../../review/performance.js'
import { prepareArchive } from '../../review/archive.js'
import { buildPackage } from '../../review/package.js'
import { emptyState } from '../../review/store.js'
import { importText } from '../../test/fixtures/review/fixtures.js'

let fetchSpy, logs
beforeEach(() => {
  // the device copy updates the Lab from IndexedDB callbacks (outside React's act); this suite waits for the DOM instead
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((k) => vi.spyOn(console, k))
  logs.push(vi.spyOn(Storage.prototype, 'setItem'), vi.spyOn(Storage.prototype, 'getItem')) // IndexedDB only — no localStorage
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  expect(fetchSpy).not.toHaveBeenCalled()
  for (const l of logs) expect(l).not.toHaveBeenCalled() // no console output (no trade records), no localStorage
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// real (fake-)IndexedDB transactions and several full Lab mounts per test: allow for a loaded test machine
vi.setConfig({ testTimeout: 30000 })

let chanN = 0
const DB = 'tcrl-preview' // one scoped database (storageScope.js)
// one "browser profile": a fake IndexedDB + a BroadcastChannel name shared by every Lab mounted on it
const profile = () => { const idb = new IDBFactory(); const name = 'lab-test-' + (++chanN); return { idb, mk: () => () => createAutosave({ idb, dbName: DB, channel: new BroadcastChannel(name), commit: 'test' }) } }
const csvFile = (text, name = 'Performance.csv') => new File([text], name, { type: 'text/csv' })
const live = () => document.querySelector('.lab-live')
const chip = () => document.querySelector('.lab-save').textContent
const view = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const card = (id) => document.getElementById(`lab-idea-${id}`)
function typeAndLeave(label, value) { const el = screen.getByLabelText(label); fireEvent.change(el, { target: { value } }); fireEvent.blur(el) }
async function importCsv(text, name) {
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [csvFile(text, name)] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const savedOnDevice = () => waitFor(() => expect(chip()).toMatch(/^Saved on this device · \d{2}:\d{2}/), { timeout: 10000 })
// StrictMode, as in the app: effects run twice in development and the device copy must survive that
async function mount(p) {
  const r = render(<StrictMode><TradeReviewLab defaultOpen createPersistence={p.mk()} /></StrictMode>)
  await waitFor(() => expect(document.querySelector('.lab-booting')).toBeNull(), { timeout: 10000 })
  return r
}

// first day = rows before 03/09; the next export overlaps it and adds the rest
const FIRST = toCsv(BODY.filter((r) => !/03\/(09|10)\/2026/.test(r)))
const tripsShown = () => { view('Backup & restore'); return document.querySelector('.hist-accts').textContent }

describe('the daily journey: import -> autosave -> reload -> restore -> overlapping import -> reload', () => {
  it('keeps the history, ideas, notes and fees exactly where they were', async () => {
    const p = profile()
    let u = await mount(p)
    expect(chip()).toBe('Nothing to save yet')
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(FIRST, 'mon.csv')
    await savedOnDevice()
    expect(hasUnsavedReview()).toBe(false) // saved on this device: signing out loses nothing
    // Review-wide mobile UX (2026-11-23): everything saved -> the bar is calm (scrolls with the page), never pinned over it,
    // even though the importer section now sits between the history block and the bar
    expect(document.querySelector('.lab-bar').className).toMatch(/(^| )lab-bar--calm( |$)/)
    expect(document.querySelector('.lab-bar').className).not.toMatch(/lab-bar--pinned/)
    expect(document.querySelector('.lab-ctx').nextElementSibling.classList.contains('lab-bar')).toBe(false)
    view('Trade setups')
    fireEvent.click(screen.getAllByRole('button', { name: 'Same setup' })[0])
    fireEvent.click(within(card('I1')).getByRole('button', { name: /thesis & notes/ }))
    typeAndLeave('Thesis I1', 'ES long toward previous RTH high')
    await savedOnDevice()
    const firstSummary = tripsShown()
    u.unmount() // = closing the tab / reloading

    u = await mount(p)
    await waitFor(() => expect(live().textContent).toMatch(/restored from this device/), { timeout: 10000 })
    expect(tripsShown()).toBe(firstSummary)
    expect(chip()).toMatch(/^Saved on this device/)
    view('Backup & restore')
    await importCsv(SYNTHETIC_CSV, 'tue.csv') // overlapping export: the earlier rows again + the new day
    await savedOnDevice()
    view('Daily review')
    typeAndLeave('Fees for 2026-03-03', '24.80')
    await savedOnDevice()
    const secondSummary = tripsShown()
    expect(secondSummary).not.toBe(firstSummary)
    u.unmount()

    await mount(p)
    await waitFor(() => expect(live().textContent).toMatch(/restored from this device/), { timeout: 10000 })
    expect(tripsShown()).toBe(secondSummary)
    view('Trade setups')
    fireEvent.click(within(card('I1')).getByRole('button', { name: /thesis & notes/ }))
    expect(screen.getByLabelText('Thesis I1').value).toBe('ES long toward previous RTH high')
    view('Daily review')
    expect(screen.getByLabelText('Fees for 2026-03-03').value).toBe('24.80')
    view('Backup & restore')
    const files = document.getElementById('lab-panel-save').textContent
    expect(files).toMatch(/mon\.csv/)
    expect(files).toMatch(/tue\.csv/)
  })

  it('a duplicate daily CSV changes nothing; a conflicting one is saved with its conflict and stays unreconciled', async () => {
    const p = profile()
    let u = await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'a.csv')
    await savedOnDevice()
    view('Backup & restore')
    await importCsv(SYNTHETIC_CSV, 'a-again.csv')
    expect(live().textContent).toMatch(/already imported \(identical file\)/)
    const lines = SYNTHETIC_CSV.split('\n')
    // the same fill pair with a different exit time = a conflict (same lot id, different content)
    const f = lines[1].split(',')
    f[11] = f[11].replace(/:00$/, ':01')
    const edited = [lines[0], f.join(','), ''].join('\n')
    expect(parsePerformanceCsv(edited, { importId: 'x', fileName: 'x', accountLabel: 'Eval A', timeZone: 'America/New_York' }).ok).toBe(true)
    await importCsv(edited, 'edited.csv')
    await savedOnDevice()
    u.unmount()
    await mount(p)
    await waitFor(() => expect(live().textContent).toMatch(/1 conflict still to resolve/))
    expect(document.querySelector('.lab-save--fail').textContent).toBe('Not reconciled')
  })
})

describe('portable files beside the device copy', () => {
  it('restoring a history file over the device history asks first; then the device copy holds the history from the file', async () => {
    const p = profile()
    let u = await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'a.csv')
    await savedOnDevice()
    // a backup file of a different history (another account), as saved from another browser
    const other = importText(emptyState(), FIRST, { fileName: 'b.csv', accountLabel: 'Funded B' }).state
    const { text } = prepareArchive(other, { archiveId: 'th-' + 'd'.repeat(32), revision: 4, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }, {})
    view('Backup & restore')
    fireEvent.change(screen.getByLabelText('Trading history file'), { target: { files: [new File([text], 'history.json', { type: 'application/json' })] } })
    const ask = await screen.findByText(/Replace this session with the history file/)
    expect(ask.closest('.hist-replace').textContent).toMatch(/history saved on this device is replaced by it too/)
    expect(tripsShown()).toMatch(/Eval A/) // nothing replaced before the decision
    // a DIFFERENT history: Replace waits for an explicit confirmation (restore identity warning, 2026-10-18)
    expect(ask.closest('.hist-replace').textContent).toMatch(/This file is a DIFFERENT history/)
    // the device copy has no file save time: none is invented (browser check found 'saved Dec 31, 1969')
    expect(ask.closest('.hist-replace').textContent).toMatch(/Into.*· history th-[0-9a-f]{4}…[0-9a-f]{4} · revision \d+This file/)
    expect(ask.closest('.hist-replace').textContent).not.toMatch(/19[67]\d/)
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(tripsShown()).toMatch(/Eval A/)
    fireEvent.click(screen.getByRole('checkbox', { name: /I have checked which history this file is/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(tripsShown()).toMatch(/Funded B/))
    await savedOnDevice()
    u.unmount()
    await mount(p)
    await waitFor(() => expect(live().textContent).toMatch(/restored from this device/), { timeout: 10000 })
    expect(tripsShown()).toMatch(/Funded B/)
    expect(tripsShown()).not.toMatch(/Eval A/)
  })

  it('cancelling a restore of a different history leaves the device copy exactly as it was (after a reload too)', async () => {
    const p = profile()
    const u = await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'a.csv')
    await savedOnDevice()
    const other = importText(emptyState(), FIRST, { fileName: 'b.csv', accountLabel: 'Funded B' }).state
    const { text } = prepareArchive(other, { archiveId: 'th-' + 'e'.repeat(32), revision: 2, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }, {})
    view('Backup & restore')
    fireEvent.change(screen.getByLabelText('Trading history file'), { target: { files: [new File([text], 'history.json', { type: 'application/json' })] } })
    const ask = await screen.findByText(/Replace this session with the history file/)
    fireEvent.click(within(ask.closest('.hist-replace')).getByRole('button', { name: 'Cancel' }))
    expect(document.querySelector('.hist-replace')).toBeNull()
    u.unmount()
    await mount(p)
    await waitFor(() => expect(live().textContent).toMatch(/restored from this device/), { timeout: 10000 })
    expect(tripsShown()).toMatch(/Eval A/)
    expect(tripsShown()).not.toMatch(/Funded B/)
  })

  it('a saved review (smaller package) still loads, and its decisions are then saved on the device', async () => {
    const p = profile()
    const u = await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'a.csv')
    await savedOnDevice()
    const st = importText(emptyState(), SYNTHETIC_CSV, { fileName: 'a.csv', accountLabel: 'Eval A' }).state
    // V1.3 (D5): whole-history figures typed in an earlier version travel with the package and are kept as typed
    const pkg = buildPackage({ ...st, external: { ...st.external, reportGrossCents: 100, reportNote: 'from the saved review' } }, '2026-10-14T20:00:00.000Z')
    view('Backup & restore')
    fireEvent.change(screen.getAllByLabelText(/Saved review file/)[0], { target: { files: [new File([JSON.stringify(pkg)], 'review.json', { type: 'application/json' })] } })
    const replace = await screen.findAllByRole('button', { name: 'Replace' }).catch(() => [])
    if (replace.length) fireEvent.click(replace[0])
    await waitFor(() => expect(live().textContent).toMatch(/Saved review loaded/))
    await savedOnDevice()
    u.unmount()
    await mount(p)
    view('Overview')
    await waitFor(() => expect(screen.getByTestId('lab-whole-history-figures').textContent).toMatch(/Your note: from the saved review/))
    expect(screen.getByTestId('lab-whole-history-figures').textContent).toMatch(/you typed \+?\$1\.00/)
  })
})

describe('startup restore', () => {
  it('edits cannot race the startup read: the Lab shows "Opening…" and offers no import until it finishes', async () => {
    let release
    const gate = new Promise((r) => { release = r })
    const p = profile()
    const ctl = p.mk()()
    const start = ctl.start
    ctl.start = async () => { await gate; return start() }
    render(<TradeReviewLab defaultOpen createPersistence={() => ctl} />)
    expect(screen.getByText(/Opening the trading history saved on this device/)).toBeTruthy()
    expect(screen.queryByLabelText('Performance CSV file')).toBeNull()
    expect(chip()).toBe('Opening saved history…')
    release()
    await waitFor(() => expect(screen.getByLabelText('Performance CSV file')).toBeTruthy())
  })

  it('reducer: every history-changing action is refused while the startup read is running', () => {
    const s = labInitial('starting')
    for (const a of [{ type: 'import', parsed: { ok: true, lots: [], warnings: [] }, meta: { importId: 'x' } }, { type: 'dayFee', day: '2026-01-01', cents: 1 }, { type: 'clear' }, { type: 'external', patch: {} }]) {
      expect(labReducer(s, a)).toBe(s)
    }
    expect(labReducer(s, { type: 'booted' }).boot).toBe('ready')
  })

  it('a corrupt device copy is explained and left untouched; keeping this history sets it aside, never deletes it', async () => {
    const p = profile()
    const o = await openLocalHistory(p.idb, DB)
    const bad = { id: 'current', storeSchema: 1, localRevision: 3, archiveText: '{"kind":"trading-cockpit/trading-hist', archiveId: 'x', payloadSha256: 'y', savedAt: 'z' }
    await new Promise((r) => { const tx = o.db.transaction(['history'], 'readwrite'); tx.objectStore('history').put(bad); tx.oncomplete = r })
    o.db.close()
    await mount(p)
    expect(chip()).toBe('Not saving: device copy unreadable')
    expect(screen.getByText(/could not be opened/).closest('.dev-note').textContent).toMatch(/not complete JSON.*not been changed or deleted/s)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    const o2 = await openLocalHistory(p.idb, DB)
    const still = await new Promise((r) => { const g = o2.db.transaction(['history']).objectStore('history').get('current'); g.onsuccess = () => r(g.result) })
    expect(still).toEqual(bad) // autosave did not write over it
    expect(hasUnsavedReview()).toBe(true) // nothing of this tab is saved anywhere yet
    fireEvent.click(screen.getByRole('button', { name: 'Keep this history on this device' }))
    await savedOnDevice()
    expect(await quarantineCount(o2.db)).toBe(1)
    o2.db.close()
  })
})

describe('two tabs on one device', () => {
  it('the older tab stops saving (fail closed) and can load the newer history after confirming', async () => {
    const p = profile()
    const a = render(<TradeReviewLab defaultOpen createPersistence={p.mk()} />, { container: document.body.appendChild(document.createElement('div')) })
    await waitFor(() => expect(a.container.querySelector('.lab-booting')).toBeNull())
    const b = render(<TradeReviewLab defaultOpen createPersistence={p.mk()} />, { container: document.body.appendChild(document.createElement('div')) })
    await waitFor(() => expect(b.container.querySelector('.lab-booting')).toBeNull())
    const inA = within(a.container), inB = within(b.container)
    // tab B types an account and changes a report figure without saving it yet — then tab A imports and saves
    fireEvent.change(inA.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    const before = a.container.querySelector('.lab-live').textContent
    fireEvent.change(inA.getByLabelText('Performance CSV file'), { target: { files: [csvFile(SYNTHETIC_CSV)] } })
    await waitFor(() => expect(a.container.querySelector('.lab-live').textContent).not.toBe(before))
    await waitFor(() => expect(a.container.querySelector('.lab-save').textContent).toMatch(/^Saved on this device/))
    // B had nothing unsaved: it picks up A's history
    await waitFor(() => expect(b.container.querySelector('.lab-live').textContent).toMatch(/Updated with the history saved in another tab/))
    // now B edits while A's next save is announced -> whichever saves second against a stale revision stops
    fireEvent.click(inA.getByRole('tab', { name: /^Daily review/ }))
    fireEvent.click(inB.getByRole('tab', { name: /^Daily review/ }))
    fireEvent.change(inA.getByLabelText('Fees for 2026-03-03'), { target: { value: '1.00' } }); fireEvent.blur(inA.getByLabelText('Fees for 2026-03-03'))
    fireEvent.change(inB.getByLabelText('Fees for 2026-03-03'), { target: { value: '2.00' } }); fireEvent.blur(inB.getByLabelText('Fees for 2026-03-03'))
    await waitFor(() => {
      const chips = [a, b].map((t) => t.container.querySelector('.lab-save').textContent)
      expect(chips.some((c) => /changed in another tab/.test(c))).toBe(true)
    }, { timeout: 10000 })
    const stale = [a, b].find((t) => /changed in another tab/.test(t.container.querySelector('.lab-save').textContent))
    const inS = within(stale.container)
    // a save that cannot happen pins the bar to the top until it is dealt with; the other tab's bar stays calm
    expect(stale.container.querySelector('.lab-bar').className).toMatch(/(^| )lab-bar--pinned( |$)/)
    fireEvent.click(inS.getByRole('button', { name: 'Load the latest saved history' }))
    fireEvent.click(inS.getByRole('button', { name: 'Discard and load the latest' }))
    await waitFor(() => expect(stale.container.querySelector('.lab-save').textContent).toMatch(/^Saved on this device/))
    await waitFor(() => expect(stale.container.querySelector('.lab-bar').className).toMatch(/(^| )lab-bar--calm( |$)/))
  })
})

describe('independent review fixes (UI)', () => {
  it('MEDIUM-2: text typed but not yet committed counts as unsaved (sign-out / leave warning) until it is committed and saved', async () => {
    const p = profile()
    await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    await savedOnDevice()
    view('Trade setups')
    fireEvent.click(screen.getAllByRole('button', { name: 'Same setup' })[0])
    await savedOnDevice()
    expect(hasUnsavedReview()).toBe(false)
    fireEvent.click(within(card('I1')).getByRole('button', { name: /thesis & notes/ }))
    fireEvent.change(screen.getByLabelText('Thesis I1'), { target: { value: 'typed, not yet committed' } })
    await waitFor(() => expect(hasUnsavedReview()).toBe(true))
    fireEvent.blur(screen.getByLabelText('Thesis I1'))
    await savedOnDevice()
    await waitFor(() => expect(hasUnsavedReview()).toBe(false))
  })

  it('MEDIUM-3: Clear offers the backup download whenever a device copy exists, and says the Lab cannot bring it back', async () => {
    const p = profile()
    await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    await savedOnDevice()
    view('Backup & restore')
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    const ask = screen.getByRole('group', { name: 'Confirm clearing the session' })
    expect(ask.textContent).toMatch(/cleared too, and the Lab cannot bring it back/)
    expect(within(ask).getByRole('button', { name: 'Save history first' })).toBeTruthy()
  })

  it('MEDIUM-3: with a damaged current copy, the readable previous version can be opened and kept', async () => {
    const p = profile()
    let u = await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(FIRST, 'mon.csv')
    await savedOnDevice()
    const firstSummary = tripsShown()
    view('Backup & restore')
    await importCsv(SYNTHETIC_CSV, 'tue.csv')
    await savedOnDevice()
    u.unmount()
    await new Promise((r) => setTimeout(r, 50)) // the deferred close
    const o = await openLocalHistory(p.idb, DB)
    await new Promise((r) => { const tx = o.db.transaction(['history'], 'readwrite'); const st = tx.objectStore('history'); const g = st.get('current'); g.onsuccess = () => st.put({ ...g.result, archiveText: g.result.archiveText.slice(0, 50) }); tx.oncomplete = r })
    o.db.close()
    u = await mount(p)
    expect(chip()).toBe('Not saving: device copy unreadable')
    const btn = await screen.findByRole('button', { name: 'Open the previous version' })
    fireEvent.click(btn)
    await waitFor(() => expect(live().textContent).toMatch(/Previous version opened in this tab/))
    expect(tripsShown()).toBe(firstSummary)
    expect(hasUnsavedReview()).toBe(true) // not on the device yet
    fireEvent.click(screen.getByRole('button', { name: 'Keep this history on this device' }))
    await savedOnDevice()
    u.unmount()
    await mount(p)
    await waitFor(() => expect(live().textContent).toMatch(/restored from this device/), { timeout: 10000 })
    expect(tripsShown()).toBe(firstSummary)
  })
})

describe('re-review fixes (UI)', () => {
  it('a hostile stored value (BigInt) never leaves the Lab on "Opening…": it is explained as unreadable', async () => {
    const p = profile()
    const o = await openLocalHistory(p.idb, DB)
    await new Promise((r) => { const tx = o.db.transaction(['history'], 'readwrite'); tx.objectStore('history').put({ id: 'current', storeSchema: 9n }); tx.oncomplete = r })
    o.db.close()
    await mount(p)
    expect(chip()).toBe('Not saving: device copy unreadable')
    expect(screen.getByLabelText('Performance CSV file')).toBeTruthy() // edits are not blocked
  })
})

describe('per-user device copy (UI)', () => {
  // the Lab keyed by scope exactly as App.jsx keys it; scopes are digests of synthetic uids
  let k = 0
  function Switch({ idb, scopes, who }) {
    const scope = scopes[who]
    return <TradeReviewLab key={scope} defaultOpen storageScope={scope} createPersistence={(sc) => createAutosave({ idb, scope: sc, commit: 'test', storageManager: null })} />
  }
  const setup = () => {
    k += 1
    const idb = new IDBFactory()
    const scopes = { A: labStorageScope(`ui-user-a-${k}`), B: labStorageScope(`ui-user-b-${k}`) }
    return { idb, scopes }
  }
  const booted = () => waitFor(() => expect(document.querySelector('.lab-booting')).toBeNull(), { timeout: 10000 })

  it('A imports -> sign out -> B sees nothing of A -> back to A restores A', async () => {
    const { idb, scopes } = setup()
    const v = render(<StrictMode><Switch idb={idb} scopes={scopes} who="A" /></StrictMode>)
    await booted()
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'a.csv')
    await savedOnDevice()
    v.rerender(<StrictMode><Switch idb={idb} scopes={scopes} who="B" /></StrictMode>)
    await booted()
    expect(chip()).toBe('Nothing to save yet')
    expect(document.body.textContent).not.toMatch(/Eval A|a\.csv/)
    expect(hasUnsavedReview()).toBe(false)
    v.rerender(<StrictMode><Switch idb={idb} scopes={scopes} who="A" /></StrictMode>)
    await booted()
    await waitFor(() => expect(live().textContent).toMatch(/restored from this device/), { timeout: 10000 })
    expect(tripsShown()).toMatch(/Eval A/)
  })

  it('legacy copy: offered, never claimed; "not mine" is remembered; importing saves it for this user only', async () => {
    const { idb, scopes } = setup()
    const st = importText(emptyState(), FIRST, { fileName: 'old.csv', accountLabel: 'Old account' }).state
    const { text, archive } = prepareArchive(st, { archiveId: 'th-' + 'f'.repeat(32), revision: 2, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }, {})
    await new Promise((res) => {
      const q = idb.open(LEGACY_DB_NAME, 1)
      q.onupgradeneeded = () => q.result.createObjectStore('history', { keyPath: 'id' })
      q.onsuccess = () => { const tx = q.result.transaction(['history'], 'readwrite'); tx.objectStore('history').put({ id: 'current', storeSchema: 1, localRevision: 2, archiveText: text, archiveId: archive.archiveId, payloadSha256: archive.manifest.payloadSha256 }); tx.oncomplete = () => { q.result.close(); res() } }
    })
    const v = render(<StrictMode><Switch idb={idb} scopes={scopes} who="B" /></StrictMode>)
    await booted()
    const offer = await screen.findByText(/An earlier trading history was found on this browser/, {}, { timeout: 10000 })
    // neutral: no account names, counts or dates for whoever signs in first
    expect(offer.closest('.dev-note').textContent).not.toMatch(/Old account|trade|2026-/)
    expect(offer.closest('.dev-note').textContent).toMatch(/Import it only if it is yours/)
    expect(chip()).toBe('Nothing to save yet') // not claimed
    fireEvent.click(screen.getByRole('button', { name: /It is not mine/ }))
    await waitFor(() => expect(screen.queryByText(/An earlier trading history was found/)).toBeNull())
    v.rerender(<StrictMode><Switch idb={idb} scopes={scopes} who="A" /></StrictMode>)
    await booted()
    await screen.findByText(/An earlier trading history was found on this browser/, {}, { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: 'Import it into my history…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Import it' }))
    await waitFor(() => expect(live().textContent).toMatch(/earlier history found on this browser was imported/))
    await savedOnDevice()
    expect(tripsShown()).toMatch(/Old account/)
    v.rerender(<StrictMode><Switch idb={idb} scopes={scopes} who="B" /></StrictMode>) // B declined: still nothing
    await booted()
    expect(chip()).toBe('Nothing to save yet')
    expect(screen.queryByText(/An earlier trading history was found/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/Old account/)
  })
})

describe('the unscoped legacy copy belongs to the owner (auth review M1, release prep)', () => {
  it('offered only to the current original history of a backend-proven owner', () => {
    expect(legacyOfferAllowed('h-primary', false, true)).toBe(true)
    expect(legacyOfferAllowed('h-primary', false, false)).toBe(false) // another account, or an unproven / offline start
    expect(legacyOfferAllowed('h-primary', false, undefined)).toBe(false)
    expect(legacyOfferAllowed('h-primary', true, true)).toBe(false) // archived
    expect(legacyOfferAllowed('h-0123456789abcdef', false, true)).toBe(false) // a started-fresh history
  })
  it('the Lab passes it explicitly on every path (createAutosave would otherwise default to offering it)', () => {
    const scope = labStorageScope('synthetic-member')
    expect(persistenceOptions(scope, 'h-primary', { archived: false, ownerProven: false }).legacy).toBe(false)
    expect(persistenceOptions(scope, 'h-primary', { archived: false, ownerProven: true }).legacy).toBe(true)
    expect(persistenceOptions(scope, 'h-primary').legacy).toBe(false)
    expect(persistenceOptions(scope, null, { ownerProven: true }).legacy).toBe(false) // no history
  })
  it('a non-owner on a browser holding the legacy copy is never offered it (real autosave over fake IndexedDB)', async () => {
    const idb = new IDBFactory()
    const st = importText(emptyState(), FIRST, { fileName: 'old.csv', accountLabel: 'Owner old account' }).state
    const { text, archive } = prepareArchive(st, { archiveId: 'th-' + 'd'.repeat(32), revision: 1, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }, {})
    await new Promise((res) => {
      const q = idb.open(LEGACY_DB_NAME, 1)
      q.onupgradeneeded = () => q.result.createObjectStore('history', { keyPath: 'id' })
      q.onsuccess = () => { const tx = q.result.transaction(['history'], 'readwrite'); tx.objectStore('history').put({ id: 'current', storeSchema: 1, localRevision: 1, archiveText: text, archiveId: archive.archiveId, payloadSha256: archive.manifest.payloadSha256 }); tx.oncomplete = () => { q.result.close(); res() } }
    })
    const offer = async (ownerProven) => {
      const scope = labStorageScope(ownerProven ? 'synthetic-owner' : 'synthetic-member')
      const a = createAutosave({ ...persistenceOptions(scope, 'h-primary', { ownerProven }), idb, channel: null, storageManager: null })
      await a.start()
      const o = await a.legacyOffer()
      await a.close()
      return o
    }
    expect(await offer(false)).toBeNull()
    const o = await offer(true)
    expect(o).not.toBeNull()
    // the owner declines ("It is not mine"): remembered in the OWNER's own database; the legacy copy itself is untouched
    const ownerScope = labStorageScope('synthetic-owner')
    const a = createAutosave({ ...persistenceOptions(ownerScope, 'h-primary', { ownerProven: true }), idb, channel: null, storageManager: null })
    await a.start()
    expect(await a.decideLegacy('declined', o.fingerprint)).toBe(true)
    expect(await a.legacyOffer()).toBeNull()
    await a.close()
    const kept = await new Promise((res) => { const q = idb.open(LEGACY_DB_NAME); q.onsuccess = () => { const g = q.result.transaction(['history']).objectStore('history').get('current'); g.onsuccess = () => { q.result.close(); res(g.result) } } })
    expect(kept && kept.archiveText).toBe(text)
    // and the member's database holds no decision and no copy of it
    const m = await openLocalHistory(idb, scopeDbName(labStorageScope('synthetic-member')))
    const mine = await new Promise((res) => { const g = m.db.transaction(['history']).objectStore('history').getAll(); g.onsuccess = () => res(g.result) })
    m.db.close()
    expect(JSON.stringify(mine)).not.toMatch(/Owner old account/)
  })
})

describe('legacy import whose save does not commit (UI)', () => {
  it('LOW-2: "imported" is recorded only after the import is saved; a conflicting save keeps the offer', async () => {
    const idb = new IDBFactory()
    const scope = labStorageScope('ui-legacy-conflict-user')
    const st = importText(emptyState(), FIRST, { fileName: 'old.csv', accountLabel: 'Old account' }).state
    const legacyRec = (() => { const { text, archive } = prepareArchive(st, { archiveId: 'th-' + 'c'.repeat(32), revision: 2, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }, {}); return { id: 'current', storeSchema: 1, localRevision: 2, archiveText: text, archiveId: archive.archiveId, payloadSha256: archive.manifest.payloadSha256 } })()
    await new Promise((res) => {
      const q = idb.open(LEGACY_DB_NAME, 1)
      q.onupgradeneeded = () => q.result.createObjectStore('history', { keyPath: 'id' })
      q.onsuccess = () => { const tx = q.result.transaction(['history'], 'readwrite'); tx.objectStore('history').put(legacyRec); tx.oncomplete = () => { q.result.close(); res() } }
    })
    // no cross-tab channel: this tab cannot learn that another tab saved, so its save will hit the revision check
    render(<TradeReviewLab defaultOpen storageScope={scope} createPersistence={(sc) => createAutosave({ idb, scope: sc, channel: null, commit: 'test', storageManager: null })} />)
    await waitFor(() => expect(document.querySelector('.lab-booting')).toBeNull(), { timeout: 10000 })
    await screen.findByText(/An earlier trading history was found on this browser/, {}, { timeout: 10000 })
    // "another tab" of the same user saves a history first
    const other = createAutosave({ idb, scope, channel: null, commit: 'test', storageManager: null })
    await other.start()
    await other.request({ lab: importText(emptyState(), SYNTHETIC_CSV, { fileName: 'x.csv', accountLabel: 'Eval A' }).state, baseline: {} })
    await other.close()
    fireEvent.click(screen.getByRole('button', { name: 'Import it into my history…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Import it' }))
    await waitFor(() => expect(chip()).toMatch(/changed in another tab/), { timeout: 10000 })
    // nothing recorded; the offer is back
    expect(await screen.findByText(/An earlier trading history was found on this browser/)).toBeTruthy()
    const o = await openLocalHistory(idb, scopeDbName(scope))
    const decision = await new Promise((res) => { const g = o.db.transaction(['history']).objectStore('history').get('legacy-decision'); g.onsuccess = () => res(g.result) })
    o.db.close()
    expect(decision).toBeUndefined()
  })
})

describe('UX refinement: with the device copy working the backup file is secondary', () => {
  it('the save bar offers the backup as a secondary button; the last import line survives a reload', async () => {
    const p = profile()
    await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(FIRST, 'day1.csv')
    await savedOnDevice()
    const backup = screen.getByRole('button', { name: /Save trading history/ })
    expect(backup.className).toMatch(/lab-bar__save--backup/)
    expect(backup.className).not.toMatch(/\bprimary\b/)
    cleanup()
    await mount(p)
    await waitFor(() => expect(screen.getByLabelText('Last import').textContent).toMatch(/Last import: day1\.csv · Eval A/), { timeout: 10000 })
  })
})

describe('UX refinement: a failed save is said plainly and comes first', () => {
  it('headline, primary backup button and "Try again" as the next step; recovery saves again', async () => {
    const p = profile()
    await mount(p)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(FIRST, 'day1.csv')
    await savedOnDevice()
    expect(screen.getByText('Saved automatically in this browser, on this device only.')).toBeTruthy()
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    await importCsv(SYNTHETIC_CSV, 'day2.csv')
    await waitFor(() => expect(screen.getByText('Your latest changes are not saved on this device yet.')).toBeTruthy(), { timeout: 10000 })
    expect(screen.getByRole('button', { name: /Save trading history/ }).className).toMatch(/\bprimary\b/)
    expect(document.querySelector('.lab-next').textContent).toMatch(/the latest changes are not saved on this device/)
    put.mockRestore()
    fireEvent.click(within(document.querySelector('.lab-next')).getByRole('button', { name: 'Try again' }))
    await savedOnDevice()
    expect(screen.getByText('Saved automatically in this browser, on this device only.')).toBeTruthy()
  })
})
