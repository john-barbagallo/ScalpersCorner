// S7 Trade Ideas — selective grouping, stable identity, idea-level figures and the repeated-attempt study, on the
// SYNTHETIC case studies (src/test/fixtures/review/s7Cases.js). Cases A–H of the S7 brief.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState, setDecisions } from './store.js'
import { deriveLab } from './index.js'
import {
  confirmIdea, splitIdea, markIndependent, mergeIntoIdea, mergeIdeas, moveAttempt, removeFromIdea, compatibleIdeas,
  annotateIdea, annotateTrip, ideaOfTrip, dissolveIdea, MAX_TEXT,
} from './ideas.js'
import { ideaStats } from './analytics.js'
import { ideaDetail, reentryStudy, NET_UNAVAILABLE, IDEA_R_UNAVAILABLE, IDEA_METRICS_VERSION } from './ideaMetrics.js'
import { prepareArchive, parseArchive } from './archive.js'
import { openLocalHistory, loadLocal, writeLocal } from './localHistory.js'
import { importText, syntheticState } from '../test/fixtures/review/fixtures.js'
import { s7Csv, otherAccountCsv, ACCOUNT } from '../test/fixtures/review/s7Cases.js'

const base = () => {
  let s = importText(emptyState(), s7Csv(), { fileName: 's7.csv', accountLabel: ACCOUNT }).state
  s = importText(s, otherAccountCsv(), { fileName: 'other.csv', accountLabel: 'Eval B' }).state
  return s
}
const S0 = base()
const L0 = deriveLab(S0)
const T = L0.tripsByKey
const es = L0.trips.filter((t) => t.accountLabel === ACCOUNT && t.symbol === 'ESZ6')
const at = (hhmm) => es.find((t) => new Date(t.entryMs).toISOString().slice(11, 16) === hhmm).tripKey // UTC (EDT +4)
const A = ['14:05', '14:09', '14:15', '14:36'].map(at) // 10:05 … 10:36 ET
const B = ['15:00', '15:02'].map(at)
const C = ['17:10', '17:40'].map(at)
const D = at('18:20')
const MES = L0.trips.find((t) => t.symbol === 'MESZ6').tripKey
const OTHER = L0.trips.find((t) => t.accountLabel === 'Eval B').tripKey
const D0 = S0.decisions
const must = (r) => { expect(r.error).toBeNull(); return r.decisions }
const detail = (d, id) => ideaDetail(ideaStats(d.ideas[id], T, d.tripNotes), T)

describe('the fixture is what the cases need', () => {
  it('reconciles; every attempt is one reconstructed round trip with its own gross', () => {
    expect(L0.recon.ok).toBe(true)
    expect(A.map((k) => T[k].grossCents)).toEqual([-7500, -5000, 32500, -5000])
    expect(B.map((k) => T[k].grossCents)).toEqual([-7500, -6250])
    expect((T[B[1]].entryMs - T[B[0]].exitMs) / 1000).toBe(8)
    expect(C.map((k) => T[k].grossCents)).toEqual([15000, 10000])
  })
  it('suggestions only — nothing is grouped until confirmed', () => {
    expect(L0.suggestions.map((s) => s.tripKeys)).toEqual([A, B, C])
    expect(D0.ideas).toEqual({})
    expect(L0.analytics.study.ideas).toBe(0)
    expect(L0.analytics.overview.unreviewedTrips).toBe(L0.trips.length)
  })
})

