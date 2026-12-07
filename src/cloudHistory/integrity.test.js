// SC-R2 — cloud synchronization integrity (audit SC-001, 010, 011, 012, 013, 038) over a store that refuses what the rules
// refuse. SYNTHETIC histories only. Against the rules themselves: integrity.emulator.js, newFiles.emulator.js.
import { describe, it, expect } from 'vitest'
import { memoryStore } from './memoryStore.js'
import { memoryKV, cachedReader } from './cache.js'
import { upload, pull, commit } from './sync.js'
import { planCopy, copyToCloud, enableSync } from './session.js'
import { readLink, writeLink, linkKey, readOutbox, outboxKey } from './linkStore.js'
import { migrationManifest, parity } from './migration.js'
import { historyChannelName } from '../review/storageScope.js'
import { rich, clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { UID, SCOPE, LOCAL, NONE, now, k1, k2, note, addFile, addFiles, device, pcOn, phoneOn } from '../test/fixtures/cloudDevice.js'
import { setReportedTrades, setDayFee, setDecisions } from '../review/store.js'
import { readReportedTrades, buildReportedRecord } from '../review/reportedTrades.js'
import { ntTradesCsv } from '../test/fixtures/ntTradesSynthetic.js'

const hex = (c) => c.repeat(64)
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const sleep = async () => {}
const lost = () => Object.assign(new Error('network lost (test)'), { code: 'unavailable' })
const copyOpts = (store, state, x = {}) => ({ store, uid: UID, historyId: ARCHIVE_ID, state, baseline: {}, boundary: { flat: {}, other: {}, keys: [] }, resetMeta: NONE, device: 'pc', now, sleep, ...x })
const claims = new WeakMap() // per store: the start this device remembers (linkStore uploadKey in the app)
const claimOf = (s) => { if (!claims.has(s)) claims.set(s, { at: null, get() { return this.at }, set(v) { this.at = v; return true } }); return claims.get(s) }
const up = (s, state, x = {}) => upload(s, { uid: UID, historyId: ARCHIVE_ID, state, device: 'pc', now, claim: claimOf(s), ...x })
const same = (a, b) => parity(migrationManifest(a, { archiveId: ARCHIVE_ID }), migrationManifest(b, { archiveId: ARCHIVE_ID }))
const cloudState = async (s) => (await pull(s, UID, ARCHIVE_ID)).state
const saved = (d) => d.bus(historyChannelName(SCOPE, LOCAL)).postMessage({ type: 'committed', localRevision: 9, tabId: 'lab-tab' })
const reportOf = (n) => {
  const at = (h, i) => `11/2/2026 ${h}:${String(i % 60).padStart(2, '0')}:${String(Math.floor(i / 60) * 10).padStart(2, '0')} AM`
  const rows = Array.from({ length: n }, (_, i) => ({ inst: 'MES 12-26', pos: 'Long', qty: 1, ep: '6000', xp: '6004', et: at(10, i), xt: at(11, i), comm: 124 }))
  return buildReportedRecord(readReportedTrades(ntTradesCsv(rows), { timeZone: 'America/New_York' }).draft, { account: 'SimSynthetic1', fileName: 'big-report.csv', savedAt: now() }).record
}

describe('the in-memory store refuses what the rules refuse', () => {
  async function ready() { const s = memoryStore(); expect((await up(s, clean())).ok).toBe(true); return s }
  const next = async (s, x = {}) => { const h = await s.getHead(UID, ARCHIVE_ID); return { expectRevision: h.revision, head: { ...h, revision: h.revision + 1, ...x }, records: [] } }
  const ev = (id, x = {}) => ({ id, importId: hex('1'), accountLabel: 'Eval A', bytes: 1, sha256: id, chunkCount: 1, device: 'pc', ...x })
  it('a head update lists at most 3 new files, each existing, never a duplicate, never one fewer', async () => {
    const s = await ready(), ids = ['a', 'b', 'c', 'd'].map(hex)
    for (const id of ids) await s.createEvidence(UID, ARCHIVE_ID, ev(id))
    const o = (await s.getHead(UID, ARCHIVE_ID)).importOrder
    await denied(s.commit(UID, ARCHIVE_ID, await next(s, { importOrder: [...o, ...ids] })))
    await denied(s.commit(UID, ARCHIVE_ID, await next(s, { importOrder: [...o, hex('e')] })))
    await denied(s.commit(UID, ARCHIVE_ID, await next(s, { importOrder: [...o, o[0]] })))
    await denied(s.commit(UID, ARCHIVE_ID, await next(s, { importOrder: o.slice(1) })))
    await denied(s.commit(UID, ARCHIVE_ID, await next(s, { importOrder: [...o].reverse() })))
    await denied(s.commit(UID, ARCHIVE_ID, await next(s, { revision: 9 })))
    expect(await s.commit(UID, ARCHIVE_ID, await next(s, { importOrder: [...o, ...ids.slice(0, 3)] }))).toEqual({ ok: true })
  })
  it('records: 60,000 characters yes, 60,001 no; nothing outside a head revision; evidence and parts within their declaration', async () => {
    const s = await ready(), h = await s.getHead(UID, ARCHIVE_ID)
    const data = (json) => ({ rid: 'k~x', kind: 'k', key: 'x', json, rev: 1, headRev: h.revision + 1, deleted: false, device: 'pc' })
    const w = async (json) => ({ ...(await next(s)), records: [{ id: 'k~x', expectRev: 0, data: data(json) }] })
    await denied(s.commit(UID, ARCHIVE_ID, await w('x'.repeat(60001))))
    await denied(s.createRecord(UID, ARCHIVE_ID, 'k~x', data('1')))
    await denied(s.createChunk(UID, ARCHIVE_ID, hex('f'), { i: 0, data: 'x', sha256: hex('0') }))
    await denied(s.createChunk(UID, ARCHIVE_ID, h.importOrder[0], { i: 99, data: 'x', sha256: hex('0') }))
    await denied(s.createEvidence(UID, ARCHIVE_ID, ev('short')))
    const other = 'th-' + 'd'.repeat(32)
    await denied(s.createHead(UID, other, { schema: 1, archiveId: other, status: 'ready', revision: 3, device: 'pc' }))
    expect(await s.commit(UID, ARCHIVE_ID, await w('x'.repeat(60000)))).toEqual({ ok: true })
  })
})

describe('SC-001 — any number of new files since the last sync', () => {
  for (const n of [1, 3, 4, 10, 31]) {
    it(`${n} new file(s): at most 3 per head revision, each step a complete history`, async () => {
      const s = memoryStore(); await up(s, rich())
      const p = await pull(s, UID, ARCHIVE_ID), seen = []
      const spy = { ...s, commit: async (...a) => { const r = await s.commit(...a); if (r.ok) seen.push((await pull(s, UID, ARCHIVE_ID)).ok); return r } }
      const state = note(addFiles(p.state, 0, n), 'written with the new files')
      const r = await commit(spy, UID, ARCHIVE_ID, { base: p.base, state, baseline: {} }, { device: 'pc', now })
      expect(r).toMatchObject({ ok: true, conflicts: [] })
      expect(same(await cloudState(s), state)).toEqual([])
      expect(seen).toEqual(Array(Math.ceil(n / 3)).fill(true))
      expect(r.applied).toHaveLength(1)
    })
  }
  it('stopped between two steps: the cloud holds a complete smaller history, the device all of it; the next round finishes', async () => {
    const s = memoryStore(), pc = await pcOn(s)
    await pc.save(note(addFiles((await pc.read()).state, 0, 8), 'with files'))
    let n = 0
    const cut = { ...s, commit: async (...a) => { if (++n === 2) throw lost(); return s.commit(...a) } }
    const sy = pc.sync({ store: cut }); await sy.syncNow()
    expect(sy.state.phase).toBe('offline')
    expect((await cloudState(s)).imports).toHaveLength(rich().imports.length + 3)
    expect((await pc.read()).state.imports).toHaveLength(rich().imports.length + 8)
    await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] })
    expect(same(await cloudState(s), (await pc.read()).state)).toEqual([])
  })
  it('another device edits and imports between two steps: nothing is lost on either side', async () => {
    const s = memoryStore(), pc = await pcOn(s), ph = await phoneOn(s)
    let st = (await pc.read()).state; for (let i = 0; i < 7; i++) st = pc.import(st, i)
    await pc.save(note(st, 'PC note'))
    await ph.save(note(ph.import((await ph.read()).state, 50), 'phone note', k2))
    let n = 0
    const mid = { ...s, commit: async (...a) => { const r = await s.commit(...a); if (++n === 1) await ph.sync().syncNow(); return r } }
    const sy = pc.sync({ store: mid }); await sy.syncNow(); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] })
    const sp = ph.sync(); await sp.syncNow()
    expect(sp.state.phase).toBe('idle')
    const a = (await pc.read()).state, b = (await ph.read()).state
    expect(same(a, b)).toEqual([])
    expect(a.imports).toHaveLength(rich().imports.length + 8)
    expect([a.decisions.tripNotes[k1].note, a.decisions.tripNotes[k2].note]).toEqual(['PC note', 'phone note'])
    expect(readOutbox(pc.get(outboxKey(SCOPE, LOCAL)))).toEqual({})
  })
  it('a device far behind catches up in one round', async () => {
    const s = memoryStore(), pc = await pcOn(s), ph = await phoneOn(s)
    for (let i = 0; i < 4; i++) { await pc.save(note(addFiles((await pc.read()).state, i * 5, 5), `round ${i}`)); await pc.sync().syncNow() }
    const sp = ph.sync(); await sp.syncNow()
    expect(sp.state.phase).toBe('idle'); expect(same((await pc.read()).state, (await ph.read()).state)).toEqual([])
  })
  it('three devices import and edit at once: all converge', async () => {
    const s = memoryStore(), all = [await pcOn(s), await phoneOn(s), await phoneOn(s, 'tablet')]
    const edit = [(st) => note(st, 'one'), (st) => note(st, 'two', k2), (st) => setDayFee(st, '2026-03-04', 333)]
    for (const [i, d] of all.entries()) { let st = (await d.read()).state; for (let j = 0; j < 4; j++) st = d.import(st, 100 + i * 10 + j); await d.save(edit[i](st)) }
    for (let r = 0; r < 2; r++) for (const d of all) { const sy = d.sync(); await sy.syncNow(); expect(sy.state.phase).toBe('idle') }
    const [a, b, c] = await Promise.all(all.map(async (d) => (await d.read()).state))
    expect(same(a, b)).toEqual([]); expect(same(a, c)).toEqual([])
    expect(a.imports).toHaveLength(rich().imports.length + 12)
  })
})

