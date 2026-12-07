// V2.0 Insights › Dashboard, end to end in the app with SYNTHETIC histories only: the figures equal Insights › Execution's,
// filters move every figure, every drill-down opens exactly the records behind it and comes back with the label and range
// kept, one label never leaks into another, navigating writes nothing, and the Session Check does not move.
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
await import('../../docs/registry/PLAYBOOK.md?raw')

const { default: App } = await import('../App.jsx')
const bridge = await import('../ui/review/labBridge.js')
const fsMod = await import('../journal/firestore.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { disciplineKey, disciplineRecord, emptyDiscipline, addCommitment, withAssessment } = await import('../discipline/disciplineStore.js')
const { snapshotOf, V17_FILES, acct } = await import('./fixtures/execSnap.js')
const { goView, goInsights } = await import('./nav.js')
const { buildManualRate } = await import('../review/feeRates.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const UID = 'u1'
const built = snapshotOf(V17_FILES)
const push = (uid = UID, snap = built.snap) => act(() => { bridge.setLabJournalCandidates(built.jcand); bridge.setLabExecution({ ...snap, scope: labStorageScope(uid) }) })
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
async function boot(at = '2026-06-09T20:30:00Z', { uid = UID, csv = true } = {}) {
  vi.setSystemTime(new Date(at))
  render(<App auth={{ user: { uid, email: `${uid}@test` }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  if (csv) push(uid)
}
const db = () => within(screen.getByTestId('dashboard'))
const text = (id) => screen.getByTestId(id).textContent
const open = async () => { goInsights('dashboard'); await tick() }
const press = (id, key) => fireEvent.keyDown(screen.getByTestId(id), { key })
const preset = (name) => fireEvent.click(within(db().getByRole('group', { name: 'Date range' })).getByRole('button', { name }))
const shownTrips = () => document.querySelectorAll('#view-panel-journal [data-testid="ex-trip"]').length

let errSpy, warnSpy
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear()
  for (const f of WRITERS) fsMod[f].mockClear()
  errSpy = vi.spyOn(console, 'error'); warnSpy = vi.spyOn(console, 'warn')
})
afterEach(() => {
  try {
    cleanup(); bridge.setLabExecution(null); bridge.setLabJournalCandidates(null)
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
    expect(errSpy).not.toHaveBeenCalled(); expect(warnSpy).not.toHaveBeenCalled()
  } finally { errSpy.mockRestore(); warnSpy.mockRestore(); vi.useRealTimers() }
})

describe('the Dashboard tab', () => {
  it('is the first Insights tab and the default; it costs nothing until first opened; there is no new top-level destination', async () => {
    await boot()
    expect(screen.queryByTestId('dashboard')).toBeNull()
    goView('Insights'); await tick()
    const tabs = within(document.getElementById('view-panel-insights')).getByRole('tablist', { name: 'Insight layers' })
    expect(within(tabs).getAllByRole('tab').map((t) => t.id)).toEqual(['insights-tab-dashboard', 'insights-tab-execution', 'insights-tab-patterns', 'insights-tab-discipline', 'insights-tab-intel']) // + V2.4 Trading intelligence (an Insights view, not a new destination)
    expect(screen.getByTestId('dashboard')).toBeTruthy()
    expect(document.querySelector('[id^="view-tab-dashboard"]')).toBeNull()
  })
  it('without a CSV: says so and offers the Lab; never a $0 figure', async () => {
    await boot('2026-06-09T20:30:00Z', { csv: false })
    await open()
    expect(text('db-empty')).toMatch(/No CSV history on this device yet/)
    expect(text('dashboard')).not.toMatch(/\$0/)
  })
  it('a withheld history: nothing is shown until it reconciles', async () => {
    await boot('2026-06-09T20:30:00Z', { csv: false })
    push(UID, { v: 'EXEC-1', status: 'withheld', failedChecks: 2, history: null, accounts: [] })
    await open()
    expect(text('db-withheld')).toMatch(/2 reconciliation checks failed/)
    expect(screen.queryByTestId('db-kpis')).toBeNull()
  })
})

describe('figures', () => {
  it('KPIs equal Insights › Execution for the whole history; the context line names label, dates, days, trips and scope', async () => {
    await boot(); await open()
    const a = acct(built.snap, 'Sim Eval 1')
    expect(text('db-context')).toMatch(/Sim Eval 1.*Mon, Jun 1 – Tue, Jun 9, 2026.*5 trading days.*22 round trips \(9 not proven\)/)
    expect(text('db-kpi-gross')).toMatch(/−\$100\.00/)
    expect(text('db-kpi-net')).toMatch(/Net P&L unknown.*Not known.*no fee source/)
    expect(text('db-kpi-won')).toContain(`${a.trips.wins} of ${a.trips.n} counted`)
    expect(text('db-kpi-won')).toMatch(/building, 13 of 20/)
    expect(text('db-kpi-trips')).toMatch(/rebuilt from your CSV, not official/)
    expect(text('db-kpi-pf')).toContain(a.trips.profitFactor.toFixed(2))
    const ex = document.getElementById('insights-panel-execution').textContent
    expect(ex).toContain('−$100.00')
    expect(text('db-kpi-drop')).toMatch(/not an account drawdown/)
  })
  it('the findings card discloses what is not proven; previous / next buttons walk a chart without a pointer; Reset keeps focus', async () => {
    await boot(); await open()
    expect(text('db-find')).toMatch(/not proven yet/) // Jun 9's trips wait for a flat check
    fireEvent.click(within(screen.getByTestId('db-daily')).getByRole('button', { name: 'Previous item in Daily gross P&L' }))
    expect(text('db-daily-sel')).toMatch(/Tue, Jun 9, 2026/)
    fireEvent.click(within(screen.getByTestId('db-daily')).getByRole('button', { name: 'Previous item in Daily gross P&L' }))
    expect(text('db-daily-sel')).toMatch(/Mon, Jun 8, 2026/)
    preset('This month')
    fireEvent.click(db().getByRole('button', { name: 'Reset filters' })); await tick()
    expect(document.activeElement.id).toBe('db-h')
  })
  it('the guard shows the count and threshold on a group under 10: no figures', async () => {
    await boot(); await open()
    press('db-hour-svg', 'Home')
    const hour = text('db-hour-sel')
    expect(hour).toMatch(/09:00–09:59 ET|10:00–10:59 ET/)
    press('db-dir-svg', 'End') // short: 3 counted trips
    expect(text('db-dir-sel')).toMatch(/Short · 3 round trips · figures shown from 10/)
    expect(text('db-dir-sel')).not.toMatch(/\$/)
  })
  it('switching the range moves every figure; Reset returns; a range without rows is not $0', async () => {
    await boot(); await open()
    fireEvent.click(db().getByRole('button', { name: 'Custom dates' }))
    const [from, to] = [db().getByLabelText('From'), db().getByLabelText('To')]
    fireEvent.change(to, { target: { value: '2026-06-03' } })
    expect(text('db-context')).toMatch(/Mon, Jun 1 – Wed, Jun 3, 2026.*3 trading days.*13 round trips/)
    expect(text('db-kpi-gross')).toMatch(/\+\$250\.00/)
    expect(text('db-daily')).toMatch(/3 trading days/)
    fireEvent.change(from, { target: { value: '2026-01-05' } })
    fireEvent.change(to, { target: { value: '2026-01-09' } })
    expect(text('db-range-empty')).toMatch(/does not mean \$0/)
    expect(screen.queryByTestId('db-kpis')).toBeNull()
    fireEvent.click(db().getByRole('button', { name: 'Reset filters' }))
    expect(text('db-kpi-gross')).toMatch(/−\$100\.00/)
    expect(db().queryByRole('button', { name: 'Reset filters' })).toBeNull()
  })
  it('This month and Last 30 days follow the app trade date: after 18:00 ET on Jun 30 the month is July', async () => {
    await boot('2026-06-30T23:30:00Z'); await open() // 19:30 ET: trade date Jul 1
    preset('This month')
    expect(text('db-context')).toMatch(/Wed, Jul 1 – Fri, Jul 31, 2026/)
    expect(text('db-range-empty')).toBeTruthy()
    preset('Last 30 days')
    expect(text('db-context')).toMatch(/Tue, Jun 2 – Wed, Jul 1, 2026/)
    expect(text('db-kpi-gross')).toMatch(/−\$250.00/) // all but Jun 1 (+$150): −$100 − $150
  })
})

describe('drill-downs come back with their context', () => {
  it('a daily bar by keyboard: Enter opens that day for that label; Back to Dashboard keeps label and range and returns to the chart', async () => {
    await boot(); await open()
    preset('This month')
    press('db-daily-svg', 'End')
    expect(text('db-daily-sel')).toMatch(/Tue, Jun 9, 2026 · −\$500\.00 · 5 round trips \(5 not proven\)/)
    press('db-daily-svg', 'Enter'); await tick()
    expect(document.getElementById('view-tab-journal').getAttribute('aria-selected')).toBe('true')
    expect(text('ex-day-filter')).toMatch(/Jun 9/)
    expect(text('ex-day-filter')).toMatch(/5 of 22/)
    fireEvent.click(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Dashboard' })); await tick()
    expect(document.getElementById('insights-tab-dashboard').getAttribute('aria-selected')).toBe('true')
    expect(document.getElementById('view-tab-insights').getAttribute('aria-selected')).toBe('true')
    expect(within(db().getByRole('group', { name: 'Date range' })).getByRole('button', { name: 'This month' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement.id).toBe('db-daily-h')
    expect(text('db-daily-sel')).toMatch(/Tue, Jun 9, 2026/) // the selection is as it was
  })
  it('a month-grid date opens its day; a date without rows is words, not a button or a $0', async () => {
    await boot(); await open()
    const grid = within(screen.getByTestId('db-month'))
    expect(screen.getByTestId('db-month').textContent).toMatch(/June 2026/)
    const noRows = screen.getByTestId('db-month').querySelector('.db-cell--no-rows')
    expect(noRows.textContent).toMatch(/no rows/)
    expect(noRows.querySelector('button')).toBeNull()
    expect(screen.getByTestId('db-month').querySelector('.db-cell--closed')).toBeTruthy()
    expect(screen.getByTestId('db-month').querySelector('.db-cell--other').textContent).toBe('') // a neighbouring month's day is blank, so the totals read true
    fireEvent.click(grid.getByRole('button', { name: /Mon, Jun 8, 2026: \+\$150\.00 gross, 4 round trips\. Open the day's review/ })); await tick()
    expect(text('ex-day-filter')).toMatch(/Jun 8/)
    expect(text('ex-day-filter')).toMatch(/4 of 22/)
  })
  it('a group opens EXACTLY its trades in the existing trade list, named, with the way back', async () => {
    await boot(); await open()
    press('db-dir-svg', 'Home') // long: 10 counted
    expect(text('db-dir-sel')).toMatch(/Long · .* · 10 round trips · won/)
    fireEvent.click(within(screen.getByTestId('db-dir-sel')).getByRole('button', { name: 'Open these 10 trips' })); await tick()
    expect(text('ex-set-filter')).toMatch(/Showing Long · 10 of 22 trades/)
    fireEvent.click(within(screen.getByTestId('ex-set-filter')).getByRole('button', { name: 'Back to Dashboard' })); await tick()
    expect(document.activeElement.id).toBe('db-dir-h')
  })
  it('a Patterns group still comes back to Patterns (the existing route is unchanged)', async () => {
    await boot(); goInsights('patterns'); await tick()
    const btn = document.getElementById('insights-panel-patterns').querySelector('button.pt-open')
    if (btn) {
      fireEvent.click(btn); await tick()
      expect(within(screen.getByTestId('ex-set-filter')).getByRole('button', { name: 'Back to Patterns' })).toBeTruthy()
    }
  })
  it('as a table: rows open the same day (touch and screen-reader path); the selection line is in the page', async () => {
    await boot(); await open()
    const daily = screen.getByTestId('db-daily')
    const det = daily.querySelector('details.db-table')
    det.open = true; fireEvent(det, new Event('toggle')); await tick()
    fireEvent.click(within(daily).getByRole('button', { name: 'Mon, Jun 1, 2026' })); await tick()
    expect(text('ex-day-filter')).toMatch(/Jun 1/)
  })
})

describe('commission calibration on the dashboard (FEE-1)', () => {
  const rate = buildManualRate({ account: 'Sim Eval 1', root: 'ES', rate: { num: 425, den: 1 }, id: 'fr-000000000001', approvedAt: '2026-06-10T12:00:00.000Z' })
  const withRate = snapshotOf(V17_FILES, { rates: [rate] }).snap
  const execText = () => document.getElementById('insights-panel-execution').textContent
  it('estimated: both tiles say estimated, carry the rate, and agree with Insights › Execution; charts stay gross', async () => {
    await boot('2026-06-09T20:30:00Z', { csv: false }); push(UID, withRate); await open()
    expect(text('db-kpi-fees')).toMatch(/^Estimated fees\$97\.75/) // 23 contract round trips × $4.25
    expect(text('db-kpi-net')).toMatch(/^Estimated net P&L−\$197\.75/) // −$100 − $97.75
    expect(text('db-kpi-net')).toMatch(/ES \$4\.25.* per contract round trip/)
    expect(text('db-kpi-gross')).toMatch(/−\$100\.00/)
    expect(text('db-fee-line')).toMatch(/An estimate from ES \$4\.25.*not your broker's figure/)
    expect(execText()).toContain('Estimated net P&L')
    expect(execText()).toContain('−$197.75')
    expect(text('db-cum')).toMatch(/−\$100\.00/)
    press('db-daily-svg', 'End')
    expect(text('db-daily-sel')).toMatch(/Tue, Jun 9, 2026 · −\$500\.00 .*estimated net −\$521\.25/) // 5 × $4.25
  })
  it('a range is the selector\'s cut; the other label has no rate: Fees unknown, and never $0', async () => {
    await boot('2026-06-09T20:30:00Z', { csv: false }); push(UID, withRate); await open()
    fireEvent.click(db().getByRole('button', { name: 'Custom dates' }))
    fireEvent.change(db().getByLabelText('To'), { target: { value: '2026-06-03' } })
    expect(text('db-kpi-fees')).toMatch(/\$55\.25/) // 13 × $4.25
    fireEvent.click(db().getByRole('button', { name: 'Reset filters' }))
    fireEvent.click(within(db().getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }))
    expect(text('db-kpi-fees')).toMatch(/^Fees unknownNot known/)
    expect(text('db-kpi-net')).toMatch(/^Net P&L unknownNot known/)
    expect(text('db-fee-line')).toMatch(/no fee is shown as \$0/)
  })
  it('the overlay changes nothing else: the Session Check is identical with and without a rate, and nothing is written', async () => {
    await boot(); const before = document.getElementById('view-panel-check').textContent; const store = JSON.stringify(Object.entries(window.localStorage).sort())
    push(UID, withRate); await open(); await tick()
    expect(document.getElementById('view-panel-check').textContent).toBe(before)
    expect(JSON.stringify(Object.entries(window.localStorage).sort())).toBe(store)
  })
  it('Commission calibration is one step away when a rate is missing', async () => {
    await boot(); await open()
    fireEvent.click(within(screen.getByTestId('db-fee-line')).getByRole('button', { name: 'Commission calibration' })); await tick()
    expect(document.getElementById('view-tab-lab').getAttribute('aria-selected')).toBe('true')
  })
})

describe('fills split across files', () => {
  it('the note is on every screen while it applies, and absent otherwise', async () => {
    await boot(); await open()
    expect(screen.queryByTestId('shell-pairing-note')).toBeNull()
    const noted = { ...built.snap, accounts: built.snap.accounts.map((a) => (a.account === 'Sim Eval 1' ? { ...a, pairingNote: { fills: 2, text: 'compare its gross with your broker' } } : a)) }
    push(UID, noted); await tick()
    const note = screen.getByTestId('shell-pairing-note')
    expect(note.textContent).toMatch(/Sim Eval 1:.*compare its gross with your broker/)
    for (const k of ['today', 'check', 'journal', 'insights']) { goView(k); await tick(); expect(screen.getByTestId('shell-pairing-note')).toBeTruthy() }
  })
})

describe('isolation and no side effects', () => {
  it('the other label shows only its own figures and trades; labels are never combined', async () => {
    await boot(); await open()
    fireEvent.click(within(db().getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }))
    expect(text('db-context')).toMatch(/Sim Eval 2.*Tue, Jun 9, 2026.*1 trading day.*2 round trips.*never combined/)
    expect(text('db-kpi-gross')).toMatch(/\+\$25\.00/)
    press('db-daily-svg', 'End'); press('db-daily-svg', 'Enter'); await tick()
    expect(text('ex-day-filter')).toMatch(/2 of 2/)
    fireEvent.click(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Dashboard' })); await tick()
    expect(within(db().getByRole('group', { name: 'Account label' })).getByRole('button', { name: 'Sim Eval 2' }).getAttribute('aria-pressed')).toBe('true')
  })
  it('another sign-in on the same device sees none of it', async () => {
    await boot('2026-06-09T20:30:00Z', { uid: 'u2', csv: false })
    push(UID) // a snapshot of u1's device copy reaching u2's shell
    await open()
    expect(text('db-empty')).toMatch(/No CSV history/)
    expect(text('dashboard')).not.toMatch(/Sim Eval/)
  })
  it('navigating charts writes nothing to the device or the cloud; the Session Check does not move', async () => {
    await boot()
    const checkBefore = document.getElementById('view-panel-check').textContent
    const before = JSON.stringify(Object.entries(window.localStorage).sort())
    await open()
    preset('Last 30 days')
    for (const id of ['db-cum-svg', 'db-daily-svg', 'db-hour-svg', 'db-dist-svg', 'db-act-svg']) { press(id, 'Home'); press(id, 'ArrowRight'); press(id, 'Escape') }
    press('db-daily-svg', 'End'); press('db-daily-svg', 'Enter'); await tick()
    fireEvent.click(within(screen.getByTestId('ex-day-filter')).getByRole('button', { name: 'Back to Dashboard' })); await tick()
    expect(JSON.stringify(Object.entries(window.localStorage).sort())).toBe(before)
    expect(document.getElementById('view-panel-check').textContent).toBe(checkBefore)
  })
})

describe('discipline stays apart', () => {
  it('shows the V1.9 answers for the label and range as counts with labels; no money in its card; a losing day stays "followed"', async () => {
    const NOW = Date.parse('2026-06-09T20:00:00Z')
    let s = emptyDiscipline()
    s = addCommitment(s, { text: 'One trade at a time', account: 'Sim Eval 1', target: 'ongoing', fromDay: '2026-06-01' }, NOW, 'c-aaaaaaaaaaaaaaaa')
    s = withAssessment(s, { commitmentId: 'c-aaaaaaaaaaaaaaaa', day: '2026-06-09', answer: 'followed', note: '' }, NOW)
    s = withAssessment(s, { commitmentId: 'c-aaaaaaaaaaaaaaaa', day: '2026-06-08', answer: 'not_followed', note: '' }, NOW)
    s = withAssessment(s, { commitmentId: 'c-aaaaaaaaaaaaaaaa', day: '2026-06-03', answer: 'na', note: '' }, NOW)
    window.localStorage.setItem(disciplineKey(labStorageScope(UID)), disciplineRecord(s))
    await boot(); await open()
    expect(text('db-disc-counts')).toMatch(/1 followed · 1 not followed · 1 couldn’t assess · a share is shown from 10 assessed sessions \(2 so far\)/)
    expect(text('db-disc')).toMatch(/self-reported/)
    expect(text('db-disc')).not.toMatch(/[+−]\$|\$\d/)
    fireEvent.click(within(screen.getByTestId('db-disc')).getByRole('button', { name: /Open Commitments/ })); await tick()
    expect(document.getElementById('insights-tab-discipline').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(within(screen.getByTestId('commitments-panel')).getByRole('button', { name: 'Back to Dashboard' })); await tick()
    expect(document.getElementById('insights-tab-dashboard').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement.id).toBe('db-disc-h')
  })
  it('the latest session leads to its review (and from there reflection): finding → trades → day', async () => {
    await boot(); await open()
    expect(text('db-find')).toMatch(/Tue, Jun 9, 2026/)
    fireEvent.click(within(screen.getByTestId('db-find')).getByRole('button', { name: /Review this day/ })); await tick()
    expect(text('ex-day-filter')).toMatch(/Jun 9/)
    expect(screen.getByTestId('reflect-commit')).toBeTruthy()
  })
})

// Premium Cockpit V1 — the Performance desk: optional cards follow the trader's order, a hidden card is not mounted, the
// fixed figures (KPIs, fee line, cumulative and daily charts) never move or hide, and the layout belongs to this sign-in.
describe('Performance desk — customize charts', () => {
  it('hide and reorder optional cards; fixed figures stay; another sign-in keeps its own layout; navigating writes nothing', async () => {
    await boot(); await open()
    const cust = screen.getByTestId('desk-customize-performance')
    // Visual-First Terminal V2: the fixed daily bars open the card grid; the optional cards follow in the trader's order
    expect(document.querySelector('[data-testid="db-cards"] > .db-slot').dataset.panel).toBe('daily')
    const cards = () => [...document.querySelectorAll('[data-testid="db-cards"] > .db-slot:not([data-panel=daily])')].map((e) => e.dataset.panel)
    expect(cards()).toEqual(['month', 'hour', 'dir', 'dist', 'give', 'act', 'find', 'disc'])
    fireEvent.click(within(cust).getByRole('checkbox', { name: /Session giveback/ }))
    expect(cards()).not.toContain('give')
    expect(document.getElementById('db-give-h')).toBeNull() // not mounted
    fireEvent.click(within(cust).getByRole('button', { name: 'Move Commitments up' }))
    expect(cards().slice(-2)).toEqual(['disc', 'find'])
    for (const id of ['db-kpis', 'db-fee-line', 'db-evidence']) expect(screen.getByTestId(id)).toBeTruthy()
    expect(document.getElementById('db-cum-h')).not.toBeNull(); expect(document.getElementById('db-daily-h')).not.toBeNull()
    cleanup(); bridge.setLabExecution(null)
    await boot('2026-06-09T20:30:00Z', { uid: 'u2' }); await open()
    expect([...document.querySelectorAll('[data-testid="db-cards"] > .db-slot:not([data-panel=daily])')].map((e) => e.dataset.panel)).toEqual(['month', 'hour', 'dir', 'dist', 'give', 'act', 'find', 'disc'])
  })
})
