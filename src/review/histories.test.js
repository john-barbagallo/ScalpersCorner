// Account histories — "Start fresh account" over real (fake-)IndexedDB transactions. SYNTHETIC rows only.
// Owner-ratified: starting fresh ARCHIVES the previous history (never deletes it) and starts an empty one.
import { describe, it, expect, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState, setDecisions, setDayFee } from './store.js'
import { deriveLab } from './index.js'
import { confirmIdea, annotateTrip } from './ideas.js'
import { parseArchive, canonical, prepareArchive } from './archive.js'
import { openLocalHistory, loadLocal, writeLocal, readSeal, sealHistory, unsealHistory } from './localHistory.js'
import { createAutosave } from './autosave.js'
import { labStorageScope, historyDbName, scopeDbName } from './storageScope.js'
import {
  createHistoryManager, readRegistry, validateRegistry, cleanLabel, PRIMARY_HISTORY_ID, REGISTRY_RECORD_ID,
} from './histories.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

vi.setConfig({ testTimeout: 30000 })

const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
const MON = '10/05/2026', TUE = '10/06/2026'
const MON_ROWS = [r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: `${MON} 10:00:00`, st: `${MON} 10:05:00` })]
const TUE_ROWS = [r({ buy: '200', sell: '201', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: `${TUE} 10:00:00`, st: `${TUE} 10:03:00` })]
const day1 = toCsv(MON_ROWS)
const day2 = toCsv([...MON_ROWS, ...TUE_ROWS])
const imp = (s, text, name = 'day.csv', opts = {}) => importText(s, text, { fileName: name, ...opts }).state

const A = labStorageScope('synthetic-user-a')
const B = labStorageScope('synthetic-user-b')
const T0 = Date.parse('2026-10-16T21:00:00.000Z')
const clock = () => { let t = T0; return () => new Date((t += 1000)) }
const settle = (ms = 30) => new Promise((res) => setTimeout(res, ms))
let idN = 0
const ids = () => () => 'h-' + String(++idN).padStart(16, '0')

const manager = (idb, scope = A, extra = {}) => createHistoryManager({ scope, idb, now: clock(), channelName: null, ...extra })
const autosave = (idb, scope = A, id = PRIMARY_HISTORY_ID) => createAutosave({ idb, scope, dbName: historyDbName(scope, id), channel: null, commit: 'test', now: clock() })
const okFlush = () => Promise.resolve({ ok: true, historyId: null, localRevision: null })

// a history with trades, a typed fee, a confirmed idea and a trade note, saved into a history's own database
function richState() {
  let s = imp(emptyState(), day2, 'mon-tue.csv', { accountLabel: 'Eval 2' })
  s = setDayFee(s, '2026-10-05', 425)
  const lab = deriveLab(s)
  const c = confirmIdea(s.decisions, [lab.trips[0].tripKey], lab.tripsByKey)
  const n = annotateTrip(c.decisions, lab.trips[0].tripKey, { plannedStop: '4999.00' })
  return setDecisions(s, n.decisions)
}
async function save(idb, state, scope = A, id = PRIMARY_HISTORY_ID) {
  const a = autosave(idb, scope, id)
  await a.start()
  await a.request({ lab: state, baseline: {} })
  await settle(150)
  expect(a.state.save).toBe('saved')
  const rev = a.state.localRevision
  await a.close()
  return rev
}
async function raw(idb, name, key = 'current') {
  const o = await openLocalHistory(idb, name)
  const rec = await new Promise((res) => { const g = o.db.transaction(['history']).objectStore('history').get(key); g.onsuccess = () => res(g.result) })
  o.db.close()
  return rec
}
async function putRaw(idb, name, rec) {
  const o = await openLocalHistory(idb, name)
  await new Promise((res) => { const tx = o.db.transaction(['history'], 'readwrite'); tx.objectStore('history').put(rec); tx.oncomplete = res })
  o.db.close()
}
async function load(idb, name) {
  const o = await openLocalHistory(idb, name)
  const l = await loadLocal(o.db)
  o.db.close()
  return l
}
const payload = (st) => canonical({ lots: st.lots, decisions: st.decisions, external: st.external, imports: st.imports.map((i) => i.importId) })

describe('before any account change: nothing is written (no silent migration)', () => {
  it('the original history is shown as one unnamed, current history; no account list is created', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m = manager(idb)
    await m.start()
    expect(m.state.phase).toBe('ready')
    expect(m.state.registry.implicit).toBe(true)
    expect(m.state.registry.histories).toEqual([expect.objectContaining({ id: PRIMARY_HISTORY_ID, label: null, status: 'active' })])
    expect(await raw(idb, scopeDbName(A), REGISTRY_RECORD_ID)).toBeUndefined()
    m.close()
  })
})