describe('SC-010 — sizes are checked before anything is sent, and the item is named', () => {
  const big = () => setReportedTrades(rich(), [reportOf(100)])
  it('the copy plan names the report and its size; nothing is created', async () => {
    const r = planCopy({ state: big(), historyId: ARCHIVE_ID, now })
    expect(r.ok).toBe(false); expect(r.error).toMatch(/big-report\.csv/); expect(r.error).toMatch(/[\d,]+ characters.*60,000/)
    const s = memoryStore()
    expect(await copyToCloud(copyOpts(s, big()))).toMatchObject({ ok: false }); expect(await s.getHead(UID, ARCHIVE_ID)).toBeFalsy()
    expect(await up(s, big())).toMatchObject({ ok: false }); expect(await s.getHead(UID, ARCHIVE_ID)).toBeFalsy()
  })
  it('a later sync sends no part of it, names it, keeps it on the device, and goes on by itself once it is removed', async () => {
    const s = memoryStore(), pc = await pcOn(s)
    await pc.save(addFiles(big(), 0, 4))
    const sy = pc.sync(); await sy.start()
    expect(sy.state.phase).toBe('stopped'); expect(sy.state.message).toMatch(/big-report\.csv/)
    expect((await s.getHead(UID, ARCHIVE_ID)).revision).toBe(1)
    expect((await s.readAll(UID, ARCHIVE_ID)).evidence).toHaveLength(rich().imports.length)
    expect((await pc.read()).state.reportedTrades).toHaveLength(1)
    await pc.save(setReportedTrades((await pc.read()).state, []))
    saved(pc)
    const due = pc.timers.filter((x) => x.ms === 8000).at(-1); expect(due).toBeTruthy()
    due.f(); await sy.settled()
    expect(sy.state.phase).toBe('idle'); expect((await cloudState(s)).imports).toHaveLength(rich().imports.length + 4)
    sy.stop()
  })
  it('a key is measured as sent: 400 characters in the record, 1,400 in its encoded id', async () => {
    const { sizeProblems } = await import('./limits.js')
    const one = (key) => ({ head: { shape: {}, orphanConflicts: [], checkpoint: {}, importOrder: [] }, evidence: [], records: [{ kind: 'decisions.tripNotes', key, json: '1' }] })
    expect(sizeProblems(one('k'.repeat(400)))).toEqual([])
    expect(sizeProblems(one('k'.repeat(401)))[0].text).toMatch(/trade note.*401 characters.*400/)
    expect(sizeProblems(one('€'.repeat(300)))[0].text).toMatch(/trade note.*1,400/)
  })
})

