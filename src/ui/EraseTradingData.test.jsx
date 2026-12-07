// Erase dialog — inventory -> one typed confirmation -> run -> verified result -> content-free receipt. SYNTHETIC data.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor, act } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { labStorageScope } from '../review/storageScope.js'
import { EraseDialog, EraseLauncher, EraseLock } from './EraseTradingData.jsx'
import { createResetClient } from '../erase/resetClient.js'
import { inventoryLocal, readTombstone } from '../erase/local.js'
import { CONFIRM_PHRASE, CONFIRM_PHRASE_LOCAL } from '../erase/catalog.js'
import { seedTwoHistories, fakeResetServer } from '../test/fixtures/erase.js'

vi.setConfig({ testTimeout: 30000 })
const downloads = []
vi.mock('../export/download.js', () => ({ downloadText: (text, name) => downloads.push({ text, name }), exportFilename: (iso) => 'cockpit-export-' + String(iso).slice(0, 19).replace(/:/g, '') + '.json' }))
afterEach(() => { cleanup(); downloads.length = 0 })

const UA = 'synthetic-owner-a'
const A = labStorageScope(UA)
async function setup(mode = 'all', { shadow = 3, importOff = false, strictBackup = false } = {}) {
  const idb = new IDBFactory()
  await seedTwoHistories(idb, A)
  const f = fakeResetServer({ authUid: UA, owner: UA, importOff, strictBackup })
  f.seed(UA, 'journal', 4); f.seed(UA, 'shadow', shadow); f.seed(UA, 'fills', 0)
  f.seed('synthetic-other', 'journal', 2)
  const reauth = vi.fn(async (pw) => { if (pw !== 'synthetic-pw') throw new Error('auth/wrong-password') })
  const brokerReads = { poll: 0, refresh: 0 }
  const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: async () => { brokerReads.poll++; return f.pollBroker() }, refreshBroker: async () => { brokerReads.refresh++ }, reauthenticate: reauth, readAllForExport: f.readAllForExport })
  const onBegin = vi.fn()
  const onClose = vi.fn()
  render(<EraseDialog mode={mode} idb={idb} scope={A} cloud={mode === 'all' ? cloud : null} onBegin={onBegin} onClose={onClose} />)
  await screen.findByRole('table')
  return { idb, f, onBegin, onClose, reauth, brokerReads }
}
const dlg = () => screen.getByRole('dialog')
const phrase = () => within(dlg()).getByLabelText(/To erase permanently, type/)
const go = () => within(dlg()).getByRole('button', { name: /^(Erase permanently|Finish the reset)$/ })
const pw = () => within(dlg()).getByLabelText(/Your cockpit password/)
const flatBox = () => within(dlg()).getByRole('checkbox', { name: /I have no open position/ })
// §25 the REQUIRED backup: download it, then choose the saved file (the captured download's exact text)
export async function doBackup() {
  fireEvent.click(within(dlg()).getByRole('button', { name: /^Download the backup/ }))
  const input = await within(dlg()).findByLabelText(/Choose the saved file/)
  const saved = downloads.filter((d) => /^cockpit-export-/.test(d.name)).pop()
  const file = new File([saved.text], saved.name, { type: 'application/json' })
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }) })
  await within(dlg()).findByText(/^Backup verified/)
}
const confirmAll = async (password = 'synthetic-pw') => { await doBackup(); fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: password } }); if (!flatBox().checked) fireEvent.click(flatBox()) }

describe('erase dialog: before anything is deleted', () => {
  it('shows the inventory (counts only), what is kept and what cannot be erased', async () => {
    await setup('all')
    const rows = within(dlg()).getAllByRole('row').map((r) => r.textContent)
    expect(rows.find((t) => /Lab histories/.test(t))).toMatch(/2 histories, 4 trades.*Will be erased/)
    expect(rows.find((t) => /^Journal/.test(t))).toMatch(/4 entries.*Will be erased/)
    expect(rows.find((t) => /Shadow Ledger/.test(t))).toMatch(/3 events.*Kept — pending the Shadow Ledger ruling/)
    expect(rows.find((t) => /broker fills/.test(t))).toMatch(/empty.*Already empty/)
    expect(dlg().textContent).not.toMatch(/Not everything can be erased from the app/)
    expect(dlg().textContent).toMatch(/Kept: sign-in, settings, trading rules, indicators, broker accounts, Shadow Ledger and its paper trades \(pending the ruling\)\. Not reached: other devices, downloaded files, F: drive backups\./)
    expect(dlg().textContent).toMatch(/your cloud Journal and saved broker fills/) // a list joined with "and" (UX L6)
    expect(dlg().getAttribute('aria-describedby')).toBe('erase-dlg-desc')
    expect(dlg().textContent).toMatch(/by the server/)
    expect(dlg().textContent).toMatch(/Other devices keep their own Lab copies until they next open the cockpit/)
    expect(dlg().textContent).toMatch(/offline backups/)
    expect(dlg().textContent).toMatch(/A verified backup of your cloud records is required first/)
    expect(dlg().textContent).toMatch(/your sign-in/)
    expect(dlg().textContent).toMatch(/files you downloaded/)
    expect(dlg().textContent).not.toMatch(/ESZ6|Eval 2|5000/) // no trade content in the inventory
  })
  it('the button stays disabled until the exact phrase is typed; Cancel deletes nothing', async () => {
    const { idb, f, onClose, onBegin } = await setup('all')
    expect(go()).toBeDisabled()
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE.toLowerCase() } })
    expect(go()).toBeDisabled()
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE_LOCAL } })
    expect(go()).toBeDisabled()
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } })
    expect(go()).toBeDisabled() // the password is needed too (the server requires a fresh sign-in)
    fireEvent.change(pw(), { target: { value: 'synthetic-pw' } })
    expect(go()).toBeDisabled() // and the "no open position" statement (F-M2)
    expect(dlg().textContent).toMatch(/confirm you have no open position to continue/)
    fireEvent.click(flatBox())
    expect(go()).toBeDisabled() // §25: and the verified backup
    expect(dlg().textContent).toMatch(/make and check the backup first/)
    await doBackup()
    expect(go()).toBeEnabled()
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(onBegin).not.toHaveBeenCalled()
    expect(f.countOf(UA, 'journal')).toBe(4)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('device mode lists only this device and asks for its own phrase', async () => {
    await setup('device')
    expect(within(dlg()).getByRole('table').textContent).not.toMatch(/Shadow Ledger|Journal|fills/)
    expect(dlg().textContent).toMatch(/cloud Journal, Shadow Ledger \(paper trades included\) and saved fills are kept/)
    expect(within(dlg()).queryByLabelText(/Your cockpit password/)).toBeNull()
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } })
    expect(go()).toBeDisabled()
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE_LOCAL } })
    expect(go()).toBeEnabled()
  })
})

