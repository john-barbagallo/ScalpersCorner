// V2.3 integration — NinjaTrader Executions through the ONE pipeline into the EXISTING store, reconstruction,
// reconciliation, analytics and history archive, with the save gate opened IN THIS TEST ONLY (production keeps the
// adapter preview-only until a real export validates it: see the first test). SYNTHETIC data in the authentic format.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { addImport, emptyState } from '../review/store.js'
import { buildTrades } from '../review/reconstruct.js'
import { deriveLab } from '../review/index.js'
import { prepareArchive, parseArchive, canonical, identityDigest, ARCHIVE_VERSION, ARCHIVE_VERSION_EXECUTIONS } from '../review/archive.js'
import { checkRecord } from '../review/localHistory.js'
import { sha256Hex } from '../review/sha256.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { ninjatraderTrades } from './adapters/ninjatraderTrades.js'
import { topstepxTrades } from './adapters/topstepxTrades.js'
import { tradovatePerformance } from './adapters/tradovatePerformance.js'
import { canSave } from './registry.js'
import { planImport, resolveAdapter } from './pipeline.js'
import { platformOfFillId, sourceFillId } from './identity.js'
import { SYNTHETIC_CSV, importText } from '../test/fixtures/review/fixtures.js'

const NT_E = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-executions.synthetic.csv'), 'utf8').replace(/\r\n?/g, '\n')
const NT_T = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-trades.synthetic.csv'), 'utf8').replace(/\r\n?/g, '\n')
const TSX = fs.readFileSync(path.resolve('src/import/fixtures/topstepx-trades.synthetic.csv'), 'utf8').replace(/\r\n?/g, '\n')
const OPEN = () => true // the save gate, opened for this test only
// the archive restore consults the registry's gate itself: opened per test through this switch (production: closed)
const gate = vi.hoisted(() => ({ open: false }))
vi.mock('./registry.js', async (orig) => {
  const m = await orig()
  return { ...m, canSave: (a) => Boolean(a) && (a.status === 'validated' || (gate.open && a.id === 'ninjatrader-executions-v1')) }
})
const meta = (text, over = {}) => ({ importId: sha256Hex(text), fileName: 'nt-executions.csv', accountLabel: 'Synthetic 50K', timeZone: 'America/New_York', ...over })
const save = (state, text, over = {}) => {
  const m = meta(text, over)
  const plan = planImport(state, ninjatraderExecutions, text, m, { saveAllowed: OPEN })
  expect(plan.kind).toBe('ready')
  return addImport(state, plan.parsed, m)
}
const LATER = [...NT_E.trim().split('\n'),
  'MES 12-26,Buy,1,6020,11/2/2026 2:00:00 PM,a0000000000000000000000000000008,Entry,1 L,b8,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
  'MES 12-26,Sell,1,6021,11/2/2026 2:01:00 PM,a0000000000000000000000000000009,Exit,-,b9,Exit,$0.62,1,SimSynthetic1,My NinjaTrader,'].join('\n') + '\n'
const AMETA = { archiveId: 'th-' + 'd'.repeat(32), revision: 1, savedAt: '2026-11-16T00:00:00.000Z', commit: 'test' }

describe('the save gate, mocked CLOSED in this file (a build whose adapter is preview-only)', () => {
  it('only the validated Tradovate report can be saved; the three new formats preview only', () => {
    expect(canSave(tradovatePerformance)).toBe(true)
    for (const a of [ninjatraderExecutions, ninjatraderTrades, topstepxTrades]) expect(canSave(a)).toBe(false)
    const plan = planImport(emptyState(), ninjatraderExecutions, NT_E, meta(NT_E))
    expect(plan.kind).toBe('preview')
    expect(plan.parsed.lots).toHaveLength(4)
  })
})

describe('source-scoped identity', () => {
  it('NinjaTrader execution ids are namespaced; Tradovate ids stay bare digits; the raw id stays in the provenance', () => {
    const p = ninjatraderExecutions.parse(NT_E, meta(NT_E))
    expect(p.lots.every((l) => l.lotKey.startsWith('ninjatrader:') && platformOfFillId(l.buyFillId) === 'ninjatrader')).toBe(true)
    expect(p.records[0].nativeIds.buyExecutionId).toBe('a0000000000000000000000000000001')
    expect(platformOfFillId('123456')).toBe('tradovate')
    expect(() => sourceFillId('ninjatrader', 'a|b')).toThrow()
    expect(() => sourceFillId('topstepx', '1')).toThrow() // no fill ids exist for a Trades report: none are invented
  })
  it('an execution id that could break a key is refused, not altered', () => {
    const bad = NT_E.replace('a0000000000000000000000000000001', 'a00|01')
    expect(ninjatraderExecutions.parse(bad, meta(bad)).errors[0].message).toMatch(/unexpected form/)
  })
})

