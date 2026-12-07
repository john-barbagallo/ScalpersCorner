// NinjaTrader Executions vs Tradovate Performance: the SAME invented activity (8 instruments, scale-in + partial exits,
// shorts, both sides of the 2026 DST change, a Sunday-evening open) must reach the Review, analytics, Patterns, Execution
// and the Journal identically — with the NinjaTrader save gate opened IN THIS TEST ONLY (production keeps it closed until a
// real export validates execution-id stability and the time zone). SYNTHETIC data only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { addImport, emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { prepareArchive, parseArchive, ARCHIVE_VERSION_EXECUTIONS } from '../review/archive.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { patternsFor } from '../review/patterns.js'
import { csvJournalDoc } from '../journal/csvSync.js'
import { recordKind } from '../journal/journalView.js'
import { isCsvRecord } from '../journal/calibration.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { tradovatePerformance } from './adapters/tradovatePerformance.js'
import { planImport } from './pipeline.js'
import { ntExecutionsCsv, tradovateCsv, expectedTotals, ROOTS } from '../test/fixtures/ntCrossSynthetic.js'
import { symbolRoot } from '../review/performance.js'
import { contractMonthOf } from '../instruments/registry.js'

const gate = vi.hoisted(() => ({ open: false }))
vi.mock('./registry.js', async (orig) => {
  const m = await orig()
  return { ...m, canSave: (a) => Boolean(a) && (a.status === 'validated' || (gate.open && a.id === 'ninjatrader-executions-v1')) }
})
beforeEach(() => { gate.open = true })
afterEach(() => { gate.open = false })

const NT = ntExecutionsCsv()
const TV = tradovateCsv()
const NY = 'America/New_York'
const meta = (text, accountLabel, fileName) => ({ importId: sha256Hex(text), fileName, accountLabel, timeZone: NY })
function load(state, adapter, text, accountLabel, fileName = 'f.csv') {
  const m = meta(text, accountLabel, fileName)
  const plan = planImport(state, adapter, text, m)
  return { plan, next: plan.kind === 'ready' ? addImport(state, plan.parsed, m) : null }
}
const ntOnly = () => load(emptyState(), ninjatraderExecutions, NT, 'NT 50K').next.state
const tvOnly = () => load(emptyState(), tradovatePerformance, TV, 'TV 50K').next.state
// what a trip IS, without where it came from (account label, platform, fill ids, row provenance). The contract is compared
// by root and contract month: NinjaTrader symbols keep a two-digit year (ESM26) by design — "ES 06-16" and "ES 06-26"
// must never share a key — while Tradovate writes one digit (ESM6); both name June 2026.
const contract = (t) => { const c = contractMonthOf(t.symbol, t.tradingDay); return c ? `${c.root} ${c.month} ${c.year}` : `?${t.symbol}` }
const shape = (t) => [contract(t), t.direction, t.qty, t.entryMs, t.exitMs, t.grossCents, t.tradingDay, t.tick, t.tickValueCents].join('|')