describe('start fresh account', () => {
  it('from one account: the old history is archived with every trade, fee, idea and note; the new one is empty', async () => {
    const idb = new IDBFactory()
    const before = richState()
    await save(idb, before)
    const storedBefore = await raw(idb, scopeDbName(A))
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'TPT 50K Eval #3', type: 'tpt-eval', previousLabel: 'TPT 50K Eval #2', previousType: 'tpt-eval' }, okFlush, { newId: ids() })
    expect(res.ok).toBe(true)
    const reg = m.state.registry
    expect(reg.activeId).toBe(res.id)
    const old = reg.histories.find((h) => h.id === PRIMARY_HISTORY_ID)
    expect(old).toMatchObject({ label: 'TPT 50K Eval #2', type: 'tpt-eval', status: 'archived' })
    expect(Date.parse(old.archivedAt)).toBeGreaterThan(0)
    expect(reg.histories.find((h) => h.id === res.id)).toMatchObject({ label: 'TPT 50K Eval #3', type: 'tpt-eval', status: 'active', archivedAt: null, broker: null })
    // the archived history is byte-for-byte the copy that was there: nothing rewritten
    expect(await raw(idb, scopeDbName(A))).toEqual(storedBefore)
    const back = await load(idb, scopeDbName(A))
    expect(payload(back.restored.state)).toBe(payload(before))
    expect(back.restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 425 })
    expect(Object.keys(back.restored.state.decisions.ideas)).toHaveLength(1)
    expect(Object.keys(back.restored.state.decisions.tripNotes)).toHaveLength(1)
    // the new history: its own database, empty — no executions, fees, notes or P&L carried over
    expect(await m.describe(res.id)).toEqual({ kind: 'empty' })
    expect(historyDbName(A, res.id)).toBe(`${scopeDbName(A)}-${res.id}`)
    m.close()
  })

  it('no cumulative P&L carry-over: the new history totals only its own trades', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    const tue = toCsv(TUE_ROWS)
    await save(idb, imp(emptyState(), tue, 'tue.csv', { accountLabel: 'Eval 3' }), A, res.id)
    const fresh = await m.describe(res.id)
    const old = await m.describe(PRIMARY_HISTORY_ID)
    expect(fresh).toMatchObject({ kind: 'ok', trips: 1, grossCents: 5000, feeDays: 0, ideas: 0 })
    expect(old).toMatchObject({ kind: 'ok', trips: 2, grossCents: 15000, feeDays: 1 })
    m.close()
  })

  it('with archived histories already there: each start archives exactly the current one, every history is kept', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m = manager(idb)
    await m.start()
    const next = ids()
    const a = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: next })
    await save(idb, imp(emptyState(), toCsv(TUE_ROWS), 'tue.csv', { accountLabel: 'Eval 3' }), A, a.id)
    const b = await m.startFresh({ label: 'PRO 1', type: 'tpt-pro' }, okFlush, { newId: next })
    expect(b.ok).toBe(true)
    const reg = m.state.registry
    expect(reg.histories.map((h) => [h.label, h.status])).toEqual([['Eval 2', 'archived'], ['Eval 3', 'archived'], ['PRO 1', 'active']])
    expect((await m.describe(PRIMARY_HISTORY_ID)).trips).toBe(2)
    expect((await m.describe(a.id)).trips).toBe(1)
    expect(await m.describe(b.id)).toEqual({ kind: 'empty' })
    m.close()
  })

  it('stable identity: ids survive a reload and a rename; two histories may share a name', async () => {
    const idb = new IDBFactory()
    const m = manager(idb)
    await m.start()
    const a = await m.startFresh({ label: 'TPT 50K Eval', type: 'tpt-eval', previousLabel: 'TPT 50K Eval' }, okFlush, { newId: ids() })
    expect(a.ok).toBe(true)
    const names = m.state.registry.histories.map((h) => h.label)
    expect(names).toEqual(['TPT 50K Eval', 'TPT 50K Eval']) // same name, different ids
    expect(new Set(m.state.registry.histories.map((h) => h.id)).size).toBe(2)
    expect((await m.editHistory(a.id, { label: 'TPT 50K Eval (Oct)', type: 'tpt-eval' })).ok).toBe(true)
    m.close()
    const again = manager(idb)
    await again.start()
    expect(again.state.registry.activeId).toBe(a.id)
    expect(again.state.registry.histories.find((h) => h.id === a.id).label).toBe('TPT 50K Eval (Oct)')
    again.close()
  })

  it('a broker link is stored only as given from the broker list, and never required', async () => {
    const idb = new IDBFactory()
    const m = manager(idb)
    await m.start()
    const linked = await m.startFresh({ label: 'Eval 4', type: 'tpt-eval', previousLabel: 'Eval 3', broker: { accountId: '11', name: 'TPT-FUNDED-1', linkedAt: '2026-10-16T20:00:00.000Z' } }, okFlush, { newId: ids() })
    expect(m.state.registry.histories.find((h) => h.id === linked.id).broker).toEqual({ accountId: '11', name: 'TPT-FUNDED-1', linkedAt: '2026-10-16T20:00:00.000Z' })
    expect(m.state.registry.histories.find((h) => h.id === PRIMARY_HISTORY_ID).broker).toBeNull()
    m.close()
  })
})

