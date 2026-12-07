// V1.1 CSV trade confirmation: state, validation, money/R, duplicates and the unified analytics. Synthetic data only.
import { describe, it, expect } from 'vitest'
import { csvConfirmState, isConfirmedCsv, unresolvedLookAlikes, csvAwaiting, plannedRiskUsdOf, hasRequiredAdherence } from './csvConfirmState.js'
import { validateCsvConfirm, confirmPatch, duplicatePatch, confirmFormOf, confirmFingerprint, manualMatchesOf, unresolvedMatchesOf, csvConfirmSummary, nextRevision, csvFacts } from './csvConfirm.js'
import { trustedEntries } from './calibration.js'
import { performanceSummary } from './performance.js'
import { filteredTotals, filterJournal, EMPTY_FILTERS } from './journalFilters.js'
import { sourceMix, sourceMixText } from './sourceMix.js'
import { planCsvSync, csvJournalDoc } from './csvSync.js'
import { riskIntelligence } from '../risk/riskIntelligence.js'
import { journalDayOf, provenanceOf, sessionDiscrepancies } from '../session/sessionReconcile.js'
import { journalPnlToday } from '../account/reconcile.js'
import { deriveLab } from '../review/index.js'
import { emptyState } from '../review/store.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { BRACKETED_CSV, importText } from '../test/fixtures/review/fixtures.js'

// a stored CSV round trip (the shape csvJournalDoc writes): long 2 MES 5000.25 -> 5002.75, gross +$25.00
const csvRec = (id = 'csv-a', extra = {}) => ({
  id, source: 'tradovate-csv', ts: '2026-10-28T14:05:00.000Z', accountLabel: 'Eval-1', attribution: 'csv-label', accountId: null,
  instrument: 'MESZ6', direction: 'long', setupTag: '', importedTripKey: 'k', importedFillIds: ['1', '2'],
  sizeSuggestion: { stopPts: null, contracts: 2 },
  roundTrip: { entryAvg: 5000.25, exitAvg: 5002.75, grossPnl: 25, commission: null, stopPrice: null, qty: 2, maxPosition: 2, entryTs: '2026-10-28T14:00:00.000Z', exitTs: '2026-10-28T14:05:00.000Z' },
  outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null },
  outcomeRecorded: false,
  csvSource: { syncId: id, fingerprint: 'fp-' + id, tradingDay: '2026-10-28' },
  ...extra,
})
// apply a confirmation as the writer would (revision from the stored record)
const confirmed = (e, form) => {
  const v = validateCsvConfirm(e, form)
  if (!v.ok) throw new Error(JSON.stringify(v.errors))
  const p = confirmPatch(v.value, nextRevision(e), form.distinctFrom || [])
  return { ...e, ...p }
}
const manual = (id, extra = {}) => ({
  id, source: 'manual-entry', instrument: 'MES', instrumentRoot: 'MES', direction: 'long', tradeDate: '2026-10-28', ts: '2026-10-28T14:05:00.000Z',
  manual: { entryTs: '2026-10-28T14:00:20.000Z', exitTs: '2026-10-28T14:05:00.000Z', riskUsd: 25 },
  outcome: { resultR: 1, pnl: 25, pnlBasis: 'gross', ruleAdherence: true }, outcomeRecorded: true, ...extra,
})

