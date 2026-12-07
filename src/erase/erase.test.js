// ERASE ALL TRADING DATA — engine tests over fake-IndexedDB and an in-memory Firestore double. SYNTHETIC data only.
import { describe, it, expect, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { labStorageScope, scopeDbName, historyDbName } from '../review/storageScope.js'
import { LEGACY_DB_NAME, writeLocal } from '../review/localHistory.js'
import { createAutosave } from '../review/autosave.js'
import { PRIMARY_HISTORY_ID } from '../review/histories.js'
import { prepareArchive } from '../review/archive.js'
import { buildReceipt, storeOutcome, isComplete, confirmMatches, CONFIRM_PHRASE, CONFIRM_PHRASE_LOCAL, targetedStores, CLOUD_RULES, planFor, SHADOW_LEDGER_RESET_ADOPTED, PRESERVED } from './catalog.js'
import { inventoryLocal, listScopeDatabases, readTombstone, tombstoneDbName, deleteDb, openExisting, readResetAck, writeResetAck } from './local.js'
import { createResetClient } from './resetClient.js'
import { getWriteGen, setWriteGen, withGen } from './writeGen.js'
import { runErase as realRunErase, inventory } from './run.js'
// §25: every cloud ('all') run needs the verified backup. These older tests exercise the reset flow itself, so a run that
// does not pass one carries a well-formed synthetic backup (the fake server checks its shape; the count check against the
// live records is tested with strictBackup below and against the real handler in functions/ + the emulator suites)
export const SYNTH_BACKUP = Object.freeze({ sha256: 'b'.repeat(64), fingerprint: 'f'.repeat(64), counts: { fills: 0, journal: 0, shadow: 0 }, verified: true })
const runErase = (o) => realRunErase(o && o.mode === 'all' && !('backup' in o) ? { ...o, backup: SYNTH_BACKUP } : o)
import { createEraseWatch, ErasedError } from './guard.js'
import { seedTwoHistories, saveHistory, seedLegacy, dbNames, fakeResetServer, settle, clock, richState, openPrimary } from '../test/fixtures/erase.js'

vi.setConfig({ testTimeout: 30000 })
const UA = 'synthetic-owner-a', UB = 'synthetic-other-b'
const A = labStorageScope(UA), B = labStorageScope(UB)
const fixedNow = () => { let t = Date.parse('2026-10-22T22:00:00.000Z'); return () => new Date((t += 1000)) }

async function device() {
  const idb = new IDBFactory()
  const newId = await seedTwoHistories(idb, A)
  await saveHistory(idb, B) // another sign-in on the SAME browser profile
  return { idb, newId }
}
// the server-reset double: owner UA; `as` = who is signed in
function serverFor(as = UA, opts = {}) {
  const f = fakeResetServer({ authUid: as, owner: UA, positions: 'flat', ...opts })
  f.seed(UA, 'journal', 7); f.seed(UA, 'shadow', 3); f.seed(UA, 'fills', 5)
  f.seed(UB, 'journal', 4); f.seed(UB, 'shadow', 2); f.seed(UB, 'fills', 2)
  return f
}
const clientOf = (f) => createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker, reauthenticate: async () => {} })
const st = (rec, key) => rec.receipt.stores.find((s) => s.key === key)

describe('catalog: confirmation, plans, receipt', () => {
  it('typed confirmation must be the exact phrase (case-sensitive, trims only the ends)', () => {
    expect(confirmMatches('all', CONFIRM_PHRASE)).toBe(true)
    expect(confirmMatches('all', `  ${CONFIRM_PHRASE} `)).toBe(true)
    expect(confirmMatches('all', CONFIRM_PHRASE.toLowerCase())).toBe(false)
    expect(confirmMatches('all', 'ERASE  ALL MY TRADING DATA')).toBe(false)
    expect(confirmMatches('all', CONFIRM_PHRASE_LOCAL)).toBe(false)
    expect(confirmMatches('device', CONFIRM_PHRASE_LOCAL)).toBe(true)
    expect(confirmMatches('device', '')).toBe(false)
  })
  it('targets: device mode never touches cloud; the legacy copy only on opt-in', () => {
    expect(targetedStores('device')).toEqual(['lab-histories'])
    expect(targetedStores('all')).toEqual(['lab-histories', 'journal', 'fills']) // Shadow Ledger KEPT until its LAW amendment (F-H3)
    expect(targetedStores('all', { includeLegacy: true })).toContain('lab-legacy')
  })
  it('server reset: journal and fills are targeted (by the SERVER, never by the browser); the Shadow Ledger is kept by default', () => {
    expect(SHADOW_LEDGER_RESET_ADOPTED).toBe(false)
    expect(CLOUD_RULES).toEqual({ journal: true, shadow: false, fills: true })
    expect(planFor('shadow', { count: 3 })).toBe('blocked')
    expect(PRESERVED.some((t) => /Shadow Ledger/.test(t))).toBe(true)
    expect(planFor('fills', { count: 0 })).toBe('nothing')
    expect(planFor('journal', { count: 2 })).toBe('delete')
    expect(planFor('journal', { count: null })).toBe('unknown')
    const o = storeOutcome({ key: 'journal', targeted: true, before: 3, after: 3 })
    expect(o.status).toBe('not-empty')
    expect(isComplete([o])).toBe(false)
  })
  it('complete only when every targeted store is read back empty; unverified never counts', () => {
    const ok = storeOutcome({ key: 'journal', targeted: true, before: 2, deleted: 2, after: 0 })
    const unv = storeOutcome({ key: 'lab-histories', targeted: true, before: 4, after: null, readOk: false })
    const nt = storeOutcome({ key: 'lab-legacy', targeted: false, before: 1, after: 1 })
    expect(isComplete([ok, nt])).toBe(true)
    expect(isComplete([ok, unv])).toBe(false)
    expect(isComplete([nt])).toBe(false) // nothing targeted is never "complete"
  })
  it('the receipt is content-free: keys, counts, statuses, times — no uid, scope, names or messages', () => {
    const rec = buildReceipt({ eraseId: 'erase-0011223344556677', mode: 'all', startedAt: 't0', finishedAt: 't1', commit: 'abc',
      stores: [storeOutcome({ key: 'journal', targeted: true, before: 2, deleted: 2, after: 0, reason: 'some free text <script>' })] })
    const text = JSON.stringify(rec)
    expect(rec.stores[0].reason).toBe(null) // unknown reasons are dropped, never echoed
    expect(text).not.toMatch(/script|synthetic|u-[0-9a-f]{32}|tcrl-/)
    expect(Object.keys(rec).sort()).toEqual(['backup', 'boundaryBasis', 'boundaryVerified', 'commit', 'complete', 'crossDevice', 'eraseId', 'finishedAt', 'firstBackup', 'generation', 'importFromAt', 'kind', 'labScope', 'mode', 'notReached', 'positionBasis', 'preserved', 'sealMode', 'sealTradeDate', 'startedAt', 'stores', 'version'])
  })
})

