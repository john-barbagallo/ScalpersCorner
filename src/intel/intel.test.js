// V2.4 Trading Intelligence Lab — the analytical layer against the brief's 18 acceptance scenarios (Phase 7).
// SYNTHETIC data only, built through the real Lab engines (review/store.js -> deriveLab -> journalCandidates ->
// executionSnapshot), so a session here is exactly what Insights › Execution shows.
import { describe, it, expect } from 'vitest'
import { csvOf, V24_DAYS } from '../test/fixtures/v24Synthetic.js'
import { snapshotOf, historyOf } from '../test/fixtures/execSnap.js'
import { intelligenceModel, UNAVAILABLE } from './intelModel.js'
import { sessionsOf } from './sessions.js'
import { linkSession } from './link.js'
import { compareSessions } from './compare.js'
import * as compareMod from './compare.js'
import { observeEntries, readLog, logRecord, obsLogKey, okObservation } from './observationLog.js'
import { makeEntry } from '../session/entries.js'
import { buildManualRate } from '../review/feeRates.js'
import { tradingDayOf } from '../review/time.js'
import { validateCsvConfirm, confirmPatch, nextRevision } from '../journal/csvConfirm.js'

const H = 'h-aaaaaaaa', H2 = 'h-bbbbbbbb', E = 'e-0123456789abcdef', E2 = 'e-fedcba9876543210'
const DAYS = V24_DAYS.slice(0, 12)
const MIN = 60_000

// one session per day: `n` round trips from 10:05 ET, each `pts` points (+ win / - loss)
function plan(days, ptsOf, { n = 2, at = 10 * 60 + 5, symbol } = {}) {
  const trips = []
  for (const d of days) for (let i = 0; i < n; i++) trips.push({ day: d, atMin: at + i * 10, hold: 3, dir: i % 2 ? 'short' : 'long', pts: ptsOf(d, i), symbol })
  return trips
}
// a snapshot of one label (flat checks answered, so the export's first / last day are counted too)
const snap1 = (trips, opts = {}) => snapshotOf([[csvOf(trips, opts.firstId), 'a.csv', opts.label || 'Sim A']], { flat: opts.flat !== false, dayFees: opts.dayFees, rates: opts.rates }).snap
const block = (snap, label = 'Sim A') => snap.accounts.find((a) => a.account === label)
// device-log observations of focus / stress / sleep for one session, `before` ms before its first entry
const ratings = (s, r, { before = 30 * MIN, h = H, e = E } = {}) => ['focus', 'stress', 'sleep'].map((f) => ({ f, v: r[f], at: s.firstEntryMs - before, d: s.day, h, e }))
const model = (snap, obs, o = {}) => intelligenceModel({ snap, obs, historyId: H, evalId: E, mode: 'workspace', ...o })
const cmpOf = (m, id) => m.comparisons.find((c) => c.id === id)

// 12 sessions: the six "high stress" days lose, the six others win
const STRESSED = new Set(DAYS.filter((_, i) => i % 2 === 1))
const base = snap1(plan(DAYS, (d) => (STRESSED.has(d) ? -2 : 3)))
const baseSessions = sessionsOf(block(base))
const goodObs = baseSessions.flatMap((s) => ratings(s, { focus: 7, sleep: 7, stress: STRESSED.has(s.day) ? 8 : 3 }))

describe('1. complete, correctly linked pre-trade and trading records', () => {
  const m = model(base, goodObs)
  it('every session is complete and its readiness is linked by history, before the first entry', () => {
    expect(m.sessions).toHaveLength(12)
    expect(m.sessions.every((s) => s.complete && s.link.readinessStatus === 'linked')).toBe(true)
    expect(m.sessions[0].link.fields.stress).toMatchObject({ status: 'pre-trade', basis: 'history', kind: 'log' })
    expect(m.coverage.readiness).toMatchObject({ linked: 12, after: 0, none: 0 })
  })
  it('compares stress groups with exact counts and gross, and calls it an association, never a cause', () => {
    const c = cmpOf(m, 'readiness-stress')
    expect(c.cmp.status).toBe('ok')
    const [lo, hi] = c.cmp.groups
    expect([lo.n, hi.n]).toEqual([6, 6])
    expect(hi.meanCents).toBe(-2 * 2 * 5000) // two round trips of −2 points on ES
    expect(lo.meanCents).toBe(2 * 3 * 5000)
    expect(c.dir).toBe('lower')
    expect(c.statement.text).toMatch(/^Across 12 linked sessions \(6 \+ 6\), the stress 7 or higher group had a lower average gross result/)
    expect(c.statement.text).toMatch(/observed association, not proof that stress caused the difference/)
    expect(c.statement.text).not.toMatch(/avoid|should|causes/i)
    // the readiness check and the stress split group exactly the same sessions here: one finding, listed once
    expect(m.worth).toEqual(['readiness-gate'])
  })
  it('readiness passed vs failed uses the Session Check\'s own worst-of rule', () => {
    const c = cmpOf(m, 'readiness-gate')
    expect(c.cmp.groups.map((g) => g.n)).toEqual([6, 6])
  })
})