describe('csvConfirmState — fail closed', () => {
  it('a synced CSV trip is unconfirmed and left out of Insights', () => {
    const e = csvRec()
    expect(csvConfirmState(e)).toBe('unconfirmed')
    expect(trustedEntries([e]).csvExcluded).toEqual([e])
  })
  it('a confirmed trip counts (trusted) — with a stop, fees and the rules answer', () => {
    const e = confirmed(csvRec(), { stop: '4999.25', fees: '2.48', ruleAdherence: true, setupTag: 'VAL reclaim' })
    expect(csvConfirmState(e)).toBe('confirmed')
    expect(trustedEntries([e]).trusted).toEqual([e])
    expect(e.outcome).toMatchObject({ pnl: 22.52, pnlBasis: 'net', resultR: 2.5, ruleAdherence: true, rSource: 'manual' })
    expect(e.csvConfirm).toMatchObject({ version: 1, fingerprint: 'fp-csv-a', revision: 1, stopPrice: 4999.25, fees: 2.48, riskPts: 1, riskUsd: 10, grossPnl: 25, netPnl: 22.52, rBasis: 'stop', duplicateOf: null })
    expect(e.setupTag).toBe('VAL reclaim')
    // the CSV's own figures are untouched
    expect(e.roundTrip).toEqual(csvRec().roundTrip)
  })
  it('without fees the P&L is the CSV gross, labelled gross; without a stop there is NO R (never 0)', () => {
    const e = confirmed(csvRec(), { ruleAdherence: false })
    expect(e.outcome).toMatchObject({ pnl: 25, pnlBasis: 'gross', resultR: null, rSource: null, ruleAdherence: false })
    expect(isConfirmedCsv(e)).toBe(true)
  })
  it('an outcome changed outside the confirmation (an older build’s outcome form) is "edited" and left out', () => {
    const e = confirmed(csvRec(), { stop: '4999.25', ruleAdherence: true })
    expect(csvConfirmState({ ...e, outcome: { ...e.outcome, pnl: 99 } })).toBe('edited')
    expect(csvConfirmState({ ...e, outcome: { ...e.outcome, resultR: 3 } })).toBe('edited')
    expect(csvConfirmState({ ...e, outcome: { ...e.outcome, ruleAdherence: false } })).toBe('edited')
    expect(csvConfirmState({ ...e, outcome: { ...e.outcome, pnlBasis: 'net' } })).toBe('edited')
    // an outcome with no confirmation at all
    expect(csvConfirmState(csvRec('x', { outcomeRecorded: true, outcome: { pnl: 10 } }))).toBe('edited')
  })
  it('a confirmation for another CSV reading (fingerprint) or an unknown version is a mismatch', () => {
    const e = confirmed(csvRec(), { ruleAdherence: true })
    expect(csvConfirmState({ ...e, csvSource: { ...e.csvSource, fingerprint: 'other' } })).toBe('mismatch')
    expect(csvConfirmState({ ...e, csvConfirm: { ...e.csvConfirm, version: 2 } })).toBe('mismatch')
  })
  it('a duplicate of a manual trade has no outcome and is left out; not "awaiting" either', () => {
    const e = { ...csvRec(), ...duplicatePatch(csvRec(), 'm1', 1) }
    expect(csvConfirmState(e)).toBe('duplicate')
    expect(e.outcomeRecorded).toBe(false)
    expect(trustedEntries([e]).csvExcluded).toEqual([e])
    expect(csvAwaiting([e, csvRec('b')]).map((x) => x.id)).toEqual(['b'])
  })
  it('non-CSV records have no CSV state', () => {
    expect(csvConfirmState(manual('m'))).toBe(null)
  })
})

