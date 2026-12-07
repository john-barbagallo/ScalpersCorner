// V2.4 Insights › Trading intelligence, end to end in the app with SYNTHETIC histories: the empty / insufficient states,
// a supported association (never a cause), drill-down to the day's trades and back, the Session Check feeding the device
// observation log, and NO cloud write from looking.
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
const { labStorageScope } = await import('../review/storageScope.js')
const { snapshotOf } = await import('./fixtures/execSnap.js')
const { csvOf, V24_DAYS } = await import('./fixtures/v24Synthetic.js')
const { sessionsOf } = await import('../intel/sessions.js')
const { logRecord, obsLogKey, readLog } = await import('../intel/observationLog.js')
const { goInsights, goView } = await import('./nav.js')
const { rate } = await import('./ratingHelpers.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const DAYS = V24_DAYS.slice(0, 12)
const STRESSED = new Set(DAYS.filter((_, i) => i % 2 === 1))
const trips = DAYS.flatMap((d) => [0, 1].map((i) => ({ day: d, atMin: 10 * 60 + 5 + i * 10, hold: 3, dir: i ? 'short' : 'long', pts: STRESSED.has(d) ? -2 : 3 })))
const built = snapshotOf([[csvOf(trips), 'a.csv', 'Sim A']], { flat: true })
const scope = () => labStorageScope('u1')
// device-log ratings 30 minutes before each session's first entry (this device has no account list in tests: no history id)
const seedLog = () => {
  const obs = sessionsOf(built.snap.accounts[0]).flatMap((s) => ['focus', 'stress', 'sleep'].map((f) => ({ f, v: f === 'stress' ? (STRESSED.has(s.day) ? 8 : 3) : 7, at: s.firstEntryMs - 1800000, d: s.day, h: null, e: null })))
  window.localStorage.setItem(obsLogKey(scope()), logRecord(obs))
}
async function boot() {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  act(() => { bridge.setLabJournalCandidates(built.jcand); bridge.setLabExecution({ ...built.snap, scope: scope() }) })
}
const panel = () => document.getElementById('view-panel-insights')
const intel = () => within(panel()).getByTestId('in-panel')

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear(); for (const f of WRITERS) fsMod[f].mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null); for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled() })

