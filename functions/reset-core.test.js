// SERVER RESET — the pure rules (reset-core.js). SYNTHETIC uids / fills only.
import { describe, it, expect } from 'vitest'
import core from './reset-core.js'

const { RESET_PHRASE, BROKER_FRESH_MS, brokerPositionState, tombstoneKeysFor, TARGET_STORES, SHADOW_LEDGER_RESET_ADOPTED, tombstoneCapacity, resetSummary, TOMBSTONE_MAX_PER_SHARD, validateRequest, checkRecentAuth, readMeta, decideClaim, grewSince, tombstoneKey, candidateKeys, filterFillsAfterReset, persistAllowed, groupByShard, shardDocId, phraseMatches } = core
const UID = 'synthetic-owner-uid'
const T = Date.parse('2026-10-22T22:00:00.000Z') // the reset cutoff
const iso = (ms) => new Date(ms).toISOString()
const fill = (id, ms, over = {}) => ({ id, contractId: 7, action: 'Buy', qty: 1, price: 5000, timestamp: iso(ms), ...over })
const BACKUP = { sha256: 'a'.repeat(64), fingerprint: 'e'.repeat(64), counts: { fills: 1, journal: 2, shadow: 3 }, verified: true }
const okReq = (over = {}) => ({ action: 'reset', phrase: RESET_PHRASE, requestId: 'erase-0123456789abcdef', expected: { generation: 0, counts: { fills: 1, journal: 2, shadow: 3 } }, backup: BACKUP, ...over })
const SEAL = T + 3 * 60000 // the seal: when the account poll recorded every listed identity
const doneMeta = (gen = 1, cutoffMs = T, sealAtMs = SEAL) => readMeta({ generation: gen, state: 'done', requestId: 'erase-aaaaaaaaaaaaaaaa', cutoffMs, sealAtMs, sealMode: 'broker-listed' })

describe('confirmation + request validation', () => {
  it('the phrase is exact (ends trimmed, case and inner spacing are not)', () => {
    expect(phraseMatches(RESET_PHRASE)).toBe(true)
    expect(phraseMatches(`  ${RESET_PHRASE} `)).toBe(true)
    expect(phraseMatches(RESET_PHRASE.toLowerCase())).toBe(false)
    expect(phraseMatches('ERASE  ALL MY TRADING DATA')).toBe(false)
    expect(phraseMatches('ERASE THIS DEVICE')).toBe(false)
    expect(phraseMatches(undefined)).toBe(false)
  })
  it('validateRequest: preview needs nothing else; reset needs phrase, request id, expected generation + every count', () => {
    expect(validateRequest({ action: 'preview' })).toEqual({ ok: true, value: { action: 'preview' } })
    expect(validateRequest(okReq()).ok).toBe(true)
    expect(validateRequest(null)).toMatchObject({ ok: false, error: 'bad-request' })
    expect(validateRequest([])).toMatchObject({ ok: false, error: 'bad-request' })
    expect(validateRequest({ action: 'delete-everything' })).toMatchObject({ ok: false, error: 'bad-request' })
    expect(validateRequest(okReq({ phrase: 'erase all my trading data' }))).toMatchObject({ ok: false, error: 'wrong-phrase' })
    expect(validateRequest(okReq({ requestId: '../../users/x' }))).toMatchObject({ ok: false, error: 'bad-request-id' })
    expect(validateRequest(okReq({ expected: { generation: -1, counts: { fills: 0, journal: 0, shadow: 0 } } }))).toMatchObject({ error: 'bad-expected' })
    expect(validateRequest(okReq({ expected: { generation: 0, counts: { fills: 0 } } }))).toMatchObject({ error: 'bad-expected' })
    // the Shadow Ledger is not a target by default (F-H3): its count is not required ...
    expect(validateRequest(okReq({ expected: { generation: 0, counts: { fills: 0, journal: 0 } } })).ok).toBe(true)
    // ... but it is once it is targeted (the adopted-amendment path)
    expect(validateRequest(okReq({ expected: { generation: 0, counts: { fills: 0, journal: 0 } } }), ['fills', 'journal', 'shadow'])).toMatchObject({ error: 'bad-expected' })
    expect(validateRequest(okReq({ expected: { generation: 0, counts: { fills: 0.5, journal: 0, shadow: 0 } } }))).toMatchObject({ error: 'bad-expected' })
  })
  it('a uid in the body is ignored: the validated value carries none (the handler uses the token uid only)', () => {
    const v = validateRequest({ ...okReq(), uid: 'synthetic-other-uid' })
    expect(v.ok).toBe(true)
    expect(JSON.stringify(v.value)).not.toMatch(/synthetic-other-uid/)
  })
})

describe('recent authentication (auth_time)', () => {
  const now = T
  it('accepted within 5 minutes; refused older, missing, or in the future', () => {
    expect(checkRecentAuth({ auth_time: now / 1000 - 10 }, now)).toEqual({ ok: true })
    expect(checkRecentAuth({ auth_time: now / 1000 - 300 }, now)).toEqual({ ok: true })
    expect(checkRecentAuth({ auth_time: now / 1000 - 301 }, now)).toMatchObject({ ok: false, error: 'reauth-required' })
    expect(checkRecentAuth({ auth_time: now / 1000 - 3600 * 24 }, now)).toMatchObject({ ok: false })
    expect(checkRecentAuth({}, now)).toMatchObject({ ok: false })
    expect(checkRecentAuth(null, now)).toMatchObject({ ok: false })
    expect(checkRecentAuth({ auth_time: 'yesterday' }, now)).toMatchObject({ ok: false })
    expect(checkRecentAuth({ auth_time: now / 1000 + 600 }, now)).toMatchObject({ ok: false })
  })
  it('a refreshed token (new iat, OLD auth_time) is still refused — only re-entering the password helps', () => {
    expect(checkRecentAuth({ iat: now / 1000 - 5, auth_time: now / 1000 - 7200 }, now)).toMatchObject({ ok: false })
  })
})