describe('device inventory and account isolation', () => {
  it('lists only THIS sign-in\'s Lab databases (original + archived/new), never another sign-in\'s or the tombstone', async () => {
    const { idb, newId } = await device()
    const l = await listScopeDatabases(idb, A)
    expect(l.names).toEqual([scopeDbName(A), historyDbName(A, newId)].sort())
    expect(l.names.some((n) => n.startsWith(scopeDbName(B)))).toBe(false)
  })
  it('counts are content-free and include archived histories, trips, ideas, notes', async () => {
    const { idb } = await device()
    const inv = await inventoryLocal(idb, A)
    expect(inv.histories.databases).toBe(2)
    expect(inv.histories.histories).toBe(2)
    expect(inv.histories.trips).toBe(4)
    expect(inv.histories.ideas).toBe(2)
    expect(inv.histories.notes).toBe(2)
    expect(inv.histories.count).toBeGreaterThan(0)
    expect(inv.legacy.count).toBe(0)
  })
  it('inventory never creates storage (no database appears just by counting)', async () => {
    const idb = new IDBFactory()
    const before = await dbNames(idb)
    await inventoryLocal(idb, A)
    await readTombstone(idb, A)
    expect(await dbNames(idb)).toEqual(before)
  })
})

describe('erase this device (device mode)', () => {
  it('deletes every Lab history of this sign-in, verifies, leaves the other sign-in and the legacy copy untouched', async () => {
    const { idb } = await device()
    await seedLegacy(idb)
    const res = await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    expect(res.ok).toBe(true)
    expect(res.receipt.complete).toBe(true)
    expect(st(res, 'lab-histories').status).toBe('verified-empty')
    expect(st(res, 'lab-legacy').status).toBe('not-targeted')
    expect(st(res, 'journal').status).toBe('not-targeted')
    const names = await dbNames(idb)
    expect(names).toContain(scopeDbName(B)) // other sign-in intact
    expect(names).toContain(LEGACY_DB_NAME) // not ticked -> kept
    expect(names).toContain(tombstoneDbName(A)) // receipt + epoch kept
    expect(names.filter((n) => n.startsWith(scopeDbName(A)) && n !== tombstoneDbName(A))).toEqual([])
    const inv = await inventoryLocal(idb, B)
    expect(inv.histories.trips).toBe(2)
  })
  it('the legacy unscoped copy is erased only when ticked', async () => {
    const { idb } = await device()
    await seedLegacy(idb)
    const res = await runErase({ mode: 'device', includeLegacy: true, idb, scope: A, channel: null, now: fixedNow() })
    expect(st(res, 'lab-legacy').status).toBe('verified-empty')
    expect(await dbNames(idb)).not.toContain(LEGACY_DB_NAME)
  })
  it('is idempotent: a second run over an empty device succeeds and changes nothing else', async () => {
    const { idb } = await device()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    const res = await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    expect(res.ok).toBe(true)
    expect(res.receipt.complete).toBe(true)
    expect(st(res, 'lab-histories').before).toBe(0)
    expect((await inventoryLocal(idb, B)).histories.trips).toBe(2)
  })
  it('the tombstone keeps the content-free receipt (no trade content survives in it)', async () => {
    const { idb } = await device()
    const res = await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    const t = await readTombstone(idb, A)
    expect(t.phase).toBe('done')
    expect(t.receipt).toEqual(res.receipt)
    expect(JSON.stringify(t)).not.toMatch(/ESZ6|5000|Eval|synthetic|plannedStop/)
  })
  it('a tab that does not release its database: reported "blocked", never verified; retry after it closes completes', async () => {
    const { idb } = await device()
    const o = await openPrimary(idb, A)
    o.db.onversionchange = null // a misbehaving tab that ignores versionchange
    const res = await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow(), timeoutMs: 200 })
    expect(res.ok).toBe(true)
    const h = st(res, 'lab-histories')
    expect(res.receipt.complete).toBe(false)
    expect(['not-empty', 'unverified']).toContain(h.status)
    expect(h.reason).toBe('blocked-by-open-tab')
    o.db.close()
    await settle(50)
    const again = await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow(), timeoutMs: 200 })
    expect(again.receipt.complete).toBe(true)
  })
})

