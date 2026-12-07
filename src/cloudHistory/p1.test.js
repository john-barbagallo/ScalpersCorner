// CLOUD HISTORY P1 — the user-level operations (session.js) on SYNTHETIC histories, in-memory store: migration proven
// first — clean, repeated, interrupted, corrupted and conflicting — plus later updates, boundary answers with provenance,
// the reset guard, usage caps, bounded retry, the read-only second device and the Journal identities.
import { describe, it, expect } from 'vitest'
import { memoryStore } from './memoryStore.js'
import { copyToCloud, updateCloudCopy, openCloudCopy, listCloudCopies, planCopy } from './session.js'
import { pull } from './sync.js'
import { boundaryExtras, boundariesFromExtras, mergeBoundaries } from './boundaries.js'
import { resetGuard, usageMeter, metered, withRetry, CapError } from './guards.js'
import { migrationManifest, parity } from './migration.js'
import { rich, clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { addImport, setDecisions } from '../review/store.js'
import { annotateTrip } from '../review/ideas.js'
import { deriveLab } from '../review/index.js'
import { parsePerformanceCsv } from '../review/performance.js'
import { parseArchive, canonical } from '../review/archive.js'
import { sha256Hex } from '../review/sha256.js'
import { toCsv, row } from '../test/fixtures/review/fixtures.js'

const UID = 'u-synthetic-owner'
let t = Date.parse('2026-11-24T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
const sleep = async () => {}
const k1 = deriveLab(rich()).trips.find((x) => x.accountLabel === 'Eval A').tripKey
const setDecision = (state, _section, _k, text) => setDecisions(state, annotateTrip(state.decisions, k1, { note: text }).decisions)
const NONE = { none: true, generation: 0 }
const K1 = 'flat-v1|Eval A|ES|2026-03-02..2026-03-06|abc', K2 = 'flat-v1|Eval A|ES|2026-03-09..2026-03-13|def', K3 = 'flat-v1|Eval B|ES|2026-03-02..2026-03-06|ghi'
const BOUNDARY = { flat: { [K1]: { coverage: true, coverageAtMs: 1_700_000_000_000, start: true, startAtMs: 1_700_000_000_001 } }, other: { [K2]: { coverage: 'no' }, [K3]: { start: 'unsure', end: 'no' } } }
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v) } return o }
const base = (state, store = memoryStore(), extra = {}) => ({ store, uid: UID, historyId: ARCHIVE_ID, state, baseline: {}, boundary: BOUNDARY, resetMeta: NONE, device: 'pc', now, sleep, ...extra })
const extraCsv = toCsv([row({ sym: 'ESH6', buy: '900000000801', sell: '900000000802', bp: '5300.00', sp: '5301.00', pnl: '$50.00', bt: '03/16/2026 10:00:00', st: '03/16/2026 10:05:00' })])
const extraMeta = { importId: sha256Hex(extraCsv), fileName: 'mon16.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' }
const withExtra = (s) => addImport(s, parsePerformanceCsv(extraCsv, extraMeta), extraMeta).state
// a store that fails like a dropped connection on chosen calls
function flaky(store, failOn) {
  let n = 0
  const wrap = (name) => async (...a) => { n++; if (failOn(n, name)) { const e = new Error('network lost (test)'); e.code = 'unavailable'; throw e } return store[name](...a) }
  return { ...store, ...Object.fromEntries(['getHead', 'listHeads', 'createHead', 'getEvidence', 'createEvidence', 'getChunk', 'createChunk', 'listRecords', 'createRecord', 'readAll', 'commit'].map((k) => [k, wrap(k)])) }
}

