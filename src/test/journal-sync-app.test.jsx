// Journal sync in the real App: the Lab's candidates (published through labBridge, as the Lab does after an import)
// -> the Lab line's counts -> review in More · Journal -> only the selected trades are written. The Journal module is
// mocked: nothing reaches Firestore, the owner's real Journal is never touched.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'

const journal = { entries: [], onData: null }
const written = []
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { journal.onData = onData; onData(journal.entries); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
  addCsvTrips: vi.fn(async (uid, docs) => { written.push(...docs); return docs.map((d) => ({ id: d.id, status: 'created' })) }),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))

const { default: App } = await import('../App.jsx')
const bridge = await import('../ui/review/labBridge.js')
const fsMod = await import('../journal/firestore.js')
const { journalCandidates } = await import('../review/journalCandidates.js')
const { csvJournalDoc } = await import('../journal/csvSync.js')
const { deriveLab } = await import('../review/index.js')
const { emptyState } = await import('../review/store.js')
const { BRACKETED_CSV, importText, toCsv, row } = await import('../test/fixtures/review/fixtures.js')

const st = importText(emptyState(), BRACKETED_CSV).state
const data = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports, imports: st.imports })
const edgeCount = data.candidates.filter((c) => c.atExportEdge).length
const startTicked = data.candidates.length - edgeCount
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const panel = () => document.getElementById('jsync')
// the trade checkboxes (the flat check has its own checkboxes, in its own group)
const tradeBoxes = () => within(within(panel()).getByRole('group', { name: /^New trades/ })).getAllByRole('checkbox')

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; written.length = 0; fsMod.addCsvTrips.mockClear() })
afterEach(() => { cleanup(); bridge.setLabJournalCandidates(null) })

async function boot(candidates = data) {
  render(<App auth={auth} />)
  await act(async () => { await Promise.resolve() })
  act(() => { bridge.setLabJournalCandidates(candidates) })
}