describe('the transition is all-or-nothing', () => {
  it('a failed account-list write leaves the previous history current and nothing half-done', async () => {
    const idb = new IDBFactory()
    const st = richState()
    await save(idb, st)
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids(), _onTx: (tx) => tx.abort() })
    expect(res).toMatchObject({ ok: false, step: 'switch' })
    expect(m.state.registry.implicit).toBe(true)
    expect(m.state.registry.activeId).toBe(PRIMARY_HISTORY_ID)
    expect(await raw(idb, scopeDbName(A), REGISTRY_RECORD_ID)).toBeUndefined()
    expect(payload((await load(idb, scopeDbName(A))).restored.state)).toBe(payload(st))
    m.close()
  })

  it('the Lab cannot finish saving -> refused before anything changes, with its reason', async () => {
    const idb = new IDBFactory()
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, () => Promise.resolve({ ok: false, message: 'a note in the Lab is not applied yet' }))
    expect(res).toMatchObject({ ok: false, step: 'flush', message: 'a note in the Lab is not applied yet' })
    expect(await raw(idb, scopeDbName(A), REGISTRY_RECORD_ID)).toBeUndefined()
    m.close()
  })

  it('the current history does not yet hold what the Lab reported saved -> refused', async () => {
    const idb = new IDBFactory()
    const rev = await save(idb, richState())
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, () => Promise.resolve({ ok: true, historyId: PRIMARY_HISTORY_ID, localRevision: rev + 1 }))
    expect(res).toMatchObject({ ok: false, step: 'verify-current' })
    expect(m.state.registry.activeId).toBe(PRIMARY_HISTORY_ID)
    m.close()
  })

  it('a pending autosave completes INTO THE OLD history before the switch', async () => {
    const idb = new IDBFactory()
    const st = imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' })
    const a = autosave(idb)
    await a.start()
    await a.request({ lab: st, baseline: {} })
    await settle(150)
    const withFee = setDayFee(st, '2026-10-05', 300)
    a.request({ lab: withFee, baseline: {} }) // still deferred / in flight when the trader starts fresh
    expect(a.hasPending).toBe(true)
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, async () => { const f = await a.flush(); return { ...f, historyId: PRIMARY_HISTORY_ID } }, { newId: ids() })
    expect(res.ok).toBe(true)
    expect((await load(idb, scopeDbName(A))).restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 300 })
    await a.close()
    m.close()
  })

  it('an unreadable current history blocks the switch (it must be dealt with first)', async () => {
    const idb = new IDBFactory()
    await putRaw(idb, scopeDbName(A), { id: 'current', storeSchema: 1, localRevision: 3, archiveText: '{"broken', archiveId: 'x', payloadSha256: 'y' })
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush)
    expect(res).toMatchObject({ ok: false, step: 'verify-current' })
    expect(await raw(idb, scopeDbName(A), REGISTRY_RECORD_ID)).toBeUndefined()
    m.close()
  })

  it('invalid names are refused before anything is touched', async () => {
    const idb = new IDBFactory()
    const m = manager(idb)
    await m.start()
    expect(await m.startFresh({ label: '   ', type: 'tpt-eval', previousLabel: 'x' }, okFlush)).toMatchObject({ ok: false, step: 'input' })
    expect(await m.startFresh({ label: 'A|B', type: 'tpt-eval', previousLabel: 'x' }, okFlush)).toMatchObject({ ok: false, step: 'input' })
    expect(await m.startFresh({ label: 'New', type: 'tpt-eval', previousLabel: '' }, okFlush)).toMatchObject({ ok: false, step: 'input' })
    expect(await m.startFresh({ label: 'New', type: 'futures', previousLabel: 'Old' }, okFlush)).toMatchObject({ ok: false, step: 'input' })
    expect(cleanLabel('  TPT   50K  ')).toEqual({ label: 'TPT 50K' })
    m.close()
  })
})