describe('P1 migration — proven on synthetic histories first', () => {
  it('a clean copy: verified by reading it back, identical manifest and answers; the PC history is never touched', async () => {
    const pc = deepFreeze(rich()); const before = canonical(pc)
    const steps = []
    const r = await copyToCloud(base(pc, memoryStore(), { onProgress: (p) => steps.push(p) }))
    expect(r).toMatchObject({ ok: true, revision: 1, answers: 3 })
    expect(steps.at(-1).done).toBe(steps.at(-1).total) // progress reaches 100 %
    expect(steps.map((s) => s.done)).toEqual([...steps.keys()].map((i) => i + 1))
    expect(canonical(pc)).toBe(before)
  })
  it('repeated: nothing written the second time, still verified', async () => {
    const store = memoryStore()
    expect((await copyToCloud(base(rich(), store))).ok).toBe(true)
    let writes = 0; const counting = { ...store, createEvidence: async (...a) => { writes++; return store.createEvidence(...a) }, createChunk: async (...a) => { writes++; return store.createChunk(...a) }, createRecord: async (...a) => { writes++; return store.createRecord(...a) } }
    const again = await copyToCloud(base(rich(), counting))
    expect(again).toMatchObject({ ok: true, already: true }); expect(writes).toBe(0)
  })
  it('interrupted: a dropped connection is retried (bounded); a lasting one leaves nothing visible and resumes later', async () => {
    const store = memoryStore()
    // one transient drop on the 6th call: retried, completes
    const r1 = await copyToCloud(base(rich(), flaky(store, (n) => n === 6)))
    expect(r1.ok).toBe(true)
    // a lasting outage after 10 calls: stops after the retries, nothing listed as a history
    const s2 = memoryStore()
    const r2 = await copyToCloud(base(rich(), flaky(s2, (n) => n > 10)))
    expect(r2).toMatchObject({ ok: false, interrupted: true })
    expect(await listCloudCopies({ store: s2, uid: UID })).toMatchObject({ ok: true, copies: [], unfinished: 1 })
    expect((await openCloudCopy({ store: s2, uid: UID, historyId: ARCHIVE_ID })).ok).toBe(false)
    // back online: the same copy resumes and verifies
    expect(await copyToCloud(base(rich(), s2))).toMatchObject({ ok: true, revision: 1 })
  })
  it('corrupted: a damaged part in the cloud is never opened as valid, and a repeat copy reports it', async () => {
    const store = memoryStore()
    expect((await copyToCloud(base(rich(), store))).ok).toBe(true)
    const [k, c] = [...[...store._db.values()][0].chunks.entries()][0]
    ;[...store._db.values()][0].chunks.set(k, { ...c, data: c.data.replace('Eval', 'Evil') })
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(o.ok).toBe(false); expect(o.error).toMatch(/damaged|fingerprint/)
    expect((await copyToCloud(base(rich(), store))).ok).toBe(false)
  })
  it('conflicting: a different cloud copy of the same history is never overwritten by a migration', async () => {
    const store = memoryStore()
    expect((await copyToCloud(base(rich(), store))).ok).toBe(true)
    const r = await copyToCloud(base(setDecision(rich(), 'tripNotes', 'x', 'other text'), store))
    expect(r).toMatchObject({ ok: false, conflict: true })
  })
  it('rollback: archiving or dropping the cloud copy changes nothing on the PC (the PC record is the original)', async () => {
    const pc = deepFreeze(rich()); const fp = sha256Hex(canonical(pc))
    const store = memoryStore()
    expect((await copyToCloud(base(pc, store))).ok).toBe(true)
    store._db.clear() // the whole cloud copy gone (rollback = delete it server-side, or a reset)
    expect(sha256Hex(canonical(pc))).toBe(fp)
    expect(await listCloudCopies({ store, uid: UID })).toMatchObject({ ok: true, copies: [] })
  })
})

