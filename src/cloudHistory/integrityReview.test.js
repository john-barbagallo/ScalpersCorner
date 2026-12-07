// SC-R2 — what an independent review of the candidate found (2026-12-02), each with the sequence that went wrong. SYNTHETIC only.
import { describe, it, expect } from 'vitest'
import { memoryStore } from './memoryStore.js'
import { pull, upload, commit } from './sync.js'
import { enableSync } from './session.js'
import { readLink, linkKey } from './linkStore.js'
import { mergeBoundaries } from './boundaries.js'
import { checkKeysOf } from './syncer.js'
import { clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { UID, SCOPE, LOCAL, NONE, now, k1, note, addFiles, device, pcOn, phoneOn } from '../test/fixtures/cloudDevice.js'
import { setDayFee } from '../review/store.js'

const DAY = '2026-03-03'
const fee = (s, c) => setDayFee(s, DAY, c)
const cloud = (s) => pull(s, UID, ARCHIVE_ID)
const cloudFee = async (s) => (await cloud(s)).state.external.dayFeesCents[DAY]
const lost = () => Object.assign(new Error('network lost (test)'), { code: 'unavailable' })
const linkOf = (d) => readLink(d.get(linkKey(SCOPE, LOCAL)))
const KEY = checkKeysOf(clean())[0]
const answer = (c) => ({ flat: {}, other: c ? { [KEY]: { coverage: c } } : {} })
const answered = (d) => (d.b.other[KEY] || {}).coverage || null
const cloudAnswer = async (s) => { const x = (await cloud(s)).extras.find((y) => y.value.checkKey === KEY); return x && x.value.other ? x.value.other.coverage : null }
const enable = async (s, d, state, x = {}) => enableSync({ store: s, uid: UID, historyId: ARCHIVE_ID, state, baseline: {}, boundary: { ...d.b, keys: checkKeysOf(state) }, resetMeta: NONE, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: LOCAL, get: d.get, set: d.set, localSha: await d.save(state), ...x })
const noLink = (d) => ({ set: (k, v) => (k === linkKey(SCOPE, LOCAL) && v != null ? false : d.set(k, v)) })

describe('a change the cloud took while its answer was lost', () => {
  for (const [name, first, second] of [['edited again', 777, 888], ['removed again', 777, null]]) it(`${name} before the next round: no conflict with itself`, async () => {
    const s = memoryStore(), pc = await pcOn(s, clean()); await pc.save(fee((await pc.read()).state, first))
    let n = 0
    const sy = pc.sync({ store: { ...s, commit: async (...a) => { const r = await s.commit(...a); if (++n === 1) throw lost(); return r } } })
    await sy.syncNow(); expect(sy.state.phase).toBe('offline'); expect(await cloudFee(s)).toBe(first)
    await pc.save(fee((await pc.read()).state, second)); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect((await cloudFee(s)) ?? null).toBe(second)
  })
  it('a removal the cloud took, then a new value: no conflict with itself', async () => {
    const s = memoryStore(), pc = await pcOn(s, fee(clean(), 100)); await pc.save(fee((await pc.read()).state, null))
    let n = 0
    const sy = pc.sync({ store: { ...s, commit: async (...a) => { const r = await s.commit(...a); if (++n === 1) throw lost(); return r } } })
    await sy.syncNow(); await pc.save(fee((await pc.read()).state, 300)); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect(await cloudFee(s)).toBe(300)
  })
  it('ANOTHER device’s change of it is still a conflict, also when this device once tried the same value', async () => {
    const s = memoryStore(), pc = await pcOn(s, clean()), ph = await phoneOn(s)
    await pc.save(fee((await pc.read()).state, 777))
    const sy = pc.sync({ store: { ...s, commit: async () => { throw lost() } } }); await sy.syncNow() // never arrived
    await ph.save(note((await ph.read()).state, 'phone first')); await ph.sync().syncNow()
    await ph.save(fee((await ph.read()).state, 777)); await ph.sync().syncNow()
    await pc.save(fee((await pc.read()).state, 888))
    const t = pc.sync(); await t.syncNow()
    expect(t.state.phase).toBe('conflicts'); expect(await cloudFee(s)).toBe(777); expect((await pc.read()).state.external.dayFeesCents[DAY]).toBe(888)
  })
})

describe('a first copy that finished without its link', () => {
  it('edited before each retry, the link refused twice: turned on at the third try, the last edit sent', async () => {
    const s = memoryStore(), pc = device('pc', s)
    expect((await enable(s, pc, clean(), noLink(pc))).ok).toBe(false)
    expect((await enable(s, pc, fee(clean(), 111), noLink(pc))).ok).toBe(false)
    expect(await enable(s, pc, fee(clean(), 222))).toMatchObject({ ok: true, linked: true })
    const sy = pc.sync(); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect(await cloudFee(s)).toBe(222)
  })
  it('seven files imported before the retry, cut between two steps: turned on, all files sent', async () => {
    const s = memoryStore(), pc = device('pc', s)
    expect((await enable(s, pc, clean(), noLink(pc))).ok).toBe(false)
    const state = addFiles(clean(), 0, 7)
    let n = 0
    const cut = { ...s, commit: async (...a) => { if (++n === 2) throw Object.assign(new Error('odd failure'), { code: 'aborted' }); return s.commit(...a) } }
    await enable(cut, pc, state)
    const r = linkOf(pc) ? { ok: true } : await enable(s, pc, state)
    expect(r.ok).toBe(true)
    const sy = pc.sync(); await sy.syncNow()
    expect(sy.state.phase).toBe('idle'); expect((await cloud(s)).state.imports).toHaveLength(state.imports.length)
  })
  it('only an export-boundary answer changed: turned on, the answer sent', async () => {
    const s = memoryStore(), pc = device('pc', s)
    expect((await enable(s, pc, clean(), noLink(pc))).ok).toBe(false)
    pc.b = answer('no')
    expect(await enable(s, pc, clean())).toMatchObject({ ok: true, linked: true })
    const sy = pc.sync(); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect(await cloudAnswer(s)).toBe('no')
  })
  it('another device changed it meanwhile: its change is not overwritten (a different one here is a conflict)', async () => {
    const s = memoryStore(), pc = device('pc', s)
    expect((await enable(s, pc, fee(clean(), 100), noLink(pc))).ok).toBe(false)
    const ph = await phoneOn(s)
    await ph.save(fee(note((await ph.read()).state, 'phone'), 200)); await ph.sync().syncNow()
    expect(await enable(s, pc, fee(clean(), 300))).toMatchObject({ ok: true, linked: true })
    const sy = pc.sync(); await sy.syncNow()
    expect(sy.state.phase).toBe('conflicts'); expect(await cloudFee(s)).toBe(200)
    expect((await cloud(s)).state.decisions.tripNotes[k1].note).toBe('phone'); expect((await pc.read()).state.decisions.tripNotes[k1].note).toBe('phone')
  })
  it('a history another device copied is still refused', async () => {
    const s = memoryStore(); await pcOn(s, clean())
    const other = device('other', s)
    expect(await enable(s, other, fee(clean(), 1))).toMatchObject({ ok: false, conflict: true })
  })
})

describe('export-boundary answers on two devices', () => {
  const pair = async (c = 'no') => {
    const s = memoryStore(), pc = device('pc', s); pc.b = answer(c)
    expect((await enable(s, pc, clean())).ok).toBe(true)
    const ph = await phoneOn(s); expect(answered(ph)).toBe(c)
    return { s, pc, ph }
  }
  it('changed on the phone, not here: taken here, and a later edit here does not send the old answer back', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer('unsure'); await ph.sync().syncNow()
    const sy = pc.sync(); await sy.syncNow()
    expect(answered(pc)).toBe('unsure')
    await pc.save(fee((await pc.read()).state, 5)); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect(await cloudAnswer(s)).toBe('unsure')
  })
  it('cleared on the phone, not here: cleared here, not sent back', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer(null); await ph.sync().syncNow()
    expect(await cloudAnswer(s)).toBeNull()
    const sy = pc.sync(); await sy.syncNow(); await pc.save(fee((await pc.read()).state, 5)); await sy.syncNow()
    expect(answered(pc)).toBeNull(); expect(await cloudAnswer(s)).toBeNull()
  })
  it('changed on both: a conflict, nothing overwritten; each choice ends it', async () => {
    for (const [choice, end] of [['theirs', 'unsure'], ['mine', 'yes-typed']]) {
      const { s, pc, ph } = await pair()
      ph.b = answer('unsure'); await ph.sync().syncNow()
      pc.b = { flat: { [KEY]: { coverage: true, coverageAtMs: 1764000000000 } }, other: {} }
      const sy = pc.sync(); await sy.syncNow()
      expect(sy.state.phase).toBe('conflicts'); expect(await cloudAnswer(s)).toBe('unsure'); expect(pc.b.flat[KEY].coverage).toBe(true)
      await sy.resolve(sy.state.conflicts[0].id, choice); await sy.syncNow()
      expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] })
      if (end === 'unsure') { expect(answered(pc)).toBe('unsure'); expect(pc.b.flat[KEY]).toBeUndefined() }
      await pc.save(fee((await pc.read()).state, 5)); await sy.syncNow()
      expect(sy.state.phase).toBe('idle'); expect(await cloudAnswer(s)).toBe(end === 'unsure' ? 'unsure' : null)
    }
  })
  it('an answer given during a round is sent by the next one', async () => {
    const { s, pc } = await pair(null)
    const sy = pc.sync({ store: { ...s, readAll: async (...a) => { pc.b = answer('no'); return s.readAll(...a) } } })
    await pc.save(fee((await pc.read()).state, 5)); await sy.syncNow()
    const t = pc.sync(); await t.syncNow()
    expect(await cloudAnswer(s)).toBe('no')
  })
  it('an answer changed here while the other device changed it too, during a round: a conflict, not an overwrite', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer('unsure'); await ph.sync().syncNow()
    let done = false
    const sy = pc.sync({ store: { ...s, listRecordsSince: async (...a) => { const r = await s.listRecordsSince(...a); if (!done) { done = true; pc.b = { flat: { [KEY]: { coverage: true, coverageAtMs: 1764000000000 } }, other: {} } } return r }, readAll: async (...a) => { const r = await s.readAll(...a); if (!done) { done = true; pc.b = { flat: { [KEY]: { coverage: true, coverageAtMs: 1764000000000 } }, other: {} } } return r } } })
    await sy.syncNow(); await sy.syncNow()
    expect(sy.state.phase).toBe('conflicts'); expect(await cloudAnswer(s)).toBe('unsure'); expect(pc.b.flat[KEY].coverage).toBe(true)
  })
  it('adopted on a device that had answered differently: a conflict, not an overwrite', async () => {
    const s = memoryStore(), pc = device('pc', s); pc.b = answer('no')
    expect((await enable(s, pc, clean())).ok).toBe(true)
    const { adoptOnDevice } = await import('./session.js')
    const ph = device('phone', s); ph.b = answer('unsure')
    expect((await adoptOnDevice({ store: s, uid: UID, scope: SCOPE, localId: LOCAL, historyId: ARCHIVE_ID, idb: ph.idb, device: 'phone', now, get: ph.get, set: ph.set, boundary: { read: () => ph.b, merge: (c, t) => { ph.b = mergeBoundaries(ph.b, c, t) } }, channel: ph.bus })).ok).toBe(true)
    const sy = ph.sync(); await sy.syncNow()
    expect(sy.state.phase).toBe('conflicts'); expect(await cloudAnswer(s)).toBe('no'); expect(answered(ph)).toBe('unsure')
  })
  it('an answer marks "Sending soon" at once, and the round it asks for sends it', async () => {
    const { s, pc } = await pair(null), sy = pc.sync(); await sy.start()
    pc.b = answer('no'); sy.changed()
    expect(sy.state.pendingLocal).toBe(true)
    await sy.syncNow(); await sy.syncNow() // the second: the follow-up round this device's own head change asked for (its timer is a stub here)
    expect(sy.state).toMatchObject({ phase: 'idle', pendingLocal: false }); expect(await cloudAnswer(s)).toBe('no'); sy.stop()
  })
})