describe('erase all (device + SERVER reset)', () => {
  it('the server erases journal and fills (verified), KEEPS the Shadow Ledger; this device is erased; generation 1; other uid untouched', async () => {
    const { idb } = await device()
    const f = serverFor()
    const res = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(res.ok).toBe(true)
    expect(st(res, 'journal')).toMatchObject({ status: 'verified-empty', before: 7, deleted: 7, after: 0 })
    expect(st(res, 'shadow')).toMatchObject({ status: 'not-targeted', targeted: false })
    expect(f.countOf(UA, 'shadow')).toBe(3) // the Shadow Ledger is kept (F-H3)
    expect(st(res, 'fills')).toMatchObject({ status: 'verified-empty', before: 5, deleted: 5, after: 0 })
    expect(st(res, 'lab-histories').status).toBe('verified-empty')
    expect(res.receipt).toMatchObject({ complete: true, generation: 1, crossDevice: 'recorded' })
    expect([f.countOf(UB, 'journal'), f.countOf(UB, 'shadow'), f.countOf(UB, 'fills')]).toEqual([4, 2, 2])
    expect((await inventoryLocal(idb, B)).histories.trips).toBe(2) // the other sign-in on this browser
    expect(await readResetAck(idb, A)).toEqual({ generation: 1 }) // this device is clear for generation 1
    // the request carried the phrase, a request id and what the trader was shown
    const req = f.calls.find((c) => c.action === 'reset')
    expect(req).toMatchObject({ phrase: 'ERASE ALL MY TRADING DATA', expected: { generation: 0, counts: { journal: 7, shadow: 3, fills: 5 } } })
    expect(req.requestId).toBe(res.receipt.eraseId)
  })
  it('the browser never deletes a cloud record itself: only preview + reset calls go out', async () => {
    const { idb } = await device()
    const f = serverFor()
    await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect([...new Set(f.calls.map((c) => c.action))].sort()).toEqual(['poll', 'preview', 'reset']) // 'poll' = the account poll that seals
  })
  it('a non-owner sign-in: the server refuses; NOTHING is deleted (cloud or device) and nothing is locked', async () => {
    const { idb } = await device()
    const f = serverFor(UB)
    const res = await runErase({ mode: 'all', idb, scope: B, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(res).toMatchObject({ ok: false, stage: 'server' })
    expect(f.countOf(UA, 'journal')).toBe(7)
    expect((await inventoryLocal(idb, B)).histories.trips).toBe(2)
    expect((await readTombstone(idb, B)).none).toBe(true)
  })
  for (const code of ['reauth-required', 'reset-in-progress', 'wrong-phrase']) {
    it(`a server refusal (${code}) deletes nothing and never locks a tab`, async () => {
      const { idb } = await device()
      const f = serverFor()
      if (code === 'wrong-phrase') f.fail({ refuse: 'wrong-phrase' }); else f.fail({ refuse: code })
      const res = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
      expect(res).toMatchObject({ ok: false, stage: 'server', reason: code })
      expect(f.countOf(UA, 'journal')).toBe(7)
      expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
      expect((await readTombstone(idb, A)).none).toBe(true)
    })
  }
  it('the server cannot be reached for the preview: nothing deleted, refused before anything', async () => {
    const { idb } = await device()
    const cloud = createResetClient({ call: async () => { throw new Error('offline') } })
    const res = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow() })
    expect(res).toMatchObject({ ok: false, stage: 'server', reason: 'server-unreachable' })
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('server incomplete (claimed, a store left) -> "not complete", never claimed; retry with the SAME request id resumes and completes', async () => {
    const { idb } = await device()
    const f = serverFor()
    f.fail('incomplete')
    const r1 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(r1.ok).toBe(true)
    expect(r1.receipt.complete).toBe(false)
    expect(st(r1, 'journal')).toMatchObject({ reason: 'server-incomplete' })
    expect(st(r1, 'journal').status).not.toBe('verified-empty')
    expect(f.meta()).toMatchObject({ state: 'failed', generation: 1 })
    const r2 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(r2.receipt.complete).toBe(true)
    expect(r2.receipt.generation).toBe(1) // resumed: the generation advanced once
    const ids = f.calls.filter((c) => c.action === 'reset').map((c) => c.requestId)
    expect(ids[1]).toBe(ids[0]) // the unfinished server reset's own request id
  })
  it('no answer from the server (network drop): the tabs lock as unfinished; Resume (same request id) completes idempotently', async () => {
    const { idb } = await device()
    const f = serverFor()
    f.fail('unknown')
    const r1 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(r1).toMatchObject({ ok: false, stage: 'interrupted', reason: 'server-unreachable' })
    const t = await readTombstone(idb, A)
    expect(t.phase).toBe('erasing')
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4) // device not yet touched
    const r2 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(r2.ok).toBe(true)
    expect(r2.receipt).toMatchObject({ eraseId: t.eraseId, complete: true, generation: 1 })
    const resets = f.calls.filter((c) => c.action === 'reset')
    expect(resets.map((c) => c.requestId)).toEqual([t.eraseId, t.eraseId])
  })
  it('interrupted after the tombstone or after the device step: resume reuses the erase id; the server answers idempotently', async () => {
    for (const at of ['tombstone', 'local']) {
      const { idb } = await device()
      const f = serverFor()
      const r1 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow(), _interruptAfter: at })
      expect(r1.ok).toBe(false)
      const t = await readTombstone(idb, A)
      expect(t.phase).toBe('erasing')
      const r2 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
      expect(r2.ok).toBe(true)
      expect(r2.receipt).toMatchObject({ eraseId: t.eraseId, complete: true, generation: 1 })
      expect(f.meta().generation).toBe(1) // never a second generation for the same request
    }
  })
  it('a tombstone that cannot be written: the device is NOT erased (the server part is reported via resume)', async () => {
    const { idb } = await device()
    const f = serverFor()
    const broken = new Proxy(idb, { get(t, p) { if (p === 'open') return (name, v) => { if (String(name).endsWith('-erase') && v === 1) throw new Error('blocked'); return t.open(name, v) }; const x = t[p]; return typeof x === 'function' ? x.bind(t) : x } })
    const res = await runErase({ mode: 'all', idb: broken, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(res).toMatchObject({ ok: false, reason: 'storage-unavailable' })
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
})

describe('stale tabs and other devices', () => {
  it('a tab hears the erase broadcast and locks; its cloud writes are refused', async () => {
    const { idb } = await device()
    const name = 'erase-test-' + Math.random()
    const tabB = createEraseWatch({ idb, scope: A, channel: new BroadcastChannel(name) })
    await tabB.start()
    expect(tabB.state.phase).toBe('clear')
    const res = await runErase({ mode: 'device', idb, scope: A, channel: new BroadcastChannel(name), now: fixedNow() })
    expect(res.ok).toBe(true)
    await settle(30)
    expect(tabB.state).toMatchObject({ phase: 'locked', reason: 'erased-elsewhere' })
    await expect(tabB.assertWritable()).rejects.toBeInstanceOf(ErasedError)
    tabB.close()
  })
  it('a tab that MISSED the broadcast (asleep) locks on its next check — before any write', async () => {
    const { idb } = await device()
    const tab = createEraseWatch({ idb, scope: A, channel: null })
    await tab.start()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    expect(tab.state.phase).toBe('clear') // has not looked yet
    await expect(tab.assertWritable()).rejects.toMatchObject({ code: 'erased' })
    expect(tab.state.reason).toBe('erased-elsewhere')
  })
  it('a tab opened AFTER a finished erase starts clear (a clean cockpit); one opened during an unfinished erase is locked', async () => {
    const { idb } = await device()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    const fresh = createEraseWatch({ idb, scope: A, channel: null })
    await fresh.start()
    expect(fresh.state.phase).toBe('clear')
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow(), _interruptAfter: 'local' })
    const during = createEraseWatch({ idb, scope: A, channel: null })
    await during.start()
    expect(during.state).toMatchObject({ phase: 'locked', reason: 'unfinished' })
  })
  it('another sign-in\'s tab on the same browser is NOT locked by this erase', async () => {
    const { idb } = await device()
    const tabOther = createEraseWatch({ idb, scope: B, channel: null })
    await tabOther.start()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    await tabOther.check()
    expect(tabOther.state.phase).toBe('clear')
  })
  it('a stale tab\'s autosave cannot write the erased history back (its connection was closed by the delete)', async () => {
    const { idb, newId } = await device()
    const a = createAutosave({ idb, scope: A, dbName: historyDbName(A, newId), channel: null, commit: 'test', now: clock(), legacy: false })
    await a.start()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow(), timeoutMs: 500 })
    await a.request({ lab: richState('Eval 9'), baseline: {} }) // a real change (an unchanged state is not written at all)
    await settle(200)
    expect(a.state.save).toBe('failed')
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(0)
    await a.close()
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(0) // close() does not flush it back either
  })
  it('a stale writer that reopens with its old revision is refused by compare-and-swap', async () => {
    const { idb } = await device()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    const o = await openPrimary(idb, A) // (re)creates an EMPTY database, as a stale reload would
    const p = prepareArchive(richState(), { archiveId: 'th-' + '1'.repeat(32), revision: 3, savedAt: '2026-10-22T00:00:00.000Z' })
    const w = await writeLocal(o.db, { expectedRevision: 2, archiveText: p.text, archiveId: 'th-' + '1'.repeat(32), archiveRevision: 3, payloadSha256: p.archive.manifest.payloadSha256, savedAt: 'x', tabId: 't' })
    o.db.close()
    expect(w).toMatchObject({ ok: false, reason: 'conflict' })
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(0)
  })
  it('other device: its Lab copies predate the reset -> it LOCKS (device-predates-reset) and refuses device->cloud sync', async () => {
    const devX = await device(), devY = await device()
    const f = serverFor()
    await runErase({ mode: 'all', idb: devX.idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    const tabY = createEraseWatch({ idb: devY.idb, scope: A, channel: null, cloud: clientOf(f) })
    await tabY.start()
    expect(tabY.state).toMatchObject({ phase: 'locked', reason: 'device-predates-reset', deviceStale: true, resetGeneration: 1 })
    await expect(tabY.assertWritable({ fromDevice: true })).rejects.toBeInstanceOf(ErasedError)
    expect((await inventoryLocal(devY.idb, A)).histories.trips).toBe(4) // NOT erased automatically
    // the owner clears that device (device erase acknowledging generation 1) -> the next tab there starts clear
    const r = await runErase({ mode: 'device', idb: devY.idb, scope: A, channel: null, now: fixedNow(), ackGeneration: 1 })
    expect(r.receipt.complete).toBe(true)
    expect(await readResetAck(devY.idb, A)).toEqual({ generation: 1 })
    const again = createEraseWatch({ idb: devY.idb, scope: A, channel: null, cloud: clientOf(f) })
    await again.start()
    expect(again.state).toMatchObject({ phase: 'clear', deviceStale: false })
    tabY.close(); again.close()
  })
  it('a device with NO Lab copy of this sign-in is acknowledged silently (not locked)', async () => {
    const devX = await device()
    const f = serverFor()
    await runErase({ mode: 'all', idb: devX.idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    const empty = new IDBFactory()
    const tab = createEraseWatch({ idb: empty, scope: A, channel: null, cloud: clientOf(f) })
    await tab.start()
    expect(tab.state.phase).toBe('clear')
    expect(await readResetAck(empty, A)).toEqual({ generation: 1 })
    tab.close()
  })
  it('a tab opened BEFORE a reset elsewhere locks (reset-elsewhere) on its next check — before any write', async () => {
    const { idb } = await device()
    const f = serverFor()
    const stale = createEraseWatch({ idb, scope: A, channel: null, cloud: clientOf(f) })
    await stale.start()
    expect(stale.state.phase).toBe('clear')
    expect(getWriteGen()).toBe(0)
    // the reset is run from ANOTHER device (this device's copies stay)
    const other = await device()
    await runErase({ mode: 'all', idb: other.idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    await expect(stale.assertWritable()).rejects.toMatchObject({ code: 'erased' })
    expect(stale.state.reason).toBe('reset-elsewhere')
    expect(getWriteGen()).toBe(null) // its writes carry no generation -> the rules refuse them after a reset
    stale.close()
  })
  it('a reset still running / failed on the server locks every tab that opens (reset-running)', async () => {
    const { idb } = await device()
    const f = serverFor()
    f.setMeta({ generation: 2, state: 'running' })
    const tab = createEraseWatch({ idb, scope: A, channel: null, cloud: clientOf(f) })
    await tab.start()
    expect(tab.state).toMatchObject({ phase: 'locked', reason: 'reset-running' })
    expect(getWriteGen()).toBe(null)
    tab.close()
  })
  it('meta/reset unreadable (offline): generation unknown -> writes carry none (accepted by the rules only while no reset ever happened)', async () => {
    const { idb } = await device()
    setWriteGen(5)
    const cloud = createResetClient({ call: async () => ({ status: 503, body: null }), readMetaDoc: async () => { throw new Error('offline') } })
    const tab = createEraseWatch({ idb, scope: A, channel: null, cloud })
    await tab.start()
    expect(tab.state.phase).toBe('clear')
    expect(getWriteGen()).toBe(null)
    expect(withGen({ a: 1 })).toEqual({ a: 1 })
    setWriteGen(3)
    expect(withGen({ a: 1 })).toEqual({ a: 1, gen: 3 })
    setWriteGen(null)
    tab.close()
  })
  it('a tab whose first meta read failed (offline) never adopts a reset that started after it opened', async () => {
    const { idb } = await device()
    const f = serverFor()
    let offline = true
    const cloud = createResetClient({ call: f.call, readMetaDoc: async () => { if (offline) throw new Error('offline'); return f.readMetaDoc() } })
    const tab = createEraseWatch({ idb, scope: A, channel: null, cloud })
    await tab.start()
    expect(tab.state.phase).toBe('clear')
    await settle(5)
    f.setMeta({ generation: 1, state: 'done', cutoffAt: new Date(Date.now() + 1000).toISOString() }) // a reset AFTER this tab opened
    offline = false
    await expect(tab.assertWritable()).rejects.toMatchObject({ code: 'erased' })
    expect(tab.state.reason).toBe('reset-elsewhere')
    expect(getWriteGen()).toBe(null)
    tab.close()
  })
  it('a fresh tab after a finished reset writes under the NEW generation', async () => {
    const { idb } = await device()
    const f = serverFor()
    await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    const tab = createEraseWatch({ idb, scope: A, channel: null, cloud: clientOf(f) })
    await tab.start()
    expect(tab.state.phase).toBe('clear')
    expect(getWriteGen()).toBe(1)
    await expect(tab.assertWritable({ fromDevice: true })).resolves.toBeUndefined()
    tab.close()
    setWriteGen(null)
  })
})

describe('what cannot be undone', () => {
  it('there is no undo: after a complete erase the inventory is empty and nothing restores it from the app', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow() })
    const inv = await inventory({ idb, scope: A, cloud, mode: 'all' })
    expect(inv['lab-histories'].count).toBe(0)
    expect(inv.journal.count).toBe(0)
  })
  it('deleteDb on an absent database succeeds (idempotent) and openExisting never creates', async () => {
    const idb = new IDBFactory()
    expect(await deleteDb(idb, 'tcrl-nothing')).toEqual({ ok: true })
    expect(await openExisting(idb, 'tcrl-nothing')).toEqual({ absent: true })
    expect(await dbNames(idb)).toEqual([])
  })
})

describe('the confirmed inventory is the one erased', () => {
  it('a store that grew after the trader confirmed -> nothing deleted, the new inventory is returned', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    const shown = await inventory({ idb, scope: A, cloud, mode: 'all' })
    f.seed(UA, 'journal', 1)
    const expected = Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, k === 'reset' ? v : v.count]))
    const res = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow(), expected })
    expect(res).toMatchObject({ ok: false, stage: 'inventory', reason: 'changed' })
    expect(res.inventory.journal.count).toBe(8)
    expect(f.countOf(UA, 'journal')).toBe(8)
    expect(f.calls.some((c) => c.action === 'reset')).toBe(false) // the server reset was never even asked
    expect((await readTombstone(idb, A)).none).toBe(true) // not even the tombstone was written
  })
  it('the reset generation moved since the preview (a reset elsewhere) -> nothing deleted', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    const shown = await inventory({ idb, scope: A, cloud, mode: 'all' })
    f.setMeta({ generation: 1, state: 'done' })
    const res = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow(), expected: shown })
    expect(res).toMatchObject({ ok: false, reason: 'stale-preview' }) // its own notice (UX M3), not "something was added"
    expect(f.countOf(UA, 'journal')).toBe(7)
  })
  it('the server itself refuses a stale preview (counts grew between the client check and the call)', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    // the trader saw fewer fills than there are now, and the client re-check is bypassed (no expected): the server decides
    const sneaky = { ...cloud, reset: (b) => cloud.reset({ ...b, expected: { ...b.expected, counts: { ...b.expected.counts, fills: 1 } } }) }
    const res = await runErase({ mode: 'all', idb, scope: A, cloud: sneaky, channel: null, now: fixedNow() })
    expect(res).toMatchObject({ ok: false, stage: 'inventory', reason: 'changed' })
    expect(res.inventory.fills.count).toBe(5) // the new counts are shown
    expect(f.countOf(UA, 'fills')).toBe(5)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
})