describe('2. a Session Check made after trading', () => {
  it('is shown as recorded after the first trade and never used as pre-trade readiness', () => {
    const obs = baseSessions.flatMap((s) => ratings(s, { focus: 7, sleep: 7, stress: 8 }, { before: -90 * MIN }))
    const m = model(base, obs)
    expect(m.sessions.every((s) => s.link.readinessStatus === 'after-start')).toBe(true)
    const c = cmpOf(m, 'readiness-stress')
    expect(c.cmp.status).toBe('empty')
    expect(c.cmp.excluded[0]).toMatchObject({ n: 12, reason: 'stress recorded only after the first trade of the session' })
  })
  it('an observation at the very instant of the first entry is not "before" it', () => {
    const s = baseSessions[0]
    const l = linkSession(s, { obs: ratings(s, { focus: 7, stress: 3, sleep: 7 }, { before: 0 }), historyId: H, evalId: E, mode: 'workspace' })
    expect(l.fields.focus.status).toBe('after-start')
  })
})

describe('3. two evaluations trading the same date', () => {
  it('readiness recorded under another history or evaluation is not linked', () => {
    const obs = baseSessions.flatMap((s) => ratings(s, { focus: 7, sleep: 7, stress: 3 }, { h: H2, e: E2 }))
    const m = model(base, obs)
    expect(m.coverage.readiness.none).toBe(12)
    // with no history on the record, only the SAME evaluation may link (workspace mode)
    const noH = baseSessions.flatMap((s) => ratings(s, { focus: 7, sleep: 7, stress: 3 }, { h: null, e: E2 }))
    expect(model(base, noH).coverage.readiness.none).toBe(12)
    const sameEval = baseSessions.flatMap((s) => ratings(s, { focus: 7, sleep: 7, stress: 3 }, { h: null, e: E }))
    expect(model(base, sameEval).sessions[0].link.fields.focus.basis).toBe('evaluation')
  })
  it('a Log-trade snapshot in legacy mode matches by date only and never enters a comparison', () => {
    const journal = baseSessions.map((s, i) => ({ id: 'j' + i, ts: new Date(s.firstEntryMs - 20 * MIN).toISOString(), inputsSnapshot: { provenanceVersion: 2, tradeDate: s.day, readinessEntered: { focus: 7, stress: 8, sleep: 7 }, regimeSignals: { vixBucket: null }, atr: { provenance: 'not-entered' } } }))
    const legacy = intelligenceModel({ snap: base, obs: [], journal, historyId: H, mode: 'legacy' })
    expect(legacy.sessions[0].link.readinessStatus).toBe('date-only')
    expect(cmpOf(legacy, 'readiness-stress').cmp.status).toBe('empty')
    // the same records in workspace mode are the open evaluation's own (recordsFor filtered them): linked by evaluation
    const ws = intelligenceModel({ snap: base, obs: [], journal, historyId: H, evalId: E, mode: 'workspace' })
    expect(ws.sessions[0].link.fields.stress).toMatchObject({ status: 'pre-trade', basis: 'evaluation', kind: 'snapshot' })
  })
})

