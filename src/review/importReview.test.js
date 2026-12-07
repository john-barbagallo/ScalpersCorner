// Guided review (2026-11-13): review/importReview.js and journal/flatOther.js through the App's OWN pipeline — journalCandidates
// -> withFlatChecks (the Journal sync rule) -> ownerFlat -> executionSnapshot -> importReview. SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { buildCsv } from '../test/fixtures/v12Synthetic.js'
import { historyOf } from '../test/fixtures/execSnap.js'
import { deriveLab } from './index.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot, ownerFlatId } from './executionSnapshot.js'
import { brokerSummariesOf } from './store.js'
import { withFlatChecks } from '../journal/csvSync.js'
import { importReview, groupState, reviewSignature } from './importReview.js'
import { answerFact, readFlatOther, flatOtherRecord } from '../journal/flatOther.js'
import { readFlat, flatRecord } from '../journal/flatStore.js'
import { buildManualRate } from './feeRates.js'

const OPEN = 9 * 60 + 30
const day = (d, n, extra = {}) => Array.from({ length: n }, (_, i) => ({ day: d, atMin: OPEN + 6 * i, dir: 'long', qty: 1, entry: 5000, exits: [[1, i % 2 ? -1 : 2]], ...extra }))
const TWO_DAY = buildCsv([...day('2026-06-15', 14), ...day('2026-06-16', 13)], { firstId: 910000000000 })
const A = 'Sim Eval 3'
const T0 = Date.parse('2026-11-13T15:00:00Z')

function flow(files, { flat = {}, other = {}, ...opts } = {}) {
  const s = historyOf(files, opts)
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
  // the App's ownerFlat rule (App.jsx): trips let through by the owner's flat answers
  const ownerFlat = new Set(withFlatChecks(j, flat).filter((c) => c.completeness && c.completeness.basis === 'owner-flat-check').map((c) => ownerFlatId(c.tripKey, c.check && c.check.key)))
  const snap = executionSnapshot(lab, s, j, { summaries: brokerSummariesOf(s), ownerFlat })
  return { j, snap, review: importReview({ snap, candidates: j, flat, other }) }
}
const answer = (st, key, fact, value, t = T0) => { const r = answerFact(st.flat, st.other, key, fact, value, t); st.flat = r.flat; st.other = r.other; return st }