describe('erase dialog: run and result', () => {
  it('re-authenticates, the SERVER erases the cloud, then the tab locks and this device is erased; receipt is content-free', async () => {
    const { idb, f, onBegin, reauth } = await setup('all')
    let serverAtBegin = null
    onBegin.mockImplementation(() => { serverAtBegin = f.calls.filter((c) => c.action === 'reset').length })
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText('Every targeted store was read back empty.', {}, { timeout: 8000 })
    expect(reauth).toHaveBeenCalledWith('synthetic-pw')
    expect(onBegin).toHaveBeenCalledTimes(1)
    expect(serverAtBegin).toBe(1) // the server answered before this tab locked (a refusal would never lock)
    const rows = within(dlg()).getAllByRole('row').map((r) => r.textContent)
    expect(rows.find((t) => /^Journal/.test(t))).toMatch(/40Erased — read back empty/)
    expect(rows.find((t) => /Shadow Ledger/.test(t))).toBeUndefined() // kept, not part of the erase
    expect(f.countOf(UA, 'shadow')).toBe(3)
    expect(f.countOf(UA, 'journal')).toBe(0)
    expect(f.countOf('synthetic-other', 'journal')).toBe(2)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(0)
    expect(dlg().textContent).toMatch(/Other browsers and devices are NOT erased by this/)
    fireEvent.click(within(dlg()).getByRole('button', { name: /Download receipt/ }))
    const receipts = downloads.filter((d) => !/^cockpit-export-/.test(d.name)) // the backup was downloaded before (§25)
    expect(receipts).toHaveLength(1)
    const rec = JSON.parse(receipts[0].text)
    expect(rec).toMatchObject({ kind: 'trading-cockpit/erase-receipt', complete: true, mode: 'all', generation: 1, crossDevice: 'recorded' })
    expect(receipts[0].text).not.toMatch(/synthetic|ESZ6|Eval|u-[0-9a-f]{32}|pw/)
    expect((await readTombstone(idb, A)).phase).toBe('done')
  })
  it('a wrong password: nothing erased, nothing locked, the password field is cleared', async () => {
    const { idb, f, onBegin } = await setup('all')
    await confirmAll('wrong')
    fireEvent.click(go())
    const err = await within(dlg()).findByText(/That password was not accepted. Nothing was erased/)
    expect(onBegin).not.toHaveBeenCalled()
    expect(pw().value).toBe('')
    // UX M1: the error is AT the field, tied to it, and focus is moved there
    expect(err.id).toBe('erase-password-err')
    expect(pw().getAttribute('aria-invalid')).toBe('true')
    expect(pw().getAttribute('aria-describedby')).toBe('erase-password-err')
    await waitFor(() => expect(document.activeElement).toBe(pw()))
    expect(f.calls.some((c) => c.action === 'reset')).toBe(false)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('the server refuses (sign-in too old): nothing erased, nothing locked, the reason is shown', async () => {
    const { idb, f, onBegin } = await setup('all')
    f.fail({ refuse: 'reauth-required' })
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText(/The server needs a sign-in from the last 5 minutes/, {}, { timeout: 8000 })
    expect(pw().getAttribute('aria-invalid')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(pw()))
    expect(onBegin).not.toHaveBeenCalled()
    expect(f.countOf(UA, 'journal')).toBe(4)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
    expect((await readTombstone(idb, A)).none).toBe(true)
  })
  it('something added after the trader looked: nothing erased, new counts shown, phrase cleared', async () => {
    const { f, idb } = await setup('all')
    await confirmAll() // the backup holds the 4 entries shown
    f.seed(UA, 'journal', 1) // then another tab adds one
    fireEvent.click(go())
    await within(dlg()).findByText(/Something was added since you looked/, {}, { timeout: 8000 })
    expect(dlg().textContent).toMatch(/Type the phrase and your password again/)
    expect(phrase().value).toBe('')
    expect(within(dlg()).getAllByRole('row').map((r) => r.textContent).find((t) => /^Journal/.test(t))).toMatch(/was 4 entries → now 5 entries/)
    expect(f.countOf(UA, 'journal')).toBe(5)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('server incomplete: "Not complete" with Retry; retry (password again) resumes the same server reset and finishes', async () => {
    const { f } = await setup('all', { shadow: 0 })
    f.fail('incomplete')
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText(/Not complete: 1 targeted store could not be verified empty/, {}, { timeout: 8000 })
    expect(dlg().textContent).toMatch(/the server could not confirm it empty/)
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Retry the erase…' }))
    await within(dlg()).findByText(/The counts below are what is left now/)
    await waitFor(() => expect(within(dlg()).getAllByRole('row').map((r) => r.textContent).find((t) => /^Journal/.test(t))).toMatch(/2 entries/))
    expect(dlg().textContent).toMatch(/A reset of your cloud records did not finish. Erasing now continues it./)
    expect(phrase().value).toBe(CONFIRM_PHRASE)
    expect(within(dlg()).queryByRole('button', { name: 'Cancel' })).toBeNull() // the cockpit is locked: no way back
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Back to the result' })) // a way out without retrying
    expect(dlg().textContent).toMatch(/Not complete/)
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Retry the erase…' }))
    await waitFor(() => expect(within(dlg()).getAllByRole('row').map((r) => r.textContent).find((t) => /^Journal/.test(t))).toMatch(/2 entries/))
    fireEvent.change(pw(), { target: { value: 'synthetic-pw' } })
    expect(go()).toBeDisabled() // §25: the first backup held 4 entries — the resume needs a backup of what is left
    await doBackup()
    fireEvent.click(go())
    await within(dlg()).findByText('Every targeted store was read back empty.', {}, { timeout: 8000 })
    const ids = f.calls.filter((c) => c.action === 'reset').map((c) => c.requestId)
    expect(ids).toHaveLength(2)
    expect(ids[1]).toBe(ids[0])
    expect(f.meta().generation).toBe(1)
  })
})

describe('launcher and lock screen', () => {
  it('launcher offers both actions and says it is not Start fresh', () => {
    const onOpen = vi.fn()
    render(<EraseLauncher onOpen={onOpen} />)
    expect(screen.getByRole('region', { name: 'Erase trading data' }).textContent).toMatch(/not.*Start fresh account/)
    fireEvent.click(screen.getByRole('button', { name: /Erase my trading data \(this device \+ cloud\)/ }))
    expect(onOpen).toHaveBeenCalledWith('all')
    fireEvent.click(screen.getByRole('button', { name: /Erase this device/ }))
    expect(onOpen).toHaveBeenCalledWith('device')
  })
  it('launcher copy: the cloud part goes through the server after the password; other devices / downloads are not erased', () => {
    render(<EraseLauncher onOpen={() => {}} />)
    const t = screen.getByRole('region', { name: 'Erase trading data' }).textContent
    expect(t).toMatch(/through the cockpit server, after you re-enter your password/)
    expect(t).toMatch(/Other devices and downloaded files are not erased by it/)
    expect(t).toMatch(/The Shadow Ledger is kept: its reset waits for a ruling/)
    expect(t).not.toMatch(/cannot be erased from the app/)
    expect(t).not.toMatch(/completely clean/)
  })
  it('lock screen never says "erased" for a partial erase, and keeps the receipt', () => {
    const receipt = { complete: false, finishedAt: '2026-10-22T22:00:00.000Z', stores: [
      { key: 'journal', targeted: true, before: 3, after: 0, status: 'verified-empty', reason: null },
      { key: 'shadow', targeted: true, before: 2, after: 2, status: 'blocked', reason: 'rules-deny-delete' }] }
    render(<EraseLock reason="erased-elsewhere" receipt={receipt} />)
    expect(screen.getByRole('heading', { name: 'An erase ran, but it is not complete' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/Not erased: Shadow Ledger/)
    fireEvent.click(screen.getByRole('button', { name: /Download receipt/ }))
    expect(downloads).toHaveLength(1)
  })
  it('lock screen: running elsewhere (no receipt yet) -> wait + reload; unfinished -> resume offered', () => {
    const { unmount } = render(<EraseLock reason="erased-elsewhere" />)
    expect(screen.getByRole('heading', { name: 'An erase of your trading data is running in another tab or window' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/locked and cannot save anything/)
    expect(screen.queryByRole('button', { name: /Resume/ })).toBeNull()
    unmount()
    const onResume = vi.fn()
    render(<EraseLock reason="unfinished" onResume={onResume} />)
    fireEvent.click(screen.getByRole('button', { name: /Resume the erase/ }))
    expect(onResume).toHaveBeenCalled()
  })
})

describe('re-review fixes', () => {
  it('the lock screen ignores a receipt of an OLDER erase while a newer one runs', () => {
    const old = { eraseId: 'erase-old', complete: true, mode: 'all', finishedAt: 'x', stores: [{ key: 'journal', targeted: true, before: 1, after: 0, status: 'verified-empty', reason: null }] }
    render(<EraseLock reason="erased-elsewhere" receipt={old} eraseId="erase-new" />)
    expect(screen.getByRole('heading', { name: 'An erase of your trading data is running in another tab or window' })).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('server-reset lock screens', () => {
  it('a device whose copies predate a reset: says they are NOT erased automatically and offers to clear them', () => {
    const onClear = vi.fn()
    render(<EraseLock reason="device-predates-reset" onClearDevice={onClear} />)
    expect(screen.getByRole('heading', { name: 'This device still holds Lab copies from before a reset' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/NOT erased automatically/)
    expect(screen.getByRole('alert').textContent).toMatch(/files you downloaded and offline backups are not touched/)
    fireEvent.click(screen.getByRole('button', { name: /Clear this device’s Lab copies/ }))
    expect(onClear).toHaveBeenCalled()
  })
  it('a tab from before a reset elsewhere: reload only; a running reset: continue offered', () => {
    const { unmount } = render(<EraseLock reason="reset-elsewhere" />)
    expect(screen.getByRole('heading', { name: 'Your trading data was reset from another tab or device' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Clear|Continue/ })).toBeNull()
    unmount()
    const onResume = vi.fn()
    render(<EraseLock reason="reset-running" onResume={onResume} />)
    fireEvent.click(screen.getByRole('button', { name: 'Continue the reset…' }))
    expect(onResume).toHaveBeenCalled()
  })
})

describe('review fix pass: dialog + lock screen', () => {
  it('UX M3: a stale preview (reset / changed elsewhere) has its own notice; nothing erased', async () => {
    const { f, idb } = await setup('all')
    f.setMeta({ generation: 1, state: 'done' })
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText(/Your data was reset or changed from another tab or device since you looked. Nothing was erased./, {}, { timeout: 8000 })
    expect(dlg().textContent).not.toMatch(/Something was added/)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('UX L3: server unreachable -> the button stays disabled, "Count again" and the device-only erase are offered', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const onSwitchMode = vi.fn()
    const cloud = createResetClient({ call: async () => { throw new Error('offline') }, reauthenticate: async () => {} })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} onSwitchMode={onSwitchMode} />)
    await screen.findByRole('table')
    expect(within(dlg()).queryByRole('button', { name: /^Download the backup/ })).toBeNull() // §25: nothing to back up from
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'synthetic-pw' } })
    expect(go()).toBeDisabled()
    expect(dlg().textContent).toMatch(/Phrase matches — but the server cannot be reached/)
    expect(within(dlg()).getByRole('button', { name: 'Count again' })).toBeTruthy()
    fireEvent.click(within(dlg()).getByRole('button', { name: /Erase only this device’s Lab histories instead/ }))
    expect(onSwitchMode).toHaveBeenCalledWith('device', expect.anything())
  })
  it('F-M2: an open position at the broker is refused with its reason; nothing locked', async () => {
    const { f, onBegin } = await setup('all')
    f.setPositions('open')
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText(/The broker shows an OPEN position/, {}, { timeout: 8000 })
    expect(onBegin).not.toHaveBeenCalled()
    expect(f.countOf(UA, 'journal')).toBe(4)
  })
  it('UX L4: Shift+Tab from the focused heading wraps to the last control', async () => {
    await setup('all')
    const h = within(dlg()).getByRole('heading', { name: 'Erase my trading data' })
    h.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    const buttons = within(dlg()).getAllByRole('button').filter((b) => !b.disabled)
    expect(document.activeElement).toBe(buttons[buttons.length - 1])
  })
  it('UX L2: the status line asks for the password until it is entered', async () => {
    await setup('all')
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } })
    expect(dlg().textContent).toMatch(/Phrase matches — enter your password to continue/)
  })
  it('F-L4: a store with a post-reset record says "new since the reset", not "NOT erased"', () => {
    const receipt = { complete: true, mode: 'all', finishedAt: 'x', stores: [{ key: 'fills', targeted: true, before: 5, after: 0, status: 'verified-empty', reason: null, newSinceReset: 1 }] }
    render(<EraseLock reason="erased-elsewhere" receipt={receipt} />)
    expect(screen.getByRole('table').textContent).toMatch(/Erased — read back empty · 1 new since the reset/)
    expect(screen.getByRole('alert').textContent).toMatch(/Reload to continue with a clean cockpit/)
  })
  it('UX L8: a partial result on the lock screen says how to finish', () => {
    const receipt = { complete: false, mode: 'all', finishedAt: 'x', stores: [{ key: 'journal', targeted: true, before: 4, after: 2, status: 'not-empty', reason: 'server-incomplete' }] }
    render(<EraseLock reason="erased-elsewhere" receipt={receipt} />)
    expect(screen.getByRole('alert').textContent).toMatch(/To finish, reload and open More → Accounts & backup → Erase again — it continues the same reset/)
  })
  it('UX M2: the device-predates lock offers a backup download first and warns it may be the only copy (the phrase stays)', async () => {
    const onDownloadBackup = vi.fn(async () => ({ ok: true, name: 'trading-histories-2026-10-22-2200.zip' }))
    const onClear = vi.fn()
    render(<EraseLock reason="device-predates-reset" onClearDevice={onClear} onDownloadBackup={onDownloadBackup} />)
    expect(screen.getByRole('alert').textContent).toMatch(/This browser may hold the only remaining copy of these histories/)
    expect(screen.getByRole('alert').textContent).toMatch(/Clearing is one click, after the cockpit confirms the finished reset with the server/)
    fireEvent.click(screen.getByRole('button', { name: 'Download this device’s Lab backup first' }))
    await screen.findByText(/Backup downloaded: trading-histories-2026-10-22-2200.zip/)
    expect(onClear).not.toHaveBeenCalled()
  })
})

describe('final fix pass: dialog + lock screen', () => {
  it('N1: preview targets that differ from this build -> shown, and the erase cannot run', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, targets: ['fills', 'journal', 'shadow'] })
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(dlg().textContent).toMatch(/disagree about what a reset erases \(server: saved fills, Journal, Shadow Ledger; this build: Journal, saved fills\)/)
    await confirmAll()
    expect(go()).toBeDisabled()
  })
  it('an open-position refusal unticks "I have no open position"', async () => {
    const { f } = await setup('all')
    f.setPositions('open')
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText(/The broker shows an OPEN position/, {}, { timeout: 8000 })
    expect(flatBox().checked).toBe(false)
  })
  it('L-N3: the result screen names the kept Shadow Ledger with its count', async () => {
    await setup('all')
    await confirmAll()
    fireEvent.click(go())
    await within(dlg()).findByText('Every targeted store was read back empty.', {}, { timeout: 8000 })
    expect(dlg().textContent).toMatch(/Shadow Ledger: kept \(pending the ruling\) — 3 events\./)
  })
  it('L-N2 / L-N5: "Count again" returns focus to the heading; the switch to device-only passes the original opener', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const launcher = document.createElement('button'); document.body.appendChild(launcher); launcher.focus()
    const onSwitchMode = vi.fn()
    const cloud = createResetClient({ call: async () => { throw new Error('offline') }, reauthenticate: async () => {} })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} onSwitchMode={onSwitchMode} />)
    await screen.findByRole('table')
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Count again' }))
    await waitFor(() => expect(document.activeElement).toBe(within(dlg()).getByRole('heading', { name: 'Erase my trading data' })))
    fireEvent.click(await within(dlg()).findByRole('button', { name: /Erase only this device’s Lab histories instead/ }))
    expect(onSwitchMode).toHaveBeenCalledWith('device', launcher)
    launcher.remove()
  })
  it('L-N1: the backup button is never disabled while preparing (aria-disabled, repeat presses ignored); its status is outside the alert', async () => {
    let release
    const onDownloadBackup = vi.fn(() => new Promise((r) => { release = r }))
    render(<EraseLock reason="device-predates-reset" onClearDevice={() => {}} onDownloadBackup={onDownloadBackup} />)
    const btn = screen.getByRole('button', { name: 'Download this device’s Lab backup first' })
    btn.focus()
    fireEvent.click(btn)
    await waitFor(() => expect(btn.getAttribute('aria-disabled')).toBe('true'))
    expect(btn.disabled).toBe(false)
    fireEvent.click(btn)
    expect(onDownloadBackup).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(btn)
    await act(async () => { release({ ok: true, name: 'b.zip' }) })
    const st = await screen.findByText(/Backup downloaded: b.zip/)
    expect(st.getAttribute('role')).toBe('status')
    expect(screen.getByRole('alert').contains(st)).toBe(false)
  })
  it('L-N3 (lock receipt): the kept Shadow Ledger is named', () => {
    const receipt = { complete: true, mode: 'all', finishedAt: 'x', stores: [{ key: 'journal', targeted: true, before: 2, after: 0, status: 'verified-empty', reason: null }, { key: 'shadow', targeted: false, before: 5, after: 5, status: 'not-targeted', reason: null }] }
    render(<EraseLock reason="erased-elsewhere" receipt={receipt} />)
    expect(screen.getByText(/Shadow Ledger: kept \(pending the ruling\) — 5 events\./)).toBeTruthy()
  })
})

describe('review rulings (2026-10-23): dialog', () => {
  it('ruling E: one-click device clear only after a FRESH server read shows the reset finished for this generation', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA })
    f.setMeta({ generation: 1, state: 'sealing' }) // not finished yet
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc })
    render(<EraseDialog mode="device" idb={idb} scope={A} cloud={cloud} ackGeneration={1} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(within(dlg()).queryByLabelText(/To erase permanently, type/)).toBeNull()
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Clear this device’s Lab copies' }))
    await within(dlg()).findByText(/could not confirm the finished reset with the server/)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
    f.setMeta({ generation: 1, state: 'done' })
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Clear this device’s Lab copies' }))
    await within(dlg()).findByText('This device’s Lab histories were read back empty.', {}, { timeout: 8000 })
  })
  it('ruling H/I: broker reports flat -> no owner statement asked; broker open -> blocked', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'flat' })
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
    const { unmount } = render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(within(dlg()).queryByRole('checkbox', { name: /I attest/ })).toBeNull()
    expect(dlg().textContent).toMatch(/The broker reports no open position/)
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
    await doBackup()
    expect(go()).toBeEnabled()
    unmount()
    f.setPositions('open')
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(dlg().textContent).toMatch(/The broker shows an OPEN position/)
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
    expect(go()).toBeDisabled()
  })
  it('ruling D: the Lab account list and labels are named as erased', async () => {
    await setup('device')
    expect(dlg().textContent).toMatch(/The Lab’s account list and the account labels you typed are erased with the Lab histories/)
  })
})