describe('validateCsvConfirm', () => {
  it('requires the rules answer (no default)', () => {
    expect(validateCsvConfirm(csvRec(), {}).errors.ruleAdherence).toMatch(/follow your rules/)
  })
  it('the stop: on the tick grid, on the losing side of the CSV average entry', () => {
    expect(validateCsvConfirm(csvRec(), { stop: '4999.3', ruleAdherence: true }).errors.stop).toMatch(/multiple of 0.25/)
    expect(validateCsvConfirm(csvRec(), { stop: '5001', ruleAdherence: true }).errors.stop).toMatch(/below the average entry/)
    const short = csvRec('s', { direction: 'short', roundTrip: { ...csvRec().roundTrip, entryAvg: 5002.75, exitAvg: 5000.25 } })
    expect(validateCsvConfirm(short, { stop: '5001', ruleAdherence: true }).errors.stop).toMatch(/above the average entry/)
    expect(validateCsvConfirm(short, { stop: '5004.75', ruleAdherence: true }).value.resultR).toBe(1.25)
  })
  it('fees must be 0 or more; an R is typed only without a stop', () => {
    expect(validateCsvConfirm(csvRec(), { fees: '-1', ruleAdherence: true }).errors.fees).toBeTruthy()
    expect(validateCsvConfirm(csvRec(), { stop: '4999', resultR: '2', ruleAdherence: true }).errors.resultR).toMatch(/computed from the stop/)
    expect(validateCsvConfirm(csvRec(), { resultR: '2', ruleAdherence: true }).value).toMatchObject({ resultR: 2, rBasis: 'entered' })
    // a typed R must have the trade's sign (this long made +2.5 points); 0 stays a scratch
    expect(validateCsvConfirm(csvRec(), { resultR: '-1', ruleAdherence: true }).errors.resultR).toMatch(/cannot be negative/)
    expect(validateCsvConfirm(csvRec(), { resultR: '0', ruleAdherence: true }).ok).toBe(true)
  })
  it('the CSV prices must give its gross (else R and $ could disagree): such a record cannot be confirmed', () => {
    expect(csvFacts(csvRec('g', { roundTrip: { ...csvRec().roundTrip, grossPnl: -25 } })).error).toMatch(/do not give its gross/)
    expect(csvFacts(csvRec('h', { roundTrip: { ...csvRec().roundTrip, grossPnl: 26.25 } })).error).toBeUndefined() // within half a tick per contract
  })
  it('a record that is not MES/ES, or lacks prices, cannot be confirmed (never guessed)', () => {
    expect(csvFacts(csvRec('n', { instrument: 'ZBZ6' })).error).toMatch(/not a supported contract/)
    expect(validateCsvConfirm(csvRec('p', { roundTrip: { ...csvRec().roundTrip, grossPnl: null } }), { ruleAdherence: true }).errors.record).toMatch(/gross/)
  })
  it('ES uses $50 a point for the planned risk', () => {
    const es = csvRec('e', { instrument: 'ESZ6', roundTrip: { ...csvRec().roundTrip, qty: 1, grossPnl: 125 } })
    expect(validateCsvConfirm(es, { stop: '4998.25', ruleAdherence: true }).value).toMatchObject({ riskPts: 2, riskUsd: 100, resultR: 1.25 })
  })
  it('re-confirming: the form opens on the stored answers; the revision moves forward', () => {
    const e = confirmed(csvRec(), { stop: '4999.25', fees: '1', ruleAdherence: false, notes: 'late', tags: 'a, b' })
    expect(confirmFormOf(e)).toMatchObject({ stop: '4999.25', fees: '1', ruleAdherence: false, notes: 'late', tags: 'a, b' })
    expect(nextRevision(e)).toBe(2)
    const e2 = confirmed(e, { ...confirmFormOf(e), ruleAdherence: true })
    expect(e2.csvConfirm.revision).toBe(2)
    expect(confirmFingerprint(e2)).not.toBe(confirmFingerprint(e))
  })
  it('the fingerprint ignores the server time of the confirmation', () => {
    const e = confirmed(csvRec(), { ruleAdherence: true })
    expect(confirmFingerprint({ ...e, csvConfirm: { ...e.csvConfirm, confirmedAt: { seconds: 1 } } })).toBe(confirmFingerprint(e))
  })
})

