// NinjaTrader Cloud Journal activation (2026-11-21): NinjaTrader Executions round trips -> 'ninjatrader-csv' Journal
// records, through the REAL app path (no test hook: canSave + NT_JOURNAL_SYNC_ENABLED as shipped). SYNTHETIC data only.
// Identity provenance from the saved history (review/ntJournalEvidence.js) into eligibility and into the stored record;
// repeated, overlapping, revised and re-numbered exports; reversals and partial exits; cross-source twins.
import { describe, it, expect } from 'vitest'
import { addImport, emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { ninjatraderExecutions } from '../import/adapters/ninjatraderExecutions.js'
import { planImport } from '../import/pipeline.js'
import { heldExecutions } from '../import/executionIdentity.js'
import { resolveHeld, replaceImport } from '../review/identityOps.js'
import { csvJournalDoc, planCsvSync, watchConflicts, withFlatChecks, writable } from './csvSync.js'
import { csvConfirmState } from './csvConfirmState.js'
import { csvFacts } from './csvConfirm.js'
import { SYNTHETIC_CSV, importText } from '../test/fixtures/review/fixtures.js'

const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const R = (action, qty, price, time, id, pos, { sym = 'MES 12-26', ex = null, acct = 'SimSynthetic1' } = {}) =>
  `${sym},${action},${qty},${price},${time},${id},${ex || (pos === '-' ? 'Exit' : 'Entry')},${pos},o${id},${ex || 'Entry'},$0.62,1,${acct},My NinjaTrader,`
const csv = (...rows) => [HEAD, ...rows].join('\n') + '\n'
const AL = 'Synthetic 50K'
const meta = (text, over = {}) => ({ importId: sha256Hex(text), fileName: over.fileName || 'nt.csv', accountLabel: AL, timeZone: 'America/New_York', ...over })
function save(state, text, over = {}) {
  const m = meta(text, over)
  const plan = planImport(state, ninjatraderExecutions, text, m)
  expect(plan.kind).toBe('ready')
  return addImport(state, plan.parsed, m).state
}
// scale-in + partial exits, a short, a reversal (long 1 -> Sell 2 -> short 1 -> flat)
const T1 = [
  R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'x1', '1 L'),
  R('Buy', 2, 6001, '11/2/2026 10:01:00 AM', 'x2', '3 L'),
  R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'x3', '2 L', { ex: 'Exit' }),
  R('Sell', 2, 6005, '11/2/2026 10:06:00 AM', 'x4', '-'),
]
const T2 = [R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'x5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'x6', '-')]
const T3 = [R('Buy', 1, 6000, '11/2/2026 1:00:00 PM', 'x7', '1 L'), R('Sell', 2, 6003, '11/2/2026 1:01:00 PM', 'x8', '1 S'), R('Buy', 1, 6001, '11/2/2026 1:02:00 PM', 'x9', '-')]
const T4 = [R('Buy', 1, 6020, '11/3/2026 10:00:00 AM', 'y1', '1 L'), R('Sell', 1, 6022, '11/3/2026 10:03:00 AM', 'y2', '-')]
const FILE1 = csv(...T1, ...T2, ...T3)

const jc = (s, h = 'h1') => journalCandidates(deriveLab(s), { historyId: h, lotImports: s.lotImports, imports: s.imports, state: s })
const offer = (j, entries = []) => planCsvSync(withFlatChecks(j, {}), entries)
const store = (cs, h = 'h1') => cs.map((c) => ({ id: c.syncId, ...csvJournalDoc(c, { historyId: h, appCommit: 'test' }) }))

describe('one export: eligible, explicit provenance, gross only', () => {
  const s = save(emptyState(), FILE1)
  const j = jc(s)
  it('every round trip (partial exits, a reversal pair) is offered as source-position complete', () => {
    const trips = deriveLab(s).trips
    expect(trips.length).toBe(4) // T1, T2, and the reversal makes two
    expect(j.candidates.length).toBe(4)
    expect(j.ineligible).toEqual([])
    const rev = j.candidates.filter((c) => c.reversalIn || c.reversalOut)
    expect(rev.length).toBe(2)
    for (const c of j.candidates) expect(writable(c)).toBe(true)
  })
  it('the record says: NinjaTrader Executions, fingerprint identity (one export), proven by the Position column, no fees', () => {
    for (const d of store(j.candidates)) {
      expect(d.source).toBe('ninjatrader-csv')
      expect(d.csvSource.platform).toBe('ninjatrader')
      expect(d.csvSource.report).toBe('ninjatrader-executions')
      expect(d.csvSource.identity.level).toBe('fingerprint')
      expect(d.csvSource.completeness).toMatchObject({ basis: 'source-position', verifiedBy: 'source', brokerVerified: false })
      expect(d.csvSource.provenBy.importId).toBe(sha256Hex(FILE1))
      expect(d.csvSource.feesInRecord).toBe(false)
      expect(d.roundTrip.commission).toBeNull()
      expect(d.outcome.pnl).toBeNull() // gross is never presented as net
      expect(d.accountLabel).toBe(AL) // the destination label …
      expect(d.csvSource.sourceAccount).toEqual({ statedInExport: true, storedInRecord: false }) // … the file's own Account kept apart
      expect(JSON.stringify(d)).not.toMatch(/SimSynthetic1|tic1/) // nothing of the file's account reaches the cloud record
      expect(d.importedTripKey.split('|').slice(-2)).toEqual([d.importedFillIds[0], d.importedFillIds[d.importedFillIds.length - 1]])
      expect(csvConfirmState(d)).toBe('unconfirmed')
      expect(csvFacts(d).error).toBeUndefined()
    }
  })
  it('a Tradovate history keeps its exact record shape (no NinjaTrader fields)', () => {
    const st = importText(emptyState(), SYNTHETIC_CSV).state
    const jt = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports, imports: st.imports, state: st })
    for (const c of [...jt.candidates, ...jt.pending]) {
      const d = csvJournalDoc(c, {})
      expect(d.source).toBe('tradovate-csv')
      for (const k of ['platform', 'report', 'identity', 'provenBy', 'sourceAccount', 'feesInRecord', 'timeZone']) expect(k in d.csvSource).toBe(false)
    }
  })
})