describe('claim decision (inside the transaction)', () => {
  const req = (gen = 0, id = 'erase-0123456789abcdef') => validateRequest(okReq({ requestId: id, expected: { generation: gen, counts: { fills: 0, journal: 0, shadow: 0 } } })).value
  it('no reset yet: new when the shown generation matches; a stale preview is refused', () => {
    expect(decideClaim(readMeta(null), req(0), T)).toEqual({ kind: 'new' })
    expect(decideClaim(readMeta(null), req(1), T)).toEqual({ kind: 'reject', error: 'stale-preview' })
    expect(decideClaim(doneMeta(1), req(0), T)).toEqual({ kind: 'reject', error: 'stale-preview' })
    expect(decideClaim(doneMeta(1), req(1), T)).toEqual({ kind: 'new' })
  })
  it('the same request id after it finished: already-done (idempotent, nothing deleted again)', () => {
    expect(decideClaim(doneMeta(1), req(0, 'erase-aaaaaaaaaaaaaaaa'), T)).toEqual({ kind: 'already-done' })
  })
  it('running with a live lease: rejected (no concurrent run); expired lease or failed: resumed', () => {
    const running = (lease, id = 'erase-0123456789abcdef') => readMeta({ generation: 2, state: 'running', requestId: id, cutoffMs: T, leaseUntilMs: lease })
    expect(decideClaim(running(T + 1000), req(2), T)).toEqual({ kind: 'reject', error: 'reset-in-progress' })
    expect(decideClaim(running(T - 1), req(2), T)).toEqual({ kind: 'resume' })
    const failed = readMeta({ generation: 2, state: 'failed', requestId: 'erase-bbbbbbbbbbbbbbbb', cutoffMs: T })
    expect(decideClaim(failed, req(2, 'erase-bbbbbbbbbbbbbbbb'), T)).toEqual({ kind: 'resume' })
    expect(decideClaim(failed, req(2), T)).toEqual({ kind: 'resume' }) // re-confirmed with a new id: same generation
    expect(decideClaim(failed, req(1), T)).toEqual({ kind: 'reject', error: 'stale-preview' })
  })
  it('counts that GREW since the preview refuse; fewer is fine', () => {
    expect(grewSince({ fills: 1, journal: 2, shadow: 3 }, { fills: 1, journal: 3, shadow: 0 })).toEqual(['journal'])
    expect(grewSince({ fills: 1, journal: 2, shadow: 3 }, { fills: 0, journal: 0, shadow: 0 })).toEqual([])
  })
  it('an unknown / damaged state is treated as failed (resume path), never as "done"', () => {
    expect(readMeta({ generation: 3, state: 'weird' }).state).toBe('failed')
    expect(readMeta({ generation: 'x' }).generation).toBe(0)
  })
})

describe('tombstones', () => {
  it('a key is 16 hex digits and carries no fill content; uid-salted; account/timestamp-scoped', () => {
    const k = tombstoneKey(UID, fill(9001, T - 1000))
    expect(k).toMatch(/^[0-9a-f]{16}$/)
    expect(k).not.toMatch(/9001|5000/)
    expect(tombstoneKey('synthetic-other-uid', fill(9001, T - 1000))).not.toBe(k)
    expect(tombstoneKey(UID, fill(9001, T - 1000, { accountId: 11 }))).not.toBe(k)
    expect(tombstoneKey(UID, fill(9001, T - 999))).not.toBe(k)
    // the same instant in another ISO spelling is the same fact
    expect(tombstoneKey(UID, { id: 9001, timestamp: '2026-10-22T21:59:59Z' })).toBe(tombstoneKey(UID, { id: 9001, timestamp: '2026-10-22T21:59:59.000Z' }))
  })
  it('a LIVE fill is checked against two keys: attributed -> scoped + legacy; unattributed -> legacy + "attributed, any account"', () => {
    expect(candidateKeys(UID, fill(5, T, { accountId: 11 }))).toHaveLength(2)
    expect(candidateKeys(UID, fill(5, T))).toHaveLength(2)
  })
  it('sec L3 / fin L4 (R290-2b reversed): a stored ATTRIBUTED fill also holds its later UNATTRIBUTED copy; never another account', () => {
    const stored = fill(9, SEAL + 60000, { accountId: 3 })
    const tombs = new Set(tombstoneKeysFor(UID, stored))
    expect(tombs.size).toBe(2)
    expect(candidateKeys(UID, fill(9, SEAL + 60000)).some((k) => tombs.has(k))).toBe(true) // its account was lost: held
    expect(candidateKeys(UID, fill(9, SEAL + 60000, { accountId: 4 })).some((k) => tombs.has(k))).toBe(false) // other account: not held
  })
  it('shards by the first hex digit; doc ids are per generation', () => {
    const keys = Array.from({ length: 200 }, (_, i) => tombstoneKey(UID, fill(i, T)))
    const g = groupByShard(keys)
    expect([...g.keys()].every((s) => /^[0-9a-f]$/.test(s))).toBe(true)
    expect([...g.values()].reduce((n, a) => n + a.length, 0)).toBe(200)
    expect(shardDocId(3, 'a')).toBe('g3-a')
  })
})