describe('Case A — four same-direction attempts; selective confirmation', () => {
  it('confirms only the selected attempts; the unselected one stays unreviewed and is still suggested on its own terms', () => {
    const d = must(confirmIdea(D0, A.slice(0, 3), T))
    expect(d.ideas.I1.tripKeys).toEqual(A.slice(0, 3))
    expect(ideaOfTrip(d, A[3])).toBeNull()
    const lab = deriveLab(setDecisions(S0, d))
    expect(lab.suggestions.some((s) => s.tripKeys.includes(A[3]))).toBe(false) // a group of one is not suggested
    expect(lab.analytics.overview.unreviewedTrips).toBe(L0.trips.length - 3)
  })
  it('idea figures: running total, losses before the final attempt, cost of the unsuccessful attempts (gross only)', () => {
    const d = must(confirmIdea(D0, A, T))
    const x = detail(d, 'I1')
    expect(x).toMatchObject({
      attempts: 4, sessionCheckTrades: 4, grossCents: 15000, winningAttempts: 1, losingAttempts: 3, scratchAttempts: 0,
      firstResultCents: -7500, laterResultsCents: [-5000, 32500, -5000], cumulativeCents: [-7500, -12500, 20000, 15000],
      lossesBeforeFinalCents: -12500, unsuccessfulCostCents: -17500, elapsedMin: 35, largestPosition: 1,
      knownFeesCents: null, netCents: null, netUnavailable: NET_UNAVAILABLE, ideaR: null, ideaRUnavailable: IDEA_R_UNAVAILABLE,
    })
    expect(x.gapsMin).toEqual([2.5, 3, 5])
  })
  it('per-attempt R is never added into an idea R, even when every attempt has a planned stop', () => {
    let d = must(confirmIdea(D0, A, T))
    for (const k of A) d = must(annotateTrip(d, k, { plannedStop: String(T[k].entryAvg - 2) }))
    const s = ideaStats(d.ideas.I1, T, d.tripNotes)
    expect(s.attempts.every((a) => a.r != null)).toBe(true)
    expect(detail(d, 'I1').ideaR).toBeNull()
  })
})

describe('Case B — two losing shorts 8 seconds apart', () => {
  it('a rapid re-entry after a loss is visible in the study, with its sample size', () => {
    const d = must(confirmIdea(D0, B, T))
    const st = reentryStudy(deriveLab(setDecisions(S0, d)).analytics.ideas, T)
    expect(st.q5).toEqual({ reentries: 1, medianGapMin: 8 / 60 })
    expect(st.q6.byReentry[0]).toMatchObject({ key: 'rapid', reentries: 1, ideas: 1, wins: 0, totalCents: -6250, building: true })
    expect(st.q2).toMatchObject({ ideas: 1, improved: 0, worsened: 1 })
  })
})

describe('Case C — two winners: one thesis or two is the owner’s call', () => {
  it('both choices are possible and neither is made for him', () => {
    expect(L0.suggestions[2].reason).toMatch(/2 consecutive long trades/)
    const one = must(confirmIdea(D0, C, T))
    expect(Object.keys(one.ideas)).toEqual(['I1'])
    let two = must(markIndependent(D0, C[0], T))
    two = must(markIndependent(two, C[1], T))
    expect(Object.values(two.ideas).map((i) => i.tripKeys)).toEqual([[C[0]], [C[1]]])
  })
})

describe('Case D — a trade whose reason is not remembered', () => {
  it('stays unreviewed (no setup is invented) and still counts in every trade total', () => {
    const d = must(confirmIdea(D0, A, T))
    const lab = deriveLab(setDecisions(S0, d))
    expect(ideaOfTrip(d, D)).toBeNull()
    expect(lab.analytics.overview.totalCents).toBe(L0.analytics.overview.totalCents)
  })
})

describe('never across accounts, contracts or directions', () => {
  it('confirm, merge, move and the compatible-idea lists all refuse it', () => {
    expect(confirmIdea(D0, [A[0], MES], T).error).toMatch(/different contracts/)
    expect(confirmIdea(D0, [A[0], OTHER], T).error).toMatch(/different accounts/)
    expect(confirmIdea(D0, [A[0], D], T).error).toMatch(/one direction/)
    let d = must(confirmIdea(D0, A, T)) // I1 long
    d = must(confirmIdea(d, [D], T)) // I2 short
    d = must(confirmIdea(d, [MES], T)) // I3 MES
    expect(mergeIdeas(d, ['I1', 'I2'], T).error).toMatch(/one direction/)
    expect(mergeIdeas(d, ['I1', 'I3'], T).error).toMatch(/different contracts/)
    expect(moveAttempt(d, D, 'I1', T).error).toMatch(/one direction/)
    expect(moveAttempt(d, OTHER, 'I1', T).error).toMatch(/different accounts/)
    expect(compatibleIdeas(d, [D], T)).toEqual([])
    expect(compatibleIdeas(d, [C[0]], T)).toEqual(['I1'])
    expect(compatibleIdeas(d, d.ideas.I1.tripKeys, T)).toEqual([])
  })
})

