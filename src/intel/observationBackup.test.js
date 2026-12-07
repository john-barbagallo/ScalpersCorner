// Trading Intelligence V1.1 — backup & restore of the readiness & market OBSERVATION LOG, carried as an optional section
// of the Daily notes & discipline file. SYNTHETIC observations only (invented values, ids and times).
import { describe, it, expect } from 'vitest'
import { observationsSection, observationsDigest, readObservationsSection, planObservations, applyObservations, cleanObservation } from './observationBackup.js'
import { okObservation, readLog, logRecord, observeEntries } from './observationLog.js'
import { linkSession } from './link.js'
import { INTEL_RULES } from './intelConfig.js'
import { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, restoreIsNoop } from '../backup/deviceNotes.js'
import { labStorageScope } from '../review/storageScope.js'
import { etSessionDayKey } from '../account/tradeCount.js'
import { parseV18, planV18 } from '../test/fixtures/v18DeviceNotesParser.js'

const ME = labStorageScope('uid-synthetic-a')
const OTHER = labStorageScope('uid-synthetic-b')
const H1 = 'h-primary', H2 = 'h-0123456789abcdef'
const E1 = 'e-1111111111111111', E2 = 'e-2222222222222222'
const ms = (iso) => Date.parse(iso)
// an observation as the device stores it: d is the ES trade date of the instant (18:00 ET roll)
const ob = (f, v, iso, { h = H1, e = E1, src, close } = {}) => {
  const at = ms(iso)
  const o = { f, v, at, d: etSessionDayKey(new Date(at)), h, e }
  if (src) o.src = src
  if (close) o.close = close
  return o
}
// a populated device: two evaluations, readiness + market, a cleared value, a feed VIX, both sides of the DST change
const LOG = [
  ob('focus', 7, '2026-03-05T13:50:00Z'), ob('stress', 3, '2026-03-05T13:51:00Z'), ob('sleep', 6, '2026-03-05T13:51:30Z'),
  ob('atr', 12.5, '2026-03-05T13:52:00Z'), ob('atrBaseline', 11, '2026-03-05T13:52:10Z'),
  ob('vix', 'NORMAL', '2026-03-05T13:53:00Z', { src: 'feed', close: '18.4|2026-03-04|close' }),
  ob('focus', 5, '2026-03-05T15:10:00Z'), // after the first trade (15:00Z): never pre-trade
  ob('focus', 8, '2026-03-06T14:20:00Z'), ob('stress', null, '2026-03-06T14:25:00Z'), // cleared: stays cleared
  ob('focus', 6, '2026-03-06T22:59:00Z'), // 17:59 EST Friday: trade date 2026-03-06
  ob('focus', 9, '2026-03-06T23:01:00Z'), // 18:01 EST Friday: rolls to the next trade date as the app defines it (2026-03-07)
  ob('focus', 4, '2026-03-09T13:35:00Z', { h: H2, e: E2 }), // EDT after the change, another evaluation
  ob('vix', 'HIGH', '2026-03-09T13:36:00Z', { h: H2, e: E2, src: 'user' }),
]
const TODAY = '2026-03-11'
const local = (obs = [], invalid = false) => ({ obs, invalid })
const sec = (obs = LOG, owner = ME) => readObservationsSection(observationsSection(obs, owner))
const plan = (loc, inc, o = {}) => planObservations(loc, inc, { scope: ME, today: TODAY, ...o })

describe('the section: exactly the stored observations, nothing derived', () => {
  it('round trip keeps every observation, timestamp, history, evaluation, source and cleared value exactly', () => {
    expect(LOG.every(okObservation)).toBe(true)
    expect(LOG[9].d).toBe('2026-03-06')
    expect(LOG[10].d).toBe('2026-03-07') // the 18:00 ET roll is in the stored trade date, never recomputed
    const r = sec()
    expect(r.error).toBeUndefined()
    expect(r.owner).toBe(ME)
    expect(r.obs).toEqual(LOG)
    expect(r.obs[8].v).toBeNull()
    expect(r.obs[5]).toEqual({ f: 'vix', v: 'NORMAL', at: LOG[5].at, d: '2026-03-05', h: H1, e: E1, src: 'feed', close: '18.4|2026-03-04|close' })
  })
  it('refuses the whole section for anything the device could not store, or an unknown owner', () => {
    const bad = [
      { ...observationsSection(LOG, ME), v: 2 },
      { ...observationsSection(LOG, ME), owner: 'someone' },
      { ...observationsSection(LOG, ME), obs: 'x' },
      observationsSection([{ ...LOG[0], v: 11 }], ME), // a rating out of range
      observationsSection([{ ...LOG[0], at: -1 }], ME),
      observationsSection([{ ...LOG[0], d: '03/05/2026' }], ME),
      observationsSection([{ ...LOG[0], f: 'mood' }], ME),
      { v: 1, owner: ME, obs: [{ ...LOG[0], extra: 1 }] }, // a key the device never writes
      { v: 1, owner: ME, obs: [{ ...LOG[0], src: 'user' }] }, // a source on a non-VIX field
      { v: 1, owner: ME, obs: Array.from({ length: INTEL_RULES.LOG_MAX + 1 }, () => LOG[0]) },
    ]
    for (const b of bad) expect(readObservationsSection(b).error).toBeTruthy()
  })
})

