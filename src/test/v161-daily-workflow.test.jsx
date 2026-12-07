// V1.6.1 Daily workflow (owner finding 2026-11-02: Patterns and the day note were too small to find; Journal
// administration sat above the daily workflow). Today's Daily trading review — Import trades → Review performance →
// Record discipline — with ONE primary action, chosen from what exists; every step keeps account, date and the way
// back. SYNTHETIC histories only (v16Synthetic.js). Looking and noting write NOTHING to the cloud Journal.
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
const { V16_FILE_1, V16_FILE_2, V16_OTHER_FILE } = await import('./fixtures/v16Synthetic.js')
const { goInsights } = await import('./nav.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
function state() {
  let s = emptyState()
  for (const [text, fileName, accountLabel] of [[V16_FILE_1, 'may-a.csv', 'Sim Eval 1'], [V16_FILE_2, 'may-b.csv', 'Sim Eval 1'], [V16_OTHER_FILE, 'other.csv', 'Sim Eval 2']]) {
    const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  return s
}
async function boot({ at, history = true } = {}) {
  vi.setSystemTime(new Date(at))
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  if (!history) return
  const s = state()
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
  act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...executionSnapshot(lab, s, j), scope: labStorageScope('u1') }) })
}
const AFTER_SESSION_MAY_11 = '2026-05-11T20:30:00Z' // Mon 16:30 ET: trade date May 11, the CSV's latest day
const NEXT_MORNING = '2026-05-12T13:30:00Z' // Tue 09:30 ET: before the session
const panel = (k) => document.getElementById(`view-panel-${k}`)
const today = () => panel('today')
const primaries = () => [...today().querySelectorAll('button.primary')]
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const noteKey = () => `tc-day-notes-${labStorageScope('u1')}`

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear()
  for (const f of WRITERS) fsMod[f].mockClear()
})
afterEach(() => { cleanup(); vi.useRealTimers(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('Today: the daily trading review leads after the session, with one primary action', () => {
  it('A · returning user: review first, "Review my trading" is the one primary and opens that day and account', async () => {
    await boot({ at: AFTER_SESSION_MAY_11 })
    const h2 = [...today().querySelectorAll('h2')].map((h) => h.id)
    expect(h2.indexOf('today-review-h')).toBeLessThan(h2.indexOf('today-check-h')) // after the session: review first
    expect(h2.indexOf('today-review-h')).toBeLessThan(h2.indexOf('today-upkeep-h')) // administration below
    expect(primaries().map((b) => b.textContent)).toEqual(['Review my trading — Mon, May 11, 2026, Sim Eval 1'])
    const stage = within(today()).getByTestId('today-stage-review')
    expect(stage.getAttribute('aria-current')).toBe('step')
    expect(stage.textContent).toMatch(/Mon, May 11, 2026 · Sim Eval 1/)
    expect(stage.textContent).toMatch(/Net Not known \(no fee for this day yet\)/) // missing fees: never $0
    expect(stage.textContent).toMatch(/not broker-verified/)
    fireEvent.click(primaries()[0]); await tick()
    expect(panel('journal').hidden).toBe(false)
    expect(document.activeElement.id).toBe('ex-day-review-h')
    const dr = screen.getByTestId('ex-day-review')
    expect(dr.textContent).toMatch(/Mon, May 11, 2026 · Sim Eval 1/)
    expect(dr.textContent).toMatch(/No discipline note for this day yet/)
    expect(within(dr).getByRole('button', { name: 'Record discipline' }).classList.contains('primary')).toBe(true)
    expect(screen.getByTestId('ex-day-filter').textContent).toMatch(/Showing Mon, May 11/)
  })
  it('C · reflection: after opening the day, Record discipline becomes the suggestion; saved note shows on Today; reopening keeps it', async () => {
    await boot({ at: AFTER_SESSION_MAY_11 })
    fireEvent.click(primaries()[0]); await tick()
    // back to Today from the day: the review never says "reviewed" — only that the day was opened this visit
    fireEvent.click(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Today' })); await tick()
    expect(document.activeElement.id).toBe('today-review-h')
    expect(today().textContent).not.toMatch(/reviewed/i)
    expect(within(today()).getByTestId('today-stage-review').textContent).toMatch(/opened this visit/)
    expect(primaries().map((b) => b.textContent)).toEqual(['Record discipline — Mon, May 11, 2026, Sim Eval 1'])
    fireEvent.click(primaries()[0]); await tick()
    expect(document.activeElement.id).toBe('day-note-h')
    const form = screen.getByTestId('day-note')
    fireEvent.click(within(form).getByRole('radio', { name: 'No' }))
    fireEvent.change(within(form).getByRole('textbox', { name: /What you noticed/ }), { target: { value: 'Up early; I said I would stop and kept trading.' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save note' })); await tick()
    expect(JSON.parse(window.localStorage.getItem(noteKey())).notes['Sim Eval 1|2026-05-11']).toMatchObject({ plan: 'no', text: 'Up early; I said I would stop and kept trading.' })
    // the day's review reads the note back; the same day stays shown
    expect(screen.getByTestId('ex-day-review').textContent).toMatch(/Discipline note saved · Plan followed: No/)
    expect(within(screen.getByTestId('ex-day-review')).getByRole('button', { name: 'View/edit discipline note' })).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('day-note')).getByRole('button', { name: 'Back to Today' })); await tick()
    const n = within(today()).getByTestId('today-stage-note')
    expect(n.textContent).toMatch(/Note saved for Mon, May 11, 2026 · Plan followed: No/)
    expect(n.textContent).toMatch(/I said I would stop and kept trading/)
    // a note is not a verdict: no pass mark on this stage, even with "Plan followed: No"; its state is said in words
    expect(n.classList.contains('tdy-stage--done')).toBe(false)
    expect(within(n).getByRole('heading', { level: 3 }).textContent).toMatch(/^Reflect & commit \(note saved\)/)
    // nothing left to suggest in the review: the one primary goes back to the Session Check
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0].closest('.tdy-check')).toBeTruthy()
    // reopen the note: the same words
    fireEvent.click(within(n).getByRole('button', { name: /^View\/edit discipline note/ })); await tick()
    expect(within(screen.getByTestId('day-note')).getByRole('textbox', { name: /What you noticed/ }).value).toBe('Up early; I said I would stop and kept trading.')
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('D · investigation: Explore patterns from a day opens THAT account label and says its scope (finding → trades → back: v16-patterns-app)', async () => {
    await boot({ at: AFTER_SESSION_MAY_11 })
    goInsights('execution')
    fireEvent.click(within(within(panel('insights')).getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }))
    fireEvent.click(within(panel('insights')).getByRole('button', { name: /Open the 3 trades of .*May 8.* in Journal, CSV trades/ })); await tick()
    const dr = screen.getByTestId('ex-day-review')
    expect(dr.textContent).toMatch(/Fri, May 8, 2026 · Sim Eval 2/)
    expect(dr.textContent).toMatch(/Patterns cover every imported day of Sim Eval 2, not only this one/)
    fireEvent.click(within(dr).getByRole('button', { name: 'Explore patterns: Sim Eval 2, all imported days' })); await tick()
    expect(document.getElementById('insights-tab-patterns').getAttribute('aria-selected')).toBe('true')
    expect(within(panel('insights')).getByTestId('pt-scope').textContent).toMatch(/^Sim Eval 2/)
  })
  it('F · next session: the review offers the Session Check without changing it', async () => {
    await boot({ at: AFTER_SESSION_MAY_11 })
    const next = within(today()).getByTestId('today-next-session')
    expect(next.textContent).toMatch(/Next session · prepare it in the Session Check/)
    expect(next.textContent).not.toMatch(/complete|passed|failed/i) // never today's check state as if it were tomorrow's
    fireEvent.click(within(next).getByRole('button', { name: 'Prepare in Session Check' }))
    expect(panel('check').hidden).toBe(false)
  })
})

describe('Today adapts to the state, never two primaries', () => {
  it('before the session: the Session Check leads and is the one primary; the review marks its step without a second primary', async () => {
    await boot({ at: NEXT_MORNING })
    const h2 = [...today().querySelectorAll('h2')].map((h) => h.id)
    expect(h2.indexOf('today-check-h')).toBeLessThan(h2.indexOf('today-review-h'))
    expect(primaries()).toHaveLength(1)
    expect(primaries()[0].closest('.tdy-check')).toBeTruthy()
    expect(within(today()).getByTestId('today-stage-review').getAttribute('aria-current')).toBe('step')
    expect(within(today()).queryByTestId('today-next-session')).toBe(null)
  })
  it('no history: Import CSV is the suggested step; review and note say when they become available', async () => {
    await boot({ at: AFTER_SESSION_MAY_11, history: false })
    expect(primaries().map((b) => b.textContent)).toEqual(['Import CSV'])
    expect(within(today()).getByTestId('today-stage-review').textContent).toMatch(/Available once a CSV is imported/)
    fireEvent.click(primaries()[0])
    expect(panel('lab').hidden).toBe(false)
  })
  it('E · administration: Journal sync and flat checks keep their real counts in Data maintenance, below the review', async () => {
    await boot({ at: AFTER_SESSION_MAY_11 })
    const up = within(today()).getByTestId('today-upkeep')
    expect(up.textContent).toMatch(/\d+ CSV trades? ready to add to the Journal|\d+ CSV trades? need your flat check/)
    for (const b of within(up).getAllByRole('button')) expect(b.classList.contains('primary')).toBe(false)
  })
})
