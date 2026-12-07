// V1.6 Performance Intelligence, end to end in the app, with SYNTHETIC histories (v16Synthetic.js): Insights › Patterns
// for one account label at a time; any group opens exactly its round trips in Journal › CSV trades (a visible, removable
// filter that names the group and counts what it hides) and comes back to Patterns; the fee topic opens the day that made
// money before fees and not after; the optional day note is kept on this device only and shows on Today the next day.
// Looking, filtering and noting write NOTHING to the cloud Journal.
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
const { V16_FILE_1, V16_FILE_2, V16_DAY_FEES, V16_OTHER_FILE, V16_DAYS } = await import('./fixtures/v16Synthetic.js')
const { goInsights, goView } = await import('./nav.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
function state() {
  let s = emptyState()
  for (const [text, fileName, accountLabel] of [[V16_FILE_1, 'may-a.csv', 'Sim Eval 1'], [V16_FILE_2, 'may-b.csv', 'Sim Eval 1'], [V16_OTHER_FILE, 'other.csv', 'Sim Eval 2']]) {
    const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  return { ...s, external: { ...s.external, dayFeesCents: { ...V16_DAY_FEES } } }
}
async function boot() {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  const s = state()
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
  act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...executionSnapshot(lab, s, j), scope: labStorageScope('u1') }) })
}
const panel = (k) => document.getElementById(`view-panel-${k}`)
const patterns = () => within(panel('insights')).getByTestId('pt-account')
const list = () => screen.getByTestId('csv-executions')
const rows = () => within(list()).queryAllByTestId('ex-trip')
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const topic = (name) => fireEvent.click(within(panel('insights')).getByRole('button', { name }))
const noteKey = () => `tc-day-notes-${labStorageScope('u1')}`

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear(); for (const f of WRITERS) fsMod[f].mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('Insights › Patterns', () => {
  it('opens on the most recently traded label, says what is counted and which sessions are left out', async () => {
    await boot(); goInsights('patterns')
    const scope = within(panel('insights')).getByTestId('pt-scope').textContent
    expect(scope).toMatch(/^Sim Eval 1/)
    expect(scope).toMatch(/26 counted round trips \(9 not counted: start or end not proven\)/)
    expect(scope).toMatch(/3 of 6 sessions with every trade proven/)
    expect(scope).toMatch(/leave out Mon, May 4, Fri, May 8, Mon, May 11/)
    // the labels are never combined
    expect(within(panel('insights')).getByRole('group', { name: 'Account label' })).toBeTruthy()
    expect(within(patterns()).getByTestId('pt-n1to3').textContent).toMatch(/9 trips/)
  })
  it('a group opens exactly its round trips in Journal › CSV trades, named, counted, and comes back', async () => {
    await boot(); goInsights('patterns')
    const g = within(patterns()).getByTestId('pt-after-run')
    const n = Number(g.textContent.match(/(\d+) trips?/)[1])
    expect(n).toBeGreaterThan(0)
    fireEvent.click(within(g).getByRole('button', { name: /^Open the \d+ trades?: Right after 2 or more losses in a row, in Journal, CSV trades$/ }))
    await tick()
    expect(panel('journal').hidden).toBe(false)
    const chip = screen.getByTestId('ex-set-filter').textContent
    expect(chip).toMatch(new RegExp(`Showing Right after 2 or more losses in a row · ${n} of 35 trades \\(${35 - n} hidden by this filter\\)`))
    expect(rows()).toHaveLength(n)
    fireEvent.click(within(screen.getByTestId('ex-set-filter')).getByRole('button', { name: 'Back to Patterns' }))
    await tick()
    expect(panel('insights').hidden).toBe(false)
    expect(document.getElementById('insights-tab-patterns').getAttribute('aria-selected')).toBe('true')
    // Clear removes the filter and shows every trade of the label
    fireEvent.click(within(patterns()).getByTestId('pt-after-run').querySelector('button'))
    await tick()
    fireEvent.click(within(screen.getByTestId('ex-set-filter')).getByRole('button', { name: /^Clear the filter/ }))
    await tick()
    expect(screen.queryByTestId('ex-set-filter')).toBe(null)
    expect(rows()).toHaveLength(35)
    // the way back survives Clear (UX review 2026-11-02)
    fireEvent.click(within(list()).getByRole('button', { name: 'Back to Patterns' }))
    await tick()
    expect(document.getElementById('insights-tab-patterns').getAttribute('aria-selected')).toBe('true')
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('the other label: nothing counted until its flat check, and every order-based figure says so', async () => {
    await boot(); goInsights('patterns')
    fireEvent.click(within(within(panel('insights')).getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }))
    expect(within(panel('insights')).getByTestId('pt-scope').textContent).toMatch(/^Sim Eval 2.*3 imported round trips — analysis awaiting evidence/)
    expect(within(panel('insights')).getByTestId('pt-evidence').textContent).toMatch(/3 round trips on the first or last traded day/)
    // App gating (signed in, reset state confirmed): the button opens Review › Export boundaries, with the way back
    expect(within(panel('insights')).queryByTestId('pt-flat-unavailable')).toBeNull()
    fireEvent.click(within(panel('insights')).getByTestId('pt-flat-check'))
    await tick()
    expect(panel('lab').hidden).toBe(false)
    expect(within(panel('lab')).getByTestId('boundary-panel')).toBeTruthy()
    expect(within(panel('lab')).getByTestId('bc-back').textContent).toBe('Back to Patterns')
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
    goInsights('patterns')
    topic('What’s reliable')
    const rel = within(panel('insights')).getByTestId('pt-reliability').textContent
    expect(rel).toMatch(/Order within a session.*Not available/)
    expect(rel).toMatch(/Planned risk, R, setups and rule-following.*Not available/)
    expect(rel).toMatch(/Broker import is off/)
  })
  it('fees: from the days that have one; the day that made money before fees and not after opens in the Journal', async () => {
    await boot(); goInsights('patterns'); topic('Fees')
    const f = within(panel('insights')).getByTestId('pt-fees').textContent
    expect(f).toMatch(/4 of 6 trading days have a fee you typed/)
    expect(f).toMatch(/fees \$116\.00/)
    expect(f).toMatch(/Fees per contract round turn: \$4\.00 \(29 contracts\)/)
    expect(f).toMatch(/No fee typed for Fri, May 8, Mon, May 11/)
    fireEvent.click(within(within(panel('insights')).getByTestId('pt-green-to-red')).getByRole('button', { name: /May 7, 2026/ }))
    await tick()
    expect(screen.getByTestId('ex-day-filter').textContent).toMatch(/Showing Thu, May 7 · 5 of 35 trades/)
    expect(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Patterns' })).toBeTruthy()
  })
  it('sessions: the up / down table names its sample and opens each side', async () => {
    await boot(); goInsights('patterns'); topic('Sessions')
    const c = within(panel('insights')).getByTestId('pt-compare')
    expect(within(c).getByRole('table')).toBeTruthy()
    expect(c.textContent).toMatch(/Fewer than 5 sessions on a side: its figures stay hidden/)
    expect(within(c).getByRole('button', { name: /^Open the 5 trades: sessions that finished up/ })).toBeTruthy()
  })
})

describe('the daily trading review and the discipline note', () => {
  it('Today shows the review stages; a discipline note for the latest day is kept on this device only and shows on Today', async () => {
    await boot()
    const r = within(panel('today')).getByTestId('today-review')
    expect(within(r).getByTestId('today-stage-import').textContent).toMatch(/Latest day in your CSV: Mon, May 11, 2026/)
    expect(within(r).getByTestId('today-stage-note').textContent).toMatch(/No note for Mon, May 11, 2026 yet \(optional\)/)
    fireEvent.click(within(r).getByRole('button', { name: /^Record discipline — Mon, May 11, 2026, Sim Eval 1/ }))
    await tick()
    expect(document.activeElement.id).toBe('day-note-h') // straight to the note
    const form = screen.getByTestId('day-note')
    expect(form.textContent).toMatch(/Discipline note · Mon, May 11 — Sim Eval 1, optional/)
    fireEvent.click(within(form).getByRole('radio', { name: 'Partly' }))
    fireEvent.change(within(form).getByRole('textbox', { name: /What you noticed/ }), { target: { value: 'Two quick re-entries after the first loss.' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save note' }))
    await tick()
    const stored = JSON.parse(window.localStorage.getItem(noteKey()))
    expect(stored.notes['Sim Eval 1|2026-05-11']).toMatchObject({ plan: 'partly', text: 'Two quick re-entries after the first loss.' })
    goView('today')
    const n2 = within(panel('today')).getByTestId('today-stage-note')
    expect(n2.textContent).toMatch(/Note saved for Mon, May 11, 2026 · Plan followed: Partly.*Two quick re-entries after the first loss\./)
    expect(within(n2).getByRole('button', { name: /^View\/edit discipline note — Mon, May 11, 2026, Sim Eval 1/ })).toBeTruthy()
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('a note is per account label and day: the other label on the same day has its own (empty) note', async () => {
    window.localStorage.setItem(noteKey(), JSON.stringify({ v: 1, notes: { [`Sim Eval 1|${V16_DAYS[4]}`]: { plan: 'yes', text: 'one', atMs: 5 } } }))
    await boot(); goInsights('execution')
    fireEvent.click(within(within(panel('insights')).getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }))
    fireEvent.click(within(panel('insights')).getByRole('button', { name: /Open the 3 trades of .*May 8.* in Journal, CSV trades/ }))
    await tick()
    const form = screen.getByTestId('day-note')
    expect(form.textContent).toMatch(/Sim Eval 2/)
    expect(within(form).getByRole('textbox', { name: /What you noticed/ }).value).toBe('')
    expect(within(form).queryByRole('button', { name: 'Remove note' })).toBe(null)
  })
  it('the Patterns tab is remembered for the tab like the other views', async () => {
    await boot(); goInsights('patterns')
    const saved = Object.keys(window.sessionStorage).find((k) => k.startsWith('tc-view-'))
    expect(JSON.parse(window.sessionStorage.getItem(saved))).toMatchObject({ view: 'insights', insightsTab: 'patterns' })
  })
})

describe('review fixes (2026-11-02)', () => {
  it('Remove note keeps keyboard focus in the form (on its heading)', async () => {
    window.localStorage.setItem(noteKey(), JSON.stringify({ v: 1, notes: { 'Sim Eval 1|2026-05-11': { plan: 'no', text: 'x', atMs: 5 } } }))
    await boot()
    fireEvent.click(within(within(panel('today')).getByTestId('today-review')).getByRole('button', { name: /^View\/edit discipline note/ }))
    await tick()
    const form = screen.getByTestId('day-note')
    expect(within(form).getByRole('textbox', { name: /What you noticed/ }).value).toBe('x')
    fireEvent.click(within(form).getByRole('button', { name: 'Remove note' }))
    await tick()
    expect(document.activeElement.id).toBe('day-note-h')
    expect(JSON.parse(window.localStorage.getItem(noteKey())).notes).toEqual({})
  })
  it('the phone tab labels are short, the accessible names stay complete', async () => {
    await boot(); goView('insights')
    const t = document.getElementById('insights-tab-discipline')
    expect(t.querySelector('.tabs__short').textContent).toBe('Discipline')
    expect(t.querySelector('.tabs__long').textContent).toBe('Discipline · your Journal')
  })
})

// V1.6 release ruling (2026-11-02): Execution's re-entry figures (V1.2, entry order) and Patterns' (after a closed trade,
// proven sessions) are different metrics; each is named apart, says what it covers, and shows its own engine's values.
describe('re-entry figures: two metrics, named apart', () => {
  const sim1 = () => {
    const s = state(), lab = deriveLab(s)
    return executionSnapshot(lab, s, journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })).accounts.find((a) => a.account === 'Sim Eval 1')
  }
  it('Execution › Sequence shows "Next trade (entry order)" with the V1.2 values and its definition', async () => {
    const a = sim1()
    await boot(); goInsights('execution')
    const p = panel('insights')
    expect(within(p).getByTestId('ex-reentry-metric').textContent).toMatch(new RegExp(`^Next trade \\(entry order\\): ${a.sequence.reentry.pairs} pairs of consecutive trades`))
    for (const g of a.sequence.reentry.groups.filter((x) => x.n)) {
      expect(p.textContent).toContain(`${g.label}: ${g.n} next trade${g.n === 1 ? '' : 's'}`)
      expect(g.label).toMatch(/^Next trade after a /)
    }
    expect(within(p).getByTestId('ex-reentry-note').textContent).toMatch(/counts a trade entered before the previous one closed.*Patterns › Sequence counts a different figure \(re-entry after a closed trade, proven sessions only\)/)
  })
  it('Patterns shows "Re-entry after a closed trade", its coverage and its own values', async () => {
    const a = sim1()
    await boot(); goInsights('patterns')
    const card = within(patterns()).getByRole('heading', { name: 'Re-entry after a closed trade' }).closest('.ex-card')
    const r = a.patterns.reentry
    expect(card.textContent).toContain(`Covers ${r.pairs} pair${r.pairs === 1 ? '' : 's'} from ${r.provenSessions} of ${r.sessions} sessions`)
    expect(card.textContent).toMatch(/Execution › Sequence counts a different figure \(next trade \(entry order\)\)/)
    for (const g of r.groups) {
      expect(g.label).toMatch(/^Re-entry after a /)
      expect(card.textContent).toContain(g.label)
    }
    expect(card.textContent).not.toMatch(/Next trade after a /)
  })
})