describe('import review: the 2-day / 27-round-trip export', () => {
  it('nothing answered: 27 imported, 0 counted, one check waiting, gross shown, never "no trades"', () => {
    const { review, j } = flow([[TWO_DAY, 'perf.csv', A]])
    expect(review.state).toBe('ready')
    expect(review.trips).toBe(27)
    const a = review.accounts[0]
    expect(a).toMatchObject({ account: A, trips: 27, counted: 0, firstDay: '2026-06-15', lastDay: '2026-06-16', openGroups: 1, openTrips: 27, symbols: ['ESM6'] })
    expect(a.grossCents).toBe(75000)
    expect(review.next).toBe('boundaries')
    expect(j.checks).toHaveLength(1)
    const g = a.groups[0]
    expect(g).toMatchObject({ state: 'open', trips: 27, needsStart: true, needsEnd: true, countedNow: 0, tripDays: ['2026-06-15', '2026-06-16'], sessionsIfConfirmed: ['2026-06-15', '2026-06-16'] })
  })

  it('one boundary confirmed (coverage + start): the first day 14 are counted (they need only that boundary); the last day 13 wait', () => {
    const st = { flat: {}, other: {} }
    const { j } = flow([[TWO_DAY, 'perf.csv', A]])
    const key = j.checks[0].key
    answer(st, key, 'coverage', 'yes'); answer(st, key, 'start', 'yes')
    const { review } = flow([[TWO_DAY, 'perf.csv', A]], st)
    expect(review.accounts[0].groups[0]).toMatchObject({ state: 'partial', countedNow: 14, waitingNow: 13 })
    expect(review.accounts[0].counted).toBe(14)
    expect(review.openTrips).toBe(13)
  })

  it('both boundaries confirmed: all 27 counted by the EXISTING rule, the review moves on to fees', () => {
    const st = { flat: {}, other: {} }
    const key = flow([[TWO_DAY, 'perf.csv', A]]).j.checks[0].key
    for (const f of ['coverage', 'start', 'end']) answer(st, key, f, 'yes')
    const { review } = flow([[TWO_DAY, 'perf.csv', A]], st)
    expect(review.accounts[0].groups[0]).toMatchObject({ state: 'answered', countedNow: 27 })
    expect(review.accounts[0].counted).toBe(27)
    expect(review.openGroups).toBe(0)
    expect(review.next).toBe('fees') // no fee source yet
    // the stored answer is exactly the shape Journal sync's tick stores (one store, no second confirmation record)
    expect(readFlat(flatRecord(st.flat))[key]).toEqual({ coverage: true, coverageAtMs: T0, start: true, startAtMs: T0, end: true, endAtMs: T0 })
  })

  it('No and Not sure keep every trade unproven, are never stored as evidence, and a later Yes replaces them', () => {
    const st = { flat: {}, other: {} }
    const key = flow([[TWO_DAY, 'perf.csv', A]]).j.checks[0].key
    answer(st, key, 'coverage', 'yes'); answer(st, key, 'start', 'yes'); answer(st, key, 'end', 'no')
    let r = flow([[TWO_DAY, 'perf.csv', A]], st).review
    expect(r.accounts[0].groups[0].state).toBe('declined')
    expect(r.accounts[0].counted).toBe(14) // the first day needs only coverage + start (Yes); the last day's 13 stay unproven
    expect(r.accounts[0].waiting.check).toBe(13)
    expect(r.openGroups).toBe(0) // answered No: not asked again …
    expect(r.accounts[0].declinedGroups).toBe(1)
    expect(st.flat[key].end).toBe(false) // … and no confirmation is kept beside the No
    expect(readFlat(flatRecord(st.flat))[key]).toEqual({ coverage: true, coverageAtMs: T0, start: true, startAtMs: T0 })
    answer(st, key, 'end', 'unsure')
    r = flow([[TWO_DAY, 'perf.csv', A]], st).review
    expect(r.accounts[0].groups[0].state).toBe('unsure')
    expect(r.accounts[0].counted).toBe(14)
    answer(st, key, 'end', 'yes')
    r = flow([[TWO_DAY, 'perf.csv', A]], st).review
    expect(r.accounts[0].groups[0].state).toBe('answered')
    expect(st.other[key]).toBeUndefined()
    // a Yes taken back by a No removes the confirmation: those trades are unproven again
    answer(st, key, 'coverage', 'no')
    r = flow([[TWO_DAY, 'perf.csv', A]], st).review
    expect(r.accounts[0].counted).toBe(0) // without coverage nothing passes
  })

  it('one No never closes the questions still unanswered (re-review N1): declined / unsure only when every open one has an answer', () => {
    const g = { key: 'flat-v1|x', needsStart: true, needsEnd: true }
    expect(groupState(g, {}, { 'flat-v1|x': { end: 'no' } })).toBe('partial')
    expect(groupState(g, {}, { 'flat-v1|x': { coverage: 'unsure', start: 'unsure', end: 'no' } })).toBe('declined')
    expect(groupState(g, {}, { 'flat-v1|x': { coverage: 'unsure', start: 'unsure', end: 'unsure' } })).toBe('unsure')
    expect(groupState(g, { 'flat-v1|x': { coverage: true, coverageAtMs: 1, start: true, startAtMs: 1 } }, { 'flat-v1|x': { end: 'no' } })).toBe('declined')
  })

  it('an answer never defaults: no answer -> open; the stores drop anything malformed', () => {
    expect(groupState({ key: 'flat-v1|x', needsStart: true, needsEnd: true }, {}, {})).toBe('open')
    // a ticked fact without a time is not a confirmation (withFlatChecks' rule)
    expect(groupState({ key: 'flat-v1|x', needsStart: false, needsEnd: false }, { 'flat-v1|x': { coverage: true } }, {})).toBe('open')
    expect(readFlatOther('{"v":1,"answers":{"flat-v1|a":{"coverage":"yes","end":"no"},"bad":{"end":"no"}}}')).toEqual({ 'flat-v1|a': { end: 'no' } })
    expect(readFlatOther('not json')).toEqual({})
    expect(readFlatOther(flatOtherRecord({ 'flat-v1|a': { start: 'unsure' } }))).toEqual({ 'flat-v1|a': { start: 'unsure' } })
    const st = answer({ flat: {}, other: {} }, 'not-a-key', 'coverage', 'yes')
    expect(st.flat).toEqual({})
  })
})

