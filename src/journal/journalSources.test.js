// UNIVERSAL FUTURES Slice 2 — the Journal path for a second CSV source, GATED. In production the NinjaTrader Executions
// adapter is preview-only, so nothing changes; with the gate opened IN THIS TEST ONLY, its round trips become
// 'ninjatrader-csv' Journal records with namespaced fill ids. SYNTHETIC data in the authentic format.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { addImport, emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { ninjatraderExecutions } from '../import/adapters/ninjatraderExecutions.js'
import { planImport } from '../import/pipeline.js'
import { csvJournalDoc, planCsvSync, crossSourceTwins } from './csvSync.js'
import { isCsvSource, csvConfirmState } from './csvConfirmState.js'
import { isCsvRecord } from './calibration.js'
import { csvFacts } from './csvConfirm.js'
import { CSV_SOURCES, csvSourceForPlatform, isCsvSourceValue } from './csvSources.js'
import { SYNTHETIC_CSV, importText } from '../test/fixtures/review/fixtures.js'

const gate = vi.hoisted(() => ({ open: false }))
vi.mock('../import/registry.js', async (orig) => {
  const m = await orig()
  return { ...m, canSave: (a) => Boolean(a) && (a.status === 'validated' || (gate.open && a.id === 'ninjatrader-executions-v1')) }
})
const NT_E = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-executions.synthetic.csv'), 'utf8').replace(/\r\n?/g, '\n')
const ntState = () => {
  const m = { importId: sha256Hex(NT_E), fileName: 'nt.csv', accountLabel: 'Synthetic 50K', timeZone: 'America/New_York' }
  gate.open = true
  const plan = planImport(emptyState(), ninjatraderExecutions, NT_E, m, { saveAllowed: () => true })
  expect(plan.kind).toBe('ready')
  return addImport(emptyState(), plan.parsed, m).state
}
const all = (j) => [...j.candidates, ...j.pending]
// the NinjaTrader Journal switch (csvSources.js NT_JOURNAL_SYNC_ENABLED) is OFF in the app; these tests exercise the prepared
// path through journalCandidates' test hook (meta.journalPlatforms), never by turning the switch on
const JOURNAL_ON = ['ninjatrader']
beforeEach(() => { gate.open = false })
afterEach(() => { gate.open = false })

describe('the CSV source list', () => {
  it('two kinds; a platform maps to one kind or none', () => {
    expect(CSV_SOURCES).toEqual(['tradovate-csv', 'ninjatrader-csv'])
    expect(csvSourceForPlatform(null)).toBe('tradovate-csv')
    expect(csvSourceForPlatform(undefined)).toBe('tradovate-csv')
    expect(csvSourceForPlatform('ninjatrader')).toBe('ninjatrader-csv')
    expect(csvSourceForPlatform('topstepx')).toBeNull() // no execution ids: no Journal kind
    expect(csvSourceForPlatform('__proto__')).toBeNull()
    expect(isCsvSourceValue('tradovate-roundtrip')).toBe(false)
  })
  it('both kinds read as CSV records (confirmation state, calibration)', () => {
    for (const source of CSV_SOURCES) { expect(isCsvSource({ source })).toBe(true); expect(isCsvRecord({ source })).toBe(true) }
    expect(isCsvSource({ source: 'manual-entry' })).toBe(false)
  })
})

describe('production gate closed: nothing changes', () => {
  it('an adapter that is not saveable is NOT offered to the Journal (reason other-platform)', () => {
    const s = ntState()
    gate.open = false // canSave false for the adapter (test hook)
    const j = journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, state: s })
    expect(all(j)).toEqual([])
    expect(j.ineligible.length).toBeGreaterThan(0)
    expect(j.ineligible.every((x) => x.reason === 'other-platform' || x.reason === 'export-edge' || x.reason === 'reconciliation-failed')).toBe(true)
    expect(j.ineligible.some((x) => x.reason === 'other-platform' && x.platform === 'ninjatrader')).toBe(true)
  })
  it('Tradovate candidates keep their exact shape (no platform key) and source', () => {
    const st = importText(emptyState(), SYNTHETIC_CSV).state
    const j = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports })
    expect(all(j).length).toBeGreaterThan(0)
    for (const c of all(j)) { expect('platform' in c).toBe(false); const d = csvJournalDoc(c, { historyId: 'h1' }); expect(d.source).toBe('tradovate-csv'); expect('platform' in d.csvSource).toBe(false) }
  })
})

describe('NinjaTrader Journal sync is ON (activation 2026-11-21): offered through the app path, no test hook', () => {
  it('the switch is on, and saved round trips are offered with position-column completeness and identity', async () => {
    const { NT_JOURNAL_SYNC_ENABLED, journalSyncEnabledFor } = await import('./csvSources.js')
    expect(NT_JOURNAL_SYNC_ENABLED).toBe(true)
    expect(journalSyncEnabledFor('ninjatrader')).toBe(true)
    expect(journalSyncEnabledFor('topstepx')).toBe(false)
    const s = ntState()
    gate.open = true
    const j = journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, state: s })
    expect(j.candidates.length).toBeGreaterThan(0)
    expect(j.pending).toEqual([]) // never through the Performance CSV flat check
    for (const c of j.candidates) {
      expect(c.completeness).toMatchObject({ basis: 'source-position', brokerVerified: false })
      expect(c.identity.level).toBe('fingerprint') // one export so far
      expect(c.sourceAccount.tail.length).toBeGreaterThan(0)
    }
  })
  it('without the saved history (no proof) nothing NinjaTrader is offered', () => {
    const s = ntState()
    const j = journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports })
    expect(j.candidates.filter((c) => c.platform)).toEqual([])
    expect(j.ineligible.some((x) => x.reason === 'not-position-proven')).toBe(true)
  })
})