describe('duplicates — never counted twice, never merged', () => {
  it('a manual trade starting within 2 minutes of the CSV entry, or overlapping it, is a look-alike', () => {
    const e = csvRec() // 14:00 -> 14:05
    const at = (id, en, ex, extra = {}) => manual(id, { ts: ex, manual: { entryTs: en, exitTs: ex }, ...extra })
    expect(manualMatchesOf(e, [e, manual('m1')]).map((x) => x.id)).toEqual(['m1'])
    expect(manualMatchesOf(e, [e, manual('m2', { direction: 'short' })])).toEqual([])
    // typed to the minute and misremembered by 100 s (fin review M2): still a look-alike
    expect(manualMatchesOf(e, [e, at('m4', '2026-10-28T13:58:20.000Z', '2026-10-28T13:59:00.000Z')]).map((x) => x.id)).toEqual(['m4'])
    // starts 3 minutes later but inside the CSV trade's span: overlaps
    expect(manualMatchesOf(e, [e, at('m5', '2026-10-28T14:03:00.000Z', '2026-10-28T14:09:00.000Z')]).map((x) => x.id)).toEqual(['m5'])
    // a later, separate trade
    expect(manualMatchesOf(e, [e, at('m3', '2026-10-28T14:10:00.000Z', '2026-10-28T14:20:00.000Z')])).toEqual([])
    // another instrument root
    expect(manualMatchesOf(e, [e, manual('m6', { instrument: 'ES', instrumentRoot: 'ES' })])).toEqual([])
  })
  it('fin M1: a confirmed CSV trip that looks like a manual trade is LEFT OUT of Insights until resolved', () => {
    const e = confirmed(csvRec(), { ruleAdherence: true })
    const m = manual('m1')
    expect(trustedEntries([e, m]).trusted).toEqual([m])
    expect(trustedEntries([e, m]).csvExcluded).toEqual([e])
    expect(performanceSummary([e, m], {}).scope.csvExcluded).toBe(1)
    const told = confirmed(csvRec(), { ruleAdherence: true, distinctFrom: ['m1'] })
    expect(trustedEntries([told, m]).trusted).toHaveLength(2)
  })
  it('fin L5: a confirmation whose stored money disagrees with the CSV gross or gross − fees is a mismatch', () => {
    const e = confirmed(csvRec(), { fees: '2', ruleAdherence: true })
    expect(csvConfirmState({ ...e, csvConfirm: { ...e.csvConfirm, grossPnl: 30, netPnl: 23 }, outcome: { ...e.outcome, pnl: 23 } })).toBe('mismatch')
    expect(csvConfirmState({ ...e, csvConfirm: { ...e.csvConfirm, netPnl: 24 }, outcome: { ...e.outcome, pnl: 24 } })).toBe('mismatch')
    expect(csvConfirmState({ ...e, csvConfirm: { ...e.csvConfirm, fees: null } })).toBe('mismatch')
  })
  it('fin L6: a "same trade" mark whose manual trade was deleted is listed for review', () => {
    const d = { ...csvRec(), ...duplicatePatch(csvRec(), 'gone', 1) }
    expect(csvConfirmSummary([d]).orphaned).toEqual([d])
    expect(csvConfirmSummary([d, manual('gone')]).orphaned).toEqual([])
  })
  it('a confirmed CSV trip that looks like a manual trade is flagged as possibly double counted until resolved', () => {
    const e = confirmed(csvRec(), { ruleAdherence: true })
    const m = manual('m1')
    expect(csvConfirmSummary([e, m]).doubleCounted).toHaveLength(1)
    const told = confirmed(csvRec(), { ruleAdherence: true, distinctFrom: ['m1'] })
    expect(unresolvedMatchesOf(told, [told, m])).toEqual([])
    expect(csvConfirmSummary([told, m]).doubleCounted).toEqual([])
  })
  it('the summary counts what still needs the owner', () => {
    const s = csvConfirmSummary([csvRec('a'), confirmed(csvRec('b'), { ruleAdherence: true }), csvRec('c', { outcomeRecorded: true, outcome: { pnl: 1 } })])
    expect(s.unconfirmed).toHaveLength(1); expect(s.confirmed).toHaveLength(1); expect(s.edited).toHaveLength(1); expect(s.toReview).toBe(2)
  })
  it('CSV -> Journal sync: a trade that looks like a manual trade is still offered (evidence kept), flagged as a look-alike', () => {
    const st = importText(emptyState(), BRACKETED_CSV).state
    const cands = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports }).candidates
    const c = cands[0]
    const root = /^(MES|ES)/.exec(c.symbol)[1]
    const m = manual('m1', { instrument: root, instrumentRoot: root, direction: c.direction, manual: { entryTs: new Date(c.entryMs + 30000).toISOString() } })
    const p = planCsvSync([c], [m])
    expect(p.new).toEqual([c])
    expect(p.conflicts).toEqual([])
    expect(p.lookAlikes[c.syncId].map((x) => x.id)).toEqual(['m1'])
    // written, it arrives unconfirmed: never counted, and confirming it needs the same/different answer
    const doc = { id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }) }
    expect(csvConfirmState(doc)).toBe('unconfirmed')
    expect(unresolvedLookAlikes(doc, [doc, m]).map((x) => x.id)).toEqual(['m1'])
    // another direction is a different trade
    const other = planCsvSync([c], [{ ...m, direction: c.direction === 'long' ? 'short' : 'long' }])
    expect(other.new).toHaveLength(1); expect(other.lookAlikes).toEqual({})
    // a stored CSV record of the trip is recorded as before (the synced record is never rewritten)
    const stored = { id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }) }
    expect(planCsvSync([c], [stored]).recorded).toHaveLength(1)
  })
})

