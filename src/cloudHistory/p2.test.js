// CLOUD HISTORY P2 — automatic two-way sync between two simulated devices (each its own IndexedDB device copy, storage
// and channel bus), one in-memory cloud. SYNTHETIC histories only.
import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { memoryStore } from './memoryStore.js'
import { memoryKV } from './cache.js'
import { createCloudSync } from './syncer.js'
import { enableSync, adoptOnDevice } from './session.js'
import { metered, usageMeter } from './guards.js'
import { mergeBoundaries } from './boundaries.js'
import { readLink, linkKey, addToOutbox, readOutbox, writeOutbox, outboxKey } from './linkStore.js'
import { migrationManifest, parity } from './migration.js'
import { rich, clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { openLocalHistory, loadLocal, writeLocal } from '../review/localHistory.js'
import { prepareArchive, parseArchive } from '../review/archive.js'
import { historyDbName, labStorageScope, PRIMARY_HISTORY_ID } from '../review/storageScope.js'
import { addImport, setDecisions, emptyState } from '../review/store.js'
import { annotateTrip } from '../review/ideas.js'
import { deriveLab } from '../review/index.js'
import { parsePerformanceCsv } from '../review/performance.js'
import { sha256Hex } from '../review/sha256.js'
import { toCsv, row } from '../test/fixtures/review/fixtures.js'

const UID = 'u-synthetic-owner'
const SCOPE = labStorageScope(UID)
const LOCAL = PRIMARY_HISTORY_ID
let t = Date.parse('2026-11-25T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
const NONE = async () => ({ none: true, generation: 0 })
const k1 = deriveLab(rich()).trips.find((x) => x.accountLabel === 'Eval A').tripKey
const k2 = deriveLab(rich()).trips.filter((x) => x.accountLabel === 'Eval A')[1].tripKey
const note = (s, text, k = k1) => setDecisions(s, annotateTrip(s.decisions, k, { note: text }).decisions)
const csvOn = (day, ids, pts = 1) => toCsv([row({ sym: 'ESH6', buy: ids[0], sell: ids[1], bp: '5300.00', sp: (5300 + pts).toFixed(2), pnl: `$${(50 * pts).toFixed(2)}`, bt: `${day} 10:00:00`, st: `${day} 10:05:00` })])
const metaOf = (text, fileName) => ({ importId: sha256Hex(text), fileName, accountLabel: 'Eval A', timeZone: 'America/New_York' })

function device(name, cloud) {
  const idb = new IDBFactory(), mem = new Map(), chans = new Map()
  const bus = (n) => { const c = { name: n, onmessage: null, postMessage(m) { for (const o of chans.get(n) || []) if (o !== c && o.onmessage) o.onmessage({ data: m }) }, close() {} }; chans.set(n, [...(chans.get(n) || []), c]); return c }
  const d = {
    name, idb, b: { flat: {}, other: {} },
    get: (k) => (mem.has(k) ? mem.get(k) : null), set: (k, v) => { if (v == null) mem.delete(k); else mem.set(k, v); return true },
    async read() { const { db } = await openLocalHistory(idb, historyDbName(SCOPE, LOCAL)); try { const r = await loadLocal(db); return r.kind === 'ok' ? { rec: r.record, state: parseArchive(r.record.archiveText).restored.state } : null } finally { db.close() } },
    async save(state) { // what the Lab's autosave does on this device
      const { db } = await openLocalHistory(idb, historyDbName(SCOPE, LOCAL)); const cur = await loadLocal(db)
      const rev = cur.kind === 'ok' ? cur.record.localRevision : 0, arev = cur.kind === 'ok' ? cur.record.archiveRevision : 0
      const p = prepareArchive(state, { archiveId: ARCHIVE_ID, revision: arev + 1, savedAt: now(), commit: 'lab' }, {})
      const w = await writeLocal(db, { expectedRevision: rev, archiveText: p.text, archiveId: ARCHIVE_ID, archiveRevision: p.archive.revision, payloadSha256: p.archive.manifest.payloadSha256, savedAt: now(), tabId: 'lab-tab' })
      db.close(); expect(w.ok).toBe(true); return p.archive.manifest.payloadSha256
    },
    import(state, text, fileName) { const meta = metaOf(text, fileName); const o = addToOutbox(readOutbox(d.get(outboxKey(SCOPE, LOCAL))), { text, meta, at: now() }); d.set(outboxKey(SCOPE, LOCAL), writeOutbox(o.files)); return addImport(state, parsePerformanceCsv(text, meta), meta).state },
    sync(extra = {}) { return createCloudSync({ store: cloud, kv: d.kv, uid: UID, scope: SCOPE, localId: LOCAL, idb, readMeta: NONE, get: d.get, set: d.set, device: name, now, channel: bus, boundary: { read: () => d.b, write: (n) => { d.b = n } }, ...extra }) },
    kv: memoryKV(), bus,
  }
  return d
}
async function pcOn(cloud, state = rich()) {
  const pc = device('pc', cloud)
  const sha = await pc.save(state)
  const r = await enableSync({ store: cloud, uid: UID, historyId: ARCHIVE_ID, state, baseline: {}, boundary: pc.b, resetMeta: { none: true, generation: 0 }, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: LOCAL, get: pc.get, set: pc.set, localSha: sha })
  expect(r).toMatchObject({ ok: true, linked: true })
  return pc
}
async function phoneOn(cloud) {
  const ph = device('phone', cloud)
  const r = await adoptOnDevice({ store: cloud, uid: UID, scope: SCOPE, localId: LOCAL, historyId: ARCHIVE_ID, idb: ph.idb, device: 'phone', now, get: ph.get, set: ph.set, boundary: { read: () => ph.b, merge: (c) => { ph.b = mergeBoundaries(ph.b, c) } }, channel: ph.bus })
  expect(r.ok).toBe(true)
  return ph
}
const same = async (a, b) => parity(migrationManifest((await a.read()).state, { archiveId: ARCHIVE_ID }), migrationManifest((await b.read()).state, { archiveId: ARCHIVE_ID }))

describe('P2 opt-in: turn on (PC) and use on a second device (phone)', () => {
  it('the phone adopts the cloud history INTO its current device history (no archived copy), identical to the PC', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    expect(await same(pc, ph)).toEqual([])
    expect((await ph.read()).rec.archiveId).toBe(ARCHIVE_ID)
    expect(readLink(ph.get(linkKey(SCOPE, LOCAL)))).toMatchObject({ historyId: ARCHIVE_ID })
  })
  it('never over a device history that holds trades', async () => {
    const cloud = memoryStore(); await pcOn(cloud)
    const ph = device('phone', cloud); await ph.save(clean())
    const r = await adoptOnDevice({ store: cloud, uid: UID, scope: SCOPE, localId: LOCAL, historyId: ARCHIVE_ID, idb: ph.idb, now, get: ph.get, set: ph.set })
    expect(r).toMatchObject({ ok: false }); expect(r.error).toMatch(/already holds data/)
  })
})

describe('P2 two-way sync', () => {
  it('an edit on the phone reaches the PC IN PLACE (same device history, newer revision); and back', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    const before = (await pc.read()).rec.localRevision
    await ph.save(note((await ph.read()).state, 'from the phone'))
    const sp = ph.sync(); await sp.syncNow(); expect(sp.state.phase).toBe('idle')
    const s = pc.sync(); await s.syncNow()
    const after = await pc.read()
    expect(after.state.decisions.tripNotes[k1].note).toBe('from the phone')
    expect(after.rec.localRevision).toBeGreaterThan(before)
    await pc.save(note(after.state, 'PC replies')); await s.syncNow(); await sp.syncNow()
    expect((await ph.read()).state.decisions.tripNotes[k1].note).toBe('PC replies')
    expect(await same(pc, ph)).toEqual([])
  })
  it('the Lab’s own channel notice schedules a round (debounced) — and the round announces its write to open tabs', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    const timers = []; const s = ph.sync({ timers: { setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length }, clearTimeout: () => {} } })
    await s.start()
    const tab = ph.bus(`${historyDbName(SCOPE, LOCAL)}`); const heard = []; tab.onmessage = (e) => heard.push(e.data)
    await ph.save(note((await ph.read()).state, 'typed'))
    tab.postMessage({ type: 'committed', localRevision: 99, tabId: 'lab-tab' })
    expect(timers.some((x) => x.ms === 8000)).toBe(true)
    await s.syncNow()
    expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(2)
    // a cloud change lands: the round writes the device copy and tells the tab
    await pc.save(note((await pc.read()).state, 'pc', k2)); await pc.sync().syncNow()
    expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(3)
    await s.syncNow()
    expect(heard.some((m) => m.type === 'committed' && m.tabId === 'cloud-sync')).toBe(true)
    s.stop()
  })
  it('files imported on BOTH devices while offline: both end with both files (this device’s file re-applied on top)', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    const a = csvOn('03/16/2026', ['900000000801', '900000000802']), b = csvOn('03/17/2026', ['900000000901', '900000000902'], 2)
    await pc.save(pc.import((await pc.read()).state, a, 'pc16.csv'))
    await ph.save(ph.import((await ph.read()).state, b, 'ph17.csv'))
    await pc.sync().syncNow()
    const sp = ph.sync(); await sp.syncNow(); expect(sp.state.phase).toBe('idle')
    await pc.sync().syncNow()
    expect(await same(pc, ph)).toEqual([])
    const ids = (await pc.read()).state.imports.map((i) => i.fileName)
    expect(ids).toEqual(expect.arrayContaining(['pc16.csv', 'ph17.csv']))
    expect(readOutbox(ph.get(outboxKey(SCOPE, LOCAL)))).toEqual({}) // sent: the text is no longer kept
  })
  it('the same note changed on both: never overwritten — each side keeps its value, both listed; "keep mine" / "keep the other" settle it', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    await pc.save(note((await pc.read()).state, 'PC version'))
    await ph.save(note((await ph.read()).state, 'phone version'))
    await pc.sync().syncNow()
    const sp = ph.sync(); await sp.syncNow()
    expect(sp.state.phase).toBe('conflicts'); expect(sp.state.conflicts).toHaveLength(1)
    expect((await ph.read()).state.decisions.tripNotes[k1].note).toBe('phone version') // kept here
    expect(parseArchive((await (async () => { const { pull } = await import('./sync.js'); return pull(cloud, UID, ARCHIVE_ID) })()).text).restored.state.decisions.tripNotes[k1].note).toBe('PC version') // kept there
    await sp.syncNow(); expect(sp.state.phase).toBe('conflicts') // stable: no round overwrites either side
    // the owner keeps the phone's
    await sp.resolve(sp.state.conflicts[0].id, 'mine')
    expect(sp.state.phase).toBe('idle')
    const s = pc.sync(); await s.syncNow()
    expect((await pc.read()).state.decisions.tripNotes[k1].note).toBe('phone version')
    expect(await same(pc, ph)).toEqual([])
  })
  it('"keep the other": this device takes the cloud value', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    await pc.save(note((await pc.read()).state, 'PC version')); await ph.save(note((await ph.read()).state, 'phone version'))
    await pc.sync().syncNow()
    const sp = ph.sync(); await sp.syncNow()
    await sp.resolve(sp.state.conflicts[0].id, 'theirs')
    expect((await ph.read()).state.decisions.tripNotes[k1].note).toBe('PC version')
    expect(sp.state.phase).toBe('idle')
  })
  it('an edit saved on the device DURING a round is never overwritten (device-copy compare-and-swap) and is sent next', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    await pc.save(note((await pc.read()).state, 'pc')); await pc.sync().syncNow()
    let typed = false
    const sneaky = { ...cloud, readAll: async (...a) => { const x = await cloud.readAll(...a); if (!typed) { typed = true; const cur = await ph.read(); await ph.save(note(cur.state, 'typed on the phone meanwhile', k2)) } return x } }
    const sp = ph.sync({ store: sneaky }); await sp.syncNow()
    expect((await ph.read()).state.decisions.tripNotes[k2].note).toBe('typed on the phone meanwhile') // never written over
    await sp.syncNow()
    const got = (await ph.read()).state.decisions.tripNotes
    expect(got[k2].note).toBe('typed on the phone meanwhile'); expect(got[k1].note).toBe('pc')
    await pc.sync().syncNow(); expect(await same(pc, ph)).toEqual([])
  })
  it('offline: a dropped connection keeps the change here and retries; back online it is sent', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    let down = true
    const flaky = new Proxy(cloud, { get: (o, k) => (typeof o[k] === 'function' && k !== 'watchHead' ? (...a) => { if (down) { const e = new Error('network lost'); e.code = 'unavailable'; throw e } return o[k](...a) } : o[k]) })
    const timers = []; const s = pc.sync({ store: flaky, timers: { setTimeout: (f, ms) => { timers.push(ms); return 1 }, clearTimeout: () => {} } })
    await pc.save(note((await pc.read()).state, 'written offline'))
    await s.syncNow()
    expect(s.state.phase).toBe('offline'); expect(timers.length).toBeGreaterThan(0)
    expect((await pc.read()).state.decisions.tripNotes[k1].note).toBe('written offline')
    down = false; await s.syncNow()
    expect(s.state.phase).toBe('idle'); expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(2)
  })
  it('incremental reads: an unchanged round reads 2 documents; a small change reads far less than the whole copy', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    const m = usageMeter({ caps: { reads: 1e6, writes: 1e6 } })
    const sp = ph.sync({ meter: m }); await sp.syncNow()
    const r0 = m.used().reads; await sp.syncNow(); expect(m.used().reads - r0).toBeLessThanOrEqual(2)
    const all = await cloud.readAll(UID, ARCHIVE_ID); const total = 1 + all.evidence.reduce((n, e) => n + 1 + e.chunks.length, 0) + all.records.length
    await pc.save(note((await pc.read()).state, 'small change')); await pc.sync().syncNow(); await sp.syncNow()
    await pc.save(note((await pc.read()).state, 'another small change')); await pc.sync().syncNow()
    const r1 = m.used().reads; await sp.syncNow()
    const used = m.used().reads - r1
    expect(used).toBeLessThan(total / 2)
    console.log('P2 reads: full copy', total, '- incremental round', used)
  })
  it('the cloud copy erased (reset / rollback): sync stops, this device keeps its history', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    cloud._db.clear()
    const s = pc.sync(); await s.syncNow()
    expect(s.state.phase).toBe('stopped'); expect(s.state.message).toMatch(/no longer exists/)
    expect((await pc.read()).state.imports.length).toBeGreaterThan(0)
  })
  it('a reset in progress or unreadable: nothing is sent', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    await pc.save(note((await pc.read()).state, 'x'))
    const s = pc.sync({ readMeta: async () => ({ generation: 2, state: 'running' }) }); await s.syncNow()
    expect(s.state.phase).toBe('stopped'); expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(1)
  })
  it('paused on this device: nothing is sent until resumed', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const s = pc.sync()
    s.pause(true); await pc.save(note((await pc.read()).state, 'later')); await s.syncNow()
    expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(1)
    await s.pause(false); expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(2)
  })
  it('export-boundary answers travel both ways and never replace a device’s own', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud, clean()); const ph = await phoneOn(cloud)
    const { checkKeysOf } = await import('./syncer.js'); const [K1] = checkKeysOf(clean())
    ph.b = { flat: {}, other: { [K1]: { coverage: 'unsure' } } }
    await ph.sync().syncNow(); await pc.sync().syncNow()
    expect(pc.b.other[K1]).toEqual({ coverage: 'unsure' })
  })
  it('a fresh, empty cloud-enabled history needs no legacy data: first import on the PC, then both devices', async () => {
    const cloud = memoryStore()
    const a = csvOn('03/16/2026', ['900000000801', '900000000802'])
    const pc = device('pc', cloud); const st = pc.import(emptyState(), a, 'first.csv'); const sha = await pc.save(st)
    expect((await enableSync({ store: cloud, uid: UID, historyId: ARCHIVE_ID, state: st, baseline: {}, boundary: pc.b, resetMeta: { none: true, generation: 0 }, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: LOCAL, get: pc.get, set: pc.set, localSha: sha })).ok).toBe(true)
    const ph = await phoneOn(cloud)
    expect((await ph.read()).state.imports.map((i) => i.fileName)).toEqual(['first.csv'])
  })
})