describe('H1 / fin M2 / fin L1-L2 (faf30d6 reviews)', () => {
  it('H1: a sealing reset — the dialog says so, asks only the SEPARATE seal statement (broker unavailable), and finishes it', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'unknown', brokerSeals: false })
    f.setMeta({ generation: 1, state: 'sealing', requestId: 'erase-00000000000000ab', stores: [{ key: 'fills', before: 2, deleted: 2, after: 0, status: 'verified-empty' }, { key: 'journal', before: 4, deleted: 4, after: 0, status: 'verified-empty' }] })
    const refresh = vi.fn(async () => {})
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, refreshBroker: refresh, reauthenticate: async () => {} })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(refresh).toHaveBeenCalled() // fin M2a: a fresh broker read before the preview
    expect(dlg().textContent).toMatch(/already erased and read back empty, but the reset is not sealed/)
    expect(within(dlg()).queryByRole('checkbox', { name: /I attest that I have no open position in any account. \(Recorded/ })).toBeNull() // no reset-time statement
    const sealBox = within(dlg()).getByRole('checkbox', { name: /To SEAL the reset without the broker/ })
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
    fireEvent.click(sealBox)
    fireEvent.click(go())
    // ruling 3: an owner-statement boundary is NEVER presented as complete / verified
    const head = await within(dlg()).findByText(/^Erased · the reset boundary rests on your statement and is not verified by the broker\./, {}, { timeout: 8000 })
    expect(head.closest('p').className).toBe('erase-warn')
    expect(dlg().textContent).toMatch(/Boundary: the reset boundary rests on your statement and is not verified by the broker/)
    expect(dlg().textContent).not.toMatch(/verified by the broker \(no open position read at the seal\)/)
    expect(f.meta()).toMatchObject({ state: 'done', sealMode: 'owner-attested-broker-unavailable' })
    expect(f.calls.find((c) => c.action === 'reset').requestId).toBe('erase-00000000000000ab')
  })
  it('fin L1: an "awaiting seal" row says erased + not sealed (no contradiction)', () => {
    const receipt = { complete: false, mode: 'all', finishedAt: 'x', stores: [{ key: 'journal', targeted: true, before: 4, after: 0, status: 'unverified', reason: 'awaiting-seal' }] }
    render(<EraseLock reason="erased-here" receipt={receipt} sealing onFinishSeal={async () => ({ done: true })} />)
    expect(screen.getByRole('table').textContent).toMatch(/Erased and read back empty — but the reset is NOT sealed yet/)
    expect(screen.getByRole('table').textContent).not.toMatch(/could not be read back/)
    // UX-M1: the waiting-for-seal title, "do not trade", the store is not listed as "Not erased", no "Erase again" advice
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Your cloud records were erased — the reset is waiting for its seal')
    const alert = screen.getByRole('alert').textContent
    expect(alert).toMatch(/^Do not trade until the reset is sealed\. Use “Finish the reset” below\./)
    expect(alert).not.toMatch(/Not erased:|Erase again/)
    expect(screen.getByRole('button', { name: 'Finish the reset' })).toBeTruthy()
  })
  it('UX-M1: the same on a tab where it ran ELSEWHERE', () => {
    const receipt = { complete: false, mode: 'all', finishedAt: 'x', stores: [{ key: 'journal', targeted: true, before: 4, after: 0, status: 'unverified', reason: 'awaiting-seal' }] }
    render(<EraseLock reason="erased-elsewhere" receipt={receipt} onFinishSeal={async () => ({ done: true })} />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Your cloud records were erased — the reset is waiting for its seal')
    expect(screen.getByRole('alert').textContent).toMatch(/^Do not trade until the reset is sealed\. Use “Finish the reset” below\. This tab still showed the old data/)
    expect(screen.getByRole('alert').textContent).not.toMatch(/Not erased:|Erase again/)
  })
  it('H1: a LOCKED tab finishes a sealing reset itself ("Finish the reset" -> the broker poll seal)', async () => {
    const onFinishSeal = vi.fn(async () => ({ done: false, why: 'positions-unknown' }))
    const { unmount } = render(<EraseLock reason="reset-running" sealing onFinishSeal={onFinishSeal} onResume={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Your cloud records were erased — the reset is waiting for its seal' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Finish the reset' }))
    await screen.findByText(/its positions could not be read\). Use “Continue the reset…”/)
    unmount()
    render(<EraseLock reason="reset-running" sealing onFinishSeal={async () => ({ done: true })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Finish the reset' }))
    await screen.findByText(/The reset is sealed. Reload/)
  })
  it('fin L2: the one-click device dialog shows no phrase text at all', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA })
    f.setMeta({ generation: 1, state: 'done' })
    render(<EraseDialog mode="device" idb={idb} scope={A} cloud={createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc })} ackGeneration={1} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(dlg().textContent).not.toMatch(/phrase|Phrase/)
  })
})