describe('Journal sync (App)', () => {
  it('the Lab line gets counts only: ready / recorded / conflicts / not eligible', async () => {
    const c0 = data.candidates[0]
    journal.entries = [{ id: c0.syncId, ...csvJournalDoc(c0, { historyId: 'h1' }) }]
    await boot()
    expect(bridge.getJournalSyncStatus()).toEqual({ ready: data.candidates.length - 1, check: data.pending.length, recorded: 1, conflicts: 0, ineligible: data.ineligible.length, signedIn: true, loaded: true, csvOff: false }) // §25: a code (never content); false before any reset
  })

  it('"Review trades for the Journal" opens the review; nothing is written until Add is pressed; only selected trades are written', async () => {
    await boot()
    act(() => { bridge.openJournalSync() })
    await waitFor(() => expect(panel()).toBeTruthy())
    expect(panel().textContent).toMatch(new RegExp(`${data.candidates.length} trades ready to add to Journal`))
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
    const boxes = tradeBoxes()
    // trades at the edge of the imported period start UNticked; the rest start ticked
    expect(boxes.map((b) => b.checked)).toEqual(data.candidates.map((c) => !c.atExportEdge))
    const firstTicked = data.candidates.findIndex((c) => !c.atExportEdge)
    fireEvent.click(boxes[firstTicked]) // deselect one
    fireEvent.click(within(panel()).getByRole('button', { name: `Add ${startTicked - 1} trades to Journal` })); fireEvent.click(within(panel()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(fsMod.addCsvTrips).toHaveBeenCalledTimes(1))
    expect(written.map((d) => d.id)).toEqual(data.candidates.filter((c, i) => !c.atExportEdge && i !== firstTicked).map((c) => c.syncId))
    await waitFor(() => expect(panel().querySelector('.jsync__result').textContent).toMatch(new RegExp(`${startTicked - 1} added`)))
  })

  it('a trade the trader unticked stays unticked after a sync; focus goes to the result line', async () => {
    await boot()
    act(() => { bridge.openJournalSync() })
    const idx = data.candidates.findIndex((c) => !c.atExportEdge)
    const first = data.candidates[idx]
    fireEvent.click(tradeBoxes()[idx])
    const go = within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ })
    go.focus(); fireEvent.click(go)
    // step 2: the explicit confirmation of this batch takes focus; nothing is written before it
    const confirm = within(panel()).getByRole('button', { name: /^Write \d+ trades?$/ })
    expect(document.activeElement).toBe(confirm)
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
    fireEvent.click(confirm)
    await waitFor(() => expect(panel().querySelector('.jsync__result').textContent).toMatch(/added/))
    // the Journal now holds the written trades (as the live subscription would deliver them)
    act(() => { journal.onData(written.map((d) => ({ id: d.id, ...d.data }))) })
    const left = edgeCount + 1
    await waitFor(() => expect(panel().textContent).toMatch(new RegExp(`${left} trades? ready to add to Journal`)))
    expect(tradeBoxes().every((b) => !b.checked)).toBe(true)
    expect(written.map((d) => d.id)).not.toContain(first.syncId)
    expect(document.activeElement.id).toBe('jsync-result')
  })

  it('Cancel on the confirmation writes nothing and returns focus to Add', async () => {
    await boot()
    act(() => { bridge.openJournalSync() })
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ }))
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement.textContent).toMatch(/^Add \d+ trades to Journal$/))
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
  })

  it('a double click starts one sync only', async () => {
    await boot()
    let release
    fsMod.addCsvTrips.mockImplementationOnce((uid, docs) => new Promise((r) => { release = () => r(docs.map((d) => ({ id: d.id, status: 'created' }))) }))
    act(() => { bridge.openJournalSync() })
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ }))
    fireEvent.click(within(panel()).getByRole('button', { name: /^Write \d+ trades$/ }))
    // while the write is in flight, asking again opens no second confirmation and writes nothing more
    fireEvent.click(within(panel()).getByRole('button', { name: 'Adding…' }))
    expect(within(panel()).queryByRole('button', { name: /^Write/ })).toBeNull()
    // the write first re-checks the erase epoch (src/erase/guard.js), so it starts a moment later — still exactly once
    await waitFor(() => expect(fsMod.addCsvTrips).toHaveBeenCalledTimes(1))
    fireEvent.click(within(panel()).getByRole('button', { name: 'Adding…' }))
    expect(within(panel()).queryByRole('button', { name: /^Write/ })).toBeNull()
    expect(fsMod.addCsvTrips).toHaveBeenCalledTimes(1)
    await act(async () => { release() })
  })

  it('conflicts are listed with a reason and are never written', async () => {
    const c = data.candidates[0]
    journal.entries = [{ id: 'b1', source: 'tradovate-roundtrip', importedTripKey: '1:x:y', importedFillIds: [c.fillIds[0]], instrument: c.symbol, direction: c.direction }]
    await boot()
    act(() => { bridge.openJournalSync() })
    expect(panel().textContent).toMatch(/Conflicts to review \(1\)/)
    expect(panel().textContent).toMatch(/Some of these fills already belong to another Journal record/)
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ })); fireEvent.click(within(panel()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(fsMod.addCsvTrips).toHaveBeenCalled())
    expect(written.map((d) => d.id)).not.toContain(c.syncId)
  })

  it('an archived history: reviewing it says it stays read-only; the sync writes only to the Journal', async () => {
    await boot({ ...data, readOnly: true })
    act(() => { bridge.openJournalSync() })
    expect(panel().textContent).toMatch(/From an archived history: it stays read-only — nothing in it is changed/)
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ })); fireEvent.click(within(panel()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(fsMod.addCsvTrips).toHaveBeenCalledTimes(1))
    expect(written.every((d) => d.data.csvSource.historyId === 'h1')).toBe(true)
  })

  it('a failed reconciliation offers nothing', async () => {
    await boot({ ...data, reconciled: false, candidates: [], ineligible: data.candidates.map((c) => ({ ...c, reason: 'reconciliation-failed' })) })
    act(() => { bridge.openJournalSync() })
    expect(panel().textContent).toMatch(/does not reconcile, so no trade is offered/)
    expect(within(panel()).queryByRole('button', { name: /^Add/ })).toBeNull()
  })

  it('a not-confirmed write is reported honestly', async () => {
    fsMod.addCsvTrips.mockImplementationOnce(async (uid, docs) => docs.map((d, i) => ({ id: d.id, status: i === 0 ? 'failed' : 'created', error: i === 0 ? 'unavailable' : undefined })))
    await boot()
    act(() => { bridge.openJournalSync() })
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ })); fireEvent.click(within(panel()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(panel().querySelector('.jsync__result').textContent).toMatch(/1 not confirmed — the connection may have dropped/))
  })
})

