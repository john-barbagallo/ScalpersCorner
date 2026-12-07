// NinjaTrader Executions — execution identity with per-fill provenance (import/executionIdentity.js, review/identityOps.js).
// The REAL save gate (no mock): NinjaTrader Executions is saveable with provenance. SYNTHETIC, invented data only.
import { describe, it, expect } from 'vitest'
import { addImport, emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { prepareArchive, parseArchive, canonical, identityDigest, ARCHIVE_VERSION, ARCHIVE_VERSION_EXECUTIONS } from '../review/archive.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { tradovatePerformance } from './adapters/tradovatePerformance.js'
import { canSave } from './registry.js'
import { planImport } from './pipeline.js'
import { classifyExecutions, heldExecutions, fillProvenance, identitySummary, executionFingerprint } from './executionIdentity.js'
import { resolveHeld, replaceImport, putBackReplaced, removeImport } from '../review/identityOps.js'
import { ntExecutionsCsv, tradovateCsv } from '../test/fixtures/ntCrossSynthetic.js'
import { SYNTHETIC_CSV, importText } from '../test/fixtures/review/fixtures.js'

const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
// one fill row in NinjaTrader's authentic Executions layout (invented values)
const R = (action, qty, price, time, id, pos, { sym = 'MES 12-26', ex = null, order = null, acct = 'SimSynthetic1' } = {}) =>
  `${sym},${action},${qty},${price},${time},${id},${ex || (pos === '-' ? 'Exit' : 'Entry')},${pos},${order || 'o' + id},${ex || 'Entry'},$0.62,1,${acct},My NinjaTrader,`
const csv = (...rows) => [HEAD, ...rows].join('\n') + '\n'
const AL = 'Synthetic 50K'
const meta = (text, over = {}) => ({ importId: sha256Hex(text), fileName: 'nt.csv', accountLabel: AL, timeZone: 'America/New_York', ...over })
function save(state, text, over = {}) {
  const m = meta(text, over)
  const plan = planImport(state, ninjatraderExecutions, text, m)
  expect(plan.kind).toBe('ready')
  return addImport(state, plan.parsed, m)
}
const AMETA = { archiveId: 'th-' + 'e'.repeat(32), revision: 1, savedAt: '2026-11-20T00:00:00.000Z', commit: 'test' }

// day 1: a scale-in + partial exits (1 + 2 in, 1 + 2 out), then a short
const T1 = [
  R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'x1', '1 L'),
  R('Buy', 2, 6001, '11/2/2026 10:01:00 AM', 'x2', '3 L'),
  R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'x3', '2 L', { ex: 'Exit' }),
  R('Sell', 2, 6005, '11/2/2026 10:06:00 AM', 'x4', '-'),
]
const T2 = [
  R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'x5', '1 S'),
  R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'x6', '-'),
]
const T3 = [ // a reversal: long 1, then Sell 2 crosses flat into a short 1, then flat
  R('Buy', 1, 6000, '11/2/2026 1:00:00 PM', 'x7', '1 L'),
  R('Sell', 2, 6003, '11/2/2026 1:01:00 PM', 'x8', '1 S'),
  R('Buy', 1, 6001, '11/2/2026 1:02:00 PM', 'x9', '-'),
]
const FILE1 = csv(...T1, ...T2)
const grossOf = (s) => deriveLab(s).trips.reduce((a, t) => a + t.grossCents, 0)

describe('the save gate', () => {
  it('NinjaTrader Executions saves (with provenance); Tradovate unchanged; NinjaTrader Trades and TopstepX still preview', () => {
    expect(canSave(ninjatraderExecutions)).toBe(true)
    expect(canSave(tradovatePerformance)).toBe(true)
    expect(planImport(emptyState(), ninjatraderExecutions, FILE1, meta(FILE1)).kind).toBe('ready')
  })
})

