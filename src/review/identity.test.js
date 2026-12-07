// Device copy PER SIGNED-IN USER (storageScope.js): separation, the cross-tab channel, sign-out mid-write,
// persist(), and the explicit migration of the legacy unscoped copy. fake-indexeddb; SYNTHETIC rows only.
import { describe, it, expect, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState, setDayFee } from './store.js'
import { prepareArchive } from './archive.js'
import { createAutosave } from './autosave.js'
import { openLocalHistory, probeLegacy, LEGACY_DB_NAME } from './localHistory.js'
import { labStorageScope, scopeDbName, PREVIEW_SCOPE } from './storageScope.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
const MON = '10/05/2026', TUE = '10/06/2026'
const day1 = toCsv([r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: `${MON} 10:00:00`, st: `${MON} 10:05:00` })])
const day2 = toCsv([r({ buy: '200', sell: '201', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: `${TUE} 10:00:00`, st: `${TUE} 10:03:00` })])
const imp = (s, text, opts = {}) => importText(s, text, { fileName: 'day.csv', ...opts }).state
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((res) => setTimeout(res, 20)) }
// a unique uid per test, so real BroadcastChannels (process-wide in Node) never cross between tests
let n = 0
const users = () => { n += 1; return { A: labStorageScope(`synthetic-user-a-${n}`), B: labStorageScope(`synthetic-user-b-${n}`) } }
const ctl = (idb, scope, extra = {}) => createAutosave({ idb, scope, commit: 'test', storageManager: null, ...extra })

async function putLegacy(idb, record) {
  await new Promise((res) => {
    const q = idb.open(LEGACY_DB_NAME, 1)
    q.onupgradeneeded = () => q.result.createObjectStore('history', { keyPath: 'id' })
    q.onsuccess = () => { const tx = q.result.transaction(['history'], 'readwrite'); tx.objectStore('history').put(record); tx.oncomplete = () => { q.result.close(); res() } }
  })
}
const legacyRecord = (state) => {
  const { text, archive } = prepareArchive(state, { archiveId: 'th-' + 'e'.repeat(32), revision: 3, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }, {})
  return { id: 'current', storeSchema: 1, localRevision: 3, archiveText: text, archiveId: archive.archiveId, archiveRevision: 3, payloadSha256: archive.manifest.payloadSha256, savedAt: 'x', tabId: null }
}
const dbNames = async (idb) => (await idb.databases()).map((d) => d.name).sort()

