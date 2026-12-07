// CLOUD HISTORY P3 — the complete trading record syncs with the history: trade plans (R), Discipline Guard rules and
// pauses, adopted findings with their evidence, daily notes and the discipline record, readiness observations and the
// Session Check limit history. Two simulated devices (own IndexedDB device copy, own storage, own local history id —
// history ids are per browser), one in-memory cloud. SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { memoryStore } from './memoryStore.js'
import { memoryKV } from './cache.js'
import { createCloudSync } from './syncer.js'
import { enableSync, adoptOnDevice } from './session.js'
import { usageMeter } from './guards.js'
import { diskStores } from './deviceStores.js'
import { collectExtras, decodeExtra, historyCtx, valueHash, KINDS } from './extras.js'
import { roundExtras, MAX_EXTRA_WRITES } from './extrasSync.js'
import { readLink, linkKey } from './linkStore.js'
import { pull } from './sync.js'
import { recordId } from './codec.js'
import { rich, clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { openLocalHistory, loadLocal, writeLocal } from '../review/localHistory.js'
import { prepareArchive, parseArchive, canonical } from '../review/archive.js'
import { historyDbName, labStorageScope } from '../review/storageScope.js'
import { emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { buildPlan, editPlan, linkPlan, plansError } from '../execution/tradePlan.js'
import { realizedR } from '../execution/rMultiple.js'
import { plansKey, readPlans, plansRecord } from '../execution/planStore.js'
import { guardKey, readGuard, guardRecord } from '../guard/guardStore.js'
import { PRESET_RULES } from '../guard/rules.js'
import { startPause } from '../guard/pause.js'
import { guardReview, versionsInScope, rulesInForce } from '../guard/detect.js'
import { adoptKey, readAdopt, adoptRecord, adoptionsInScope } from '../intel/findingStore.js'
import { progressSince } from '../intel/findings.js'
import { obsLogKey, readLog, logRecord } from '../intel/observationLog.js'
import { auditKey, readAudit, auditRecordOf } from '../session/limitAudit.js'
import { cleanCommitment } from '../discipline/disciplineStore.js'

const UID = 'u-synthetic-owner'
const SCOPE = labStorageScope(UID)
const PC_ID = 'h-primary', PHONE_ID = 'h-7f3a9c21d4e5f607' // the same history has a different id on each browser
let t = Date.parse('2026-11-25T12:00:00Z') // 07:00 ET: trade date 2026-11-25
const now = () => new Date((t += 1000)).toISOString()
const ms = () => t
const NONE = async () => ({ none: true, generation: 0 })
const TODAY = '2026-11-25'
const trips = deriveLab(rich()).trips
const tA = trips.filter((x) => x.accountLabel === 'Eval A')
const hex = (n) => n.toString(16).padStart(16, '0')

// ---- synthetic records, built with the stores' own constructors ----
const plan = (h, n, trip = null, over = {}) => {
  const r = buildPlan({ root: 'ES', direction: trip ? trip.direction : 'long', qty: 1, stop: { mode: 'points', value: 2 }, entry: null, setup: `setup ${n}`, ...over }, { id: `tp-${hex(n)}`, method: 'pre-trade', source: 'review', now: 1795000000000 + n, h, e: null })
  expect(r.error).toBeUndefined()
  return trip ? linkPlan(r.plan, trip, 1795000000100 + n) : r.plan
}
const version = (h, n, rules = PRESET_RULES) => ({ id: `gv-v${String(n).padStart(6, '0')}`, at: 1794000000000 + n, h, e: null, rules: JSON.parse(JSON.stringify(rules)), weakened: [] })
const pause = (h, n) => startPause('pause', { minutes: 10, now: 1795100000000 + n * 1000, id: `gp-p${String(n).padStart(6, '0')}`, h }).pause
const side = (n, avg) => ({ n, wins: Math.floor(n / 2), losses: n - Math.floor(n / 2), scratches: 0, winRate: 0.5, avgCents: avg, totalCents: avg * n })
const adoption = (h, n) => ({ id: `fa-a${String(n).padStart(6, '0')}`, at: 1795200000000 + n, h, e: null, account: 'Eval A', finding: 'post-loss-quick', title: 'New positions within 5 min of a losing close', ruleKey: 'loss', versionId: 'gv-v000001', change: 'add', filters: { from: null, to: null, root: null, setup: null }, evidence: { engine: 'FINDINGS-1', group: side(13, -2500), rest: side(39, 1500), uncertain: 0, tripKeys: tA.map((x) => x.tripKey), days: 13, strength: 'repeated' } })
const obs = (h, d, at, f = 'focus', v = 3) => ({ f, v, at, d, h, e: null })
const ev = (tradeDate, atMs, over = {}) => ({ tradeDate, kind: 'reached', atMs, trades: 3, losses: 2, ...over })
const noteV = (text, atMs = 1795300000000) => ({ plan: 'yes', text, atMs })
const commitment = (n, account = 'Eval A', fromDay = '2026-03-03') => cleanCommitment({ id: `c-${hex(n)}`, text: `commitment ${n}`, account, target: 'ongoing', fromDay, status: 'active', createdAtMs: 1795000000000 + n, updatedAtMs: 1795000000000 + n, supersedes: null, from: null })

// ---- a device: its device copy, its storage (disk-first stores) and the stores the app holds in state ----
function device(name, cloud, localId) {
  const idb = new IDBFactory(), mem = new Map(), chans = new Map()
  const bus = (n) => { const c = { name: n, onmessage: null, postMessage(m) { for (const o of chans.get(n) || []) if (o !== c && o.onmessage) o.onmessage({ data: m }) }, close() {} }; chans.set(n, [...(chans.get(n) || []), c]); return c }
  const get = (k) => (mem.has(k) ? mem.get(k) : null)
  const set = (k, v) => { if (v == null) mem.delete(k); else mem.set(k, v); return true }
  const d = {
    name, idb, localId, get, set, mem, kv: memoryKV(), bus, announced: [],
    state: { notes: {}, disc: { commitments: {}, reflections: {}, assessments: {} }, boundary: { flat: {}, other: {} } },
    async read() { const { db } = await openLocalHistory(idb, historyDbName(SCOPE, localId)); try { const r = await loadLocal(db); return r.kind === 'ok' ? { rec: r.record, state: parseArchive(r.record.archiveText).restored.state } : null } finally { db.close() } },
    async save(state) {
      const { db } = await openLocalHistory(idb, historyDbName(SCOPE, localId)); const cur = await loadLocal(db)
      const rev = cur.kind === 'ok' ? cur.record.localRevision : 0, arev = cur.kind === 'ok' ? cur.record.archiveRevision : 0
      const p = prepareArchive(state, { archiveId: ARCHIVE_ID, revision: arev + 1, savedAt: now(), commit: 'lab' }, {})
      const w = await writeLocal(db, { expectedRevision: rev, archiveText: p.text, archiveId: ARCHIVE_ID, archiveRevision: p.archive.revision, payloadSha256: p.archive.manifest.payloadSha256, savedAt: now(), tabId: 'lab-tab' })
      db.close(); expect(w.ok).toBe(true); return p.archive.manifest.payloadSha256
    },
    // the app's own writes (sealed records, as App.jsx writes them)
    putPlans: (plans) => set(plansKey(SCOPE), plansRecord(plans)),
    putGuard: (g) => set(guardKey(SCOPE), guardRecord(g)),
    putAdopt: (items) => set(adoptKey(SCOPE), adoptRecord({ items })),
    putObs: (o) => set(obsLogKey(SCOPE), logRecord(o)),
    putAudit: (events) => set(auditKey(SCOPE), auditRecordOf(events)),
    plans: () => readPlans(get(plansKey(SCOPE))).plans,
    guard: () => readGuard(get(guardKey(SCOPE))),
    adopt: () => readAdopt(get(adoptKey(SCOPE))).items,
    obs: () => readLog(get(obsLogKey(SCOPE))).obs,
    audit: () => readAudit(get(auditKey(SCOPE))).events,
    stateStore(n, { slow = null } = {}) { return { read: () => d.state[n], update: (fn) => { const go = () => { const x = fn(d.state[n]); if (x) d.state[n] = x }; if (slow) slow.push(go); else go() } } },
    stores(opts = {}) {
      const disk = diskStores({ scope: SCOPE, get, set, announce: (k) => d.announced.push(k) })
      return { ...disk, notes: d.stateStore('notes', opts), disc: d.stateStore('disc', opts), boundary: d.stateStore('boundary', opts), ...(opts.override || {}) }
    },
    sync(extra = {}) { const { stores: so, ...rest } = extra; return createCloudSync({ store: cloud, kv: d.kv, uid: UID, scope: SCOPE, localId, idb, readMeta: NONE, get, set, device: name, now, channel: bus, stores: d.stores(so || {}), ...rest }) },
  }
  return d
}
async function pcOn(cloud, state = rich(), setup = () => {}) {
  const pc = device('pc', cloud, PC_ID); setup(pc)
  const sha = await pc.save(state)
  const r = await enableSync({ store: cloud, uid: UID, historyId: ARCHIVE_ID, state, baseline: {}, boundary: pc.state.boundary, resetMeta: { none: true, generation: 0 }, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: PC_ID, get: pc.get, set: pc.set, localSha: sha })
  expect(r).toMatchObject({ ok: true, linked: true })
  return pc
}
async function phoneOn(cloud, setup = () => {}) {
  const ph = device('phone', cloud, PHONE_ID); setup(ph)
  const r = await adoptOnDevice({ store: cloud, uid: UID, scope: SCOPE, localId: PHONE_ID, historyId: ARCHIVE_ID, idb: ph.idb, device: 'phone', now, get: ph.get, set: ph.set, channel: ph.bus })
  expect(r.error || null).toBeNull()
  return ph
}
// the PC's full trading record for the synced history (and some that is NOT the history's)
function seedPc(pc) {
  pc.putPlans([plan(PC_ID, 1, tA[0]), plan(PC_ID, 2, tA[1]), plan('h-0ther0001', 3)])
  pc.putGuard({ versions: [version(PC_ID, 1), version('h-0ther0001', 2)], pauses: [pause(PC_ID, 1)] })
  pc.putAdopt([adoption(PC_ID, 1), adoption('h-0ther0001', 2)])
  pc.putObs([obs(PC_ID, '2026-03-03', 1772550000000), obs(PC_ID, '2026-03-04', 1772640000000, 'stress', 2), obs('h-0ther0001', '2026-03-04', 1772640000001)])
  pc.putAudit([ev('2026-10-20', 1792500000000), ev('2026-11-02', 1793600000000, { kind: 'correction', corrected: { trades: 2, losses: 1 }, note: 'typed the losses twice by mistake' })])
  pc.state.notes = { 'Eval A|2026-03-03': noteV('patient open'), 'Eval B|2026-03-04': noteV('chased'), 'Other acct|2026-03-04': noteV('not this history') }
  const c1 = commitment(1), c2 = commitment(2, 'Other acct')
  pc.state.disc = {
    commitments: { [c1.id]: c1, [c2.id]: c2 },
    reflections: { 'Eval A|2026-03-03': { happened: 'held the stop', intended: 'hold the stop', differently: '', finding: null, findingTitle: null, atMs: 1795300000000 } },
    assessments: { [`${c1.id}|2026-03-04`]: { commitmentId: c1.id, day: '2026-03-04', answer: 'followed', note: '', textSnapshot: c1.text, atMs: 1795300000001 }, [`${c2.id}|2026-03-04`]: { commitmentId: c2.id, day: '2026-03-04', answer: 'followed', note: '', textSnapshot: c2.text, atMs: 1795300000002 } },
  }
}
const cloudExtras = async (cloud) => (await pull(cloud, UID, ARCHIVE_ID)).extras
const kindsIn = (xs) => xs.reduce((m, x) => ({ ...m, [x.kind]: (m[x.kind] || 0) + 1 }), {})
async function both(cloud) { const pc = await pcOn(cloud, rich(), seedPc); await pc.sync().syncNow(); const ph = await phoneOn(cloud); const sp = ph.sync(); await sp.syncNow(); return { pc, ph, sp } }

// the analyses each device runs on ITS OWN data with ITS OWN history id: they must agree to the cent
function analysis(d) {
  const st = deriveLab(rich()).trips
  const plans = d.plans().filter((p) => p.h === d.localId && p.link)
  const R = plans.map((p) => { const trip = st.find((x) => x.tripKey === p.link.tripKey); return [p.link.tripKey, realizedR(trip, p)] }).sort()
  const scoped = versionsInScope(d.guard().versions, { historyId: d.localId })
  const review = guardReview(st, null, { rules: scoped.length ? scoped[scoped.length - 1].rules : undefined, rulesAt: scoped.length ? (x) => rulesInForce(scoped, x) : null })
  const adopted = adoptionsInScope(d.adopt(), { historyId: d.localId }).map((a) => ({ id: a.id, progress: progressSince(a, st, null) }))
  const observations = d.obs().filter((o) => o.h === d.localId).map(({ h, ...o }) => o).sort((a, b) => a.at - b.at)
  return canonical({ R, review, adopted, observations, pauses: d.guard().pauses.filter((p) => p.h === d.localId).map(({ h, ...p }) => p) })
}

describe('P3 — the complete trading record travels with the synced history', () => {
  it('turning sync on sends exactly THIS history’s records; another history’s, another account’s and older ones stay on the device', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud, rich(), seedPc)
    const s = pc.sync(); await s.syncNow()
    expect(s.state.phase).toBe('idle')
    const k = kindsIn(await cloudExtras(cloud))
    expect(k).toMatchObject({ 'x.plan': 2, 'x.gv': 1, 'x.gp': 1, 'x.adopt': 1, 'x.obs': 2, 'x.limit': 2, 'x.note': 2, 'x.refl': 1, 'x.commit': 1, 'x.assess': 1 })
    // the history id is never sent as this browser's id
    for (const x of await cloudExtras(cloud)) if (x.value && 'h' in x.value) expect(x.value.h).toBe('@')
  })
  it('the phone that uses the history two-way receives all of it, addressed to ITS OWN history id, and every analysis agrees to the cent', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    expect(sp.state.phase).toBe('idle')
    expect(ph.plans().map((p) => p.h)).toEqual([PHONE_ID, PHONE_ID])
    expect(ph.guard().versions.map((v) => v.h)).toEqual([PHONE_ID])
    expect(Object.keys(ph.state.notes).sort()).toEqual(['Eval A|2026-03-03', 'Eval B|2026-03-04'])
    expect(Object.keys(ph.state.disc.assessments)).toHaveLength(1)
    expect(ph.audit()).toHaveLength(2)
    expect(analysis(ph)).toBe(analysis(pc))
    const R = JSON.parse(analysis(ph)).R
    expect(R.length).toBe(2); expect(R.every(([, r]) => r.status !== 'no-plan')).toBe(true)
  })
  it('a fresh history starts empty: nothing of an earlier history, account or evaluation is sent', async () => {
    const cloud = memoryStore()
    const pc = device('pc', cloud, 'h-0f0f0f0f0f0f0f0f') // "Start fresh account": a new random history id, a new account label
    seedPc(pc) // every record on this browser belongs to h-primary / h-0ther0001 and the old labels
    const sha = await pc.save(emptyState())
    expect((await enableSync({ store: cloud, uid: UID, historyId: ARCHIVE_ID, state: emptyState(), baseline: {}, boundary: pc.state.boundary, resetMeta: { none: true, generation: 0 }, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: 'h-0f0f0f0f0f0f0f0f', get: pc.get, set: pc.set, localSha: sha })).ok).toBe(true)
    await pc.sync().syncNow()
    // the limit history before the history began (it was created today and holds no trades) is not its record either
    expect(await cloudExtras(cloud)).toEqual([])
  })
  it('evaluation isolation: an evaluation-level record travels only with its own evaluation’s history; one naming another is refused on arrival', () => {
    const ctx = historyCtx({ localId: PC_ID, evalId: 'ev-aaaa', state: rich(), headCreatedAt: '2026-11-25T00:00:00Z', today: TODAY })
    const stores = { plans: { plans: [{ ...plan(null, 7), e: 'ev-aaaa' }, { ...plan(null, 8), e: 'ev-bbbb' }] } }
    expect(collectExtras(stores, ctx).extras.map((x) => x.key)).toEqual([`tp-${hex(7)}`])
    expect(decodeExtra('x.plan', `tp-${hex(8)}`, { ...plan(null, 8), e: 'ev-bbbb' }, ctx)).toBeNull()
    expect(decodeExtra('x.plan', `tp-${hex(9)}`, { ...plan('h-somebody', 9) }, ctx)).toBeNull() // a raw browser id never lands
  })
  it('account switching: another sign-in’s stores are never read or written (the stores are per scope)', async () => {
    const cloud = memoryStore(); const { pc } = await both(cloud)
    const other = labStorageScope('u-someone-else')
    const ds = diskStores({ scope: other, get: pc.get, set: pc.set })
    expect(ds.plans.read()).toEqual({ plans: [] })
    expect([...pc.mem.keys()].filter((k) => k.includes(other))).toEqual([])
    expect(plansKey(other)).not.toBe(plansKey(SCOPE))
  })
})