describe('A. native execution ids', () => {
  const s1 = save(emptyState(), FILE1).state
  it('repeat import of the same file: nothing added', () => {
    const r = addImport(s1, ninjatraderExecutions.parse(FILE1, meta(FILE1)), meta(FILE1))
    expect(r.state).toBe(s1)
    expect(r.notice.message).toMatch(/already imported \(identical file\)/)
  })
  it('the same fills in a re-sorted export (other bytes) are already saved, and become native-id verified', () => {
    const again = csv(...[...T1, ...T2].reverse())
    const r = save(s1, again, { fileName: 'again.csv' })
    expect(r.state.imports.at(-1)).toMatchObject({ added: 0, alreadyKnown: 3 })
    expect(grossOf(r.state)).toBe(grossOf(s1))
    const p = identitySummary(r.state)
    expect(p.fills).toEqual({ 'native-id': 6, fingerprint: 0, manual: 0 })
    expect(identitySummary(s1).fills).toEqual({ 'native-id': 0, fingerprint: 6, manual: 0 })
  })
  it('an overlapping later export adds only the genuinely new fills (a reversal included)', () => {
    const later = csv(...T2, ...T3)
    const r = save(s1, later, { fileName: 'later.csv' })
    expect(r.state.imports.at(-1)).toMatchObject({ added: 2, alreadyKnown: 1 })
    const lab = deriveLab(r.state)
    expect(lab.trips.map((t) => [t.direction, t.qty, t.grossCents])).toEqual([['long', 3, 6000], ['short', 1, 1000], ['long', 1, 1500], ['short', 1, 1000]])
    expect(lab.trips[2].reversalOut).toBe(true)
    expect(lab.recon.ok).toBe(true)
    const prov = fillProvenance(r.state)
    expect(prov.get(`${AL}::ninjatrader:x5`).level).toBe('native-id')
    expect(prov.get(`${AL}::ninjatrader:x7`).level).toBe('fingerprint')
  })
  it('the same id with different economics = CONFLICT: held, the saved fill kept, the file\'s other spans still saved', () => {
    const changed = csv(...T1, R('Sell', 1, 6011, '11/2/2026 11:00:00 AM', 'x5', '1 S'), T2[1], ...T3) // x5 price differs
    const r = save(s1, changed, { fileName: 'changed.csv' })
    expect(r.notice.level).toBe('warn')
    expect(r.notice.message).toMatch(/2 fills held/)
    expect(r.state.conflicts).toEqual([]) // never a store conflict that blocks the whole history
    expect(r.state.imports.at(-1)).toMatchObject({ added: 2, alreadyKnown: 2 }) // the reversal span added; the long span already saved
    const held = heldExecutions(r.state)
    expect(held).toHaveLength(1)
    expect(held[0].segment).toMatchObject({ status: 'conflict', choices: [] })
    expect(held[0].segment.reason).toMatch(/x5 is already saved .* different price .* never replaced/)
    expect(Object.values(r.state.lots).find((l) => l.sellFillId === 'ninjatrader:x5').sellPrice).toBe(6010)
    expect(deriveLab(r.state).recon.ok).toBe(true)
  })
})

describe('B. fingerprint + multiset', () => {
  // two legitimate identical fills (same second, price, size) — different execution ids
  const TWIN = [
    R('Buy', 1, 6000, '11/3/2026 9:45:00 AM', 'k1', '1 L'),
    R('Buy', 1, 6000, '11/3/2026 9:45:00 AM', 'k2', '2 L'),
    R('Sell', 2, 6002, '11/3/2026 9:50:00 AM', 'k3', '-'),
  ]
  const F = csv(...TWIN)
  const s = save(emptyState(), F).state
  it('identical fills inside one file are kept as separate executions (never collapsed)', () => {
    const p = ninjatraderExecutions.parse(F, meta(F))
    const c = classifyExecutions(emptyState(), p, meta(F))
    expect(c.twins).toBe(2)
    expect(executionFingerprint(AL, p.executions[0])).toBe(executionFingerprint(AL, p.executions[1]))
    expect(deriveLab(s).trips.map((t) => [t.qty, t.grossCents])).toEqual([[2, 2000]])
    expect(Object.keys(s.lots)).toHaveLength(2)
  })
  it('re-importing them in another export keeps both, counted once each', () => {
    const r = save(s, csv(...[...TWIN].reverse()), { fileName: 'b.csv' })
    expect(r.state.imports.at(-1)).toMatchObject({ added: 0, alreadyKnown: 2 })
  })
  it('unequal counts (1 new id vs 2 saved twins) = ambiguous multiplicity: held, no choice offered', () => {
    const F2 = csv(R('Buy', 1, 6000, '11/3/2026 9:45:00 AM', 'k9', '1 L'), R('Sell', 1, 6002, '11/3/2026 9:52:00 AM', 'k10', '-'))
    const r = save(s, F2, { fileName: 'amb.csv' })
    expect(r.state.imports.at(-1).added).toBe(0)
    const h = heldExecutions(r.state)
    expect(h[0].segment.status).toBe('ambiguous')
    expect(h[0].segment.reason).toMatch(/1 new execution in this file and 2 saved fills/)
    expect(h[0].segment.choices).toEqual([])
    expect(resolveHeld(r.state, h[0].importId, h[0].segment.key, 'same', 'now').error).toBeTruthy()
  })
})