describe('store + reconstruction + reconciliation', () => {
  const s1 = save(emptyState(), NT_E).state
  it('records the platform, the file verbatim, and the commissions the export states — and no made-up P&L', () => {
    const rec = s1.imports[0]
    expect(rec).toMatchObject({ variantId: 'ninjatrader-executions-v1', platform: 'ninjatrader', reportedGrossCents: null, computedGrossCents: 5500, added: 4 })
    expect(rec.sourceText).toBe(NT_E)
    expect(sha256Hex(rec.sourceText)).toBe(rec.importId)
    expect(rec.suppliedCommissionCents).toEqual({ total: 620, byDay: { '2026-11-02': 620 } })
  })
  it('a Tradovate import record is unchanged (no new keys)', () => {
    const t = importText(emptyState(), SYNTHETIC_CSV).state.imports[0]
    for (const k of ['platform', 'sourceText', 'suppliedCommissionCents']) expect(k in t).toBe(false)
  })
  it('rebuilds the 3 round trips; reconciliation passes and NAMES the rows whose P&L the report does not state', () => {
    const lab = deriveLab(s1)
    expect(lab.trips.map((t) => [t.direction, t.qty, t.grossCents, t.platform, t.reportedPnlCents])).toEqual([
      ['long', 3, 5000, 'ninjatrader', null], ['short', 1, 1000, 'ninjatrader', null], ['long', 1, -500, 'ninjatrader', null]])
    expect(lab.recon.ok).toBe(true)
    expect(lab.recon.checks.find((c) => c.id === 'row-pnl')).toBeUndefined()
    expect(lab.recon.checks.find((c) => c.id === 'row-pnl-unstated')).toMatchObject({ status: 'info', detail: expect.stringMatching(/4 matched lots .* no P&L/) })
    expect(lab.trips.every((t) => t.tradingDay === '2026-11-02')).toBe(true)
  })
  it('a Tradovate history reconciles exactly as before (no unstated-P&L line)', () => {
    const lab = deriveLab(importText(emptyState(), SYNTHETIC_CSV).state)
    expect(lab.recon.checks.some((c) => c.id === 'row-pnl')).toBe(true)
    expect(lab.recon.checks.some((c) => c.id === 'row-pnl-unstated')).toBe(false)
  })
  it('the identical file again changes nothing; an overlapping later export adds only its new fills', () => {
    expect(addImport(s1, ninjatraderExecutions.parse(NT_E, meta(NT_E)), meta(NT_E)).notice.message).toMatch(/already imported \(identical file\)/)
    const r = save(s1, LATER, { fileName: 'later.csv' })
    expect(r.state.imports.at(-1)).toMatchObject({ added: 1, alreadyKnown: 4 })
    const lab = deriveLab(r.state)
    expect(lab.trips).toHaveLength(4)
    expect(lab.trips.reduce((a, t) => a + t.grossCents, 0)).toBe(5500 + 500)
    expect(lab.recon.ok).toBe(true)
  })
  it('the same executions under a second account label are a conflict, never a second copy', () => {
    const r = addImport(s1, ninjatraderExecutions.parse(NT_E, meta(NT_E, { accountLabel: 'Other eval', importId: 'x'.repeat(64) })), meta(NT_E, { accountLabel: 'Other eval', importId: 'x'.repeat(64) }))
    expect(r.state.conflicts.length).toBe(4)
    expect(Object.keys(r.state.lots)).toHaveLength(4)
    expect(deriveLab(r.state).recon.ok).toBe(false)
  })
  it('same-second fills keep the order NinjaTrader\'s Position column proved, whatever their ids say', () => {
    // a reversal inside one second: Sell 1 (flat), then Sell 1 (short) — ids deliberately in the OTHER order
    const head = NT_E.split('\n')[0]
    const rows = [
      'MES 12-26,Buy,1,6000,11/3/2026 10:00:00 AM,z9,Entry,1 L,o1,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Sell,1,6004,11/3/2026 10:01:00 AM,z8,Exit,-,o2,Exit,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Sell,1,6003,11/3/2026 10:01:00 AM,z1,Entry,1 S,o3,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Buy,1,6001,11/3/2026 10:02:00 AM,z2,Exit,-,o4,Exit,$0.62,1,SimSynthetic1,My NinjaTrader,',
    ]
    const text = [head, ...rows].join('\n') + '\n'
    const p = ninjatraderExecutions.parse(text, meta(text))
    expect(p.lots.map((l) => [l.direction, l.grossCents])).toEqual([['long', 2000], ['short', 1000]])
    const { trips, issues } = buildTrades(p.lots.map((l) => ({ ...l })))
    expect(issues).toEqual([])
    expect(trips.map((t) => [t.direction, t.grossCents])).toEqual([['long', 2000], ['short', 1000]])
    // ordered by fill id instead (z1 before z8), the long would close at 6003: 1500 / 1500 — the proven order is kept
    expect(trips.every((t) => !t.provisional)).toBe(true)
  })
})