describe('doc §22: the exchange session helpers (calendar-free, DST-correct)', () => {
  const Z = (s) => Date.parse(s)
  const ET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const etWall = (ms) => ET.format(new Date(ms))
  it('naive trade date: the ET date before 18:00 ET, the next date from 18:00 ET (EDT and EST)', () => {
    expect(core.naiveTradeDate(Z('2026-10-22T21:59:59.999Z'))).toBe('2026-10-22') // 17:59:59.999 EDT
    expect(core.naiveTradeDate(Z('2026-10-22T22:00:00.000Z'))).toBe('2026-10-23') // 18:00 EDT
    expect(core.naiveTradeDate(Z('2026-12-01T22:59:59Z'))).toBe('2026-12-01') // 17:59:59 EST
    expect(core.naiveTradeDate(Z('2026-12-01T23:00:00Z'))).toBe('2026-12-02') // 18:00 EST
    expect(core.naiveTradeDate(Z('2026-12-31T23:30:00Z'))).toBe('2027-01-01') // year roll
    expect(core.naiveTradeDate(NaN)).toBe(null)
  })
  it('next session open: the first 18:00 ET STRICTLY after the instant (same day before 18:00; next day at / after it)', () => {
    expect(core.nextSessionOpenMs(Z('2026-10-22T14:00:00Z'))).toBe(Z('2026-10-22T22:00:00Z'))
    expect(core.nextSessionOpenMs(Z('2026-10-22T21:59:59.999Z'))).toBe(Z('2026-10-22T22:00:00Z'))
    expect(core.nextSessionOpenMs(Z('2026-10-22T22:00:00Z'))).toBe(Z('2026-10-23T22:00:00Z')) // exactly 18:00 -> strictly after
    expect(core.nextSessionOpenMs(Z('2026-10-22T23:30:00Z'))).toBe(Z('2026-10-23T22:00:00Z'))
    expect(core.nextSessionOpenMs(Z('2026-12-01T15:00:00Z'))).toBe(Z('2026-12-01T23:00:00Z')) // EST: 18:00 = 23:00Z
    expect(Number.isNaN(core.nextSessionOpenMs(NaN))).toBe(true)
  })
  it('DST spring forward (Sun 2026-03-08 02:00 EST -> 03:00 EDT): the 18:00 on both sides of the change', () => {
    expect(core.nextSessionOpenMs(Z('2026-03-07T17:00:00Z'))).toBe(Z('2026-03-07T23:00:00Z')) // Sat 12:00 EST -> Sat 18:00 EST
    expect(core.nextSessionOpenMs(Z('2026-03-07T23:30:00Z'))).toBe(Z('2026-03-08T22:00:00Z')) // Sat 18:30 EST -> Sun 18:00 EDT
    expect(core.nextSessionOpenMs(Z('2026-03-08T07:30:00Z'))).toBe(Z('2026-03-08T22:00:00Z')) // Sun 03:30 EDT (just after the gap)
    expect(core.naiveTradeDate(Z('2026-03-08T22:00:00Z'))).toBe('2026-03-09') // Sun 18:00 EDT opens Monday's trade date
  })
  it('DST fall back (Sun 2026-11-01 02:00 EDT -> 01:00 EST): the repeated hour and the evening open', () => {
    expect(core.nextSessionOpenMs(Z('2026-11-01T05:30:00Z'))).toBe(Z('2026-11-01T23:00:00Z')) // 01:30 EDT (first pass)
    expect(core.nextSessionOpenMs(Z('2026-11-01T06:30:00Z'))).toBe(Z('2026-11-01T23:00:00Z')) // 01:30 EST (second pass)
    expect(core.nextSessionOpenMs(Z('2026-10-31T22:30:00Z'))).toBe(Z('2026-11-01T23:00:00Z')) // Sat 18:30 EDT -> Sun 18:00 EST
    expect(core.naiveTradeDate(Z('2026-10-31T22:30:00Z'))).toBe('2026-11-01')
  })
  it('weekends: a Friday-afternoon seal opens at Fri 18:00 (no session there — the later trade date decides); a Saturday seal at Sat 18:00', () => {
    expect(core.nextSessionOpenMs(Z('2026-10-23T21:30:00Z'))).toBe(Z('2026-10-23T22:00:00Z')) // Fri 17:30 EDT
    expect(core.naiveTradeDate(Z('2026-10-23T21:30:00Z'))).toBe('2026-10-23')
    expect(core.nextSessionOpenMs(Z('2026-10-24T15:00:00Z'))).toBe(Z('2026-10-24T22:00:00Z')) // Sat
    expect(core.nextSessionOpenMs(Z('2026-10-25T23:00:00Z'))).toBe(Z('2026-10-26T22:00:00Z')) // Sun 19:00 EDT (Monday's session) -> Mon 18:00
  })
  it('property over all of 2026 (every ~37 min): next open is after the instant, at 18:00:00 ET, within 25 h, on the naive trade date', () => {
    for (let ms = Z('2026-01-01T00:00:00Z'); ms < Z('2027-01-01T00:00:00Z'); ms += 37 * 60000 + 13) {
      const n = core.nextSessionOpenMs(ms)
      expect(n > ms && n - ms <= 25 * 3600000).toBe(true)
      expect(etWall(n)).toMatch(/, 18:00:00$/)
      expect(core.naiveTradeDate(n - 1)).toBe(core.naiveTradeDate(ms))
    }
  })
  it('the seal session: max of the naive date and every broker trade date seen at the seal; malformed broker dates ignored', () => {
    const s = core.sealSessionFor({ sealAtMs: Z('2026-10-22T14:00:00Z'), fillTradeDates: [{ year: 2026, month: 10, day: 21 }, null, { year: 2026, month: 13, day: 1 }, 'garbage'], positionTradeDates: [{ year: 2026, month: 10, day: 22 }] })
    expect(s).toMatchObject({ tradeDate: '2026-10-22', naiveTradeDate: '2026-10-22', nextOpenMs: Z('2026-10-22T22:00:00Z') })
    // the broker labels a LATER session (e.g. a holiday-shifted trade date): that one is the seal session
    expect(core.sealSessionFor({ sealAtMs: Z('2026-10-22T14:00:00Z'), positionTradeDates: [{ year: 2026, month: 10, day: 23 }] }).tradeDate).toBe('2026-10-23')
    expect(core.sealSessionFor({ sealAtMs: Z('2026-10-22T14:00:00Z'), fillTradeDates: ['2026-10-26'] }).tradeDate).toBe('2026-10-26')
  })
  it('broker trade date normalisation: {year,month,day} or a stored YYYY-MM-DD; anything else null', () => {
    expect(core.normTradeDate({ year: 2026, month: 3, day: 9 })).toBe('2026-03-09')
    expect(core.normTradeDate('2026-03-09')).toBe('2026-03-09')
    for (const bad of [null, undefined, '', '2026-3-9', '2026-02-30', { year: 2026, month: 2, day: 30 }, { year: '2026', month: 3, day: 9 }, [2026, 3, 9], 20260309]) expect(core.normTradeDate(bad)).toBe(null)
  })
})

