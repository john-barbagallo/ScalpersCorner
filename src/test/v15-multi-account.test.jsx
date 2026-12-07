// V1.5 release ruling (the reviewer, 2026-11-02): a deterministic SYNTHETIC two-account case for the day drill-down. Opening a
// trading day from Insights or Today carries the account label that was clicked into Journal › CSV trades, shows only
// that label's trades of that day (the other label's trades of the same day are never mixed in or counted), and
// clearing / changing the filters behaves. Labels and trades are generated; no real account or fill.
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
const { buildCsv, periodATrips } = await import('./fixtures/v12Synthetic.js')
const { goInsights, goJournal, goView } = await import('./nav.js')

// Sim Eval 1: the V1.4 known case (53 trips: Apr 15 / 16 / 22 = 22 / 20 / 11).
// Sim Eval 2: 5 trips on Apr 22 (the SAME day as Sim Eval 1's 11) + 2 on Apr 23 (its own latest day) = 7.
const B_CSV = buildCsv([...periodATrips('2026-04-22').slice(0, 5), ...periodATrips('2026-04-23').slice(0, 2)], { firstId: 900000700000 })
// Sim Eval 2 trading only Apr 22: both labels share the latest day.
const B_SAME_DAY_CSV = buildCsv(periodATrips('2026-04-22').slice(0, 5), { firstId: 900000700000 })

function state(bCsv) {
  let s = emptyState()
  for (const [text, fileName, accountLabel] of [[KNOWN_CASE_CSV, 'known.csv', 'Sim Eval 1'], [bCsv, 'second.csv', 'Sim Eval 2']]) {
    const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  return s
}
function publish(s) {
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
  act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...executionSnapshot(lab, s, j), scope: labStorageScope('u1') }) })
}
async function boot(bCsv = B_CSV) {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  publish(state(bCsv))
}
const panel = (k) => document.getElementById(`view-panel-${k}`)
const list = () => screen.getByTestId('csv-executions')
const shownAccount = () => within(list()).getByRole('group', { name: 'Account label' }).querySelector('[aria-pressed="true"]').textContent
const rows = () => within(list()).queryAllByTestId('ex-trip')
const chip = () => screen.queryByTestId('ex-day-filter')
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const insightsAccount = (name) => fireEvent.click(within(panel('insights')).getByRole('button', { name }))
const insightsDay = (n, day) => within(panel('insights')).getByRole('button', { name: new RegExp(`Open the ${n} trades of .*${day}.* in Journal, CSV trades`) })

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; for (const f of WRITERS) fsMod[f].mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('the fixture: two account labels, one shared trading day', () => {
  it('Insights keeps the labels apart: 53 and 7 trips, both trading Apr 22 (11 and 5)', async () => {
    await boot(); goInsights('execution')
    insightsAccount('Sim Eval 1')
    expect(insightsDay(11, 'Apr 22')).toBeTruthy()
    insightsAccount('Sim Eval 2')
    expect(insightsDay(5, 'Apr 22')).toBeTruthy()
    expect(insightsDay(2, 'Apr 23')).toBeTruthy()
  })
})