describe('other tabs and damaged data', () => {
  it('two tabs: the second, stale change is refused (compare-and-swap) and that tab is told of the first', async () => {
    const idb = new IDBFactory()
    const chan = 'acct-test-' + Math.random()
    const m1 = manager(idb, A, { channelName: chan })
    const m2 = manager(idb, A, { channelName: chan })
    await m1.start(); await m2.start()
    const next = ids()
    const a = await m1.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: next })
    expect(a.ok).toBe(true)
    await settle(50)
    expect(m2.state.externalChange).toBe(1) // the other tab re-read the list
    expect(m2.state.registry.activeId).toBe(a.id)
    // a tab that has not heard yet (stale revision) cannot overwrite it
    const m3 = manager(idb, A)
    await m3.start()
    const stale = m3.state.registry.revision
    expect((await m1.editHistory(a.id, { label: 'Eval 3b', type: 'tpt-eval' })).ok).toBe(true)
    expect(m3.state.registry.revision).toBe(stale)
    const r3 = await m3.startFresh({ label: 'Eval 4', type: 'tpt-eval' }, okFlush, { newId: next })
    expect(r3).toMatchObject({ ok: false, step: 'switch' })
    expect(r3.message).toMatch(/another tab/)
    expect(m3.state.registry.histories.find((h) => h.id === a.id).label).toBe('Eval 3b') // reloaded, nothing lost
    m1.close(); m2.close(); m3.close()
  })

  it('a damaged account list: nothing can be changed, and it is never overwritten', async () => {
    const idb = new IDBFactory()
    const junk = { id: REGISTRY_RECORD_ID, registrySchema: 1, revision: 2, activeId: 'h-nope', histories: [{ id: 'bad' }] }
    await putRaw(idb, scopeDbName(A), junk)
    const m = manager(idb)
    await m.start()
    expect(m.state.phase).toBe('corrupt')
    expect((await m.startFresh({ label: 'X', type: 'other', previousLabel: 'Y' }, okFlush)).ok).toBe(false)
    expect((await m.editHistory(PRIMARY_HISTORY_ID, { label: 'Y', type: 'other' })).ok).toBe(false)
    expect(await raw(idb, scopeDbName(A), REGISTRY_RECORD_ID)).toEqual(junk)
    m.close()
  })

  it('an account list from a newer version is reported as such and left alone', async () => {
    const idb = new IDBFactory()
    const newer = { id: REGISTRY_RECORD_ID, registrySchema: 2, revision: 9 }
    await putRaw(idb, scopeDbName(A), newer)
    const m = manager(idb)
    await m.start()
    expect(m.state.phase).toBe('incompatible')
    expect(await raw(idb, scopeDbName(A), REGISTRY_RECORD_ID)).toEqual(newer)
    m.close()
  })

  it('a damaged archived history: shown as unreadable, its backup refused, the rest unaffected', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m = manager(idb)
    await m.start()
    const a = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    await putRaw(idb, scopeDbName(A), { id: 'current', storeSchema: 1, localRevision: 3, archiveText: 'not json', archiveId: 'x', payloadSha256: 'y' })
    expect((await m.describe(PRIMARY_HISTORY_ID)).kind).toBe('corrupt')
    expect((await m.exportBackup(PRIMARY_HISTORY_ID)).ok).toBe(false)
    expect(await m.describe(a.id)).toEqual({ kind: 'empty' })
    m.close()
  })

  it('validateRegistry refuses two current accounts, an unknown type and a missing archive time', () => {
    const base = { registrySchema: 1, revision: 1, activeId: PRIMARY_HISTORY_ID }
    const h = (o) => ({ id: PRIMARY_HISTORY_ID, label: 'A', type: 'other', status: 'active', createdAt: null, archivedAt: null, broker: null, ...o })
    expect(validateRegistry({ ...base, histories: [h()] }).registry).toBeTruthy()
    expect(validateRegistry({ ...base, histories: [h(), h({ id: 'h-0000000000000001' })] }).error).toBeTruthy()
    expect(validateRegistry({ ...base, histories: [h({ type: 'x' })] }).error).toBeTruthy()
    expect(validateRegistry({ ...base, histories: [h(), h({ id: 'h-0000000000000001', status: 'archived' })] }).error).toBeTruthy()
    expect(validateRegistry({ ...base, histories: [h({ broker: { accountId: '', name: 'x', linkedAt: '2026-10-16T00:00:00Z' } })] }).error).toBeTruthy()
  })
})

describe('backups of archived histories', () => {
  it('export -> restore as an archived history: the same trades, fees, ideas and notes; the current one untouched', async () => {
    const idb = new IDBFactory()
    const st = richState()
    await save(idb, st)
    const m = manager(idb)
    await m.start()
    const a = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    const file = await m.exportBackup(PRIMARY_HISTORY_ID)
    expect(file.ok).toBe(true)
    expect(file.name).toMatch(/^trading-history-\d{4}-\d{2}-\d{2}-\d{4}-r\d+\.json$/)
    expect(payload(parseArchive(file.text).restored.state)).toBe(payload(st)) // a valid Trading History Archive v1
    // e.g. in a new browser: the file comes back as its own archived history
    const idb2 = new IDBFactory()
    const m2 = manager(idb2)
    await m2.start()
    expect((await m2.restoreAsArchived(file.text, { label: 'Eval 2 (restored)' })).ok).toBe(false) // the unnamed current history is named first
    const back = await m2.restoreAsArchived(file.text, { label: 'Eval 2 (restored)', previousLabel: 'This browser' })
    expect(back.ok).toBe(true)
    const h = m2.state.registry.histories.find((x) => x.id === back.id)
    expect(h).toMatchObject({ label: 'Eval 2 (restored)', status: 'archived' })
    expect(m2.state.registry.activeId).toBe(PRIMARY_HISTORY_ID)
    expect(payload((await load(idb2, historyDbName(A, back.id))).restored.state)).toBe(payload(st))
    // a damaged file is refused whole, nothing added
    const before = m2.state.registry.histories.length
    expect((await m2.restoreAsArchived(file.text.replace('"revision"', '"revisionX"'), { label: 'x' })).ok).toBe(false)
    expect(m2.state.registry.histories).toHaveLength(before)
    void a
    m.close(); m2.close()
  })
})

describe('separate for each signed-in user', () => {
  it("user B never sees user A's account list or histories; names carry only digests", async () => {
    const idb = new IDBFactory()
    await save(idb, richState(), A)
    const ma = manager(idb, A)
    await ma.start()
    const a = await ma.startFresh({ label: 'A Eval 3', type: 'tpt-eval', previousLabel: 'A Eval 2' }, okFlush, { newId: ids() })
    const mb = manager(idb, B)
    await mb.start()
    expect(mb.state.registry.implicit).toBe(true)
    expect(await mb.describe(PRIMARY_HISTORY_ID)).toEqual({ kind: 'empty' })
    expect(await mb.findElsewhere(['100|101'], PRIMARY_HISTORY_ID)).toEqual([])
    expect((await readRegistry((await openLocalHistory(idb, scopeDbName(B))).db)).kind).toBe('none')
    const names = (await idb.databases()).map((d) => d.name)
    for (const n of names) expect(n).toMatch(/^tcrl-u-[0-9a-f]{32}(-h-[0-9a-f]{16})?$/)
    expect(names).toContain(historyDbName(A, a.id))
    ma.close(); mb.close()
  })
})