describe('post-reset fill filter: the PROVEN-NEW reconciliation contract (doc §22; replaces ts >= sealAt)', () => {
  // T = Thu 2026-10-22 18:00 EDT (the claim); SEAL = 18:03 EDT -> seal session = trade date 2026-10-23 (Friday's), next
  // open = Fri 2026-10-23 18:00 EDT (22:00Z). The next exchange session (Sun 18:00) carries trade date 2026-10-26.
  const NEXT_OPEN = Date.parse('2026-10-23T22:00:00Z')
  const SUN_OPEN = Date.parse('2026-10-25T22:00:00Z')
  const sessionMeta = (over = {}) => readMeta({ generation: 1, state: 'done', requestId: 'erase-aaaaaaaaaaaaaaaa', cutoffMs: T, sealAtMs: SEAL, sealMode: 'broker-listed', boundaryBasis: 'broker-read', boundaryVerified: true, sealSession: { tradeDate: '2026-10-23', nextOpenMs: NEXT_OPEN }, ...over })
  const reset = sessionMeta()
  const A = 11
  const nf = (id, ms, td, over = {}) => fill(id, ms, { accountId: A, tradeDate: td, ...over })
  const tombs = (...fs) => new Set(fs.flatMap((f) => tombstoneKeysFor(UID, f)))
  const cls = (f, m = reset, t = new Set()) => core.classifyAfterReset(UID, f, core.effectiveSealSession(m), t)
  it('no reset ever: every fill kept, attributed or not, any time (a never-reset owner is unchanged)', () => {
    const fs = [fill(1, T - 1e9), fill(2, T), { id: 3, timestamp: 'garbage' }]
    expect(filterFillsAfterReset(UID, fs, readMeta(null), null)).toEqual({ kept: fs, unresolved: [], quarantined: [], dropped: { held: 0, tombstoned: 0, unresolved: 0, quarantined: 0 } })
  })
  it('while the reset runs, seals or failed, EVERY fill is held (none offered, none persisted, no lists)', () => {
    for (const state of ['running', 'sealing', 'failed']) {
      const m = readMeta({ generation: 1, state, cutoffMs: T })
      const r = filterFillsAfterReset(UID, [nf(1, SUN_OPEN + 1e6, '2026-10-26')], m, new Set())
      expect(r).toMatchObject({ kept: [], unresolved: [], quarantined: [], dropped: { held: 1 } })
    }
  })
  it('PROVEN new: attributed, time >= the next 18:00 ET after the seal AND trade date later than the seal session', () => {
    expect(cls(nf(1, SUN_OPEN + 60000, '2026-10-26'))).toBe('new')
    expect(cls(nf(2, NEXT_OPEN, '2026-10-24'))).toBe('new') // exactly at the boundary instant, a later trade date
  })
  it('BLOCKER (ruling 2): a pre-reset fill listed late with ts >= sealAt in the SAME session is never new', () => {
    // executed before the seal, the broker clock ahead by 10 min, listed only after the seal: ts >= sealAt
    const late = nf(3, SEAL + 10 * 60000, '2026-10-23')
    expect(cls(late)).toBe('unresolved')
    const r = filterFillsAfterReset(UID, [late], reset, new Set())
    expect(r.kept).toEqual([])
    expect(r.unresolved).toEqual([late])
  })
  it('each condition alone is not enough', () => {
    expect(cls(nf(4, NEXT_OPEN + 3600000, '2026-10-23'))).toBe('unresolved') // after the open, but the seal trade date
    expect(cls(nf(5, NEXT_OPEN - 1, '2026-10-26'))).toBe('unresolved') // a later trade date, but before the next open
    expect(cls(nf(6, SEAL + 60000, '2026-10-23'))).toBe('unresolved') // trading in the seal session after the seal
    expect(cls(nf(7, T - 3600000, '2026-10-22'))).toBe('unresolved') // a pre-reset fill not tombstoned (listed only now)
  })
  it('a pre-seal fill passes only with a broker clock >= 1 h ahead (the halt) AND a later exchange trade date', () => {
    const exec = Date.parse('2026-10-23T20:59:00Z') // 16:59 EDT Friday, seal later at 17:30 in the halt
    const m = sessionMeta({ sealAtMs: Date.parse('2026-10-23T21:30:00Z'), sealSession: { tradeDate: '2026-10-23', nextOpenMs: NEXT_OPEN } })
    expect(cls(nf(8, exec + 30 * 60000, '2026-10-23'), m)).toBe('unresolved') // 30 min ahead
    expect(cls(nf(8, exec + 61 * 60000, '2026-10-23'), m)).toBe('unresolved') // 61 min ahead, same trade date
    expect(cls(nf(8, exec + 61 * 60000, '2026-10-26'), m)).toBe('new') // both broker fields wrong in the same direction: the documented residual
  })
  it('unreadable timestamp or trade date: unresolved (never placed by guess)', () => {
    expect(cls(nf(9, SUN_OPEN + 1, null))).toBe('unresolved')
    expect(cls(nf(10, SUN_OPEN + 1, { year: 2026 }))).toBe('unresolved')
    expect(cls({ ...nf(11, SUN_OPEN + 1, '2026-10-26'), timestamp: 'not a time' })).toBe('unresolved')
    expect(cls({ ...nf(12, SUN_OPEN + 1, '2026-10-26'), timestamp: undefined })).toBe('unresolved')
  })
  it('ruling 5: no attributable account -> QUARANTINED (not persisted, not paired), whatever its time; attributed later -> classified normally', () => {
    const f = fill(13, SUN_OPEN + 60000, { tradeDate: '2026-10-26' })
    expect(cls(f)).toBe('quarantined')
    expect(cls({ ...f, accountId: null })).toBe('quarantined')
    expect(cls({ ...f, accountId: 'x' })).toBe('quarantined')
    expect(cls({ ...f, accountId: A })).toBe('new') // the order join succeeded on a later poll
    const r = filterFillsAfterReset(UID, [f], reset, new Set())
    expect(r).toMatchObject({ kept: [], quarantined: [f], dropped: { quarantined: 1 } })
  })
  it('tombstoned identities are held entirely (listed at the reset / the seal), even when they look proven', () => {
    const f = nf(14, SUN_OPEN + 60000, '2026-10-26')
    expect(cls(f, reset, tombs(f))).toBe('tombstoned')
    expect(filterFillsAfterReset(UID, [f], reset, tombs(f)).dropped).toEqual({ held: 0, tombstoned: 1, unresolved: 0, quarantined: 0 })
    // the legacy account-less tombstone holds its attributed copy; the attributed tombstone holds its unattributed copy
    expect(cls(f, reset, tombs({ ...f, accountId: undefined }))).toBe('tombstoned')
    expect(cls({ ...f, accountId: null }, reset, tombs(f))).toBe('tombstoned')
  })
  it('ruling C: the same fill id + time on two accounts = two facts (a tombstone of one never holds the other)', () => {
    const a = nf(40, SUN_OPEN + 60000, '2026-10-26', { accountId: 1 })
    const b = nf(40, SUN_OPEN + 60000, '2026-10-26', { accountId: 2 })
    expect(cls(b, reset, tombs(a))).toBe('new')
    expect(cls(a, reset, tombs(a))).toBe('tombstoned')
  })
  it('a fill id RE-USED by the broker later (new time) is a different fact', () => {
    const old = nf(30, SEAL - 60000, '2026-10-23')
    expect(cls(nf(30, SUN_OPEN + 60000, '2026-10-26'), reset, tombs(old))).toBe('new')
  })
  it('a holiday-shifted seal session (the broker reported a later trade date at the seal): only fills of a LATER trade date are proven', () => {
    const m = sessionMeta({ sealSession: { tradeDate: '2026-10-26', nextOpenMs: NEXT_OPEN } })
    expect(cls(nf(15, SUN_OPEN + 60000, '2026-10-26'), m)).toBe('unresolved')
    expect(cls(nf(16, Date.parse('2026-10-26T22:30:00Z'), '2026-10-27'), m)).toBe('new')
  })
  it('a done reset recorded without a seal session: derived from sealAt (naive); without sealAt every attributed fill stays unresolved', () => {
    const noSess = readMeta({ generation: 1, state: 'done', sealAtMs: SEAL })
    expect(core.effectiveSealSession(noSess)).toEqual({ tradeDate: '2026-10-23', nextOpenMs: NEXT_OPEN })
    expect(cls(nf(17, SUN_OPEN + 1, '2026-10-26'), noSess)).toBe('new')
    const broken = readMeta({ generation: 1, state: 'done' })
    expect(core.effectiveSealSession(broken)).toBe(null)
    expect(filterFillsAfterReset(UID, [nf(18, SUN_OPEN + 1e9, '2026-11-26')], broken, new Set())).toMatchObject({ kept: [], dropped: { unresolved: 1 } })
  })
  it('a full mixed poll: kept = proven only; lists keep their fills; counts only in "dropped"', () => {
    const fs = [nf(20, T - 60000, '2026-10-22'), nf(21, SEAL + 1000, '2026-10-23'), fill(22, SUN_OPEN + 1000, { tradeDate: '2026-10-26' }), nf(23, SUN_OPEN + 2000, '2026-10-26'), nf(24, SUN_OPEN + 3000, '2026-10-26')]
    const r = filterFillsAfterReset(UID, fs, reset, tombs(fs[0]))
    expect(r.kept.map((f) => f.id)).toEqual([23, 24])
    expect(r.unresolved.map((f) => f.id)).toEqual([21])
    expect(r.quarantined.map((f) => f.id)).toEqual([22])
    expect(r.dropped).toEqual({ held: 0, tombstoned: 1, unresolved: 1, quarantined: 1 })
    expect(JSON.stringify(r.dropped)).not.toMatch(/5000|Buy/)
  })
  it('persisting only when done (sealed) or never reset', () => {
    expect(persistAllowed(readMeta(null))).toBe(true)
    expect(persistAllowed(doneMeta(1))).toBe(true)
    for (const state of ['running', 'sealing', 'failed']) expect(persistAllowed(readMeta({ generation: 1, state, cutoffMs: T }))).toBe(false)
  })
  it('readMeta: the seal session and the boundary verification are read strictly (damaged -> null / false)', () => {
    expect(sessionMeta()).toMatchObject({ sealSession: { tradeDate: '2026-10-23', nextOpenMs: NEXT_OPEN }, boundaryBasis: 'broker-read', boundaryVerified: true })
    expect(readMeta({ generation: 1, state: 'done', sealSession: { tradeDate: 'x', nextOpenMs: 1 } }).sealSession).toBe(null)
    expect(readMeta({ generation: 1, state: 'done', boundaryVerified: 'yes' }).boundaryVerified).toBe(false)
  })
})

