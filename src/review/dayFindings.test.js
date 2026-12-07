// V1.7 Daily review findings — reconciled against the engines they reuse, on SYNTHETIC histories (v17Synthetic.js).
// The giveback session reproduces the owner-reported SHAPE only (no real data): up +$875 at the best closed-trade point,
// finished −$500.00, three losing round trips after the best point.
import { describe, it, expect } from 'vitest'
import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, brokerSummariesOf } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot, ownerFlatId } from './executionSnapshot.js'
import { sessionIntel } from './sessionIntel.js'
import { dayFindings, MAX_FINDINGS } from './dayFindings.js'
import { V17_FILE_1, V17_FILE_2, V17_OTHER_FILE, V17_GIVEBACK, V17_DAYS } from '../test/fixtures/v17Synthetic.js'

const fmt = (c) => `${c < 0 ? '−' : c > 0 ? '+' : ''}$${(Math.abs(c) / 100).toFixed(2)}`
const fmtAbs = (c) => `$${(Math.abs(c) / 100).toFixed(2)}`
function history() {
  let s = emptyState()
  for (const [t, n, a] of [[V17_FILE_1, 'jun-a.csv', 'Sim Eval 1'], [V17_FILE_2, 'jun-b.csv', 'Sim Eval 1'], [V17_OTHER_FILE, 'other.csv', 'Sim Eval 2']]) {
    const meta = { importId: sha256Hex(t), fileName: n, accountLabel: a, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(t, meta), meta).state
  }
  return s
}
const snap = ({ flat = false } = {}) => {
  const s = history(), lab = deriveLab(s)
  const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
  return { lab, x: executionSnapshot(lab, s, j, { summaries: brokerSummariesOf(s), ownerFlat: new Set(flat ? j.pending.map((c) => ownerFlatId(c.tripKey, c.check.key)) : []) }) }
}
const acct = (x, name) => x.accounts.find((a) => a.account === name)

describe('the giveback finding reconciles with the Lab', () => {
  const { lab, x } = snap()
  const a = acct(x, 'Sim Eval 1')
  const f = dayFindings('Sim Eval 1', a.list, V17_GIVEBACK.day, { fmt, fmtAbs })
  const g = f.findings.find((y) => y.key === 'giveback')
  it('the day: 5 round trips, the giveback first; figures as counted by hand', () => {
    expect(f.trips).toBe(V17_GIVEBACK.trips)
    expect(f.findings[0].key).toBe('giveback')
    expect(g.title).toBe('Up +$875.00 at the best closed-trade point, finished at −$500.00')
    expect(g.detail).toBe('$1375.00 given back by the 3 round trips after that point (gross, closed trades only)')
    expect(g.n).toBe(V17_GIVEBACK.tradesAfterPeak)
  })
  it('equals the Lab Daily review row (sessionIntel over the same trips): best point, close, giveback, trips after', () => {
    const row = sessionIntel(lab.trips.filter((t) => t.accountLabel === 'Sim Eval 1')).sessions.find((s) => s.day === V17_GIVEBACK.day)
    expect([f.giveback.peakCents, f.giveback.closeCents, f.giveback.givebackCents, f.giveback.tradesAfterPeak]).toEqual([row.peakCents, row.closeCents, row.givebackCents, row.tradesAfterPeak])
    expect([row.peakCents, row.closeCents, row.givebackCents]).toEqual([V17_GIVEBACK.peakCents, V17_GIVEBACK.grossCents, V17_GIVEBACK.givebackCents])
    expect(g.tripKeys).toEqual(row.afterPeakTripKeys) // exactly the trips the Lab names
  })
  it('the named trips add up to exactly the amount given back (closed-trade path, not equity drawdown)', () => {
    const byKey = new Map(a.list.map((t) => [t.tripKey, t]))
    expect(g.grossCents).toBe(g.tripKeys.reduce((n, k) => n + byKey.get(k).grossCents, 0))
    expect(g.grossCents).toBe(-V17_GIVEBACK.givebackCents)
    expect(g.tripKeys.every((k) => byKey.get(k).day === V17_GIVEBACK.day)).toBe(true)
  })
  it('trips still waiting for the flat check are counted and said, never hidden; answered, they are not', () => {
    const byKey = new Map(a.list.map((t) => [t.tripKey, t]))
    expect(g.unchecked).toBe(g.tripKeys.filter((k) => !['proven', 'owner', 'provisional'].includes(byKey.get(k).status)).length)
    expect(g.unchecked).toBeGreaterThan(0) // the session ends the latest export: its start / end is not proven yet
    const b = acct(snap({ flat: true }).x, 'Sim Eval 1')
    expect(dayFindings('Sim Eval 1', b.list, V17_GIVEBACK.day, { fmt, fmtAbs }).findings[0].unchecked).toBe(0)
  })
  it('a losing run of 3 names the same trips as the giveback, so it is not shown twice', () => {
    expect(f.findings.filter((y) => [...y.tripKeys].sort().join() === [...g.tripKeys].sort().join())).toHaveLength(1)
  })
})