describe('restore plan: additive, deterministic, never overwrites, never re-dates', () => {
  it('a clean browser gets every past observation back, unchanged; today is held', () => {
    const p = plan(local(), sec(), { today: '2026-03-09' })
    expect(p.status).toBe('ok')
    expect(p.today).toBe(2) // the two Monday 2026-03-09 (EDT) observations
    expect(p.add.map(cleanObservation)).toEqual(LOG.filter((o) => o.d < '2026-03-09').sort((a, b) => a.at - b.at))
    const after = plan(local(), sec())
    expect(after.add).toHaveLength(LOG.length)
    expect(applyObservations([], after)).toEqual([...LOG].sort((a, b) => a.at - b.at))
  })
  it('a duplicate restore adds nothing (no sample inflation) and is a no-op', () => {
    const once = applyObservations([], plan(local(), sec()))
    const again = plan(local(once), sec())
    expect(again.add).toEqual([])
    expect(again.same).toBe(LOG.length)
    expect(applyObservations(once, again)).toBeNull()
  })
  it('overlapping histories: only what is missing is added; the device order of its own observations is unchanged', () => {
    const mine = LOG.slice(0, 7)
    const p = plan(local(mine), sec())
    expect(p.same).toBe(7)
    expect(p.add).toHaveLength(LOG.length - 7)
    const merged = applyObservations(mine, p)
    expect(merged.slice(0, 7)).toEqual(mine)
  })
  it('a conflicting observation (same field, date, account, evaluation and instant; another value) keeps this device\'s', () => {
    const mine = [{ ...LOG[0], v: 2 }]
    const p = plan(local(mine), sec())
    expect(p.conflicts.map((c) => c.incoming)).toContainEqual(LOG[0])
    const merged = applyObservations(mine, p)
    expect(merged.filter((o) => o.f === 'focus' && o.at === LOG[0].at)).toEqual([mine[0]])
  })
  it('evaluations stay apart: the same instant under another evaluation is a different observation', () => {
    const p = plan(local([{ ...LOG[0], e: E2, v: 1 }]), sec([LOG[0]]))
    expect(p.add).toEqual([LOG[0]])
    expect(p.conflicts).toEqual([])
  })
  it('another user\'s observations are never added; an unreadable log here is never written over', () => {
    expect(plan(local(), sec(LOG, OTHER)).status).toBe('other-user')
    expect(applyObservations([], plan(local(), sec(LOG, OTHER)))).toBeNull()
    expect(plan(local([], true), sec()).status).toBe('local-unreadable')
  })
  it('older than the log keeps: not restored (never a promise the log cannot keep); over the cap: nothing added', () => {
    const old = ob('focus', 5, '2024-01-03T14:00:00Z')
    expect(plan(local(), sec([old])).tooOld).toBe(1)
    const full = Array.from({ length: INTEL_RULES.LOG_MAX }, (_, i) => ({ ...LOG[0], at: LOG[0].at - (i + 1) * 1000 }))
    const p = plan(local(full), sec())
    expect(p.overCap).toBe(true)
    expect(applyObservations(full, p)).toBeNull()
  })
  it('names how many restored observations belong to an account history this browser does not have', () => {
    expect(plan(local(), sec(), { knownHistories: [H1] }).unlinked).toBe(2)
    expect(plan(local(), sec(), { knownHistories: [H1, H2] }).unlinked).toBe(0)
  })
  it('after a restore, today\'s Session Check logging works exactly as before (nothing re-logged, nothing doubled)', () => {
    const restored = applyObservations([], plan(local(), sec(), { today: '2026-03-11' }))
    const entries = { focus: { value: '7', enteredAtMs: ms('2026-03-11T13:00:00Z'), sessionKey: '2026-03-11' } }
    const once = observeEntries(restored, { entries, tradeDate: '2026-03-11', historyId: H1, evalId: E1, nowMs: ms('2026-03-11T13:01:00Z') })
    expect(once.length).toBe(restored.length + 1)
    expect(observeEntries(once, { entries, tradeDate: '2026-03-11', historyId: H1, evalId: E1, nowMs: ms('2026-03-11T13:02:00Z') })).toBe(once)
    expect(readLog(logRecord(once)).obs).toEqual(once)
  })
})

