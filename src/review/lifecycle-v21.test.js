// V2.1 ACCOUNT LIFECYCLE — archive / fresh start / reused labels / full-backup restore / shell scoping. SYNTHETIC rows only,
// over real (fake-)IndexedDB transactions.
import { describe, it, expect, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState } from './store.js'
import { createAutosave } from './autosave.js'
import { labStorageScope, historyDbName } from './storageScope.js'
import { createHistoryManager, PRIMARY_HISTORY_ID } from './histories.js'
import { prepareHistoryBundle } from './historyBundle.js'
import { planBundleRestore, describeRestore } from './bundleRestore.js'
import { shellDayCounts, activityGuardDay } from './shellCounts.js'
import { clampBounds } from '../dashboard/range.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

vi.setConfig({ testTimeout: 30000 })

const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
const day = (d, buy, sell, bp, sp, pnl, hh = '10') => r({ buy, sell, bp, sp, pnl, bt: `${d} ${hh}:00:00`, st: `${d} ${hh}:05:00` })
// the OLD evaluation: Oct 5 and Oct 6 (+$100, +$50)
const OLD = [day('10/05/2026', '100', '101', '5000.00', '5002.00', '$100.00'), day('10/06/2026', '200', '201', '5010.00', '5011.00', '$50.00')]
// the NEW evaluation, three later days, imported one file at a time (-$25, +$75, +$12.50)
const NEW = [
  day('10/12/2026', '300', '301', '5020.00', '5019.50', '-$25.00'),
  day('10/13/2026', '400', '401', '5030.00', '5031.50', '$75.00'),
  day('10/14/2026', '500', '501', '5040.00', '5040.25', '$12.50'),
]
const imp = (s, rows, name, label) => importText(s, toCsv(rows), { fileName: name, accountLabel: label }).state

const A = labStorageScope('synthetic-user-a')
const T0 = Date.parse('2026-10-16T21:00:00.000Z')
const clock = () => { let t = T0; return () => new Date((t += 1000)) }
const settle = (ms = 30) => new Promise((res) => setTimeout(res, ms))
let idN = 0
const ids = () => () => 'h-' + String(++idN).padStart(16, '0')
const manager = (idb, scope = A) => createHistoryManager({ scope, idb, now: clock(), channelName: null })
const okFlush = () => Promise.resolve({ ok: true, historyId: null, localRevision: null })
async function save(idb, state, id = PRIMARY_HISTORY_ID) {
  const a = createAutosave({ idb, scope: A, dbName: historyDbName(A, id), channel: null, commit: 'test', now: clock() })
  await a.start()
  await a.request({ lab: state, baseline: {} })
  await settle(150)
  const out = { save: a.state.save, phase: a.state.phase, rev: a.state.localRevision }
  await a.close()
  return out
}

async function oldAndNew() {
  const idb = new IDBFactory()
  expect((await save(idb, imp(emptyState(), OLD, 'old.csv', 'Eval 2'))).save).toBe('saved')
  const m = manager(idb)
  await m.start()
  const res = await m.startFresh({ label: 'Eval 3', type: 'tpt-eval', previousLabel: 'Eval 2', previousType: 'tpt-eval' }, okFlush, { newId: ids() })
  expect(res.ok).toBe(true)
  return { idb, m, newId: res.id }
}

describe('starting a new evaluation never changes the archived one', () => {
  it('archived totals, stored copy and backup file are identical after every later import into the new history', async () => {
    const { idb, m, newId } = await oldAndNew()
    const before = { d: await m.describe(PRIMARY_HISTORY_ID), b: await m.exportBackup(PRIMARY_HISTORY_ID) }
    expect(before.d).toMatchObject({ kind: 'ok', trips: 2, grossCents: 15000 })
    let s = emptyState()
    for (const [i, rw] of NEW.entries()) {
      s = imp(s, NEW.slice(0, i + 1), `new-${i}.csv`, 'Eval 3') // each daily export repeats the earlier days
      expect((await save(idb, s, newId)).save).toBe('saved')
      expect(await m.describe(PRIMARY_HISTORY_ID)).toEqual(before.d)
      expect((await m.exportBackup(PRIMARY_HISTORY_ID)).text).toBe(before.b.text)
      void rw
    }
    expect(await m.describe(newId)).toMatchObject({ kind: 'ok', trips: 3, grossCents: 6250 })
    // and the archived history refuses a write of its own (sealed): nothing can add to it later
    const late = await save(idb, imp(emptyState(), [...OLD, ...NEW], 'late.csv', 'Eval 2'))
    expect(late.phase).toBe('archived') // opened read-only: the change is never written
    expect(await m.describe(PRIMARY_HISTORY_ID)).toEqual(before.d)
    m.close()
  })
})

