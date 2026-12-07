// Owner UX acceptance repairs (2026-10-16): Start fresh account, CSV account safety, Session Check Step 3 <-> Step 2,
// Research Library vs My Playbook, and the simulated-broker label. Firestore and the account API are inert doubles;
// IndexedDB is fake-indexeddb (one fresh "browser profile" per test). SYNTHETIC data only.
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
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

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

// Review V2.1: with a history, the importer opens from the Import CSV button (closed, it is hidden)
const openImporter = () => { const a = document.querySelector('.lab-add'); if (a && a.hidden) fireEvent.click(document.getElementById('lab-importbar-btn')) }

describe('Start fresh account (App, browser-local histories)', () => {
  it('archives the current history with its trades, starts an empty one, and imports then go to the new one', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    // day one into the (unnamed) original history
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    // the Accounts view: the current one, unnamed, with its trades
    moreTab('Accounts & backup')
    await waitFor(() => expect(accts().querySelector('.ah-card--current').textContent).toMatch(/12 trades|\d+ trades/))
    expect(accts().querySelector('.ah-card--current').textContent).toMatch(/Your trading history \(unnamed\)/)
    expect(accts().textContent).toMatch(/No archived accounts yet/)
    await startFresh({ prev: 'TPT 50K Eval #2', name: 'TPT 50K Eval #3', type: 'tpt-eval' })
    // the confirmation explains, without deletion language
    await waitFor(() => expect(within(accts()).getByRole('status').textContent).toMatch(/Started “TPT 50K Eval #3”. New CSV imports go to it; “TPT 50K Eval #2” is archived/))
    expect(accts().textContent).not.toMatch(/delet|erase|wipe|lose|lost/i)
    const current = accts().querySelector('.ah-card--current')
    expect(current.textContent).toMatch(/TPT 50K Eval #3/)
    expect(current.textContent).toMatch(/TPT Evaluation/)
    await waitFor(() => expect(current.textContent).toMatch(/Nothing saved yet — no trades/))
    expect(current.textContent).toMatch(/Not linked to a broker account — CSV imports are confirmed by you, not verified/)
    const archivedList = accts().querySelector('.ah-list')
    await waitFor(() => expect(archivedList.textContent).toMatch(/TPT 50K Eval #2.*Archived/))
    await waitFor(() => expect(archivedList.textContent).toMatch(/\d+ trades/))
    // the Lab now shows the new, empty history and imports into it
    go('Trade Review Lab')
    await waitFor(() => expect(lab().querySelector('.lab-acct').textContent).toMatch(/TPT 50K Eval #3.*TPT Evaluation.*Current/))
    await waitFor(() => expect(within(lab()).getByText('Start: import a Performance CSV')).toBeTruthy())
    expect(within(lab()).getByLabelText('Account label').value).toBe('TPT 50K Eval #3')
    expect(lab().querySelector('.lab-dest').textContent).toMatch(/Importing into TPT 50K Eval #3 · TPT Evaluation · destination confirmed by you, not broker-verified/)
  })

  it('the old account’s CSV is never imported into the new history silently: it waits for a decision', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    await waitFor(() => expect(accts().querySelector('.ah-card--current').textContent).toMatch(/Eval 3/))
    go('Trade Review Lab')
    await waitFor(() => expect(within(lab()).getByText('Start: import a Performance CSV')).toBeTruthy())
    // the next day's export overlaps the archived account's trades (same fill ids)
    await importInLab(SYNTHETIC_CSV, 'day2.csv')
    const held = await waitFor(() => { const h = lab().querySelector('.lab-held'); expect(h).toBeTruthy(); return h })
    expect(held.textContent).toMatch(/day2.csv was not imported yet/)
    expect(held.textContent).toMatch(/already in archived history Eval 2/)
    expect(held.textContent).toMatch(/cannot\s+prove it either way/)
    expect(within(lab()).getByText('Start: import a Performance CSV')).toBeTruthy() // nothing imported
    // a held import blocks another account switch until decided
    const f = await flushReviewLab()
    expect(f).toMatchObject({ ok: false })
    expect(f.message).toMatch(/waiting for your decision/)
    fireEvent.click(within(held).getByRole('button', { name: /Cancel — do not import/ }))
    await waitFor(() => expect(lab().querySelector('.lab-held')).toBeNull())
    expect(within(lab()).getByText('Start: import a Performance CSV')).toBeTruthy()
    // explicit "import anyway" is the trader's call
    await importInLab(SYNTHETIC_CSV, 'day2.csv')
    const held2 = await waitFor(() => { const h = lab().querySelector('.lab-held'); expect(h).toBeTruthy(); return h })
    // 2026-11-14: the choice says it takes the whole file, overlapping trades included
    expect(within(held2).getByTestId('lab-held-all').textContent).toMatch(/Importing takes the whole file: all \d+ trades, including the \d+ above, which then count in Eval 3's figures too\. There is no partial import/)
    fireEvent.click(within(held2).getByRole('button', { name: /^Import all \d+ trades into Eval 3 anyway$/ }))
    await waitFor(() => expect(within(lab()).getByText('Add a trading day')).toBeTruthy())
  })

  it('an archived history can be viewed (read, notes, backup) but takes no CSV import or restore', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    await waitFor(() => expect(accts().querySelector('.ah-list')).toBeTruthy())
    fireEvent.click(await within(accts()).findByRole('button', { name: 'View Eval 2 in the Lab' }))
    await waitFor(() => expect(primary('Trade Review Lab').getAttribute('aria-selected')).toBe('true'))
    await waitFor(() => expect(lab().querySelector('.lab-acct').textContent).toMatch(/Eval 2.*Archived/))
    await waitFor(() => expect(lab().querySelector('.lab-archived')).toBeTruthy())
    expect(lab().querySelector('.lab-archived').textContent.replace(/\s+/g, ' ')).toMatch(/It is read-only: you can review it and save a backup file\. CSV imports, restores and new notes go to your current account, Eval 3/)
    expect(within(lab()).queryByLabelText('Performance CSV file')).toBeNull()
    expect(within(lab()).queryByLabelText('Trading history file')).toBeNull()
    expect(within(lab()).queryByRole('button', { name: 'Clear session' })).toBeNull()
    expect(within(lab()).getByRole('tab', { name: /Overview/ })).toBeTruthy() // its trades are there to review
    fireEvent.click(within(lab()).getByRole('button', { name: 'Open the current account' }))
    await waitFor(() => expect(lab().querySelector('.lab-acct').textContent).toMatch(/Eval 3.*Current/))
  })

  it('something typed but not applied in the Lab blocks the switch — never silently dropped', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    go('Trade Review Lab')
    // typed, not applied (V1.3: a broker summary being typed — the whole-history figures form is gone, D5)
    fireEvent.click(within(lab()).getByRole('button', { name: 'Add a broker summary' }))
    fireEvent.change(document.getElementById('lab-bs-f-rows'), { target: { value: '12' } })
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    await waitFor(() => expect(within(accts()).getByRole('alert').textContent).toMatch(/Not started: something typed in the Trade Review Lab is not applied yet/))
    expect(within(accts()).getByRole('alert').textContent).toMatch(/Your current history is unchanged/)
    expect(accts().querySelector('.ah-card--current').textContent).toMatch(/Your trading history \(unnamed\)/)
    expect(document.getElementById('lab-bs-f-rows').value).toBe('12') // the typed value is still there
  })

  it('a broker account can be linked only by choosing it from the connected broker’s own list', async () => {
    brokerMode = 'on'
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    moreTab('Accounts & backup')
    await waitFor(() => expect(within(accts()).getByRole('button', { name: 'Start fresh account' })).toBeTruthy())
    fireEvent.click(within(accts()).getByRole('button', { name: 'Start fresh account' }))
    const form = accts().querySelector('.ah-fresh')
    const sel = await within(form).findByLabelText('Broker account (optional)')
    expect([...sel.options].map((o) => o.textContent)).toEqual(['Not linked', 'TPT-EVAL-SIM'])
    fireEvent.change(within(form).getByLabelText('Name for your current history'), { target: { value: 'Eval 2' } })
    fireEvent.change(within(form).getByLabelText('New account name'), { target: { value: 'Eval 3' } })
    fireEvent.change(sel, { target: { value: '11' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Start fresh account' }))
    await waitFor(() => expect(accts().querySelector('.ah-card--current').textContent).toMatch(/Linked to broker account TPT-EVAL-SIM/))
  })

  it('without browser storage, a fresh account cannot be started (the current work would not be kept)', async () => {
    render(<App auth={auth()} />) // jsdom: no IndexedDB
    moreTab('Accounts & backup')
    await waitFor(() => expect(accts().textContent).toMatch(/so a fresh account cannot be started safely here/))
    expect(within(accts()).getByRole('button', { name: 'Start fresh account' }).disabled).toBe(true)
  })
})

describe('CSV account safety in the Lab', () => {
  const history = { id: 'h-primary', label: 'TPT 50K Eval #3', typeLabel: 'TPT Evaluation', status: 'active', brokerLinked: false, activeLabel: 'TPT 50K Eval #3' }
  it('accountless CSV: the destination is stated as confirmed by you, required for EVERY file', async () => {
    render(<TradeReviewLab defaultOpen history={history} />)
    expect(document.querySelector('.lab-dest').textContent).toMatch(/Importing into TPT 50K Eval #3 · TPT Evaluation · destination confirmed by you, not broker-verified/)
    const input = screen.getByLabelText('Performance CSV file')
    expect(screen.getByLabelText('Account label').value).toBe('TPT 50K Eval #3')
    expect(input.disabled).toBe(true)
    expect(screen.getByText('Tick the box above to confirm which account this CSV is from.')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /This CSV is from TPT 50K Eval #3/ }))
    fireEvent.change(input, { target: { files: [csvFile(FIRST, 'mon.csv')] } })
    await waitFor(() => expect(screen.getByText('Add a trading day')).toBeTruthy())
    // the next file needs its own confirmation
    openImporter()
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(true)
    expect(screen.getByRole('checkbox', { name: /This CSV is from/ }).checked).toBe(false)
  })

  it('overlapping exports, conflicts and reconciliation work as before inside the chosen history', async () => {
    render(<TradeReviewLab defaultOpen history={history} />)
    const pick = (text, name) => { openImporter(); fireEvent.click(screen.getByRole('checkbox', { name: /This CSV is from/ })); fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [csvFile(text, name)] } }) }
    pick(FIRST, 'mon.csv')
    await waitFor(() => expect(screen.getByText('Add a trading day')).toBeTruthy())
    pick(SYNTHETIC_CSV, 'week.csv')
    await waitFor(() => expect(document.querySelector('.lab-import-result').textContent).toMatch(/week.csv/))
    const res = document.querySelector('.lab-import-result').textContent
    expect(res).toMatch(/already imported/)
    expect(screen.getAllByText('reconciled').length).toBeGreaterThan(0)
    // a row with the same fills but different values: quarantined as a conflict, totals withheld
    const fld = BODY[0].split(','); fld[8] = String(Number(fld[8]) + 1) + '.00'
    const changed = toCsv([fld.join(',')])
    pick(changed, 'changed.csv')
    await waitFor(() => expect(document.querySelector('.lab-import-result').textContent).toMatch(/changed.csv/))
    expect(document.querySelector('.lab-import-result').textContent).toMatch(/conflicting \(see Reconciliation\)/)
  })

  it('duplicate fill ids found in another history hold the import; nothing is imported until the trader decides', async () => {
    const findElsewhere = vi.fn(async () => [{ id: 'h-0000000000000001', label: 'TPT 50K Eval #2', status: 'archived', matches: 3 }])
    render(<TradeReviewLab defaultOpen history={history} accounts={{ findElsewhere, onManage: () => {}, onOpenActive: () => {} }} />)
    fireEvent.click(screen.getByRole('checkbox', { name: /This CSV is from/ }))
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [csvFile(FIRST, 'old.csv')] } })
    await waitFor(() => expect(document.querySelector('.lab-held')).toBeTruthy())
    expect(findElsewhere).toHaveBeenCalledWith(expect.arrayContaining([expect.stringMatching(/^\d+\|\d+$/)]), 'h-primary',
      // V2.1: the import's label and each row's trading day (a reused label inside an archived evaluation is held too)
      expect.objectContaining({ accountLabel: expect.any(String), days: expect.arrayContaining([expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]) }))
    expect(document.querySelector('.lab-held').textContent).toMatch(/3 trades of \d+ are already in archived history TPT 50K Eval #2/)
    expect(screen.getByText('Start: import a Performance CSV')).toBeTruthy()
  })
})

describe('Session Check: Step 3 <-> Step 2 (one ATR input)', () => {
  it('"Go to Market conditions · enter ATR" focuses the ATR field, keeps every entry, and leads back to Risk & size', async () => {
    render(<App auth={auth()} />)
    go('Session Check')
    const sc = panel('check')
    rateIn(sc, 'Focus', '7')
    // V3: numbered, named steps (and the summary), each a button that shows its step
    const steps = within(sc).getByRole('navigation', { name: 'Session Check steps' })
    expect([...steps.querySelectorAll('button')].map((a) => a.querySelector('.sc-stepper__n').textContent + ' ' + a.querySelector('.sc-stepper__full').textContent.replace(/^Step \d: /, '')))
      .toEqual(['1 Mindset', '2 Market conditions', '3 Risk & size', '4 Discipline', '✓ Summary']) // V3.1 order
    expect(document.getElementById('sc-size-h').textContent).toMatch(/^Step 3 · Risk & size/)
    fireEvent.click(within(sc).getByRole('button', { name: /^Step 3 · Risk & size/ })) // Step 3 is closed by default
    const goBtn = within(sc).getByRole('button', { name: /Go to Market conditions · enter ATR/ })
    Element.prototype.scrollIntoView.mockClear()
    fireEvent.click(goBtn)
    const atr = document.getElementById('sc-atr-input')
    expect(document.activeElement).toBe(atr)
    expect(within(sc).getByLabelText('Current ATR — 5-minute ATR(14), points')).toBe(atr) // the ONE ATR input
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' }) // clear of the phone's bottom bar
    fireEvent.change(atr, { target: { value: '5.5' } })
    const back = within(sc).getByRole('button', { name: /Back to Step 3 · Risk & size/ })
    fireEvent.click(back)
    expect(document.activeElement.id).toBe('sc-size-atr')
    expect(document.activeElement.textContent).toMatch(/Change in Step 2 · Market conditions/)
    expect(within(sc).queryByRole('button', { name: /Back to Step 3/ })).toBeNull()
    expect(sc.querySelector('.sc-derived').textContent).toMatch(/5.5 pts/)
    expect(ratingValue(sc, 'Focus')).toBe('7') // nothing typed was lost
    expect(sc.querySelectorAll('#sc-atr-input')).toHaveLength(1)
    expect(within(sc).getAllByLabelText('Current ATR — 5-minute ATR(14), points')).toHaveLength(1)
  })

  it('no placeholder ATR: an empty ATR stays empty and the stop/size stay unavailable', () => {
    render(<App auth={auth()} />)
    go('Session Check')
    const sc = panel('check')
    fireEvent.click(within(sc).getByRole('button', { name: /^Step 3 · Risk & size/ })) // Step 3 is closed by default
    fireEvent.click(within(sc).getByRole('button', { name: /Go to Market conditions · enter ATR/ }))
    expect(document.getElementById('sc-atr-input').value).toBe('')
    expect(sc.querySelector('.sc-derived').textContent).toMatch(/not entered yet/)
  })

  it('the scroll targets keep a margin for the fixed phone navigation (CSS)', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8')
    expect(css).toMatch(/#sc-atr-input, #sc-size-atr \{ scroll-margin: 96px 0 120px; \}/)
  })
})

describe('Research Library and My Playbook', () => {
  it('historical research is labelled as research, the paper exam explained in plain language, My Playbook empty', async () => {
    render(<App auth={auth()} />)
    moreTab('Research Library')
    const more = panel('more')
    expect(within(more).getByRole('heading', { name: 'Research Library' })).toBeTruthy()
    expect(more.querySelector('.rl-head__p').textContent.replace(/\s+/g, ' ')).toMatch(/They are not your current trading method and not trading rules/)
    expect(within(more).getByRole('heading', { name: /^Historical Playbook/ })).toBeTruthy()
    expect(more.querySelector('.pb-scope').textContent).toMatch(/not your current\s+one-minute ES method and not execution guidance/)
    fireEvent.click(within(more).getByRole('tab', { name: 'Paper exam (Shadow Ledger)' }))
    const note = within(more).getByRole('note', { name: 'About the paper exam' })
    expect(note.textContent.replace(/\s+/g, ' ')).toMatch(/A paper-only research examination for recording hypothetical discretionary decisions before their outcomes\./)
    for (const t of [/does not execute trades and does not connect to Tradovate/, /not needed for your daily CSV imports/, /separate from the Trade Review Lab/, /not a live TakeProfitTrader account evaluation/]) expect(note.textContent).toMatch(t)
    expect(more.querySelector('.sl-law').textContent).toMatch(/THE LAW/) // the frozen law strip, unchanged
    // Shadow Ledger V2: paper trades on all 16 contracts live in their own tab, wired to the signed-in user
    fireEvent.click(within(more).getByRole('tab', { name: 'Paper trades (all contracts)' }))
    expect(within(more).getByRole('heading', { name: /Paper trades — all 16 contracts/ })).toBeTruthy()
    expect(within(within(more).getByRole('form', { name: 'New paper trade' })).getAllByRole('option').length).toBeGreaterThanOrEqual(16)
    fireEvent.click(within(within(more).getByRole('tablist', { name: 'Tools' })).getByRole('tab', { name: 'My Playbook' }))
    const mpb = more.querySelector('.mpb')
    expect(mpb.textContent).toMatch(/observations, not proven rules/)
    expect(within(mpb).getAllByText('Not written yet')).toHaveLength(6)
    for (const t of ['Support and resistance', 'Repeated tests and retests', 'Breakthrough versus rejection', 'Range contraction', 'Structural invalidation', 'Entry timing and risk awareness']) expect(within(mpb).getByText(t)).toBeTruthy()
    // nothing from the research playbook is presented as the trader's method
    expect(mpb.textContent).not.toMatch(/\bP[1-6]\b|base rate|edge|expectancy/i)
  })

  it('the historical Playbook and the Shadow Ledger law and code are byte-for-byte unchanged', () => {
    const h = (rel) => sha256Hex(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'))
    expect(h('docs/registry/PLAYBOOK.md')).toBe('b37ade43334a56b4852afe785b01303fc402483efa72b845927b5728cd24a907')
    expect(h('docs/SHADOW_LEDGER_LAW.md')).toBe('56d77e15f3ea97e906f24972bbff1a5e4e8cf488dc3ce36e7df8a7c62c50fcc3')
    expect(h('src/shadow/grade.js')).toBe('c6d4b6ba3927b3da7de01e644cc0ed0be1080efdca3ca9ceb8475809972de5d1')
    // SC-016: stats.js changed under the owner's ruling D3 = A2 (2026-12-03), the one permitted edit of a frozen exam file
    expect(h('src/shadow/stats.js')).toBe('cb724238b92423c0fc2f4cd9214db3d880d3025f0132af888e9b5cfeaae3ff19')
    expect(h('src/shadow/schema.js')).toBe('236eba36444c76be4d130208a23090d9fffa77c03df2d8890dd10640f1631dc4')
    expect(h('src/shadow/firestore.js')).toBe('a1f22041c143e4f6e5dca0471148c3377a2d77c0fb60df0fc44996f8c654fddc')
    expect(h('src/ui/ShadowLedger.jsx')).toBe('dec4204c5a1a339125f6a02358aa195124af5db8763a619afb5e4590708a1429')
  })

  it('a production build still leaves the private Playbook text out (the bundling switch is unchanged)', () => {
    const vite = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8')
    expect(vite).toMatch(/__BUNDLE_PLAYBOOK__: on\('bundlePlaybook', command === 'serve' \|\| mode === 'test' \|\| process\.env\.VITE_BUNDLE_PLAYBOOK === '1'\)/)
    const lib = fs.readFileSync(path.join(ROOT, 'src/ui/shell/ResearchLibrary.jsx'), 'utf8')
    expect(lib).not.toMatch(/PLAYBOOK\.md|\?raw|import\(/) // no new way for the document into the bundle
  })
})

describe('simulated broker label (owner preview only)', () => {
  const now = Date.parse('2026-10-16T15:00:00Z')
  const fresh = { connected: true, asOf: new Date(now - 60_000).toISOString() }
  const old = { connected: true, asOf: new Date(now - 60 * 60_000).toISOString() }
  it('every state is labelled SIMULATED … (DEMO); the state itself is unchanged', () => {
    for (const [snap, word] of [[null, 'CHECKING…'], [{ connected: false }, 'OFFLINE'], [old, 'STALE'], [fresh, 'CONNECTED']]) {
      const real = brokerStatus(snap, now)
      const sim = brokerStatus(snap, now, undefined, { simulated: true })
      expect(sim.label).toBe(`SIMULATED BROKER — ${word} (DEMO)`)
      expect(sim.state).toBe(real.state)
      expect(sim.detail).toBe('Simulated preview data — not your Tradovate account; there is no live connection.')
      expect(sim.detail).not.toMatch(/Live, read-only/)
    }
  })
  it('real statuses are exactly as before', () => {
    expect(brokerStatus(null, now)).toEqual({ state: 'checking', label: 'Broker: checking…', detail: 'Waiting for the first account read.' })
    expect(brokerStatus({ connected: false }, now).label).toBe('Broker: not connected')
    expect(brokerStatus(old, now).label).toBe('Broker: stale')
    expect(brokerStatus(fresh, now)).toEqual({ state: 'connected', label: 'Broker: connected', detail: 'Live, read-only account data (no order routing).', ageMs: 60_000 })
    expect(brokerStatus(fresh, now).simulated).toBeUndefined()
  })
  it('a real build can never turn the label on: the flag is a constant false in vite.config.js', async () => {
    const vite = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8')
    expect(vite).toMatch(/__SIMULATED_BROKER__: 'false',/)
    brokerMode = 'on'
    render(<App auth={auth()} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    expect(screen.queryByText(/SIMULATED BROKER/)).toBeNull()
  })
})

describe('review fixes (App / Lab)', () => {
  it('the account list cannot be opened this time: the Lab stays closed (no guess), and "Try again" opens the CURRENT history', async () => {
    const real = new IDBFactory()
    vi.stubGlobal('indexedDB', real)
    const first = render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    await waitFor(() => expect(accts().querySelector('.ah-card--current').textContent).toMatch(/Eval 3/))
    first.unmount()
    await new Promise((r) => setTimeout(r, 50))
    let fail = 1
    vi.stubGlobal('indexedDB', { open: (...x) => { if (fail) { fail--; throw new Error('busy') } return real.open(...x) }, databases: () => real.databases(), deleteDatabase: (n) => real.deleteDatabase(n), cmp: (a, b) => real.cmp(a, b) })
    render(<App auth={auth()} />)
    await waitFor(() => expect(lab().textContent).toMatch(/could not be opened just now/))
    expect(within(lab()).queryByLabelText('Performance CSV file')).toBeNull()
    go('Trade Review Lab')
    fireEvent.click(within(lab()).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(lab().querySelector('.lab-acct').textContent).toMatch(/Eval 3.*Current/))
  })

  it('a destination that stopped being current (another tab) refuses the import at the last moment', async () => {
    const history = { id: 'h-primary', label: 'Eval 2', typeLabel: 'TPT Evaluation', status: 'active', brokerLinked: false, activeLabel: 'Eval 2' }
    const accounts = { findElsewhere: async () => [], isCurrent: async () => false, onManage: () => {}, onOpenActive: async () => ({ ok: true }) }
    render(<TradeReviewLab defaultOpen history={history} accounts={accounts} />)
    fireEvent.click(screen.getByRole('checkbox', { name: /This CSV is from/ }))
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [csvFile(FIRST, 'late.csv')] } })
    await waitFor(() => expect(document.body.textContent).toMatch(/late.csv was not imported: Eval 2 is no longer your current account/))
    expect(screen.getByText('Start: import a Performance CSV')).toBeTruthy()
  })

  it('switching the history shown never drops Lab work: a held import refuses the switch with the reason', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    await waitFor(() => expect(accts().querySelector('.ah-list')).toBeTruthy())
    go('Trade Review Lab')
    await waitFor(() => expect(within(lab()).getByText('Start: import a Performance CSV')).toBeTruthy())
    await importInLab(SYNTHETIC_CSV, 'day2.csv') // overlaps Eval 2: held for a decision
    await waitFor(() => expect(lab().querySelector('.lab-held')).toBeTruthy())
    moreTab('Accounts & backup')
    fireEvent.click(await within(accts()).findByRole('button', { name: 'View Eval 2 in the Lab' }))
    await waitFor(() => expect(within(accts()).getByRole('alert').textContent).toMatch(/Not switched: an import in the Trade Review Lab is waiting for your decision/))
    expect(lab().querySelector('.lab-acct').textContent).toMatch(/Eval 3.*Current/)
    expect(lab().querySelector('.lab-held')).toBeTruthy()
  })

  it('an archived history is read-only in the Lab: an edit is refused with a word, nothing typed there is marked unsaved', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth()} />)
    await waitFor(() => expect(within(lab()).getByText('Your trading history')).toBeTruthy())
    await importInLab(FIRST, 'day1.csv', { label: 'Eval 2' })
    await savedInLab()
    await startFresh({ prev: 'Eval 2', name: 'Eval 3', type: 'tpt-eval' })
    fireEvent.click(await within(accts()).findByRole('button', { name: 'View Eval 2 in the Lab' }))
    await waitFor(() => expect(lab().querySelector('.lab-acct').textContent).toMatch(/Eval 2.*Archived/))
    // an edit in the archived history (V1.3: a day fee — the whole-history figures form is gone, D5)
    fireEvent.click(await within(lab()).findByRole('tab', { name: /^Daily review/ }, { timeout: 15000 }))
    const fee = within(lab()).getAllByLabelText(/^Fees for /)[0]
    fireEvent.change(fee, { target: { value: '12.00' } }); fireEvent.blur(fee)
    await waitFor(() => expect(lab().querySelector('.lab-live').textContent).toMatch(/archived, so it is read-only/))
    expect(lab().querySelector('.lab-save').textContent).not.toMatch(/Unsaved/)
  })
})

describe('Repair A in the Lab — a stale tab keeps its unsaved changes for explicit recovery', () => {
  it('archived meanwhile: the change is refused by storage, the Lab says so, and offers save-as-archived / download / leave', async () => {
    const { createAutosave } = await import('../review/autosave.js')
    const { openLocalHistory, loadLocal, sealHistory } = await import('../review/localHistory.js')
    const { parseArchive } = await import('../review/archive.js')
    const idb = new IDBFactory()
    const DB = 'tcrl-preview'
    const history = { id: 'h-primary', label: 'Eval 2', typeLabel: 'TPT Evaluation', status: 'active', brokerLinked: false, activeLabel: 'Eval 2' }
    const saved = []
    let current = true
    const accounts = { findElsewhere: async () => [], isCurrent: async () => current, onManage: () => {}, onOpenActive: async () => ({ ok: true }), saveRecovery: async (text, label) => { saved.push({ text, label }); return { ok: true, id: 'h-0000000000000009' } }, reopen: async () => ({ ok: false, message: 'archived in the list' }) }
    render(<TradeReviewLab defaultOpen history={history} accounts={accounts} createPersistence={() => createAutosave({ idb, dbName: DB, channel: null, commit: 'test' })} />)
    await waitFor(() => expect(screen.getByLabelText('Performance CSV file')).toBeTruthy(), { timeout: 15000 })
    fireEvent.click(screen.getByRole('checkbox', { name: /This CSV is from/ }))
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [csvFile(FIRST, 'mon.csv')] } })
    await waitFor(() => expect(document.querySelector('.lab-save').textContent).toMatch(/^Saved on this device/), { timeout: 15000 })
    // another tab archives it (Start fresh account): the database is sealed
    // seal the copy as it stands; a follow-up autosave of the import (e.g. the review-baseline sync) may still commit
    // first — the seal then rightly refuses ('changed'), so read again and retry until the copy is stable
    const o = await openLocalHistory(idb, DB)
    let sealed = null
    for (let i = 0; i < 20 && !(sealed && sealed.ok); i++) {
      const cur = await loadLocal(o.db)
      sealed = await sealHistory(o.db, { expectedRevision: cur.record.localRevision, sealId: 's', sealedAt: 'x' })
      if (!sealed.ok) { expect(sealed.reason).toBe('changed'); await new Promise((r) => setTimeout(r, 100)) }
    }
    expect(sealed.ok).toBe(true)
    o.db.close()
    current = false // the account list now names another history current
    // this tab still believes it is current and types a day fee (V1.3: the whole-history figures form is gone, D5)
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
    { const fee = screen.getAllByLabelText(/^Fees for /)[0]; fireEvent.change(fee, { target: { value: '12.00' } }); fireEvent.blur(fee) }
    const note = await waitFor(() => { const n = document.querySelector('.lab-stranded'); expect(n).toBeTruthy(); return n }, { timeout: 15000 })
    expect(note.textContent).toMatch(/Eval 2 was archived in another tab or window/)
    expect(note.textContent).toMatch(/still holds changes that were not saved/)
    expect(screen.queryByLabelText('Performance CSV file')).toBeNull() // no more imports into it
    let f = await flushReviewLab()
    expect(f.ok).toBe(false) // leaving would drop them: refused until recovered
    // nothing reached storage
    const o2 = await openLocalHistory(idb, DB)
    expect(Object.values((await loadLocal(o2.db)).restored.state.external.dayFeesCents || {})).not.toContain(1200)
    o2.db.close()
    fireEvent.click(within(note).getByRole('button', { name: 'Save them as a separate archived history' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    const kept = parseArchive(saved[0].text)
    expect(kept.error).toBeUndefined()
    expect(Object.values(kept.restored.state.external.dayFeesCents)).toContain(1200) // the stranded change, intact, under a new identity
    expect(saved[0].label).toMatch(/Eval 2 \(changes from another tab\)/)
    // the Lab records the recovery after saveRecovery resolves, in a later React task: wait for its own word that the
    // changes were kept (2026-11-14: under load the flush below ran first and still saw them stranded)
    await waitFor(() => expect(document.querySelector('.lab-live').textContent).toMatch(/saved as a separate archived history/), { timeout: 15000 })
    f = await flushReviewLab()
    expect(f.ok).toBe(true)
  })
})