describe('P1 later updates from the PC — three-way, never last-write-wins', () => {
  it('a new import (no CSV text needed), a note and a changed answer go up; parity holds after', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(rich(), store))
    const pc2 = setDecision(withExtra(rich()), 'tripNotes', 'k1', 'reviewed')
    const b2 = { ...BOUNDARY, other: { ...BOUNDARY.other, [K2]: { coverage: 'unsure' } } }
    const u = await updateCloudCopy({ ...base(pc2, store), boundary: b2, base: c.base })
    expect(u).toMatchObject({ ok: true, revision: 2 })
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(parity(migrationManifest(pc2, { archiveId: ARCHIVE_ID }), o.manifest)).toEqual([])
    expect(o.boundaries.other[K2]).toEqual({ coverage: 'unsure' })
  })
  it('a stored base is compact (revisions + hashes only, no trading text)', async () => {
    const c = await copyToCloud(base(rich()))
    const s = JSON.stringify(c.base)
    expect(s).not.toMatch(/Eval A|tripNotes"\s*:\s*\{/)
    expect(Object.values(c.base.records).every((b) => Object.keys(b).sort().join() === 'h,rev')).toBe(true)
  })
  it('two PCs edit the same note offline: the later one gets a conflict with both values; resolving keeps the choice', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(rich(), store))
    const a = setDecision(rich(), 'tripNotes', 'k1', 'from PC A'), b = setDecision(rich(), 'tripNotes', 'k1', 'from PC B')
    expect((await updateCloudCopy({ ...base(a, store), base: c.base })).ok).toBe(true)
    const rb = await updateCloudCopy({ ...base(b, store), base: c.base, device: 'pc-b' })
    expect(rb).toMatchObject({ ok: true, partial: true })
    expect(rb.conflicts).toHaveLength(1)
    expect(rb.conflicts[0].theirs).toMatch(/from PC A/); expect(rb.conflicts[0].mine).toMatch(/from PC B/)
    expect(rb.base).toBeUndefined() // review HIGH 2: no new base while a conflict is open
    // "Keep the cloud's": nothing of it is sent; this PC still holds its own text, so the copy is honestly NOT identical
    const keep = await updateCloudCopy({ ...base(b, store), base: c.base, resolve: { [rb.conflicts[0].id]: 'theirs' } })
    expect(keep).toMatchObject({ ok: false }); expect(keep.parity.length).toBeGreaterThan(0); expect(keep.base).toBeUndefined()
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(parseArchive(o.text).restored.state.decisions.tripNotes[k1].note).toBe('from PC A')
    // the next send without a choice: still a conflict — never a silent overwrite
    const again = await updateCloudCopy({ ...base(b, store), base: c.base, device: 'pc-b' })
    expect(again).toMatchObject({ ok: true, partial: true }); expect(again.conflicts).toHaveLength(1)
    // "Keep this device's" (explicit): sent, verified identical, a new base
    const mine = await updateCloudCopy({ ...base(b, store), base: c.base, resolve: { [again.conflicts[0].id]: 'mine' } })
    expect(mine).toMatchObject({ ok: true }); expect(mine.base).toBeTruthy()
  })
  it('review HIGH 1: another device’s change is never undone by a later send of this device', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(rich(), store))
    // PC-B adds a note; PC-A sends with nothing changed: NOT identical, and no base comes back
    expect((await updateCloudCopy({ ...base(setDecision(rich(), 'tripNotes', 'k1', 'B note'), store), base: c.base, device: 'pc-b' })).ok).toBe(true)
    const a1 = await updateCloudCopy({ ...base(rich(), store), base: c.base })
    expect(a1).toMatchObject({ ok: false }); expect(a1.base).toBeUndefined()
    // PC-A sends again with its (unchanged) base: B's note stays
    await updateCloudCopy({ ...base(rich(), store), base: c.base })
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(parseArchive(o.text).restored.state.decisions.tripNotes[k1].note).toBe('B note')
  })
  it('review MEDIUM: answers to questions this history no longer asks are never removed by a send', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(rich(), store))
    const u = await updateCloudCopy({ ...base(rich(), store), base: c.base, boundary: { flat: {}, other: {}, keys: [] } })
    expect(u.ok).toBe(true)
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(Object.keys(o.boundaries.flat).length + Object.keys(o.boundaries.other).length).toBe(3)
  })
  it('review MEDIUM: an answer-only change reaches the phone (the revision is compared, not only the history hash)', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(rich(), store))
    const o1 = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    const K4 = 'flat-v1|Eval A|ES|2026-03-16..2026-03-20|jkl'
    expect((await updateCloudCopy({ ...base(rich(), store), base: c.base, boundary: { ...BOUNDARY, other: { ...BOUNDARY.other, [K4]: { end: 'no' } } } })).ok).toBe(true)
    const o2 = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID, known: { payloadSha256: o1.payloadSha256, revision: o1.revision } })
    expect(o2.unchanged).toBeUndefined(); expect(o2.boundaries.other[K4]).toEqual({ end: 'no' })
  })
  it('review LOW: one malformed answer record is dropped on its own; the copy still opens', async () => {
    const store = memoryStore()
    await copyToCloud(base(rich(), store))
    const x = [...store._db.values()][0]; const [id, r] = [...x.records.entries()].find(([k]) => k.startsWith('x.'))
    x.records.set(id, { ...r, json: '{bad' })
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(o.ok).toBe(true)
  })
  it('files added elsewhere since this PC last synced: its own new file is refused, nothing written', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(rich(), store))
    expect((await updateCloudCopy({ ...base(withExtra(rich()), store), base: c.base })).ok).toBe(true)
    const other = toCsv([row({ sym: 'ESH6', buy: '900000000901', sell: '900000000902', bp: '5300.00', sp: '5302.00', pnl: '$100.00', bt: '03/17/2026 10:00:00', st: '03/17/2026 10:05:00' })])
    const m2 = { ...extraMeta, importId: sha256Hex(other), fileName: 'tue17.csv' }
    const stale = addImport(rich(), parsePerformanceCsv(other, m2), m2).state
    const r = await updateCloudCopy({ ...base(stale, store), base: c.base })
    expect(r).toMatchObject({ ok: false, importsMoved: true })
  })
})