describe('4. two account labels within the same evaluation', () => {
  const two = snapshotOf([[csvOf(plan(DAYS, () => 3)), 'a.csv', 'Sim A'], [csvOf(plan(DAYS.slice(0, 4), () => -5), 900000000000), 'b.csv', 'Sim B']], { flat: true }).snap
  it('each label is its own set of sessions; nothing is combined', () => {
    const a = intelligenceModel({ snap: two, account: 'Sim A', obs: [], historyId: H, evalId: E, mode: 'workspace' })
    const b = intelligenceModel({ snap: two, account: 'Sim B', obs: [], historyId: H, evalId: E, mode: 'workspace' })
    expect(a.labels).toEqual(expect.arrayContaining(['Sim A', 'Sim B']))
    expect(a.sessions).toHaveLength(12)
    expect(b.sessions).toHaveLength(4)
    expect(a.sessions.every((s) => s.grossCents === 2 * 3 * 5000)).toBe(true)
    expect(b.sessions.every((s) => s.account === 'Sim B' && s.grossCents === 2 * -5 * 5000)).toBe(true)
  })
})

describe('5. several readiness observations on one date', () => {
  it('the latest value before the first entry counts; the change is reported', () => {
    const s = baseSessions[0]
    const obs = [
      { f: 'stress', v: 3, at: s.firstEntryMs - 60 * MIN, d: s.day, h: H, e: E },
      { f: 'stress', v: 8, at: s.firstEntryMs - 10 * MIN, d: s.day, h: H, e: E },
      { f: 'stress', v: 2, at: s.firstEntryMs + 60 * MIN, d: s.day, h: H, e: E }, // after trading began: not used
    ]
    const l = linkSession(s, { obs, historyId: H, evalId: E, mode: 'workspace' })
    expect(l.fields.stress).toMatchObject({ status: 'pre-trade', value: 8, changes: 2, after: true })
  })
  it('a value cleared before the first entry counts as not rated', () => {
    const s = baseSessions[0]
    const obs = [{ f: 'stress', v: 3, at: s.firstEntryMs - 60 * MIN, d: s.day, h: H, e: E }, { f: 'stress', v: null, at: s.firstEntryMs - 5 * MIN, d: s.day, h: H, e: E }]
    expect(linkSession(s, { obs, historyId: H, evalId: E, mode: 'workspace' }).fields.stress.status).toBe('none')
  })
})

describe('6 & 7. missing readiness, ATR and VIX', () => {
  const m = model(base, [])
  it('no readiness is never treated as normal readiness', () => {
    expect(m.sessions.every((s) => s.link.readinessStatus === 'none' && s.link.gate === null)).toBe(true)
    for (const id of ['readiness-stress', 'readiness-focus', 'readiness-sleep', 'readiness-gate']) {
      expect(cmpOf(m, id).cmp.status).toBe('empty')
      expect(cmpOf(m, id).statement.kind).toBe('empty')
    }
  })
  it('no ATR or VIX history is invented', () => {
    expect(cmpOf(m, 'market-atr').cmp.status).toBe('empty')
    expect(cmpOf(m, 'market-vix').cmp.status).toBe('empty')
    expect(m.coverage.market).toEqual({ atr: 0, vix: 0, vixFeed: 0 })
  })
  it('ATR needs both values before the first entry; the state uses the engine buckets', () => {
    const s = baseSessions[0]
    const only = linkSession(s, { obs: [{ f: 'atr', v: 10, at: s.firstEntryMs - MIN, d: s.day, h: H, e: E }], historyId: H, mode: 'workspace', evalId: E })
    expect(only.atr).toBeNull()
    const both = linkSession(s, { obs: [{ f: 'atr', v: 25, at: s.firstEntryMs - MIN, d: s.day, h: H, e: E }, { f: 'atrBaseline', v: 10, at: s.firstEntryMs - MIN, d: s.day, h: H, e: E }], historyId: H, mode: 'workspace', evalId: E })
    expect(both.atr).toEqual({ ratio: 2.5, state: 'EXTREME' })
  })
})

describe('8. overlapping CSV imports', () => {
  it('the same round trips imported twice (overlapping files) appear once', () => {
    const trips = plan(DAYS, () => 3)
    const all = csvOf(trips)
    const lines = all.trim().split('\n')
    const first = [lines[0], ...lines.slice(1, 17)].join('\n') + '\n'
    const second = [lines[0], ...lines.slice(9)].join('\n') + '\n'
    const s = snapshotOf([[first, 'one.csv', 'Sim A'], [second, 'two.csv', 'Sim A']], { flat: true }).snap
    const m = intelligenceModel({ snap: s, obs: [], historyId: H, mode: 'legacy' })
    expect(m.sessions).toHaveLength(12)
    expect(m.sessions.reduce((a, x) => a + x.n, 0)).toBe(24)
  })
})