describe('Case E — split, with stable identity', () => {
  it('the earlier part keeps the id and the text; the later part is a new idea', () => {
    let d = must(confirmIdea(D0, A, T))
    d = must(annotateIdea(d, 'I1', { thesis: 'long from the overnight low', setupTag: 'Support bounce' }))
    d = must(splitIdea(d, 'I1', 2))
    expect(d.ideas.I1).toMatchObject({ tripKeys: A.slice(0, 2), thesis: 'long from the overnight low' })
    expect(d.ideas.I2).toMatchObject({ tripKeys: A.slice(2), thesis: '' })
  })
})

describe('Case F — move an attempt between ideas; merge; take out', () => {
  it('moves one attempt; both ideas keep their ids and text; trade notes travel with the trade', () => {
    let d = must(confirmIdea(D0, A.slice(0, 2), T)) // I1
    d = must(confirmIdea(d, A.slice(2), T)) // I2
    d = must(annotateIdea(d, 'I2', { thesis: 'second leg' }))
    d = must(annotateTrip(d, A[2], { entryReason: 'reclaim of 6000' }))
    d = must(moveAttempt(d, A[2], 'I1', T))
    expect(d.ideas.I1.tripKeys).toEqual(A.slice(0, 3))
    expect(d.ideas.I2).toMatchObject({ tripKeys: [A[3]], thesis: 'second leg' })
    expect(d.tripNotes[A[2]].entryReason).toBe('reclaim of 6000')
    expect(d.nextIdeaNo).toBe(3) // no id was reissued
  })
  it('refuses to empty an idea that holds text (merge keeps it instead); an idea without text is removed', () => {
    let d = must(confirmIdea(D0, A.slice(0, 3), T))
    d = must(confirmIdea(d, [A[3]], T))
    expect(must(moveAttempt(d, A[3], 'I1', T)).ideas.I2).toBeUndefined()
    d = must(annotateIdea(d, 'I2', { note: 'chased it' }))
    expect(moveAttempt(d, A[3], 'I1', T).error).toMatch(/merge I2 into I1 instead/)
    const m = must(mergeIdeas(d, ['I2', 'I1'], T))
    expect(Object.keys(m.ideas)).toEqual(['I1']) // the idea that started first keeps its id
    expect(m.ideas.I1).toMatchObject({ tripKeys: A, note: 'chased it' })
  })
  it('an unreviewed trade can be assigned to an idea; a trade can be taken back out', () => {
    let d = must(confirmIdea(D0, A.slice(0, 3), T))
    d = must(moveAttempt(d, A[3], 'I1', T))
    expect(d.ideas.I1.tripKeys).toEqual(A)
    d = must(removeFromIdea(d, A[1]))
    expect(d.ideas.I1.tripKeys).toEqual([A[0], A[2], A[3]])
    expect(ideaOfTrip(d, A[1])).toBeNull()
    const one = must(confirmIdea(D0, [D], T))
    expect(removeFromIdea(one, D).error).toMatch(/use Dissolve/)
    expect(removeFromIdea(one, A[0]).error).toMatch(/not in an idea/)
  })
  it('a merge whose joined text would not save is refused, not cut (both merge paths)', () => {
    let d = must(confirmIdea(D0, A.slice(0, 2), T))
    d = must(confirmIdea(d, A.slice(2), T))
    d = must(annotateIdea(d, 'I1', { thesis: 'a'.repeat(300) }))
    d = must(annotateIdea(d, 'I2', { thesis: 'b'.repeat(300) }))
    expect(mergeIdeas(d, ['I1', 'I2'], T).error).toMatch(new RegExp(`thesis would be longer than ${MAX_TEXT}`))
    expect(mergeIntoIdea(d, [A[0], A[2]], T).error).toMatch(/thesis would be longer/)
  })
})

describe('Case G — repeated import and history restore', () => {
  it('re-importing the same file changes nothing; decisions and trade keys survive a save + restore exactly', () => {
    let d = must(confirmIdea(D0, A, T))
    d = must(annotateIdea(d, 'I1', { thesis: 'long from the overnight low' }))
    d = must(markIndependent(d, D, T))
    const s = setDecisions(S0, d)
    const again = importText(s, s7Csv(), { fileName: 's7-again.csv', accountLabel: ACCOUNT })
    expect(again.notice.message).toMatch(/already imported/)
    expect(again.state).toBe(s)
    const saved = prepareArchive(s, { archiveId: 'th-' + '1'.repeat(32), revision: 1, savedAt: '2026-10-21T20:00:00.000Z' }, {})
    expect(saved.error).toBeUndefined()
    const back = parseArchive(saved.text).restored.state
    expect(back.decisions).toStrictEqual(d)
    const lab = deriveLab(back)
    expect(Object.keys(lab.tripsByKey).sort()).toEqual(Object.keys(T).sort())
    expect(lab.analytics.study).toStrictEqual(deriveLab(s).analytics.study)
  })
})

