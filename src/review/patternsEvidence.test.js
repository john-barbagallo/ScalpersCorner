// Patterns evidence (2026-11-12 owner acceptance): a SHORT export proves nothing by itself, the flat check proves its
// edge days, a wider export proves its inner days, same-second fills stay out, overlapping imports never double count.
// SYNTHETIC data only (buildCsv), run through the same path the Lab uses (snapshotOf).
import { describe, it, expect } from 'vitest'
import { buildCsv } from '../test/fixtures/v12Synthetic.js'
import { snapshotOf } from '../test/fixtures/execSnap.js'
import { ownerFlatId, executionSnapshot } from './executionSnapshot.js'
import { brokerSummariesOf } from './store.js'
import { patternsEvidence } from './patternsEvidence.js'

const OPEN = 9 * 60 + 30
const D = ['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18']
// one trip every 6 minutes (no same-second fills), alternating +2 / -1 points, 1 contract: +$100 / -$50
const day = (d, n, from = 0) => Array.from({ length: n }, (_, i) => ({ day: d, atMin: OPEN + 6 * (i + from), dir: 'long', qty: 1, entry: 5000, exits: [[1, i % 2 ? -1 : 2]] }))
const grossOf = (trips) => trips.reduce((x, t) => x + (t.exits[0][1] * 50 * 100), 0)
const csv = (trips, firstId = 910000000000) => buildCsv(trips.map((t) => ({ ...t, exits: t.exits.map((e) => [...e]) })), { firstId })
const A = 'Sim Eval 3'

// the owner's case, synthetic: 27 round trips over 2 trading days in ONE export
const TWO_DAY = [...day(D[0], 14), ...day(D[1], 13)]
const TWO_DAY_CSV = csv(TWO_DAY)

// rebuild the snapshot with a chosen set of owner flat answers (the Journal sync rule, per trip)
function withFlat(r, pick) {
  const ownerFlat = new Set(r.jcand.pending.filter(pick).map((c) => ownerFlatId(c.tripKey, c.check.key)))
  return executionSnapshot(r.lab, r.state, r.jcand, { summaries: brokerSummariesOf(r.state), ownerFlat })
}
const one = (snap) => snap.accounts[0]

describe('patternsEvidence — what the trader can still do', () => {
  it('edge and ineligible counts; answerable follows the live flat-check groups; resolvable only when a remedy exists', () => {
    const carried = csv([{ day: '2026-06-15', atMin: 17 * 60 + 59, dir: 'long', qty: 1, entry: 5000, exits: [[1, 1]] }, ...day(D[1], 3), ...day(D[2], 2)], 940000000000)
    const a = one(snapshotOf([[carried, 'carried.csv', A]]).snap)
    const e = patternsEvidence(a)
    expect(e.waiting).toEqual({ check: 2, edge: 4, provisional: 0, ineligible: 0 })
    expect(e).toMatchObject({ counted: 0, resolvable: true, checkGroups: 1, answerableNow: 2, countedAfterCheck: 2 })
    expect(patternsEvidence(a, { liveCheckKeys: new Set() }).answerableNow).toBe(0)
    // the same fill ids under two labels: the whole history is withheld (reconciliation), so no pattern figure exists at all
    const shared = snapshotOf([[csv(day(D[0], 3), 950000000000), 'a.csv', A], [csv(day(D[1], 3), 950000000000), 'b.csv', 'Sim Eval 9']]).snap
    expect([shared.status, shared.accounts.length]).toEqual(['withheld', 0])
    // statuses that nothing can resolve: never "resolvable", never answerable
    const ine = { ...a, list: a.list.map((t) => ({ ...t, status: t.status === 'edge' ? 'ineligible' : 'provisional', checkKey: null })) }
    expect(patternsEvidence(ine)).toMatchObject({ counted: 0, resolvable: false, answerableNow: 0, waiting: { check: 0, edge: 0, provisional: 2, ineligible: 4 } })
  })
  it('two contracts under one label need two flat checks', () => {
    const es = csv([...day(D[0], 2), ...day(D[1], 2)], 960000000000)
    const mes = buildCsv([...day(D[0], 2), ...day(D[1], 2)].map((t) => ({ ...t, exits: t.exits.map((x) => [...x]) })), { firstId: 961000000000, symbol: 'ESZ6' })
    expect(patternsEvidence(one(snapshotOf([[es, 'es.csv', A], [mes, 'mes.csv', A]]).snap))).toMatchObject({ imported: 8, checkGroups: 2, resolvableByCheck: 8 })
  })
})