describe('SC-011 — an incomplete read never becomes a cache, and sending recovers by itself', () => {
  async function incomplete() {
    const s = memoryStore(), kv = memoryKV()
    await up(s, rich())
    const p = await pull(s, UID, ARCHIVE_ID)
    await cachedReader(s, kv).readAll(UID, ARCHIVE_ID)
    const before = await kv.get(`${UID}/${ARCHIVE_ID}`)
    await commit(s, UID, ARCHIVE_ID, { base: p.base, state: note(p.state, 'other device'), baseline: {} }, { device: 'phone', now })
    const off = cachedReader({ ...s, listRecordsSince: async () => [], readAll: async (...a) => ({ ...(await s.readAll(...a)), records: [] }) }, kv)
    expect((await pull({ ...s, readAll: off.readAll }, UID, ARCHIVE_ID)).ok).toBe(false)
    return { s, kv, p, before }
  }
  it('after one incomplete read the next commit passes (the audit script)', async () => {
    const { s, kv, p } = await incomplete()
    const r = await commit({ ...s, readAll: cachedReader(s, kv).readAll }, UID, ARCHIVE_ID, { base: p.base, state: addFile(p.state, 1), baseline: {} }, { device: 'pc', now })
    expect(r).toMatchObject({ ok: true, conflicts: [] })
  })
  it('nothing incomplete is kept', async () => {
    const { kv } = await incomplete()
    const c = await kv.get(`${UID}/${ARCHIVE_ID}`)
    expect(c === null || c.revision === 1).toBe(true)
  })
  it('a cache an older build already spoiled recovers too', async () => {
    const { s, kv, before } = await incomplete()
    await kv.set(`${UID}/${ARCHIVE_ID}`, { ...before, revision: 2 }) // revision 2 claimed, its record missing
    expect((await pull({ ...s, readAll: cachedReader(s, kv).readAll }, UID, ARCHIVE_ID)).ok).toBe(true)
  })
  it('a head that moves during a read is read again, not reported as damaged', async () => {
    const s = memoryStore(); await up(s, rich())
    const p = await pull(s, UID, ARCHIVE_ID), kv = memoryKV(); await cachedReader(s, kv).readAll(UID, ARCHIVE_ID)
    const c = await commit(s, UID, ARCHIVE_ID, { base: p.base, state: note(p.state, 'before the read'), baseline: {} }, { device: 'phone', now })
    let moved = false
    const racing = { ...s, getHead: async (...a) => { const h = await s.getHead(...a); if (!moved) { moved = true; await commit(s, UID, ARCHIVE_ID, { base: c.base, state: note(p.state, 'during the read'), baseline: {} }, { device: 'phone', now }) } return h } }
    const q = await pull({ ...racing, readAll: cachedReader(racing, kv).readAll }, UID, ARCHIVE_ID)
    expect(q.ok).toBe(true); expect(q.state.decisions.tripNotes[k1].note).toBe('during the read')
  })
})

