// Device copy of the trading history (IndexedDB) + the autosave controller. SYNTHETIC rows only.
// fake-indexeddb gives real IndexedDB semantics (transactions, abort, versionchange) in Node; the real-browser
// journey is covered separately by the Playwright check.
import { describe, it, expect, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState, setDecisions, setDayFee } from './store.js'
import { deriveLab } from './index.js'
import { confirmIdea, annotateTrip } from './ideas.js'
import { prepareArchive, canonical } from './archive.js'
import { openLocalHistory, loadLocal, writeLocal, checkRecord, quarantineCount, recordFingerprint, structuralKey, survivesJson, STORE_SCHEMA, MAX_QUARANTINE } from './localHistory.js'
import { createAutosave } from './autosave.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
const MON = '10/05/2026', TUE = '10/06/2026'
const MON_ROWS = [r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: `${MON} 10:00:00`, st: `${MON} 10:05:00` })]
const TUE_ROWS = [r({ buy: '200', sell: '201', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: `${TUE} 10:00:00`, st: `${TUE} 10:03:00` })]
const day1 = toCsv(MON_ROWS)
const day2 = toCsv([...MON_ROWS, ...TUE_ROWS]) // overlapping export: Monday again + Tuesday
const conflicting = toCsv([r({ buy: '100', sell: '101', bp: '5000.00', sp: '5003.00', pnl: '$150.00', bt: `${MON} 10:00:00`, st: `${MON} 10:05:00` })])

const imp = (s, text, name = 'day.csv', opts = {}) => importText(s, text, { fileName: name, ...opts }).state
// one user's scoped database (storageScope.js) — the tests below exercise a single partition
const DB = 'tcrl-preview'
const T0 = Date.parse('2026-10-15T21:00:00.000Z')
const clock = () => { let t = T0; return () => new Date((t += 1000)) }
let chanN = 0
const chans = () => { const name = 'test-' + (++chanN); return () => new BroadcastChannel(name) }
const flush = () => new Promise((res) => setTimeout(res, 20))
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await flush() }

function controller(idb, extra = {}) {
  return createAutosave({ idb, dbName: DB, channel: null, commit: 'test', now: clock(), ...extra })
}
async function rawRecord(idb, key = 'current') {
  const o = await openLocalHistory(idb, DB)
  const rec = await new Promise((res) => { const g = o.db.transaction(['history']).objectStore('history').get(key); g.onsuccess = () => res(g.result) })
  o.db.close()
  return rec
}
async function putRaw(idb, rec) {
  const o = await openLocalHistory(idb, DB)
  await new Promise((res) => { const tx = o.db.transaction(['history'], 'readwrite'); tx.objectStore('history').put(rec); tx.oncomplete = res })
  o.db.close()
}
const withIdea = (s) => {
  const lab = deriveLab(s)
  const t = lab.trips[0]
  const c = confirmIdea(s.decisions, [t.tripKey], lab.tripsByKey)
  expect(c.error).toBeFalsy()
  const n = annotateTrip(c.decisions, t.tripKey, { plannedStop: '4999.00' })
  expect(n.error).toBeFalsy()
  return setDecisions(s, n.decisions)
}
const sameHistory = (a, b) => canonical(prepareArchive(a, { archiveId: 'th-' + '0'.repeat(32), revision: 1, savedAt: '2026-01-01T00:00:00.000Z' }).archive.payload) ===
  canonical(prepareArchive(b, { archiveId: 'th-' + '0'.repeat(32), revision: 1, savedAt: '2026-01-01T00:00:00.000Z' }).archive.payload)