describe('Firestore rules compatibility (static)', () => {
  it('the journal path allows any document id for the signed-in member, so deterministic ids need no rule change', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
    // server-reset candidate: creates/updates also carry the current reset generation (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md
    // §7) — still no constraint on the document id (the emulator suite writes a deterministic id under both rules)
    // §25: a deterministic 'csv-…' id is allowed only while NO reset exists (after a reset CSV sync is off); broker drafts
    // ('tradovate-roundtrip') are never created (broker import is off)
    // V1.1: a create may not carry a CSV confirmation (it is added only by an update of a stored CSV round trip)
    // V2.2: a create also carries the current evaluation once the evaluation list exists (evalOnCreate), and a delete
    // touches only the current evaluation's records (evalWritable) — still no constraint on the document id
    expect(rules).toMatch(/match \/users\/\{userId\}\/journal\/\{docId\}\s*\{\s*allow read: if isMember\(userId\);\s*allow delete: if isMember\(userId\) && evalWritable\(userId, 'journal', docId\);\s*allow create: if isMember\(userId\) && currentGen\(userId\) && !brokerDraft\(\) && !csvAfterReset\(userId, docId\)\s*&& !request\.resource\.data\.keys\(\)\.hasAny\(\['csvConfirm'\]\) && evalOnCreate\(userId\)\s*&& csvPlatformOk\(request\.resource\.data\);/) // Slice 2: + the CSV platform check (prepared rules)
    // every user only on their own path (AUTH_ONBOARDING §5): the uid in the path IS the signed-in uid
    expect(rules).toMatch(/function isMember\(userId\) \{\s*return request\.auth != null && request\.auth\.uid == userId && admitted\(\);/)
    expect(rules).toMatch(/function csvAfterReset\(userId, docId\) \{\s*return exists\(resetMeta\(userId\)\)\s*&& \(docId\.lower\(\)\.matches\('csv-\.\*'\) \|\| request\.resource\.data\.get\('source', ''\) in csvSources\(\) \|\| importFields\(request\.resource\.data\)\);/)
  })
})

describe('Journal sync (App): same-day trades and the flat check (owner override 2026-10-20)', () => {
  const d = (tt) => `03/04/2026 ${tt}`
  const ONE_DAY = toCsv([
    row({ buy: '900000003001', sell: '900000003002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('10:00:00'), st: d('10:05:00') }),
    row({ buy: '900000003010', sell: '900000003011', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: d('10:10:00'), st: d('10:12:00') }),
    row({ sym: 'MESH6', buy: '900000003050', sell: '900000003051', bp: '5000.00', sp: '5001.00', pnl: '$5.00', bt: d('11:00:00'), st: d('11:05:00') }),
  ])
  const s1 = importText(emptyState(), ONE_DAY, { fileName: 'today.csv' }).state
  const today = journalCandidates(deriveLab(s1), { historyId: 'h2', lotImports: s1.lotImports, imports: s1.imports })
  const flatGroup = () => within(panel()).getByRole('group', { name: /^Flat check/ })
  const esCheck = () => within(flatGroup()).getByRole('group', { name: /^ESH6/ })
  const fact = (name) => within(esCheck()).getByRole('checkbox', { name })
  const tickEs = () => { for (const n of [/^Export coverage/, /^No carried-in position/, /^No remaining position/]) fireEvent.click(fact(n)) }

  it('a one-day export: nothing is offered until the flat check; the Lab line says so', async () => {
    expect(today.candidates).toEqual([])
    await boot(today)
    expect(bridge.getJournalSyncStatus()).toMatchObject({ ready: 0, check: 3 })
    act(() => { bridge.openJournalSync() })
    expect(panel().textContent).toMatch(/Same-day trades are waiting for your flat check/)
    expect(within(panel()).queryByRole('group', { name: /^New trades/ })).toBeNull()
    expect(within(panel()).queryByRole('button', { name: /^Add/ })).toBeNull()
    // account, exact contract, the trades' times and the source file are shown; nothing is pre-ticked
    expect(esCheck().textContent).toMatch(/today\.csv/)
    expect(esCheck().textContent).toMatch(/Mar 4, 10:00 AM ET/)
    expect(esCheck().textContent).toMatch(/Mar 4, 10:12 AM ET/)
    expect(esCheck().textContent).toMatch(/Contract\s*ESH6 \(exactly as in the CSV\)/)
    expect(esCheck().textContent).toMatch(/Account\s*Eval A/)
    expect(esCheck().textContent).toMatch(/Mar 4, 10:10 AM ET → Mar 4, 10:12 AM ET/)
    expect(esCheck().textContent).toMatch(/owner-confirmed\), not broker-verified/)
    expect(panel().textContent).toMatch(/does not record the date range it was exported for/)
    expect(within(flatGroup()).getAllByRole('checkbox').every((b) => !b.checked)).toBe(true)
  })

  it('both facts are needed: one tick offers nothing; both ticks offer that contract only; the record states the basis', async () => {
    await boot(today)
    act(() => { bridge.openJournalSync() })
    expect(fact(/^No remaining position/).closest('label').textContent).toMatch(/at any time up to the end of that date range/)
    expect(esCheck().textContent).not.toMatch(/When I downloaded/)
    fireEvent.click(fact(/^No carried-in position/))
    fireEvent.click(fact(/^No remaining position/))
    // the position facts without the export-coverage confirmation offer nothing
    expect(within(panel()).queryByRole('group', { name: /^New trades/ })).toBeNull()
    fireEvent.click(fact(/^Export coverage/))
    expect(tradeBoxes()).toHaveLength(2) // the two ES trades; MES still waits for its own check
    // the Lab's line counts the checked trades as ready, the unchecked MES trade as still waiting (S5 audit)
    await waitFor(() => expect(bridge.getJournalSyncStatus()).toMatchObject({ ready: 2, check: 1 }))
    expect(panel().textContent).toMatch(/Flat check: 1 same-day trade still waiting/) // stated once (V1.5), in the flat-check line
    fireEvent.click(within(panel()).getByRole('button', { name: 'Add 2 trades to Journal' }))
    expect(panel().textContent).toMatch(/2 of them rely on your flat check \(owner-confirmed, not broker-verified\)/)
    fireEvent.click(within(panel()).getByRole('button', { name: 'Write 2 trades' }))
    await waitFor(() => expect(fsMod.addCsvTrips).toHaveBeenCalledTimes(1))
    expect(written.map((x) => x.data.instrument)).toEqual(['ESH6', 'ESH6'])
    for (const x of written) {
      expect(x.data.csvSource.completeness).toMatchObject({ basis: 'owner-flat-check', verifiedBy: 'owner', brokerVerified: false })
      expect(Date.parse(x.data.csvSource.completeness.exportCoverageConfirmedAt)).toBeGreaterThan(0)
      expect(Date.parse(x.data.csvSource.completeness.flatAtStartConfirmedAt)).toBeGreaterThan(0)
      expect(Date.parse(x.data.csvSource.completeness.flatAtRangeEndConfirmedAt)).toBeGreaterThan(0)
      expect(x.data.outcome).toMatchObject({ pnl: null, resultR: null })
      expect(x.data.roundTrip.commission).toBeNull()
    }
  })

  it('taking a tick back while the confirmation is open: those trades are not written', async () => {
    await boot(today)
    act(() => { bridge.openJournalSync() })
    tickEs()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Add 2 trades to Journal' }))
    fireEvent.click(fact(/^No remaining position/)) // untrue after all
    // the open confirmation is withdrawn, and nothing is offered any more
    expect(within(panel()).queryByRole('button', { name: /^Write/ })).toBeNull()
    expect(within(panel()).queryByRole('group', { name: /^New trades/ })).toBeNull()
    await act(async () => { await Promise.resolve() })
    expect(written).toEqual([])
  })

  it('a same-day trade already in the Journal (proven earlier, or checked before) is recorded, not asked again', async () => {
    const c = today.pending[0]
    journal.entries = [{ id: c.syncId, ...csvJournalDoc({ ...c, completeness: { basis: 'covered-days' } }, { historyId: 'h1' }) }]
    await boot(today)
    expect(bridge.getJournalSyncStatus()).toMatchObject({ check: 2, recorded: 1 })
  })

  it('a later export that reads a confirmed trade differently is a conflict — the stored record is never rewritten', async () => {
    const c = today.pending.find((x) => x.openFillId === '900000003010')
    journal.entries = [{ id: c.syncId, ...csvJournalDoc({ ...c, fingerprint: 'an earlier reading', completeness: { basis: 'owner-flat-check', flatAtStartConfirmedAt: '2026-03-04T17:00:00.000Z', flatAtRangeEndConfirmedAt: '2026-03-04T17:00:00.000Z' } }, { historyId: 'h1' }) }]
    await boot(today)
    act(() => { bridge.openJournalSync() })
    expect(panel().textContent).toMatch(/Conflicts to review \(1\)/)
    tickEs()
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades? to Journal$/ }))
    fireEvent.click(within(panel()).getByRole('button', { name: /^Write \d+ trades?$/ }))
    await waitFor(() => expect(fsMod.addCsvTrips).toHaveBeenCalled())
    expect(written.map((x) => x.id)).not.toContain(c.syncId)
  })
})