describe('cross-source protection (no double counting across platforms or reports)', () => {
  it('NinjaTrader Executions into a history that already holds the same trades from TopstepX is held', () => {
    const s = save(emptyState(), NT_E).state
    const plan = planImport(s, topstepxTrades, TSX, meta(TSX, { fileName: 'tsx.csv' }), { saveAllowed: OPEN })
    expect(plan.kind).toBe('held')
    expect(plan.decision.message).toMatch(/counted twice|same period/)
  })
  it('the Trades report of the same day as saved Executions is held (one report type per account and period)', () => {
    const s = save(emptyState(), NT_E).state
    expect(planImport(s, ninjatraderTrades, NT_T, meta(NT_T, { fileName: 'trades.csv' }), { saveAllowed: OPEN }).kind).toBe('held')
  })
  it('a contract stream holding two platforms\' fills is refused by the reconstruction (last line of defence)', () => {
    const p = ninjatraderExecutions.parse(NT_E, meta(NT_E)).lots
    const fake = { ...p[0], platform: undefined, lotKey: '1|2', buyFillId: '1', sellFillId: '2', accountLabel: p[0].accountLabel, symbol: p[0].symbol }
    const { issues } = buildTrades([...p, fake])
    expect(issues.some((i) => i.kind === 'mixed-platforms')).toBe(true)
  })
})

describe('platform choice vs the file', () => {
  it('the header decides; a different platform\'s file is named, never read as the chosen one', () => {
    expect(resolveAdapter(NT_E, 'ninjatrader-executions-v1')).toMatchObject({ kind: 'use', adapter: { id: 'ninjatrader-executions-v1' } })
    expect(resolveAdapter(NT_E, 'tradovate-performance-v1')).toMatchObject({ kind: 'mismatch', detected: { id: 'ninjatrader-executions-v1' } })
    expect(resolveAdapter('a,b,c\n1,2,3\n', 'tradovate-performance-v1')).toMatchObject({ kind: 'unknown' })
    expect(resolveAdapter('', 'tradovate-performance-v1')).toMatchObject({ kind: 'unreadable' })
  })
})