describe('device copy: open, write, load', () => {
  it('storage unavailable -> phase "unavailable" synchronously, nothing attempted', async () => {
    const a = createAutosave({ idb: undefined, channel: null })
    expect(a.state.phase).toBe('unavailable')
    expect((await openLocalHistory(undefined, DB)).reason).toBe('unavailable')
    const throwing = { open: () => { throw new Error('SecurityError') } }
    expect((await openLocalHistory(throwing, DB)).reason).toBe('unavailable')
  })

  it('empty device -> empty Lab; first change is saved; reload restores it exactly (archive parity)', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    expect(await a.start()).toEqual({ kind: 'empty' })
    const s1 = withIdea(imp(emptyState(), day1))
    await a.request({ lab: s1, baseline: {} })
    await tick()
    expect(a.state).toMatchObject({ phase: 'ready', save: 'saved', localRevision: 1 })
    a.close()
    const b = controller(idb)
    const back = await b.start()
    expect(back.kind).toBe('ok')
    expect(sameHistory(back.restored.state, s1)).toBe(true)
    expect(deriveLab(back.restored.state).trips).toEqual(deriveLab(s1).trips)
    expect(back.restored.state.decisions).toEqual(s1.decisions)
    b.close()
  })

  it('full journey: import -> save -> reload -> overlapping CSV -> save -> reload keeps history and annotations', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    let s = withIdea(imp(emptyState(), day1, 'mon.csv'))
    a.request({ lab: s, baseline: {} }); await tick()
    a.close()
    const b = controller(idb)
    const r1 = await b.start()
    s = imp(r1.restored.state, day2, 'tue.csv')
    s = setDayFee(s, '2026-10-06', 412)
    b.markCommitted({ lab: r1.restored.state, baseline: r1.restored.reviewBaseline })
    b.request({ lab: s, baseline: r1.restored.reviewBaseline }); await tick()
    expect(b.state.save).toBe('saved')
    b.close()
    const c = controller(idb)
    const r2 = await c.start()
    const lab = deriveLab(r2.restored.state)
    expect(lab.trips.length).toBe(2) // Monday counted once
    expect(Object.keys(r2.restored.state.lots).length).toBe(2)
    expect(r2.restored.state.lotImports[Object.keys(r2.restored.state.lots).sort()[0]].length).toBe(2) // seen in both files
    expect(r2.restored.state.decisions).toEqual(s.decisions)
    expect(r2.restored.state.external.dayFeesCents).toEqual({ '2026-10-06': 412 })
    expect(r2.restored.state.imports.map((i) => i.fileName)).toEqual(['mon.csv', 'tue.csv'])
    c.close()
  })

  it('duplicate daily CSV is a no-op; a conflicting CSV is saved WITH its conflict (not as reconciled)', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    let s = imp(emptyState(), day1, 'mon.csv')
    const dup = imp(s, day1, 'mon-again.csv')
    expect(dup).toBe(s) // identical file: nothing changed, nothing to save
    s = imp(s, conflicting, 'mon-edited.csv')
    expect(s.conflicts.length).toBe(1)
    a.request({ lab: s, baseline: {} }); await tick()
    a.close()
    const b = controller(idb)
    const back = await b.start()
    expect(back.restored.state.conflicts.length).toBe(1)
    expect(back.restored.manifest.reconciled).toBe(false)
    expect(deriveLab(back.restored.state).recon.ok).toBe(false) // totals stay withheld after reload
    b.close()
  })
})

describe('clear', () => {
  it('a confirmed Clear saves the empty history; the cleared copy stays as the previous version', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const s1 = withIdea(imp(emptyState(), day1))
    a.request({ lab: s1, baseline: {} }); await tick()
    a.request({ lab: emptyState(), baseline: {} }); await tick()
    expect(a.state.save).toBe('saved')
    a.close()
    const back = await controller(idb).start()
    expect(back.restored.state.imports).toEqual([])
    const prev = await rawRecord(idb, 'previous')
    expect(checkRecord(prev).kind).toBe('ok')
    expect(sameHistory(checkRecord(prev).restored.state, s1)).toBe(true)
  })
})