describe('Journal sync (App): a stored trade the next day’s file re-reads is shown as a conflict (financial review)', () => {
  it('watched (ineligible) trips are compared with the Journal and listed, never offered', async () => {
    const day = (dd, tt) => `03/${dd}/2026 ${tt}`
    const d1 = toCsv([row({ buy: '900000005001', sell: '900000005002', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('03', '10:00:00'), st: day('03', '10:05:00') })])
    const d2 = toCsv([row({ buy: '900000005001', sell: '900000005003', bp: '5000.00', sp: '4990.00', pnl: '-$500.00', bt: day('03', '10:00:00'), st: day('04', '09:35:00') })])
    const a = importText(emptyState(), d1, { fileName: 'd1.csv' }).state
    const first = journalCandidates(deriveLab(a), { historyId: 'h3', lotImports: a.lotImports, imports: a.imports }).pending[0]
    journal.entries = [{ id: first.syncId, ...csvJournalDoc({ ...first, completeness: { basis: 'owner-flat-check', flatAtStartConfirmedAt: '2026-03-04T14:00:00.000Z', flatAtRangeEndConfirmedAt: '2026-03-04T14:00:00.000Z' } }, { historyId: 'h3' }) }]
    const b = importText(a, d2, { fileName: 'd2.csv' }).state
    const later = journalCandidates(deriveLab(b), { historyId: 'h3', lotImports: b.lotImports, imports: b.imports })
    await boot(later)
    expect(bridge.getJournalSyncStatus()).toMatchObject({ conflicts: 1 })
    act(() => { bridge.openJournalSync() })
    expect(panel().textContent).toMatch(/Conflicts to review \(1\)/)
    expect(panel().textContent).toMatch(/a position the next day.s file shows was still open/)
    expect(within(panel()).queryByRole('button', { name: /^Add/ })).toBeNull()
  })
})

describe('Journal sync (App): combined-release UX review — the confirmation always states the batch it writes', () => {
  it('changing the selection while the confirmation is open withdraws it (and says so); nothing is written', async () => {
    await boot()
    act(() => { bridge.openJournalSync() })
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ }))
    expect(within(panel()).getByRole('button', { name: /^Write \d+ trades$/ })).toBeTruthy()
    fireEvent.click(tradeBoxes()[0])
    expect(within(panel()).queryByRole('button', { name: /^Write/ })).toBeNull()
    expect(panel().querySelector('.jsync__vh[role=status]').textContent).toMatch(/Confirmation withdrawn/)
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add \d+ trades to Journal$/ }))
    fireEvent.click(within(panel()).getByRole('button', { name: 'Select none' }))
    expect(within(panel()).queryByRole('button', { name: /^Write/ })).toBeNull()
    expect(fsMod.addCsvTrips).not.toHaveBeenCalled()
  })
})