describe('ruling I: the position state the reset relies on (no new credential access)', () => {
  const NOW = T
  it('fresh flat / open is used; stale, future, absent or damaged is unknown', () => {
    expect(brokerPositionState({ state: 'flat', atMs: NOW - 1000 }, NOW)).toBe('flat')
    expect(brokerPositionState({ state: 'open', atMs: NOW - 1000 }, NOW)).toBe('open')
    expect(brokerPositionState({ state: 'flat', atMs: NOW - BROKER_FRESH_MS - 1 }, NOW)).toBe('unknown')
    expect(brokerPositionState({ state: 'flat', atMs: NOW + 120000 }, NOW)).toBe('unknown')
    expect(brokerPositionState(null, NOW)).toBe('unknown')
    expect(brokerPositionState({ state: 'maybe', atMs: NOW }, NOW)).toBe('unknown')
  })
  it('a sealing reset: the same request id is answered as sealing; any other is refused', () => {
    const m = readMeta({ generation: 2, state: 'sealing', requestId: 'erase-bbbbbbbbbbbbbbbb', cutoffMs: T })
    const r = (id) => validateRequest(okReq({ requestId: id, expected: { generation: 2, counts: { fills: 0, journal: 0 } } })).value
    expect(decideClaim(m, r('erase-bbbbbbbbbbbbbbbb'), T)).toEqual({ kind: 'sealing' })
    expect(decideClaim(m, r('erase-cccccccccccccccc'), T)).toEqual({ kind: 'reject', error: 'reset-sealing' })
  })
  it('the owner-attested seal needs the explicit statement and a request id', () => {
    expect(validateRequest({ action: 'seal', requestId: 'erase-bbbbbbbbbbbbbbbb', attestBrokerUnavailableFlat: true })).toEqual({ ok: true, value: { action: 'seal', requestId: 'erase-bbbbbbbbbbbbbbbb' } })
    expect(validateRequest({ action: 'seal', requestId: 'erase-bbbbbbbbbbbbbbbb' })).toMatchObject({ ok: false, error: 'attestation-required' })
    expect(validateRequest({ action: 'seal', attestBrokerUnavailableFlat: true })).toMatchObject({ ok: false, error: 'bad-request-id' })
  })
})

