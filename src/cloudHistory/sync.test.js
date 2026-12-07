// CLOUD HISTORY P0 — sync engine on two simulated devices ("pc", "phone") over the in-memory store (same semantics as the
// rules). SYNTHETIC histories only. Migration parity and preservation, repeated / interrupted migration, offline edits with
// conflict detection and recovery, an interrupted commit, imports from both devices, Journal identities.
import { describe, it, expect } from 'vitest'
import { memoryStore } from './memoryStore.js'
import { upload, pull, commit } from './sync.js'
import { migrationManifest, parity } from './migration.js'
import { rich, clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { canonical } from '../review/archive.js'
import { deriveLab } from '../review/index.js'
import { annotateTrip } from '../review/ideas.js'
import { setDecisions, setDayFee } from '../review/store.js'
import { SYNTHETIC_CSV, toCsv, row } from '../test/fixtures/review/fixtures.js'
import { sha256Hex } from '../review/sha256.js'

const UID = 'u-synthetic-owner'
let t = Date.parse('2026-11-24T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
const note = (state, k, text) => setDecisions(state, annotateTrip(state.decisions, k, { note: text }).decisions)
const keys = (state) => deriveLab(state).trips.filter((x) => x.accountLabel === 'Eval A').map((x) => x.tripKey)
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v); return o }

async function migrated() {
  const store = memoryStore(), pc = rich()
  const r = await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })
  expect(r.ok).toBe(true)
  return { store, pc }
}

describe('migration: nothing lost, nothing overwritten, nothing half-visible', () => {
  it('the phone rebuilds the PC history exactly (manifest parity) and the PC records are untouched', async () => {
    const store = memoryStore(), pc = deepFreeze(rich())
    const before = canonical(pc)
    const r = await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })
    expect(r.ok).toBe(true)
    expect(canonical(pc)).toBe(before) // the original records are never modified
    const phone = await pull(store, UID, ARCHIVE_ID)
    expect(phone.ok).toBe(true)
    expect(parity(migrationManifest(pc), migrationManifest(phone.state))).toEqual([])
  })

  it('repeated migration adds nothing', async () => {
    const { store, pc } = await migrated()
    const n = (await store.readAll(UID, ARCHIVE_ID)).records.length
    const again = await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })
    expect(again).toMatchObject({ ok: true, already: true, written: 0 })
    expect((await store.readAll(UID, ARCHIVE_ID)).records.length).toBe(n)
  })

  it('an interrupted migration is never visible; re-running it resumes and completes, with no duplicates', async () => {
    const store = memoryStore(), pc = rich()
    await expect(upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now, interruptAfter: 3 })).rejects.toThrow(/interrupted/)
    expect((await store.getHead(UID, ARCHIVE_ID)).status).toBe('uploading')
    expect((await pull(store, UID, ARCHIVE_ID)).error).toMatch(/not complete yet/)
    const r = await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })
    expect(r.ok).toBe(true)
    const all = await store.readAll(UID, ARCHIVE_ID)
    expect(new Set(all.records.map((x) => `${x.kind}~${x.key}`)).size).toBe(all.records.length)
    expect(parity(migrationManifest(pc), migrationManifest((await pull(store, UID, ARCHIVE_ID)).state))).toEqual([])
  })

  it('a migration never overwrites a different cloud copy (it refuses; the cloud is unchanged)', async () => {
    const { store, pc } = await migrated()
    const snap = canonical(await store.readAll(UID, ARCHIVE_ID))
    const changed = note(pc, keys(pc)[0], 'Synthetic: a different note on this PC.')
    expect(await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: changed, device: 'pc', now })).toMatchObject({ ok: false, conflict: true })
    expect(canonical(await store.readAll(UID, ARCHIVE_ID))).toBe(snap)
  })

  it('rollback: deleting the cloud copy (owner erase) leaves the PC history exactly as it was', async () => {
    const { store, pc } = await migrated()
    const before = canonical(pc)
    store._db.delete(`${UID}/${ARCHIVE_ID}`) // what an erase / rollback of the cloud copy does
    expect((await pull(store, UID, ARCHIVE_ID)).error).toMatch(/no cloud copy/)
    expect(canonical(pc)).toBe(before)
    expect((await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })).ok).toBe(true) // and it can be copied again
  })
})