describe('SC-012 — an interrupted first copy resumes after an edit to something already sent', () => {
  const edited = (s) => {
    const tripNotes = { ...s.decisions.tripNotes }, other = Object.keys(tripNotes).find((k) => k !== k1)
    delete tripNotes[other]
    return setDayFee(note(setDecisions(s, { ...s.decisions, tripNotes }), 'edited after the interruption'), '2026-03-03', 999)
  }
  it('interrupted at every step, edited (changed, removed), resumed: the edited history, complete', async () => {
    const start = note(rich(), 'first')
    let at = 0
    for (; ; at++) {
      const s = memoryStore()
      let done = false
      try { done = (await up(s, start, { interruptAfter: at })).ok } catch { /* interrupted */ }
      if (done) break
      const r = await up(s, edited(start))
      expect(r.ok, `step ${at}: ${r.error}`).toBe(true)
      expect(same(await cloudState(s), edited(start)), `step ${at}`).toEqual([])
    }
    expect(at).toBeGreaterThan(5)
  })
  it('the last step lost too, and an answer changed: finished with the new answer', async () => {
    const s = memoryStore(), K = 'flat-v1|Eval A|ES|2026-03-02..2026-03-06|abc'
    const x = (c) => [{ kind: 'x.boundary', key: 'k', value: { checkKey: K, other: { coverage: c } } }]
    s.failNextCommit()
    await expect(up(s, rich(), { extras: x('no') })).rejects.toThrow()
    expect((await up(s, note(rich(), 'later'), { extras: x('unsure') })).ok).toBe(true)
    const p = await pull(s, UID, ARCHIVE_ID)
    expect(p.state.decisions.tripNotes[k1].note).toBe('later'); expect(p.extras[0].value.other.coverage).toBe('unsure')
  })
  it('what ANOTHER device left unfinished is never replaced', async () => {
    const s = memoryStore(); s.failNextCommit()
    await expect(up(s, note(rich(), 'theirs'), { claim: { get: () => null, set: () => true } })).rejects.toThrow() // the same label, another device
    const before = JSON.stringify(await s.readAll(UID, ARCHIVE_ID))
    expect(await up(s, note(rich(), 'mine'))).toMatchObject({ ok: false, conflict: true })
    expect(JSON.stringify(await s.readAll(UID, ARCHIVE_ID))).toBe(before)
  })
})