describe('review fixes (security M2-M4, L3, L4)', () => {
  const flaky = (idb) => {
    let fail = true
    const p = new Proxy(idb, { get(t, k) { if (k === 'open') return (name, v) => { if (fail && String(name).endsWith('-erase')) throw new Error('blocked'); return t.open(name, v) }; const x = t[k]; return typeof x === 'function' ? x.bind(t) : x } })
    return { p, heal() { fail = false } }
  }
  it('M2: a tab whose first tombstone read failed treats a later epoch as an erase elsewhere (never as its baseline)', async () => {
    const { idb } = await device()
    const f = flaky(idb)
    const tab = createEraseWatch({ idb: f.p, scope: A, channel: null })
    await tab.start()
    expect(tab.state.phase).toBe('clear')
    await expect(tab.assertWritable({ fromDevice: true })).rejects.toMatchObject({ reason: 'unreadable' }) // cannot tell -> no device data to the cloud
    await expect(tab.assertWritable()).resolves.toBeUndefined() // new input (log trade, outcomes, shadow) still allowed
    f.heal()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    await expect(tab.assertWritable({ fromDevice: true })).rejects.toMatchObject({ reason: 'erased-elsewhere' })
  })
  it('M3: another tab changing the Lab without changing the record count still refuses the erase', async () => {
    const { idb, newId } = await device()
    const shown = await inventory({ idb, scope: A, mode: 'device' })
    await saveHistory(idb, A, newId, richState('Eval 7')) // same databases, same record count, different content
    const after = await inventory({ idb, scope: A, mode: 'device' })
    expect(after['lab-histories'].count).toBe(shown['lab-histories'].count + 1) // 'previous' added
    const sameCount = { 'lab-histories': { count: after['lab-histories'].count, fingerprint: shown['lab-histories'].fingerprint } }
    const res = await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow(), expected: sameCount })
    expect(res).toMatchObject({ ok: false, reason: 'changed' })
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('M3 (server reset): fills growing after the preview DO refuse the erase now — every cloud store is erased', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    const shown = await inventory({ idb, scope: A, cloud, mode: 'all' })
    f.seed(UA, 'fills', 3)
    const res = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow(), expected: shown })
    expect(res).toMatchObject({ ok: false, reason: 'changed' })
  })
  it('M4: the account-list database is deleted last; a failed delete is never "verified-empty"', async () => {
    const { idb, newId } = await device()
    const order = []
    const spy = new Proxy(idb, { get(t, k) { if (k === 'deleteDatabase') return (n) => { order.push(n); return t.deleteDatabase(n) }; const x = t[k]; return typeof x === 'function' ? x.bind(t) : x } })
    await runErase({ mode: 'device', idb: spy, scope: A, channel: null, now: fixedNow() })
    expect(order).toEqual([historyDbName(A, newId), scopeDbName(A)])
    expect(storeOutcome({ key: 'lab-histories', targeted: true, before: 4, after: 0, reason: 'delete-failed' }).status).toBe('unverified')
    expect(storeOutcome({ key: 'lab-histories', targeted: true, before: 4, after: 0, reason: 'blocked-by-open-tab' }).status).toBe('unverified')
  })
  it('L3: an already-empty protected store reads "verified-empty" with no reason', () => {
    expect(storeOutcome({ key: 'shadow', targeted: true, before: 0, after: 0, reason: 'rules-deny-delete' })).toMatchObject({ status: 'verified-empty', reason: null })
  })
  it('reset-ack: content-free (a number only), never created by a read, refused for a bad generation', async () => {
    const idb = new IDBFactory()
    expect(await readResetAck(idb, A)).toEqual({ none: true })
    expect(await dbNames(idb)).toEqual([])
    expect(await writeResetAck(idb, A, -1)).toBe(false)
    expect(await writeResetAck(idb, A, 2)).toBe(true)
    expect(await readResetAck(idb, A)).toEqual({ generation: 2 })
    expect(await readResetAck(idb, B)).toEqual({ none: true }) // per sign-in
  })
})