describe('9. archived evaluation histories', () => {
  it('only the open history\'s sessions and observations are read', () => {
    const obs = baseSessions.flatMap((s) => ratings(s, { focus: 7, sleep: 7, stress: 3 }, { h: H2, e: E2 }))
    // the archived history H2 is open: its own observations link; the current history's do not
    const archived = intelligenceModel({ snap: { ...base, history: { label: 'Old eval', archived: true } }, obs: [...obs, ...goodObs], historyId: H2, evalId: E2, mode: 'workspace' })
    expect(archived.history.archived).toBe(true)
    expect(archived.sessions.every((s) => s.link.fields.stress.value === 3)).toBe(true)
  })
})

describe('10 & 11. gross-only records; supplied, estimated and unknown fees', () => {
  it('without fees, net stays unknown and no group net is shown', () => {
    const m = model(base, goodObs)
    expect(m.sessions.every((s) => s.net.kind === 'unknown')).toBe(true)
    expect(cmpOf(m, 'readiness-stress').cmp.groups.every((g) => g.net.meanCents === null && g.net.supplied === 0)).toBe(true)
  })
  it('typed day fees give a supplied net per day; a group mean only when every session has one', () => {
    const fees = Object.fromEntries(DAYS.slice(0, 11).map((d) => [d, 500]))
    const m = model(snap1(plan(DAYS, (d) => (STRESSED.has(d) ? -2 : 3)), { dayFees: fees }), goodObs)
    const s0 = m.sessions[0]
    expect(s0.net).toEqual({ kind: 'net', cents: s0.grossCents - 500 })
    expect(m.sessions[11].net.kind).toBe('unknown')
    const groups = cmpOf(m, 'readiness-stress').cmp.groups
    const full = groups.find((g) => !g.sessions.includes(m.sessions[11].key))
    const part = groups.find((g) => g.sessions.includes(m.sessions[11].key))
    expect(full.net.meanCents).toBe(full.meanCents - 500)
    expect(part.net).toMatchObject({ supplied: 5, of: 6, meanCents: null })
  })
  it('a commission-rate estimate is kept apart, never called net', () => {
    const rate = buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: 250, den: 1 }, id: 'fr-000000000009', approvedAt: '2026-11-01T00:00:00.000Z' })
    const m = model(snap1(plan(DAYS, () => 3), { rates: [rate] }), [])
    expect(m.sessions[0].net.kind).toBe('estimated')
    expect(m.coverage.net).toMatchObject({ supplied: 0, estimated: 12 })
  })
})

describe('12. incomplete or unproven round trips', () => {
  it('without flat checks the export\'s first and last day are not complete and are left out, by name', () => {
    const m = intelligenceModel({ snap: snap1(plan(DAYS, (d) => (STRESSED.has(d) ? -2 : 3)), { flat: false }), obs: goodObs, historyId: H, evalId: E, mode: 'workspace' })
    expect(m.coverage.complete).toBe(10)
    const c = cmpOf(m, 'readiness-stress')
    expect(c.cmp.n).toBe(10)
    expect(c.cmp.excluded.find((x) => /not every round trip in the session is proven/.test(x.reason)).n).toBe(2)
  })
})

describe('13. sessions with a genuine zero result', () => {
  it('a scratch session is a real $0, counted as flat — not missing', () => {
    const m = model(snap1(plan(DAYS, () => 0)), [])
    expect(m.sessions[0]).toMatchObject({ grossCents: 0, scratches: 2, complete: true })
    const c = cmpOf(m, 'timing-window')
    expect(c.cmp.groups[0]).toMatchObject({ n: 12, flat: 12 })
  })
})