describe('serialised writes and the latest change', () => {
  it('rapid consecutive edits: writes never overlap and the LAST change is what survives', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    let s = imp(emptyState(), day1)
    const spy = vi.fn()
    a.subscribe((st) => spy(st.save))
    const states = []
    for (let i = 0; i < 25; i++) { s = setDayFee(s, '2026-10-05', 100 + i); states.push(s); a.request({ lab: s, baseline: {} }) }
    await tick(10)
    expect(a.state.save).toBe('saved')
    expect(a.state.localRevision).toBeLessThanOrEqual(3) // collapsed: first write + one follow-up of the latest
    a.close()
    const b = controller(idb)
    const back = await b.start()
    expect(back.restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 124 })
    b.close()
  })

  it('the save work runs AFTER the change can paint (never inside it), and edits made meanwhile coalesce into ONE write', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const first = imp(emptyState(), day1)
    const second = setDayFee(first, '2026-10-05', 777)
    const p = a.request({ lab: first, baseline: {} })
    a.request({ lab: second, baseline: {} }) // made before the deferred save started
    expect(a.state.localRevision).toBe(0) // nothing built or written synchronously
    expect(a.state.save).toBe('saving') // the second edit joins the deferred save (no "unsaved" flicker)
    await p; await tick()
    expect(a.state).toMatchObject({ save: 'saved', localRevision: 1 }) // one write, of the latest snapshot
    a.close()
    const b = controller(idb)
    const back = await b.start()
    expect(back.restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 777 })
    b.close()
  })

  it('a hidden page saves without waiting for a paint; going back to the saved state never lets an older change win', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const A = imp(emptyState(), day1)
    await a.request({ lab: A, baseline: {} }); await tick()
    expect(a.state.localRevision).toBe(1)
    const B = setDayFee(A, '2026-10-05', 5)
    const p = a.request({ lab: B, baseline: {} })
    a.request({ lab: A, baseline: {} }) // back to the committed state before the deferred save started
    await p; await tick()
    a.close()
    const b = controller(idb)
    const back = await b.start()
    expect(back.restored.state.external.dayFeesCents || {}).toEqual({}) // A survives, not the older pending B
    b.close()
    const vis = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState') || Object.getOwnPropertyDescriptor(document, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try {
      const idb2 = new IDBFactory()
      const c = controller(idb2)
      await c.start()
      const w = c.request({ lab: A, baseline: {} })
      await Promise.race([w, new Promise((r) => setTimeout(r, 60))]) // well under the 100 ms paint fallback
      expect(c.state.localRevision).toBe(1)
      c.close()
    } finally { if (vis) Object.defineProperty(document, 'visibilityState', vis); else delete document.visibilityState }
  })

  it('a status set while the save waits for the paint (e.g. loading the latest copy) is never overwritten by the older one', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const A = imp(emptyState(), day1)
    await a.request({ lab: A, baseline: {} }); await tick()
    await a.request({ lab: { not: 'a lab state' }, baseline: {} }); await tick() // a save that fails verification
    expect(a.state.save).toBe('failed')
    const p = a.request({ lab: setDayFee(A, '2026-10-05', 9), baseline: {} }) // deferred save waiting for the paint
    const loaded = a.loadLatest() // empties the queue and sets its own status meanwhile ('saved', the device copy)
    await p; await loaded; await tick()
    expect(a.state.save).toBe('saved') // what loadLatest set — never reverted to the older 'failed'
    expect(a.state.error).toBeNull()
    a.close()
  })

  it('"Saved" is reported only after the transaction completes', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const seen = []
    a.subscribe((st) => seen.push(st.save))
    const p = a.request({ lab: imp(emptyState(), day1), baseline: {} })
    expect(a.state.save).toBe('saving') // synchronously, before the transaction
    await p; await tick()
    expect(seen.filter((x, i) => x !== seen[i - 1])).toEqual(['saving', 'saved']) // (later state changes, e.g. the persist() answer, repeat 'saved')
    a.close()
  })
})