describe('Case H — a stale tab cannot overwrite newer idea assignments', () => {
  it('compare-and-swap: the second writer gets a conflict and the newer copy stays', async () => {
    const idb = new IDBFactory()
    const tabA = await openLocalHistory(idb, 'tcrl-preview')
    const tabB = await openLocalHistory(idb, 'tcrl-preview')
    const meta = (rev) => ({ archiveId: 'th-' + '2'.repeat(32), revision: rev, savedAt: '2026-10-21T20:00:00.000Z' })
    const s1 = setDecisions(S0, must(confirmIdea(D0, A, T)))
    const p1 = prepareArchive(s1, meta(1), {})
    const w1 = await writeLocal(tabA.db, { expectedRevision: 0, archiveText: p1.text, archiveId: p1.archive.archiveId, archiveRevision: 1, payloadSha256: p1.archive.manifest.payloadSha256, savedAt: 'a1' })
    expect(w1.ok).toBe(true)
    // tab A splits the idea (newer); tab B, which loaded revision 1, then tries to save its older view (dissolved)
    const s2 = setDecisions(S0, must(splitIdea(s1.decisions, 'I1', 2)))
    const p2 = prepareArchive(s2, meta(2), {})
    expect((await writeLocal(tabA.db, { expectedRevision: 1, archiveText: p2.text, archiveId: p2.archive.archiveId, archiveRevision: 2, payloadSha256: p2.archive.manifest.payloadSha256, savedAt: 'a2' })).ok).toBe(true)
    const stale = setDecisions(S0, must(dissolveIdea(s1.decisions, 'I1')))
    const p3 = prepareArchive(stale, meta(2), {})
    const w3 = await writeLocal(tabB.db, { expectedRevision: 1, archiveText: p3.text, archiveId: p3.archive.archiveId, archiveRevision: 2, payloadSha256: p3.archive.manifest.payloadSha256, savedAt: 'b2' })
    expect(w3).toMatchObject({ ok: false, reason: 'conflict' })
    const cur = await loadLocal(tabA.db)
    expect(parseArchive(cur.record.archiveText).restored.state.decisions).toStrictEqual(s2.decisions)
  })
})

describe('the repeated-attempt study', () => {
  const all = () => {
    let d = must(confirmIdea(D0, A, T))
    d = must(confirmIdea(d, B, T))
    d = must(markIndependent(d, C[0], T))
    d = must(markIndependent(d, C[1], T))
    d = must(annotateIdea(d, 'I1', { setupTag: 'Support bounce' }))
    d = must(annotateIdea(d, 'I3', { setupTag: '  support   BOUNCE ' }))
    return deriveLab(setDecisions(S0, d)).analytics.study
  }
  it('answers each question descriptively, with idea counts and the small-sample flag', () => {
    const st = all()
    expect(st.version).toBe(IDEA_METRICS_VERSION)
    expect(st.ideas).toBe(4)
    expect(st.building).toBe(true)
    expect(st.q1).toMatchObject({ ideas: 4, firstAttemptWins: 2, rate: 0.5 })
    expect(st.q2).toMatchObject({ ideas: 2, improved: 0, worsened: 2 })
    expect(st.q3.map((r) => [r.ideas, r.totalCents])).toEqual([[4, -7500 - 7500 + 15000 + 10000], [2, -12500 - 13750], [1, 20000]])
    expect(st.q3b).toMatchObject({ ideas: 2, better: 1, worse: 1, totalLaterCents: 22500 - 6250 })
    expect(st.q4).toMatchObject({ ideas: 1, totalCents: -12500 })
    expect(st.q7.map((r) => [r.key, r.ideas])).toEqual([['long', 3], ['short', 1]])
    expect(st.q8.window.map((r) => [r.key, r.ideas])).toEqual([['in', 4], ['out', 0]])
    expect(st.q9.map((r) => [r.label, r.ideas])).toEqual([['Support bounce', 2], ['Not recorded', 2]])
    expect(st.q10.map((r) => r.key)).toEqual(['2026-10'])
  })
  it('an idea holding a provisional round trip is left out of every attempt figure', () => {
    const s = syntheticState()
    const lab = deriveLab(s)
    const tied = lab.suggestions.find((g) => g.tripKeys.some((k) => lab.tripsByKey[k].provisional))
    const d = must(confirmIdea(s.decisions, tied.tripKeys, lab.tripsByKey))
    const after = deriveLab(setDecisions(s, d))
    const x = ideaDetail(after.analytics.ideas[0], after.tripsByKey)
    expect(x).toMatchObject({ sequenced: false, cumulativeCents: null, unsuccessfulCostCents: null, winningAttempts: null })
    expect(after.analytics.study).toMatchObject({ ideas: 0, excludedIdeas: 1 })
  })
})