describe('unified analytics', () => {
  const a = confirmed(csvRec('a'), { stop: '4999.25', fees: '2.5', ruleAdherence: true, setupTag: 'X' }) // +22.50 net, 2.5R
  const b = confirmed(csvRec('b', { direction: 'short', ts: '2026-10-28T15:05:00.000Z', roundTrip: { ...csvRec().roundTrip, entryAvg: 5002.75, exitAvg: 5003.75, grossPnl: -10, entryTs: '2026-10-28T15:00:00.000Z', exitTs: '2026-10-28T15:05:00.000Z' } }), { stop: '5004.75', fees: '2.5', ruleAdherence: false }) // -12.50 net, -0.5R
  const open = csvRec('c', { ts: '2026-10-28T16:05:00.000Z', roundTrip: { ...csvRec().roundTrip, entryTs: '2026-10-28T16:00:00.000Z' } })
  const entries = [a, b, open]
  it('Performance counts confirmed CSV trips and names the unconfirmed ones', () => {
    const s = performanceSummary(entries, { today: '2026-10-29' })
    expect(s.scope.csvExcluded).toBe(1)
    expect(s.usd).toMatchObject({ n: 2, net: 10, nGross: 0 }) // +22.50 − 12.50
    expect(s.r).toMatchObject({ n: 2 })
  })
  it('the source mix names confirmed CSV trips with their provenance', () => {
    const mix = sourceMix(trustedEntries(entries).trusted)
    expect(mix.csv).toBe(2)
    expect(sourceMixText(mix)).toMatch(/2 CSV round trips you confirmed .*not broker-verified/)
  })
  it('Risk intelligence: rule adherence and planned risk read confirmed CSV trips', () => {
    const ri = riskIntelligence({ entries, sessions: {}, limits: { maxTrades: 3, maxLosses: 2 }, riskPct: 0.01, today: '2026-10-29' })
    expect(ri.adherence).toMatchObject({ n: 2, followed: 1, broke: 1 })
    expect(ri.plannedVsRealized.n).toBe(2)
    expect(ri.plannedVsRealized.plannedRiskCents).toBe(1000 + 2000) // 1pt×2×$5 + 2pt×2×$5
    expect(ri.scope.csvExcluded).toBe(1)
    expect(plannedRiskUsdOf(a)).toBe(10)
    expect(hasRequiredAdherence(open)).toBe(false)
  })
  it('session reconciliation: a confirmed trip is the owner’s; its basis comes from the confirmation; a duplicate is not counted', () => {
    expect(provenanceOf(a)).toBe('user')
    expect(provenanceOf(open)).toBe('unverified')
    const dup = { ...csvRec('d'), ...duplicatePatch(csvRec('d'), 'm1', 1) }
    const j = journalDayOf([a, b, dup], '2026-10-28')
    expect(j.records).toBe(2)
    expect(j).toMatchObject({ netCents: 1000, netComplete: true, byProvenance: { user: 2, broker: 0, unverified: 0 } })
    // an outcome typed outside a confirmation has no basis: never assumed net
    const typed = csvRec('t', { outcomeRecorded: true, outcome: { pnl: 5 } })
    expect(journalDayOf([typed], '2026-10-28')).toMatchObject({ netN: 0, basisUnknown: 1 })
  })
  it('Journal totals and the "to confirm" filter', () => {
    expect(filteredTotals(entries).notInInsights).toBe(0) // the unconfirmed one has no outcome
    expect(filterJournal(entries, { ...EMPTY_FILTERS, status: 'toconfirm' }).map((e) => e.id)).toEqual(['c'])
  })
})