describe('a reused account label is caught by its dates (findElsewhere incoming)', () => {
  it('rows under the archived label dated on or before its last trading day are reported; later or other-label rows are not', async () => {
    const { idb, m, newId } = await oldAndNew()
    void idb
    const keys = ['900|901'] // no matching fills: only the dates can tell
    expect(await m.findElsewhere(keys, newId, { accountLabel: 'Eval 2', days: ['2026-10-06', '2026-10-05', '2026-10-07'] }))
      .toEqual([{ id: PRIMARY_HISTORY_ID, label: 'Eval 2', status: 'archived', matches: 0, overlap: { accountLabel: 'Eval 2', lastDay: '2026-10-06', rows: 2 } }])
    expect(await m.findElsewhere(keys, newId, { accountLabel: 'Eval 2', days: ['2026-10-07', '2026-10-12'] })).toEqual([])
    expect(await m.findElsewhere(keys, newId, { accountLabel: 'Eval 3', days: ['2026-10-05'] })).toEqual([])
    expect(await m.findElsewhere(keys, newId)).toEqual([]) // no incoming: the fill check alone, as before
    m.close()
  })
  it('matching fills and a dated overlap are reported together', async () => {
    const { idb, m, newId } = await oldAndNew()
    void idb
    const out = await m.findElsewhere(['100|101', '999|998'], newId, { accountLabel: 'Eval 2', days: ['2026-10-05', '2026-10-20'] })
    expect(out).toEqual([{ id: PRIMARY_HISTORY_ID, label: 'Eval 2', status: 'archived', matches: 1, overlap: { accountLabel: 'Eval 2', lastDay: '2026-10-06', rows: 1 } }])
    m.close()
  })
})

describe('restoring the account list from a "Download all histories" file', () => {
  async function bundleOf(m) {
    const reg = m.state.registry
    const items = {}
    for (const h of reg.histories) { const e = await m.exportBackup(h.id); items[h.id] = e.ok ? { kind: 'ok', text: e.text } : { kind: 'empty' } }
    const b = prepareHistoryBundle(reg, items, { createdAt: '2026-10-16T22:00:00.000Z', commit: 'test' })
    expect(b.error).toBeUndefined()
    return b.bytes
  }
  it('every history comes back ARCHIVED with its name and type; the current account here is untouched; a second run adds nothing', async () => {
    const { idb, m, newId } = await oldAndNew()
    expect((await save(idb, imp(emptyState(), NEW, 'new.csv', 'Eval 3'), newId)).save).toBe('saved')
    const bytes = await bundleOf(m)
    m.close()

    const plan = planBundleRestore(bytes)
    expect(plan.ok).toBe(true)
    expect(plan.items.map((x) => [x.label, x.type, x.wasCurrent, x.state, x.trips])).toEqual([['Eval 3', 'tpt-eval', true, 'saved', 3], ['Eval 2', 'tpt-eval', false, 'saved', 2]])

    // a different browser: its own (implicit, one-history) workspace with a trade of its own
    const idb2 = new IDBFactory()
    expect((await save(idb2, imp(emptyState(), [day('11/02/2026', '700', '701', '5100.00', '5101.00', '$50.00')], 'mine.csv', 'Here'))).save).toBe('saved')
    const m2 = manager(idb2)
    await m2.start()
    const mineBefore = await m2.describe(PRIMARY_HISTORY_ID)
    const results = []
    for (const it of plan.items) results.push(describeRestore(it, await m2.restoreAsArchived(it.text, { label: it.label, type: it.type, previousLabel: 'This browser' })))
    expect(results.map((x) => x.kind)).toEqual(['restored', 'restored'])
    const reg = m2.state.registry
    expect(reg.activeId).toBe(PRIMARY_HISTORY_ID)
    expect(reg.histories.map((h) => [h.label, h.type, h.status])).toEqual([['This browser', 'other', 'active'], ['Eval 3', 'tpt-eval', 'archived'], ['Eval 2', 'tpt-eval', 'archived']])
    expect(await m2.describe(PRIMARY_HISTORY_ID)).toEqual(mineBefore)
    const byLabel = Object.fromEntries(await Promise.all(reg.histories.slice(1).map(async (h) => [h.label, await m2.describe(h.id)])))
    expect(byLabel['Eval 3']).toMatchObject({ kind: 'ok', trips: 3, grossCents: 6250 })
    expect(byLabel['Eval 2']).toMatchObject({ kind: 'ok', trips: 2, grossCents: 15000 })

    const again = []
    for (const it of plan.items) again.push(describeRestore(it, await m2.restoreAsArchived(it.text, { label: it.label, type: it.type })))
    expect(again.map((x) => x.kind)).toEqual(['here', 'here'])
    expect(m2.state.registry.histories).toHaveLength(3)
    m2.close()
  })
  it('a damaged or foreign file is refused whole — nothing to restore', async () => {
    const { m } = await oldAndNew()
    const bytes = await bundleOf(m)
    m.close()
    const bad = bytes.slice(); bad[Math.floor(bad.length / 2)] ^= 0xff
    expect(planBundleRestore(bad).error).toBeTruthy()
    expect(planBundleRestore(new TextEncoder().encode('not a zip')).error).toBeTruthy()
    expect(planBundleRestore(null).error).toBeTruthy()
  })
})