describe('SC-013 — the link names the history that was checked', () => {
  const opts = (s, d, sha, current) => ({ ...copyOpts(s, rich()), scope: SCOPE, localId: LOCAL, get: d.get, set: d.set, localSha: sha, current })
  const pair = async () => { const s = memoryStore(), d = device('pc', s); return { s, d, sha: await d.save(rich()) } }
  it('an import between Check and confirm is refused, nothing sent, no link', async () => {
    const { s, d, sha } = await pair()
    const r = await enableSync(opts(s, d, sha, async () => ({ localId: LOCAL, historyId: ARCHIVE_ID, payloadSha256: hex('9') })))
    expect(r).toMatchObject({ ok: false, stale: true }); expect(await s.getHead(UID, ARCHIVE_ID)).toBeFalsy(); expect(d.get(linkKey(SCOPE, LOCAL))).toBeNull()
  })
  it('another history chosen (before, or while the copy runs): no link', async () => {
    const { s, d, sha } = await pair()
    expect(await enableSync(opts(s, d, sha, async () => ({ localId: 'h-other', historyId: ARCHIVE_ID, payloadSha256: sha })))).toMatchObject({ ok: false, stale: true })
    let n = 0
    const r = await enableSync(opts(s, d, sha, async () => (++n === 1 ? { localId: LOCAL, historyId: ARCHIVE_ID, payloadSha256: sha } : { localId: 'h-other', historyId: 'th-' + 'e'.repeat(32), payloadSha256: sha })))
    expect(r).toMatchObject({ ok: false, stale: true }); expect(d.get(linkKey(SCOPE, LOCAL))).toBeNull()
  })
  it('an edit while the copy runs is not lost: it is linked and sent by the next round', async () => {
    const { s, d, sha } = await pair()
    let n = 0
    const r = await enableSync(opts(s, d, sha, async () => (++n === 1 ? { localId: LOCAL, historyId: ARCHIVE_ID, payloadSha256: sha } : { localId: LOCAL, historyId: ARCHIVE_ID, payloadSha256: await d.save(note(rich(), 'typed during the copy')) })))
    expect(r.ok).toBe(true)
    const sy = d.sync(); await sy.syncNow()
    expect(sy.state.phase).toBe('idle'); expect((await cloudState(s)).decisions.tripNotes[k1].note).toBe('typed during the copy')
  })
  it('a link this browser cannot store is an error, never "on"', async () => {
    const { s, d, sha } = await pair()
    const r = await enableSync({ ...opts(s, d, sha, async () => ({ localId: LOCAL, historyId: ARCHIVE_ID, payloadSha256: sha })), set: () => false })
    expect(r.ok).toBe(false); expect(r.error).toMatch(/storage/)
  })
  it('turned off during a round: nothing more is sent, the link does not come back', async () => {
    const s = memoryStore(), pc = await pcOn(s); await pc.save(note((await pc.read()).state, 'x'))
    const hook = { ...s, getHead: async (...a) => { const h = await s.getHead(...a); pc.set(linkKey(SCOPE, LOCAL), null); return h } }
    const sy = pc.sync({ store: hook }); await sy.syncNow()
    expect(sy.state.phase).toBe('off'); expect((await s.getHead(UID, ARCHIVE_ID)).revision).toBe(1); expect(pc.get(linkKey(SCOPE, LOCAL))).toBeNull()
  })
})