describe('gate opened (test only): NinjaTrader Executions -> ninjatrader-csv Journal records', () => {
  it('offered with the platform; the record is ninjatrader-csv with namespaced ids and the platform in provenance', () => {
    const s = ntState()
    const j = journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, state: s, journalPlatforms: JOURNAL_ON })
    const cs = all(j)
    expect(cs.length).toBeGreaterThan(0)
    for (const c of cs) {
      expect(c.platform).toBe('ninjatrader')
      const d = csvJournalDoc(c, { historyId: 'h1' })
      expect(d.source).toBe('ninjatrader-csv')
      expect(d.csvSource.platform).toBe('ninjatrader')
      expect(d.importedFillIds.every((id) => id.startsWith('ninjatrader:'))).toBe(true)
      expect(csvConfirmState({ id: c.syncId, ...d })).toBe('unconfirmed')
      expect(csvFacts({ id: c.syncId, ...d }).error).toBeUndefined()
    }
  })
  it('a written NinjaTrader record is "recorded" on the next plan (never written twice); the same fills under another label conflict', () => {
    const s = ntState()
    const c = journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, state: s, journalPlatforms: JOURNAL_ON }).candidates[0] || all(journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, state: s, journalPlatforms: JOURNAL_ON }))[0]
    const stored = { id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }) }
    expect(planCsvSync([c], [stored]).recorded).toHaveLength(1)
    const other = { ...stored, accountLabel: 'Another label' }
    expect(planCsvSync([c], [other]).conflicts.map((x) => x.reason)).toContain('mismatch')
  })
  it('a platform with no Journal kind is refused at the record, never written as Tradovate', () => {
    expect(() => csvJournalDoc({ platform: 'topstepx', fillIds: [], exitMs: 0, entryMs: 0 }, {})).toThrow(/no Journal record kind/)
  })
})

describe('review M1: the same trade from the other platform is held, never written twice', () => {
  const ntCandidate = () => { const s = ntState(); return all(journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, state: s, journalPlatforms: JOURNAL_ON }))[0] }
  // the same trade as a stored Tradovate CSV record (Tradovate's own bare fill ids)
  const tvTwin = (c, over = {}) => ({ id: 'csv-tv', source: 'tradovate-csv', accountLabel: c.accountLabel, instrument: c.symbol, direction: c.direction, importedFillIds: ['901', '902'], ts: new Date(c.exitMs).toISOString(), roundTrip: { qty: c.qty, entryAvg: c.entryAvg, exitAvg: c.exitAvg, entryTs: new Date(c.entryMs).toISOString(), exitTs: new Date(c.exitMs).toISOString(), ...over } })
  it('same contract, direction, size, prices and times -> conflict cross-source-duplicate', () => {
    const c = ntCandidate(); const tv = tvTwin(c)
    const p = planCsvSync([c], [tv])
    expect(p.new).toEqual([])
    expect(p.conflicts.map((x) => x.reason)).toEqual(['cross-source-duplicate'])
  })
  it('the same trade read one time zone off (whole hours) is held too', () => {
    const c = ntCandidate(); const H = 3600000
    const tv = tvTwin(c, { entryTs: new Date(c.entryMs + H).toISOString(), exitTs: new Date(c.exitMs + H).toISOString() })
    expect(planCsvSync([c], [tv]).conflicts.map((x) => x.reason)).toEqual(['cross-source-duplicate'])
  })
  it('a different price, another account label, or the same source is NOT a cross-source twin', () => {
    const c = ntCandidate()
    expect(crossSourceTwins(c, [tvTwin(c, { exitAvg: c.exitAvg + 0.25 })])).toEqual([])
    expect(crossSourceTwins(c, [{ ...tvTwin(c), accountLabel: 'Another label' }])).toEqual([])
    expect(crossSourceTwins(c, [{ ...tvTwin(c), source: 'ninjatrader-csv' }])).toEqual([])
  })
  it('works the other way round: a Tradovate trip whose twin is a stored NinjaTrader record', () => {
    const st = importText(emptyState(), SYNTHETIC_CSV).state
    const c = all(journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports }))[0]
    const nt = { ...tvTwin(c), id: 'csv-nt', source: 'ninjatrader-csv', importedFillIds: ['ninjatrader:a1', 'ninjatrader:a2'] }
    expect(planCsvSync([c], [nt]).conflicts.map((x) => x.reason)).toEqual(['cross-source-duplicate'])
    expect(planCsvSync([c], []).new).toEqual([c]) // and with nothing stored it is offered as always
  })
})