describe('41003a5 re-review: fills unavailable at the seal', () => {
  it('sec MEDIUM-1: broker flat but fills not listable -> the separate seal statement is offered with accurate copy, and seals', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'flat', brokerSeals: false })
    f.setMeta({ generation: 1, state: 'sealing', requestId: 'erase-00000000000000ac', stores: [{ key: 'fills', before: 1, deleted: 1, after: 0 }, { key: 'journal', before: 1, deleted: 1, after: 0 }] })
    f.setSealBlocked('fills-unavailable')
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    const box = within(dlg()).getByRole('checkbox', { name: /fills cannot be listed right now/ })
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
    fireEvent.click(box)
    fireEvent.click(go())
    await within(dlg()).findByText('Every targeted store was read back empty.', {}, { timeout: 8000 })
    expect(f.meta()).toMatchObject({ state: 'done', sealMode: 'owner-attested-fills-unavailable' })
  })
  it('fin N5: the sealing lock says not to trade', () => {
    render(<EraseLock reason="reset-running" sealing onFinishSeal={async () => ({ done: false, why: 'fills-unavailable' })} />)
    expect(screen.getByRole('alert').textContent).toMatch(/Do not trade until the reset is sealed/)
  })
})

// the reviewer 2026-10-23 ruling 3 + item H: an owner-statement boundary is never "complete"; no screen claims full erasure.
describe('ruling 3 / item H: boundary wording and no full-erasure claim', () => {
  const FULL_ERASURE = /(all|every(thing)?)( of)?( your| my)?( trading)? data (was |were |is |has been )?(erased|deleted|gone)|everything (was |is |has been )?(erased|deleted)|erased everything|all records (were |are )?erased|nothing (is )?left/i
  const storesDone = [
    { key: 'lab-histories', where: 'device', targeted: true, before: 4, deleted: 4, after: 0, status: 'verified-empty', reason: null, newSinceReset: 0 },
    { key: 'journal', where: 'cloud', targeted: true, before: 4, deleted: 4, after: 0, status: 'verified-empty', reason: null, newSinceReset: 0 },
    { key: 'shadow', where: 'cloud', targeted: false, before: 5, deleted: 0, after: 5, status: 'not-targeted', reason: null, newSinceReset: 0 },
    { key: 'fills', where: 'cloud', targeted: true, before: 2, deleted: 2, after: 0, status: 'verified-empty', reason: null, newSinceReset: 0 },
  ]
  const rec = (over) => ({ complete: true, mode: 'all', eraseId: 'erase-0011223344556677', finishedAt: 'x', stores: storesDone, sealMode: 'owner-attested-broker-unavailable', positionBasis: 'owner-attested-broker-unavailable', boundaryBasis: 'owner-statement', boundaryVerified: false, sealTradeDate: '2026-10-23', ...over })
  it('the lock screen of an owner-statement reset says "Erased · … not verified by the broker", never "complete" or verified', () => {
    render(<EraseLock reason="erased-here" receipt={rec()} />)
    const h = screen.getByRole('heading', { level: 2 }).textContent
    expect(h).toBe('Erased · the reset boundary rests on your statement and is not verified by the broker')
    const all = document.body.textContent
    expect(all).not.toMatch(/\bcomplete\b|\bverified by the broker \(|the reset is sealed/i)
    expect(all).toMatch(/Fills from the reset’s own session \(trade date 2026-10-23\) are not imported automatically/)
    expect(all).toMatch(/Shadow Ledger: kept/)
    expect(all).not.toMatch(FULL_ERASURE)
  })
  it('a broker-verified reset names what was erased (never "your trading data was erased") and keeps the Shadow Ledger', () => {
    render(<EraseLock reason="erased-here" receipt={rec({ sealMode: 'broker-listed', positionBasis: 'broker-flat', boundaryBasis: 'broker-read', boundaryVerified: true })} />)
    const h = screen.getByRole('heading', { level: 2 }).textContent
    expect(h).toBe('Your cloud Journal and saved broker fills and this device’s Lab histories were erased — every targeted store read back empty')
    expect(document.body.textContent).toMatch(/Boundary: verified by the broker/)
    expect(document.body.textContent).not.toMatch(FULL_ERASURE)
  })
  it('the launcher and the confirmation dialog state the Shadow Ledger is kept and never claim full erasure', async () => {
    const { unmount } = render(<EraseLauncher onOpen={() => {}} />)
    expect(document.body.textContent).toMatch(/The Shadow Ledger is kept/)
    expect(document.body.textContent).toMatch(/Its paper trades \(Paper trades, all contracts\) are kept with it/) // sec-L5
    expect(document.body.textContent).not.toMatch(FULL_ERASURE)
    unmount()
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'flat' })
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    const t = dlg().textContent
    expect(t).toMatch(/Not erased: the Shadow Ledger is kept, its exam calls and its paper trades/) // sec-L5
    expect(t).toMatch(/Kept:.*Shadow Ledger and its paper trades/)
    expect(t).not.toMatch(FULL_ERASURE)
  })
})