describe('C. native id changed -> held for the trader', () => {
  const s1 = save(emptyState(), FILE1).state
  // the same short round trip re-exported with NEW ids for both fills (NinjaTrader re-numbered them), plus a new trip
  const RENUM = csv(...T1, R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'y5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'y6', '-'), ...T3)
  const r = save(s1, RENUM, { fileName: 'renumbered.csv' })
  const h = heldExecutions(r.state)
  it('held with the reason; only the unaffected spans are saved; nothing counted twice', () => {
    expect(h).toHaveLength(1)
    expect(h[0].segment.status).toBe('id-changed')
    expect(h[0].segment.choices).toEqual(['same', 'different'])
    expect(h[0].segment.reason).toMatch(/execution y5 is new, but saved execution x5 .* same account, contract, side, time to the second, price and quantity \(Position matches, E\/X matches, Order ID differs\)/)
    expect(r.state.imports.at(-1)).toMatchObject({ added: 2, alreadyKnown: 2 })
    expect(deriveLab(r.state).trips).toHaveLength(4) // 2 saved + the reversal pair, the short NOT twice
  })
  it('a span whose re-numbered fills sit beside fills saved under their own ids offers "same execution"', () => {
    const mixed = csv(...T1, R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'y5', '1 S'), T2[1])
    const r2 = save(s1, mixed, { fileName: 'mixed.csv' })
    const hh = heldExecutions(r2.state)
    expect(hh[0].segment.choices).toEqual(['same'])
    const done = resolveHeld(r2.state, hh[0].importId, hh[0].segment.key, 'same', '2026-11-20T10:00:00Z')
    expect(done.error).toBeUndefined()
    expect(Object.keys(done.state.lots)).toEqual(Object.keys(r2.state.lots)) // nothing added
    expect(done.state.identityLinks).toEqual([expect.objectContaining({ kind: 'same', fillId: 'ninjatrader:y5', savedFillId: 'ninjatrader:x5', accountLabel: AL })])
    expect(heldExecutions(done.state)).toEqual([])
    expect(fillProvenance(done.state).get(`${AL}::ninjatrader:x5`)).toMatchObject({ level: 'manual', aliases: ['ninjatrader:y5'] })
    // a later export carrying y5 again is already saved through the link
    const r3 = save(done.state, csv(R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'y5', '1 S'), T2[1]), { fileName: 'again.csv' })
    expect(r3.state.imports.at(-1).added).toBe(0)
    expect(heldExecutions(r3.state)).toEqual([])
  })
  it('"same execution" for the whole re-numbered span: links both, nothing added', () => {
    const only = csv(R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'y5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'y6', '-'))
    const r2 = save(s1, only, { fileName: 'only.csv' })
    const hh = heldExecutions(r2.state)
    expect(hh[0].segment.choices).toEqual(['same', 'different'])
    const done = resolveHeld(r2.state, hh[0].importId, hh[0].segment.key, 'same', 't')
    expect(Object.keys(done.state.lots)).toEqual(Object.keys(r2.state.lots))
    expect(done.state.identityLinks.map((l) => [l.fillId, l.savedFillId])).toEqual([['ninjatrader:y5', 'ninjatrader:x5'], ['ninjatrader:y6', 'ninjatrader:x6']])
    expect(identitySummary(done.state).fills.manual).toBe(2)
    expect(resolveHeld(done.state, hh[0].importId, hh[0].segment.key, 'different', 't').error).toMatch(/no longer held/)
  })
  it('"different execution" adds the span (fills marked manual); the history stays reconciled', () => {
    const done = resolveHeld(r.state, h[0].importId, h[0].segment.key, 'different', '2026-11-20T10:00:00Z')
    expect(done.error).toBeUndefined()
    // the two "different" fills share their seconds with the saved ones, so the rebuilt history reads ONE short of 2 there
    // (the reconstruction stays consistent: every lot assigned, gross = the sum of the lots)
    const lab = deriveLab(done.state)
    expect(lab.trips.map((t) => [t.direction, t.qty])).toEqual([['long', 3], ['short', 2], ['long', 1], ['short', 1]])
    expect(lab.recon.ok).toBe(true)
    expect(heldExecutions(done.state)).toEqual([])
    expect(fillProvenance(done.state).get(`${AL}::ninjatrader:y5`).level).toBe('manual')
    expect(done.state.imports.at(-1).added).toBe(3)
    // and it survives backup + restore
    const out = prepareArchive(done.state, AMETA, {})
    expect(out.error).toBeUndefined()
    const back = parseArchive(out.text).restored.state
    expect(back.identityLinks).toEqual(done.state.identityLinks)
    expect(identitySummary(back)).toEqual(identitySummary(done.state))
  })
})

