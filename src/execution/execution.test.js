// EXECUTION INTELLIGENCE V1 — plans, R, trade management, session insights, storage and backup. SYNTHETIC data only
// (invented fills, prices, ids, accounts). Independent expected figures use the CME specifications typed in the fixture,
// never the registry under test.
import { describe, it, expect } from 'vitest'
import { buildPlan, plannedRisk, editPlan, linkPlan, unlinkPlan, planError, plansError, newPlanId } from './tradePlan.js'
import { tripManagement } from './management.js'
import { realizedR } from './rMultiple.js'
import { executionIntel, plansInScope, candidatesFor, resolveLink } from './insights.js'
import { plansRecord, readPlans, plansSection, readPlansSection, planPlansRestore, applyPlansRestore } from './planStore.js'
import { addImport, emptyState, setFeeRates } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { parsePerformanceCsv, symbolRoot } from '../review/performance.js'
import { sha256Hex } from '../review/sha256.js'
import { buildManualRate } from '../review/feeRates.js'
import { labStorageScope } from '../review/storageScope.js'
import { tradovateCsv } from '../test/fixtures/ntCrossSynthetic.js'
import { OFFICIAL, HEADER } from '../test/fixtures/futuresSynthetic.js'

const NY = 'America/New_York'
let idn = 0
const ID = () => 'tp-' + String(++idn).padStart(16, '0')
function load(text, account = 'Sim Eval A', state = emptyState()) {
  const meta = { importId: sha256Hex(text), fileName: 'f.csv', accountLabel: account, timeZone: NY }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
const S = load(tradovateCsv())
const LAB = deriveLab(S)
const tripOf = (root, dir, day = '2026-03-06') => LAB.trips.find((t) => symbolRoot(t.symbol) === root && t.direction === dir && t.entryTradingDay === day)
const ctx = (o = {}) => ({ id: ID(), now: Date.parse('2026-03-06T13:00:00Z'), method: 'pre-trade', source: 'session-check', h: 'h-primary', e: null, ...o })
const plan = (input, o) => { const r = buildPlan(input, ctx(o)); if (r.error) throw new Error(r.error); return r.plan }
// independent: ticks x official tick value x contracts
const risk = (root, ticks, qty) => Math.round(ticks * OFFICIAL[root].tickUsd * 100) * qty

describe('the trade plan: planned risk from the registry, never a default stop', () => {
  it('ES/MES, NQ/MNQ, GC/MGC, CL/MCL: stop in ticks, points or price -> the independent planned gross risk', () => {
    for (const [root, t] of [['ES', 8], ['MES', 8], ['NQ', 20], ['MNQ', 20], ['GC', 15], ['MGC', 15], ['CL', 12], ['MCL', 12]]) {
      const p = plan({ root, direction: 'long', qty: 2, stop: { mode: 'ticks', value: t } })
      expect(p.baseline.riskCents).toBe(risk(root, t, 2))
      const pts = Number((t * OFFICIAL[root].tick).toFixed(6))
      expect(plan({ root, direction: 'short', qty: 2, stop: { mode: 'points', value: pts } }).baseline.riskCents).toBe(risk(root, t, 2))
    }
    // a price stop measured from the plan's own single entry
    const p = plan({ root: 'CL', direction: 'short', qty: 1, entry: { price: 68.5 }, stop: { mode: 'price', value: 68.62 } })
    expect(p.baseline).toMatchObject({ stopPts: 0.12, riskCents: risk('CL', 12, 1) })
  })
  it('refuses what is not a plan: no stop, no contracts, off the tick grid, a stop on the wrong side, an unknown contract', () => {
    const bad = [
      { root: 'ES', direction: 'long', qty: 1 },
      { root: 'ES', direction: 'long', qty: 0, stop: { mode: 'ticks', value: 8 } },
      { root: 'ES', direction: 'long', qty: 1, stop: { mode: 'points', value: 2.1 } },
      { root: 'GC', direction: 'long', qty: 1, stop: { mode: 'points', value: 0.15 } },
      { root: 'ES', direction: 'long', qty: 1, entry: { price: 5800 }, stop: { mode: 'price', value: 5802 } },
      { root: 'ZZ', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } },
      { root: 'ES', direction: 'up', qty: 1, stop: { mode: 'ticks', value: 8 } },
    ]
    for (const b of bad) expect(buildPlan(b, ctx()).error).toBeTruthy()
  })
  it('a price stop with no single entry is kept (risk measured later from the actual entry)', () => {
    const p = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'price', value: 5795 } })
    expect(p.baseline.riskCents).toBeNull()
    expect(planError(p)).toBeNull()
  })
  it('edits never move the analytical baseline; an audited correction (with a reason) does', () => {
    const p = plan({ root: 'MES', direction: 'long', qty: 2, stop: { mode: 'ticks', value: 8 }, setup: 'Opening drive' })
    const e = editPlan(p, { stop: { mode: 'ticks', value: 16 }, qty: 4 }, { now: p.capturedAt + 60000 }).plan
    expect(e.stop.value).toBe(16)
    expect(e.baseline).toEqual(p.baseline)
    expect(e.audit.at(-1)).toMatchObject({ kind: 'edited', fields: ['stop', 'qty'] })
    expect(editPlan(p, { qty: 3 }, { now: 1, correction: { reason: '  ' } }).error).toMatch(/why/)
    const c = editPlan(p, { qty: 3 }, { now: p.capturedAt + 120000, correction: { reason: 'typed 2, meant 3' } }).plan
    expect(c.baseline.riskCents).toBe(risk('MES', 8, 3))
    expect(c.audit.at(-1)).toMatchObject({ kind: 'corrected', reason: 'typed 2, meant 3' })
    expect(planError({ ...p, baseline: { ...p.baseline, riskCents: 1 } })).toMatch(/does not match/)
  })
})