describe('Insights › Trading intelligence', () => {
  it('is a fifth Insights view; with no readiness on record it says "not enough evidence" and how the evidence starts', async () => {
    await boot(); goInsights('intel')
    expect(document.getElementById('insights-tab-intel').textContent).toMatch(/Trading intelligence|Intel/)
    expect(within(intel()).getByTestId('in-scope').textContent).toMatch(/^Sim A \(your label — not broker-verified\) · 12 sessions/)
    expect(within(intel()).getByTestId('in-none').textContent).toMatch(/^Not enough evidence yet for any comparison/)
    expect(within(intel()).getByTestId('in-log-none').textContent).toMatch(/no Session Check ratings on record yet/)
    const stress = within(intel()).getByTestId('in-cmp-readiness-stress')
    expect(within(stress).getByTestId('in-statement').textContent).toBe('No complete session has this evidence yet.')
    expect(within(stress).queryByRole('table')).toBeNull() // no chart of nothing
    // the way to start the evidence: the Session Check
    fireEvent.click(within(intel()).getByRole('button', { name: 'Open the Session Check' }))
    expect(document.getElementById('view-tab-check').getAttribute('aria-selected')).toBe('true')
  })

  it('with linked readiness: the association first, the counts, the rule, and never a cause', async () => {
    seedLog(); await boot(); goInsights('intel')
    const findings = within(intel()).getAllByTestId('in-finding').map((x) => x.textContent)
    // the readiness check and the stress split group the same sessions here: said once
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatch(/^Readiness check before the first trade\. Readiness failed: lower average gross than readiness passed — −\$200\.00 vs \+\$300\.00 \(6 \+ 6 sessions\)\. Stress before the first trade: the same sessions, split the same way\. An association in your records, gross before fees, not a cause\./)
    expect(findings.every((t) => !/avoid|should not trade/i.test(t))).toBe(true)
    // the full statement stays in its card
    expect(within(within(intel()).getByTestId('in-cmp-readiness-gate')).getByTestId('in-statement').textContent).toMatch(/observed association, not proof that the readiness result caused the difference/)
    const cov = within(intel()).getByTestId('in-coverage').textContent
    expect(cov).toMatch(/Readiness rated before the first tradeall three: 12 · some: 0/)
    const stress = within(intel()).getByTestId('in-cmp-readiness-stress')
    const t = within(stress).getByRole('table')
    expect(within(t).getAllByRole('row').map((r) => r.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^Stress below 76\+\$300\.00\+\$300\.006 · 0 · 0$/), expect.stringMatching(/^Stress 7 or higher6−\$200\.00−\$200\.000 · 6 · 0$/)]))
    expect(within(stress).getByText(/Groups follow the Session Check's stress ceiling \(7\)/)).toBeTruthy()
  })

  it('drill-down: a group\'s sessions name their evidence; a day opens its trades and comes back', async () => {
    seedLog(); await boot(); goInsights('intel')
    const stress = within(intel()).getByTestId('in-cmp-readiness-stress')
    fireEvent.click(within(stress).getByRole('button', { name: 'Show the 6 sessions: Stress 7 or higher' }))
    const rows = within(stress).getAllByTestId('in-session')
    expect(rows).toHaveLength(6)
    expect(rows[0].textContent).toMatch(/Stress8 · Session Check 09:35 ET, before the first trade/)
    expect(rows[0].textContent).toMatch(/Not recordedATR, VIX, fees, plan answer, rule answers/)
    const opener = within(rows[0]).getByRole('button', { name: /^Open this day’s trades: .*, Sim A$/ })
    fireEvent.click(opener)
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(document.getElementById('view-tab-journal').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to Trading intelligence' })[0])
    expect(document.getElementById('insights-tab-intel').getAttribute('aria-selected')).toBe('true')
    // the panel stayed mounted: the opened group is still open, and focus is back on the control that opened the day
    expect(within(within(intel()).getByTestId('in-cmp-readiness-stress')).getAllByTestId('in-session')).toHaveLength(6)
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(document.activeElement.id).toBe(opener.id)
  })

  it('a group opens exactly its round trips in Journal › CSV trades', async () => {
    seedLog(); await boot(); goInsights('intel')
    const card = within(intel()).getByTestId('in-cmp-readiness-stress')
    fireEvent.click(within(card).getByRole('button', { name: 'Show the 6 sessions: Stress 7 or higher' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Open all 12 round trips in Journal' }))
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(within(screen.getByTestId('csv-executions')).queryAllByTestId('ex-trip')).toHaveLength(12)
  })

  it('what it cannot say is always one tap away', async () => {
    await boot(); goInsights('intel')
    fireEvent.click(within(intel()).getByRole('button', { name: 'What it can’t say' }))
    const t = within(intel()).getByTestId('in-limits').textContent
    expect(t).toMatch(/Why a result happened/)
    expect(t).toMatch(/MAE \/ MFE/)
    expect(t).toMatch(/Historical VIX or ATR/)
  })

  it('the Session Check feeds this device\'s observation log (value + the instant it was entered), nothing else', async () => {
    await boot(); goView('check')
    const root = document.getElementById('view-panel-check')
    await act(async () => { rate(root, 'Focus', '7'); rate(root, 'Stress', '3') })
    const log = readLog(window.localStorage.getItem(obsLogKey(scope())))
    expect(log.invalid).toBe(false)
    expect(log.obs.map((o) => [o.f, o.v])).toEqual([['focus', 7], ['stress', 3]])
    expect(log.obs.every((o) => Number.isSafeInteger(o.at) && /^\d{4}-\d{2}-\d{2}$/.test(o.d))).toBe(true)
  })

  it('an altered log is reported and left as it is', async () => {
    window.localStorage.setItem(obsLogKey(scope()), '{"v":1,"obs":[],"check":"tampered"}')
    await boot(); goInsights('intel')
    expect(within(intel()).getByTestId('in-log-invalid')).toBeTruthy()
    goView('check')
    await act(async () => { rate(document.getElementById('view-panel-check'), 'Focus', '6') })
    expect(window.localStorage.getItem(obsLogKey(scope()))).toBe('{"v":1,"obs":[],"check":"tampered"}')
  })
})
