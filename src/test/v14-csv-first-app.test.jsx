// V1.4 CSV-first, in the real App: one Performance CSV (published by the Lab through labBridge, as the Lab does after
// an import) gives Insights › Execution and the Journal's CSV trade list at once — no Journal write, no trade-by-trade
// confirmation. The Journal module is mocked: nothing reaches Firestore.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { goJournal, goInsights, goTool } from './nav.js'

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
const { csvJournalDoc } = await import('../journal/csvSync.js')
const { flatKey } = await import('../journal/flatStore.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { KNOWN_CASE_CSV, KNOWN_DAY_FEES } = await import('./fixtures/v14Synthetic.js')

const meta = { importId: sha256Hex(KNOWN_CASE_CSV), fileName: 'known.csv', accountLabel: 'Sim Eval 1', timeZone: 'America/New_York' }
const base = addImport(emptyState(), parsePerformanceCsv(KNOWN_CASE_CSV, meta), meta).state
function publish(s = base, uid = 'u1') {
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
  act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...executionSnapshot(lab, s, j, { ownerFlat: bridge.getOwnerFlatTrips() }), scope: labStorageScope(uid) }) })
  return j
}
const authOf = (uid) => ({ user: { uid, email: `${uid}@test` }, projectId: 'test', signOut: () => {} })
const auth = authOf('u1')
async function boot(a = auth) {
  render(<App auth={a} />)
  await act(async () => { await Promise.resolve() })
}
// Concept C: Journal (its CSV trade list) and Insights (Execution) are main views
const more = (name) => (name === 'Journal' ? goJournal('csv') : name === 'Insights' ? goInsights('execution') : goTool(name))
const ex = () => document.querySelector('.ex-panel')
const trades = () => screen.getByTestId('csv-executions')

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; for (const f of ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']) fsMod[f].mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null) })

describe('Insights › Execution — straight from the CSV', () => {
  it('the known case: 62 rows → 53 round trips, 3 trading dates, +$2,825 gross; no net without fees; nothing written', async () => {
    await boot(); publish(); more('Insights')
    const cov = within(ex()).getByTestId('ex-coverage').textContent
    expect(cov).toMatch(/Sim Eval 1 \(your label — not broker-verified\)/)
    expect(cov).toMatch(/62 platform rows → 53 round trips · 3 trading dates/)
    expect(ex().textContent).toMatch(/\+\$2,825\.00/)
    expect(ex().textContent).toMatch(/Net P&LNot known/)
    expect(ex().textContent).toMatch(/no fees entered — the CSV has none/)
    expect(within(ex()).getByTestId('ex-boundary').textContent).toMatch(/20 · proven by your files/)
    expect(within(ex()).getByTestId('ex-boundary').textContent).toMatch(/33 · first\/last day of file — needs flat check/)
    expect(within(ex()).getByTestId('ex-boundary').textContent).toMatch(/count the 20 round trips whose start and end are proven/)
    expect(ex().textContent).toMatch(/not broker-verified, not stored in the cloud/i)
    // execution and discipline are separate layers; the discipline figures still need the owner
    expect(screen.getByTestId('discipline-divider').textContent).toMatch(/need your own judgment/)
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
    expect(fsMod.recordOutcome).not.toHaveBeenCalled()
  })
  it('$365 typed as day fees → +$2,460 net, basis stated', async () => {
    await boot(); publish({ ...base, external: { ...base.external, dayFeesCents: { ...KNOWN_DAY_FEES } } }); more('Insights')
    expect(ex().textContent).toMatch(/\+\$2,460\.00/)
    expect(ex().textContent).toMatch(/after \$365\.00 fees you typed for 3 days/)
  })
  it('a history that does not reconcile shows no figure', async () => {
    await boot()
    act(() => { bridge.setLabExecution({ v: 'EXEC-1', status: 'withheld', failedChecks: 2, accounts: [], scope: labStorageScope('u1') }) })
    more('Insights')
    expect(ex().textContent).toMatch(/withheld: 2 reconciliation checks failed/)
    expect(ex().textContent).not.toMatch(/\$/)
  })
  it('no CSV yet: says where to import, offers the Lab', async () => {
    await boot(); more('Insights')
    expect(ex().textContent).toMatch(/No CSV history on this device yet/)
  })
})

describe('Journal › Trades from your CSV', () => {
  it('Concept C: the Journal tab and its sync view announce the CSV trades waiting to be added (nothing written)', async () => {
    await boot(); publish()
    expect(document.getElementById('view-tab-journal').textContent).toMatch(/53 CSV trades to add or flat-check/)
    expect(document.getElementById('journal-tab-sync').textContent).toMatch(/53/)
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
  })
  it('lists every reconstructed trip by trade date, searchable, all "on this device" — no cloud record created', async () => {
    await boot(); publish(); more('Journal')
    expect(within(trades()).getAllByTestId('ex-trip')).toHaveLength(53)
    expect(within(trades()).getByTestId('ex-storage-mix').textContent).toMatch(/53 on this device only · 0 in the Journal, not enriched · 0 enriched/)
    expect(trades().querySelectorAll('details.ex-group')).toHaveLength(3)
    fireEvent.change(within(trades()).getByRole('searchbox'), { target: { value: 'short won' } })
    const shown = within(trades()).getAllByTestId('ex-trip')
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.length).toBeLessThan(53)
    for (const li of shown) expect(li.textContent).toMatch(/^Short/)
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
  })
  it('a CSV record already in the Journal shows as "not enriched"; Enrich opens its confirmation (nothing saved by opening)', async () => {
    const j = deriveLab(base) && journalCandidates(deriveLab(base), { historyId: 'h1', lotImports: base.lotImports, imports: base.imports })
    const c = j.candidates[0]
    journal.entries = [{ id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }) }]
    await boot(); publish(); more('Journal')
    expect(within(trades()).getByTestId('ex-storage-mix').textContent).toMatch(/52 on this device only · 1 in the Journal, not enriched/)
    fireEvent.click(within(trades()).getByRole('button', { name: 'Enrich (stop, fees, rules)' }))
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('.journal-panel').textContent).toMatch(/CSV · not enriched/)
    expect(fsMod.recordOutcome).not.toHaveBeenCalled()
  })
})