describe('SC-038 and recovery of a round', () => {
  const linkOf = (d) => readLink(d.get(linkKey(SCOPE, LOCAL)))
  it('a pause during a round stays', async () => {
    const s = memoryStore(), pc = await pcOn(s); await pc.save(note((await pc.read()).state, 'x'))
    let sy
    const hook = { ...s, commit: async (...a) => { const r = await s.commit(...a); sy.pause(true); return r } }
    sy = pc.sync({ store: hook }); await sy.syncNow()
    expect(linkOf(pc).paused).toBe(true); expect(sy.state.phase).toBe('paused')
    await pc.save(note((await pc.read()).state, 'later')); await sy.syncNow()
    expect((await s.getHead(UID, ARCHIVE_ID)).revision).toBe(2)
    const t = pc.sync(); await t.pause(false); expect(t.state.phase).toBe('idle'); expect((await cloudState(s)).decisions.tripNotes[k1].note).toBe('later')
  })
  it('a choice made during a round is kept for the next one', async () => {
    const s = memoryStore(), pc = await pcOn(s), ph = await phoneOn(s)
    await pc.save(note(note((await pc.read()).state, 'pc 1'), 'pc 2', k2)); await pc.sync().syncNow()
    await ph.save(note(note((await ph.read()).state, 'ph 1'), 'ph 2', k2))
    let armed = false
    const hook = { ...s, commit: async (...a) => { if (armed) { armed = false; const l = linkOf(ph); ph.set(linkKey(SCOPE, LOCAL), writeLink({ ...l, resolve: { ...l.resolve, [l.conflicts[1].id]: { choice: 'mine', theirsH: l.conflicts[1].theirsH } } })) } return s.commit(...a) } }
    const sy = ph.sync({ store: hook }); await sy.syncNow()
    expect(sy.state.conflicts).toHaveLength(2)
    armed = true
    await sy.resolve(sy.state.conflicts[0].id, 'mine'); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] })
    const n = (await cloudState(s)).decisions.tripNotes
    expect([n[k1].note, n[k2].note].sort()).toEqual(['ph 1', 'ph 2'])
  })
  it('a full device storage is said, never "idle"; nothing is lost and the next round finishes', async () => {
    const s = memoryStore(), pc = await pcOn(s); await pc.save(note((await pc.read()).state, 'x'))
    let full = true
    const sy = pc.sync({ set: (k, v) => (full && k === linkKey(SCOPE, LOCAL) && v != null ? false : pc.set(k, v)) }); await sy.syncNow()
    expect(sy.state.phase).toBe('error'); expect(sy.state.message).toMatch(/storage/)
    expect(pc.timers.length).toBeGreaterThan(0)
    full = false; await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect((await cloudState(s)).decisions.tripNotes[k1].note).toBe('x')
  })
  it('any other failure is shown and tried again with growing waits', async () => {
    const s = memoryStore(), pc = await pcOn(s); await pc.save(note((await pc.read()).state, 'x'))
    const sy = pc.sync({ store: { ...s, commit: async () => { throw new Error('odd failure') } } })
    await sy.syncNow(); const a = pc.timers.at(-1).ms; await sy.syncNow(); await sy.syncNow()
    expect(sy.state.phase).toBe('error'); expect(pc.timers.at(-1).ms).toBeGreaterThan(a); expect(pc.timers.at(-1).ms).toBeLessThanOrEqual(300000)
  })
  it('"idle" carries the time of the last verified round; a local save waiting to be sent is marked', async () => {
    const s = memoryStore(), pc = await pcOn(s), sy = pc.sync(); await sy.start()
    const first = sy.state.lastSyncAt; expect(first).toBeTruthy()
    await sy.syncNow(); expect(sy.state.lastSyncAt > first).toBe(true)
    saved(pc)
    expect(sy.state.pendingLocal).toBe(true); sy.stop()
  })
  it('the evaluation switched during a round: nothing is sent, nothing written here', async () => {
    const s = memoryStore(), pc = await pcOn(s)
    s._db.get(`${UID}/${ARCHIVE_ID}`).head.evalId = 'ev-1'
    await pc.save(note((await pc.read()).state, 'x'))
    let ev = 'ev-1'
    const before = (await pc.read()).rec.localRevision
    const sy = pc.sync({ evalId: () => ev, store: { ...s, readAll: async (...a) => { ev = 'ev-2'; return s.readAll(...a) } } })
    await sy.syncNow()
    expect(sy.state.phase).toBe('stopped'); expect(sy.state.message).toMatch(/evaluation/)
    expect((await s.getHead(UID, ARCHIVE_ID)).revision).toBe(1); expect((await pc.read()).rec.localRevision).toBe(before)
    ev = 'ev-1'; expect(sy.recheck()).toBe(true) // a stop for the evaluation is lifted when the evaluation changes
  })
  it('stopped at any store call, then resumed: local history never shrinks and both sides agree', async () => {
    const reads = ['getHead', 'getEvidence', 'getChunk', 'listRecordsSince', 'getEvidenceFull', 'readAll'], writes = ['createEvidence', 'createChunk', 'commit']
    // a read can be lost before its answer; a write before it arrives, or after (its answer lost)
    const wrap = (s, fn) => ({
      ...s,
      ...Object.fromEntries(reads.map((k) => [k, async (...a) => { fn(); return s[k](...a) }])),
      ...Object.fromEntries(writes.map((k) => [k, async (...a) => { fn(); const r = await s[k](...a); fn(); return r }])),
    })
    const prep = async (d) => d.save(setDayFee(addFiles((await d.read()).state, 0, 4), '2026-03-04', 333))
    const s0 = memoryStore(), probe = await pcOn(s0, clean()); let points = 0
    await prep(probe); await probe.sync({ store: wrap(s0, () => { points++ }) }).syncNow()
    expect(points).toBeGreaterThan(20)
    for (let at = 1; at <= points; at++) {
      const s = memoryStore(), pc = await pcOn(s, clean()); await prep(pc)
      let n = 0
      const sy = pc.sync({ store: wrap(s, () => { if (++n === at) throw lost() }) })
      await sy.syncNow()
      expect((await pc.read()).state.imports).toHaveLength(clean().imports.length + 4)
      await sy.syncNow(); await sy.syncNow()
      expect(sy.state, `point ${at}`).toMatchObject({ phase: 'idle', conflicts: [] })
      expect(same(await cloudState(s), (await pc.read()).state)).toEqual([])
    }
  }, 120000)
})