describe('P1 export-boundary answers with provenance', () => {
  it('Yes, No and Not sure all travel, each with its provenance; only this history’s questions when keys are given', () => {
    const x = boundaryExtras({ ...BOUNDARY, keys: [K1, K2] })
    expect(x.map((e) => e.value.checkKey)).toEqual([K1, K2])
    const back = boundariesFromExtras(x.map((e) => ({ ...e, device: 'pc', rev: 3 })))
    expect(back.flat[K1]).toEqual(BOUNDARY.flat[K1]); expect(back.other[K2]).toEqual({ coverage: 'no' })
    expect(back.provenance[K1]).toEqual({ verifiedBy: 'owner', device: 'pc', revision: 3, answeredAtMs: 1_700_000_000_001 })
    expect(back.provenance[K2]).toEqual({ verifiedBy: 'owner', device: 'pc', revision: 3, answeredAtMs: null })
  })
  it('out-of-shape answers are dropped (fail closed); a forged record key is ignored', () => {
    const x = boundaryExtras({ flat: { [K1]: { coverage: 'yes' } }, other: { [K2]: { coverage: 'maybe' } } })
    expect(x).toEqual([])
    const good = boundaryExtras({ ...BOUNDARY })[0]
    expect(boundariesFromExtras([{ ...good, key: 'f'.repeat(40) }]).flat).toEqual({})
  })
  it('merging into a device: added only where it has no answer; a different local answer is kept and reported', () => {
    const cloud = boundariesFromExtras(boundaryExtras({ ...BOUNDARY }))
    const m = mergeBoundaries({ flat: {}, other: { [K3]: { start: 'no' } } }, cloud)
    expect(m.added.sort()).toEqual([K1, K2].sort())
    expect(m.differing).toEqual([K3]); expect(m.other[K3]).toEqual({ start: 'no' })
  })
})

describe('P1 reset guard (no silent resurrection)', () => {
  const done = { generation: 2, state: 'done', cutoffAt: '2026-11-20T00:00:00.000Z' }
  it('unreadable or unfinished reset state: nothing is copied', async () => {
    expect(await copyToCloud(base(rich(), memoryStore(), { resetMeta: { unavailable: true } }))).toMatchObject({ ok: false, blocked: 'unavailable' })
    expect(await copyToCloud(base(rich(), memoryStore(), { resetMeta: { generation: 3, state: 'running' } }))).toMatchObject({ ok: false, blocked: 'running' })
  })
  it('pre-reset trades need the owner’s explicit re-import; then the head says so (resetAck)', async () => {
    const store = memoryStore()
    const r = await copyToCloud(base(rich(), store, { resetMeta: done }))
    expect(r.ok).toBe(false); expect(r.needsReimport).toMatchObject({ generation: 2 })
    expect(await listCloudCopies({ store, uid: UID })).toMatchObject({ copies: [], unfinished: 0 }) // nothing at all written
    expect(await copyToCloud(base(rich(), store, { resetMeta: done, ack: { reimport: 1 } }))).toMatchObject({ ok: false }) // an ack for another reset does not count
    expect(await copyToCloud(base(rich(), store, { resetMeta: done, ack: { reimport: 2 } }))).toMatchObject({ ok: true })
    expect((await store.getHead(UID, ARCHIVE_ID)).resetAck).toBe(2)
  })
  it('trades only from after the cutoff copy without a question', () => {
    expect(resetGuard({ ...done, cutoffAt: '2026-01-01T00:00:00.000Z' }, rich())).toMatchObject({ ok: true, resetAck: 2, preResetRows: 0 })
  })
})

