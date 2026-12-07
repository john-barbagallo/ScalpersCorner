// V1.5 Professional Trading Workspace (owner + review directive 2026-11-02), in the real App with the V1.4 known case:
// the day drill-down Insights -> Journal (visible, removable filter; hidden trips counted), the same drill from Today,
// Today's command overview (one readiness status, one next action, recent result with provenance, "needs you"), the
// Session Check's single next action, and the last view restored per signed-in user (never a stale day filter).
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
const { KNOWN_CASE_CSV } = await import('./fixtures/v14Synthetic.js')
const { goView, goInsights } = await import('./nav.js')

const meta = { importId: sha256Hex(KNOWN_CASE_CSV), fileName: 'known.csv', accountLabel: 'Sim Eval 1', timeZone: 'America/New_York' }
const base = addImport(emptyState(), parsePerformanceCsv(KNOWN_CASE_CSV, meta), meta).state
function publish(uid = 'u1', history = null) {
  const lab = deriveLab(base)
  const j = journalCandidates(lab, { historyId: 'h1', lotImports: base.lotImports, imports: base.imports })
  act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...executionSnapshot(lab, base, j, { history }), scope: labStorageScope(uid) }) })
}
const authOf = (uid) => ({ user: { uid, email: `${uid}@test` }, projectId: 'test', signOut: () => {} })
async function boot(uid = 'u1') { render(<App auth={authOf(uid)} />); await act(async () => { await Promise.resolve() }) }
const panel = (k) => document.getElementById(`view-panel-${k}`)
const trades = () => screen.getByTestId('csv-executions')
const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; for (const f of WRITERS) fsMod[f].mockClear() })
afterEach(() => { cleanup(); vi.useRealTimers(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('drill-down: a trading day -> its trades', () => {
  it('Insights › a negative day opens only that day in Journal › CSV trades, says how many are hidden, and Clear restores all', async () => {
    await boot(); publish(); goInsights('execution')
    const day = within(panel('insights')).getByRole('button', { name: /Open the 11 trades of .*Apr 22.* in Journal, CSV trades/ })
    fireEvent.click(day)
    expect(panel('journal').hidden).toBe(false)
    expect(document.getElementById('journal-panel-csv').hidden).toBe(false)
    const chip = screen.getByTestId('ex-day-filter')
    expect(chip.textContent).toMatch(/Showing .*Apr 22/)
    expect(chip.textContent).toMatch(/11 of 53/)
    expect(chip.textContent).toMatch(/42 hidden by this filter/)
    expect(within(trades()).getAllByTestId('ex-trip')).toHaveLength(11)
    fireEvent.click(within(chip).getByRole('button', { name: /Clear/ }))
    expect(screen.queryByTestId('ex-day-filter')).toBe(null)
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(document.activeElement.id).toBe('ex-trades-h') // focus never falls to the page after Clear
    expect(within(trades()).getAllByTestId('ex-trip')).toHaveLength(53)
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled() // looking writes nothing
  })
  it('Today › "Review my trading" opens the latest day the same way (V1.6.1: with the day review and the way back)', async () => {
    await boot(); publish()
    const today = panel('today')
    expect(within(today).getByRole('heading', { name: 'Daily trading review' })).toBeTruthy()
    expect(today.textContent).toMatch(/−\$200\.00/) // the latest day, gross, true minus
    expect(today.textContent).toMatch(/Not known/) // net without fees is never $0
    expect(today.textContent).toMatch(/not broker-verified/)
    expect(today.textContent).toMatch(/Sim Eval 1/) // the account label is always named
    expect(screen.queryByTestId('today-archived')).toBe(null)
    fireEvent.click(within(today).getByRole('button', { name: /^Review my trading/ }))
    expect(screen.getByTestId('ex-day-filter').textContent).toMatch(/Apr 22/)
    expect(screen.getByTestId('ex-day-review').textContent).toMatch(/Wed, Apr 22, 2026 · Sim Eval 1.*−\$200\.00 gross/)
    fireEvent.click(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Today' }))
    expect(panel('today').hidden).toBe(false)
  })
})

describe('Today: a command overview', () => {
  it('an archived history opened in the Lab is named as such beside its recent result', async () => {
    await boot(); publish('u1', { label: 'Old eval', archived: true })
    expect(screen.getByTestId('today-archived').textContent).toMatch(/archived history \(Old eval\) — not your current account/)
  })
  it('one readiness status from the Session Check, one primary next action, and what needs the trader', async () => {
    // after today's session (the expectation below depends on it): pinned, never the wall clock (QA 2026-11-03: this
    // failed when the suite ran before 10:00 ET, where Continue Session Check is rightly the next action)
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-03T21:30:00Z'))
    await boot(); publish()
    const today = panel('today')
    expect(within(today).getAllByTestId('today-check-state')).toHaveLength(1)
    const primary = [...today.querySelectorAll('button.primary')]
    // V1.6.1: still ONE dominant action — the suggested next step. After today's session, with a CSV that stops before
    // today, that is importing the next CSV; the Session Check action stays, outlined
    expect(primary).toHaveLength(1)
    expect(primary[0].textContent).toBe('Import another CSV')
    const checkBtn = today.querySelector('.tdy-check .tdy-cta')
    expect(checkBtn.textContent).toMatch(/Session Check$/)
    expect(within(today).getByTestId('today-next-session').textContent).toMatch(/Next session · prepare it in the Session Check before the next window opens/)
    expect(checkBtn.classList.contains('primary')).toBe(false)
    // Journal administration: below the workflow, named as maintenance, with its real counts
    const upkeep = within(today).getByTestId('today-upkeep')
    expect(within(upkeep).getByRole('heading', { name: 'Data maintenance' })).toBeTruthy()
    const order = [...today.querySelectorAll('h2')].map((h) => h.id)
    expect(order.indexOf('today-review-h')).toBeLessThan(order.indexOf('today-upkeep-h'))
    // the CSV trades for the Journal, split exactly as Journal sync splits them: ready now vs. waiting for the flat check
    expect(today.textContent).toMatch(/20 CSV trades ready to add to the Journal/)
    // 2026-11-13: the trades waiting for the export-boundary check are said in the Import review (what the figures can
    // count), with its own action into Review › Export boundaries — no longer as Journal upkeep
    expect(today.textContent).not.toMatch(/need your flat check before they can be added/)
    expect(within(today).getByTestId('ir-compact-line').textContent).toMatch(/33 imported round trips wait for your export-boundary answers/)
    expect(within(today).getByRole('button', { name: 'Answer export-boundary questions (33 round trips)' })).toBeTruthy()
    expect(within(today).getByRole('heading', { name: /^Session Check: / })).toBeTruthy()
    expect(today.textContent).toMatch(/Advisory only/)
    expect(today.textContent).not.toMatch(/cockpit/i) // the product is Scalpers Corner
    fireEvent.click(checkBtn)
    expect(panel('check').hidden).toBe(false)
  })
})

describe('Session Check: one next action', () => {
  it('the next required action is one button at the status, and it goes to the missing input', async () => {
    await boot(); goView('check')
    const next = within(panel('check')).getByTestId('sc-next')
    expect(next.textContent).toMatch(/^Next: /)
    expect(panel('check').querySelectorAll('[data-testid="sc-next"]')).toHaveLength(1)
    // the headroom against the frozen limits sits at the decision point (counts not entered yet: said so, never 0)
    expect(within(panel('check')).getByTestId('sc-limits').textContent).toMatch(/trades — limit 3, count not entered · losing trades — limit 2, count not entered/)
    fireEvent.click(next)
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(panel('check').contains(document.activeElement)).toBe(true)
    expect(document.activeElement.closest('[id^="sc-"]')).toBeTruthy() // focus lands in the step that needs input
  })
})

describe('orientation after a reload', () => {
  it('the last view and sub-view come back for the same user; never the day filter; never for another user', async () => {
    await boot(); publish(); goInsights('discipline')
    // the only thing kept is view names, in this tab's sessionStorage (never localStorage, never trading data)
    const keys = Object.keys(window.sessionStorage).filter((k) => k.startsWith('tc-view-'))
    expect(keys).toHaveLength(1)
    expect(keys[0]).toMatch(/^tc-view-u-[0-9a-f]{32}$/)
    expect(Object.keys(JSON.parse(window.sessionStorage.getItem(keys[0]))).sort()).toEqual(['insightsTab', 'journalTab', 'moreTab', 'view'])
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith('tc-view-'))).toHaveLength(0)
    cleanup()
    await boot(); publish()
    expect(panel('insights').hidden).toBe(false)
    expect(document.getElementById('insights-panel-discipline').hidden).toBe(false)
    goInsights('execution')
    fireEvent.click(within(panel('insights')).getByRole('button', { name: /Open the 11 trades of .*Apr 22/ }))
    cleanup()
    await boot(); publish()
    expect(panel('journal').hidden).toBe(false) // the view is remembered…
    expect(screen.queryByTestId('ex-day-filter')).toBe(null) // …the day filter is not (memory only, never stale)
    cleanup()
    await boot('u2'); publish('u2')
    expect(panel('today').hidden).toBe(false) // another sign-in starts on Today
  })
})