describe('trade management from the fills (no market path)', () => {
  it('scale-in long with a partial exit: initial 1, peak 3, one add, one partial; realized by exit sums to the gross', () => {
    const t = tripOf('ES', 'long')
    const m = tripManagement(t, S.lots)
    expect(m).toMatchObject({ initialQty: 1, peakQty: 3, tradedQty: 3, exits: 2, scaled: true })
    expect(m.scaleIns).toEqual([{ atMin: 1, qty: 2, price: t.legs[1].priceTicks * t.tick }])
    expect(m.partialExits).toHaveLength(1)
    expect(m.firstPartialMin).toBe(2)
    expect(m.holdMin).toBe(3)
    expect(m.realizedByExit.reduce((a, x) => a + x.grossCents, 0)).toBe(t.grossCents)
    expect(m.path.at(-1).position).toBe(0)
    // nothing about the path between fills is invented
    for (const k of ['mae', 'mfe', 'maxAdverse', 'maxFavorable', 'unrealized', 'exitEfficiency']) expect(m).not.toHaveProperty(k)
  })
  it('points per contract stay inside their market (GC ticks of 0.1, CL ticks of 0.01)', () => {
    for (const root of ['GC', 'MGC', 'CL', 'MCL']) {
      const t = tripOf(root, 'short')
      const m = tripManagement(t, S.lots)
      expect(m.ticksPerContract * OFFICIAL[root].tickUsd * 100 * t.qty).toBeCloseTo(t.grossCents, 6)
    }
  })
  it('a reversal is two trades, each managed and attached on its own', () => {
    const csv = `${HEADER}\nESM6,-2,0,0.25,940000000001,940000000002,1,5800.00,5802.00,$100.00,03/10/2026 10:00:00,03/10/2026 10:05:00,5min 0sec\nESM6,-2,0,0.25,940000000003,940000000002,1,5801.00,5802.00,$50.00,03/10/2026 10:09:00,03/10/2026 10:05:00,4min 0sec\n`
    const s = load(csv, 'Sim Rev')
    const lab = deriveLab(s)
    expect(lab.trips.map((t) => t.direction).sort()).toEqual(['long', 'short'])
    const short = lab.trips.find((t) => t.direction === 'short')
    expect(short.reversalIn).toBe(true)
    const p = plan({ root: 'ES', direction: 'short', qty: 1, stop: { mode: 'ticks', value: 8 } }, { now: Date.parse('2026-03-10T13:50:00Z') })
    expect(realizedR(short, p)).toMatchObject({ status: 'ok', grossR: short.grossCents / risk('ES', 8, 1) })
    expect(realizedR(lab.trips.find((t) => t.direction === 'long'), p).status).toBe('mismatch')
  })
})