describe('what the rules say to a second create', () => {
  it('the in-memory store refuses it like the rules; a file another tab or device sent meanwhile is taken as sent', async () => {
    const s = memoryStore(), pc = await pcOn(s, clean())
    const p = await cloud(s), state = addFiles(p.state, 0, 1)
    const r = await commit({ ...s, createEvidence: async (...a) => { await s.createEvidence(...a); return s.createEvidence(...a) }, createChunk: async (...a) => { await s.createChunk(...a); return s.createChunk(...a) } }, UID, ARCHIVE_ID, { base: p.base, state, baseline: {} }, { device: 'pc', now })
    expect(r).toMatchObject({ ok: true }); expect(pc.name).toBe('pc')
    const e = (await s.readAll(UID, ARCHIVE_ID)).evidence[0]
    await expect(s.createEvidence(UID, ARCHIVE_ID, e)).rejects.toMatchObject({ code: 'permission-denied' })
  })
  it('a real refusal of a file stays a refusal', async () => {
    const s = memoryStore(); await upload(s, { uid: UID, historyId: ARCHIVE_ID, state: clean(), device: 'pc', now })
    const p = await cloud(s)
    await expect(commit({ ...s, createEvidence: async () => { throw Object.assign(new Error('no'), { code: 'permission-denied' }) } }, UID, ARCHIVE_ID, { base: p.base, state: addFiles(p.state, 0, 1), baseline: {} }, { device: 'pc', now })).rejects.toMatchObject({ code: 'permission-denied' })
  })
})