describe('one activity, two platforms: identical trades', () => {
  it('NinjaTrader parses every fill (no exclusion); the commissions it states (different per instrument) are recorded in total and per day, never applied', () => {
    const p = ninjatraderExecutions.parse(NT, meta(NT, 'NT 50K', 'nt.csv'))
    expect(p.ok).toBe(true)
    expect(p.excluded).toEqual([])
    const s = ntOnly()
    const { comm } = expectedTotals()
    const total = Object.values(comm).reduce((a, b) => a + b, 0)
    expect(s.imports[0].suppliedCommissionCents.total).toBe(total)
    expect(Object.values(s.imports[0].suppliedCommissionCents.byDay).reduce((a, b) => a + b, 0)).toBe(total)
    // the Review's gross is the trades' own: commissions are NOT subtracted
    const lab = deriveLab(s)
    expect(lab.trips.reduce((a, t) => a + t.grossCents, 0)).toBe(Object.values(expectedTotals().gross).reduce((a, b) => a + b, 0))
  })
  it('the same round trips, contract by contract: roots, directions, sizes, times and gross match Tradovate exactly', () => {
    const a = deriveLab(ntOnly()).trips.map(shape).sort()
    const b = deriveLab(tvOnly()).trips.map(shape).sort()
    expect(a.length).toBe(ROOTS.length * 4 + 1)
    expect(a).toEqual(b)
  })
  it('gross per instrument equals the independent figure (registry point values, never ES/MES assumptions)', () => {
    const { gross } = expectedTotals()
    for (const st of [ntOnly(), tvOnly()]) {
      const by = {}
      for (const t of deriveLab(st).trips) by[symbolRoot(t.symbol)] = (by[symbolRoot(t.symbol)] || 0) + t.grossCents
      expect(by).toEqual(gross)
    }
  })
  it('daylight saving: 9:35 AM EST is 14:35 UTC before the change, 10:15 AM EDT is 14:15 UTC after; the Sunday 18:05 open is the next trading day', () => {
    const trips = deriveLab(ntOnly()).trips
    const es = trips.filter((t) => symbolRoot(t.symbol) === 'ES').sort((x, y) => x.entryMs - y.entryMs)
    expect(new Date(es[0].entryMs).toISOString()).toBe('2026-03-06T14:35:00.000Z')
    const after = es.find((t) => t.tradingDay === '2026-03-09')
    expect(new Date(after.entryMs).toISOString().slice(11, 16)).toBe('14:15') // written 10:15 AM on the Monday: EDT, UTC-4
    const sunday = trips.find((t) => symbolRoot(t.symbol) === 'MCL' && new Date(t.entryMs).toISOString() === '2026-03-08T22:05:00.000Z')
    expect(sunday.tradingDay).toBe('2026-03-09')
  })
  it('analytics and Patterns read the two histories the same way', () => {
    const la = deriveLab(ntOnly()), lb = deriveLab(tvOnly())
    expect(la.recon.ok).toBe(true)
    expect(lb.recon.ok).toBe(true)
    const pa = patternsFor(la.trips, [], {}), pb = patternsFor(lb.trips, [], {})
    // trip keys name the account, symbol spelling and fill ids: replaced; every count and figure must match
    const strip = (p) => JSON.parse(JSON.stringify(p).replace(/"(NT|TV) 50K"/g, '"X"').replace(/"[^"]*\|[^"]*"/g, '"K"').replace(/"([A-Z0-9]+?[FGHJKMNQUVXZ])2?(\d)"/g, '"$1$2"'))
    expect(strip(pa)).toEqual(strip(pb))
  })
})

describe('repeated and overlapping NinjaTrader exports', () => {
  it('the identical file again adds nothing; an overlapping export adds only its new fills', () => {
    const s1 = ntOnly()
    const again = load(s1, ninjatraderExecutions, NT, 'NT 50K', 'again.csv').next
    expect(Object.keys(again.state.lots)).toEqual(Object.keys(s1.lots))
    // overlap: the first half of the file, then the whole file
    const lines = NT.trim().split('\n')
    const half = [lines[0], ...lines.slice(Math.floor(lines.length / 2))].join('\n') + '\n'
    const s2 = load(emptyState(), ninjatraderExecutions, half, 'NT 50K', 'half.csv').next.state
    const s3 = load(s2, ninjatraderExecutions, NT, 'NT 50K', 'full.csv').next.state
    expect(deriveLab(s3).trips.map(shape).sort()).toEqual(deriveLab(s1).trips.map(shape).sort())
  })
  it('the Tradovate export of the same trades into the same account is held as a cross-platform duplicate, never counted twice', () => {
    const r = load(ntOnly(), tradovatePerformance, TV, 'NT 50K', 'tv.csv')
    expect(r.plan.kind).toBe('held')
    expect(r.plan.decision.hold).toBe(true)
    expect(r.plan.decision.message).toMatch(/NinjaTrader/)
  })
  it('different accounts never mix: the same file under another label is a conflict, not a second copy', () => {
    // the identical file: recognised by its fingerprint, nothing added under the second label
    const r = load(ntOnly(), ninjatraderExecutions, NT, 'Other 50K', 'other.csv')
    expect(r.next.notice.message).toMatch(/already imported \(identical file\)/)
    expect(deriveLab(r.next.state).trips.filter((t) => t.accountLabel === 'Other 50K')).toHaveLength(0)
    // a re-export of the same executions (other bytes) under another label: a conflict, never a second copy
    const crlf = NT.split('\n').join('\r\n')
    const r2 = load(ntOnly(), ninjatraderExecutions, crlf, 'Other 50K', 'other2.csv')
    expect(r2.next.state.conflicts.length).toBeGreaterThan(0)
    expect(deriveLab(r2.next.state).trips.filter((t) => t.accountLabel === 'Other 50K')).toHaveLength(0)
  })
})