describe('existing Journal work is kept and never merged', () => {
  it('a confirmed CSV record reads "enriched"; a manual trade at the same time stays a separate Journal entry (no merge)', async () => {
    const { validateCsvConfirm, confirmPatch, nextRevision } = await import('../journal/csvConfirm.js')
    const j = journalCandidates(deriveLab(base), { historyId: 'h1', lotImports: base.lotImports, imports: base.imports })
    const c = j.candidates[0]
    const rec = { id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }) }
    const v = validateCsvConfirm(rec, { ruleAdherence: true, stop: '', fees: '' })
    expect(v.ok).toBe(true)
    const confirmed = { ...rec, ...confirmPatch(v.value, nextRevision(rec), []) }
    const manual = { id: 'm1', source: 'manual-entry', instrument: 'ES', instrumentRoot: 'ES', direction: c.direction, tradeDate: c.tradingDay, ts: new Date(c.exitMs).toISOString(),
      manual: { entryTs: new Date(c.entryMs).toISOString(), exitTs: new Date(c.exitMs).toISOString(), riskUsd: 100 },
      outcome: { resultR: 1, pnl: 100, pnlBasis: 'gross', ruleAdherence: true }, outcomeRecorded: true }
    journal.entries = [confirmed, manual]
    await boot(); publish(); more('Journal')
    expect(within(trades()).getByTestId('ex-storage-mix').textContent).toMatch(/52 on this device only · 0 in the Journal, not enriched · 1 enriched/)
    expect(within(trades()).getAllByTestId('ex-trip')).toHaveLength(53) // the manual trade is not listed among the CSV trips
    expect(document.querySelector('.journal-panel h2').textContent).toMatch(/Journal — 2 records/)
  })
})