describe('review fix pass (2194bf1)', () => {
  it('F-H3: the Shadow Ledger is NOT a reset target until its LAW amendment is adopted (one switch)', () => {
    expect(SHADOW_LEDGER_RESET_ADOPTED).toBe(false)
    expect(TARGET_STORES).toEqual(['fills', 'journal'])
  })
  it('F-M2: confirmFlat is carried only as an explicit true', () => {
    expect(validateRequest(okReq({ confirmFlat: true })).value.confirmFlat).toBe(true)
    expect(validateRequest(okReq({ confirmFlat: 'yes' })).value.confirmFlat).toBe(false)
    expect(validateRequest(okReq()).value.confirmFlat).toBe(false)
  })
  it('S-L3: a request id of an OLDER finished reset is refused; the latest finished one stays idempotent', () => {
    const m = readMeta({ generation: 2, state: 'done', requestId: 'erase-bbbbbbbbbbbbbbbb', cutoffMs: T, log: [{ requestId: 'erase-aaaaaaaaaaaaaaaa' }, { requestId: 'erase-bbbbbbbbbbbbbbbb' }] })
    const r = (id) => validateRequest(okReq({ requestId: id, expected: { generation: 2, counts: { fills: 0, journal: 0 } } })).value
    expect(decideClaim(m, r('erase-aaaaaaaaaaaaaaaa'), T)).toEqual({ kind: 'reject', error: 'request-replayed' })
    expect(decideClaim(m, r('erase-bbbbbbbbbbbbbbbb'), T)).toEqual({ kind: 'already-done' })
    expect(decideClaim(m, r('erase-cccccccccccccccc'), T)).toEqual({ kind: 'new' })
  })
  it('S-L6: exact capacity counts every key written (two per attributed identity), on top of the existing shards', () => {
    const fills = Array.from({ length: 10 }, (_, i) => fill(i, T, { accountId: 3 }))
    const c = tombstoneCapacity(UID, fills, new Map(), 1)
    expect(c.total).toBe(20)
    expect(c.ok).toBe(true)
    const full = new Map(Array.from({ length: 16 }, (_, i) => [shardDocId(1, i.toString(16)), TOMBSTONE_MAX_PER_SHARD]))
    expect(tombstoneCapacity(UID, [fill(1, T)], full, 1).ok).toBe(false) // any added key overflows a full shard
    expect(tombstoneCapacity(UID, [fill(1, T)], full, 2).ok).toBe(true) // another generation's shards do not count
  })
  it('F-H1/F-M4: the poll reports the reset (start, end of the held window, how many fills were held) — counts only', () => {
    const sum = resetSummary(doneMeta(1, T), { held: 0, tombstoned: 3, unresolved: 1, quarantined: 1 })
    expect(sum).toEqual({ generation: 1, state: 'done', sealMode: 'broker-listed', cutoffAt: iso(T), heldUntil: iso(SEAL), sealSession: { tradeDate: '2026-10-23', nextOpenAt: '2026-10-23T22:00:00.000Z' }, boundaryBasis: null, boundaryVerified: false, filtered: 5, unresolvedCount: 1, unresolvedBeforeCount: 0, quarantinedCount: 1 })
    // ruling 3: only a recorded broker-verified boundary is reported as verified
    expect(resetSummary(readMeta({ generation: 1, state: 'done', sealAtMs: SEAL, boundaryBasis: 'broker-read', boundaryVerified: true }), {})).toMatchObject({ boundaryBasis: 'broker-read', boundaryVerified: true })
    expect(resetSummary(readMeta({ generation: 1, state: 'done', sealAtMs: SEAL, boundaryBasis: 'owner-statement', boundaryVerified: false }), {})).toMatchObject({ boundaryBasis: 'owner-statement', boundaryVerified: false })
    expect(resetSummary(readMeta({ generation: 1, state: 'sealing', cutoffMs: T }), {})).toMatchObject({ heldUntil: null, sealSession: null, boundaryVerified: false }) // not sealed yet
    expect(resetSummary(readMeta(null), { preCutoff: 9 })).toBe(null)
  })
})