describe('failures never erase the committed history', () => {
  async function seeded() {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const s1 = withIdea(imp(emptyState(), day1))
    a.request({ lab: s1, baseline: {} }); await tick()
    return { idb, a, s1 }
  }

  it('interrupted save / reload during a pending write (transaction aborted before commit) keeps the previous copy', async () => {
    const { idb, a, s1 } = await seeded()
    const s2 = imp(s1, day2)
    const o = await openLocalHistory(idb, DB)
    const before = await rawRecord(idb)
    const res = await writeLocal(o.db, { expectedRevision: 1, archiveText: prepareArchive(s2, { archiveId: before.archiveId, revision: 2, savedAt: '2026-10-15T22:00:00.000Z' }, {}).text, archiveId: before.archiveId, archiveRevision: 2, payloadSha256: 'x', savedAt: 'now' }, { _onTx: (tx) => tx.abort() })
    expect(res).toMatchObject({ ok: false, reason: 'failed' })
    o.db.close()
    expect(await rawRecord(idb)).toEqual(before)
    a.close()
  })

  it('quota exceeded: refused with the reason, nothing changed', async () => {
    const { idb, a } = await seeded()
    const cur = await rawRecord(idb)
    const quotaTx = (tx) => { Object.defineProperty(tx, 'error', { value: { name: 'QuotaExceededError' }, configurable: true }); tx.abort() }
    const o = await openLocalHistory(idb, DB)
    const res = await writeLocal(o.db, { expectedRevision: cur.localRevision, archiveText: cur.archiveText, archiveId: cur.archiveId, archiveRevision: 9, payloadSha256: cur.payloadSha256, savedAt: 'q' }, { _onTx: quotaTx })
    expect(res).toMatchObject({ ok: false, reason: 'quota' })
    expect(res.message).toMatch(/storage is full — nothing was changed/)
    o.db.close()
    expect(await rawRecord(idb)).toEqual(cur)
    a.close()
  })

  it('invalid data is never written as valid: "Save failed", the copy intact, and the next valid change saves', async () => {
    const { idb, a, s1 } = await seeded()
    const before = await rawRecord(idb)
    // an import without its header line cannot be archived (archive.js refuses it) -> nothing is written
    const broken = { ...s1, imports: s1.imports.map((i) => ({ ...i, header: null })) }
    await a.request({ lab: broken, baseline: {} })
    expect(a.state.save).toBe('failed')
    expect(a.state.error).toMatch(/no header line/)
    expect(await rawRecord(idb)).toEqual(before)
    await a.request({ lab: setDayFee(s1, '2026-10-05', 5), baseline: {} })
    await tick()
    expect(a.state.save).toBe('saved')
    expect((await rawRecord(idb)).localRevision).toBe(before.localRevision + 1)
    a.close()
  })

  it('transaction failure (connection closed under it) reports failure and changes nothing', async () => {
    const { idb, a } = await seeded()
    const o = await openLocalHistory(idb, DB)
    o.db.close()
    const res = await writeLocal(o.db, { expectedRevision: 1, archiveText: 'x', archiveId: 'a', archiveRevision: 1, payloadSha256: 'p', savedAt: 's' })
    expect(res).toMatchObject({ ok: false, reason: 'failed' })
    expect((await rawRecord(idb)).localRevision).toBe(1)
    a.close()
  })

  it('bounded: a history above 50 MB is refused before any transaction', async () => {
    const res = await writeLocal({ transaction: () => { throw new Error('must not open') } }, { expectedRevision: 0, archiveText: 'x'.repeat(50_000_001) })
    expect(res.reason).toBe('too-large')
  })
})