describe('cross-history evidence for imports', () => {
  it('reports fill pairs already in another history (never chooses a destination)', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m = manager(idb)
    await m.start()
    const a = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    expect(await m.findElsewhere(['100|101', '200|201', '999|998'], a.id)).toEqual([{ id: PRIMARY_HISTORY_ID, label: 'Eval 2', status: 'archived', matches: 2 }])
    expect(await m.findElsewhere(['999|998'], a.id)).toEqual([])
    expect(await m.findElsewhere(['100|101'], PRIMARY_HISTORY_ID)).toEqual([]) // its own history is not "elsewhere"
    m.close()
  })
})

describe('review fixes: fail closed, no orphans, recovery of a damaged list', () => {
  it('a failed switch leaves no orphan database; an unlisted id is never opened (so never created)', async () => {
    const idb = new IDBFactory()
    const m = manager(idb)
    await m.start()
    const next = ids()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: next, _onTx: (tx) => tx.abort() })
    expect(res.ok).toBe(false)
    await settle(50)
    const names = (await idb.databases()).map((d) => d.name)
    expect(names.filter((n) => n.includes('-h-'))).toEqual([])
    expect((await m.describe('h-00000000000000ff')).kind).toBe('failed')
    expect((await m.exportBackup('h-00000000000000ff')).ok).toBe(false)
    expect((await idb.databases()).map((d) => d.name).some((n) => n.endsWith('h-00000000000000ff'))).toBe(false)
    m.close()
  })

  it('cross-history check: matches by fill pair even when the account name contains "::"; an unreadable history is reported, not skipped', async () => {
    const idb = new IDBFactory()
    await save(idb, imp(emptyState(), day1, 'mon.csv', { accountLabel: 'TPT::50K' }))
    const m = manager(idb)
    await m.start()
    const a = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    expect(await m.findElsewhere(['100|101'], a.id)).toEqual([{ id: PRIMARY_HISTORY_ID, label: 'Eval 2', status: 'archived', matches: 1 }])
    await putRaw(idb, scopeDbName(A), { id: 'current', storeSchema: 1, localRevision: 9, archiveText: 'not json', archiveId: 'x', payloadSha256: 'y' })
    expect(await m.findElsewhere(['100|101'], a.id)).toEqual([{ id: PRIMARY_HISTORY_ID, label: 'Eval 2', status: 'archived', unchecked: true }])
    m.close()
  })

  it('isCurrent re-reads the list: a history another tab archived is no longer current', async () => {
    const idb = new IDBFactory()
    const m1 = manager(idb), m2 = manager(idb)
    await m1.start(); await m2.start()
    expect(await m2.isCurrent(PRIMARY_HISTORY_ID)).toBe(true)
    const a = await m1.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    expect(await m2.isCurrent(PRIMARY_HISTORY_ID)).toBe(false) // no channel here: the re-read alone finds it
    expect(await m2.isCurrent(a.id)).toBe(true)
    m1.close(); m2.close()
  })

  it('a start that could not open the list is "unavailable" (not noStorage) and can be retried', async () => {
    const real = new IDBFactory()
    let fail = 1
    const flaky = { open: (...x) => { if (fail) { fail--; throw new Error('busy') } return real.open(...x) }, databases: () => real.databases(), deleteDatabase: (n) => real.deleteDatabase(n), cmp: (a, b) => real.cmp(a, b) }
    const m = manager(flaky)
    await m.start()
    expect(m.state).toMatchObject({ phase: 'unavailable', noStorage: false })
    await m.retry()
    expect(m.state.phase).toBe('ready')
    expect(createHistoryManager({ scope: A, idb: null, channelName: null }).state).toMatchObject({ phase: 'unavailable', noStorage: true })
    m.close()
  })

  it('a damaged list: every history found can still be downloaded; rebuild keeps the damaged list and guesses nothing', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m0 = manager(idb)
    await m0.start()
    const a = await m0.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    m0.close()
    const junk = { id: REGISTRY_RECORD_ID, registrySchema: 1, revision: 7, activeId: 'h-nope', histories: [] }
    await putRaw(idb, scopeDbName(A), junk)
    const m = manager(idb)
    await m.start()
    expect(m.state.phase).toBe('corrupt')
    expect(await m.found()).toEqual([PRIMARY_HISTORY_ID, a.id])
    expect((await m.exportBackup(PRIMARY_HISTORY_ID)).ok).toBe(true)
    const r = await m.rebuildDamagedList({ label: 'New account' })
    expect(r.ok).toBe(true)
    expect(m.state.phase).toBe('ready')
    expect(m.state.registry.histories.map((h) => [h.id === PRIMARY_HISTORY_ID || h.id === a.id ? 'found' : 'new', h.status])).toEqual([['found', 'archived'], ['found', 'archived'], ['new', 'active']])
    const o = await openLocalHistory(idb, scopeDbName(A))
    const all = await new Promise((res) => { const g = o.db.transaction(['history']).objectStore('history').getAll(); g.onsuccess = () => res(g.result) })
    o.db.close()
    expect(all.find((x) => String(x.id).startsWith('accounts-set-aside-')).record).toEqual(junk) // kept, not deleted
    expect((await m.describe(PRIMARY_HISTORY_ID)).trips).toBe(2) // the data itself untouched
    m.close()
  })
})