describe('scope, honesty and limits', () => {
  const { x } = snap()
  it('another account label trading the same date is never mixed in', () => {
    const a = acct(x, 'Sim Eval 1'), b = acct(x, 'Sim Eval 2')
    const bKeys = new Set(b.list.map((t) => t.tripKey))
    for (const f of dayFindings('Sim Eval 1', a.list, V17_GIVEBACK.day, { fmt, fmtAbs }).findings) expect(f.tripKeys.some((k) => bKeys.has(k))).toBe(false)
    const other = dayFindings('Sim Eval 2', b.list, V17_GIVEBACK.day, { fmt, fmtAbs })
    expect(other.trips).toBe(2)
    expect(other.findings.every((f) => f.tripKeys.every((k) => bKeys.has(k)))).toBe(true)
  })
  it('at most 3, in a fixed order; the words describe, they never judge or advise', () => {
    for (const d of V17_DAYS) {
      const fs = dayFindings('Sim Eval 1', acct(x, 'Sim Eval 1').list, d, { fmt, fmtAbs }).findings
      expect(fs.length).toBeLessThanOrEqual(MAX_FINDINGS)
      const order = ['giveback', 'loss-run', 'quick-next', 'size-up']
      expect(fs.map((f) => order.indexOf(f.key))).toEqual([...fs.map((f) => order.indexOf(f.key))].sort((p, q) => p - q))
      for (const f of fs) expect(`${f.title} ${f.detail}`).not.toMatch(/revenge|discipline|should|mistake|tilt|bad|good|rule/i)
    }
  })
  it('a calm day has nothing to show (D1 gave back $50 of a $200 best point: under the Daily review 50% line); an unknown day has no trips', () => {
    expect(dayFindings('Sim Eval 1', acct(x, 'Sim Eval 1').list, V17_DAYS[0], { fmt, fmtAbs }).findings).toEqual([])
    expect(dayFindings('Sim Eval 1', acct(x, 'Sim Eval 1').list, '2026-01-01').trips).toBe(0)
  })
  // SC-015 Split ruling (owner, 2026-12-03): the day's findings use "entered at or after the loss closed" (afterTrade.js),
  // not the registered "Next trade (entry order)" metric, which stays on Execution › Sequence. The count is unchanged here.
  it('a quick re-entry after a loss is entered after the losing trade closed and names the next trade', () => {
    const fs = dayFindings('Sim Eval 1', acct(x, 'Sim Eval 1').list, V17_DAYS[1], { fmt, fmtAbs }).findings
    const q = fs.find((f) => f.key === 'quick-next')
    expect(q.n).toBe(1) // D2: short −1 then a short re-entry 1 min after its exit
    expect(q.detail).toMatch(/entered after the losing trade closed/)
  })
  it('Discipline Guard V1: a next trade entered BEFORE the losing trade closed is never "within N min of a losing exit"', () => {
    const t = (k, s, e, g) => ({ tripKey: k, status: 'proven', day: '2026-07-03', entryMs: s * 60000, exitMs: e * 60000, qty: 1, grossCents: g })
    const overlapping = dayFindings('X', [t('a', 0, 10, -5000), t('b', 5, 12, 2000)], '2026-07-03').findings
    expect(overlapping.find((f) => f.key === 'quick-next')).toBeUndefined()
    const after = dayFindings('X', [t('a', 0, 10, -5000), t('b', 11, 12, 2000)], '2026-07-03').findings
    expect(after.find((f) => f.key === 'quick-next').tripKeys).toEqual(['b'])
  })
  it('an ineligible trip (or one with any other unproven status) is counted as not proven, never silently', () => {
    const t = (k, s, e, g, status) => ({ tripKey: k, status, day: '2026-07-02', entryMs: s * 60000, exitMs: e * 60000, qty: 1, grossCents: g })
    const r = dayFindings('X', [t('a', 0, 1, 20000, 'proven'), t('b', 2, 3, -15000, 'ineligible'), t('c', 4, 5, -9000, 'check'), t('d', 6, 7, -1000, 'owner')], '2026-07-02')
    const g = r.findings.find((f) => f.key === 'giveback')
    expect(g.tripKeys).toEqual(['b', 'c', 'd'])
    expect(g.unchecked).toBe(2) // b (ineligible) and c (check); d was proven by the owner's flat check
  })
  it('a session holding a same-second (provisional) trip has no giveback figure', () => {
    const t = (k, s, e, g, status = 'proven') => ({ tripKey: k, status, day: '2026-07-01', entryMs: s * 60000, exitMs: e * 60000, qty: 1, grossCents: g })
    const r = dayFindings('X', [t('a', 0, 1, 5000), t('b', 1, 2, -9000, 'provisional'), t('c', 3, 4, -1000)], '2026-07-01')
    expect(r.giveback.pathUnavailable).toBe(true)
    expect(r.findings.find((f) => f.key === 'giveback')).toBeUndefined()
  })
})

describe('the snapshot carries the optional setup suggestions per label, and nothing else changes', () => {
  it('suggestions are listed per account and day; they do not change any figure', () => {
    const { lab, x } = snap()
    const a = acct(x, 'Sim Eval 1')
    expect(a.setupSuggestions.length).toBe(lab.suggestions.filter((g) => g.tripKeys.every((k) => a.list.some((t) => t.tripKey === k))).length)
    expect(a.setupSuggestions.every((g) => g.day && g.tripKeys.every((k) => a.list.find((t) => t.tripKey === k).day === g.day))).toBe(true)
    expect(acct(x, 'Sim Eval 2').setupSuggestions.every((g) => g.tripKeys.every((k) => k.startsWith('Sim Eval 2|')))).toBe(true)
  })
})