describe('corrupt or incompatible device copy: kept untouched, explained, recoverable', () => {
  it('a corrupt record is reported, never overwritten by autosave, and set aside only on explicit choice', async () => {
    const idb = new IDBFactory()
    const bad = { id: 'current', storeSchema: STORE_SCHEMA, localRevision: 4, archiveText: '{"kind":"trading-cockpit/trading-history-archive"', archiveId: 'th-x', payloadSha256: 'p', savedAt: 's' }
    await putRaw(idb, bad)
    const a = controller(idb)
    const st = await a.start()
    expect(st.kind).toBe('corrupt')
    expect(st.message).toMatch(/not complete JSON/)
    const s = imp(emptyState(), day1)
    a.request({ lab: s, baseline: {} }); await tick()
    expect(await rawRecord(idb)).toEqual(bad) // autosave did not touch it
    const res = await a.saveOverUnreadable({ lab: s, baseline: {} })
    expect(res.ok).toBe(true)
    expect(a.state).toMatchObject({ phase: 'ready', save: 'saved' })
    const o = await openLocalHistory(idb, DB)
    expect(await quarantineCount(o.db)).toBe(1) // the unreadable copy is kept aside, not deleted
    const q = await new Promise((r2) => { const g = o.db.transaction(['quarantine']).objectStore('quarantine').getAll(); g.onsuccess = () => r2(g.result) })
    expect(q[0].record).toEqual(bad)
    o.db.close()
    a.close()
  })

  it('tampered payload (checksum mismatch) is corrupt; a payload/record mismatch is corrupt', async () => {
    const s = imp(emptyState(), day1)
    const { text, archive } = prepareArchive(s, { archiveId: 'th-' + 'b'.repeat(32), revision: 1, savedAt: '2026-10-15T00:00:00.000Z' }, {})
    const good = { id: 'current', storeSchema: 1, localRevision: 1, archiveText: text, archiveId: archive.archiveId, payloadSha256: archive.manifest.payloadSha256 }
    expect(checkRecord(good).kind).toBe('ok')
    expect(checkRecord({ ...good, archiveText: text.replace('5002.00', '5009.00') }).kind).toBe('corrupt')
    expect(checkRecord({ ...good, payloadSha256: 'f'.repeat(64) }).kind).toBe('corrupt')
    expect(checkRecord(null).kind).toBe('corrupt')
    expect(checkRecord({ ...good, localRevision: 0 }).kind).toBe('corrupt')
  })

  it('unsupported versions: a newer record format, a newer archive version, and a newer database are "incompatible"', async () => {
    const s = imp(emptyState(), day1)
    const { text, archive } = prepareArchive(s, { archiveId: 'th-' + 'c'.repeat(32), revision: 1, savedAt: '2026-10-15T00:00:00.000Z' }, {})
    expect(checkRecord({ storeSchema: 2, localRevision: 1, archiveText: text }).kind).toBe('incompatible')
    const v2 = JSON.parse(text); v2.schemaVersion = 5 // this build reads 1, 2, 3 and 4
    expect(checkRecord({ storeSchema: 1, localRevision: 1, archiveText: JSON.stringify(v2), archiveId: archive.archiveId, payloadSha256: archive.manifest.payloadSha256 }).kind).toBe('incompatible')
    // a database already upgraded by a newer app version
    const idb = new IDBFactory()
    await new Promise((res) => { const q = idb.open(DB, 5); q.onupgradeneeded = () => q.result.createObjectStore('history', { keyPath: 'id' }); q.onsuccess = () => { q.result.close(); res() } })
    const a = controller(idb)
    const st = await a.start()
    expect(st.kind).toBe('incompatible')
    expect(st.message).toMatch(/newer version/)
    a.close()
  })

  it('the quarantine is bounded: when full, nothing is replaced', async () => {
    const idb = new IDBFactory()
    const s = imp(emptyState(), day1)
    for (let i = 0; i <= MAX_QUARANTINE; i++) {
      await putRaw(idb, { id: 'current', storeSchema: 1, localRevision: 1, archiveText: 'broken ' + i })
      const a = controller(idb)
      await a.start()
      const res = await a.saveOverUnreadable({ lab: s, baseline: {} })
      if (i < MAX_QUARANTINE) expect(res.ok).toBe(true)
      else { expect(res.reason).toBe('quarantine-full'); expect((await rawRecord(idb)).archiveText).toBe('broken ' + i); expect(a.state.phase).toBe('corrupt') }
      a.close()
    }
  })
})

describe('simultaneous tabs', () => {
  it('a stale tab can never overwrite a newer copy (compare-and-swap -> conflict, fail closed)', async () => {
    const idb = new IDBFactory()
    const a = controller(idb); const b = controller(idb)
    await a.start(); await b.start()
    const sa = imp(emptyState(), day1, 'a.csv')
    a.request({ lab: sa, baseline: {} }); await tick()
    const sb = imp(emptyState(), day2, 'b.csv')
    b.request({ lab: sb, baseline: {} }); await tick()
    expect(b.state.phase).toBe('conflict')
    const rec = await rawRecord(idb)
    expect(rec.localRevision).toBe(1)
    expect(sameHistory((await controller(idb).start()).restored.state, sa)).toBe(true)
    // further edits in the stale tab are not written either
    b.request({ lab: setDayFee(sb, '2026-10-06', 1), baseline: {} }); await tick()
    expect((await rawRecord(idb)).localRevision).toBe(1)
    // leaving the conflict: load the latest (the caller confirms discarding this tab's changes first)
    const latest = await b.loadLatest()
    expect(latest.kind).toBe('ok')
    expect(b.state).toMatchObject({ phase: 'ready', localRevision: 1 })
    a.close(); b.close()
  })

  it('BroadcastChannel: a clean tab is told to load the newer copy; a tab with pending changes stops writing', async () => {
    const idb = new IDBFactory()
    const mk = chans()
    const a = controller(idb, { channel: mk() }); const b = controller(idb, { channel: mk() })
    await a.start(); await b.start()
    const external = vi.fn()
    b.onExternalUpdate(external)
    a.request({ lab: imp(emptyState(), day1), baseline: {} }); await tick()
    expect(external).toHaveBeenCalledWith(1)
    await b.loadLatest()
    expect(b.state.localRevision).toBe(1)
    // b now holds a change that is NOT saved (its write failed), when a commits a newer copy: b must stop writing
    const s1 = imp(emptyState(), day1)
    await b.request({ lab: { ...s1, imports: s1.imports.map((i) => ({ ...i, header: null })) }, baseline: {} })
    expect(b.state.save).toBe('failed')
    a.request({ lab: imp(emptyState(), day2), baseline: {} }); await tick()
    expect(b.state.phase).toBe('conflict')
    expect(external).toHaveBeenCalledTimes(1) // never told to silently load over its unsaved change
    b.request({ lab: setDayFee(s1, '2026-10-05', 9), baseline: {} }); await tick()
    expect((await rawRecord(idb)).localRevision).toBe(2) // b wrote nothing
    a.close(); b.close()
  })
})