describe('discipline integrity — ideas cannot reach the Session Check', () => {
  const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  it('no engine, session, account or cockpit-shell module imports the idea modules', () => {
    const offenders = []
    for (const d of ['engine', 'session', 'account', 'ui/shell']) {
      for (const f of walk(path.join(SRC, d)).filter((x) => /\.(js|jsx)$/.test(x) && !/\.test\./.test(x))) {
        if (/from\s+['"][^'"]*review\/(ideas|ideaMetrics|analytics|index)(\.js)?['"]/.test(fs.readFileSync(f, 'utf8'))) offenders.push(f)
      }
    }
    expect(offenders).toEqual([])
  })
  it('an idea of three attempts is three trades', () => {
    const d = must(confirmIdea(D0, A.slice(0, 3), T))
    expect(detail(d, 'I1')).toMatchObject({ attempts: 3, sessionCheckTrades: 3 })
  })
})

describe('review fixes (financial M2, L1, L2; UX M1)', () => {
  it('an idea waiting for a trade that is not imported has no attempt order: excluded from the study, not renumbered', () => {
    let d = must(confirmIdea(D0, [C[1]], T))
    d = { ...d, ideas: { ...d.ideas, I1: { ...d.ideas.I1, tripKeys: [`${ACCOUNT}|ESZ6|1|2`, C[1]] } } } // as a package loaded before its CSV
    const lab = deriveLab(setDecisions(S0, d))
    const x = ideaDetail(lab.analytics.ideas[0], lab.tripsByKey)
    expect(x).toMatchObject({ sequenced: false, firstResultCents: null, reason: expect.stringMatching(/not imported/) })
    expect(lab.analytics.study).toMatchObject({ ideas: 0, excludedIdeas: 1 })
    expect(lab.analytics.study.q1.ideas).toBe(0)
  })
  it('re-entered ideas that never won are reported next to the losses-before-a-winner line', () => {
    let d = must(confirmIdea(D0, A, T))
    d = must(confirmIdea(d, B, T))
    const q4 = deriveLab(setDecisions(S0, d)).analytics.study.q4
    expect(q4).toMatchObject({ ideas: 1, totalCents: -12500, neverWonIdeas: 1, neverWonCents: -13750 })
  })
  it('setup-tag groups have distinct keys, even for a tag typed as "-" or "none"', () => {
    let d = must(markIndependent(D0, C[0], T))
    d = must(markIndependent(d, C[1], T))
    d = must(markIndependent(d, D, T))
    d = must(annotateIdea(d, 'I1', { setupTag: '-' }))
    d = must(annotateIdea(d, 'I2', { setupTag: 'none' }))
    const rows = deriveLab(setDecisions(S0, d)).analytics.study.q9
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
    expect(rows.map((r) => r.label)).toEqual(['-', 'none', 'Not recorded'])
  })
  it('a merge keeps one spelling of the same text, ignoring capitals and extra spaces', () => {
    let d = must(confirmIdea(D0, A.slice(0, 2), T))
    d = must(confirmIdea(d, A.slice(2), T))
    d = must(annotateIdea(d, 'I1', { setupTag: 'ORB' }))
    d = must(annotateIdea(d, 'I2', { setupTag: ' orb ' }))
    expect(must(mergeIdeas(d, ['I1', 'I2'], T)).ideas.I1.setupTag).toBe('ORB')
    d = must(annotateIdea(d, 'I1', { thesis: '   ' }))
    d = must(annotateIdea(d, 'I2', { thesis: 'x' }))
    expect(must(mergeIdeas(d, ['I1', 'I2'], T)).ideas.I1.thesis).toBe('x') // whitespace-only text is not joined
  })
})