describe('the shell describes the CURRENT history (Today, Session Check, Journal sessions, Risk)', () => {
  const reg = { activeId: 'h-new' }
  const NOW = { '2026-10-14': { trades: 1 } }, OLDC = { '2026-10-06': { trades: 1 } }
  it('the current history publishes: used and kept', () => {
    const a = shellDayCounts({ registry: reg, scope: 'u-x', owner: { scope: 'u-x', historyId: 'h-new' }, counts: NOW })
    expect(a.counts).toBe(NOW)
    expect(a.kept).toEqual({ scope: 'u-x', id: 'h-new', counts: NOW })
  })
  it('an ARCHIVED history open in the Lab never feeds the shell: the current one\'s kept counts are shown', () => {
    const kept = { scope: 'u-x', id: 'h-new', counts: NOW }
    const b = shellDayCounts({ registry: reg, scope: 'u-x', owner: { scope: 'u-x', historyId: 'h-primary' }, counts: OLDC, kept })
    expect(b.counts).toBe(NOW)
    const c = shellDayCounts({ registry: reg, scope: 'u-x', owner: null, counts: null, kept }) // between Lab mounts
    expect(c.counts).toBe(NOW)
  })
  it('nothing kept for this current history (a fresh start, another sign-in): none, never the archived counts', () => {
    expect(shellDayCounts({ registry: reg, scope: 'u-x', owner: { scope: 'u-x', historyId: 'h-primary' }, counts: OLDC, kept: null }).counts).toBeNull()
    expect(shellDayCounts({ registry: { activeId: 'h-newer' }, scope: 'u-x', owner: { scope: 'u-x', historyId: 'h-new' }, counts: NOW, kept: { scope: 'u-x', id: 'h-new', counts: NOW } }).counts).toBeNull()
    expect(shellDayCounts({ registry: reg, scope: 'u-y', owner: { scope: 'u-x', historyId: 'h-new' }, counts: NOW, kept: { scope: 'u-x', id: 'h-new', counts: NOW } }).counts).toBeNull()
  })
  it('no account list: the published counts, as before', () => {
    expect(shellDayCounts({ registry: null, scope: 'u-x', owner: null, counts: NOW }).counts).toBe(NOW)
  })
})

describe('the Dashboard discipline card stays inside the open history\'s own dates (clampBounds)', () => {
  const cov = { firstDay: '2026-10-12', lastDay: '2026-10-14' }
  it('a 30-day range reaching back past a fresh start begins at the history\'s first trading day', () => {
    expect(clampBounds({ from: '2026-09-17', to: '2026-10-16' }, cov)).toEqual({ from: '2026-10-12', to: '2026-10-16' })
  })
  it('an archived history also stops at its last trading day', () => {
    expect(clampBounds({ from: '2026-09-17', to: '2026-10-16' }, cov, true)).toEqual({ from: '2026-10-12', to: '2026-10-14' })
  })
  it('a range wholly outside the history clamps to nothing; an inside range is unchanged', () => {
    expect(clampBounds({ from: '2026-11-01', to: '2026-11-30' }, cov, true)).toEqual({ from: null, to: null })
    expect(clampBounds({ from: '2026-10-13', to: '2026-10-13' }, cov, true)).toEqual({ from: '2026-10-13', to: '2026-10-13' })
    expect(clampBounds({ from: null, to: null }, cov)).toEqual({ from: null, to: null })
  })
})

describe('financial review M1: the "not started" guard fails closed across evaluations (activityGuardDay)', () => {
  it('today\'s trades in the open (archived) history withhold the one-tap even when the current history has none', () => {
    const archivedToday = { trades: 2, provisional: 0 }
    expect(activityGuardDay(null, archivedToday)).toBe(archivedToday)
    expect(activityGuardDay({ trades: 0, provisional: 0 }, archivedToday)).toBe(archivedToday)
  })
  it('the current history\'s own activity wins; with none anywhere the current (or none) is used', () => {
    const cur = { trades: 1, provisional: 0 }
    expect(activityGuardDay(cur, { trades: 3, provisional: 0 })).toBe(cur)
    expect(activityGuardDay(null, null)).toBeNull()
    const zero = { trades: 0, provisional: 0 }
    expect(activityGuardDay(zero, null)).toBe(zero)
  })
})

describe('financial review L1: a reused label is matched as a person reads it', () => {
  it('"eval 2 " and "EVAL  2" are the archived "Eval 2"', async () => {
    const { m, newId } = await oldAndNew()
    for (const l of ['eval 2 ', 'EVAL  2']) {
      const out = await m.findElsewhere(['900|901'], newId, { accountLabel: l, days: ['2026-10-05'] })
      expect(out).toHaveLength(1)
      expect(out[0].overlap).toMatchObject({ lastDay: '2026-10-06', rows: 1 })
    }
    m.close()
  })
})