describe('flat-check answers are kept on this device', () => {
  it('ticked once, they survive a reload and the trips read "flat confirmed by you" (owner-confirmed, not broker-verified)', async () => {
    await boot(); publish(); more('Journal')
    act(() => { bridge.openJournalSync() })
    const panel = () => document.getElementById('jsync')
    const group = () => within(within(panel()).getByRole('group', { name: /^Flat check/ })).getByRole('group', { name: /^ESM6/ })
    for (const n of [/^Export coverage/, /^No carried-in position/, /^No remaining position/]) fireEvent.click(within(group()).getByRole('checkbox', { name: n }))
    expect(window.localStorage.getItem(flatKey(labStorageScope('u1')))).toMatch(/"coverage":true/)
    cleanup()
    await boot(); publish(); more('Journal')
    expect(trades().textContent).toMatch(/flat confirmed by you/)
    expect(within(trades()).getAllByTestId('ex-trip').some((li) => /needs flat check/.test(li.textContent))).toBe(false)
    act(() => { bridge.openJournalSync() })
    for (const n of [/^Export coverage/, /^No carried-in position/, /^No remaining position/]) expect(within(group()).getByRole('checkbox', { name: n }).checked).toBe(true)
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled() // the answers alone write nothing
  })
  it('an unreadable stored answer is dropped: the check is simply asked again', async () => {
    window.localStorage.setItem(flatKey(labStorageScope('u1')), '{"v":1,"checks":{"flat-v1|x":{"coverage":"yes"}}')
    await boot(); publish(); more('Journal')
    expect(within(trades()).getAllByTestId('ex-trip').filter((li) => /needs flat check/.test(li.textContent))).toHaveLength(33)
  })
})

describe('review fixes', () => {
  it("another user's snapshot is never shown (sec L1)", async () => {
    await boot()
    const lab = deriveLab(base)
    const j = journalCandidates(lab, { historyId: 'h1', lotImports: base.lotImports, imports: base.imports })
    act(() => { bridge.setLabExecution({ ...executionSnapshot(lab, base, j), scope: labStorageScope('someone-else') }) })
    more('Insights')
    expect(ex().textContent).toMatch(/No CSV history on this device yet/)
  })
  it('an archived history open in the Lab is named as such (fin M3)', async () => {
    await boot()
    const lab = deriveLab(base)
    const j = journalCandidates(lab, { historyId: 'h1', lotImports: base.lotImports, imports: base.imports })
    act(() => { bridge.setLabExecution({ ...executionSnapshot(lab, base, j, { history: { label: 'Old eval', archived: true } }), scope: labStorageScope('u1') }) })
    more('Insights')
    expect(screen.getByTestId('ex-archived').textContent).toMatch(/archived history \(Old eval\)/)
  })
  it("the owner's flat-check trips reach the Lab through the bridge (keys only)", async () => {
    await boot(); publish(); more('Journal')
    act(() => { bridge.openJournalSync() })
    const panel = () => document.getElementById('jsync')
    const group = () => within(within(panel()).getByRole('group', { name: /^Flat check/ })).getByRole('group', { name: /^ESM6/ })
    for (const n of [/^Export coverage/, /^No carried-in position/, /^No remaining position/]) fireEvent.click(within(group()).getByRole('checkbox', { name: n }))
    expect(bridge.getOwnerFlatTrips().size).toBe(33)
  })
})