describe('realized R against planned initial risk', () => {
  it('gross R = realized gross / planned gross risk (intended contracts), long and short', () => {
    for (const [root, dir] of [['ES', 'long'], ['MNQ', 'short'], ['GC', 'long'], ['MCL', 'short']]) {
      const t = tripOf(root, dir)
      const p = plan({ root, direction: dir, qty: 2, stop: { mode: 'ticks', value: 10 } })
      const r = realizedR(t, p)
      expect(r.status).toBe('ok')
      expect(r.grossR).toBeCloseTo(t.grossCents / risk(root, 10, 2), 10)
      expect(r.afterFee.state).toBe('unavailable')
    }
  })
  it('after-fee R only from an approved per-contract rate; a loss is never treated as the risk carried', () => {
    const t = tripOf('ES', 'long')
    const p = plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 } })
    const rate = buildManualRate({ account: 'Sim Eval A', root: 'ES', rate: { num: 450, den: 1 }, id: 'fr-000000000001', approvedAt: '2026-03-01T00:00:00.000Z' })
    const r = realizedR(t, p, { feeRates: [rate] })
    expect(r.afterFee).toMatchObject({ state: 'estimated', feeCents: 450 * t.qty, netCents: t.grossCents - 450 * t.qty })
    expect(r.riskCents).toBe(risk('ES', 8, 3)) // planned, not the realized loss or result
  })
  it('labels instead of R: no plan, mismatch, incomplete, no usable stop; retrospective flagged; budget and size breaches named', () => {
    const t = tripOf('ES', 'long')
    expect(realizedR(t, null).status).toBe('no-plan')
    expect(realizedR(t, plan({ root: 'MES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } })).status).toBe('mismatch')
    expect(realizedR({ ...t, provisional: true }, plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } })).status).toBe('incomplete')
    expect(realizedR({ ...t, atExportEdge: true }, plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } })).edge).toBe(true)
    const retro = realizedR(t, plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 }, budgetCents: 5000 }, { method: 'retrospective', source: 'review' }))
    expect(retro).toMatchObject({ status: 'ok', retrospective: true, oversize: { intended: 1, peak: 3 }, overBudget: { budgetCents: 5000, riskCents: 10000 } })
    // a price stop without an entry: measured from the actual average entry, and said so
    const pe = realizedR(t, plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'price', value: 5790 } }))
    expect(pe).toMatchObject({ status: 'ok', basis: 'actual-entry' })
  })
})

