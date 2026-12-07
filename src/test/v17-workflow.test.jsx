// V1.7 Trading Intelligence & Workflow Clarity, end to end in the app with SYNTHETIC histories (v17Synthetic.js; the
// shapes the owner reported, none of his data): what happened → what deserves attention → the exact trades → the
// owner's own note → back to the same day → the lesson while preparing the next session. Looking and noting write
// NOTHING to the cloud Journal; the Session Check's states never move because of a note or a finding.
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

describe('what happened, and what deserves attention — first', () => {
  it('Today: each account label on its own; the giveback is named under Sim Eval 1 and nowhere else', async () => {
    await boot()
    const r1 = sim1Row()
    expect(r1.textContent).toMatch(/−\$500\.00/)
    expect(r1.textContent).toMatch(/Net Not known/)
    expect(within(r1).getByTestId('today-finding').textContent).toMatch(/^Worth a look: Up \+\$875\.00 at the best closed-trade point, finished at −\$500\.00\. \$1,375\.00 given back by the 3 round trips after that point/)
    // Sim Eval 2 trades the same date: its own figures only (it gave back $25 of a $50 best point — the Lab's 50% rule)
    const r2 = within(today()).getAllByTestId('today-day').find((d) => /Sim Eval 2/.test(d.textContent))
    expect(r2.textContent).toMatch(/\+\$25\.00/)
    expect(r2.textContent).not.toMatch(/775|562\.50|1,375\.00/)
    expect(within(r2).getByTestId('today-finding').textContent).toMatch(/Up \+\$50\.00 at the best closed-trade point, finished at \+\$25\.00/)
    expect(today().textContent).not.toMatch(/−\$475\.00/) // the two labels are never added together
  })
  it('the day review lists the findings; the giveback opens EXACTLY its 3 trades, and comes back to the same day', async () => {
    await boot(); await openSim1Day()
    const dr = screen.getByTestId('ex-day-review')
    expect(dr.textContent).toMatch(/Tue, Jun 9, 2026 · Sim Eval 1/)
    const g = within(dr).getByTestId('ex-finding-giveback')
    expect(g.textContent).toMatch(/3 of 3 trades not proven yet \(see their tags\)/) // the unproven export end is said, never hidden
    expect(rows()).toHaveLength(V17_GIVEBACK.trips)
    fireEvent.click(within(g).getByRole('button', { name: /^Show these 3 trades/ })); await tick()
    expect(rows()).toHaveLength(V17_GIVEBACK.tradesAfterPeak)
    // the rows shown are the Lab's own after-peak trips, and they add up to minus the giveback
    const a = snapNow.accounts.find((x) => x.account === 'Sim Eval 1')
    const shownGross = rows().map((r) => a.list.find((t) => r.textContent.includes(new Date(t.entryMs).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/, ''))))
    expect(shownGross.every(Boolean)).toBe(true)
    const chip = screen.getByTestId('ex-find-filter')
    expect(chip.textContent).toMatch(/Showing Up \+\$875\.00 at the best closed-trade point, finished at −\$500\.00 · 3 of the day.s 5 trades/)
    expect(document.activeElement.id).toBe('ex-find-filter-h')
    fireEvent.click(within(chip).getByRole('button', { name: "Back to the day's review" })); await tick()
    expect(document.activeElement.id).toBe('ex-day-review-h')
    expect(rows()).toHaveLength(V17_GIVEBACK.trips)
    expect(screen.getByTestId('ex-day-filter').textContent).toMatch(/Showing Tue, Jun 9/) // same day, same label
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('a calm day shows no finding (ordinary variance is not dramatised)', async () => {
    await boot()
    goInsights('execution')
    // open Jun 1 of Sim Eval 1 through the Journal day filter (Execution › days)
    act(() => {})
    fireEvent.click(within(panel('insights')).getByRole('button', { name: /Open the 4 trades of .*Jun 1.* in Journal, CSV trades/ })); await tick()
    expect(within(screen.getByTestId('ex-day-review')).queryByTestId('ex-findings')).toBeNull()
  })
})

describe('the owner\'s note, from a finding, back to the same day', () => {
  it('Note it shows what was being looked at (never saved into the note); save; back; the note is the owner\'s words only', async () => {
    await boot(); await openSim1Day()
    fireEvent.click(within(screen.getByTestId('ex-finding-giveback')).getByRole('button', { name: /^Note it/ })); await tick()
    expect(document.activeElement.id).toBe('day-note-h')
    const form = screen.getByTestId('day-note')
    expect(within(form).getByTestId('day-note-context').textContent).toMatch(/You were looking at: Up \+\$875\.00 at the best closed-trade point, finished at −\$500\.00\. Your note is your own words — nothing here is filled in for you\./)
    expect(within(form).getByRole('textbox', { name: /What you noticed/ }).value).toBe('') // nothing pre-filled, no accusation
    expect(form.querySelector('input[type=radio]:checked')).toBeNull()
    fireEvent.click(within(form).getByRole('radio', { name: 'No' }))
    fireEvent.change(within(form).getByRole('textbox', { name: /What you noticed/ }), { target: { value: 'Kept trading after I said I would stop.' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save note' })); await tick()
    const saved = JSON.parse(window.localStorage.getItem(noteKey())).notes[`Sim Eval 1|${V17_GIVEBACK.day}`]
    expect(Object.keys(saved).sort()).toEqual(['atMs', 'plan', 'text']) // the existing note model: no finding, no verdict
    expect(saved).toMatchObject({ plan: 'no', text: 'Kept trading after I said I would stop.' })
    fireEvent.click(within(form).getByRole('button', { name: "Back to the day's review" })); await tick()
    expect(document.activeElement.id).toBe('ex-day-review-h')
    expect(screen.getByTestId('ex-day-review').textContent).toMatch(/Discipline note saved · Plan followed: No/)
    // later: edit it
    fireEvent.click(within(screen.getByTestId('ex-day-review')).getByRole('button', { name: 'View/edit discipline note' })); await tick()
    fireEvent.change(within(screen.getByTestId('day-note')).getByRole('textbox', { name: /What you noticed/ }), { target: { value: 'Stop after the best point next time.' } })
    fireEvent.click(within(screen.getByTestId('day-note')).getByRole('button', { name: 'Save note' })); await tick()
    expect(JSON.parse(window.localStorage.getItem(noteKey())).notes[`Sim Eval 1|${V17_GIVEBACK.day}`].text).toBe('Stop after the best point next time.')
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('preparing the next session: the last note is shown in the Session Check as the owner\'s words — every check state is the same with or without it', async () => {
    await boot('2026-06-10T13:00:00Z') // next morning, before the window
    goView('Session Check')
    const states = () => [...panel('check').querySelectorAll('.gate')].map((g) => g.className).join('|') + panel('check').querySelector('[data-testid="sc-limits"]').textContent
    const before = states()
    expect(panel('check').querySelector('[data-testid="sc-last-note"]')).toBeNull()
    cleanup(); bridge.setLabExecution(null)
    window.localStorage.setItem(noteKey(), JSON.stringify({ v: 1, notes: { [`Sim Eval 1|${V17_GIVEBACK.day}`]: { plan: 'no', text: 'Stop after the best point next time.', atMs: 5 } } }))
    await boot('2026-06-10T13:00:00Z'); goView('Session Check')
    const last = panel('check').querySelector('[data-testid="sc-last-note"]')
    expect(last.textContent).toMatch(/Your last note · Tue, Jun 9, 2026 · Sim Eval 1 Plan followed: No\. Stop after the best point next time\. Your words — not a rule this check uses\./)
    expect(states()).toBe(before)
  })
  it('skipping the note is fine: nothing nags, nothing is required', async () => {
    await boot(); await openSim1Day()
    expect(screen.getByTestId('ex-day-review').textContent).toMatch(/No discipline note for this day yet \(optional\)/)
    expect(window.localStorage.getItem(noteKey())).toBeNull()
  })
})

describe('Session Check: one dominant action at each moment (presentation only)', () => {
  const solid = () => [...panel('check').querySelectorAll('button.primary')].map((b) => b.textContent.trim())
  it('while the window is open the end-of-day declaration is outlined; after it, the declaration is the one solid action', async () => {
    await boot('2026-06-09T15:00:00Z') // Tue 11:00 ET: window open
    goView('Session Check')
    const declare = () => within(panel('check')).getByRole('button', { name: 'Declare this session' })
    expect(declare().classList.contains('primary')).toBe(false)
    cleanup(); bridge.setLabExecution(null)
    await boot() // Tue 16:30 ET: window shut
    goView('Session Check')
    expect(declare().classList.contains('primary')).toBe(true)
    expect(solid()).toEqual(['Declare this session'])
    // (the closed past-session section and its summary line: eod-csv-review-app.test.jsx, which publishes the Lab's day counts)
  })
})

describe('trade setups: optional context in the day, never homework', () => {
  it('a day with close same-direction entries offers them as an optional question; looking changes nothing', async () => {
    await boot()
    goInsights('execution')
    fireEvent.click(within(panel('insights')).getByRole('button', { name: /Open the 6 trades of .*Jun 2.* in Journal, CSV trades/ })); await tick()
    const st = screen.getByTestId('ex-setups')
    expect(st.textContent).toMatch(/^Optional: 2 groups of entries close together in the same direction on this day\. Were they attempts at the same setup\?/)
    expect(st.textContent).toMatch(/Nothing is grouped unless you confirm it there\. Skipping it changes nothing/)
    expect(within(st).getByRole('button', { name: 'Decide in Review › Trade setups' })).toBeTruthy()
    for (const b of within(st).getAllByRole('button')) expect(b.classList.contains('primary')).toBe(false)
    const before = JSON.stringify(bridge.getLabExecution())
    fireEvent.click(within(st).getByRole('button', { name: 'Look at group 1' })); await tick()
    expect(rows()).toHaveLength(2)
    expect(JSON.stringify(bridge.getLabExecution())).toBe(before) // looking never changes the history
  })
})

describe('the days stay apart', () => {
  it('the same date under the other label opens its own review with its own figures', async () => {
    await boot()
    fireEvent.click(within(within(today()).getAllByTestId('today-day').find((d) => /Sim Eval 2/.test(d.textContent))).getByRole('button', { name: /^Review my trading/ })); await tick()
    const dr = screen.getByTestId('ex-day-review')
    expect(dr.textContent).toMatch(/Tue, Jun 9, 2026 · Sim Eval 2/)
    expect(dr.textContent).not.toMatch(/775|562\.50/)
    expect(rows()).toHaveLength(2)
    expect(V17_DAYS).toContain(V17_GIVEBACK.day)
  })
})