describe('P1 usage guardrails and bounded retry', () => {
  it('the meter counts reads and writes per UTC day, refuses at the cap, and starts again the next day', async () => {
    let ms = Date.parse('2026-11-24T23:00:00Z'); const mem = new Map()
    const m = usageMeter({ storage: { get: (k) => mem.get(k) ?? null, set: (k, v) => mem.set(k, v) }, now: () => ms, caps: { reads: 50, writes: 20 } })
    const s = metered(memoryStore(), m)
    await s.createHead(UID, ARCHIVE_ID, { schema: 1, archiveId: ARCHIVE_ID, device: 'pc', revision: 0, status: 'uploading' })
    await s.getHead(UID, ARCHIVE_ID)
    expect(m.used()).toMatchObject({ reads: 1, writes: 1 })
    m.add('writes', 19)
    await expect(s.createRecord(UID, ARCHIVE_ID, 'a~b', {})).rejects.toBeInstanceOf(CapError)
    ms += 2 * 3600_000 // next UTC day
    expect(m.used()).toMatchObject({ reads: 0, writes: 0 })
  })
  it('two meters on the same key (panel + sync engine) add up instead of overwriting each other', () => {
    const mem = new Map(); const storage = { get: (k) => mem.get(k) ?? null, set: (k, v) => mem.set(k, v) }
    const a = usageMeter({ storage, key: 'k' }), b = usageMeter({ storage, key: 'k' })
    a.add('reads', 11); b.add('writes', 7); a.add('reads', 1)
    expect(usageMeter({ storage, key: 'k' }).used()).toMatchObject({ reads: 12, writes: 7 })
  })
  it('a copy larger than what is left today is refused before anything is written', async () => {
    const m = usageMeter({ caps: { reads: 15_000, writes: 10 } })
    const store = memoryStore()
    const plan = planCopy({ state: rich(), historyId: ARCHIVE_ID, boundary: BOUNDARY, meter: m })
    expect(plan.withinToday).toBe(false)
    expect(await copyToCloud(base(rich(), store, { meter: m }))).toMatchObject({ ok: false })
    expect(await store.getHead(UID, ARCHIVE_ID)).toBeNull()
  })
  it('only transient errors are retried, a bounded number of times', async () => {
    let n = 0
    await expect(withRetry(async () => { n++; const e = new Error('no'); e.code = 'permission-denied'; throw e }, { sleep })).rejects.toThrow('no')
    expect(n).toBe(1)
    n = 0
    await expect(withRetry(async () => { n++; const e = new Error('down'); e.code = 'unavailable'; throw e }, { sleep, delays: [1, 1, 1] })).rejects.toThrow('down')
    expect(n).toBe(4)
  })
})

describe('P1 second device (read-only)', () => {
  it('opens the exact history file; unchanged after a single read when it already holds this version', async () => {
    const store = memoryStore()
    const c = await copyToCloud(base(clean(), store))
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    expect(o.ok).toBe(true)
    const restored = parseArchive(o.text)
    expect(restored.error).toBeUndefined()
    expect(parity(migrationManifest(clean(), { archiveId: ARCHIVE_ID }), migrationManifest(restored.restored.state, { archiveId: ARCHIVE_ID }))).toEqual([])
    let reads = 0; const counting = { ...store, getHead: async (...a) => { reads++; return store.getHead(...a) }, readAll: async (...a) => { reads += 100; return store.readAll(...a) } }
    expect(await openCloudCopy({ store: counting, uid: UID, historyId: ARCHIVE_ID, known: { payloadSha256: c.payloadSha256, revision: c.revision } })).toMatchObject({ ok: true, unchanged: true })
    expect(reads).toBe(1)
  })
  it('Journal: the phone’s copy has the same Journal identities as the PC (no double counting anywhere)', async () => {
    const store = memoryStore()
    await copyToCloud(base(clean(), store))
    const o = await openCloudCopy({ store, uid: UID, historyId: ARCHIVE_ID })
    const pcM = migrationManifest(clean(), { archiveId: ARCHIVE_ID })
    expect(pcM.journalSyncCount).toBeGreaterThan(0)
    expect(o.manifest.journalSyncIds).toBe(pcM.journalSyncIds)
  })
  it('an unfinished upload is never listed or opened as a history', async () => {
    const store = memoryStore()
    await copyToCloud(base(rich(), flaky(store, (n) => n > 4)))
    const l = await listCloudCopies({ store, uid: UID })
    expect(l.copies).toEqual([])
    expect((await pull(store, UID, ARCHIVE_ID)).ok).toBe(false)
  })
})