describe('plan-to-trade association: explicit, scoped, stable across re-imports', () => {
  it('only pre-trade plans of the same contract, direction and trading day saved before the entry are offered', () => {
    const t = tripOf('ES', 'long')
    const before = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { now: t.entryMs - 600000 })
    const earlier = plan({ root: 'ES', direction: 'long', qty: 2, stop: { mode: 'ticks', value: 6 } }, { now: t.entryMs - 1200000 })
    const after = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { now: t.entryMs + 60000 })
    const other = plan({ root: 'ES', direction: 'short', qty: 1, stop: { mode: 'ticks', value: 8 } }, { now: t.entryMs - 60000 })
    const prevDay = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { now: t.entryMs - 86400000 })
    expect(candidatesFor(t, [after, other, prevDay, earlier, before]).map((p) => p.id)).toEqual([before.id, earlier.id])
  })
  it('nothing is attached on its own: a day with plans and trades shows no R until the trader attaches one', () => {
    const t = tripOf('ES', 'long')
    const p = plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 } }, { now: t.entryMs - 60000 })
    const x = executionIntel(LAB, S, [p], { historyId: 'h-primary' })
    expect(x.rows.find((r) => r.tripKey === t.tripKey).r.status).toBe('no-plan')
    expect(x.unattached.map((q) => q.id)).toEqual([p.id])
    const y = executionIntel(LAB, S, [linkPlan(p, t, t.exitMs + 1)], { historyId: 'h-primary' })
    expect(y.rows.find((r) => r.tripKey === t.tripKey).r.status).toBe('ok')
    expect(y.overview.validR).toBe(1)
  })
  it('re-importing the identical file keeps every trade key; a trade extended by a later import is re-identified by its first fill, said so', () => {
    const again = deriveLab(load(tradovateCsv(), 'Sim Eval A', S))
    expect(again.trips.map((t) => t.tripKey).sort()).toEqual(LAB.trips.map((t) => t.tripKey).sort())
    const t = tripOf('ES', 'long')
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 1)
    const moved = { ...p, link: { ...p.link, tripKey: `${t.accountLabel}|${t.symbol}|${t.fillIds[0]}|999999999999` } }
    expect(resolveLink(moved, LAB.tripsByKey, LAB.trips)).toMatchObject({ state: 'reimported', trip: { tripKey: t.tripKey } })
    expect(resolveLink({ ...p, link: { ...p.link, tripKey: 'Other|ESM6|1|2', firstFill: '1' } }, LAB.tripsByKey, LAB.trips).state).toBe('missing')
  })
  it('history / evaluation isolation: another history\'s or evaluation\'s plans are not shown here', () => {
    const a = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { h: 'h-primary' })
    const b = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { h: 'h-0123456789abcdef' })
    const c = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { h: null, e: 'e-1111111111111111' })
    expect(plansInScope([a, b, c], { historyId: 'h-primary' }).map((p) => p.id)).toEqual([a.id])
    expect(plansInScope([a, b, c], { historyId: 'h-x', evalId: 'e-1111111111111111', mode: 'workspace' }).map((p) => p.id)).toEqual([c.id])
  })
  it('one trade, one plan: a list attaching two plans to one trade is refused', () => {
    const t = tripOf('ES', 'long')
    const p1 = linkPlan(plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 1)
    const p2 = linkPlan(plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 2)
    expect(plansError([p1, p2])).toMatch(/same trade/)
    expect(plansError([p1, unlinkPlan(p2, t.exitMs + 3)])).toBeNull()
  })
})

describe('session execution insights', () => {
  const I = executionIntel(LAB, S, [], { historyId: 'h-primary' })
  it('each trade once per dimension; fills never counted as trades; sample sizes and the minimum-sample rule shown', () => {
    expect(I.overview.trades).toBe(LAB.trips.length)
    for (const dim of ['scaling', 'exits', 'sequence', 'after', 'hold']) expect(I.patterns[dim].reduce((a, g) => a + g.n, 0)).toBe(LAB.trips.length)
    expect(I.patterns.scaling.every((g) => g.building === g.n < 20)).toBe(true)
    expect(I.overview.validR).toBe(0)
    expect(I.overview.scaled).toBe(16) // every scale-in long of the fixture
  })
  it('points are compared only within a market family', () => {
    expect(I.patterns.family.map((f) => f.id).sort()).toEqual(['gold', 'nasdaq100', 'sp500', 'wti'])
    for (const f of I.patterns.family) expect(new Set(I.rows.filter((r) => r.family === f.id).map((r) => r.root.replace(/^M/, ''))).size).toBe(1)
  })
  it('priority issues: a losing trade alone is never a rule issue; missing plans are evidence, not violations', () => {
    expect(I.issues.filter((x) => x.level === 'rule')).toEqual([])
    expect(I.issues.find((x) => x.kind === 'no-plan').tripKeys).toHaveLength(LAB.trips.length)
    const t = tripOf('ES', 'long')
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 }, scaling: 'not-allowed' }), t, t.exitMs + 1)
    const J = executionIntel(LAB, S, [p], { historyId: 'h-primary' })
    expect(J.issues.find((x) => x.kind === 'scaled-against-plan').tripKeys).toEqual([t.tripKey])
    expect(J.issues.find((x) => x.kind === 'oversize').tripKeys).toEqual([t.tripKey])
  })
})