describe('P3 — two-way edits, conflicts and recovery', () => {
  it('a plan corrected on the phone reaches the PC in place, and R follows on both', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    const p = ph.plans()[0]
    const r = editPlan(p, { qty: 2 }, { now: 1795400000000, correction: { reason: 'two contracts were planned' } })
    ph.putPlans(ph.plans().map((x) => (x.id === p.id ? r.plan : x)))
    await sp.syncNow(); const s = pc.sync(); await s.syncNow()
    expect(pc.plans().find((x) => x.id === p.id).baseline.qty).toBe(2)
    expect(pc.plans().find((x) => x.id === p.id).h).toBe(PC_ID)
    expect(pc.announced).toContain(plansKey(SCOPE)) // the open app reloads it as another tab's write
    expect(analysis(pc)).toBe(analysis(ph))
  })
  it('a note changed on BOTH devices is a conflict: both kept, named, and the owner’s choice applies (never overwritten)', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    pc.state.notes = { ...pc.state.notes, 'Eval A|2026-03-03': noteV('PC words', 1795400000000) }
    ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('phone words', 1795400000001) }
    const s = pc.sync(); await s.syncNow(); await sp.syncNow()
    expect(sp.state.phase).toBe('conflicts')
    const c = sp.state.conflicts[0]
    expect(c.label).toMatch(/Daily note — Eval A, 2026-03-03/)
    expect(ph.state.notes['Eval A|2026-03-03'].text).toBe('phone words') // kept here
    expect(JSON.parse((await cloudExtras(cloud)).find((x) => x.kind === 'x.note' && x.key === 'Eval A|2026-03-03') ? JSON.stringify((await cloudExtras(cloud)).find((x) => x.key === 'Eval A|2026-03-03').value) : 'null').text).toBe('PC words') // kept there
    await sp.resolve(c.id, 'theirs')
    expect(sp.state.phase).toBe('idle'); expect(ph.state.notes['Eval A|2026-03-03'].text).toBe('PC words')
    // and "keep mine" the other way round
    pc.state.notes = { ...pc.state.notes, 'Eval B|2026-03-04': noteV('PC B', 1795400000002) }
    ph.state.notes = { ...ph.state.notes, 'Eval B|2026-03-04': noteV('phone B', 1795400000003) }
    await s.syncNow(); await sp.syncNow(); expect(sp.state.phase).toBe('conflicts')
    await sp.resolve(sp.state.conflicts[0].id, 'mine'); await s.syncNow()
    expect(pc.state.notes['Eval B|2026-03-04'].text).toBe('phone B')
  })
  it('a removal travels (a note cleared on the phone leaves the PC); rule versions are never removed', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    const { ['Eval B|2026-03-04']: _gone, ...rest } = ph.state.notes; ph.state.notes = rest
    ph.putGuard({ versions: [], pauses: ph.guard().pauses }) // a version can never be removed by sync
    await sp.syncNow(); await pc.sync().syncNow()
    expect(pc.state.notes['Eval B|2026-03-04']).toBeUndefined()
    expect(pc.guard().versions.filter((v) => v.h === PC_ID)).toHaveLength(1)
    expect((await cloudExtras(cloud)).filter((x) => x.kind === 'x.gv')).toHaveLength(1)
  })
  it('a boundary answer CORRECTED on the phone replaces the PC’s (P2 kept the old one and could send it back)', async () => {
    const cloud = memoryStore()
    const { checkKeysOf } = await import('./syncer.js'); const [K] = checkKeysOf(clean()) // a history that asks a boundary question
    expect(K).toBeTruthy()
    const pc = await pcOn(cloud, clean(), (d) => { seedPc(d); d.state.boundary = { flat: {}, other: { [K]: { coverage: 'unsure' } } } })
    const s = pc.sync(); await s.syncNow()
    const ph = await phoneOn(cloud); const sp = ph.sync(); await sp.syncNow()
    expect(ph.state.boundary.other[K]).toEqual({ coverage: 'unsure' })
    ph.state.boundary = { flat: {}, other: { [K]: { coverage: 'no' } } }
    await sp.syncNow(); await s.syncNow()
    expect(pc.state.boundary.other[K]).toEqual({ coverage: 'no' })
    await s.syncNow(); await sp.syncNow() // and it stays corrected on both
    expect(ph.state.boundary.other[K]).toEqual({ coverage: 'no' })
  })
  it('an edit typed while the round applies the other device’s value is never replaced (compare-and-swap) — it becomes a choice', async () => {
    const cloud = memoryStore(); const { pc, ph } = await both(cloud)
    pc.state.notes = { ...pc.state.notes, 'Eval A|2026-03-03': noteV('PC later', 1795400000000) }
    await pc.sync().syncNow()
    // the phone's notes store: the owner types in the same moment the sync applies the PC's note
    const typing = { read: () => ph.state.notes, update: (fn) => { ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('typed on the phone', 1795400000005) }; const x = fn(ph.state.notes); if (x) ph.state.notes = x } }
    const sp = ph.sync({ stores: { override: { notes: typing } } }); await sp.syncNow()
    expect(ph.state.notes['Eval A|2026-03-03'].text).toBe('typed on the phone')
    const sp2 = ph.sync(); await sp2.syncNow()
    expect(sp2.state.phase).toBe('conflicts'); expect(sp2.state.conflicts[0].label).toMatch(/Daily note/)
  })
  it('a store that applies later (React state) is never mistaken for an edit back to the old value', async () => {
    const cloud = memoryStore(); const { pc, ph } = await both(cloud)
    pc.state.notes = { ...pc.state.notes, 'Eval A|2026-03-03': noteV('v2 from PC', 1795400000000) }
    const s = pc.sync(); await s.syncNow()
    const slow = []
    const sp = ph.sync({ stores: { slow } }); await sp.syncNow()
    expect(ph.state.notes['Eval A|2026-03-03'].text).toBe('patient open') // not applied yet
    await sp.syncNow() // a round before it lands: nothing is sent back
    expect((await cloudExtras(cloud)).find((x) => x.key === 'Eval A|2026-03-03').value.text).toBe('v2 from PC')
    for (const go of slow.splice(0)) go() // it lands
    pc.state.notes = { ...pc.state.notes, 'Eval A|2026-03-03': noteV('v3 from PC', 1795400000009) }
    await s.syncNow()
    const sp2 = ph.sync(); await sp2.syncNow()
    expect(sp2.state.phase).toBe('idle') // no false conflict
    expect(ph.state.notes['Eval A|2026-03-03'].text).toBe('v3 from PC')
  })
  it('journey regression: a take that lands AFTER the round, then an edit before any other round — sent, no false conflict', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud, rich(), seedPc); const s = pc.sync(); await s.syncNow()
    const ph = await phoneOn(cloud)
    const slow = [], stub = { setTimeout: () => 0, clearTimeout: () => {} }
    const sp = ph.sync({ stores: { slow }, timers: stub }); await sp.start() // the tab's syncer: its first round, every take still to land
    for (const go of slow.splice(0)) go() // the app renders: they land now…
    sp.localChange() // …and saves them (App.jsx storageSet -> watchWrites), with no round after
    sp.stop()
    ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('edited right away on the phone', 1795400000000) }
    const sp2 = ph.sync(); await sp2.syncNow()
    expect(sp2.state.phase).toBe('idle'); expect(sp2.state.conflicts).toEqual([])
    await s.syncNow()
    expect(pc.state.notes['Eval A|2026-03-03'].text).toBe('edited right away on the phone')
  })
  it('a change to a travelling store starts a round on its own (as a save does), debounced', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud, rich(), seedPc)
    const timers = []
    const s = pc.sync({ timers: { setTimeout: (f, ms) => { timers.push(ms); return timers.length }, clearTimeout: () => {} } })
    await s.syncNow(); s.localChange(); expect(s.state.pendingLocal).toBe(false) // not started: another tab holds the sync (a11y review B1)
    await s.start(); const n = timers.length
    s.localChange()
    expect(timers.length).toBe(n + 1); expect(timers[timers.length - 1]).toBe(8000); expect(s.state.pendingLocal).toBe(true)
  })
  it('an interrupted round (connection lost while sending) loses nothing and repeats nothing', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud, rich(), seedPc)
    cloud.failNextCommit()
    const s = pc.sync(); await s.syncNow()
    expect(s.state.phase).toBe('offline')
    await s.syncNow(); expect(s.state.phase).toBe('idle')
    const xs = await cloudExtras(cloud)
    expect(new Set(xs.map((x) => `${x.kind}~${x.key}`)).size).toBe(xs.length)
    expect(kindsIn(xs)['x.plan']).toBe(2)
  })
  it('offline changes are kept and sent when the connection returns', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    ph.putAdopt(ph.adopt().map((a) => ({ ...a, endedAt: a.at + 5 }))) // "stop tracking", offline
    cloud.failNextCommit(); await sp.syncNow(); expect(sp.state.phase).toBe('offline')
    expect(ph.adopt()[0].endedAt).toBeDefined() // still here
    await sp.syncNow(); await pc.sync().syncNow()
    expect(pc.adopt().find((a) => a.h === PC_ID).endedAt).toBe(ph.adopt()[0].endedAt)
  })
  it('a stale or foreign cloud record is ignored, never stored altered; sync carries on', async () => {
    const cloud = memoryStore(); const { pc, ph } = await both(cloud)
    const bad = [
      { kind: 'x.plan', key: `tp-${hex(99)}`, json: JSON.stringify({ ...plan('h-somebody', 99) }) }, // a raw browser id
      { kind: 'x.note', key: 'Eval A|2026-03-09', json: canonical({ plan: 'yes', text: 'x'.repeat(5000), atMs: 1 }) }, // would be cut
      { kind: 'x.note', key: 'Eval A|2026-03-10', json: canonical({ plan: 'maybe', text: 'odd', atMs: 1 }) }, // out of shape
    ]
    // planted in the cloud (another client, an older build, a damaged write) alongside a real change that moves the head.
    // Integrated onto SC-R2: the store refuses what the rules refuse — every record names its device, and once the first copy is
    // finished a record is created only inside a revision-checked head step — so they ride in that real step, unaltered
    let planted = false
    const older = { ...cloud, commit: async (u, th, x) => { if (planted) return cloud.commit(u, th, x); planted = true; return cloud.commit(u, th, { ...x, records: [...x.records, ...bad.map((r) => ({ id: recordId(r), expectRev: 0, data: { ...r, rid: recordId(r), rev: 1, headRev: x.head.revision, deleted: false, device: 'other-client' } }))] }) } }
    pc.state.notes = { ...pc.state.notes, 'Eval A|2026-03-03': noteV('a real change', 1795400000000) }
    await pc.sync({ store: older }).syncNow()
    expect(planted).toBe(true); expect((await cloudExtras(cloud)).filter((x) => x.key === `tp-${hex(99)}`)).toHaveLength(1)
    ph.kv = memoryKV() // a full read (an incremental one reads only records written after this device's revision)
    const sp = ph.sync(); await sp.syncNow()
    expect(sp.state.phase).toBe('idle')
    expect(ph.plans().some((p) => p.id === `tp-${hex(99)}`)).toBe(false)
    expect(ph.state.notes['Eval A|2026-03-09']).toBeUndefined(); expect(ph.state.notes['Eval A|2026-03-10']).toBeUndefined()
    await sp.syncNow(); expect((await cloudExtras(cloud)).filter((x) => x.key === `tp-${hex(99)}`)).toHaveLength(1) // and never removed by this device
  })
  it('a store that cannot be read sends nothing and removes nothing; nothing is written over it', async () => {
    const cloud = memoryStore(); const { ph, sp } = await both(cloud)
    ph.set(plansKey(SCOPE), '{"damaged":true}')
    await sp.syncNow()
    expect(ph.get(plansKey(SCOPE))).toBe('{"damaged":true}')
    expect(kindsIn(await cloudExtras(cloud))['x.plan']).toBe(2)
  })
  it('an emptied store never empties the cloud copy (mass-removal guard) and says so', async () => {
    const cloud = memoryStore()
    const pc = await pcOn(cloud, rich(), (d) => { seedPc(d); for (let i = 1; i <= 24; i++) d.state.notes[`Eval A|2026-04-${String(i).padStart(2, '0')}`] = noteV(`n${i}`) })
    const s = pc.sync(); await s.syncNow()
    pc.state.notes = {} // e.g. site data cleared, or a broken read
    await s.syncNow()
    expect(kindsIn(await cloudExtras(cloud))['x.note']).toBe(26)
    expect(s.state.message).toMatch(/none of them were removed/)
  })
  it('a large first send goes in bounded rounds (never a transaction over 500 writes) and completes', async () => {
    const cloud = memoryStore(); let biggest = 0
    const counting = { ...cloud, commit: async (u, th, x) => { biggest = Math.max(biggest, x.records.length); return cloud.commit(u, th, x) } }
    const day = (i) => new Date(Date.UTC(2026, 2, 2) + i * 86400000).toISOString().slice(0, 10) // from the history's first trade date
    const pc = await pcOn(cloud, rich(), (d) => { seedPc(d); for (let i = 0; i < 700; i++) d.state.notes[`Eval A|${day(i)}`] = noteV(`note ${i}`) })
    const n = Object.keys(pc.state.notes).filter((k) => /^Eval [AB]\|/.test(k)).length
    expect(n).toBeGreaterThan(MAX_EXTRA_WRITES)
    const s = pc.sync({ store: counting }); await s.syncNow()
    for (let i = 0; i < 10 && s.state.phase !== 'idle'; i++) await s.syncNow()
    expect(s.state.phase).toBe('idle')
    expect(biggest).toBeLessThanOrEqual(MAX_EXTRA_WRITES + 50)
    expect(kindsIn(await cloudExtras(cloud))['x.note']).toBe(n)
  })
  it('today’s readiness and limit records from another device wait for the 18:00 ET roll; this device’s own are sent', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    pc.putObs([...pc.obs(), obs(PC_ID, TODAY, ms(), 'sleep', 4)])
    pc.putAudit([...pc.audit(), ev(TODAY, ms())])
    await pc.sync().syncNow()
    expect(kindsIn(await cloudExtras(cloud))).toMatchObject({ 'x.obs': 3, 'x.limit': 3 })
    await sp.syncNow()
    expect(ph.obs().some((o) => o.d === TODAY)).toBe(false); expect(ph.audit().some((e) => e.tradeDate === TODAY)).toBe(false)
    expect(sp.state.message).toMatch(/after the 18:00 ET roll/)
    t = Date.parse('2026-11-25T23:30:00Z') // 18:30 ET: the next trade date
    await sp.syncNow()
    expect(ph.obs().some((o) => o.d === TODAY)).toBe(true); expect(ph.audit().some((e) => e.tradeDate === TODAY)).toBe(true)
    t = Date.parse('2026-11-26T12:00:00Z')
  })
  it('retention is the stores’ own: a record older than the store keeps is not added', () => {
    const ctx = historyCtx({ localId: PC_ID, evalId: null, state: rich(), headCreatedAt: '2026-11-25T00:00:00Z', today: '2026-11-26', tradingDays: ['2026-03-02'] })
    expect(KINDS['x.limit'].hold(ev('2026-07-01', 1), ctx)).toBe('old') // AUDIT_KEEP_DAYS 90
    expect(KINDS['x.obs'].hold(obs(PC_ID, '2025-09-01', 1), ctx)).toBe('old') // LOG_KEEP_DAYS 400
    expect(KINDS['x.obs'].hold(obs(PC_ID, '2026-11-26', 1), ctx)).toBe('held')
  })
  it('one trade, one plan: a plan from the other device attached to a trade that already has one here is not forced in', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    pc.putPlans([...pc.plans(), plan(PC_ID, 20, tA[2])])
    ph.putPlans([...ph.plans(), plan(PHONE_ID, 21, tA[2])])
    await pc.sync().syncNow(); await sp.syncNow()
    expect(plansError(ph.plans())).toBeNull()
    expect(ph.plans().filter((p) => p.link && p.link.tripKey === tA[2].tripKey).map((p) => p.id)).toEqual([`tp-${hex(21)}`])
    expect(sp.state.message).toMatch(/could not be added here/)
  })
  it('steady state stays cheap: one changed note is a handful of reads and two writes', async () => {
    const cloud = memoryStore(); const { ph } = await both(cloud)
    const m = usageMeter({ caps: { reads: 1e6, writes: 1e6 } })
    const sp = ph.sync({ meter: m }); await sp.syncNow()
    const before = { ...m.used() }
    ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('one more word', 1795400000000) }
    await sp.syncNow()
    expect(m.used().writes - before.writes).toBeLessThanOrEqual(2)
    expect(m.used().reads - before.reads).toBeLessThanOrEqual(12)
  })
})