describe('re-review fixes', () => {
  it('isCurrent fails CLOSED when the list cannot be re-read (never answers from a stale list)', async () => {
    const idb = new IDBFactory()
    const mA = manager(idb), mB = manager(idb)
    await mA.start(); await mB.start()
    expect(await mA.isCurrent(PRIMARY_HISTORY_ID)).toBe(true)
    const b = await mB.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    expect(b.ok).toBe(true)
    // another tab upgrades the database: tab A's connection closes and version 1 can no longer be reopened
    await new Promise((res, rej) => { const r = idb.open(scopeDbName(A), 2); r.onsuccess = () => { r.result.close(); res() }; r.onerror = () => rej(r.error) })
    expect(mA.state.registry.activeId).toBe(PRIMARY_HISTORY_ID) // the last list read (stale)
    expect(await mA.isCurrent(PRIMARY_HISTORY_ID)).toBe(false) // ...is never used to say "yes"
    mA.close(); mB.close()
  })
})

describe('Repair A — archived status enforced at the storage boundary (cross-tab)', () => {
  const change = (st, cents) => setDayFee(st, '2026-10-05', cents)

  it('Tab A starts fresh while Tab B has the history open: B’s next save is refused by the database, kept in B, never written', async () => {
    const idb = new IDBFactory()
    const st = imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' })
    const tabB = autosave(idb)
    await tabB.start()
    await tabB.request({ lab: st, baseline: {} }); await settle(150)
    expect(tabB.state.save).toBe('saved')
    const before = await raw(idb, scopeDbName(A))
    const mA = manager(idb)
    await mA.start()
    const a = await mA.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    expect(a.ok).toBe(true)
    // B does not know (no channel): it edits and saves as if the history were still current
    await tabB.request({ lab: change(st, 300), baseline: {} }); await settle(150)
    expect(tabB.state.phase).toBe('archived')
    expect(tabB.hasPending).toBe(true) // kept for explicit recovery, never dropped
    expect(await raw(idb, scopeDbName(A))).toEqual(before) // nothing written into the archived history
    expect((await tabB.flush()).ok).toBe(false)
    // and directly at the storage boundary, whatever a UI believes
    const o = await openLocalHistory(idb, scopeDbName(A))
    const w = await writeLocal(o.db, { expectedRevision: before.localRevision, archiveText: before.archiveText, archiveId: before.archiveId, archiveRevision: 9, payloadSha256: before.payloadSha256, savedAt: 'x', tabId: 't' })
    o.db.close()
    expect(w).toMatchObject({ ok: false, reason: 'archived' })
    await tabB.close(); mA.close()
  })

  it('a save racing the switch: either the switch is refused (the save landed first) or the save is refused — never both, never lost', async () => {
    for (let round = 0; round < 6; round++) {
      const idb = new IDBFactory()
      const st = imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' })
      const tabB = autosave(idb)
      await tabB.start()
      await tabB.request({ lab: st, baseline: {} }); await settle(150)
      const mA = manager(idb)
      await mA.start()
      const pB = tabB.request({ lab: change(st, 100 + round), baseline: {} }) // deferred write, in flight during the switch
      if (round % 2) await settle(round * 20)
      const a = await mA.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
      await pB; await settle(200)
      const stored = (await load(idb, scopeDbName(A))).restored.state.external.dayFeesCents['2026-10-05']
      if (a.ok) {
        // switched: B's change either made it in before the seal (then the seal's check saw it) or is held in B
        if (stored === 100 + round) expect(tabB.state.phase).toBe('ready') // landed before the archive: part of the archived history
        else { expect(tabB.state.phase).toBe('archived'); expect(tabB.hasPending).toBe(true) }
      } else {
        expect(a.step).toBe('seal') // B's save landed after the check: the switch refused, nothing changed
        expect(stored).toBe(100 + round)
        expect(mA.state.registry.activeId).toBe(PRIMARY_HISTORY_ID)
      }
      await tabB.close(); mA.close()
    }
  })

  it('after a browser restart the archived history opens read-only; a write is refused', async () => {
    const idb = new IDBFactory()
    const st = richState()
    await save(idb, st)
    const m = manager(idb)
    await m.start()
    await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    m.close()
    const again = autosave(idb) // "restart": a new tab on the archived original
    const r = await again.start()
    expect(r).toMatchObject({ kind: 'ok', archived: true })
    expect(again.state.phase).toBe('archived')
    expect(payload(r.restored.state)).toBe(payload(st)) // fully readable
    await again.request({ lab: setDayFee(st, '2026-10-06', 1), baseline: {} }); await settle(150)
    expect((await load(idb, scopeDbName(A))).restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 425 })
    await again.close()
  })

  it('a switch that does not complete re-opens the old history (seal rolled back); it stays writable', async () => {
    const idb = new IDBFactory()
    const st = imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' })
    await save(idb, st)
    const m = manager(idb)
    await m.start()
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids(), _onTx: (tx) => tx.abort() })
    expect(res).toMatchObject({ ok: false, step: 'switch' })
    const o = await openLocalHistory(idb, scopeDbName(A))
    expect(await readSeal(o.db)).toEqual({ sealed: false })
    o.db.close()
    const tab = autosave(idb)
    await tab.start()
    expect(tab.state.phase).toBe('ready')
    await tab.request({ lab: setDayFee(st, '2026-10-05', 7), baseline: {} }); await settle(150)
    expect(tab.state.save).toBe('saved')
    await tab.close(); m.close()
  })

  it('a stale tab cannot reactivate an archived history: reopen only when the list itself names it current', async () => {
    const idb = new IDBFactory()
    await save(idb, imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' }))
    const m = manager(idb)
    await m.start()
    await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    expect(await m.reopen(PRIMARY_HISTORY_ID)).toMatchObject({ ok: false })
    const o = await openLocalHistory(idb, scopeDbName(A))
    expect((await readSeal(o.db)).sealed).toBe(true)
    o.db.close()
    // a seal left on the CURRENT history (an interrupted switch): explicit reopen, then the tab's kept change is written
    const idb2 = new IDBFactory()
    const st = imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' })
    await save(idb2, st)
    const tab = autosave(idb2)
    await tab.start()
    const o2 = await openLocalHistory(idb2, scopeDbName(A))
    const cur = await loadLocal(o2.db)
    expect((await sealHistory(o2.db, { expectedRevision: cur.record.localRevision, sealId: 's1', sealedAt: 'x' })).ok).toBe(true)
    o2.db.close()
    await tab.request({ lab: setDayFee(st, '2026-10-05', 55), baseline: {} }); await settle(150)
    expect(tab.state.phase).toBe('archived')
    const m2 = manager(idb2)
    await m2.start()
    expect(await m2.reopen(PRIMARY_HISTORY_ID)).toEqual({ ok: true }) // the (implicit) list names it current
    expect((await tab.resume()).ok).toBe(true)
    await settle(150)
    expect((await load(idb2, scopeDbName(A))).restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 55 })
    await tab.close(); m2.close()
  })
})