describe('storage and backup', () => {
  const ME = labStorageScope('uid-plan-a'), OTHER = labStorageScope('uid-plan-b')
  const p = plan({ root: 'NQ', direction: 'short', qty: 1, stop: { mode: 'points', value: 5 } })
  it('sealed device record: read back exactly; altered -> unreadable (never written over)', () => {
    expect(readPlans(plansRecord([p]))).toEqual({ plans: [p], invalid: false })
    expect(readPlans(plansRecord([p]).replace('"qty":1', '"qty":2')).invalid).toBe(true)
    expect(readPlans('{').invalid).toBe(true)
  })
  it('restore: additive by id; identical counted once; differing kept as this device has it; another sign-in refused', () => {
    const inc = readPlansSection(plansSection([p], ME))
    expect(applyPlansRestore([], planPlansRestore({ plans: [], invalid: false }, inc, { scope: ME }))).toEqual([p])
    const again = planPlansRestore({ plans: [p], invalid: false }, inc, { scope: ME })
    expect(again).toMatchObject({ same: 1, add: [] })
    const mine = { ...p, setup: 'mine' }
    expect(planPlansRestore({ plans: [mine], invalid: false }, inc, { scope: ME }).kept).toEqual([p.id])
    expect(planPlansRestore({ plans: [], invalid: false }, readPlansSection(plansSection([p], OTHER)), { scope: ME }).status).toBe('other-user')
  })
  it('a file plan attached to a trade this device already attached comes in unattached (one trade, one plan)', () => {
    const t = tripOf('ES', 'long')
    const a = linkPlan(plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 1)
    const b = linkPlan(plan({ root: 'ES', direction: 'long', qty: 2, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 2)
    const r = planPlansRestore({ plans: [a], invalid: false }, readPlansSection(plansSection([b], ME)), { scope: ME })
    expect(r.unattached).toEqual([b.id])
    expect(applyPlansRestore([a], r)[1].link).toBeNull()
  })
  it('a malformed section is refused whole', () => {
    expect(readPlansSection({ v: 1, owner: ME, plans: [{ ...p, qty: 0 }] }).error).toBeTruthy()
    expect(readPlansSection({ v: 2, owner: ME, plans: [] }).error).toBeTruthy()
  })
  it('ids are 16 hex', () => { expect(newPlanId()).toMatch(/^tp-[0-9a-f]{16}$/) })
})

describe('planned risk helper', () => {
  it('needs-entry is reported for a price stop without a reference', () => {
    expect(plannedRisk('ES', { stop: { mode: 'price', value: 5790 }, qty: 1, entry: null }, 'long')).toEqual({ ok: false, reason: 'needs-entry' })
  })
})

describe('trade plans inside the Daily notes & discipline file', () => {
  it('backup -> clean browser -> restore -> repeat is a no-op; the frozen V1.8 parser still restores the notes', async () => {
    const { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, restoreIsNoop } = await import('../backup/deviceNotes.js')
    const { parseV18 } = await import('../test/fixtures/v18DeviceNotesParser.js')
    const ME = labStorageScope('uid-plan-file')
    const t = tripOf('ES', 'long')
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 1)
    const NOTES = { 'Sim A|2026-03-06': { plan: 'yes', text: 'Synthetic.', atMs: Date.parse('2026-03-06T22:00:00Z') } }
    const f = prepareDeviceNotes({ dayNotes: NOTES, flatChecks: {}, tradePlans: { plans: [p], owner: ME } }, { createdAt: '2026-03-07T00:00:00.000Z', commit: 'test' })
    expect(f.counts.tradePlans).toBe(1)
    const parsed = parseDeviceNotes(f.text)
    const loc = { dayNotes: {}, flatChecks: {}, tradePlans: { plans: [], invalid: false }, scope: ME }
    const out = applyNotesRestore(loc, planNotesRestore(loc, parsed))
    expect(out.tradePlans).toEqual([p])
    expect(restoreIsNoop(planNotesRestore({ ...loc, dayNotes: out.dayNotes, tradePlans: { plans: out.tradePlans, invalid: false } }, parsed))).toBe(true)
    expect(parseV18(f.text).dayNotes).toEqual(NOTES)
    // R after a clean-browser restore is the same R
    const before = executionIntel(LAB, S, [p], { historyId: 'h-primary' }).rows.find((r) => r.tripKey === t.tripKey).r
    const after = executionIntel(LAB, S, out.tradePlans, { historyId: 'h-primary' }).rows.find((r) => r.tripKey === t.tripKey).r
    expect(after).toEqual(before)
    // tampering refuses the whole file
    const o = JSON.parse(f.text); o.tradePlans.plans[0].qty = 9
    expect(parseDeviceNotes(JSON.stringify(o)).error).toMatch(/checksum mismatch — the trade plans/)
  })
})

describe('independent review fixes', () => {
  it('financial H1: fills of one order in the same second are ONE execution, never an add or a partial exit', () => {
    const csv = `${HEADER}\nESM6,-2,0,0.25,950000000001,950000000003,1,5800.00,5802.00,$100.00,03/10/2026 10:00:00,03/10/2026 10:05:00,5min 0sec\nESM6,-2,0,0.25,950000000002,950000000004,1,5800.25,5802.00,$87.50,03/10/2026 10:00:00,03/10/2026 10:05:00,5min 0sec\n`
    const s = load(csv, 'Sim H1')
    const t = deriveLab(s).trips[0]
    const m = tripManagement(t, s.lots)
    expect(m).toMatchObject({ initialQty: 2, peakQty: 2, scaled: false, exits: 1 })
    expect(m.scaleIns).toEqual([]); expect(m.partialExits).toEqual([])
    expect(m.path[0]).toMatchObject({ qty: 2, fills: 2, price: 5800.125 })
    expect(m.realizedByExit.reduce((a, x) => a + x.grossCents, 0)).toBe(t.grossCents)
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 2, stop: { mode: 'ticks', value: 8 }, scaling: 'not-allowed' }, { h: 'h-primary', now: t.entryMs - 1000 }), t, t.exitMs + 1)
    expect(executionIntel(deriveLab(s), s, [p], { historyId: 'h-primary' }).issues.filter((i) => i.level === 'rule')).toEqual([])
  })
  it('financial M1: a fee rate whose evidence no longer holds gives no after-fee R', () => {
    const t = tripOf('ES', 'long')
    const p = plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 } })
    const rate = buildManualRate({ account: 'Sim Eval A', root: 'ES', rate: { num: 450, den: 1 }, id: 'fr-000000000002', approvedAt: '2026-03-01T00:00:00.000Z' })
    expect(realizedR(t, p, { feeRates: [rate], rateUsable: () => false }).afterFee).toMatchObject({ state: 'unavailable', why: expect.stringMatching(/no longer matches its evidence/) })
  })
  it('financial M2: a price stop with no planned entry is measured from the FIRST entry fill, not the average with adds', () => {
    const t = tripOf('ES', 'long') // 1 @ 5800.00, then 2 @ 5799.50
    const r = realizedR(t, plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'price', value: 5798 } }))
    expect(r).toMatchObject({ status: 'ok', basis: 'actual-entry', riskCents: risk('ES', 8, 1), stopPts: 2 })
  })
  it('financial M3: a correction starts from the baseline — an earlier ordinary edit never slips into it', () => {
    const p = plan({ root: 'ES', direction: 'long', qty: 2, entry: { price: 5000 }, stop: { mode: 'price', value: 4998 } })
    expect(p.baseline.riskCents).toBe(risk('ES', 8, 2))
    const e = editPlan(p, { entry: { price: 5010 } }, { now: p.capturedAt + 1 }).plan
    const c = editPlan(e, { qty: 1 }, { now: p.capturedAt + 2, correction: { reason: 'one contract' } }).plan
    expect(c.baseline).toMatchObject({ qty: 1, entry: { price: 5000 }, riskCents: risk('ES', 8, 1) })
    expect(c.audit.at(-1)).toMatchObject({ kind: 'corrected', fields: ['qty'] })
  })
  it('financial M4: "after" is the latest trade CLOSED before this entry; a trade entered while another was open says so', () => {
    const rows = executionIntel(LAB, S, [], { historyId: 'h-primary' }).rows
    const first = rows.filter((r) => r.seq === 1)
    expect(first.every((r) => r.after === 'first')).toBe(true)
    for (const r of rows.filter((x) => x.after === 'win' || x.after === 'loss')) {
      const prev = rows.filter((x) => x.trip.accountLabel === r.trip.accountLabel && x.trip.entryTradingDay === r.trip.entryTradingDay && x.trip.exitMs < r.trip.entryMs)
      expect(prev.length).toBeGreaterThan(0)
    }
  })
  it('financial L3: a plan naming its contract month is that contract only; a plan saved Sunday before the open is offered for the evening session', () => {
    const t = tripOf('ES', 'long')
    expect(realizedR(t, plan({ root: 'ES', contract: 'ESZ6', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } })).status).toBe('mismatch')
    const sunday = { ...t, entryMs: Date.parse('2026-03-08T22:05:00Z'), entryTradingDay: '2026-03-09' }
    const p = plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { now: Date.parse('2026-03-08T20:30:00Z') })
    expect(candidatesFor(sunday, [p]).map((x) => x.id)).toEqual([p.id])
  })
  it('security M1: a hand-edited plan with unknown fields, bidi / control text, malformed history or an early link is refused', () => {
    const t = tripOf('ES', 'long')
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 1)
    const bad = [
      { ...p, junk: 'x' }, { ...p, setup: 'drive‮' }, { ...p, account: 'A\u0007' },
      { ...p, audit: [...p.audit, { at: t.exitMs + 2, kind: 'edited', fields: 'notarray' }] },
      { ...p, audit: [...p.audit, { at: t.exitMs + 2, kind: 'corrected', fields: ['qty'], reason: 'x'.repeat(500) }] },
      { ...p, audit: [p.audit[0], { at: p.capturedAt - 5, kind: 'linked' }] },
      { ...p, link: { ...p.link, firstFill: 'x'.repeat(1000) } }, { ...p, link: { ...p.link, linkedAt: p.capturedAt - 1 } },
      { ...p, stop: { ...p.stop, extra: 1 } }, { ...p, budgetCents: 1e12 },
    ]
    for (const b of bad) expect(planError(b)).not.toBeNull()
    expect(planError(p)).toBeNull()
  })
  it('security L2: a re-identified attachment counts in R only after the trader confirms it', () => {
    const t = tripOf('ES', 'long')
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 } }), t, t.exitMs + 1)
    const moved = { ...p, link: { ...p.link, tripKey: `${t.accountLabel}|${t.symbol}|${t.fillIds[0]}|999999999999` } }
    const x = executionIntel(LAB, S, [moved], { historyId: 'h-primary' })
    expect(x.overview.validR).toBe(0)
    expect(x.issues.find((i) => i.kind === 'reimported').tripKeys).toEqual([t.tripKey])
  })
})

describe('Gate 1 provenance wording', () => {
  it('the scaling-rule issue is marked inferred (no broker order ids), never certain', () => {
    const t = tripOf('ES', 'long')
    const p = linkPlan(plan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 }, scaling: 'not-allowed' }), t, t.exitMs + 1)
    const i = executionIntel(LAB, S, [p], { historyId: 'h-primary' }).issues.find((x) => x.kind === 'scaled-against-plan')
    expect(i.inferred).toBe(true)
    expect(i.text).toMatch(/^Possibly added .*inferred .*no broker order ids/)
  })
})
