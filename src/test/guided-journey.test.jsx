// Guided review (2026-11-13), end to end in the app with a SYNTHETIC two-day export (27 round trips, every one on the first
// or last traded day): the Import review on Today and in Review, the export-boundary questions (Yes / No / Not sure, no
// default) answered in ONE place with the SAME device answers Journal sync reads, every way in (Today, Execution, Patterns,
// Dashboard) and its way back, a reload that keeps the answers, and nothing written to the cloud Journal.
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
const { historyOf } = await import('./fixtures/execSnap.js')
const { buildCsv } = await import('./fixtures/v12Synthetic.js')
const { deriveLab } = await import('../review/index.js')
const { journalCandidates } = await import('../review/journalCandidates.js')
const { executionSnapshot } = await import('../review/executionSnapshot.js')
const { brokerSummariesOf } = await import('../review/store.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { goInsights } = await import('./nav.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const OPEN = 9 * 60 + 30
const day = (d, n) => Array.from({ length: n }, (_, i) => ({ day: d, atMin: OPEN + 6 * i, dir: 'long', qty: 1, entry: 5000, exits: [[1, i % 2 ? -1 : 2]] }))
const TWO_DAY = buildCsv([...day('2026-06-15', 14), ...day('2026-06-16', 13)], { firstId: 910000000000 })
const A = 'Sim Eval 3'
const scope = () => labStorageScope('u1')

let J = null
async function boot({ history = null } = {}) {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  const s = historyOf([[TWO_DAY, 'perf.csv', A]])
  const lab = deriveLab(s)
  J = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
  act(() => { bridge.setLabJournalCandidates(J); bridge.setLabExecution({ ...executionSnapshot(lab, s, J, { summaries: brokerSummariesOf(s), history }), scope: scope() }) })
}
const panel = (k) => document.getElementById(`view-panel-${k}`)
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const bc = () => within(panel('lab')).getByTestId('boundary-panel')
const stored = () => JSON.parse(window.localStorage.getItem(`tc-flat-checks-${scope()}`) || 'null')
const storedOther = () => JSON.parse(window.localStorage.getItem(`tc-flat-other-${scope()}`) || 'null')

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear(); for (const f of WRITERS) fsMod[f].mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('the Import review', () => {
  it('Today: one line with the waiting count, never a second primary, the way into Review › Export boundaries', async () => {
    await boot()
    const today = panel('today')
    const line = within(today).getByTestId('ir-compact-line').textContent
    expect(line).toMatch(/27 imported round trips wait for your export-boundary answers — they are in your gross/)
    const btn = within(today).getByTestId('ir-compact-boundaries')
    expect(btn.textContent).toBe('Answer export-boundary questions (27 round trips)')
    expect(btn.classList.contains('primary')).toBe(false)
    fireEvent.click(btn)
    await tick()
    expect(panel('lab').hidden).toBe(false)
    expect(bc()).toBeTruthy()
    expect(within(bc()).getByTestId('bc-back').textContent).toBe('Back to Today')
    fireEvent.click(within(bc()).getByTestId('bc-back'))
    await tick()
    expect(panel('today').hidden).toBe(false)
  })

  it('Review: count, gross, counted vs waiting, account, contract and dates; actions in order; fees named per date', async () => {
    await boot()
    const ir = within(panel('lab')).getByTestId('import-review')
    // Review V2.1: with one account label, which history, its dates and gross lead the Review (the results above); the
    // Import review says what is counted and what waits
    expect(within(ir).queryByText(/your label, not broker-verified/)).toBeNull()
    expect(within(ir).getByTestId('ir-coverage').textContent).toMatch(/^0 of 27 imported round trips proven — Insights, the Dashboard and patterns count only these \(the Review's gross includes every round trip in its scope\) — the rest are imported and in the gross; they wait for evidence/)
    const steps = [...ir.querySelectorAll('.ir-step')].map((x) => x.dataset.testid)
    expect(steps).toEqual(['ir-step-boundaries', 'ir-step-fees', 'ir-step-counts', 'ir-step-analytics', 'ir-step-reflect'])
    expect(within(ir).getByTestId('ir-step-boundaries').textContent).toMatch(/1 check waiting \(27 round trips\)/)
    expect(within(ir).getByTestId('ir-boundaries').classList.contains('primary')).toBe(false) // a neutral action, not a push toward Yes
    expect(within(ir).getByTestId('ir-step-fees').textContent).toMatch(/Mon, Jun 15: no fee source yet \(net not known — never shown as \$0\)/)
    expect(within(ir).getByTestId('ir-fees').textContent).toBe('Set up fees for Sim Eval 3')
    expect(within(ir).getByTestId('ir-step-reflect').textContent).toMatch(/^Optional/)
  })

  it('an archived evaluation says so on the review and on the questions', async () => {
    await boot({ history: { label: 'Eval 2', archived: true } })
    expect(within(panel('lab')).getByTestId('import-review').textContent).toMatch(/From an archived evaluation \(Eval 2\)/)
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries'))
    await tick()
    expect(bc().textContent).toMatch(/belong to the archived evaluation Eval 2 open in Review; they are never applied to another history or file/)
  })
})

describe('Review › Export boundaries', () => {
  it('asks the existing questions with Yes / No / Not sure and NO default; explains why, what flat means and what changes', async () => {
    await boot()
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries'))
    await tick()
    const p = bc()
    expect(p.textContent).toMatch(/does not record the date range you exported/)
    expect(p.textContent).toMatch(/What “flat” means here/)
    expect(p.textContent).toMatch(/Answer only from your Tradovate records — Not sure and No are fine/)
    expect(p.textContent).toMatch(/changing a Yes to No or Not sure removes that confirmation/)
    const qs = within(p).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
    expect(qs).toHaveLength(3) // coverage, no carried-in position, no remaining position
    expect(qs[0].textContent).toMatch(/^Export coverage \(from my Tradovate records\): the date range I chose for perf\.csv starts before .* and ends after .*\. I checked the range I exported — the file does not say\./)
    expect(qs[1].textContent).toMatch(/^No carried-in position:/)
    expect(qs[2].textContent).toMatch(/^No remaining position:/)
    for (const q of qs) {
      const radios = within(q).getAllByRole('radio')
      expect(radios.map((r) => r.parentElement.textContent)).toEqual(['Not sure', 'No', 'Yes, this is true']) // Yes last: arrowing never lands on it first
      expect(radios.some((r) => r.checked)).toBe(false) // never a default
    }
    expect(within(p).getByTestId('bc-eligible').textContent).toMatch(/If every answer is Yes: 27 round trips \(Mon, Jun 15, Tue, Jun 16\) are counted, and Mon, Jun 15, Tue, Jun 16 can be used for sequence and giveback/)
    expect(within(p).getByTestId('bc-state').textContent).toBe('Not answered · 0 of 27 round trips counted now, 27 still unproven')
    expect(within(p).getByTestId('bc-skip').textContent).toBe('Skip for now')
  })

  it('Yes is stored in the SAME flat-check store Journal sync reads (no second record); Journal sync shows it ticked', async () => {
    await boot()
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries'))
    await tick()
    const qs = within(bc()).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
    fireEvent.click(within(qs[0]).getByRole('radio', { name: 'Yes, this is true' }))
    fireEvent.click(within(qs[1]).getByRole('radio', { name: 'Yes, this is true' }))
    fireEvent.click(within(qs[2]).getByRole('radio', { name: 'Not sure' }))
    await tick()
    const key = J.checks[0].key
    const s = stored()
    expect(Object.keys(s.checks)).toEqual([key])
    expect(s.checks[key]).toMatchObject({ coverage: true, start: true })
    expect(s.checks[key].end).toBeUndefined()
    expect(storedOther()).toEqual({ v: 1, answers: { [key]: { end: 'unsure' } } })
    // Journal sync: the same answer, ticked where Yes, unticked where Not sure
    fireEvent.click(document.getElementById('view-tab-journal')); await tick()
    fireEvent.click(document.getElementById('journal-tab-sync')); await tick()
    const flat = document.getElementById('jsync-flat')
    const boxes = flat.querySelectorAll('input[type=checkbox]')
    expect([...boxes].map((b) => b.checked)).toEqual([true, true, false])
    // a tick in Journal sync is a Yes everywhere: the Not sure goes
    fireEvent.click(boxes[2]); await tick()
    expect(stored().checks[key].end).toBe(true)
    expect(storedOther()).toEqual({ v: 1, answers: {} })
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })

  it('every question answered No / Not sure: Today stops asking, Execution says so quietly with "Review your answers"', async () => {
    await boot()
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries')); await tick()
    const qs = within(bc()).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
    // one No leaves the other questions open: still asked (re-review N1)
    fireEvent.click(within(qs[0]).getByRole('radio', { name: 'No', exact: true })); await tick()
    expect(within(panel('today')).getByTestId('import-review-compact')).toBeTruthy()
    // every open question answered No / Not sure: nothing is asked any more
    fireEvent.click(within(qs[1]).getByRole('radio', { name: 'Not sure', exact: true }))
    fireEvent.click(within(qs[2]).getByRole('radio', { name: 'Not sure', exact: true })); await tick()
    expect(within(panel('today')).queryByTestId('import-review-compact')).toBeNull()
    goInsights('execution')
    expect(within(panel('insights')).queryByTestId('ex-flat-check')).toBeNull()
    expect(within(panel('insights')).getByTestId('ex-flat-answered').textContent).toMatch(/^27 stay unproven: you answered No or Not sure\. Review your answers$/)
    expect(within(panel('lab')).getByTestId('ir-step-boundaries').textContent).toMatch(/The check is answered \(some No or Not sure: those round trips stay unproven\)/)
  })

  it('a reload keeps every answer (Yes and No), nothing is asked twice', async () => {
    await boot()
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries'))
    await tick()
    let qs = within(bc()).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
    fireEvent.click(within(qs[0]).getByRole('radio', { name: 'Yes, this is true' }))
    fireEvent.click(within(qs[2]).getByRole('radio', { name: 'No' }))
    await tick()
    cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null)
    await boot()
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries'))
    await tick()
    qs = within(bc()).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
    expect(within(qs[0]).getByRole('radio', { name: 'Yes, this is true' }).checked).toBe(true)
    expect(qs[1].querySelectorAll('input:checked')).toHaveLength(0)
    expect(within(qs[2]).getByRole('radio', { name: 'No' }).checked).toBe(true)
    // the start question is still unanswered: the check stays open (one No never closes it)
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^Partly answered/)
    fireEvent.click(within(qs[1]).getByRole('radio', { name: 'Not sure', exact: true })); await tick()
    expect(within(bc()).getByTestId('bc-state').textContent).toMatch(/^You answered No to a question/)
    expect(within(bc()).getByTestId('bc-resolve').textContent).toMatch(/import an export whose date range also covers the trading day before Mon, Jun 15 and the day after Tue, Jun 16/)
  })

  it('keyboard: the questions are radio groups reachable by Tab, the heading takes focus on arrival, Skip returns to the review', async () => {
    await boot()
    fireEvent.click(within(panel('lab')).getByTestId('ir-boundaries'))
    await tick()
    expect(document.activeElement.id).toBe('bc-h')
    expect(document.getElementById('bc-h').getAttribute('tabindex')).toBe('-1')
    // no container around the answers takes focus (the WebKit first-tap fix)
    for (const el of bc().querySelectorAll('fieldset, .jsync__check, .bc-group')) expect(el.hasAttribute('tabindex')).toBe(false)
    fireEvent.click(within(bc()).getByTestId('bc-skip'))
    await tick()
    expect(within(panel('lab')).queryByTestId('boundary-panel')).toBeNull()
    expect(document.activeElement.id).toBe('ir-h')
  })
})

describe('every way in leads to the questions, and back', () => {
  it('Execution: "Answer export-boundary questions" opens them (never Journal sync), with the way back to Execution', async () => {
    await boot(); goInsights('execution')
    const btn = within(panel('insights')).getByTestId('ex-flat-check')
    expect(btn.textContent).toBe('Answer export-boundary questions (27)')
    fireEvent.click(btn); await tick()
    expect(panel('lab').hidden).toBe(false)
    expect(panel('journal').hidden).toBe(true)
    // lands on THAT label's first waiting question (its group heading), not the top of the panel
    expect(document.activeElement.id).toMatch(/^jsync-chk-.*-bc$/)
    expect(document.activeElement.textContent).toBe('ESM6 · account Sim Eval 3 (CSV label)')
    fireEvent.click(within(bc()).getByTestId('bc-back')); await tick()
    expect(panel('insights').hidden).toBe(false)
    expect(document.getElementById('insights-tab-execution').getAttribute('aria-selected')).toBe('true')
    // the way back closed the panel: Review is not left with the questions open
    expect(within(panel('lab')).queryByTestId('boundary-panel')).toBeNull()
  })

  it('Dashboard: says why figures are not shown (not a zero), links to the questions, and comes back with its filters', async () => {
    await boot(); goInsights('dashboard')
    const db = within(panel('insights')).getByTestId('dashboard')
    expect(within(db).getByTestId('db-evidence').textContent).toMatch(/^27 of 27 imported round trips are not counted yet \(all imported days of this label, whatever the range\)\. Gross, fees and the daily bars include every round trip/)
    expect(within(db).getByTestId('db-kpi-won').textContent).toMatch(/none counted yet — waiting for evidence/)
    // Premium Cockpit final polish: counted against imported, said in words (never 0 trades); the four outcome measures one
    // group with the reason, inside it — not four repeated tiles among the results
    expect(within(db).getByTestId('db-evidence-meter').textContent).toBe('0 counted · 27 waiting · 27 imported round trips')
    const waiting = within(db).getByTestId('db-kpi-waiting')
    expect(waiting.textContent).toMatch(/^Not known yet: none of 27 round trips in this range is counted/)
    for (const id of ['db-kpi-won', 'db-kpi-pf', 'db-kpi-avg', 'db-kpi-exp']) expect(within(waiting).getByTestId(id)).toBeTruthy()
    expect(within(db).getByTestId('db-kpi-gross').closest('.db-kpis--hero')).toBeTruthy()
    fireEvent.click(within(db).getByRole('button', { name: 'Custom dates' })) // a filter the trader set (keeps every row)
    fireEvent.click(within(db).getByTestId('db-flat-check')); await tick()
    expect(within(bc()).getByTestId('bc-back').textContent).toBe('Back to Dashboard')
    fireEvent.click(within(bc()).getByTestId('bc-back')); await tick()
    expect(document.getElementById('insights-tab-dashboard').getAttribute('aria-selected')).toBe('true')
    expect(within(panel('insights')).getByRole('button', { name: 'Custom dates' }).getAttribute('aria-pressed')).toBe('true')
  })
})