describe('Insights › a day carries the account that was clicked', () => {
  it('Sim Eval 2 › Apr 22 opens Sim Eval 2 only (5 of 7), never Sim Eval 1’s 11 trades of that day', async () => {
    await boot()
    // the Journal list is left on Sim Eval 1 (the case the review named: list on one label, Insights on the other)
    goJournal('csv'); fireEvent.click(within(list()).getByRole('button', { name: 'Sim Eval 1' }))
    expect(shownAccount()).toBe('Sim Eval 1')
    goInsights('execution'); insightsAccount('Sim Eval 2')
    fireEvent.click(insightsDay(5, 'Apr 22'))
    await tick()
    expect(panel('journal').hidden).toBe(false)
    expect(shownAccount()).toBe('Sim Eval 2')
    expect(within(list()).getByText('Sim Eval 2', { selector: '.ex-source b' })).toBeTruthy()
    expect(chip().textContent).toMatch(/Showing .*Apr 22.* · 5 of 7 trades \(2 hidden by this filter\)/)
    expect(rows()).toHaveLength(5)
    expect(list().textContent).not.toMatch(/of 53 trades/)
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
  it('then Sim Eval 1 › Apr 22 switches back to Sim Eval 1 (11 of 53)', async () => {
    await boot(); goInsights('execution')
    insightsAccount('Sim Eval 2'); fireEvent.click(insightsDay(5, 'Apr 22')); await tick()
    goInsights('execution'); insightsAccount('Sim Eval 1'); fireEvent.click(insightsDay(11, 'Apr 22')); await tick()
    expect(shownAccount()).toBe('Sim Eval 1')
    expect(chip().textContent).toMatch(/11 of 53 trades \(42 hidden by this filter\)/)
    expect(rows()).toHaveLength(11)
  })
  it('"Review the N trades" carries the label too, with no date filter', async () => {
    await boot(); goInsights('execution')
    insightsAccount('Sim Eval 2')
    fireEvent.click(within(panel('insights')).getByRole('button', { name: 'Review the 7 trades' }))
    await tick()
    expect(shownAccount()).toBe('Sim Eval 2')
    expect(chip()).toBe(null)
    expect(rows()).toHaveLength(7)
  })
})

describe('clearing and changing the filters', () => {
  it('Clear keeps the clicked account (all 7 of Sim Eval 2), focuses the list; a search narrows inside the day; switching label drops nothing silently', async () => {
    await boot(); goInsights('execution')
    insightsAccount('Sim Eval 2'); fireEvent.click(insightsDay(5, 'Apr 22')); await tick()
    // a search on top of the date filter: the hidden count names both filters
    fireEvent.change(within(list()).getByRole('searchbox'), { target: { value: 'short' } })
    const shown = rows().length
    expect(shown).toBeGreaterThan(0); expect(shown).toBeLessThan(5)
    expect(chip().textContent).toMatch(new RegExp(`${shown} of 7 trades \\(${7 - shown} hidden by the date filter and search\\)`))
    fireEvent.change(within(list()).getByRole('searchbox'), { target: { value: '' } })
    expect(rows()).toHaveLength(5)
    // Clear: the date filter goes, the account stays the clicked one
    fireEvent.click(within(chip()).getByRole('button', { name: /^Clear the date filter/ }))
    await tick()
    expect(chip()).toBe(null)
    expect(shownAccount()).toBe('Sim Eval 2')
    expect(rows()).toHaveLength(7)
    expect(document.activeElement.id).toBe('ex-trades-h')
    // the trader switches label in the list: that label's own trades, all of them
    fireEvent.click(within(list()).getByRole('button', { name: 'Sim Eval 1' }))
    expect(shownAccount()).toBe('Sim Eval 1')
    expect(rows()).toHaveLength(53)
  })
  it('a date filter on a label that did not trade that day says so — it never borrows the other label', async () => {
    await boot(); goInsights('execution')
    insightsAccount('Sim Eval 2'); fireEvent.click(insightsDay(2, 'Apr 23')); await tick()
    expect(shownAccount()).toBe('Sim Eval 2')
    expect(rows()).toHaveLength(2)
    fireEvent.click(within(list()).getByRole('button', { name: 'Sim Eval 1' })) // Sim Eval 1 has no Apr 23 trade
    expect(shownAccount()).toBe('Sim Eval 1')
    expect(rows()).toHaveLength(0)
    expect(list().textContent).toMatch(/No round trip on .*Apr 23.* under Sim Eval 1\./)
    expect(chip().textContent).toMatch(/0 of 53 trades/)
  })
})

describe('Today › Daily trading review carries the account', () => {
  it('one label on the latest day: "Review my trading" opens that label (Sim Eval 2, Apr 23)', async () => {
    await boot()
    const today = panel('today')
    expect(within(today).getByTestId('today-stage-review').textContent).toMatch(/Thu, Apr 23, 2026/)
    // Premium Cockpit V1: the daily review (the latest day) is checked; the desk's "Recent trading days" panel lists older
    // days of BOTH labels, each on its own row with its label — never summed (asserted below)
    const review = within(today).getByTestId('today-review')
    expect(review.textContent).toMatch(/Sim Eval 2/)
    expect(review.textContent).not.toMatch(/Sim Eval 1/) // Sim Eval 1 did not trade that day: not listed, not summed
    const recentRows = [...within(today).getByTestId('today-recent').querySelectorAll('tbody tr')].map((r) => r.textContent)
    expect(recentRows.some((r) => /Apr 22.*Sim Eval 1.*−\$200\.00/.test(r))).toBe(true)
    expect(recentRows.some((r) => /Apr 22.*Sim Eval 2.*\+\$1,200\.00/.test(r))).toBe(true) // same day, two rows, never one sum
    fireEvent.click(within(today).getByRole('button', { name: /^Review my trading/ }))
    await tick()
    expect(shownAccount()).toBe('Sim Eval 2')
    expect(chip().textContent).toMatch(/2 of 7 trades/)
  })
  it('two labels on the latest day: one row and one button per label, each opening its own trades', async () => {
    await boot(B_SAME_DAY_CSV)
    const today = panel('today')
    expect(within(today).getByTestId('today-stage-review').textContent).toMatch(/Wed, Apr 22, 2026/)
    const buttons = within(today).getAllByRole('button', { name: /^Review my trading/ })
    expect(buttons.map((b) => b.getAttribute('aria-label') || b.textContent)).toEqual([
      expect.stringMatching(/Sim Eval 1/), expect.stringMatching(/Sim Eval 2/),
    ])
    fireEvent.click(buttons[1]); await tick()
    expect(shownAccount()).toBe('Sim Eval 2')
    expect(chip().textContent).toMatch(/5 of 5 trades/)
    expect(rows()).toHaveLength(5)
    goView('today')
    fireEvent.click(within(panel('today')).getAllByRole('button', { name: /^Review my trading/ })[0]); await tick()
    expect(shownAccount()).toBe('Sim Eval 1')
    expect(chip().textContent).toMatch(/11 of 53 trades/)
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled()
  })
})