describe('privacy', () => {
  it('no network and no console output while saving and restoring', async () => {
    const fetchSpy = vi.fn()
    const orig = globalThis.fetch
    globalThis.fetch = fetchSpy
    const logs = ['log', 'info', 'warn', 'error', 'debug'].map((k) => vi.spyOn(console, k))
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    a.request({ lab: withIdea(imp(emptyState(), day1)), baseline: {} }); await tick()
    a.close()
    await controller(idb).start()
    expect(fetchSpy).not.toHaveBeenCalled()
    for (const l of logs) { expect(l).not.toHaveBeenCalled(); l.mockRestore() }
    globalThis.fetch = orig
  })
})

describe('independent review fixes', () => {
  const BAD = { id: 'current', storeSchema: 1, localRevision: 4, archiveText: '{"kind":"trading-cockpit/trading-hist' }

  it('HIGH-1: two tabs on one corrupt copy — the second "Keep" can never set aside the VALID history the first tab kept', async () => {
    const idb = new IDBFactory()
    await putRaw(idb, BAD)
    const a = controller(idb); const b = controller(idb)
    expect((await a.start()).kind).toBe('corrupt'); expect((await b.start()).kind).toBe('corrupt')
    const sb = imp(emptyState(), day2, 'b.csv')
    expect((await b.saveOverUnreadable({ lab: sb, baseline: {} })).ok).toBe(true)
    const keptByB = await rawRecord(idb)
    const ra = await a.saveOverUnreadable({ lab: imp(emptyState(), day1, 'a.csv'), baseline: {} })
    expect(ra).toMatchObject({ ok: false, reason: 'conflict' })
    expect(a.state.phase).toBe('conflict')
    expect(await rawRecord(idb)).toEqual(keptByB) // B's history untouched
    const o = await openLocalHistory(idb, DB)
    expect(await quarantineCount(o.db)).toBe(1) // only the genuinely unreadable copy was set aside
    o.db.close()
    a.close(); b.close()
  })

  it('HIGH-1: "Keep" is refused when the unreadable copy was replaced by a DIFFERENT unreadable copy', async () => {
    const idb = new IDBFactory()
    await putRaw(idb, BAD)
    const a = controller(idb)
    await a.start()
    await putRaw(idb, { ...BAD, archiveText: 'another broken copy' })
    expect((await a.saveOverUnreadable({ lab: imp(emptyState(), day1), baseline: {} })).reason).toBe('conflict')
    expect((await rawRecord(idb)).archiveText).toBe('another broken copy')
    expect(recordFingerprint(BAD)).not.toBe(recordFingerprint({ ...BAD, archiveText: 'x' }))
    a.close()
  })

  it('MEDIUM-1: a REQUEST-level failure inside the write aborts the whole transaction (never "saved", nothing changed)', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    a.request({ lab: imp(emptyState(), day1), baseline: {} }); await tick()
    const before = await rawRecord(idb)
    const o = await openLocalHistory(idb, DB)
    // a genuine request error: the second add() with the same explicit key fails with ConstraintError
    const clash = (tx) => { const q = tx.objectStore('quarantine'); q.add({ n: 1 }, 7); q.add({ n: 2 }, 7) }
    const s2 = imp(emptyState(), day2)
    const { text, archive } = prepareArchive(s2, { archiveId: before.archiveId, revision: 9, savedAt: '2026-10-15T23:00:00.000Z' }, {})
    const res = await writeLocal(o.db, { expectedRevision: before.localRevision, archiveText: text, archiveId: before.archiveId, archiveRevision: 9, payloadSha256: archive.manifest.payloadSha256, savedAt: 'x' }, { _onTx: clash })
    expect(res).toMatchObject({ ok: false, reason: 'failed' })
    expect(await rawRecord(idb)).toEqual(before)
    expect(await quarantineCount(o.db)).toBe(0)
    o.db.close()
    a.close()
  })

  it('LOW-3: an open that never answers gives up as "unavailable" with an explanation (no endless "Opening…")', async () => {
    const stuck = { open: () => ({}) } // a request whose events never fire (e.g. blocked by another tab's upgrade)
    const r = await openLocalHistory(stuck, 'x', 30)
    expect(r).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(r.message).toMatch(/did not respond/)
    const a = createAutosave({ idb: stuck, dbName: DB, channel: null, openTimeoutMs: 30 })
    expect((await a.start()).kind).toBe('unavailable')
    expect(a.state.phase).toBe('unavailable')
  })

  it('LOW-5: close() waits for the write in flight and the change still waiting', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const s1 = imp(emptyState(), day1)
    a.request({ lab: s1, baseline: {} })
    const s2 = setDayFee(s1, '2026-10-05', 77)
    a.request({ lab: s2, baseline: {} }) // queued behind the first write
    await a.close()
    const back = await controller(idb).start()
    expect(back.restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 77 })
  })

  it('MEDIUM-3: a valid "previous" can be opened when "current" is unreadable; keeping it sets the bad copy aside', async () => {
    const idb = new IDBFactory()
    const a = controller(idb)
    await a.start()
    const s1 = withIdea(imp(emptyState(), day1))
    a.request({ lab: s1, baseline: {} }); await tick()
    a.request({ lab: imp(s1, day2), baseline: {} }); await tick()
    a.close()
    const cur = await rawRecord(idb)
    await putRaw(idb, { ...cur, archiveText: cur.archiveText.slice(0, 100) }) // the latest copy got damaged
    const b = controller(idb)
    expect((await b.start()).kind).toBe('corrupt')
    const prev = await b.loadPrevious()
    expect(prev.kind).toBe('ok')
    expect(sameHistory(prev.restored.state, s1)).toBe(true)
    expect((await b.saveOverUnreadable({ lab: prev.restored.state, baseline: prev.restored.reviewBaseline })).ok).toBe(true)
    expect(sameHistory((await controller(idb).start()).restored.state, s1)).toBe(true)
    b.close()
  })

  it('LOW-2: when the set-aside area is full, Keep is refused with the reason; after a download the trader may remove them', async () => {
    const idb = new IDBFactory()
    const s = imp(emptyState(), day1)
    for (let i = 0; i < MAX_QUARANTINE; i++) {
      await putRaw(idb, { ...BAD, archiveText: 'broken ' + i })
      const c = controller(idb); await c.start(); expect((await c.saveOverUnreadable({ lab: s, baseline: {} })).ok).toBe(true); c.close()
    }
    await putRaw(idb, { ...BAD, archiveText: 'broken last' })
    const a = controller(idb)
    await a.start()
    const r = await a.saveOverUnreadable({ lab: s, baseline: {} })
    expect(r.reason).toBe('quarantine-full')
    expect(a.state).toMatchObject({ phase: 'corrupt', keepRefused: 'quarantine-full' })
    const u = await a.unreadableCopies()
    expect(u.setAside.length).toBe(MAX_QUARANTINE)
    expect(u.current.archiveText).toBe('broken last')
    expect(await a.removeSetAside(u.keys.slice(1))).toBe(false) // not the exact set downloaded: nothing removed
    expect(await a.removeSetAside([...u.keys.slice(1), 999])).toBe(false) // same count, different keys: nothing removed
    expect(await a.removeSetAside(u.keys)).toBe(true)
    expect((await a.saveOverUnreadable({ lab: s, baseline: {} })).ok).toBe(true)
    a.close()
  })
})