describe('import review: other shapes of evidence', () => {
  it('no flat check needed: a longer export proves its inner day by itself, the inner trips are counted', () => {
    const three = buildCsv([...day('2026-06-15', 3), ...day('2026-06-16', 4), ...day('2026-06-17', 2)], { firstId: 920000000000 })
    const { review } = flow([[three, 'three.csv', A]])
    const a = review.accounts[0]
    expect(a.counted).toBe(4)
    expect(a.groups).toHaveLength(1) // the first and last day still need their check
    expect(a.groups[0].sessionsIfConfirmed).toEqual(['2026-06-15', '2026-06-17'])
  })

  it('same-second ambiguity: provisional trips are named, never offered as a flat check', () => {
    const tied = buildCsv([...day('2026-06-15', 4), { day: '2026-06-16', atMin: OPEN, dir: 'long', qty: 1, entry: 5000, exits: [[1, 1]] }, { day: '2026-06-16', atMin: OPEN + 1, dir: 'long', qty: 1, entry: 5000, exits: [[1, -1]] }], { firstId: 930000000000 })
    const { review, j } = flow([[tied, 'tied.csv', A]])
    const a = review.accounts[0]
    const inChecks = new Set(j.pending.map((c) => c.tripKey))
    expect(a.waiting.provisional + a.waiting.ineligible).toBeGreaterThan(0)
    expect(a.openTrips).toBe(j.pending.length)
    expect(a.openTrips + a.counted + a.waiting.provisional + a.waiting.ineligible + a.waiting.edge).toBe(a.trips)
    expect(inChecks.size).toBe(a.openTrips)
  })

  it('two contracts and two account labels: one check per label + contract, never combined', () => {
    const es = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 2)], { firstId: 960000000000 })
    const z6 = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 1)], { firstId: 961000000000, symbol: 'ESZ6' })
    const other = buildCsv([...day('2026-06-15', 1)], { firstId: 962000000000 })
    const { review } = flow([[es, 'es.csv', A], [z6, 'z6.csv', A], [other, 'b.csv', 'Sim B']])
    const a = review.accounts.find((x) => x.account === A), b = review.accounts.find((x) => x.account === 'Sim B')
    expect(a.groups.map((g) => g.symbol).sort()).toEqual(['ESM6', 'ESZ6'])
    expect(a.groups.every((g) => g.account === A)).toBe(true)
    expect(b.groups).toHaveLength(1)
    expect(b.groups[0]).toMatchObject({ account: 'Sim B', trips: 1 })
    expect(review.openGroups).toBe(3)
  })

  it('a re-import of an overlapping export is another check (another file): an old answer is never carried over', () => {
    const st = { flat: {}, other: {} }
    const first = flow([[TWO_DAY, 'perf.csv', A]])
    const k1 = first.j.checks[0].key
    for (const f of ['coverage', 'start', 'end']) answer(st, k1, f, 'yes')
    const wider = buildCsv([...day('2026-06-16', 13), ...day('2026-06-17', 3)], { firstId: 910000000028 })
    const { review, j } = flow([[TWO_DAY, 'perf.csv', A], [wider, 'wider.csv', A]], st)
    expect(j.checks.some((g) => g.key === k1)).toBe(false) // the covered period and files changed: a new question
    expect(review.accounts[0].groups.every((g) => g.state === 'open')).toBe(true)
  })

  it('fees per date: supplied (broker summary for one day), estimated (rate), unknown — each named, never $0', () => {
    const rate = buildManualRate({ account: A, root: 'ES', rate: { num: 450, den: 1 }, id: 'fr-0000000000e1', approvedAt: '2026-06-20T12:00:00.000Z' })
    const summary = { id: 'bs-0000000000e1', account: A, from: '2026-06-16', to: '2026-06-16', rows: null, grossCents: 40000, feesCents: 5850, netCents: null, winners: null, losers: null, note: '', enteredAt: '2026-06-20T12:00:00.000Z' }
    let a = flow([[TWO_DAY, 'perf.csv', A]]).review.accounts[0]
    expect(a.fees.map((f) => f.kind)).toEqual(['unknown', 'unknown'])
    expect(a.feesNeedAttention).toBe(true)
    a = flow([[TWO_DAY, 'perf.csv', A]], { rates: [rate] }).review.accounts[0]
    expect(a.fees).toEqual([{ day: '2026-06-15', kind: 'estimated', feesCents: 14 * 450 }, { day: '2026-06-16', kind: 'estimated', feesCents: 13 * 450 }])
    expect(a.feesNeedAttention).toBe(false) // an estimate is labelled, not nagged about
    const withSummary = flow([[TWO_DAY, 'perf.csv', A]], { rates: [rate], summaries: [summary] }).review.accounts[0]
    const d16 = withSummary.fees.find((f) => f.day === '2026-06-16')
    expect(d16).toEqual({ day: '2026-06-16', kind: 'summary-day', feesCents: 5850 }) // supplied beats the estimate
    expect(withSummary.fees.find((f) => f.day === '2026-06-15').kind).toBe('estimated')
  })

  it('withheld or empty histories, and a signature that changes with a new import', () => {
    expect(importReview({ snap: null }).state).toBe('none')
    expect(importReview({ snap: { status: 'withheld', failedChecks: 2, history: null } })).toMatchObject({ state: 'withheld', failedChecks: 2 })
    const one = flow([[TWO_DAY, 'perf.csv', A]]).review
    const more = flow([[TWO_DAY, 'perf.csv', A], [buildCsv(day('2026-06-17', 2), { firstId: 970000000000 }), 'c.csv', A]]).review
    expect(reviewSignature(one)).not.toBe(reviewSignature(more))
  })
})