// UX review of f33293e: H1, M3, L6, L7
describe('UX review f33293e: the result while still sealing, fills copy by seal mode, jargon', () => {
  const st = (over = {}) => ({ key: 'journal', where: 'cloud', targeted: true, before: 4, deleted: 4, after: 0, status: 'verified-empty', reason: null, newSinceReset: 0, ...over })
  it('UX-H1: a run that ends awaiting the seal says "Not finished … Do not trade" (warning), never "could not be verified empty"; the button finishes the reset', async () => {
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'unknown', brokerSeals: false })
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
    fireEvent.click(within(dlg()).getByRole('checkbox', { name: /I attest that I have no open position in any account\. \(Recorded/ }))
    await doBackup()
    fireEvent.click(go())
    const head = await within(dlg()).findByText('Not finished: your cloud records were erased and read back empty, but the reset is not sealed yet. Do not trade until the reset is sealed.', {}, { timeout: 8000 })
    expect(head.closest('p').className).toBe('erase-warn')
    expect(dlg().textContent).not.toMatch(/could not be verified empty/)
    expect(within(dlg()).getByRole('button', { name: 'Finish the reset…' })).toBeTruthy()
    expect(within(dlg()).queryByRole('button', { name: 'Retry the erase…' })).toBeNull()
    expect(dlg().textContent).toMatch(/Do not trade while the reset runs/) // not done yet: the pre-seal fills text stays
    // Finish -> back to the confirmation; the submit button says what it does
    fireEvent.click(within(dlg()).getByRole('button', { name: 'Finish the reset…' }))
    await screen.findByRole('table')
    expect(within(dlg()).getByRole('button', { name: 'Finish the reset' })).toBeTruthy()
    // UX-N4: the helper line says finishing (not erasing) starts on the press
    expect(dlg().textContent).toMatch(/This phrase is your final authorisation: finishing starts as soon as you press the button\./)
    expect(dlg().textContent).not.toMatch(/the erase starts as soon as you press the button/)
    expect(within(dlg()).queryByRole('button', { name: 'Erase permanently' })).toBeNull()
  })
  it('UX-M3 / UX-L6: after the seal the fills text follows the seal mode; "do not trade while the reset runs" is gone; a fresh-read boundary says so', async () => {
    const base = { complete: true, mode: 'all', eraseId: 'erase-0011223344556677', finishedAt: 'x', stores: [st()] }
    const { unmount } = render(<EraseLock reason="erased-here" receipt={{ ...base, sealMode: 'owner-attested-fills-unavailable', boundaryBasis: 'fresh-brokerState', boundaryVerified: true }} />)
    expect(document.body.textContent).toMatch(/Boundary: verified by a fresh broker position read \(no open position\)/)
    unmount()
    // the dialog result: a BROKER seal and an OWNER seal, each with its own fills text
    for (const [opts, re] of [[{ positions: 'flat' }, /The broker’s fills listed at the seal will never be imported again\./], [{ positions: 'unknown', brokerSeals: false }, /The broker’s fills could not be listed at the seal; fills that cannot be proven new are listed in the Account panel as “unresolved”\./]]) {
      const idb = new IDBFactory()
      await seedTwoHistories(idb, A)
      const f = fakeResetServer({ authUid: UA, owner: UA, ...opts })
      const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
      const r = render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
      await screen.findByRole('table')
      fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
      if (opts.positions !== 'flat') fireEvent.click(within(dlg()).getByRole('checkbox', { name: /I attest that I have no open position in any account\. \(Recorded/ }))
      await doBackup()
      fireEvent.click(go())
      if (opts.positions !== 'flat') {
        // the run ends awaiting the seal; finish it with the separate statement
        fireEvent.click(await within(dlg()).findByRole('button', { name: 'Finish the reset…' }, { timeout: 8000 }))
        await screen.findByRole('table')
        fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'x' } })
        fireEvent.click(within(dlg()).getByRole('checkbox', { name: /To SEAL the reset without the broker/ }))
        fireEvent.click(go())
      }
      await within(dlg()).findByText(re, {}, { timeout: 8000 })
      expect(dlg().textContent).not.toMatch(/Do not trade while the reset runs/)
      r.unmount()
    }
  })
  it('UX-L7: no "broker poll" / "(the seal)" jargon on the dialog or the sealing lock', async () => {
    const { unmount } = render(<EraseLock reason="reset-running" sealing onFinishSeal={async () => ({ done: false })} onResume={() => {}} />)
    expect(document.body.textContent).not.toMatch(/broker poll|\(the seal\)/)
    expect(document.body.textContent).toMatch(/asks the broker for its fills now and records them so they are never imported again/)
    unmount()
    const idb = new IDBFactory()
    await seedTwoHistories(idb, A)
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'flat' })
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {}, readAllForExport: f.readAllForExport })
    render(<EraseDialog mode="all" idb={idb} scope={A} cloud={cloud} onBegin={() => {}} onClose={() => {}} />)
    await screen.findByRole('table')
    expect(dlg().textContent).not.toMatch(/broker poll|\(the seal\)/)
  })
})