// V1.4 FINAL RELEASE GATE (review ruling 2026-11-01), in the real App: requirements 3, 4, 6 and 7.
describe('release gate', () => {
  const FACTS = [/^Export coverage/, /^No carried-in position/, /^No remaining position/]
  const tick = () => {
    act(() => { bridge.openJournalSync() })
    const group = within(within(document.getElementById('jsync')).getByRole('group', { name: /^Flat check/ })).getByRole('group', { name: /^ESM6/ })
    for (const n of FACTS) fireEvent.click(within(group).getByRole('checkbox', { name: n }))
  }
  const needCheck = () => within(trades()).getAllByTestId('ex-trip').filter((li) => /needs flat check/.test(li.textContent)).length
  const FS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']

  it('Insights explains the gap with the Lab: 53 vs 20, the 33 named by reason; after the flat check they agree', async () => {
    await boot(); publish(); more('Insights')
    const vs = () => within(ex()).getByTestId('ex-vs-lab').textContent
    expect(vs()).toMatch(/the Lab’s Overview, with its scope set to All, counts 53 round trips in win\/loss; Insights counts 20\./)
    expect(vs()).toMatch(/Not counted in Insights: 33 waiting for your flat check\. Gross is the same in both\./)
    more('Journal'); tick()
    publish() // the Lab republishes with the owner's flat trips (bridge), as it does in the app
    more('Insights')
    expect(vs()).toMatch(/counts 53 round trips in win\/loss; Insights counts 53\. The same round trips, so the win\/loss figures agree\./)
    expect(within(ex()).getByTestId('ex-boundary').textContent).toMatch(/33 · flat confirmed by you/)
    expect(ex().textContent).toMatch(/owner-confirmed, not broker-verified/)
    expect(ex().textContent).not.toMatch(/(?<!not )broker-verified/i) // only ever "not broker-verified"
  })
  it('account switching: answers of one sign-in never apply to another; switching back restores them', async () => {
    await boot(); publish(); more('Journal'); tick()
    expect(needCheck()).toBe(0)
    cleanup()
    await boot(authOf('u2')); publish(base, 'u2'); more('Journal')
    expect(needCheck()).toBe(33)
    expect(window.localStorage.getItem(flatKey(labStorageScope('u2')))).toBe(null)
    cleanup()
    await boot(); publish(); more('Journal')
    expect(needCheck()).toBe(0)
  })
  it('a changed file after a reload: the stored answers do not apply to it — asked again', async () => {
    await boot(); publish(); more('Journal'); tick()
    cleanup()
    const text = KNOWN_CASE_CSV + String.fromCharCode(10) // one byte more: another file fingerprint
    const m = { ...meta, importId: sha256Hex(text) }
    await boot(); publish(addImport(emptyState(), parsePerformanceCsv(text, m), m).state); more('Journal')
    expect(needCheck()).toBe(33)
  })
  it('requirement 7: import, Insights, the trade list, the flat check, a reload and opening Enrich write nothing to the cloud', async () => {
    const j = journalCandidates(deriveLab(base), { historyId: 'h1', lotImports: base.lotImports, imports: base.imports })
    journal.entries = [{ id: j.candidates[0].syncId, ...csvJournalDoc(j.candidates[0], { historyId: 'h1' }) }]
    await boot(); publish(); more('Insights'); more('Journal'); tick()
    cleanup()
    await boot(); publish(); more('Insights'); more('Journal')
    fireEvent.click(within(trades()).getByRole('button', { name: 'Enrich (stop, fees, rules)' }))
    await act(async () => { await Promise.resolve() })
    for (const f of FS) { expect(vi.isMockFunction(fsMod[f])).toBe(true); expect(fsMod[f]).not.toHaveBeenCalled() }
  })
  it('requirement 7: the execution-analytics modules import no cloud code', async () => {
    const fs = await import('node:fs')
    for (const f of ['src/review/executionSnapshot.js', 'src/ui/ExecutionPanel.jsx', 'src/ui/CsvExecutions.jsx', 'src/ui/executionText.js', 'src/journal/flatStore.js']) {
      const src = fs.readFileSync(f, 'utf8')
      const imports = [...src.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((x) => x[1])
      for (const i of imports) expect(i).not.toMatch(/firebase|firestore|\/api|appCloud/)
    }
  })
})