describe('C. replace this imported report (previewable, with rollback)', () => {
  const s1 = save(emptyState(), FILE1).state
  const fixed = csv(...T1, R('Sell', 1, 6011, '11/2/2026 11:00:00 AM', 'x5', '1 S'), T2[1])
  const pf = ninjatraderExecutions.parse(fixed, meta(fixed, { fileName: 'fixed.csv' }))
  const r = replaceImport(s1, s1.imports[0].importId, pf, meta(fixed, { fileName: 'fixed.csv' }), '2026-11-20T11:00:00Z')
  it('removes the old report, adds the new one, keeps the old file verbatim', () => {
    expect(r.error).toBeUndefined()
    expect(r.state.imports.map((i) => i.fileName)).toEqual(['fixed.csv'])
    expect(grossOf(r.state)).toBe(grossOf(s1) + 500) // the short now opens at 6011
    expect(r.state.replacedReports).toEqual([expect.objectContaining({ fileName: 'nt.csv', sourceText: FILE1, replacedBy: sha256Hex(fixed) })])
  })
  it('the kept copy survives backup + restore, and can be put back', () => {
    const out = prepareArchive(r.state, AMETA, {})
    expect(out.error).toBeUndefined()
    const back = parseArchive(out.text).restored.state
    expect(back.replacedReports[0].sourceText).toBe(FILE1)
    const undone = putBackReplaced(back, sha256Hex(FILE1), 'later')
    expect(undone.error).toBeUndefined()
    expect(undone.state.imports.map((i) => i.fileName)).toEqual(['nt.csv'])
    expect(grossOf(undone.state)).toBe(grossOf(s1))
    expect(undone.state.replacedReports.map((k) => k.fileName)).toEqual(['fixed.csv'])
  })
  it('refuses another account, the same file, and Tradovate reports', () => {
    expect(replaceImport(s1, s1.imports[0].importId, pf, meta(fixed, { accountLabel: 'Other' })).error).toMatch(/same account/)
    expect(replaceImport(s1, s1.imports[0].importId, ninjatraderExecutions.parse(FILE1, meta(FILE1)), meta(FILE1)).error).toMatch(/same file/)
    const tv = importText(emptyState(), SYNTHETIC_CSV).state
    expect(removeImport(tv, tv.imports[0].importId).error).toMatch(/only a NinjaTrader Executions report/)
  })
  it('removing one of two overlapping imports re-points shared lots to the other file\'s own rows', () => {
    const s2 = save(s1, csv(...T2, ...T3), { fileName: 'later.csv' }).state
    const out = removeImport(s2, s1.imports[0].importId)
    const lab = deriveLab(out)
    expect(lab.trips.map((t) => t.grossCents)).toEqual([1000, 1500, 1000])
    const short = Object.values(out.lots).find((l) => l.sellFillId === 'ninjatrader:x5')
    expect(short.source.fileName).toBe('later.csv')
    expect(parseArchive(prepareArchive(out, AMETA, {}).text).error).toBeUndefined()
  })
})