describe('V1.1 release review fixes (2026-10-30)', () => {
  it('sec M3: a "same trade" mark whose manual trade was deleted is waiting again (Insights name it)', () => {
    const d = { ...csvRec(), ...duplicatePatch(csvRec(), 'm1', 1) }
    expect(csvAwaiting([d], [d, manual('m1')])).toEqual([])
    expect(csvAwaiting([d], [d])).toEqual([d])
    expect(performanceSummary([d], { today: '2026-10-30' }).scope.csvExcluded).toBe(1)
  })
  it('fin L5: a typed R on a scratch (0 points) must be 0', () => {
    const s = csvRec('s', { roundTrip: { ...csvRec().roundTrip, exitAvg: 5000.25, grossPnl: 0 } })
    expect(validateCsvConfirm(s, { resultR: '1.5', ruleAdherence: true }).ok).toBe(false)
    expect(validateCsvConfirm(s, { resultR: '0', ruleAdherence: true }).ok).toBe(true)
  })
  it('fin L1: the Journal totals name a confirmed look-alike as left out of Insights, even when its manual trade is filtered out', () => {
    const c = confirmed(csvRec(), { ruleAdherence: true })
    expect(filteredTotals([c], [c, manual('m1')]).notInInsights).toBe(1)
    expect(filteredTotals([c], [c]).notInInsights).toBe(0)
  })
  it('fin L2: today’s Journal P&L (broker reconcile) counts a CSV trip only as Insights does', () => {
    const now = Date.parse('2026-10-28T16:00:00Z')
    const c = confirmed(csvRec(), { ruleAdherence: true })
    const m = manual('m1')
    expect(journalPnlToday([c, m], now)).toMatchObject({ sum: 25, counted: 1 })
    const d = confirmed(csvRec(), { ruleAdherence: true, distinctFrom: ['m1'] })
    expect(journalPnlToday([d, m], now)).toMatchObject({ sum: 50, counted: 2 })
    expect(journalPnlToday([csvRec('u', { outcomeRecorded: true, outcome: { pnl: 9 } })], now)).toMatchObject({ counted: 0 })
  })
  it('fin L3: the net note names the look-alike as the reason', () => {
    const c = confirmed(csvRec(), { fees: '2.5', ruleAdherence: true })
    const m = manual('m1', { outcome: { resultR: null, pnl: 22.5, pnlBasis: 'net', ruleAdherence: true } })
    const out = sessionDiscrepancies({ declaration: { trades: 1, losses: 0, netCents: 2250 }, journal: journalDayOf([c, m], '2026-10-28') })
    expect(out.find((x) => x.key === 'journal-net').text).toMatch(/waiting for your same-trade answer/)
    expect(out.find((x) => x.key === 'journal-lookalike')).toBeTruthy()
  })
  it('sync -> Insights: a look-alike written by the sync is left out until answered; then counted once', () => {
    const st = importText(emptyState(), BRACKETED_CSV).state
    const c = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports }).candidates[0]
    const root = /^(MES|ES)/.exec(c.symbol)[1]
    const m = manual('m1', { instrument: root, instrumentRoot: root, direction: c.direction, manual: { entryTs: new Date(c.entryMs + 30000).toISOString() } })
    const p = planCsvSync([c], [m])
    const doc = { id: c.syncId, ...csvJournalDoc(p.new[0], { historyId: 'h1' }) }
    expect(trustedEntries([doc, m]).trusted.map((e) => e.id)).toEqual(['m1'])
    const facts = csvFacts(doc)
    expect(facts.error).toBeUndefined()
    const conf = confirmed(doc, { ruleAdherence: true })
    expect(trustedEntries([conf, m]).trusted.map((e) => e.id)).toEqual(['m1']) // confirmed but not answered
    const dup = { ...doc, ...duplicatePatch(doc, 'm1', 1) }
    expect(trustedEntries([dup, m]).trusted.map((e) => e.id)).toEqual(['m1'])
    const diff = confirmed(doc, { ruleAdherence: true, distinctFrom: ['m1'] })
    expect(trustedEntries([diff, m]).trusted.map((e) => e.id).sort()).toEqual([c.syncId, 'm1'].sort())
  })
})