describe('14. conflicting sources and declarations', () => {
  it('a Log-trade snapshot that disagrees with this device\'s log is a conflict, excluded', () => {
    const s = baseSessions[0]
    const journal = [{ id: 'j', ts: new Date(s.firstEntryMs - 10 * MIN).toISOString(), inputsSnapshot: { provenanceVersion: 2, tradeDate: s.day, readinessEntered: { focus: 7, stress: 9, sleep: 7 }, regimeSignals: {}, atr: {} } }]
    const m = intelligenceModel({ snap: base, obs: goodObs, journal, historyId: H, evalId: E, mode: 'workspace' })
    expect(m.sessions[0].link.fields.stress.status).toBe('conflict')
    expect(m.sessions[0].link.gate).toBeNull()
  })
  it('a declaration is shown with its status; a missing plan answer is never "followed"', () => {
    const m = model(base, goodObs, { declarations: { [DAYS[0]]: { declaration: { status: 'reopened' } } }, dayNotes: { [`Sim A|${DAYS[1]}`]: { plan: 'no', text: '', atMs: 1 } } })
    expect(m.sessions[0].declaration).toEqual({ status: 'reopened', accountsOnDate: 1 })
    expect(m.sessions[1].plan).toBe('no')
    const c = cmpOf(m, 'discipline-plan')
    expect(c.cmp.groups.map((g) => g.n)).toEqual([0, 1])
    expect(c.cmp.excluded[0]).toMatchObject({ reason: 'no plan answer in the day note', n: 11 })
  })
  it('rule answers come only from confirmed Journal trades, and a partly answered session is left out', () => {
    // a stored CSV round trip (csvJournalDoc's shape), confirmed through the real confirmation path
    const rec = (syncId) => ({ id: syncId, source: 'tradovate-csv', ts: '2026-10-28T14:05:00.000Z', accountLabel: 'Sim A', attribution: 'csv-label', accountId: null, instrument: 'ESZ6', direction: 'long', setupTag: '', importedTripKey: 'k', importedFillIds: ['1', '2'], sizeSuggestion: { stopPts: null, contracts: 1 }, roundTrip: { entryAvg: 6000, exitAvg: 6003, grossPnl: 150, commission: null, stopPrice: null, qty: 1, maxPosition: 1, entryTs: '2026-10-28T14:00:00.000Z', exitTs: '2026-10-28T14:05:00.000Z' }, outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null }, outcomeRecorded: false, csvSource: { syncId, fingerprint: 'fp-' + syncId, tradingDay: '2026-10-28' } })
    const confirmed = (e, yes) => { const v = validateCsvConfirm(e, { ruleAdherence: yes }); if (!v.ok) throw new Error(JSON.stringify(v.errors)); return { ...e, ...confirmPatch(v.value, nextRevision(e)) } }
    const [s0, s1] = baseSessions
    const journal = [confirmed(rec(s0.syncIds[0]), true), confirmed(rec(s0.syncIds[1]), false), confirmed(rec(s1.syncIds[0]), true), rec(s1.syncIds[1])]
    const m = model(base, goodObs, { journal })
    expect(m.sessions[0].rules).toEqual({ yes: 1, no: 1, answered: 2, of: 2 })
    expect(m.sessions[1].rules).toMatchObject({ answered: 1, of: 2 }) // the unconfirmed one gives no answer
    const c = cmpOf(m, 'discipline-rules')
    expect(c.cmp.groups.map((g) => g.n)).toEqual([0, 1])
    expect(c.cmp.excluded.map((x) => [x.reason, x.n])).toEqual([['not every round trip has a rule answer', 1], ['no rule answers (round trips not confirmed in the Journal)', 10]])
  })
})

describe('15. DST and the 18:00 ET roll', () => {
  it('an evening trade belongs to the next trade date, and a rating made after 18:00 is pre-trade for it', () => {
    const day = '2026-11-02' // calendar date of the fills (after the 2026-11-01 DST change)
    const s = snap1([{ day, atMin: 18 * 60 + 40, hold: 3, dir: 'long', pts: 2 }])
    const sess = sessionsOf(block(s))[0]
    expect(sess.day).toBe('2026-11-03')
    expect(tradingDayOf(sess.firstEntryMs)).toBe('2026-11-03')
    const at = sess.firstEntryMs - 20 * MIN // 18:20 ET on 11-02 = trade date 11-03
    expect(tradingDayOf(at)).toBe('2026-11-03')
    const l = linkSession(sess, { obs: [{ f: 'focus', v: 6, at, d: '2026-11-03', h: H, e: E }], historyId: H, evalId: E, mode: 'workspace' })
    expect(l.fields.focus.status).toBe('pre-trade')
    // a rating stamped for the PREVIOUS trade date (before 18:00) is not this session's
    const old = linkSession(sess, { obs: [{ f: 'focus', v: 6, at: sess.firstEntryMs - 60 * MIN, d: '2026-11-02', h: H, e: E }], historyId: H, evalId: E, mode: 'workspace' })
    expect(old.fields.focus.status).toBe('none')
  })
  it('sessions either side of the DST change keep their own first-entry ET time', () => {
    const m = model(base, [])
    const before = m.sessions.find((x) => x.day === '2026-10-30'), after = m.sessions.find((x) => x.day === '2026-11-02')
    expect(before.firstEntryEtMin).toBe(10 * 60 + 5)
    expect(after.firstEntryEtMin).toBe(10 * 60 + 5)
  })
})

