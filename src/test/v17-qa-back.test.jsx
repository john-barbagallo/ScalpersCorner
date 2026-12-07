// V1.7 post-release quality pass (2026-11-03), SYNTHETIC histories only: every way into a day's review or Patterns
// has a way back to where the trader was — Insights › Execution -> a day -> Back to Insights; a day's review -> Patterns
// -> Back to the day's review (same account, date and its own way back); Today -> Patterns -> Back to Today. Looking
// writes nothing.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

const journal = { entries: [] }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData(journal.entries); return () => {} },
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
const { parsePerformanceCsv } = await import('../review/performance.js')
const { emptyState, addImport } = await import('../review/store.js')
const { deriveLab } = await import('../review/index.js')
const { sha256Hex } = await import('../review/sha256.js')
const { journalCandidates } = await import('../review/journalCandidates.js')
const { executionSnapshot } = await import('../review/executionSnapshot.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { V17_FILE_1, V17_FILE_2, V17_OTHER_FILE, V17_GIVEBACK, V17_DAYS } = await import('./fixtures/v17Synthetic.js')
const { goView, goInsights } = await import('./nav.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
let snapNow = null
function state() {
  let s = emptyState()
  for (const [text, fileName, accountLabel] of [[V17_FILE_1, 'jun-a.csv', 'Sim Eval 1'], [V17_FILE_2, 'jun-b.csv', 'Sim Eval 1'], [V17_OTHER_FILE, 'other.csv', 'Sim Eval 2']]) {
    const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  return s
}
async function boot(at = '2026-06-09T20:30:00Z') { // Tue 16:30 ET: after the session; the giveback session is today
  vi.setSystemTime(new Date(at))
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  const s = state(), lab = deriveLab(s)
  const j = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
  snapNow = executionSnapshot(lab, s, j)
  act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...snapNow, scope: labStorageScope('u1') }) })
}
const panel = (k) => document.getElementById(`view-panel-${k}`)
const today = () => panel('today')
const rows = () => within(screen.getByTestId('csv-executions')).queryAllByTestId('ex-trip')
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const noteKey = () => `tc-day-notes-${labStorageScope('u1')}`
const sim1Row = () => within(today()).getAllByTestId('today-day').find((d) => /Sim Eval 1/.test(d.textContent))
const openSim1Day = async () => { fireEvent.click(within(sim1Row()).getByRole('button', { name: /^Review my trading/ })); await tick() }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear()
  for (const f of WRITERS) fsMod[f].mockClear()
})
afterEach(() => { cleanup(); vi.useRealTimers(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })


const sel = (id) => document.getElementById(id).getAttribute('aria-selected')
const ptBack = () => within(panel('insights')).queryByRole('button', { name: /^Back to/ })

describe('every way into a day or Patterns has its way back', () => {
  it('Insights › Execution -> a day: "Back to Insights" returns to Execution, same account label', async () => {
    await boot(); goInsights('execution')
    fireEvent.click(within(within(panel('insights')).getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }))
    fireEvent.click(within(panel('insights')).getByRole('button', { name: /Open the 2 trades of .*Jun 9.* in Journal, CSV trades/ })); await tick()
    expect(screen.getByTestId('ex-day-review').textContent).toMatch(/Tue, Jun 9, 2026 · Sim Eval 2/)
    expect(rows()).toHaveLength(2)
    fireEvent.click(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Insights' })); await tick()
    expect(panel('insights').hidden).toBe(false)
    expect(sel('insights-tab-execution')).toBe('true')
    expect(document.activeElement.id).toBe('ex-h')
    expect(within(within(panel('insights')).getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }).getAttribute('aria-pressed')).toBe('true')
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('the day’s review -> Patterns -> "Back to the day’s review": the same account and date, its own way back to Today', async () => {
    await boot(); await openSim1Day()
    fireEvent.click(within(screen.getByTestId('ex-finding-giveback')).getByRole('button', { name: /^Show these 3 trades/ })); await tick()
    expect(rows()).toHaveLength(3)
    fireEvent.click(within(screen.getByTestId('ex-day-review')).getByRole('button', { name: 'Explore patterns: Sim Eval 1, all imported days' })); await tick()
    expect(sel('insights-tab-patterns')).toBe('true')
    expect(within(panel('insights')).getByTestId('pt-scope').textContent).toMatch(/^Sim Eval 1/)
    expect(ptBack().textContent).toBe("Back to the day's review")
    fireEvent.click(ptBack()); await tick()
    expect(panel('journal').hidden).toBe(false)
    expect(screen.getByTestId('ex-day-review').textContent).toMatch(/Tue, Jun 9, 2026 · Sim Eval 1/)
    expect(rows()).toHaveLength(V17_GIVEBACK.trips) // the day, all its trades (the finding filter is memory only)
    expect(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Today' })).toBeTruthy()
    expect(document.activeElement.id).toBe('ex-day-review-h')
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('Today -> Explore patterns -> "Back to Today"; Patterns opened from its own tab offers no stale way back', async () => {
    await boot()
    goInsights('patterns')
    expect(ptBack()).toBe(null)
    goView('today')
    fireEvent.click(within(sim1Row()).getByRole('button', { name: /^Explore patterns/ })); await tick()
    expect(within(panel('insights')).getByTestId('pt-scope').textContent).toMatch(/^Sim Eval 1/)
    fireEvent.click(within(panel('insights')).getByRole('button', { name: 'Back to Today' })); await tick()
    expect(today().hidden).toBe(false)
    expect(document.activeElement.id).toBe('today-review-h')
    goInsights('patterns') // later, from its own tab: the way back was used, none is left
    expect(ptBack()).toBe(null)
    expect(within(panel('insights')).getByTestId('pt-scope').textContent).toMatch(/^Sim Eval 1/) // the label stays
  })
})
