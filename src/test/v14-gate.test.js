// V1.4 FINAL RELEASE GATE (review ruling 2026-11-01), data level. Owner decision: flat-check answers persist on this device,
// scoped to the signed-in user, account, contract, the exact source files, the export coverage and the confirmed boundary;
// any change of that evidence asks again. They stay OWNER-CONFIRMED, never broker-verified.
//   requirement 3: no saved answer reaches another account, contract, file or export range
//   requirement 5: a partial export never becomes broker-verified because its boundaries were confirmed
//   requirement 6: repeated import, reload (store round trip), changed contents, backup/restore, account switching
import { describe, it, expect } from 'vitest'
import { parsePerformanceCsv } from '../review/performance.js'
import { emptyState, addImport } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { executionSnapshot, BOUNDARY, ownerFlatId } from '../review/executionSnapshot.js'
import { prepareArchive, parseArchive } from '../review/archive.js'
import { withFlatChecks } from '../journal/csvSync.js'
import { flatKey, readFlat, flatRecord } from '../journal/flatStore.js'
import { labStorageScope } from '../review/storageScope.js'
import { buildCsv } from './fixtures/v12Synthetic.js'
import { KNOWN_CASE_CSV, knownCaseTrips } from './fixtures/v14Synthetic.js'

const AT = Date.parse('2026-04-23T21:00:00Z')
function stateOf(files) {
  let s = emptyState()
  for (const f of files) {
    const meta = { importId: sha256Hex(f.csv), fileName: f.name || 'known.csv', accountLabel: f.label || 'Sim Eval 1', timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(f.csv, meta), meta).state
  }
  return s
}
const jc = (s) => journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
// every fact each check group needs, ticked; then through the device store (what a reload reads back)
const answerAll = (j, only = ['coverage', 'start', 'end']) => readFlat(flatRecord(Object.fromEntries(j.checks.map((g) => [g.key, {
  ...(only.includes('coverage') ? { coverage: true, coverageAtMs: AT } : {}),
  ...(g.needsStart && only.includes('start') ? { start: true, startAtMs: AT } : {}),
  ...(g.needsEnd && only.includes('end') ? { end: true, endAtMs: AT } : {}),
}]))))
const owner = (j, flat) => withFlatChecks(j, flat).filter((c) => c.completeness && c.completeness.basis === 'owner-flat-check')
const KNOWN = { csv: KNOWN_CASE_CSV }
const base = stateOf([KNOWN])
const baseJ = jc(base)
const saved = answerAll(baseJ) // the owner's answers for the known case, as stored on the device

describe('the owner decision holds on the known case', () => {
  it('33 trips need the flat check; the stored answers prove exactly those 33 — owner-confirmed, never broker-verified', () => {
    expect(baseJ.pending).toHaveLength(33)
    const o = owner(baseJ, saved)
    expect(o).toHaveLength(33)
    for (const c of o) expect(c.completeness).toMatchObject({ basis: 'owner-flat-check', verifiedBy: 'owner', brokerVerified: false })
  })
  it('the check key names the account label, contract, covered period and every file fingerprint', () => {
    const [g] = baseJ.checks
    const parts = g.key.split('|')
    expect(parts[0]).toBe('flat-v1')
    expect(parts[1]).toBe('Sim Eval 1')
    expect(parts[2]).toBe('ESM6')
    expect(Number(parts[3])).toBeLessThan(Number(parts[4])) // first and last close of the export
    expect(parts[5]).toBe(sha256Hex(KNOWN_CASE_CSV))
  })
})