describe('Repair B — repeated restore of the same backup', () => {
  async function setup() {
    const idb = new IDBFactory()
    const st = richState()
    await save(idb, st)
    const m = manager(idb)
    await m.start()
    const a = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    const file = await m.exportBackup(PRIMARY_HISTORY_ID)
    return { idb, st, m, a, file }
  }

  it('the same backup again: refused as a duplicate of the listed history (Open existing / Cancel), nothing added', async () => {
    const { m, file } = await setup()
    const n = m.state.registry.histories.length
    const r = await m.restoreAsArchived(file.text, { label: 'Eval 2 again' })
    expect(r).toMatchObject({ ok: false, duplicate: { id: PRIMARY_HISTORY_ID, label: 'Eval 2', status: 'archived' } })
    expect(m.state.registry.histories).toHaveLength(n)
    // restored once elsewhere, then restored again there: the second is the duplicate (identity, not name)
    const idb2 = new IDBFactory()
    const m2 = manager(idb2)
    await m2.start()
    expect((await m2.restoreAsArchived(file.text, { label: 'X', previousLabel: 'Here' })).ok).toBe(true)
    const again = await m2.restoreAsArchived(file.text, { label: 'Y' })
    expect(again.duplicate).toMatchObject({ label: 'X', status: 'archived' })
    expect(m2.state.registry.histories).toHaveLength(2)
    m.close(); m2.close()
  })

  it('a different version of a listed history: an explicit conflict; "keep both" adds it as its own, sealed archived history', async () => {
    const { idb, st, m, file } = await setup()
    void st
    const idb2 = new IDBFactory()
    const m2 = manager(idb2)
    await m2.start()
    expect((await m2.restoreAsArchived(file.text, { label: 'Eval 2', previousLabel: 'Here' })).ok).toBe(true)
    // the same history saved again later (more content, same archive identity) -> another version
    const p = parseArchive(file.text).restored
    const later = prepareArchive(setDayFee(p.state, '2026-10-06', 99), { archiveId: p.meta.archiveId, revision: p.meta.revision + 1, savedAt: '2026-10-17T10:00:00.000Z', commit: 't' }, p.reviewBaseline)
    const r = await m2.restoreAsArchived(later.text, { label: 'Eval 2 later' })
    expect(r).toMatchObject({ ok: false, conflict: { label: 'Eval 2', status: 'archived', fileRevision: p.meta.revision + 1 } })
    const kept = await m2.restoreAsArchived(later.text, { label: 'Eval 2 later', keepSeparate: true })
    expect(kept.ok).toBe(true)
    const o = await openLocalHistory(idb2, historyDbName(A, kept.id))
    expect((await readSeal(o.db)).sealed).toBe(true) // archived from the start: no tab can write into it
    o.db.close()
    void idb
    m.close(); m2.close()
  })

  it('different histories with the same NAME are never treated as duplicates', async () => {
    const idb = new IDBFactory()
    const m = manager(idb)
    await m.start()
    const one = prepareArchive(imp(emptyState(), day1, 'a.csv', { accountLabel: 'TPT 50K' }), { archiveId: 'th-' + '1'.repeat(32), revision: 1, savedAt: '2026-10-16T10:00:00.000Z', commit: 't' }, {})
    const two = prepareArchive(imp(emptyState(), toCsv(TUE_ROWS), 'b.csv', { accountLabel: 'TPT 50K' }), { archiveId: 'th-' + '2'.repeat(32), revision: 1, savedAt: '2026-10-16T10:00:00.000Z', commit: 't' }, {})
    expect((await m.restoreAsArchived(one.text, { label: 'TPT 50K', previousLabel: 'Now' })).ok).toBe(true)
    expect((await m.restoreAsArchived(two.text, { label: 'TPT 50K' })).ok).toBe(true)
    expect(m.state.registry.histories.filter((h) => h.label === 'TPT 50K')).toHaveLength(2)
    m.close()
  })
})