// Release hardening (the reviewer 2026-10-30, item 5): exact money, fees, R, ES/MES point values, session days and DST.
describe('V1.1 release hardening — money, R, point values, session days', () => {
  const es = (extra = {}) => csvRec('es', { instrument: 'ESZ6', direction: 'short', sizeSuggestion: { stopPts: null, contracts: 2 },
    roundTrip: { entryAvg: 5000.25, exitAvg: 4998.5, grossPnl: 175, commission: null, stopPrice: null, qty: 2, maxPosition: 2, entryTs: '2026-10-28T14:00:00.000Z', exitTs: '2026-10-28T14:05:00.000Z' }, ...extra })
  it('ES: $50 a point — gross from the CSV, net = gross − fees to the cent, R from the stop on the losing side', () => {
    const e = confirmed(es(), { stop: '5001.75', fees: '4.62', ruleAdherence: true })
    expect(e.csvConfirm).toMatchObject({ pointValue: 50, points: 1.75, riskPts: 1.5, riskUsd: 150, grossPnl: 175, fees: 4.62, netPnl: 170.38, resultR: 1.17, rBasis: 'stop' })
    expect(e.outcome).toMatchObject({ pnl: 170.38, pnlBasis: 'net', resultR: 1.17 })
    expect(csvConfirmState(e)).toBe('confirmed')
    // a stop on the winning side of a short is refused
    expect(validateCsvConfirm(es(), { stop: '4999.75', ruleAdherence: true }).ok).toBe(false)
  })
  it('MES: $5 a point; a losing trade gets a NEGATIVE R and a negative net (fees make it worse, never better)', () => {
    const loss = csvRec('l', { roundTrip: { ...csvRec().roundTrip, exitAvg: 4999.0, grossPnl: -12.5 } })
    const e = confirmed(loss, { stop: '4999.25', fees: '1.24', ruleAdherence: false })
    expect(e.csvConfirm).toMatchObject({ pointValue: 5, points: -1.25, riskPts: 1, riskUsd: 10, grossPnl: -12.5, netPnl: -13.74, resultR: -1.25 })
    expect(e.outcome.pnl).toBe(-13.74)
  })
  it('cents are exact for awkward decimals (no float drift), and a 0 fee is a real net equal to gross', () => {
    const e = confirmed(csvRec(), { fees: '0.29', ruleAdherence: true })
    expect(e.csvConfirm.netPnl).toBe(24.71)
    const z = confirmed(csvRec(), { fees: '0', ruleAdherence: true })
    expect(z.outcome).toMatchObject({ pnl: 25, pnlBasis: 'net' })
    expect(z.csvConfirm.netPnl).toBe(25)
  })
  it('a scratch with a stop is 0R (a real result), not "no R"', () => {
    const s = csvRec('s', { roundTrip: { ...csvRec().roundTrip, exitAvg: 5000.25, grossPnl: 0 } })
    const e = confirmed(s, { stop: '4999.25', ruleAdherence: true })
    expect(e.csvConfirm.resultR).toBe(0)
    expect(e.outcome.resultR).toBe(0)
  })
  it('R rounds half away from zero to 0.01 on both sides', () => {
    // +1.25 pts / 0.75 stop = 1.6667 -> 1.67 ; the mirror loss -> -1.67
    const w = csvRec('w', { roundTrip: { ...csvRec().roundTrip, exitAvg: 5001.5, grossPnl: 12.5 } })
    expect(confirmed(w, { stop: '4999.5', ruleAdherence: true }).csvConfirm.resultR).toBe(1.67)
    const l = csvRec('w2', { roundTrip: { ...csvRec().roundTrip, exitAvg: 4999.0, grossPnl: -12.5 } })
    expect(confirmed(l, { stop: '4999.5', ruleAdherence: true }).csvConfirm.resultR).toBe(-1.67)
  })
  it('the session day: exits after 18:00 ET belong to the next trade date, in summer (EDT) and winter (EST) time', () => {
    const at = (ts) => csvRec('t' + ts, { ts })
    expect(journalDayOf([confirmed(at('2026-10-28T21:55:00.000Z'), { ruleAdherence: true })], '2026-10-28').records).toBe(1) // 17:55 EDT
    expect(journalDayOf([confirmed(at('2026-10-28T22:05:00.000Z'), { ruleAdherence: true })], '2026-10-29').records).toBe(1) // 18:05 EDT
    // the same UTC clock time after the DST change (2026-11-01) is an hour earlier in ET
    expect(journalDayOf([confirmed(at('2026-11-02T22:05:00.000Z'), { ruleAdherence: true })], '2026-11-02').records).toBe(1) // 17:05 EST
    expect(journalDayOf([confirmed(at('2026-11-02T23:05:00.000Z'), { ruleAdherence: true })], '2026-11-03').records).toBe(1) // 18:05 EST
  })
  it('session reconciliation: a confirmed trip that still looks like a manual trade is not added to the day’s money twice', () => {
    const c = confirmed(csvRec(), { fees: '2.5', ruleAdherence: true })
    const m = manual('m1', { outcome: { resultR: null, pnl: 22.5, pnlBasis: 'net', ruleAdherence: true } })
    const j = journalDayOf([c, m], '2026-10-28')
    expect(j).toMatchObject({ records: 2, lookAlike: 1, netCents: 2250, netN: 1, netComplete: false })
    // answered "different trades": both count
    const d = confirmed(csvRec(), { fees: '2.5', ruleAdherence: true, distinctFrom: ['m1'] })
    expect(journalDayOf([d, m], '2026-10-28')).toMatchObject({ lookAlike: 0, netCents: 4500, netComplete: true })
    // answered "same trade": only the manual trade
    const s = { ...c, ...duplicatePatch(c, 'm1', 2) }
    expect(journalDayOf([s, m], '2026-10-28')).toMatchObject({ records: 1, netCents: 2250, netComplete: true })
  })
  it('a mistaken answer can be corrected both ways; the CSV figures and provenance never change', () => {
    const m = manual('m1')
    const base = csvRec()
    // "same trade" by mistake -> confirmed as its own trade (different) -> counts once, with the manual trade
    const dup = { ...base, ...duplicatePatch(base, 'm1', 1) }
    expect(trustedEntries([dup, m]).trusted.map((e) => e.id)).toEqual(['m1'])
    const fixed = confirmed(dup, { ruleAdherence: true, distinctFrom: ['m1'] })
    expect(fixed.csvConfirm).toMatchObject({ revision: 2, duplicateOf: null, distinctFrom: ['m1'] })
    expect(trustedEntries([fixed, m]).trusted.map((e) => e.id).sort()).toEqual(['csv-a', 'm1'])
    // "different trades" by mistake -> marked as the same trade -> only the manual trade counts
    const back = { ...fixed, ...duplicatePatch(fixed, 'm1', nextRevision(fixed)) }
    expect(back.csvConfirm).toMatchObject({ revision: 3, duplicateOf: 'm1', distinctFrom: [] })
    expect(trustedEntries([back, m]).trusted.map((e) => e.id)).toEqual(['m1'])
    for (const r of [dup, fixed, back]) {
      expect(r.roundTrip).toEqual(base.roundTrip); expect(r.csvSource).toEqual(base.csvSource)
      expect(r.source).toBe('tradovate-csv'); expect(r.importedFillIds).toEqual(base.importedFillIds); expect(r.accountLabel).toBe(base.accountLabel)
    }
  })
})