describe('repeated and overlapping exports', () => {
  const s1 = save(emptyState(), FILE1)
  const stored = store(jc(s1).candidates)
  it('the same file again: nothing new, every trade already recorded', () => {
    const p = offer(jc(s1), stored)
    expect(p.new).toEqual([])
    expect(p.recorded.length).toBe(4)
  })
  it('a second export of the same day + one new trade: old trades recorded (identity now native-id), the new one new', () => {
    const FILE2 = csv(...T1, ...T2, ...T3, ...T4)
    const s2 = save(s1, FILE2, { fileName: 'nt-2.csv' })
    const j2 = jc(s2)
    const p = offer(j2, stored)
    expect(p.recorded.length).toBe(4)
    expect(p.new.length).toBe(1)
    expect(p.new[0].identity.level).toBe('fingerprint') // seen in one export so far
    expect(p.recorded.every(({ c }) => c.identity.level === 'native-id')).toBe(true) // seen in 2 exports now
    expect(p.conflicts).toEqual([])
  })
  it('a second tab / retry writing the same batch: same deterministic ids (create-if-absent finds them)', () => {
    const a = jc(s1).candidates.map((c) => c.syncId), b = jc(save(emptyState(), FILE1)).candidates.map((c) => c.syncId)
    expect(a).toEqual(b)
  })
})