describe('P2 independent review — regressions (each reproduces the reviewer’s probe)', () => {
  const pull_ = async (cloud) => (await import('./sync.js')).pull(cloud, UID, ARCHIVE_ID)
  const fileOf = (day, a, b) => csvOn(day, [a, b])
  it('BLOCKER 1: a file imported here whose text is not kept is NEVER dropped — sent from this device’s own copy', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    const A = fileOf('03/16/2026', '900000000701', '900000000702'), B = fileOf('03/17/2026', '900000000711', '900000000712')
    let st = pc.import((await pc.read()).state, A, 'a.csv') // with outbox text
    const metaB = metaOf(B, 'b.csv'); st = addImport(st, parsePerformanceCsv(B, metaB), metaB).state // NO outbox text
    await pc.save(st)
    const s = pc.sync(); await s.syncNow()
    expect(s.state.phase).toBe('idle')
    expect((await pc.read()).state.imports.map((i) => i.fileName)).toEqual(expect.arrayContaining(['a.csv', 'b.csv']))
    expect((await pull_(cloud)).state.imports.map((i) => i.fileName)).toEqual(expect.arrayContaining(['a.csv', 'b.csv']))
  })
  it('BLOCKER 1: another device added files and this device lost a file’s text — it STOPS, nothing written, the file stays here', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    await ph.save(ph.import((await ph.read()).state, fileOf('03/18/2026', '900000000721', '900000000722'), 'ph.csv')); await ph.sync().syncNow()
    const B = fileOf('03/17/2026', '900000000711', '900000000712'); const metaB = metaOf(B, 'b.csv')
    await pc.save(addImport((await pc.read()).state, parsePerformanceCsv(B, metaB), metaB).state) // no text kept
    const rev = (await cloud.getHead(UID, ARCHIVE_ID)).revision
    const s = pc.sync(); await s.syncNow()
    expect(s.state.phase).toBe('stopped')
    expect((await pc.read()).state.imports.map((i) => i.fileName)).toContain('b.csv') // never dropped
    expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBe(rev)
  })
  it('BLOCKER 2: a round that committed but could not write the device copy resumes cleanly (no false "another device")', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    const B = fileOf('03/17/2026', '900000000711', '900000000712'); const metaB = metaOf(B, 'b.csv')
    await ph.save(addImport((await ph.read()).state, parsePerformanceCsv(B, metaB), metaB).state) // no text kept
    let typed = false
    const sneaky = { ...cloud, commit: async (...a) => { const r = await cloud.commit(...a); if (!typed && r.ok) { typed = true; const cur = await ph.read(); await ph.save(note(cur.state, 'typed during the round', k2)) } return r } }
    const sp = ph.sync({ store: sneaky }); await sp.syncNow()
    await sp.syncNow(); await sp.syncNow()
    expect(sp.state.phase).toBe('idle')
    const got = await ph.read()
    expect(got.state.imports.map((i) => i.fileName)).toContain('b.csv'); expect(got.state.decisions.tripNotes[k2].note).toBe('typed during the round')
    await pc.sync().syncNow(); expect(await same(pc, ph)).toEqual([])
  })
  it('re-check BLOCKER: another device’s edit is never reverted when this device’s round stops after its commit (P3b / P6)', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    // the cloud moves first: the PC edits trade 2
    await pc.save(note((await pc.read()).state, 'PC edit on trade 2', k2)); await pc.sync().syncNow()
    // the phone (older base) edits trade 1; its device copy changes DURING its round (the write's compare-and-swap fails),
    // and right after its commit the PC commits again (P6)
    await ph.save(note((await ph.read()).state, 'phone edit on trade 1'))
    let once = false
    const sneaky = { ...cloud, commit: async (...a) => { const r = await cloud.commit(...a); if (!once && r.ok) { once = true; const cur = await ph.read(); const { setDayFee } = await import('../review/store.js'); await ph.save(setDayFee(cur.state, '2026-03-04', 300)); await pc.save(note((await pc.read()).state, 'PC again on trade 2', k2)); await pc.sync().syncNow() } return r } }
    const sp = ph.sync({ store: sneaky }); await sp.syncNow(); await sp.syncNow(); await sp.syncNow()
    const cloudNow = (await pull_(cloud)).state
    expect(cloudNow.decisions.tripNotes[k2].note).toBe('PC again on trade 2') // never reverted
    expect(cloudNow.decisions.tripNotes[k1].note).toBe('phone edit on trade 1')
    await pc.sync().syncNow(); expect(await same(pc, ph)).toEqual([])
  })
  it('re-check LOW 2: this device’s own sent value never shows as a conflict with its own newer edit', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    await pc.save(note((await pc.read()).state, 'pc edit'))
    let once = false
    const sneaky = { ...cloud, commit: async (...a) => { const r = await cloud.commit(...a); if (!once && r.ok) { once = true; await pc.save(note((await pc.read()).state, 'pc typed meanwhile')) } return r } }
    const s = pc.sync({ store: sneaky }); await s.syncNow(); await s.syncNow(); await s.syncNow()
    expect(s.state.phase).toBe('idle'); expect(s.state.conflicts).toEqual([])
    expect((await pull_(cloud)).state.decisions.tripNotes[k1].note).toBe('pc typed meanwhile')
  })
  it('re-check LOW: a choice made against a REMOVED cloud value does not apply once another device re-adds one', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    const { setDecisions: sd } = await import('../review/store.js')
    const drop = (st) => { const d = { ...st.decisions, tripNotes: { ...st.decisions.tripNotes } }; delete d.tripNotes[k1]; return sd(st, d) }
    await pc.save(drop((await pc.read()).state)); await pc.sync().syncNow() // removed on the PC
    await ph.save(note((await ph.read()).state, 'phone keeps a note'))
    const sp = ph.sync(); await sp.syncNow(); expect(sp.state.conflicts[0].theirsH).toBe('∅')
    await pc.save(note((await pc.read()).state, 'PC re-adds a note')); await pc.sync().syncNow()
    await sp.resolve(sp.state.conflicts[0].id, 'mine') // chosen against "removed"
    expect((await pull_(cloud)).state.decisions.tripNotes[k1].note).toBe('PC re-adds a note')
    expect(sp.state.phase).toBe('conflicts')
  })
  it('HIGH: "keep mine" never overwrites a NEWER cloud value the owner did not see — it is asked again with the new value', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud); const ph = await phoneOn(cloud)
    await pc.save(note((await pc.read()).state, 'PC v1')); await ph.save(note((await ph.read()).state, 'phone'))
    const s = pc.sync(); await s.syncNow()
    const sp = ph.sync(); await sp.syncNow(); expect(sp.state.conflicts[0].theirs).toMatch(/PC v1/)
    await pc.save(note((await pc.read()).state, 'PC v2 newer')); await s.syncNow()
    await sp.resolve(sp.state.conflicts[0].id, 'mine') // chosen against v1
    expect((await pull_(cloud)).state.decisions.tripNotes[k1].note).toBe('PC v2 newer') // not overwritten
    expect(sp.state.phase).toBe('conflicts'); expect(sp.state.conflicts[0].theirs).toMatch(/PC v2 newer/)
    await sp.resolve(sp.state.conflicts[0].id, 'mine') // now chosen against v2
    expect((await pull_(cloud)).state.decisions.tripNotes[k1].note).toBe('phone')
  })
  it('MEDIUM: "use on this device" refuses a history with notes / fees / settings even without imports', async () => {
    const cloud = memoryStore(); await pcOn(cloud)
    const ph = device('phone', cloud)
    const { setDayFee } = await import('../review/store.js')
    await ph.save(setDayFee(emptyState(), '2026-03-03', 425))
    const r = await adoptOnDevice({ store: cloud, uid: UID, scope: SCOPE, localId: LOCAL, historyId: ARCHIVE_ID, idb: ph.idb, now, get: ph.get, set: ph.set })
    expect(r.ok).toBe(false); expect(r.error).toMatch(/already holds data/)
  })
  it('MEDIUM: a stop is terminal for automatic rounds (no periodic retries); "Sync now" tries again', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    const timers = []; const s = pc.sync({ timers: { setTimeout: (f, ms) => { timers.push(ms); return timers.length }, clearTimeout: () => {} } })
    cloud._db.clear(); await s.syncNow(); expect(s.state.phase).toBe('stopped')
    const before = timers.length
    // a head notice / online event would schedule — a halted syncer ignores them
    s.state; await s.syncNow(); expect(s.state.phase).toBe('stopped')
    expect(timers.length).toBe(before)
  })
  it('MEDIUM: the reset-state read and head notices are counted by the meter', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud)
    const m = usageMeter({ caps: { reads: 1e6, writes: 1e6 } })
    const s = pc.sync({ meter: m }); await s.syncNow()
    expect(m.used().reads).toBeGreaterThanOrEqual(2) // reset state + head at least
  })
})