describe('offline edits: no last-write-wins', () => {
  it('the same note edited on both devices -> a conflict with both values; the other edit applies; nothing is lost', async () => {
    const { store, pc } = await migrated()
    const phone0 = await pull(store, UID, ARCHIVE_ID)
    const [k1, k2] = keys(pc)
    // PC (online) changes note k1
    const pcBase = (await pull(store, UID, ARCHIVE_ID)).base
    const pcEdit = await commit(store, UID, ARCHIVE_ID, { base: pcBase, state: note(pc, k1, 'Synthetic: PC version.') }, { device: 'pc', now })
    expect(pcEdit).toMatchObject({ ok: true, conflicts: [] })
    // the phone, offline from its earlier base, changes note k1 differently AND note k2
    let ph = note(phone0.state, k1, 'Synthetic: phone version.')
    ph = note(ph, k2, 'Synthetic: phone adds this.')
    const r = await commit(store, UID, ARCHIVE_ID, { base: phone0.base, state: ph }, { device: 'phone', now })
    expect(r.ok).toBe(true)
    expect(r.conflicts).toHaveLength(1)
    expect(r.conflicts[0].theirs).toMatch(/PC version/)
    expect(r.conflicts[0].mine).toMatch(/phone version/)
    const cloud = (await pull(store, UID, ARCHIVE_ID)).state
    expect(cloud.decisions.tripNotes[k1].note).toBe('Synthetic: PC version.') // not overwritten
    expect(cloud.decisions.tripNotes[k2].note).toBe('Synthetic: phone adds this.') // the non-conflicting edit applied
    // recovery: the trader keeps the phone's version, explicitly
    const res = await commit(store, UID, ARCHIVE_ID, { base: r.base, state: ph }, { device: 'phone', now, resolve: { [r.conflicts[0].id]: 'mine' } })
    expect(res).toMatchObject({ ok: true, conflicts: [] })
    expect((await pull(store, UID, ARCHIVE_ID)).state.decisions.tripNotes[k1].note).toBe('Synthetic: phone version.')
  })

  it('different items edited on both devices -> both kept, no conflict; fees too', async () => {
    const { store, pc } = await migrated()
    const a = await pull(store, UID, ARCHIVE_ID), b = await pull(store, UID, ARCHIVE_ID)
    const [k1] = keys(pc)
    expect((await commit(store, UID, ARCHIVE_ID, { base: a.base, state: note(a.state, k1, 'Synthetic: PC.') }, { device: 'pc', now })).conflicts).toEqual([])
    expect((await commit(store, UID, ARCHIVE_ID, { base: b.base, state: setDayFee(b.state, '2026-03-04', 510) }, { device: 'phone', now })).conflicts).toEqual([])
    const s = (await pull(store, UID, ARCHIVE_ID)).state
    expect(s.decisions.tripNotes[k1].note).toBe('Synthetic: PC.')
    expect(s.external.dayFeesCents['2026-03-04']).toBe(510)
    expect(s.external.dayFeesCents['2026-03-03']).toBe(425)
  })

  it('a commit cut off mid-write changes nothing; retrying from the same base succeeds', async () => {
    const { store, pc } = await migrated()
    const a = await pull(store, UID, ARCHIVE_ID)
    const snap = canonical(await store.readAll(UID, ARCHIVE_ID))
    store.failNextCommit()
    await expect(commit(store, UID, ARCHIVE_ID, { base: a.base, state: note(a.state, keys(pc)[0], 'Synthetic: x.') }, { device: 'phone', now })).rejects.toThrow(/network lost/)
    expect(canonical(await store.readAll(UID, ARCHIVE_ID))).toBe(snap)
    expect((await commit(store, UID, ARCHIVE_ID, { base: a.base, state: note(a.state, keys(pc)[0], 'Synthetic: x.') }, { device: 'phone', now })).ok).toBe(true)
  })

  it('a removed note is a tombstone (kept as history), and the removal syncs', async () => {
    const { store, pc } = await migrated()
    const a = await pull(store, UID, ARCHIVE_ID)
    const k1 = keys(pc)[1]
    const d = { ...a.state.decisions, tripNotes: Object.fromEntries(Object.entries(a.state.decisions.tripNotes).filter(([k]) => k !== k1)) }
    expect((await commit(store, UID, ARCHIVE_ID, { base: a.base, state: setDecisions(a.state, d) }, { device: 'phone', now })).ok).toBe(true)
    const all = await store.readAll(UID, ARCHIVE_ID)
    expect(all.records.find((r) => r.kind === 'decisions.tripNotes' && r.key === k1).deleted).toBe(true)
    expect((await pull(store, UID, ARCHIVE_ID)).state.decisions.tripNotes[k1]).toBeUndefined()
  })
})