describe('backup and restore', () => {
  it('a NinjaTrader history restores to the same trades (version 2 archive, file kept verbatim)', () => {
    const s = ntOnly()
    const out = prepareArchive(s, { archiveId: 'th-' + 'e'.repeat(32), revision: 1, savedAt: '2026-03-10T00:00:00.000Z', commit: 'test' }, {})
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION_EXECUTIONS)
    const back = parseArchive(out.text)
    expect(back.error).toBeUndefined()
    expect(deriveLab(back.restored.state).trips.map(shape)).toEqual(deriveLab(s).trips.map(shape))
  })
})

describe('the Journal (cloud records) with the gate open', () => {
  it('every NinjaTrader round trip becomes a ninjatrader-csv record equal in kind and figures to its Tradovate twin', () => {
    const sa = ntOnly(), sb = tvOnly()
    const ja = journalCandidates(deriveLab(sa), { historyId: 'h1', lotImports: sa.lotImports, imports: sa.imports, state: sa })
    const jb = journalCandidates(deriveLab(sb), { historyId: 'h2', lotImports: sb.lotImports, imports: sb.imports, journalPlatforms: ['ninjatrader'] })
    const all = (j) => [...j.candidates, ...j.pending]
    // NinjaTrader: every round trip is proven flat-to-flat by the export's Position column (no export-edge / flat check),
    // so it offers at least every trade the Tradovate twin offers, and exactly its own round trips
    expect(ja.candidates.length).toBe(deriveLab(sa).trips.length)
    expect(ja.pending).toEqual([])
    expect(all(ja).length).toBeGreaterThanOrEqual(all(jb).length)
    expect(ja.ineligible.filter((x) => x.reason === 'other-platform')).toEqual([])
    const fig = (d) => JSON.stringify([symbolRoot(d.instrument) || d.instrument, d.roundTrip && d.roundTrip.direction, d.roundTrip && d.roundTrip.qty, d.roundTrip && d.roundTrip.grossPnl, d.roundTrip && d.roundTrip.entryTs, d.roundTrip && d.roundTrip.exitTs])
    const da = all(ja).map((c) => csvJournalDoc(c, { historyId: 'h1' }))
    const db = all(jb).map((c) => csvJournalDoc(c, { historyId: 'h2' }))
    for (const d of da) {
      expect(d.source).toBe('ninjatrader-csv')
      expect(recordKind(d)).toBe('csv')
      expect(isCsvRecord(d)).toBe(true)
      expect(d.importedFillIds.every((id) => id.startsWith('ninjatrader:'))).toBe(true)
    }
    for (const d of db) expect(d.source).toBe('tradovate-csv')
    const fa = new Set(da.map(fig))
    for (const f of db.map(fig)) expect(fa.has(f)).toBe(true)
  })
  it('with the adapter not saveable (test hook) a new file only previews, and saved NinjaTrader trips are not offered to the Journal (reason given)', () => {
    const saved = ntOnly() // a history saved while the gate was open in this test
    gate.open = false
    expect(load(emptyState(), ninjatraderExecutions, NT, 'NT 50K').plan.kind).toBe('preview')
    const j = journalCandidates(deriveLab(saved), { historyId: 'h1', lotImports: saved.lotImports, imports: saved.imports, state: saved })
    expect([...j.candidates, ...j.pending]).toEqual([])
    expect(j.ineligible.length).toBe(ROOTS.length * 4 + 1)
    expect(j.ineligible.every((x) => x.reason === 'other-platform')).toBe(true)
  })
})