// §25 broker import off: the manual-only reset in the dialog
describe('§25 import off: one run, NOT broker verified, verified backup required (no bypass)', () => {
  const typeIn = () => { fireEvent.change(phrase(), { target: { value: CONFIRM_PHRASE } }); fireEvent.change(pw(), { target: { value: 'synthetic-pw' } }) }
  it('no position statement and no broker read; the button waits for the checked backup; the result says NOT BROKER VERIFIED', async () => {
    const { f, brokerReads } = await setup('all', { importOff: true, strictBackup: true })
    expect(within(dlg()).queryByRole('checkbox', { name: /I attest/ })).toBeNull()
    expect(dlg().textContent).toMatch(/Broker import is off\./)
    expect(dlg().textContent).toMatch(/NOT BROKER VERIFIED/)
    typeIn()
    expect(go()).toBeDisabled()
    expect(dlg().textContent).toMatch(/make and check the backup first/)
    await doBackup()
    expect(within(dlg()).getByText(/^Backup verified — SHA-256 [0-9a-f]{12}…, 4 journal entries, 0 fills, 3 Shadow Ledger events\./)).toBeTruthy()
    expect(go()).toBeEnabled()
    fireEvent.click(go())
    const head = await within(dlg()).findByText(/^Erased · NOT BROKER VERIFIED — broker import is off/, {}, { timeout: 8000 })
    expect(head.closest('p').className).toBe('erase-warn') // never the plain "complete" style
    expect(dlg().textContent).toMatch(/No broker check was made/)
    expect(dlg().textContent).toMatch(/If broker import is ever turned back on, only activity from Mon, Oct 26, 18:00 ET on could be considered/)
    expect(dlg().textContent).toMatch(/Backup: SHA-256 [0-9a-f]{12}… \(4 journal entries, 0 fills, 3 Shadow Ledger events\)/)
    expect(dlg().textContent).toMatch(/syncing a Performance CSV to the Journal stays off after a reset/)
    expect(brokerReads).toEqual({ poll: 0, refresh: 0 }) // the broker is never asked
    expect(f.calls.filter((c) => c.action === 'seal')).toHaveLength(0)
    expect(f.meta()).toMatchObject({ state: 'done', sealMode: 'import-off', boundaryVerified: false, backup: { counts: { journal: 4, shadow: 3, fills: 0 } } })
    fireEvent.click(within(dlg()).getByRole('button', { name: /Download receipt/ }))
    const rec = JSON.parse(downloads.filter((d) => !/^cockpit-export-/.test(d.name)).pop().text)
    expect(rec).toMatchObject({ sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false, importFromAt: '2026-10-26T22:00:00.000Z', backup: { counts: { journal: 4, shadow: 3, fills: 0 } } })
    expect(rec.backup.sha256).toMatch(/^[0-9a-f]{64}$/)
  })
  it('a tampered or different saved file is refused; the erase stays disabled', async () => {
    await setup('all', { importOff: true, strictBackup: true })
    typeIn()
    fireEvent.click(within(dlg()).getByRole('button', { name: /^Download the backup/ }))
    const input = await within(dlg()).findByLabelText(/Choose the saved file/)
    const saved = downloads.filter((d) => /^cockpit-export-/.test(d.name)).pop()
    await act(async () => { fireEvent.change(input, { target: { files: [new File([saved.text.replace('"n": 0', '"n": 7')], saved.name)] } }) })
    await within(dlg()).findByText(/That file is not the backup you just saved/)
    expect(go()).toBeDisabled()
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['{}'], 'other.json')] } }) })
    await within(dlg()).findByText(/That file is not the backup you just saved/)
    expect(go()).toBeDisabled()
  })
  it('records added after the backup (a store the summary does not re-count) -> the SERVER refuses backup-mismatch; nothing erased; the backup must be made again', async () => {
    const { f } = await setup('all', { importOff: true, strictBackup: true })
    typeIn()
    await doBackup()
    f.seed(UA, 'shadow', 1) // another device logs a Shadow Ledger call after the backup
    fireEvent.click(go())
    await within(dlg()).findByText(/Your cloud records changed since the backup was made/, {}, { timeout: 8000 })
    expect(f.countOf(UA, 'journal')).toBe(4)
    expect(f.meta()).toBe(null)
    expect(within(dlg()).queryByText(/^Backup verified/)).toBeNull()
    expect(go()).toBeDisabled()
  })
  it('fin MEDIUM: an EDIT after the backup (same counts) -> the server refuses backup-stale; nothing erased; back up again', async () => {
    const { f } = await setup('all', { importOff: true, strictBackup: true })
    typeIn()
    await doBackup()
    f.edit(UA, 'journal') // another device records an outcome on an entry after the backup was read
    fireEvent.click(go())
    await within(dlg()).findByText(/A Journal entry or saved fill changed since the backup was made/, {}, { timeout: 8000 })
    expect(f.meta()).toBe(null)
    expect(f.countOf(UA, 'journal')).toBe(4)
    expect(go()).toBeDisabled()
    await doBackup() // a new backup after the change is accepted
    typeIn() // the password is asked again for every attempt
    expect(go()).toBeEnabled()
    fireEvent.click(go())
    await within(dlg()).findByText(/^Erased · NOT BROKER VERIFIED/, {}, { timeout: 8000 })
  })
  it('a backup made before the summary changed does not count (counts must equal the summary shown)', async () => {
    const { f } = await setup('all', { importOff: true, strictBackup: true })
    f.seed(UA, 'journal', 2) // the summary on screen still says 4
    fireEvent.click(within(dlg()).getByRole('button', { name: /^Download the backup/ }))
    await within(dlg()).findByText(/Your records changed since the summary above/)
    expect(downloads.filter((d) => /^cockpit-export-/.test(d.name))).toHaveLength(0) // nothing saved for a stale summary
  })
})