describe('integrity review fixes', () => {
  it('M1: another device\'s readings of a field and day this device already has are NOT mixed in (its latest pre-trade value stays its own)', () => {
    const mine = [ob('focus', 8, '2026-03-10T14:00:00Z')]
    const theirs = [ob('focus', 5, '2026-03-10T14:10:00Z'), ob('stress', 2, '2026-03-10T14:11:00Z')]
    const p = plan(local(mine), sec(theirs))
    expect(p.add).toEqual([theirs[1]]) // stress: a group this device does not have
    expect(p.conflicts.map((c) => c.incoming)).toEqual([theirs[0]])
    const merged = applyObservations(mine, p)
    const s = { day: '2026-03-10', firstEntryMs: ms('2026-03-10T14:20:00Z') }
    const ctx = { historyId: H1, evalId: E1, mode: 'workspace' }
    expect(linkSession(s, { obs: merged, ...ctx }).fields.focus).toEqual(linkSession(s, { obs: mine, ...ctx }).fields.focus)
    expect(linkSession(s, { obs: merged, ...ctx }).fields.focus.value).toBe(8)
  })
  it('M2: an observation whose time is outside its trading day is refused; the 18:00 ET tick grace is accepted', () => {
    const forged = { ...LOG[0], at: ms('2025-01-02T14:00:00Z') }
    expect(readObservationsSection(observationsSection([forged], ME)).error).toMatch(/time outside its trading day/)
    const tick = { f: 'focus', v: null, at: ms('2026-03-05T23:00:20Z'), d: '2026-03-05', h: H1, e: E1 }
    expect(readObservationsSection(observationsSection([tick], ME)).error).toBeUndefined()
  })
  it('L2: past trade dates are merged in time order; the current trade date\'s observations stay last, in their own order', () => {
    const todayObs = [ob('focus', 6, '2026-03-11T14:00:00Z'), ob('focus', 7, '2026-03-11T13:59:00Z', { e: E2 })]
    const pastMine = [ob('sleep', 5, '2026-03-04T14:00:00Z')]
    const merged = applyObservations([...pastMine, ...todayObs], plan(local([...pastMine, ...todayObs]), sec()))
    expect(merged.slice(-2)).toEqual(todayObs)
    const past = merged.slice(0, -2).map((o) => o.at)
    expect(past).toEqual([...past].sort((a, b) => a - b))
  })
})

describe('Trading Intelligence parity: identical evidence -> identical results', () => {
  const sessions = [
    { day: '2026-03-05', firstEntryMs: ms('2026-03-05T15:00:00Z') },
    { day: '2026-03-06', firstEntryMs: ms('2026-03-06T14:30:00Z') },
    { day: '2026-03-09', firstEntryMs: ms('2026-03-09T13:40:00Z') },
  ]
  const ctxs = [{ historyId: H1, evalId: E1, mode: 'workspace' }, { historyId: H2, evalId: E2, mode: 'workspace' }, { historyId: H1, evalId: null, mode: 'legacy' }]
  it('every session, field and status is the same before backup and after a restore into a clean browser', () => {
    const restored = applyObservations([], plan(local(), sec()))
    for (const s of sessions) for (const c of ctxs) expect(linkSession(s, { obs: restored, ...c })).toEqual(linkSession(s, { obs: LOG, ...c }))
  })
  it('an after-trade observation stays after-trade; a cleared value stays cleared; nothing joins another evaluation', () => {
    const restored = applyObservations([], plan(local(), sec()))
    const d5 = linkSession(sessions[0], { obs: restored, historyId: H1, evalId: E1, mode: 'workspace' })
    expect(d5.fields.focus).toMatchObject({ status: 'pre-trade', value: 7, after: true })
    const d6 = linkSession(sessions[1], { obs: restored, historyId: H1, evalId: E1, mode: 'workspace' })
    expect(d6.fields.stress.status).not.toBe('pre-trade')
    const d9 = linkSession(sessions[2], { obs: restored, historyId: H1, evalId: E1, mode: 'workspace' })
    expect(d9.fields.focus.status).toBe('none') // the Monday focus 4 is the OTHER evaluation's: never joined here
    const d7 = linkSession({ day: '2026-03-07', firstEntryMs: ms('2026-03-07T14:00:00Z') }, { obs: restored, historyId: H1, evalId: E1, mode: 'workspace' })
    expect(d7.fields.focus).toMatchObject({ status: 'pre-trade', value: 9 }) // the 18:01 Friday statement keeps its rolled trade date
    expect(linkSession(sessions[2], { obs: restored, historyId: H2, evalId: E2, mode: 'workspace' }).fields.focus.value).toBe(4)
  })
  it('a duplicate restore leaves every result unchanged (no inflated sample)', () => {
    const once = applyObservations([], plan(local(), sec()))
    const twice = applyObservations(once, plan(local(once), sec())) || once
    for (const s of sessions) expect(linkSession(s, { obs: twice, historyId: H1, evalId: E1, mode: 'workspace' })).toEqual(linkSession(s, { obs: once, historyId: H1, evalId: E1, mode: 'workspace' }))
  })
})

