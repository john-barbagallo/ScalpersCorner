// V1.6 release ruling (2026-11-02): Insights › Execution and Insights › Patterns both showed "re-entry" figures with the
// same labels but DIFFERENT rules. They are different metrics (reentryMetrics.js), so the historical V1.2 calculation is
// kept exactly and each carries its own name. These tests pin (1) the exact semantic difference on hand-made round trips,
// (2) that the V1.2 values are unchanged (same pairs as the frozen afterResult), (3) the names shown, SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { sessionIntel, nextTradePairs } from './sessionIntel.js'
import { patternsFor } from './patterns.js'
import { afterResult } from './analytics.js'
import { REENTRY_METRICS } from './reentryMetrics.js'
import { RAPID_REENTRY_MIN } from './sessionConfig.js'
import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, brokerSummariesOf } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot, ownerFlatId } from './executionSnapshot.js'
import { V16_FILE_1, V16_FILE_2, V16_OTHER_FILE } from '../test/fixtures/v16Synthetic.js'

let n = 0
const T = (day, startMin, endMin, gross, extra = {}) => {
  const base = Date.UTC(2026, 4, Number(day.slice(8)), 13, 0)
  return { tripKey: `r${++n}`, accountLabel: 'X', tradingDay: day, entryMs: base + startMin * 60000, exitMs: base + endMin * 60000, grossCents: gross, qty: 1, provisional: false, ...extra }
}
const money = { netBasis: null, fees: {}, grossCents: 0 }
const byKey = (groups) => Object.fromEntries(groups.map((g) => [g.key, g.n]))

// May 4 (every trip proven): L1 loses 0→5; W2 is ENTERED at 3, before L1 closed, wins 3→10; X3 enters at 11.
// May 5 (holds a not-counted trip): L4 loses 0→1; Y5 enters at 2; P6 is provisional.
const D4 = '2026-05-04', D5 = '2026-05-05'
const L1 = T(D4, 0, 5, -100), W2 = T(D4, 3, 10, 50), X3 = T(D4, 11, 12, 10)
const L4 = T(D5, 0, 1, -100), Y5 = T(D5, 2, 3, 30), P6 = T(D5, 10, 11, 20, { provisional: true })
const TRIPS = [L1, W2, X3, L4, Y5, P6]

describe('the exact semantic difference, on hand-made round trips', () => {
  it('next-trade (V1.2, Execution): consecutive by ENTRY order; counts W2 (entered before L1 closed) as after a loss; keeps May 5', () => {
    const r = sessionIntel(TRIPS).reentry
    expect(r.metric).toBe('next-trade')
    expect(r.pairs).toBe(3) // L1→W2, W2→X3, L4→Y5 (Y5→P6 skipped: a not-counted trip)
    expect(r.enteredBeforePrevClosed).toBe(1) // W2: gap −2 min
    expect(byKey(r.groups)).toEqual({ 'loss-rapid': 2, 'loss-later': 0, 'win-rapid': 1, 'win-later': 0 })
  })
  it('after-close (V1.6, Patterns): the trade that CLOSED last; W2 has no "before"; May 5 is left out (not proven)', () => {
    const r = patternsFor(TRIPS, [], money).reentry
    expect(r.metric).toBe('after-close')
    expect([r.pairs, r.provenSessions, r.sessions]).toEqual([1, 1, 2]) // only X3 (after W2's win, 1 min)
    expect(byKey(r.groups)).toEqual({ 'loss-rapid': 0, 'loss-later': 0, 'win-rapid': 1, 'win-later': 0 })
    expect(r.groups.find((g) => g.key === 'win-rapid').tripKeys).toEqual([X3.tripKey])
  })
  it('where nothing overlaps and every session is proven, the two give the same counts', () => {
    const clean = [T('2026-05-06', 0, 1, -100), T('2026-05-06', 2, 3, 50), T('2026-05-06', 10, 11, -20), T('2026-05-06', 30, 31, 5)]
    expect(byKey(sessionIntel(clean).reentry.groups)).toEqual(byKey(patternsFor(clean, [], money).reentry.groups))
    expect(sessionIntel(clean).reentry.enteredBeforePrevClosed).toBe(0)
  })
  it('after-close never covers more than next-trade (it never raises coverage)', () => {
    expect(patternsFor(TRIPS, [], money).reentry.pairs).toBeLessThanOrEqual(sessionIntel(TRIPS).reentry.pairs)
  })
})

describe('the historical V1.2 values are unchanged', () => {
  it('next-trade groups are exactly the V1.2 rule over nextTradePairs (= the frozen afterResult pairs)', () => {
    const pairs = nextTradePairs(TRIPS)
    const old = (loss, rapid) => pairs.filter((p) => (loss ? p.prev.grossCents < 0 : p.prev.grossCents > 0) && (p.gapMin < RAPID_REENTRY_MIN) === rapid).length
    expect(byKey(sessionIntel(TRIPS).reentry.groups)).toEqual({ 'loss-rapid': old(true, true), 'loss-later': old(true, false), 'win-rapid': old(false, true), 'win-later': old(false, false) })
    const [loss, win] = afterResult(TRIPS)
    expect([loss.n, win.n]).toEqual([2, 1])
  })
})

describe('the names shown: distinct, and each says what it counts', () => {
  const imp = (s, text, fileName, accountLabel) => {
    const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
    return addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  let s = emptyState()
  s = imp(s, V16_FILE_1, 'may-a.csv', 'Sim Eval 1'); s = imp(s, V16_FILE_2, 'may-b.csv', 'Sim Eval 1'); s = imp(s, V16_OTHER_FILE, 'other.csv', 'Sim Eval 2')
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
  const x = executionSnapshot(lab, s, j, { summaries: brokerSummariesOf(s), ownerFlat: new Set(j.pending.map((c) => ownerFlatId(c.tripKey, c.check.key))) })
  const a = x.accounts.find((b) => b.account === 'Sim Eval 1')
  it('Execution labels say "Next trade after …"; Patterns labels say "Re-entry after …"; none is shared', () => {
    const ex = a.sequence.reentry.groups.map((g) => g.label), pt = a.patterns.reentry.groups.map((g) => g.label)
    expect(ex).toEqual([`Next trade after a loss, within ${RAPID_REENTRY_MIN} min`, `Next trade after a loss, ${RAPID_REENTRY_MIN} min or later`, `Next trade after a win, within ${RAPID_REENTRY_MIN} min`, `Next trade after a win, ${RAPID_REENTRY_MIN} min or later`])
    expect(pt).toEqual(ex.map((l) => l.replace('Next trade', 'Re-entry')))
    expect(ex.filter((l) => pt.includes(l))).toEqual([])
    expect([a.sequence.reentry.metric, a.patterns.reentry.metric]).toEqual(['next-trade', 'after-close'])
  })
  it('on the synthetic history, Execution carries the V1.2 values and Patterns never covers more pairs', () => {
    expect(a.sequence.reentry.pairs).toBeGreaterThan(0)
    expect(a.patterns.reentry.pairs).toBeLessThanOrEqual(a.sequence.reentry.pairs)
    expect(a.patterns.reentry.provenSessions).toBeLessThanOrEqual(a.patterns.reentry.sessions)
  })
  it('the definitions name the rule each one uses', () => {
    expect(REENTRY_METRICS['next-trade'].definition).toMatch(/entered before the previous one closed/)
    expect(REENTRY_METRICS['after-close'].definition).toMatch(/closed last before this entry.*Only sessions where every round trip is proven.*left out/)
    expect(REENTRY_METRICS['next-trade'].name).not.toBe(REENTRY_METRICS['after-close'].name)
  })
})