describe('identity changes are never silent', () => {
  const s1 = save(emptyState(), FILE1)
  const stored = store(jc(s1).candidates)
  it('re-numbered IDs: held in the Lab, nothing duplicated; "same execution" keeps the saved trade (now manual identity)', () => {
    const renum = csv(...T1, ...T2.map((r) => r.replace(',x5,', ',z5,').replace(',ox5,', ',oz5,').replace(',x6,', ',z6,').replace(',ox6,', ',oz6,')), ...T3)
    const s2 = save(s1, renum, { fileName: 'nt-renum.csv' })
    const held = heldExecutions(s2)
    expect(held.map((h) => h.segment.status)).toEqual(['id-changed'])
    const j2 = jc(s2)
    let p = offer(j2, stored)
    expect(p.new).toEqual([]) // never a second record for the re-numbered trade
    expect(p.recorded.length).toBe(3) // while the hold is open, the saved trade it may refer to is disputed …
    expect(watchConflicts(j2, stored).map((x) => x.reason)).toEqual(['identity-disputed']) // … and its stored record flagged
    const r = resolveHeld(s2, sha256Hex(renum), held[0].segment.key, 'same', '2026-11-21T00:00:00Z')
    expect(r.error).toBeUndefined()
    p = offer(jc(r.state), stored)
    expect(p.new).toEqual([])
    expect(p.recorded.length).toBe(4) // answered: recorded again
    const t2 = p.recorded.find(({ c }) => c.direction === 'short')
    expect(t2.c.identity.level).toBe('manual')
    expect(t2.c.identity.fills.manual).toBeGreaterThan(0)
  })
  it('financial review B1: a re-numbered export through "Replace report", or in a fresh history, is held as a possible duplicate', () => {
    const renumAll = FILE1.replace(/,(o?)x(\d),/g, ',$1r$2,')
    expect(renumAll).not.toContain(',x1,')
    // (a) replace the saved report with the re-numbered export: the old fills are gone, so the new ones read as new
    const imp = s1.imports[0]
    const m = meta(renumAll, { fileName: 'nt-renum-all.csv' })
    const rep = replaceImport(s1, imp.importId, planImport(s1, ninjatraderExecutions, renumAll, m).parsed, m, '2026-11-21T00:00:00Z')
    expect(rep.error).toBeUndefined()
    const pa = offer(jc(rep.state), stored)
    expect(pa.new).toEqual([])
    expect(pa.conflicts.map((x) => x.reason)).toEqual(Array(4).fill('possible-renumbered-duplicate'))
    // (b) a fresh history (another device or evaluation), same label
    const pb = offer(jc(save(emptyState(), renumAll, { fileName: 'nt-renum-all.csv' })), stored)
    expect(pb.new).toEqual([])
    expect(pb.conflicts.every((x) => x.reason === 'possible-renumbered-duplicate')).toBe(true)
    // (c) the same trades under ANOTHER label: offered (copy trading shares fills), with the other label named
    const st = emptyState(); const mo = { ...meta(renumAll), accountLabel: 'Copy account' }
    const pc = offer(jc(addImport(st, planImport(st, ninjatraderExecutions, renumAll, mo).parsed, mo).state), stored)
    expect(pc.new.length).toBe(4)
    expect(Object.keys(pc.otherLabel).length).toBe(4)
  })
  it('financial re-check M1: the same trade an exact hour later in the SAME zone is a different trade (offered); read in another zone it is held', () => {
    const A = csv(R('Buy', 1, 6000, '11/6/2026 10:00:00 AM', 'h1', '1 L'), R('Sell', 1, 6004, '11/6/2026 10:05:00 AM', 'h2', '-'))
    const B = csv(R('Buy', 1, 6000, '11/6/2026 11:00:00 AM', 'k7', '1 L'), R('Sell', 1, 6004, '11/6/2026 11:05:00 AM', 'k8', '-'))
    const stA = store(jc(save(emptyState(), A)).candidates)
    expect(stA[0].csvSource.timeZone).toBe('America/New_York')
    expect(offer(jc(save(emptyState(), B)), stA).new.length).toBe(1) // same zone, an hour later: a different trade
    // A's own executions re-numbered and read in another zone (an hour apart on the clock) -> possibly the same trade
    const Ar = A.replace(/,(o?)h(\d),/g, ',$1q$2,')
    const sb = save(emptyState(), Ar, { timeZone: 'America/Chicago' })
    expect(offer(jc(sb), stA).conflicts.map((x) => x.reason)).toEqual(['possible-renumbered-duplicate'])
  })
  it('financial review H1: a held span whose Position column contradicts a saved trade (open choice) disputes it', () => {
    const F1 = csv(R('Buy', 1, 6000, '11/5/2026 10:00:00 AM', 'a1', '1 L'), R('Sell', 1, 6004, '11/5/2026 10:05:00 AM', 'a2', '-'))
    const F2 = csv(R('Buy', 1, 6000, '11/5/2026 10:00:00 AM', 'b1', '1 L'), R('Buy', 1, 6001, '11/5/2026 10:02:00 AM', 'n1', '2 L'), R('Sell', 1, 6004, '11/5/2026 10:05:00 AM', 'b2', '1 L'), R('Sell', 1, 6006, '11/5/2026 10:06:00 AM', 'n2', '-'))
    const sa = save(emptyState(), F1)
    const sb = save(sa, F2, { fileName: 'nt-contradicts.csv' })
    expect(heldExecutions(sb).length).toBe(1)
    const j = jc(sb)
    expect(j.candidates).toEqual([])
    expect(j.ineligible.map((x) => [x.reason, x.disputedBy])).toEqual([['identity-conflict', 'nt-contradicts.csv']])
  })
  it('"different execution" for a same-second twin: the history now reads a larger position than either export’s Position column — never offered, the stored trade flagged as overlapping', () => {
    // a genuinely new short with the same second, price and size as T2 but other ids, in a file without T2
    const twin = csv(...T1, R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'w5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'w6', '-'), ...T3)
    const s2 = save(s1, twin, { fileName: 'nt-twin.csv' })
    const held = heldExecutions(s2)
    expect(held[0].segment.choices).toContain('different')
    const r = resolveHeld(s2, sha256Hex(twin), held[0].segment.key, 'different', '2026-11-21T00:00:00Z')
    expect(r.error).toBeUndefined()
    const j = jc(r.state)
    expect(offer(j, stored).new).toEqual([])
    const merged = j.ineligible.find((x) => x.direction === 'short')
    expect(merged.reason).toBe('not-position-proven')
    expect(merged.qty).toBe(2)
    expect(watchConflicts(j, stored).map((x) => x.reason)).toEqual(['overlap'])
  })
  it('a revised export (same execution ID, another price) disputes the saved trade: not offered, stored record flagged', () => {
    const revised = csv(...T1, R('Sell', 1, 6011, '11/2/2026 11:00:00 AM', 'x5', '1 S'), T2[1], ...T3)
    const fresh = save(emptyState(), FILE1)
    const s2 = save(fresh, revised, { fileName: 'nt-rev.csv' })
    expect(heldExecutions(s2).map((h) => h.segment.status)).toEqual(['conflict'])
    const j2 = jc(s2)
    const bad = j2.ineligible.filter((x) => x.reason === 'identity-conflict')
    expect(bad.length).toBe(1)
    expect(bad[0].disputedBy).toBe('nt-rev.csv')
    // before anything was stored: the disputed trade is simply not offered; the other three are
    expect(offer(j2, []).new.length).toBe(3)
    // after it was stored: the plan does not offer it again, and the stored record is listed as a conflict
    const w = watchConflicts(j2, stored)
    expect(w.map((x) => x.reason)).toEqual(['identity-disputed'])
  })
  it('a "partial" export (saved fills mixed with fills the history lacks) disputes the saved trade: not offered', () => {
    // T2's saved opening fill, closed by an exit the history does not have (a file without T2's own exit)
    const partial = csv(...T1, T2[0], R('Buy', 1, 6007, '11/2/2026 11:01:00 AM', 'p6', '-'), ...T3)
    const s2 = save(save(emptyState(), FILE1), partial, { fileName: 'nt-partial.csv' })
    expect(heldExecutions(s2).map((h) => h.segment.status)).toEqual(['partial'])
    const j2 = jc(s2)
    expect(j2.ineligible.filter((x) => x.reason === 'identity-conflict').map((x) => x.disputedBy)).toEqual(['nt-partial.csv'])
    expect(offer(j2, []).new.length).toBe(3)
    expect(watchConflicts(j2, stored).map((x) => x.reason)).toEqual(['identity-disputed'])
  })
  it('identical fills under different ids in one file stay separate executions (never merged)', () => {
    const two = csv(R('Buy', 1, 6000, '11/4/2026 10:00:00 AM', 'k1', '1 L'), R('Buy', 1, 6000, '11/4/2026 10:00:00 AM', 'k2', '2 L'), R('Sell', 2, 6002, '11/4/2026 10:04:00 AM', 'k3', '-'))
    const s = save(emptyState(), two)
    const c = jc(s).candidates
    expect(c.length).toBe(1)
    expect(c[0].qty).toBe(2)
    expect(c[0].fillIds.length).toBe(3)
  })
  it('ambiguous multiplicity (2 saved twins, 1 new id) is held and nothing is offered twice', () => {
    const two = csv(R('Buy', 1, 6000, '11/4/2026 10:00:00 AM', 'k1', '1 L'), R('Buy', 1, 6000, '11/4/2026 10:00:00 AM', 'k2', '2 L'), R('Sell', 2, 6002, '11/4/2026 10:04:00 AM', 'k3', '-'))
    const s1b = save(emptyState(), two)
    const st = store(jc(s1b).candidates)
    const amb = csv(R('Buy', 2, 6000, '11/4/2026 10:00:00 AM', 'k9', '2 L'), R('Sell', 2, 6002, '11/4/2026 10:04:00 AM', 'k3', '-'))
    const s2 = save(s1b, amb, { fileName: 'nt-amb.csv' })
    expect(heldExecutions(s2).length).toBe(1)
    const p = offer(jc(s2), st)
    expect(p.new).toEqual([])
  })
})

describe('accounts, evaluations and other platforms stay apart', () => {
  it('another account label: another destination, other ids (no cross-label merge)', () => {
    const a = jc(save(emptyState(), FILE1)).candidates.map((c) => c.syncId)
    const s = emptyState()
    const m = { ...meta(FILE1), accountLabel: 'Other eval' }
    const b = jc(addImport(s, planImport(s, ninjatraderExecutions, FILE1, m).parsed, m).state).candidates.map((c) => c.syncId)
    expect(a.some((x) => b.includes(x))).toBe(false)
  })
  it('the same trade already stored from Tradovate (same label) is a cross-source conflict, never written twice', () => {
    const c = jc(save(emptyState(), FILE1)).candidates[0]
    const tv = { id: 'csv-tv', source: 'tradovate-csv', accountLabel: c.accountLabel, instrument: 'MESZ6', direction: c.direction, importedFillIds: ['901', '902'], ts: new Date(c.exitMs).toISOString(), roundTrip: { qty: c.qty, entryAvg: c.entryAvg, exitAvg: c.exitAvg, entryTs: new Date(c.entryMs).toISOString(), exitTs: new Date(c.exitMs).toISOString() } }
    expect(planCsvSync([c], [tv]).conflicts.map((x) => x.reason)).toEqual(['cross-source-duplicate'])
  })
  it('Tradovate and NinjaTrader twins in ONE plan: neither is offered', () => {
    const c = jc(save(emptyState(), FILE1)).candidates[0]
    const tv = { ...c, platform: undefined, syncId: 'csv-other', symbol: 'MESZ6', fillIds: ['901', '902'] }
    delete tv.platform
    const p = planCsvSync([c, tv], [])
    expect(p.new).toEqual([])
    expect(p.conflicts.map((x) => x.reason)).toEqual(['cross-source-in-plan', 'cross-source-in-plan'])
  })
  it('a stored NinjaTrader record is matched only as NinjaTrader (another label = mismatch, never relabelled)', () => {
    const j = jc(save(emptyState(), FILE1))
    const [rec] = store(j.candidates.slice(0, 1))
    expect(planCsvSync(j.candidates.slice(0, 1), [{ ...rec, accountLabel: 'Else' }]).conflicts[0].reason).toBe('mismatch')
    expect(() => csvJournalDoc({ ...j.candidates[0], platform: 'topstepx' }, {})).toThrow(/no Journal record kind/)
  })
})
