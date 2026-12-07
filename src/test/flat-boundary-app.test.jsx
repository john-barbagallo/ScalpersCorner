// Review V2 flat-boundary fix (2026-11-15), in the app with SYNTHETIC exports: an answered export-boundary check survives a
// reload and an older overlapping export that only adds an interior day (and Review says why); an export that moves the
// boundary asks again (and Review says why); an answer saved by the previous build moves to the new key; another
// evaluation never sees the answer. Nothing is written to the cloud Journal.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, within, cleanup, act, fireEvent } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: vi.fn(async () => {}), recordOutcome: vi.fn(async () => {}), deleteEntry: vi.fn(async () => {}), importRoundTrip: vi.fn(async () => {}),
  addCsvTrips: vi.fn(async (uid, docs) => docs.map((d) => ({ id: d.id, status: 'created' }))),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))

const { default: App } = await import('../App.jsx')
const bridge = await import('../ui/review/labBridge.js')
const fsMod = await import('../journal/firestore.js')
const { historyOf } = await import('./fixtures/execSnap.js')
const { toCsv, row } = await import('./fixtures/review/fixtures.js')
const { deriveLab } = await import('../review/index.js')
const { journalCandidates } = await import('../review/journalCandidates.js')
const { executionSnapshot } = await import('../review/executionSnapshot.js')
const { brokerSummariesOf } = await import('../review/store.js')
const { labStorageScope } = await import('../review/storageScope.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const A = 'Sim Eval 3'
const d = (dd, tt) => `03/${dd}/2026 ${tt}`
const trip = (id, dd, hh) => row({ buy: id + '1', sell: id + '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d(dd, hh + ':00:00'), st: d(dd, hh + ':05:00') })
const MON = trip('90000000910', '02', '10'), WED = trip('90000000920', '04', '10'), FRI = trip('90000000930', '06', '10')
const WEEK = [toCsv([MON, WED, FRI]), 'week.csv', A]
const WED_OLDER = [toCsv([WED]), 'wed-older.csv', A]
const FEB_OLDER = [toCsv([row({ buy: '900000009001', sell: '900000009002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '02/26/2026 10:00:00', st: '02/26/2026 10:05:00' }), MON]), 'feb-older.csv', A]
const scope = () => labStorageScope('u1')

let J = null
async function boot(files, historyId = 'h1') {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  const s = historyOf(files)
  const lab = deriveLab(s)
  J = journalCandidates(lab, { historyId, lotImports: s.lotImports, imports: s.imports })
  act(() => { bridge.setLabJournalCandidates(J); bridge.setLabExecution({ ...executionSnapshot(lab, s, J, { summaries: brokerSummariesOf(s), history: null }), scope: scope() }) })
}
const reboot = async (files, historyId) => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null); await boot(files, historyId) }
const panel = (k) => document.getElementById(`view-panel-${k}`)
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const bc = () => within(panel('lab')).getByTestId('boundary-panel')
const openBc = async () => { fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries')); await tick() }
const questions = () => within(bc()).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
const stored = () => JSON.parse(window.localStorage.getItem(`tc-flat-checks-${scope()}`) || 'null')
async function answerAllYes() {
  await openBc()
  for (const q of questions()) fireEvent.click(within(q).getByRole('radio', { name: 'Yes, this is true' }))
  await tick()
  expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Confirmed by you/)
}

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); window.localStorage.clear(); window.sessionStorage.clear(); for (const f of WRITERS) fsMod[f].mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('Review › Export boundaries keeps or re-asks an answer for a reason it states', () => {
  it('reload, then an older Wednesday-only export: still confirmed, and Review names the file that changed nothing', async () => {
    await boot([WEEK])
    await answerAllYes()
    const key = J.checks[0].key
    expect(Object.keys(stored().checks)).toEqual([key])
    await reboot([WEEK])
    await openBc()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Confirmed by you/)
    expect(within(bc()).queryByTestId('bc-trail')).toBeNull()
    await reboot([WEEK, WED_OLDER])
    expect(J.checks[0].key).toBe(key)
    await openBc()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Confirmed by you/)
    expect(within(bc()).getByTestId('bc-trail').textContent).toBe('Your answers apply to this check as it stands: wed-older.csv holds only round trips already in week.csv, so the first entry, the last exit and the files at the start and end are unchanged.')
    for (const q of questions()) expect(within(q).getByRole('radio', { name: 'Yes, this is true' }).checked).toBe(true)
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })

  it('an older export that starts earlier: asked again, with no answer preselected, and Review says the start moved', async () => {
    await boot([WEEK])
    await answerAllYes()
    await reboot([WEEK, FEB_OLDER])
    await openBc()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Not answered/)
    for (const q of questions()) expect(q.querySelectorAll('input:checked')).toHaveLength(0)
    const trail = within(bc()).getByTestId('bc-trail')
    expect(trail.dataset.kind).toBe('again')
    expect(trail.textContent).toMatch(/^Asked again: you confirmed an earlier version of this check, but an export now starts this period earlier \(first entry Feb 26, 10:00 AM ET\)\. An answer is kept only while what it confirms stays the same\.$/)
  })

  it('an answer saved by the previous build (pre-fix key) moves to the new key and still confirms', async () => {
    const s = historyOf([WEEK, WED_OLDER])
    const pre = journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, imports: s.imports }).checks[0]
    expect(pre.legacyKey).not.toBe(pre.key)
    const at = 1_763_000_000_000
    window.localStorage.setItem(`tc-flat-checks-${scope()}`, JSON.stringify({ v: 1, checks: { [pre.legacyKey]: { coverage: true, coverageAtMs: at, start: true, startAtMs: at, end: true, endAtMs: at } } }))
    await boot([WEEK, WED_OLDER])
    await tick()
    expect(stored()).toEqual({ v: 1, checks: { [pre.key]: { coverage: true, coverageAtMs: at, start: true, startAtMs: at, end: true, endAtMs: at } } })
    await openBc()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Confirmed by you/)
  })

  it('switching to another evaluation with the same files: never confirmed there, nothing named from the other one', async () => {
    await boot([WEEK], 'h1')
    await answerAllYes()
    await reboot([WEEK], 'h2')
    await openBc()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Not answered/)
    expect(within(bc()).queryByTestId('bc-trail')).toBeNull()
    // and back: the first evaluation's answer is still there
    await reboot([WEEK], 'h1')
    await openBc()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Confirmed by you/)
  })
})