describe('history archive: backup, restore and device copy', () => {
  beforeEach(() => { gate.open = true })
  afterEach(() => { gate.open = false })
  it('with the gate CLOSED (production), a file holding a NinjaTrader import is refused whole, never restored', () => {
    const out = prepareArchive(save(emptyState(), NT_E).state, AMETA, {}) // written by a build whose gate is open
    gate.open = false
    expect(prepareArchive(save(emptyState(), NT_E).state, AMETA, {}).error).toMatch(/can only preview/) // this build cannot even write it
    expect(parseArchive(out.text).error).toMatch(/can only preview — it cannot be restored/)
  })
  it('stated commissions are re-derived from the file on restore (an edited figure is refused)', () => {
    const out = prepareArchive(save(emptyState(), NT_E).state, AMETA, {})
    const o = JSON.parse(out.text)
    o.payload.imports[0].suppliedCommissionCents.total = 1
    o.manifest.payloadSha256 = sha256Hex(canonical(o.payload))
    o.manifest.identitySha256 = identityDigest(o.archiveId, o.revision, o.savedAt, o.manifest.payloadSha256)
    expect(parseArchive(JSON.stringify(o)).error).toMatch(/commissions recorded .* differ/)
  })
  const s1 = save(emptyState(), NT_E).state
  const s2 = save(s1, LATER, { fileName: 'later.csv' }).state
  it('a history with a NinjaTrader Executions import is written as version 4 (older builds: "saved by a newer version") and restores to the SAME trades, gross and checks', () => {
    const out = prepareArchive(s2, AMETA, {})
    expect(out.error).toBeUndefined()
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION_EXECUTIONS)
    const back = parseArchive(out.text)
    expect(back.error).toBeUndefined()
    const a = deriveLab(s2), b = deriveLab(back.restored.state)
    expect(b.trips.map((t) => [t.tripKey, t.grossCents, t.qty])).toEqual(a.trips.map((t) => [t.tripKey, t.grossCents, t.qty]))
    expect(b.recon.ok).toBe(true)
    expect(back.restored.state.lotImports).toEqual(s2.lotImports)
    expect(back.restored.state.imports.map((i) => i.suppliedCommissionCents)).toEqual(s2.imports.map((i) => i.suppliedCommissionCents))
    // and a re-import after restore is still a no-op (identity survives the round trip)
    expect(addImport(back.restored.state, ninjatraderExecutions.parse(NT_E, meta(NT_E)), meta(NT_E)).notice.message).toMatch(/identical file/)
  })
  it('a Tradovate-only history is still version 1 with no new fields', () => {
    const out = prepareArchive(importText(emptyState(), SYNTHETIC_CSV).state, AMETA, {})
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION)
    expect(out.text).not.toMatch(/sourceText|suppliedCommissionCents|"platform"/)
  })
  it('a version-2 file whose stored source file was altered is refused whole', () => {
    const out = prepareArchive(s1, AMETA, {})
    const o = JSON.parse(out.text)
    o.payload.imports[0].sourceText = o.payload.imports[0].sourceText.replace('6004', '6005')
    expect(parseArchive(JSON.stringify(o)).error).toMatch(/source file does not match its import id|checksum/)
    // re-signed (a deliberate editor recomputes the checksums): the file's own hash still catches it
    o.manifest.payloadSha256 = sha256Hex(canonical(o.payload))
    o.manifest.identitySha256 = identityDigest(o.archiveId, o.revision, o.savedAt, o.manifest.payloadSha256)
    expect(parseArchive(JSON.stringify(o)).error).toMatch(/source file does not match its import id/)
  })
  it('a version-1 file may not smuggle a source file or a non-Tradovate report', () => {
    const out = prepareArchive(importText(emptyState(), SYNTHETIC_CSV).state, AMETA, {})
    const o = JSON.parse(out.text)
    o.payload.imports[0].variantId = 'ninjatrader-executions-v1'
    expect(parseArchive(JSON.stringify(o)).error).toMatch(/without its source file|checksum/)
  })
  it('the production build before V2.3 reads version 1 only, so it reports such a device copy as "saved by a newer version" (kept, not overwritten)', () => {
    const out = prepareArchive(s1, AMETA, {})
    const v3 = JSON.parse(out.text); v3.schemaVersion = 5 // what this build does with a version it does not know = what 35dc661 does with 2
    expect(checkRecord({ storeSchema: 1, localRevision: 1, archiveText: JSON.stringify(v3), archiveId: out.archive.archiveId, payloadSha256: out.archive.manifest.payloadSha256 }).kind).toBe('incompatible')
  })
})

describe('Journal and cockpit boundaries for another platform\'s trades', () => {
  it('NinjaTrader round trips stay in the Review but are never offered to the Journal (listed with the reason)', async () => {
    const { journalCandidates } = await import('../review/journalCandidates.js')
    const s = save(emptyState(), NT_E).state
    const lab = deriveLab(s)
    const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
    expect(j.candidates).toEqual([])
    expect(j.pending).toEqual([])
    expect(j.watch).toEqual([])
    expect(j.ineligible.map((x) => x.reason)).toEqual(['other-platform', 'other-platform', 'other-platform'])
  })
})

describe('Session Check counts for another platform\'s trades', () => {
  it('counted as trades of their day, but never as proven complete (no boundary confirmation is offered for them)', async () => {
    const { journalCandidates } = await import('../review/journalCandidates.js')
    const { labDayCounts } = await import('../review/dayCounts.js')
    const s = save(emptyState(), NT_E).state
    const lab = deriveLab(s)
    const day = labDayCounts(lab, journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports }), {})['2026-11-02']
    expect(day).toMatchObject({ trades: 3, unproven: 3, grossCents: 5500 })
  })
})