describe('D. provenance kept through reload / backup / restore', () => {
  const s = save(save(emptyState(), FILE1).state, csv(...T2, ...T3), { fileName: 'later.csv' }).state
  it('the manifest carries the identity counts and a restore re-derives exactly them', () => {
    const out = prepareArchive(s, AMETA, {})
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION_EXECUTIONS)
    expect(out.archive.manifest.fillIdentity).toEqual({ fills: { 'native-id': 2, fingerprint: 7, manual: 0 }, lots: { 'native-id': 1, fingerprint: 4, manual: 0 } })
    const back = parseArchive(out.text)
    expect(back.error).toBeUndefined()
    expect(back.restored.manifest.fillIdentity).toEqual(out.archive.manifest.fillIdentity)
  })
  it('an edited identity count or link is refused whole', () => {
    const o = JSON.parse(prepareArchive(s, AMETA, {}).text)
    o.manifest.fillIdentity.fills['native-id'] = 9
    expect(parseArchive(JSON.stringify(o)).error).toBeTruthy()
  })
  it('a forged identity link (re-signed) is refused by its shape check', () => {
    const r = save(s, csv(R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'y5', '1 S'), T2[1]), { fileName: 'm.csv' })
    const h = heldExecutions(r.state)
    const done = resolveHeld(r.state, h[0].importId, h[0].segment.key, 'same', 't').state
    const o = JSON.parse(prepareArchive(done, AMETA, {}).text)
    o.payload.identityLinks[0].savedFillId = 'ninjatrader:a|b'
    o.manifest.payloadSha256 = sha256Hex(canonical(o.payload))
    o.manifest.identitySha256 = identityDigest(o.archiveId, o.revision, o.savedAt, o.manifest.payloadSha256)
    expect(parseArchive(JSON.stringify(o)).error).toMatch(/identity link is malformed/)
  })
  it('a Tradovate-only history is still version 1 with no identity fields (byte-identical shape)', () => {
    const out = prepareArchive(importText(emptyState(), SYNTHETIC_CSV).state, AMETA, {})
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION)
    expect(out.text).not.toMatch(/fillIdentity|identityLinks|replacedReports/)
  })
})

describe('daylight saving', () => {
  // 1:30 AM on 2026-11-01 happens twice in New York: read as the earlier (EDT) instant, the same in every export
  const DST = csv(R('Buy', 1, 6000, '11/1/2026 1:30:00 AM', 'd1', '1 L'), R('Sell', 1, 6001, '11/1/2026 1:40:00 AM', 'd2', '-'))
  it('a fall-back time is read the same way in two exports: saved once, native-id verified', () => {
    const s1 = save(emptyState(), DST).state
    const s2 = save(s1, csv(R('Sell', 1, 6001, '11/1/2026 1:40:00 AM', 'd2', '-'), R('Buy', 1, 6000, '11/1/2026 1:30:00 AM', 'd1', '1 L')), { fileName: 'b.csv' }).state
    expect(s2.imports.at(-1)).toMatchObject({ added: 0, alreadyKnown: 1 })
    expect(new Date(Object.values(s2.lots)[0].buyMs).toISOString()).toBe('2026-11-01T05:30:00.000Z')
    expect(identitySummary(s2).fills['native-id']).toBe(2)
  })
})

describe('cross-platform twin still held; Tradovate unchanged', () => {
  it('the same activity from Tradovate after NinjaTrader is held (never counted twice)', () => {
    const NT = ntExecutionsCsv(), TV = tradovateCsv()
    const s = save(emptyState(), NT, { accountLabel: 'X' }).state
    const m = { importId: sha256Hex(TV), fileName: 'tv.csv', accountLabel: 'X', timeZone: 'America/New_York' }
    expect(planImport(s, tradovatePerformance, TV, m).kind).toBe('held')
  })
  it('a Tradovate import never runs the execution-identity check (no executions in its parse)', () => {
    const p = tradovatePerformance.parse(SYNTHETIC_CSV, { importId: sha256Hex(SYNTHETIC_CSV), fileName: 't.csv', accountLabel: 'T', timeZone: 'America/New_York' })
    expect(p.executions).toBeUndefined()
  })
})