describe('patternsEvidence — why round trips are or are not in Patterns', () => {
  it('a 2-trading-day export: all 27 trips are in the history, none counted, every one waiting for the flat check', () => {
    const r = snapshotOf([[TWO_DAY_CSV, 'perf.csv', A]])
    const a = one(r.snap)
    const e = patternsEvidence(a)
    expect(e).toMatchObject({ imported: 27, counted: 0, notCounted: 27, state: 'awaiting', provenByFiles: 0, confirmedByOwner: 0 })
    expect(e.waiting).toEqual({ check: 27, edge: 0, provisional: 0, ineligible: 0 })
    expect(e).toMatchObject({ resolvableByCheck: 27, countedAfterCheck: 27, sessions: 2, sessionsProven: 0, sessionsAfterCheck: 2 })
    // the pattern engine agrees, and no money is lost: the gross holds every trip, exact
    expect([a.patterns.counted, a.patterns.notCounted, a.patterns.provenSessions, a.patterns.sessions]).toEqual([0, 27, 0, 2])
    expect(a.coverage.trips).toBe(27)
    expect(a.money.grossCents).toBe(grossOf(TWO_DAY))
    expect(e.waitingGrossCents).toBe(grossOf(TWO_DAY))
    // the reason is the export edge, not the reconstruction: every trip is on the first or the last day of the file
    expect(r.jcand.checks).toHaveLength(1)
    expect(r.jcand.checks[0]).toMatchObject({ firstDay: D[0], lastDay: D[1], needsStart: true, needsEnd: true, trips: 27 })
  })

  it('partial flat check: "flat at the start" counts the first day only; both answers count all 27', () => {
    const r = snapshotOf([[TWO_DAY_CSV, 'perf.csv', A]])
    const start = one(withFlat(r, (c) => !c.check.needsEnd))
    expect(patternsEvidence(start)).toMatchObject({ counted: 14, notCounted: 13, state: 'partial', confirmedByOwner: 14, sessionsProven: 1 })
    expect(start.patterns.provenSessions).toBe(1)
    const both = one(withFlat(r, () => true))
    expect(patternsEvidence(both)).toMatchObject({ counted: 27, notCounted: 0, state: 'complete', confirmedByOwner: 27, sessionsProven: 2 })
    expect([both.patterns.counted, both.patterns.provenSessions]).toEqual([27, 2])
    // money never moves with the flat check
    expect([start.money.grossCents, both.money.grossCents]).toEqual([grossOf(TWO_DAY), grossOf(TWO_DAY)])
  })

  it('a wider export proves its inner days by itself; only its first and last day wait', () => {
    const trips = [...day(D[0], 3), ...day(D[1], 4), ...day(D[2], 5), ...day(D[3], 2)]
    const a = one(snapshotOf([[csv(trips), 'week.csv', A]]).snap)
    expect(patternsEvidence(a)).toMatchObject({ imported: 14, counted: 9, provenByFiles: 9, state: 'partial', sessionsProven: 2, sessionsAfterCheck: 4 })
    expect(patternsEvidence(a).waiting.check).toBe(5)
  })

  it('same-second fills on opposite sides stay out even after the flat check, and keep their session out of order-based figures', () => {
    // the 2nd trip enters (buy) in the same second the 1st exits (sell): order taken from fill ids -> provisional
    const tied = [...day(D[0], 4), { day: D[1], atMin: OPEN, dir: 'long', qty: 1, entry: 5000, exits: [[1, 1]] }, { day: D[1], atMin: OPEN + 1, dir: 'long', qty: 1, entry: 5000, exits: [[1, -1]] }, ...day(D[1], 2, 5)]
    const r = snapshotOf([[csv(tied), 'tied.csv', A]], { flat: true })
    const a = one(r.snap)
    const e = patternsEvidence(a)
    expect(e.waiting.provisional).toBe(2) // both trips touching the tied second
    expect(e.waiting.check).toBe(0) // every check answered
    expect(e.counted).toBe(e.imported - e.waiting.provisional)
    expect(e).toMatchObject({ sessions: 2, sessionsProven: 1, sessionsAfterCheck: 1 })
    expect(a.patterns.provenSessions).toBe(1)
    expect(a.money.grossCents).toBe(grossOf(tied)) // provisional gross stays in the money total
  })

  it('overlapping and repeated exports never double count', () => {
    const wider = csv([...day(D[0], 14), ...day(D[1], 13), ...day(D[2], 3)])
    const once = one(snapshotOf([[TWO_DAY_CSV, 'perf.csv', A]]).snap)
    const twice = one(snapshotOf([[TWO_DAY_CSV, 'perf.csv', A], [TWO_DAY_CSV, 'perf-again.csv', A]]).snap)
    expect([twice.coverage.trips, twice.money.grossCents]).toEqual([once.coverage.trips, once.money.grossCents])
    expect(patternsEvidence(twice)).toEqual(patternsEvidence(once))
    // a later export that overlaps and extends: 30 distinct trips, and D[1] becomes an inner day
    const ext = one(snapshotOf([[TWO_DAY_CSV, 'perf.csv', A], [wider, 'wider.csv', A]]).snap)
    expect(ext.coverage.trips).toBe(30)
    expect(patternsEvidence(ext)).toMatchObject({ imported: 30, counted: 13, waiting: { check: 17, edge: 0, provisional: 0, ineligible: 0 } })
  })

  it('separate histories (evaluations) are separate: nothing from one appears in the other', () => {
    const cur = one(snapshotOf([[TWO_DAY_CSV, 'perf.csv', A]]).snap)
    const old = snapshotOf([[csv(day(D[2], 5), 920000000000), 'old.csv', 'Sim Eval 2']], { history: { label: 'Eval 2', archived: true } })
    expect(old.snap.history).toEqual({ label: 'Eval 2', archived: true })
    expect([one(old.snap).account, patternsEvidence(one(old.snap)).imported]).toEqual(['Sim Eval 2', 5])
    expect([cur.account, patternsEvidence(cur).imported]).toEqual([A, 27])
    // no round trip of one history appears in the other (separate states, separate snapshots)
    const keys = new Set(cur.list.map((t) => t.tripKey))
    expect(one(old.snap).list.some((t) => keys.has(t.tripKey))).toBe(false)
  })

  it('invariant on every fixture: counted + waiting = imported, and equals the pattern engine', () => {
    for (const files of [[[TWO_DAY_CSV, 'a.csv', A]], [[csv([...day(D[0], 2), ...day(D[1], 2), ...day(D[2], 2)]), 'b.csv', A]]]) {
      for (const flat of [false, true]) {
        const a = one(snapshotOf(files, { flat }).snap)
        const e = patternsEvidence(a)
        expect(e.counted + Object.values(e.waiting).reduce((x, y) => x + y, 0)).toBe(e.imported)
        expect([e.counted, e.notCounted, e.sessionsProven, e.sessions]).toEqual([a.patterns.counted, a.patterns.notCounted, a.patterns.provenSessions, a.patterns.sessions])
        expect(e.counted).toBe(a.coverage.counted)
      }
    }
  })

  it('an empty account block is "empty", never "awaiting"', () => {
    expect(patternsEvidence({ coverage: { boundary: {} }, list: [] })).toMatchObject({ imported: 0, counted: 0, state: 'empty', sessions: 0 })
  })
})