describe('16. local history absent on another device', () => {
  it('no observation log: every readiness answer is "not recorded", and the Lab says why', () => {
    const m = model(base, [])
    expect(m.coverage.readiness.none).toBe(12)
    expect(UNAVAILABLE.map((u) => u.id)).toEqual(expect.arrayContaining(['other-device', 'readiness-past', 'market-past', 'mae', 'trade-net', 'cause']))
  })
})

describe('17. backup and restore', () => {
  it('a restored (re-identified) history does not inherit another history\'s observations', () => {
    const m = intelligenceModel({ snap: base, obs: goodObs, historyId: 'h-cccccccc', evalId: E2, mode: 'workspace' })
    expect(m.coverage.readiness.none).toBe(12)
  })
  it('the log survives a write and read; an altered log is reported, never used', () => {
    const raw = logRecord(goodObs)
    expect(readLog(raw)).toEqual({ obs: goodObs, invalid: false })
    expect(readLog(raw.replace('"v":8', '"v":3'))).toMatchObject({ invalid: true, obs: [] })
    expect(readLog('{bad')).toMatchObject({ invalid: true })
    expect(obsLogKey('not a scope!')).toBeNull()
  })
})

describe('18. small samples', () => {
  it('4 + 4 sessions: not enough evidence — counts shown, money withheld, no direction', () => {
    const days = DAYS.slice(0, 8)
    const s = snap1(plan(days, (d) => (STRESSED.has(d) ? -2 : 3)))
    const obs = sessionsOf(block(s)).flatMap((x) => ratings(x, { focus: 7, sleep: 7, stress: STRESSED.has(x.day) ? 8 : 3 }))
    const c = cmpOf(model(s, obs), 'readiness-stress')
    expect(c.cmp.status).toBe('insufficient')
    expect(c.cmp.groups.map((g) => g.n)).toEqual([4, 4])
    expect(c.cmp.groups.every((g) => g.meanCents === null && g.tooFew)).toBe(true)
    expect(c.dir).toBeNull()
    expect(c.statement.text).toMatch(/^Not enough evidence yet\./)
  })
  it('a large group beside a tiny one is still not a comparison', () => {
    const cmp = compareSessions(baseSessions, (x) => ({ group: x.day === DAYS[0] ? 'b' : 'a' }), [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }])
    expect(cmp.status).toBe('insufficient')
  })
  it('long vs short needs 10 counted round trips over 5 days per side', () => {
    const m = model(base, [])
    expect(m.trades.sides.status).toBe('ok')
    expect(m.trades.sides.groups.map((g) => g.n)).toEqual([12, 12])
    const small = model(snap1(plan(DAYS.slice(0, 4), () => 3)), [])
    expect(small.trades.sides.status).toBe('insufficient')
  })
})