describe('P3 — rollback and compatibility', () => {
  it('a build without P3 (no stores) syncing the same history never removes or changes the P3 records', async () => {
    const cloud = memoryStore(); const { pc } = await both(cloud)
    const before = canonical((await cloudExtras(cloud)).map((x) => [x.kind, x.key, x.value]))
    const p2 = createCloudSync({ store: cloud, kv: memoryKV(), uid: UID, scope: SCOPE, localId: PC_ID, idb: pc.idb, readMeta: NONE, get: pc.get, set: pc.set, device: 'pc', now })
    const { annotateTrip } = await import('../review/ideas.js'); const { setDecisions } = await import('../review/store.js')
    const st = (await pc.read()).state
    await pc.save(setDecisions(st, annotateTrip(st.decisions, tA[0].tripKey, { note: 'edited under the rolled-back build' }).decisions))
    await p2.syncNow(); expect(p2.state.phase).toBe('idle')
    expect(canonical((await cloudExtras(cloud)).map((x) => [x.kind, x.key, x.value]))).toBe(before)
    // rolling forward again: the P3 build carries on with no false change or conflict
    const s = pc.sync(); await s.syncNow(); expect(s.state.phase).toBe('idle'); expect(s.state.conflicts).toEqual([])
  })
  it('turning sync off keeps every store as it is', async () => {
    const cloud = memoryStore(); const { ph, sp } = await both(cloud)
    const snap = canonical([ph.plans(), ph.guard(), ph.adopt(), ph.obs(), ph.audit(), ph.state])
    sp.turnOff()
    expect(readLink(ph.get(linkKey(SCOPE, PHONE_ID)))).toBeNull()
    expect(canonical([ph.plans(), ph.guard(), ph.adopt(), ph.obs(), ph.audit(), ph.state])).toBe(snap)
  })
  it('values are canonical: the same record built in another key order is the same record (no false change)', () => {
    const a = noteV('same'); const b = { atMs: a.atMs, text: a.text, plan: a.plan }
    expect(valueHash(a)).toBe(valueHash(b))
  })
  it('round batching never treats a held-back change as a removal', () => {
    const ctx = historyCtx({ localId: PC_ID, state: rich(), headCreatedAt: '2026-11-25T00:00:00Z', today: TODAY, tradingDays: ['2026-03-02'] })
    const notes = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Eval A|2026-05-${String(i + 1).padStart(2, '0')}`, noteV(`v${i}`)]))
    const c = collectExtras({ notes }, ctx)
    const base = { revision: 1, importOrder: [], importIds: [], records: Object.fromEntries(c.extras.map((x) => [recordId(x), { rev: 1, h: 'old' }])) }
    const r = roundExtras(c, base, { max: 5 })
    expect(r.partial).toBe(true); expect(r.scope.size).toBe(0)
    expect(r.extras.length).toBe(5)
  })
})

describe('P3 independent review — regressions (each reproduces the reviewer’s probe)', () => {
  // the REAL P2 build (git edd5463, frozen fixture): a Hosting rollback, or a P2 tab left open across the deploy
  const p2round = async (d, cloud) => {
    const { createCloudSync: p2sync } = await import('../test/fixtures/p2build/syncer.js')
    return p2sync({ store: cloud, kv: memoryKV(), uid: UID, scope: SCOPE, localId: d.localId, idb: d.idb, readMeta: NONE, get: d.get, set: d.set, device: d.name, now, boundary: { read: () => d.state.boundary, merge: () => {} } }).syncNow()
  }
  it('BLOCKER 1: a plan ADDED on the phone survives a PC round of the P2 build followed by a P3 round', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    ph.putPlans([...ph.plans(), plan(PHONE_ID, 50)]); await sp.syncNow()
    await p2round(pc, cloud)
    const s = pc.sync(); await s.syncNow()
    expect((await cloudExtras(cloud)).filter((x) => x.kind === 'x.plan').map((x) => x.key)).toContain(`tp-${hex(50)}`)
    expect(pc.plans().map((p) => p.id)).toContain(`tp-${hex(50)}`) // and the PC takes it
    expect(s.state.conflicts).toEqual([])
  })
  it('BLOCKER 1: a note EDITED on the phone survives a PC round of the P2 build followed by a P3 round', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('phone fix', 1795400000000) }; await sp.syncNow()
    await p2round(pc, cloud)
    const s = pc.sync(); await s.syncNow()
    expect((await cloudExtras(cloud)).find((x) => x.key === 'Eval A|2026-03-03').value.text).toBe('phone fix')
    expect(pc.state.notes['Eval A|2026-03-03'].text).toBe('phone fix')
  })
  it('BLOCKER 1: after the older build, a value that differs on both sides is a CHOICE, never a silent revert', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('phone fix', 1795400000000) }; await sp.syncNow()
    await p2round(pc, cloud)
    pc.state.notes = { ...pc.state.notes, 'Eval A|2026-03-03': noteV('PC typed under the older build', 1795400000001) }
    const s = pc.sync(); await s.syncNow()
    expect(s.state.phase).toBe('conflicts')
    expect((await cloudExtras(cloud)).find((x) => x.key === 'Eval A|2026-03-03').value.text).toBe('phone fix')
  })
  it('HIGH 2: an emptied store never empties the cloud copy, even with few records (all of a kind is never removed at once)', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    ph.state.notes = {} // two notes in the cloud copy; this device now reads none
    ph.set(plansKey(SCOPE), null) // the plans record gone (two plans in the cloud copy)
    await sp.syncNow(); await pc.sync().syncNow()
    expect(Object.keys(pc.state.notes)).toHaveLength(3); expect(pc.plans()).toHaveLength(3)
    expect(kindsIn(await cloudExtras(cloud))).toMatchObject({ 'x.note': 2, 'x.plan': 2 })
    expect(sp.state.message).toMatch(/none of them were removed/)
  })
  it('HIGH 2: removing ONE of several records still travels', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    ph.putPlans(ph.plans().slice(1)); await sp.syncNow(); await pc.sync().syncNow()
    expect(pc.plans().filter((p) => p.h === PC_ID)).toHaveLength(1)
  })
  it('MEDIUM 3: a fresh history that reuses an account label carries none of the earlier notes, reflections, commitments or limit events', () => {
    const ctx = historyCtx({ localId: 'h-0f0f0f0f0f0f0f0f', evalId: null, state: rich(), headCreatedAt: '2026-11-20T00:00:00Z', today: TODAY }) // no trades yet: start = creation day
    const old = commitment(1)
    const stores = { notes: { 'Eval A|2026-03-03': noteV('old'), 'Eval A|2026-11-21': noteV('new') }, disc: { commitments: { [old.id]: old }, reflections: { 'Eval A|2026-03-03': { happened: 'x', intended: '', differently: '', finding: null, findingTitle: null, atMs: 1 } }, assessments: {} }, audit: { events: [ev('2026-11-19', 1), ev('2026-11-21', 2)] } }
    const got = collectExtras(stores, ctx).extras.map((x) => `${x.kind} ${x.key}`)
    expect(got).toEqual(['x.limit 2026-11-21~' + got.find((g) => g.startsWith('x.limit')).split('~')[1], 'x.note Eval A|2026-11-21'])
    expect(decodeExtra('x.note', 'Eval A|2026-03-03', noteV('old'), ctx)).toBeNull() // refused on arrival too
    expect(decodeExtra('x.note', 'Other|2026-11-21', noteV('x'), ctx)).toBeNull()
  })
  it('MEDIUM 5: a round is bounded by size as well as count', () => {
    const ctx = historyCtx({ localId: PC_ID, state: rich(), headCreatedAt: '2026-11-25T00:00:00Z', today: TODAY, tradingDays: ['2026-03-02'] })
    const notes = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Eval A|2026-05-${String(i + 1).padStart(2, '0')}`, noteV('w'.repeat(900))]))
    const r = roundExtras(collectExtras({ notes }, ctx), { revision: 1, importOrder: [], importIds: [], records: {} }, { maxBytes: 5000 })
    expect(r.partial).toBe(true); expect(r.extras.length).toBeLessThan(10)
  })
  it('LOW 6: a record written by an older build in another key order settles — no endless take, no false choice', async () => {
    const cloud = memoryStore(); const { pc, ph, sp } = await both(cloud)
    const head = await cloud.getHead(UID, ARCHIVE_ID)
    const recs = cloud._db.get(`${UID}/${ARCHIVE_ID}`).records
    const id = [...recs.keys()].find((k) => k.startsWith('x.note~'))
    const r = recs.get(id); const v = JSON.parse(r.json)
    recs.set(id, { ...r, json: JSON.stringify({ text: v.text, plan: v.plan, atMs: v.atMs }) }) // same value, insertion order
    pc.state.notes = { ...pc.state.notes, 'Eval B|2026-03-04': noteV('moves the head', 1795400000000) }; await pc.sync().syncNow()
    expect((await cloud.getHead(UID, ARCHIVE_ID)).revision).toBeGreaterThan(head.revision)
    ph.kv = memoryKV(); const s2 = ph.sync(); await s2.syncNow(); await s2.syncNow()
    expect(readLink(ph.get(linkKey(SCOPE, PHONE_ID))).taken).toEqual({})
    ph.state.notes = { ...ph.state.notes, [decodeURIComponent(id.split('~')[1])]: noteV('phone edit after', 1795400000002) }
    await s2.syncNow(); expect(s2.state.phase).toBe('idle')
  })
  it('re-check HIGH 2: a store the app found DAMAGED (and replaced with an empty one) takes the cloud’s records back — a single reflection is never removed anywhere', async () => {
    const cloud = memoryStore(); const { pc, ph } = await both(cloud)
    expect(Object.keys(ph.state.disc.reflections)).toHaveLength(1)
    // the app loaded a damaged discipline record and wrote a valid EMPTY one over it (App.jsx), marking the store damaged
    ph.state.disc = { commitments: {}, reflections: {}, assessments: {} }
    let damaged = true
    const disc = { read: () => ph.state.disc, update: (fn) => { const x = fn(ph.state.disc); if (x) ph.state.disc = x }, damaged: () => damaged, clearDamaged: () => { damaged = false } }
    const sp = ph.sync({ stores: { override: { disc } } }); await sp.syncNow()
    expect(damaged).toBe(false)
    expect(kindsIn(await cloudExtras(cloud))['x.refl']).toBe(1)
    expect(Object.keys(ph.state.disc.reflections)).toHaveLength(1) // taken back
    expect(Object.keys(ph.state.disc.commitments)).toHaveLength(1)
    expect(sp.state.message).toMatch(/taken back from your cloud history/)
    await pc.sync().syncNow(); expect(Object.keys(pc.state.disc.reflections)).toHaveLength(1)
  })
  it('re-check MEDIUM: a refused storage write never leaves the extras base and the link disagreeing — the round ends, says so and tries again (SC-R2 SC-038)', async () => {
    const cloud = memoryStore(); const { ph } = await both(cloud)
    ph.state.notes = { ...ph.state.notes, 'Eval A|2026-03-03': noteV('needs saving', 1795400000000) }
    const before = ph.get(linkKey(SCOPE, PHONE_ID))
    const full = (k, v) => (String(k).startsWith('tc-cloud-xbase-') ? false : ph.set(k, v))
    const sp = ph.sync({ set: full }); await sp.syncNow()
    expect(sp.state.phase).toBe('error'); expect(sp.state.message).toMatch(/storage is full/) // integrated onto SC-R2: said and tried again (SC-038)
    const link = readLink(ph.get(linkKey(SCOPE, PHONE_ID)))
    expect(link.base.revision).toBe(readLink(before).base.revision) // the link did not move either
  })
  it('re-check MEDIUM 2: storage full right after a take never turns it into this device’s own addition (a removal elsewhere stays removed)', async () => {
    const cloud = memoryStore(); const { pc, ph } = await both(cloud)
    pc.putPlans([...pc.plans(), plan(PC_ID, 60)]); const s = pc.sync(); await s.syncNow()
    let writes = 0
    const full = (k, v) => (String(k).startsWith('tc-cloud-xbase-') && ++writes > 1 ? false : ph.set(k, v)) // the write-ahead fits, the round's last write does not
    await ph.sync({ set: full }).syncNow()
    pc.putPlans(pc.plans().filter((p) => p.id !== `tp-${hex(60)}`)); await s.syncNow()
    const sp = ph.sync(); await sp.syncNow() // space freed: Sync now
    expect((await cloudExtras(cloud)).map((x) => x.key)).not.toContain(`tp-${hex(60)}`)
    expect(ph.plans().map((p) => p.id)).not.toContain(`tp-${hex(60)}`) // and the phone takes the removal
    // and when not even the write-ahead fits, nothing is applied at all
    pc.putPlans([...pc.plans(), plan(PC_ID, 61)]); await s.syncNow()
    const none = (k, v) => (String(k).startsWith('tc-cloud-xbase-') ? false : ph.set(k, v))
    const sp2 = ph.sync({ set: none }); await sp2.syncNow()
    expect(sp2.state.phase).toBe('error'); expect(ph.plans().map((p) => p.id)).not.toContain(`tp-${hex(61)}`) // SC-038: said and tried again
  })
  it('a11y B1: a tab that does not hold the sync lock never runs rounds on its own', async () => {
    const cloud = memoryStore(); const pc = await pcOn(cloud, rich(), seedPc)
    const timers = []; const s = pc.sync({ timers: { setTimeout: (f, ms) => { timers.push(ms); return 1 }, clearTimeout: () => {} } })
    s.localChange(); s.localChange()
    expect(timers).toEqual([]); expect(s.state.phase).toBe('starting')
  })
})