describe('UX re-check fixes', () => {
  it('a NEW erase broadcast clears the previous receipt (never shows an old "erased" while a new one runs)', async () => {
    const { idb } = await device()
    await runErase({ mode: 'device', idb, scope: A, channel: null, now: fixedNow() })
    const name = 'erase-test-' + Math.random()
    const tab = createEraseWatch({ idb, scope: A, channel: new BroadcastChannel(name) })
    await tab.start()
    await tab.check()
    expect(tab.state.receipt).not.toBe(null) // the earlier finished erase
    const other = new BroadcastChannel(name)
    other.postMessage({ type: 'erase', phase: 'erasing', eraseId: 'erase-0000000000000001' })
    await settle(30)
    expect(tab.state).toMatchObject({ phase: 'locked', receipt: null })
    other.close(); tab.close()
  })
})

describe('review fix pass (2194bf1 reviews)', () => {
  it('F-M2: the broker shows an open position -> refused, nothing deleted, nothing locked', async () => {
    const { idb } = await device()
    const f = serverFor(UA, { positions: 'open' })
    const res = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow(), confirmFlat: true })
    expect(res).toMatchObject({ ok: false, stage: 'server', reason: 'open-position' })
    expect(f.countOf(UA, 'journal')).toBe(7)
    expect((await readTombstone(idb, A)).none).toBe(true)
  })
  it('F-M2: positions unknown -> refused unless the owner stated "no open position"; then it runs', async () => {
    const { idb } = await device()
    const f = serverFor(UA, { positions: 'unknown' })
    const r1 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(r1).toMatchObject({ ok: false, stage: 'server', reason: 'position-unknown' })
    expect(f.countOf(UA, 'journal')).toBe(7)
    const r2 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow(), confirmFlat: true })
    expect(r2.ok).toBe(true)
    expect(f.calls.filter((c) => c.action === 'reset').map((c) => c.confirmFlat)).toEqual([false, true])
  })
  it('F-L4: a legitimate post-reset fill read back later is "new since the reset", never "not erased"; retry with the SAME id never starts a new reset', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    // the preview the client re-reads AFTER the server verified: one new fill arrived (a trade after the reset)
    let resetDone = false
    const sneaky = { ...cloud, async reset(b) { const r = await cloud.reset(b); resetDone = true; f.seed(UA, 'fills', 1); return r } }
    const res = await runErase({ mode: 'all', idb, scope: A, cloud: sneaky, channel: null, now: fixedNow() })
    expect(resetDone).toBe(true)
    expect(st(res, 'fills')).toMatchObject({ status: 'verified-empty', after: 0, newSinceReset: 1 })
    expect(res.receipt.complete).toBe(true)
    // a retry re-sends the same request id: the server answers idempotently, the generation stays 1
    const again = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow(), eraseId: res.receipt.eraseId })
    expect(again.receipt.generation).toBe(1)
    expect(f.meta().generation).toBe(1)
  })
  it('S-L3: an OLDER finished reset id replayed is refused (never a silent new reset)', async () => {
    const { idb } = await device()
    const f = serverFor()
    const r1 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    f.seed(UA, 'journal', 2)
    const r2 = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(r2.receipt.generation).toBe(2)
    const replay = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow(), eraseId: r1.receipt.eraseId })
    expect(replay).toMatchObject({ ok: false, stage: 'server', reason: 'request-replayed' })
    expect(f.meta().generation).toBe(2)
  })
  it('S-L5: a device whose copies predate the reset refuses device->cloud sync with the SAME reason the lock uses', async () => {
    const devX = await device(), devY = await device()
    const f = serverFor()
    await runErase({ mode: 'all', idb: devX.idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    const y = createEraseWatch({ idb: devY.idb, scope: A, channel: null, cloud: clientOf(f) })
    await y.start()
    expect(y.state.reason).toBe('device-predates-reset')
    await expect(y.assertWritable({ fromDevice: true })).rejects.toMatchObject({ reason: 'device-predates-reset' })
    expect(new ErasedError('device-predates-reset').message).toMatch(/predate a reset/) // the sync refusal's own wording
    y.close()
  })
  it('F-M1 input: the erase watch exposes the reset start time (counts for that trade date must be self-reported)', async () => {
    const { idb } = await device()
    const f = serverFor()
    await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    const w = createEraseWatch({ idb, scope: A, channel: null, cloud: clientOf(f) })
    await w.start()
    expect(w.state.resetCutoffAt).toBe(f.meta().cutoffAt)
    w.close()
  })
})