describe('one device copy per signed-in user', () => {
  it('user A -> sign out -> user B sees nothing of A; back to A restores A', async () => {
    const idb = new IDBFactory()
    const { A, B } = users()
    const a = ctl(idb, A)
    await a.start()
    const sA = imp(emptyState(), day1, { accountLabel: 'Eval A' })
    a.request({ lab: sA, baseline: {} }); await tick()
    expect(a.state.save).toBe('saved')
    await a.close() // sign-out
    const b = ctl(idb, B)
    expect(await b.start()).toEqual({ kind: 'empty' })
    b.request({ lab: imp(emptyState(), day2, { accountLabel: 'Funded B' }), baseline: {} }); await tick()
    await b.close()
    const a2 = ctl(idb, A)
    const back = await a2.start()
    expect(back.kind).toBe('ok')
    expect(back.restored.state.imports.map((i) => i.accountLabel)).toEqual(['Eval A'])
    const b2 = ctl(idb, B)
    expect((await b2.start()).restored.state.imports.map((i) => i.accountLabel)).toEqual(['Funded B'])
    // database names carry only the digests — no uid, no email
    expect(await dbNames(idb)).toEqual([scopeDbName(A), scopeDbName(B)].sort())
    for (const name of await dbNames(idb)) expect(name).not.toMatch(/synthetic|user|@/)
    a2.close(); b2.close()
  })

  it('no valid scope = no storage (never a shared or unscoped database)', async () => {
    const idb = new IDBFactory()
    for (const scope of [null, '', 'someone@example.com', 'raw-uid-123']) {
      const c = ctl(idb, scope)
      expect(c.state.phase).toBe('unavailable')
      expect((await c.start()).kind).toBe('unavailable')
    }
    expect((await openLocalHistory(idb, LEGACY_DB_NAME)).ok).toBe(false) // the legacy name is never opened for writing
    expect(await dbNames(idb)).toEqual([])
  })

  it('cross-tab notices stay inside one user: a tab signed in as B ignores A\'s saves; A\'s other tab follows them', async () => {
    const idb = new IDBFactory()
    const { A, B } = users()
    const a = ctl(idb, A), a2 = ctl(idb, A), b = ctl(idb, B)
    await Promise.all([a.start(), a2.start(), b.start()])
    const heardA2 = vi.fn(), heardB = vi.fn()
    a2.onExternalUpdate(heardA2); b.onExternalUpdate(heardB)
    a.request({ lab: imp(emptyState(), day1), baseline: {} }); await tick(8)
    expect(heardA2).toHaveBeenCalledWith(1)
    expect(heardB).not.toHaveBeenCalled()
    expect(b.state.phase).toBe('ready')
    a.close(); a2.close(); b.close()
  })

  it('sign-out mid-write: A\'s queued change lands in A\'s copy only; the closed controller accepts nothing more', async () => {
    const idb = new IDBFactory()
    const { A, B } = users()
    const a = ctl(idb, A)
    await a.start()
    const s1 = imp(emptyState(), day1)
    a.request({ lab: s1, baseline: {} }) // in flight
    a.request({ lab: setDayFee(s1, '2026-10-05', 55), baseline: {} }) // queued
    const closing = a.close() // sign-out while writing
    const b = ctl(idb, B)
    expect(await b.start()).toEqual({ kind: 'empty' }) // B's partition never sees it
    await closing
    expect(a.closed).toBe(true)
    a.request({ lab: setDayFee(s1, '2026-10-05', 99), baseline: {} }) // nothing after close
    await tick()
    const a2 = ctl(idb, A)
    expect((await a2.start()).restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 55 })
    b.request({ lab: imp(emptyState(), day2), baseline: {} }); await tick()
    expect((await ctl(idb, A).start()).restored.state.external.dayFeesCents).toEqual({ '2026-10-05': 55 })
    a2.close(); b.close()
  })
})

describe('persistent storage request (navigator.storage.persist)', () => {
  const run = async (storageManager) => {
    const idb = new IDBFactory()
    const c = ctl(idb, users().A, { storageManager })
    await c.start()
    expect(c.state.persisted).toBe('unknown') // not asked before anything is saved
    c.request({ lab: imp(emptyState(), day1), baseline: {} }); await tick()
    expect(c.state.save).toBe('saved') // never fails the save
    expect(c.state.persisted).toBe('unknown') // not asked by autosave: only from a user gesture
    c.askPersistence(); c.askPersistence() // (choosing a file / Save) — at most once
    await tick()
    const st = c.state.persisted
    c.close()
    return st
  }
  it('granted / denied / unsupported / throwing are recorded, asked at most once', async () => {
    const persist = vi.fn(async () => true)
    expect(await run({ persisted: async () => false, persist })).toBe('granted')
    expect(persist).toHaveBeenCalledTimes(1)
    expect(await run({ persisted: async () => true, persist: vi.fn() })).toBe('granted')
    expect(await run({ persisted: async () => false, persist: async () => false })).toBe('denied')
    expect(await run(null)).toBe('unsupported')
    expect(await run({ persist: () => { throw new Error('nope') } })).toBe('unsupported')
  })
})