describe('re-review fixes', () => {
  it('MEDIUM: a hostile stored value (BigInt, cycle) never throws: startup ends "corrupt", and Keep still works with the check', async () => {
    for (const odd of [{ id: 'current', storeSchema: 9n }, (() => { const o = { id: 'current', storeSchema: 1, localRevision: 2 }; o.self = o; return o })()]) {
      const idb = new IDBFactory()
      await putRaw(idb, odd)
      const a = controller(idb)
      const st = await a.start()
      expect(st.kind).toBe('corrupt')
      expect(a.state.phase).toBe('corrupt')
      expect(recordFingerprint(odd)).toMatch(/^[0-9a-f]{64}$/)
      expect((await a.saveOverUnreadable({ lab: imp(emptyState(), day1), baseline: {} })).ok).toBe(true)
      expect(await a.loadLatest()).toMatchObject({ kind: 'ok' })
      a.close()
    }
  })

  it('MEDIUM: if reading the device copy throws anyway, start() resolves "unavailable" (never stuck on starting)', async () => {
    // a browser object that throws where no IndexedDB call is expected to (assigning a request handler)
    const req = {}
    Object.defineProperty(req, 'onsuccess', { set() { throw new Error('hostile') } })
    const a = createAutosave({ idb: { open: () => req }, dbName: DB, channel: null, openTimeoutMs: 50 })
    const r = await a.start()
    expect(r.kind).toBe('unavailable')
    expect(a.state).toMatchObject({ phase: 'unavailable' })
    expect(a.state.message).toMatch(/could not be read safely|did not respond|could not open/)
  })

  it('LOW: Date / Map / BigInt / cycles get distinct structural keys (no JSON-style collisions)', () => {
    const keys = [{}, { a: new Date(0) }, { a: new Date(1) }, { a: new Map() }, { a: new Map([[1, 2]]) }, { a: 1n }, { a: 1 }, { a: '1' }]
      .map(structuralKey)
    expect(new Set(keys).size).toBe(keys.length)
    const c = {}; c.c = c
    expect(structuralKey(c)).not.toBeNull()
  })

  it('LOW: only copies a JSON download holds exactly are removable', () => {
    expect(survivesJson({ id: 'current', archiveText: 'x', localRevision: 3 })).toBe(true)
    expect(survivesJson({ a: 1n })).toBe(false)
    expect(survivesJson({ a: new Map([[1, 2]]) })).toBe(false)
    expect(survivesJson({ a: new Date(0) })).toBe(false)
    const c = {}; c.c = c
    expect(survivesJson(c)).toBe(false)
  })
})