describe('final fix pass (8706f74 re-reviews)', () => {
  it('N1: the server preview targets differ from this build (switch out of sync) -> refused, the reset is never called', async () => {
    const { idb } = await device()
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'flat', targets: ['fills', 'journal', 'shadow'] })
    f.seed(UA, 'journal', 2)
    const res = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(res).toMatchObject({ ok: false, stage: 'inventory', reason: 'targets-mismatch' })
    expect(f.calls.some((c) => c.action === 'reset')).toBe(false)
    expect((await inventoryLocal(idb, A)).histories.trips).toBe(4)
  })
  it('N1: the request carries the targets shown; a server that disagrees refuses (409 targets-mismatch)', async () => {
    const { idb } = await device()
    const f = serverFor()
    const cloud = clientOf(f)
    await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow() })
    expect(f.calls.find((c) => c.action === 'reset').expected.targets.sort()).toEqual(['fills', 'journal'])
    const g = serverFor()
    const lying = { ...clientOf(g), reset: (b) => clientOf(g).reset({ ...b, expected: { ...b.expected, targets: ['fills', 'journal', 'shadow'] } }) }
    const { idb: idb2 } = await device()
    const r2 = await runErase({ mode: 'all', idb: idb2, scope: A, cloud: lying, channel: null, now: fixedNow() })
    expect(r2).toMatchObject({ ok: false, stage: 'server', reason: 'targets-mismatch' })
    expect(g.countOf(UA, 'journal')).toBe(7)
  })
})