describe('imports from both devices; Journal identities', () => {
  const extra = toCsv([row({ sym: 'ESH6', buy: '900000000501', sell: '900000000502', bp: '5200.00', sp: '5201.00', pnl: '$50.00', bt: '03/13/2026 10:00:00', st: '03/13/2026 10:05:00' })])
  const meta = (text, name) => ({ importId: sha256Hex(text), fileName: name, accountLabel: 'Eval A', timeZone: 'America/New_York' })
  it('a new import on the phone while the PC edits: both land; the same file from both devices is stored once', async () => {
    const { store, pc } = await migrated()
    const a = await pull(store, UID, ARCHIVE_ID), b = await pull(store, UID, ARCHIVE_ID)
    expect((await commit(store, UID, ARCHIVE_ID, { base: a.base, state: note(a.state, keys(pc)[0], 'Synthetic: PC.') }, { device: 'pc', now })).ok).toBe(true)
    const { addImport } = await import('../review/store.js'), { parsePerformanceCsv } = await import('../review/performance.js')
    const m = meta(extra, 'thu.csv')
    const ph = addImport(b.state, parsePerformanceCsv(extra, m), m).state
    const r = await commit(store, UID, ARCHIVE_ID, { base: b.base, state: ph, pendingImports: [{ text: extra, meta: m }] }, { device: 'phone', now })
    expect(r).toMatchObject({ ok: true, conflicts: [] })
    const s = (await pull(store, UID, ARCHIVE_ID)).state
    expect(s.imports.some((i) => i.importId === m.importId)).toBe(true)
    expect(s.decisions.tripNotes[keys(pc)[0]].note).toBe('Synthetic: PC.')
    // the same file again from the PC: identical file -> nothing new
    const c = await pull(store, UID, ARCHIVE_ID)
    const pc2 = addImport(c.state, parsePerformanceCsv(extra, m), m).state
    expect(canonical(pc2.imports)).toBe(canonical(c.state.imports))
    const evidence = (await store.readAll(UID, ARCHIVE_ID)).evidence.filter((e) => e.importId === m.importId)
    expect(evidence).toHaveLength(1)
  })

  it('the rebuilt history yields exactly the PC’s Journal sync ids (existing Journal entries are found, never added twice)', async () => {
    const store = memoryStore(), pc = clean()
    expect((await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: pc, device: 'pc', now })).ok).toBe(true)
    const phone = (await pull(store, UID, ARCHIVE_ID)).state
    const a = migrationManifest(pc), b = migrationManifest(phone)
    expect(a.journalSyncCount).toBeGreaterThan(0)
    expect(b.journalSyncIds).toBe(a.journalSyncIds)
  })

  it('a different original SYNTHETIC_CSV import order still dedupes rows by fill identity (overlap)', () => {
    const m = migrationManifest(rich())
    expect(m.imports.find((i) => i.fileName === 'wider.csv').alreadyKnown).toBeGreaterThan(0)
    expect(SYNTHETIC_CSV.length).toBeGreaterThan(0)
  })
})