describe('re-review 2', () => {
  const BAD = { id: 'current', storeSchema: 1, localRevision: 4, archiveText: 'broken' }
  it('a copy set aside by another tab between the download read and the removal is never removed', async () => {
    const idb = new IDBFactory()
    await putRaw(idb, BAD)
    const a = controller(idb); await a.start()
    expect((await a.saveOverUnreadable({ lab: imp(emptyState(), day1), baseline: {} })).ok).toBe(true)
    const u = await a.unreadableCopies() // what the download holds
    expect(u.keys.length).toBe(1)
    expect(u.setAside.length).toBe(u.keys.length)
    // another tab: the copy gets damaged and that tab keeps its own history -> a SECOND copy is set aside
    const cur = await rawRecord(idb)
    await putRaw(idb, { ...cur, archiveText: 'damaged later' })
    const b = controller(idb); await b.start()
    expect((await b.saveOverUnreadable({ lab: imp(emptyState(), day2), baseline: {} })).ok).toBe(true)
    expect(await a.removeSetAside(u.keys)).toBe(false) // the set changed: nothing removed
    const o = await openLocalHistory(idb, DB)
    expect(await quarantineCount(o.db)).toBe(2)
    o.db.close()
    a.close(); b.close()
  })
  it('Keep over a copy that cannot be identified safely is refused with the reason', async () => {
    const idb = new IDBFactory()
    let deep = { leaf: 1 }
    for (let i = 0; i < 300; i++) deep = { d: deep } // deeper than the fingerprint walks (200)
    await putRaw(idb, { id: 'current', storeSchema: 1, localRevision: 1, archiveText: 'x', deep })
    const a = controller(idb)
    expect((await a.start()).kind).toBe('corrupt')
    const r = await a.saveOverUnreadable({ lab: imp(emptyState(), day1), baseline: {} })
    expect(r.reason).toBe('unidentifiable')
    expect(a.state.error).toMatch(/too large or too deeply nested to identify safely.*Save trading history/)
    a.close()
  })
})