describe('storage-integrity review fixes', () => {
  it('two tabs restoring the same backup at once: one copy is listed, never two', async () => {
    for (let round = 0; round < 4; round++) {
      const idb = new IDBFactory()
      const st = richState()
      const file = prepareArchive(st, { archiveId: 'th-' + String(round).repeat(32).slice(0, 32), revision: 1, savedAt: '2026-10-16T10:00:00.000Z', commit: 't' }, {})
      const chan = 'restore-race-' + Math.random()
      const m0 = manager(idb)
      await m0.start()
      await m0.startFresh({ label: 'Now', type: 'other', previousLabel: 'Before' }, okFlush, { newId: ids() }) // a written list
      m0.close()
      const mA = manager(idb, A, { channelName: chan }), mB = manager(idb, A, { channelName: chan })
      await mA.start(); await mB.start()
      // A has checked (no duplicate yet) when B restores the same file completely; then A continues
      let rb = null
      const ra = await mA.restoreAsArchived(file.text, { label: 'Copy A', _afterCheck: async () => { rb = await mB.restoreAsArchived(file.text, { label: 'Copy B' }); await settle(30) } })
      await settle(50)
      const fresh = manager(idb)
      await fresh.start()
      let copies = 0
      for (const h of fresh.state.registry.histories) { const id = await fresh.identityOf(h.id); if (id && id.archiveId === file.archive.archiveId) copies++ }
      expect(copies).toBe(1)
      expect([ra.ok, rb.ok].filter(Boolean)).toHaveLength(1)
      mA.close(); mB.close(); fresh.close()
    }
  })

  it('a listed history that cannot be read makes a restore ask first (fails closed, never a silent second copy)', async () => {
    const idb = new IDBFactory()
    await save(idb, richState())
    const m = manager(idb)
    await m.start()
    await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, { newId: ids() })
    const file = await m.exportBackup(PRIMARY_HISTORY_ID)
    await putRaw(idb, scopeDbName(A), { ...(await raw(idb, scopeDbName(A))), archiveText: 'damaged' })
    const r = await m.restoreAsArchived(file.text, { label: 'Again' })
    expect(r).toMatchObject({ ok: false, conflict: { id: PRIMARY_HISTORY_ID, unchecked: true } })
    expect((await m.restoreAsArchived(file.text, { label: 'Again', keepSeparate: true })).ok).toBe(true) // only by explicit choice
    m.close()
  })

  it('reopen of a history the list names current but that is no longer sealed (a rolled-back switch) simply succeeds', async () => {
    const idb = new IDBFactory()
    const st = imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' })
    await save(idb, st)
    const tab = autosave(idb)
    await tab.start()
    const o = await openLocalHistory(idb, scopeDbName(A))
    const cur = await loadLocal(o.db)
    await sealHistory(o.db, { expectedRevision: cur.record.localRevision, sealId: 's-roll', sealedAt: 'x' })
    await tab.request({ lab: setDayFee(st, '2026-10-05', 31), baseline: {} }); await settle(150)
    expect(tab.state.phase).toBe('archived')
    await unsealHistory(o.db, 's-roll') // the other tab's switch was rolled back
    o.db.close()
    const m = manager(idb)
    await m.start()
    expect(await m.reopen(PRIMARY_HISTORY_ID)).toEqual({ ok: true }) // no "reload the page" dead end
    expect((await tab.resume()).ok).toBe(true)
    await settle(150)
    expect((await load(idb, scopeDbName(A))).restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 31 })
    await tab.close(); m.close()
  })

  it('after a completed switch the old history is sealed even if a racing reopen had removed the seal', async () => {
    const idb = new IDBFactory()
    await save(idb, imp(emptyState(), day1, 'mon.csv', { accountLabel: 'Eval 2' }))
    const m = manager(idb)
    await m.start()
    // the racing reopen lands between the seal and the account-list write
    const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2' }, okFlush, {
      newId: ids(),
      _onTx: () => { openLocalHistory(idb, scopeDbName(A)).then((o) => unsealHistory(o.db, null).then(() => o.db.close())) },
    })
    expect(res.ok).toBe(true)
    await settle(100)
    const o = await openLocalHistory(idb, scopeDbName(A))
    const seal = await readSeal(o.db)
    o.db.close()
    // either the reopen lost the race, or the re-seal after the switch put it back: archived means sealed
    expect(seal.sealed).toBe(true)
    m.close()
  })
})