describe('review rulings (2026-10-23): the seal ends a reset; nothing partial is ever "complete"', () => {
  it('item 6/7: broker cannot seal and no owner statement -> NOT complete ("awaiting seal"), never erased; retry with the statement seals it', async () => {
    const { idb } = await device()
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'flat', brokerSeals: false })
    f.seed(UA, 'journal', 3)
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker })
    const r1 = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow() })
    expect(r1.receipt.complete).toBe(false)
    expect(st(r1, 'journal')).toMatchObject({ status: 'unverified', reason: 'awaiting-seal' })
    expect(r1.receipt.sealMode).toBe(null)
    expect(f.meta().state).toBe('sealing')
    // fin M2b: the reset-time statement is NOT reused for the seal; only the separate seal statement seals it
    const r2 = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow(), eraseId: r1.receipt.eraseId, confirmFlat: true })
    expect(r2.receipt.complete).toBe(false)
    f.setPositions('unknown') // the broker cannot be read (an attested seal is refused while it reports a fresh state)
    const r3 = await runErase({ mode: 'all', idb, scope: A, cloud, channel: null, now: fixedNow(), eraseId: r1.receipt.eraseId, attestSeal: true })
    expect(r3.receipt).toMatchObject({ complete: true, sealMode: 'owner-attested-broker-unavailable', positionBasis: 'broker-flat' })
  })
  it('H1: a SEALING reset whose request id is gone (dialog closed / another device) is finished by a fresh run', async () => {
    const f = fakeResetServer({ authUid: UA, owner: UA, positions: 'unknown', brokerSeals: false })
    f.seed(UA, 'journal', 3)
    const cloud = createResetClient({ call: f.call, readMetaDoc: f.readMetaDoc, pollBroker: f.pollBroker })
    const devX = await device()
    const r1 = await runErase({ mode: 'all', idb: devX.idb, scope: A, cloud, channel: null, now: fixedNow(), confirmFlat: true })
    expect(f.meta().state).toBe('sealing')
    // another device, no local tombstone, no request id: the preview's request id is resumed (202), then sealed
    const devY = await device()
    const r2 = await runErase({ mode: 'all', idb: devY.idb, scope: A, cloud, channel: null, now: fixedNow(), attestSeal: true })
    expect(r2.receipt).toMatchObject({ complete: true, eraseId: r1.receipt.eraseId, generation: 1 })
    expect(f.meta().state).toBe('done')
    expect(f.meta().generation).toBe(1) // never a second generation
  })
  it('the broker poll seals: receipt records "broker-listed" and the position basis', async () => {
    const { idb } = await device()
    const f = serverFor()
    const res = await runErase({ mode: 'all', idb, scope: A, cloud: clientOf(f), channel: null, now: fixedNow() })
    expect(res.receipt).toMatchObject({ complete: true, sealMode: 'broker-listed', positionBasis: 'broker-flat' })
    expect(res.receipt.labScope.join(' ')).toMatch(/account list and the account labels/) // ruling D
  })
})