describe('inside the Daily notes & discipline file (still version 1)', () => {
  const NOTES = { 'Sim A|2026-03-05': { plan: 'yes', text: 'Synthetic note.', atMs: ms('2026-03-05T22:00:00Z') } }
  const file = (obs = LOG, owner = ME) => prepareDeviceNotes({ dayNotes: NOTES, flatChecks: {}, observations: { obs, owner } }, { createdAt: '2026-03-11T01:00:00.000Z', commit: 'test' })
  const loc = (o = {}) => ({ dayNotes: {}, flatChecks: {}, observations: local(), scope: ME, today: TODAY, ...o })
  it('written only when there are observations; a file without them is exactly what it was', () => {
    const none = prepareDeviceNotes({ dayNotes: NOTES, flatChecks: {} }, { createdAt: '2026-03-11T01:00:00.000Z', commit: 'test' })
    const empty = prepareDeviceNotes({ dayNotes: NOTES, flatChecks: {}, observations: { obs: [], owner: ME } }, { createdAt: '2026-03-11T01:00:00.000Z', commit: 'test' })
    expect(empty.text).toBe(none.text)
    expect(JSON.parse(none.text).observations).toBeUndefined()
    const f = file()
    expect(f.counts.observations).toBe(LOG.length)
    expect(JSON.parse(f.text).version).toBe(1)
  })
  it('backup -> clean browser -> restore: notes and observations come back; then the same file is a no-op', () => {
    const parsed = parseDeviceNotes(file().text)
    expect(parsed.error).toBeUndefined()
    const p = planNotesRestore(loc(), parsed)
    expect(restoreIsNoop(p)).toBe(false)
    const out = applyNotesRestore(loc(), p)
    expect(out.observations).toEqual([...LOG].sort((a, b) => a.at - b.at))
    const p2 = planNotesRestore(loc({ dayNotes: out.dayNotes, observations: local(out.observations) }), parsed)
    expect(restoreIsNoop(p2)).toBe(true)
  })
  it('another user\'s file: the notes follow the existing rules, the observations are refused and said so (never a silent no-op)', () => {
    const parsed = parseDeviceNotes(file(LOG, OTHER).text)
    const p = planNotesRestore(loc({ dayNotes: NOTES }), parsed)
    expect(p.obs.status).toBe('other-user')
    expect(restoreIsNoop(p)).toBe(false)
    expect(applyNotesRestore(loc({ dayNotes: NOTES }), p).observations).toBeUndefined()
  })
  it('a damaged, edited, truncated or inconsistent observations section refuses the WHOLE file', () => {
    const o = JSON.parse(file().text)
    const edit = (fn) => { const c = JSON.parse(JSON.stringify(o)); fn(c); return JSON.stringify(c) }
    expect(parseDeviceNotes(edit((c) => { c.observations.obs[0].v = 1 })).error).toMatch(/checksum mismatch — the readiness observations/)
    expect(parseDeviceNotes(edit((c) => { c.observations.obs[0].at += 1 })).error).toMatch(/checksum mismatch/)
    expect(parseDeviceNotes(edit((c) => { c.counts.observations = 1 })).error).toMatch(/counts do not match/)
    expect(parseDeviceNotes(edit((c) => { delete c.observations })).error).toMatch(/names readiness observations it does not hold/)
    expect(parseDeviceNotes(edit((c) => { c.observations.obs.push({ ...c.observations.obs[0], f: 'mood' }); c.observationsSha256 = observationsDigest(c.observations); c.counts.observations++ })).error).toMatch(/malformed/)
    expect(parseDeviceNotes(file().text.slice(0, -40)).error).toMatch(/not complete JSON/)
  })
  it('older builds: the FROZEN V1.8 parser still reads such a file and restores its notes (it ignores the section)', () => {
    const v18 = parseV18(file().text)
    expect(v18.error).toBeUndefined()
    expect(v18.dayNotes).toEqual(NOTES)
    expect(planV18({ dayNotes: {}, flatChecks: {} }, v18).add).toEqual(Object.keys(NOTES))
  })
})