describe('the legacy unscoped copy (first candidate)', () => {
  it('probing never creates the legacy database', async () => {
    const idb = new IDBFactory()
    expect(await probeLegacy(idb)).toEqual({ kind: 'none' })
    expect(await dbNames(idb)).toEqual([])
  })

  it('a valid legacy copy is offered (never claimed); "declined" is remembered for that copy, per user', async () => {
    const idb = new IDBFactory()
    const legacy = legacyRecord(imp(emptyState(), day1, { accountLabel: 'Old' }))
    await putLegacy(idb, legacy)
    const { A, B } = users()
    const a = ctl(idb, A)
    expect((await a.start()).kind).toBe('empty') // NOT auto-claimed
    const offer = await a.legacyOffer()
    expect(offer.kind).toBe('ok')
    expect(offer.restored.state.imports[0].accountLabel).toBe('Old')
    await a.decideLegacy('declined', offer.fingerprint)
    expect(await a.legacyOffer()).toBeNull()
    const b = ctl(idb, B); await b.start()
    expect((await b.legacyOffer()).kind).toBe('ok') // B decides for B
    const p = ctl(idb, PREVIEW_SCOPE); await p.start()
    expect(await p.legacyOffer()).toBeNull() // never offered in the signed-out preview
    a.close(); b.close(); p.close()
  })

  it('accepting: the restored history is saved into the user\'s own copy with the usual CAS; the legacy copy is untouched', async () => {
    const idb = new IDBFactory()
    const st = imp(emptyState(), day1, { accountLabel: 'Old' })
    const legacy = legacyRecord(st)
    await putLegacy(idb, legacy)
    const { A } = users()
    const a = ctl(idb, A)
    await a.start()
    const offer = await a.legacyOffer()
    a.request({ lab: offer.restored.state, baseline: offer.restored.reviewBaseline, archiveId: offer.restored.meta.archiveId, revision: offer.restored.meta.revision })
    await tick()
    await a.decideLegacy('imported', offer.fingerprint)
    expect(a.state).toMatchObject({ save: 'saved', localRevision: 1 })
    expect(await a.legacyOffer()).toBeNull()
    a.close()
    expect((await ctl(idb, A).start()).restored.state.imports[0].accountLabel).toBe('Old')
    const again = await probeLegacy(idb)
    expect(again.kind).toBe('ok') // still there, unchanged
    expect(again.fingerprint).toBe(offer.fingerprint)
  })

  it('a corrupt legacy copy is reported (never imported), and can be dismissed', async () => {
    const idb = new IDBFactory()
    await putLegacy(idb, { id: 'current', storeSchema: 1, localRevision: 2, archiveText: '{"kind":"trading-cockpit/trading-hist' })
    const a = ctl(idb, users().A)
    await a.start()
    const offer = await a.legacyOffer()
    expect(offer.kind).toBe('corrupt')
    expect(offer.message).toMatch(/not complete JSON/)
    await a.decideLegacy('declined', offer.fingerprint)
    expect(await a.legacyOffer()).toBeNull()
    a.close()
  })
})

describe('re-review (integration) fixes', () => {
  it('LOW-1: closed while starting -> the connection is released and the controller never becomes ready', async () => {
    const idb = new IDBFactory()
    const { A } = users()
    const c = ctl(idb, A)
    const p = c.start()
    await c.close() // sign-out before the device copy was read
    expect(await p).toEqual({ kind: 'closed' })
    expect(c.state.phase).toBe('starting') // never 'ready'
    c.request({ lab: imp(emptyState(), day1), baseline: {} }); await tick()
    // the database is not held open: another connection can delete it at once (blocked otherwise)
    const del = await new Promise((res) => { const q = idb.deleteDatabase(scopeDbName(A)); q.onsuccess = () => res('ok'); q.onblocked = () => res('blocked') })
    expect(del).toBe('ok')
  })

  it('LOW-4: where databases() can list them, a missing legacy database is not even opened', async () => {
    const idb = new IDBFactory()
    const open = vi.spyOn(idb, 'open')
    expect(await probeLegacy(idb)).toEqual({ kind: 'none' })
    expect(open).not.toHaveBeenCalled()
    await putLegacy(idb, legacyRecord(imp(emptyState(), day1)))
    expect((await probeLegacy(idb)).kind).toBe('ok')
    // no databases(): the open-and-abort probe still never creates it
    const bare = new IDBFactory()
    const noList = { open: (...x) => bare.open(...x) }
    expect(await probeLegacy(noList)).toEqual({ kind: 'none' })
    expect((await bare.databases()).length).toBe(0)
  })
})