describe('requirement 3 — a saved answer never reaches other evidence', () => {
  it('another account label (same file): asked again', () => {
    const j = jc(stateOf([{ ...KNOWN, label: 'Sim Eval 2' }]))
    expect(j.pending).toHaveLength(33)
    expect(owner(j, saved)).toHaveLength(0)
  })
  it('another contract (same trades as ESU6): asked again', () => {
    const j = jc(stateOf([{ csv: buildCsv(knownCaseTrips(), { firstId: 900000400000, symbol: 'ESU6' }) }]))
    expect(j.reconciled).toBe(true)
    expect(j.pending).toHaveLength(33)
    expect(owner(j, saved)).toHaveLength(0)
  })
  it('changed file contents — even one byte (a trailing line break) — asked again', () => {
    const j = jc(stateOf([{ csv: KNOWN_CASE_CSV + '\n' }]))
    expect(j.pending).toHaveLength(33)
    expect(owner(j, saved)).toHaveLength(0)
  })
  // the next two change the file bytes too: the file fingerprint already tells them apart; the period is checked as well
  it('other fills (another export of the same days): asked again', () => {
    const j = jc(stateOf([{ csv: buildCsv(knownCaseTrips(), { firstId: 900000700000 }) }]))
    expect(owner(j, saved)).toHaveLength(0)
  })
  it('a changed export range (a later export that also covers a new day): another period and fingerprint, asked again', () => {
    const wider = buildCsv([...knownCaseTrips(), { ...knownCaseTrips()[0], day: '2026-04-23' }], { firstId: 900000400000 })
    for (const files of [[KNOWN, { csv: wider, name: 'wider.csv' }], [{ csv: wider, name: 'wider.csv' }]]) {
      const j = jc(stateOf(files))
      expect(j.checks.length).toBeGreaterThan(0)
      for (const g of j.checks) expect(Object.keys(saved)).not.toContain(g.key)
      expect(owner(j, saved)).toHaveLength(0)
    }
    const [g] = jc(stateOf([KNOWN, { csv: wider, name: 'wider.csv' }])).checks
    expect(g.key.split('|')[4]).not.toBe(baseJ.checks[0].key.split('|')[4]) // the period's last close moved
  })
  it('a stale answered-trips set (an answer for the OLD check key) never makes a trip owner-confirmed in Insights', () => {
    const lab = deriveLab(base)
    const stale = new Set(baseJ.pending.map((c) => ownerFlatId(c.tripKey, 'flat-v1|Sim Eval 1|ESM6|1|2|another-file')))
    const a = executionSnapshot(lab, base, baseJ, { ownerFlat: stale }).accounts[0]
    expect(a.coverage.boundary.owner).toBe(0)
    expect(a.coverage.counted).toBe(20)
    const bare = new Set(baseJ.pending.map((c) => c.tripKey)) // trip keys alone (the old bridge shape) count for nothing
    expect(executionSnapshot(lab, base, baseJ, { ownerFlat: bare }).accounts[0].coverage.counted).toBe(20)
  })
  it('the answered-trip id has a fixed length, however long the check key (many exports) or the trip', () => {
    const long = 'flat-v1|Sim Eval 1|ESM6|1|2|' + Array(200).fill('f'.repeat(64)).join('+')
    expect(ownerFlatId('Sim Eval 1|ESM6|1|2', long)).toMatch(/^of-[0-9a-f]{64}$/)
    expect(ownerFlatId('a', 'b')).not.toBe(ownerFlatId('a', 'c'))
    expect(ownerFlatId('a', null)).toBe(null)
  })
  it('the confirmed boundary: an answer without "no carried-in position" never proves a trip that needs it', () => {
    const partial = answerAll(baseJ, ['coverage', 'end'])
    const o = owner(baseJ, partial)
    expect(o.length).toBeLessThan(33)
    for (const c of o) expect(c.check.needsStart).toBe(false)
    expect(owner(baseJ, answerAll(baseJ, ['start', 'end']))).toHaveLength(0) // export coverage is always required
  })
  it('another signed-in user: another device key, which never names the uid', () => {
    const k1 = flatKey(labStorageScope('u1')), k2 = flatKey(labStorageScope('u2'))
    expect(k1).not.toBe(k2)
    for (const k of [k1, k2]) expect(k).toMatch(/^tc-flat-checks-u-[0-9a-f]{32}$/)
    expect(flatKey(labStorageScope(''))).toBe(null) // signed out: no key, nothing stored
  })
})

describe('requirement 5 — confirmed boundaries never make an export broker-verified', () => {
  it('the snapshot after the flat check: every trip counted, statuses owner/proven only, nothing claims broker verification', () => {
    const lab = deriveLab(base)
    const ownerFlat = new Set(owner(baseJ, saved).map((c) => ownerFlatId(c.tripKey, c.check.key)))
    const snap = executionSnapshot(lab, base, baseJ, { ownerFlat })
    const a = snap.accounts[0]
    expect(a.coverage).toMatchObject({ trips: 53, counted: 53, labSettled: 53 })
    expect(a.coverage.boundary).toMatchObject({ proven: 20, owner: 33, check: 0 })
    expect(a.selfAttributed).toBe(true)
    for (const t of a.list) expect([...BOUNDARY, 'owner']).toContain(t.status)
    expect(JSON.stringify(snap)).not.toMatch(/brokerVerified"\s*:\s*true|"broker-verified"|"verifiedBy"\s*:\s*"broker"/)
  })
  it('the Journal record of an owner-confirmed trip says so (basis, who, when — never the broker)', () => {
    const [c] = owner(baseJ, saved)
    expect(c.completeness.exportCoverageConfirmedAt).toBe(new Date(AT).toISOString())
    expect(c.completeness.brokerVerified).toBe(false)
  })
})

describe('requirement 4 — Lab versus Insights counts', () => {
  it('before the flat check: the Lab counts 53, Insights 20; the 33 in the gap are all "check"', () => {
    const a = executionSnapshot(deriveLab(base), base, baseJ).accounts[0]
    expect(a.coverage).toMatchObject({ labSettled: 53, counted: 20 })
    const b = a.coverage.boundary
    expect(a.coverage.labSettled - a.coverage.counted).toBe(b.check + b.edge + b.ineligible)
    expect(b.check).toBe(33)
  })
})

describe('requirement 6 — repeated import, backup / restore', () => {
  it('importing the same file again changes nothing: same trips, same check keys, answers still apply', () => {
    const meta = { importId: sha256Hex(KNOWN_CASE_CSV), fileName: 'known (1).csv', accountLabel: 'Sim Eval 1', timeZone: 'America/New_York' }
    const r = addImport(base, parsePerformanceCsv(KNOWN_CASE_CSV, meta), meta)
    expect(r.notice.message).toMatch(/already imported/)
    const j = jc(r.state)
    expect(j.checks.map((g) => g.key)).toEqual(baseJ.checks.map((g) => g.key))
    expect(owner(j, saved)).toHaveLength(33)
  })
  it('a history archive restored: the same files (same fingerprints) — the stored answers reattach on this device', () => {
    const META = { archiveId: 'th-' + '0'.repeat(32), revision: 1, savedAt: '2026-04-23T21:00:00.000Z', commit: 'test' }
    const { text, error } = prepareArchive(base, META, {})
    expect(error).toBeUndefined()
    const p = parseArchive(text)
    expect(p.error).toBeUndefined()
    const j = jc(p.restored.state)
    expect(j.checks.map((g) => g.key)).toEqual(baseJ.checks.map((g) => g.key))
    expect(owner(j, saved)).toHaveLength(33)
    // a fresh device has no answers: asked again (the archive holds no flat-check answer)
    expect(owner(j, readFlat(null))).toHaveLength(0)
    expect(text).not.toMatch(/flat-v1\|/)
  })
})