describe('the flat boundary + live position check (replaces the sticky cut)', () => {
  const tc = require('./tradovate-core.js')
  const sealAt = Date.parse('2026-10-20T14:00:00Z') // Tue 10:00 EDT: seal session = trade date 2026-10-20 (doc §22)
  const meta = readMeta({ generation: 1, state: 'done', cutoffMs: sealAt - 60000, sealAtMs: sealAt, sealMode: 'owner-attested-broker-unavailable' })
  // the broker trade date is the naive one of the fill time (Tradovate supplies it; synthetic here)
  const mk = (id, side, price, isoT, acct = 9) => ({ id, contractId: 1, accountId: acct, instrument: 'MESZ6', side, action: side === 'buy' ? 'Buy' : 'Sell', qty: 1, price, timestamp: isoT, tradeDate: core.naiveTradeDate(Date.parse(isoT)) })
  // mirrors reset.pollFills (done) + tradovate.fills: kept = PROVEN-new fills only (pre-seal fills on 10-20, the next
  // session's on 10-21); pairing starts flat; positions decide
  const poll = (union, positions) => {
    const kept = filterFillsAfterReset('u', union, meta, new Set()).kept
    const built = tc.buildRoundTripDrafts(kept, [])
    const mism = positions ? core.positionMismatches(kept, positions) : []
    const w = core.withholdOpenCycles(built, mism)
    return { mism, drafts: w.drafts.map((d) => `${d.direction} ${d.entryAvg}->${d.exitAvg}`), open: w.openPosition && w.openPosition.dir, withheld: w.withheld }
  }
  const flat = [{ accountId: 9, contractId: 1, netPos: 0 }]
  const all = [mk(1, 'buy', 5000, '2026-10-20T13:59:30Z'), mk(2, 'sell', 5010, '2026-10-21T14:05:00Z'), mk(3, 'buy', 5020, '2026-10-21T14:30:00Z'), mk(4, 'sell', 5015, '2026-10-21T14:45:00Z')]
  it('orphan3 A/B (wrong owner statement: an entry before the seal, its exit after): the broker check withholds the phantom — same day and day 2', () => {
    expect(poll(all, flat)).toMatchObject({ mism: [1], drafts: [], withheld: 2 })
    expect(poll(all.slice(1), flat)).toMatchObject({ mism: [1], drafts: [] }) // the entry left the live list: still withheld
  })
  it('item C: a FULL DAY of trading in the next session after the reset pairs exactly as normal (every trip a draft, nothing withheld)', () => {
    const day = []
    for (let i = 0; i < 4; i++) {
      const h = 13 + i
      day.push(mk(100 + 2 * i, 'buy', 5000 + i, `2026-10-21T${h}:05:00Z`), mk(101 + 2 * i, 'sell', 5004 + i, `2026-10-21T${h}:35:00Z`))
    }
    // the evening of the seal day (seal session, after 18:00 ET it is already the NEXT trade date) counts too
    day.push(mk(120, 'sell', 5010, '2026-10-20T22:30:00Z'), mk(121, 'buy', 5006, '2026-10-20T23:00:00Z'))
    const out = poll(day, flat)
    expect(out).toMatchObject({ mism: [], withheld: 0, open: null })
    expect(out.drafts).toEqual(['short 5010->5006', 'long 5000->5004', 'long 5001->5005', 'long 5002->5006', 'long 5003->5007'])
  })
  it('item C: trading in the SEAL session after the seal is never paired (it is unresolved, shown by the panel)', () => {
    const sealDay = [mk(130, 'buy', 5000, '2026-10-20T15:00:00Z'), mk(131, 'sell', 5003, '2026-10-20T15:30:00Z')]
    expect(poll(sealDay, flat)).toMatchObject({ mism: [], drafts: [], withheld: 0 })
    expect(filterFillsAfterReset('u', sealDay, meta, new Set()).unresolved.map((f) => f.id)).toEqual([130, 131])
  })
  it('day-31 aging: once the stray closing fill left the 30-day window the stream agrees again and the real trade shows', () => {
    expect(poll(all.slice(2), flat)).toMatchObject({ mism: [], drafts: ['long 5020->5015'], withheld: 0 })
  })
  it('orphan3 C (attested seal, Tradovate list truncated mid-cycle before the reset): no false cut — every real post-seal trade kept', () => {
    const fp = [mk(10, 'sell', 4990, '2026-10-20T09:00:00Z'), mk(11, 'buy', 5000, '2026-10-21T14:10:00Z'), mk(12, 'sell', 5005, '2026-10-21T14:20:00Z'), mk(13, 'buy', 5010, '2026-10-21T15:00:00Z'), mk(14, 'sell', 5020, '2026-10-21T15:10:00Z')]
    expect(poll(fp, flat)).toEqual({ mism: [], drafts: ['long 5000->5005', 'long 5010->5020'], open: null, withheld: 0 })
  })
  it('orphan3 D (a pre-reset round trip whose entry rolls out of the live list): nothing changes, poll after poll', () => {
    const post = [mk(22, 'buy', 5000, '2026-10-21T14:10:00Z'), mk(23, 'sell', 5006, '2026-10-21T14:20:00Z')]
    for (const live of [[mk(20, 'buy', 4980, '2026-10-20T08:00:00Z'), mk(21, 'sell', 4985, '2026-10-20T08:30:00Z'), ...post], [mk(21, 'sell', 4985, '2026-10-20T08:30:00Z'), ...post], post]) {
      expect(poll(live, flat)).toEqual({ mism: [], drafts: ['long 5000->5006'], open: null, withheld: 0 })
    }
  })
  it('R6d-trunc: same-direction pre-reset trades never "net back" — irrelevant now, post-seal trades pair normally', () => {
    const pre = [mk(30, 'buy', 1, '2026-10-20T08:00:00Z'), mk(31, 'buy', 1, '2026-10-20T09:00:00Z')]
    const post = [mk(32, 'buy', 5000, '2026-10-21T15:00:00Z'), mk(33, 'sell', 5001, '2026-10-21T15:05:00Z')]
    expect(poll([...pre, ...post], flat)).toMatchObject({ mism: [], drafts: ['long 5000->5001'] })
  })
  it('two accounts with OPPOSITE open positions: each matches its own broker position — nothing withheld; a wrong one is', () => {
    const f = [mk(40, 'buy', 5000, '2026-10-21T15:00:00Z', 1), mk(41, 'sell', 5000, '2026-10-21T15:00:00Z', 2)]
    expect(core.positionMismatches(f, [{ accountId: 1, contractId: 1, netPos: 1 }, { accountId: 2, contractId: 1, netPos: -1 }])).toEqual([])
    expect(core.positionMismatches(f, [{ accountId: 1, contractId: 1, netPos: 0 }, { accountId: 2, contractId: 1, netPos: -1 }])).toEqual([1])
  })
  it('wrong owner statement, stray open position: withheld with the note -> closed at the broker and its closing fill listed after the seal -> withheld until it ages out (documented)', () => {
    const stray = [mk(50, 'buy', 5000, '2026-10-20T13:00:00Z')] // before the seal: held
    expect(poll(stray, [{ accountId: 9, contractId: 1, netPos: 1 }]).mism).toEqual([1]) // broker +1, fills since 0
    const closed = [...stray, mk(51, 'sell', 5010, '2026-10-21T16:00:00Z')]
    expect(poll(closed, flat).mism).toEqual([1]) // broker 0, fills since -1: still withheld (no hidden state explains it)
    expect(poll([], flat).mism).toEqual([]) // once the closing fill has aged out, it clears by itself
  })
  it('a position opened AFTER the seal whose entry is listed: matches; positions unreadable -> no guess (nothing withheld)', () => {
    const f = [mk(60, 'buy', 5000, '2026-10-21T15:00:00Z')]
    expect(poll(f, [{ accountId: 9, contractId: 1, netPos: 1 }])).toMatchObject({ mism: [], open: 'long' })
    expect(poll(f, null)).toMatchObject({ mism: [], open: 'long', withheld: 0 })
  })
  it('an unattributed post-seal fill: the contract is compared as a whole across accounts', () => {
    const f = [{ ...mk(70, 'buy', 5000, '2026-10-21T15:00:00Z'), accountId: null }]
    expect(core.positionMismatches(f, [{ accountId: 1, contractId: 1, netPos: 1 }])).toEqual([])
    expect(core.positionMismatches(f, [{ accountId: 1, contractId: 1, netPos: 0 }])).toEqual([1])
  })
})