describe('mixed instruments are never pooled', () => {
  it('MES sessions are left out of an ES comparison and named', () => {
    const trips = [...plan(DAYS.slice(0, 10), () => 3), ...plan(DAYS.slice(10), () => 30, { symbol: 'MESZ6' })]
    const m = model(snap1(trips), [])
    expect(m.coverage.root).toBe('ES')
    const c = cmpOf(m, 'timing-window')
    expect(c.cmp.excluded.find((x) => /another contract \(MES/.test(x.reason)).n).toBe(2)
  })
})

describe('the device observation log', () => {
  const T = Date.parse('2026-11-16T14:00:00Z') // 09:00 ET, trade date 2026-11-16
  const day = '2026-11-16'
  it('logs each new value once, with the instant it was entered; a reload logs nothing', () => {
    const entries = { focus: makeEntry(7, T), stress: makeEntry(3, T + 1000) }
    const a = observeEntries([], { entries, tradeDate: day, historyId: H, evalId: E, nowMs: T + 5000 })
    expect(a).toEqual([{ f: 'focus', v: 7, at: T, d: day, h: H, e: E }, { f: 'stress', v: 3, at: T + 1000, d: day, h: H, e: E }])
    expect(observeEntries(a, { entries, tradeDate: day, historyId: H, evalId: E, nowMs: T + 9000 })).toBe(a)
    const b = observeEntries(a, { entries: { ...entries, stress: makeEntry(8, T + 7000) }, tradeDate: day, historyId: H, evalId: E, nowMs: T + 7000 })
    expect(b.at(-1)).toEqual({ f: 'stress', v: 8, at: T + 7000, d: day, h: H, e: E })
    const c = observeEntries(b, { entries: { focus: entries.focus }, tradeDate: day, historyId: H, evalId: E, nowMs: T + 9000 })
    expect(c.at(-1)).toEqual({ f: 'stress', v: null, at: T + 9000, d: day, h: H, e: E })
  })
  it('a confirmed VIX feed close keeps its source and close; a typed bucket is "user"', () => {
    const feed = { vix: makeEntry('NORMAL', T), vixSource: makeEntry('feed', T), vixFeedClose: makeEntry('17.42|2026-11-13|close', T) }
    expect(observeEntries([], { entries: feed, tradeDate: day, historyId: H, nowMs: T })[0]).toEqual({ f: 'vix', v: 'NORMAL', at: T, d: day, h: H, e: null, src: 'feed', close: '17.42|2026-11-13|close' })
    const typed = { vix: makeEntry('HIGH', T), vixSource: makeEntry('user', T) }
    expect(observeEntries([], { entries: typed, tradeDate: day, historyId: H, nowMs: T })[0]).toMatchObject({ v: 'HIGH', src: 'user' })
  })
  it('entries of another trade date, unreadable values and a typed 0 are not observations', () => {
    const entries = { focus: makeEntry(7, T - 86400000 * 3), atr: makeEntry(0, T), sleep: makeEntry(11, T) }
    expect(observeEntries([], { entries, tradeDate: day, historyId: H, nowMs: T })).toEqual([])
    expect(okObservation({ f: 'focus', v: 7.5, at: T, d: day, h: null, e: null })).toBe(false)
  })
})

describe('independent review fixes (2026-11-16)', () => {
  const T = Date.parse('2026-11-16T13:00:00Z') // 08:00 ET
  const day = '2026-11-16'
  it('H1: a same-day switch to another history never back-dates the rating into it', () => {
    const entries = { focus: makeEntry(7, T) }
    const a = observeEntries([], { entries, tradeDate: day, historyId: H, evalId: E, nowMs: T + 1000 })
    const switchAt = T + 4 * 3600000 // 12:00 ET: "Start fresh account"
    const b = observeEntries(a, { entries, tradeDate: day, historyId: H2, evalId: E2, nowMs: switchAt })
    expect(b.at(-1)).toEqual({ f: 'focus', v: 7, at: switchAt, d: day, h: H2, e: E2 })
    // a session of the new history that began at 11:00 does NOT get the 08:00 rating as pre-trade
    const s = { day, firstEntryMs: T + 3 * 3600000 }
    expect(linkSession(s, { obs: b, historyId: H2, evalId: E2, mode: 'workspace' }).fields.focus.status).toBe('after-start')
    // the first history keeps its own 08:00 observation
    expect(linkSession(s, { obs: b, historyId: H, evalId: E, mode: 'workspace' }).fields.focus).toMatchObject({ status: 'pre-trade', at: T })
  })
  it('M2: a tie in the mean or the median is not a consistent difference', () => {
    const mk = (a, b) => ({ status: 'ok', groups: [{ key: 'a', ...a }, { key: 'b', ...b }] })
    const { direction } = compareMod
    expect(direction(mk({ meanCents: 100, medianCents: 50 }, { meanCents: 100, medianCents: 90 }), 'a', 'b')).toBe('mixed')
    expect(direction(mk({ meanCents: 100, medianCents: 50 }, { meanCents: 200, medianCents: 50 }), 'a', 'b')).toBe('mixed')
    expect(direction(mk({ meanCents: 100, medianCents: 50 }, { meanCents: 200, medianCents: 60 }), 'a', 'b')).toBe('higher')
    expect(direction(mk({ meanCents: 100, medianCents: 50 }, { meanCents: 100, medianCents: 50 }), 'a', 'b')).toBe('none')
  })
  it('M1: without evaluations and with several histories on the device, plan answers are shown but never compared', () => {
    const notes = Object.fromEntries(DAYS.map((d) => [`Sim A|${d}`, { plan: STRESSED.has(d) ? 'no' : 'yes', text: '', atMs: 1 }]))
    const shared = intelligenceModel({ snap: base, obs: [], historyId: H, mode: 'legacy', dayNotes: notes, notesShared: true })
    expect(shared.sessions[0].plan).toBe('yes')
    const c = shared.comparisons.find((x) => x.id === 'discipline-plan')
    expect(c.cmp.status).toBe('empty')
    expect(c.cmp.excluded[0].reason).toMatch(/not tied to one account history/)
    const own = intelligenceModel({ snap: base, obs: [], historyId: H, mode: 'legacy', dayNotes: notes })
    expect(own.comparisons.find((x) => x.id === 'discipline-plan').cmp.status).toBe('ok')
  })
  it('L5: in legacy mode a date-only snapshot neither overrides nor conflicts with a log value linked by history', () => {
    const s = baseSessions[0]
    const obs = ratings(s, { focus: 7, stress: 3, sleep: 7 }, { e: null })
    const journal = [{ id: 'j', ts: new Date(s.firstEntryMs - 5 * MIN).toISOString(), inputsSnapshot: { provenanceVersion: 2, tradeDate: s.day, readinessEntered: { focus: 2, stress: 9, sleep: 2 }, regimeSignals: {}, atr: {} } }]
    const m = intelligenceModel({ snap: base, obs, journal, historyId: H, mode: 'legacy' })
    expect(m.sessions[0].link.fields.stress).toMatchObject({ status: 'pre-trade', value: 3, basis: 'history' })
  })
  it('L4: a feed VIX without a recorded close is not counted as a confirmed close', () => {
    const s = baseSessions[0]
    const journal = [{ id: 'j', ts: new Date(s.firstEntryMs - 5 * MIN).toISOString(), inputsSnapshot: { provenanceVersion: 2, tradeDate: s.day, readinessEntered: {}, regimeSignals: { vixBucket: 'LOW' }, vixSource: 'feed', atr: {} } }]
    const m = intelligenceModel({ snap: base, obs: [], journal, historyId: H, evalId: E, mode: 'workspace' })
    expect(m.coverage.market).toMatchObject({ vix: 1, vixFeed: 0 })
  })
})

describe('final review M-A: pre-trade means before the first trade of the DAY (any label)', () => {
  it('a rating made after another label already traded is not pre-trade for the later label', () => {
    const day = DAYS[0]
    const two = snapshotOf([[csvOf([{ day, atMin: 9 * 60 + 30, hold: 3, dir: 'long', pts: 1 }]), 'x.csv', 'Sim X'], [csvOf([{ day, atMin: 10 * 60 + 30, hold: 3, dir: 'long', pts: 1 }], 900000000000), 'y.csv', 'Sim Y']], { flat: true }).snap
    const y = sessionsOf(block(two, 'Sim Y'))[0]
    const at = y.firstEntryMs - 30 * MIN // 10:00 ET: after X's 09:30 trade, before Y's 10:30 trade
    const obs = ['focus', 'stress', 'sleep'].map((f) => ({ f, v: 6, at, d: day, h: H, e: E }))
    const m = intelligenceModel({ snap: two, account: 'Sim Y', obs, historyId: H, evalId: E, mode: 'workspace' })
    expect(m.sessions[0]).toMatchObject({ otherLabelFirst: true })
    expect(m.sessions[0].link.fields.stress.status).toBe('after-start')
  })
})

describe('isolation', () => {
  it('the history state used for the snapshot carries no other user\'s data (the model reads only what it is given)', () => {
    const s = historyOf([[csvOf(plan(DAYS.slice(0, 2), () => 1)), 'a.csv', 'Sim A']])
    expect(Object.keys(s.lotImports).every((k) => k.startsWith('Sim A::'))).toBe(true)
  })
})