describe('fin F-MEDIUM (f33293e review): the live position check ALWAYS runs after a sealed reset', () => {
  const tc = require('./tradovate-core.js')
  it('the plan: check whenever the reset is sealed — no "outside-window" skip any more', () => {
    const NOW = Date.parse('2026-12-01T15:00:00Z')
    expect(core.positionCheckPlan(NOW - 29 * 86400000, NOW)).toBe('check')
    expect(core.positionCheckPlan(NOW - 31 * 86400000, NOW)).toBe('check')
    expect(core.positionCheckPlan(NOW - 400 * 86400000, NOW)).toBe('check')
    expect(core.positionCheckPlan(NaN, NOW)).toBe('no-seal')
  })
  it('adv3 carry-in: a seal-session long (unresolved) closed on day 10 (proven) never yields a phantom short, before OR after seal + 30 d', () => {
    const D = 86400000
    const seal = Date.parse('2026-11-02T15:00:00Z') // Mon 10:00 ET
    const s = core.sealSessionFor({ sealAtMs: seal })
    const meta = readMeta({ generation: 1, state: 'done', sealAtMs: seal, sealSession: { tradeDate: s.tradeDate, nextOpenMs: s.nextOpenMs }, boundaryVerified: true })
    let id = 1
    const mk = (ms, action, price) => ({ id: id++, contractId: 9, action, qty: 1, price, timestamp: new Date(ms).toISOString(), accountId: 7, tradeDate: core.naiveTradeDate(ms) })
    const all = [mk(seal + 3600e3, 'Buy', 6000), mk(seal + 10 * D + 3 * 3600e3, 'Sell', 6010)]
    for (let d = 11; d <= 45; d++) { const t = seal + d * D + 2 * 3600e3; all.push(mk(t, 'Buy', 6000), mk(t + 600e3, 'Sell', 6002)) }
    const seen = {}
    for (const off of [20, 29.9, 30.5, 35, 39.9, 40.5, 44]) {
      const now = seal + off * D
      const window = all.filter((f) => Date.parse(f.timestamp) <= now && Date.parse(f.timestamp) >= now - 30 * D)
      const kept = filterFillsAfterReset('u', window, meta, new Set()).kept
      const rows = kept.map((f) => ({ id: f.id, contractId: 9, instrument: 'MESZ6', side: /sell/i.test(f.action) ? 'sell' : 'buy', qty: 1, price: f.price, timestamp: f.timestamp }))
      const built = tc.buildRoundTripDrafts(rows, [])
      expect(core.positionCheckPlan(seal, now)).toBe('check')
      const mism = core.positionMismatches(kept, [{ accountId: 7, contractId: 9, netPos: 0 }])
      const w = core.withholdOpenCycles(built, mism)
      // never a wrong draft and never a phantom open position: either withheld (visible) or correct
      expect(w.drafts.every((d) => d.direction === 'long' && d.exitAvg - d.entryAvg === 2)).toBe(true)
      expect(w.openPosition).toBe(null)
      seen[off] = { mism: mism.length, drafts: w.drafts.length }
    }
    // withheld while the day-10 closing fill is in the 30-day read window (also past seal + 30 d) ...
    for (const off of [20, 29.9, 30.5, 35, 39.9]) expect(seen[off]).toEqual({ mism: 1, drafts: 0 })
    // ... and normal again once it has left the window (no carry-in inferred)
    expect(seen[40.5].mism).toBe(0)
    expect(seen[40.5].drafts).toBeGreaterThan(20)
    expect(seen[44].mism).toBe(0)
  })
  it('FP8 is now fail-closed: an entry that left the window with its exit still in it is a (visible) mismatch for as long as the position was held', () => {
    const NOW = Date.parse('2026-12-01T15:00:00Z')
    const inWindow = [{ contractId: 1, accountId: 1, action: 'Sell', qty: 1, timestamp: new Date(NOW - 86400000).toISOString() }]
    expect(core.positionMismatches(inWindow, [{ accountId: 1, contractId: 1, netPos: 0 }])).toEqual([1]) // withheld, never a phantom short
    expect(core.positionMismatches([], [{ accountId: 1, contractId: 1, netPos: 0 }])).toEqual([]) // the exit left the window too: clear
  })
})

describe('fin F-LOW (f33293e review): account ids are numbers or digit strings only', () => {
  it('true, [7], {}, 1.5, NaN, "" and "7a" never attribute a fill', () => {
    for (const bad of [true, false, [7], {}, 1.5, NaN, Infinity, '', ' ', '7a', null, undefined]) {
      expect(core.hasAccount({ accountId: bad })).toBe(false)
      expect(core.classifyAfterReset('u', { id: 1, accountId: bad, timestamp: '2026-10-27T15:00:00Z', tradeDate: '2026-10-27' }, { tradeDate: '2026-10-23', nextOpenMs: 0 }, new Set())).toBe('quarantined')
    }
    for (const ok of [7, '7', ' 7 ', 0]) expect(core.hasAccount({ accountId: ok })).toBe(true)
    expect(core.positionMismatches([{ contractId: 1, accountId: true, action: 'Buy', qty: 1 }], [{ accountId: 1, contractId: 1, netPos: 1 }])).toEqual([]) // compared as a whole, never as account 1
  })
})

describe('fin LOW-1 (04bb334 review): during ANY mismatch every draft and the open position are withheld', () => {
  const tc = require('./tradovate-core.js')
  it('adv4 scenario D: a carry-in on contract 10 / account 8 withholds the contract-9 / account-7 drafts too; normal once it clears', () => {
    const D = 86400000
    const seal = Date.parse('2026-11-02T15:00:00Z')
    const s = core.sealSessionFor({ sealAtMs: seal })
    const meta = readMeta({ generation: 1, state: 'done', sealAtMs: seal, sealSession: { tradeDate: s.tradeDate, nextOpenMs: s.nextOpenMs }, boundaryVerified: true })
    let id = 1
    const mk = (ms, action, price, o = {}) => ({ id: id++, contractId: 9, action, qty: 1, price, timestamp: new Date(ms).toISOString(), accountId: 7, tradeDate: core.naiveTradeDate(ms), ...o })
    const all = [mk(seal + 3600e3, 'Buy', 6000, { accountId: 8, contractId: 10 }), mk(seal + 10 * D, 'Sell', 6010, { accountId: 8, contractId: 10 })]
    for (let d = 11; d <= 60; d++) { const t = seal + d * D + 2 * 3600e3; all.push(mk(t, 'Buy', 6000), mk(t + 600e3, 'Sell', 6002)) }
    const broker = [{ accountId: 7, contractId: 9, netPos: 0 }, { accountId: 8, contractId: 10, netPos: 0 }]
    const at = (off) => {
      const now = seal + off * D
      const kept = filterFillsAfterReset('u', all.filter((f) => Date.parse(f.timestamp) <= now && Date.parse(f.timestamp) >= now - 30 * D), meta, new Set()).kept
      const rows = kept.map((f) => ({ id: f.id, contractId: f.contractId, instrument: 'MES', side: /sell/i.test(f.action) ? 'sell' : 'buy', qty: 1, price: f.price, timestamp: f.timestamp }))
      return { mism: core.positionMismatches(kept, broker), w: core.withholdOpenCycles(tc.buildRoundTripDrafts(rows, []), core.positionMismatches(kept, broker)) }
    }
    for (const off of [15, 35, 39.9]) {
      const { mism, w } = at(off)
      expect(mism).toEqual([10])
      expect(w).toMatchObject({ drafts: [], openPosition: null, withheldAll: true })
      expect(w.withheld).toBeGreaterThan(0)
    }
    const after = at(40.5)
    expect(after.mism).toEqual([])
    expect(after.w.withheldAll).toBe(false)
    expect(after.w.drafts.length).toBeGreaterThan(20)
    expect(after.w.drafts.every((d) => String(d.contractId) === '9' && d.direction === 'long' && d.exitAvg - d.entryAvg === 2)).toBe(true)
  })
  it('no mismatch: drafts and open position pass through unchanged (never-reset owners never call it with a list)', () => {
    const built = { drafts: [{ contractId: 1 }], openPosition: { contractId: 2 } }
    expect(core.withholdOpenCycles(built, [])).toEqual({ drafts: built.drafts, openPosition: built.openPosition, withheld: 0, withheldAll: false })
    expect(core.withholdOpenCycles(built, [2])).toEqual({ drafts: [], openPosition: null, withheld: 2, withheldAll: true })
  })
})
