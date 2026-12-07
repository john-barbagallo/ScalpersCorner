// CSV -> Journal synchronization — PURE planning (no React/network). The writer is in firestore.js (addCsvTrips) and
// writes ONLY what the trader approved from this plan, one create-if-absent transaction per trade.
//
// Inputs: candidates from the Lab (review/journalCandidates.js: complete, non-provisional round trips of a history
// that reconciles) and the Journal entries the app already subscribes to.
//
// Matching uses EXECUTION PROVENANCE ONLY — Tradovate fill ids — never time, price or size proximity, so a trade can
// never be matched to another account's or another contract's record by resemblance. Per candidate:
//   recorded  — the Journal already holds this trade: the CSV record with the same id and the same fingerprint, or a
//               broker round trip with exactly the same fills (same contract, same direction)
//   conflict  — needs the trader's review, nothing is written:
//               'changed'      the CSV record with this id exists but the trade now reads differently (a corrected or
//                              longer CSV) — the stored record is never rewritten
//               'overlap'      another Journal record shares some of these fills (beyond one reversal-boundary fill)
//               'mismatch'     a record with exactly these fills names another contract, direction or account label
//               'duplicate-in-journal' two or more records already hold these fills
//               'duplicate-id' two candidates in this plan have the same id (never both offered)
//               'possible-broker-duplicate' no fill matches, but a broker round trip of the same contract exited
//                              within this trade's time span: the CSV and broker-API fill-id namespaces are NOT
//                              verified to be the same, so it may be the same trade — never written, the trader checks
//   new       — no record holds any of these fills: offered for confirmation. lookAlikes[syncId] lists the MANUAL
//               trades of the same root and direction that start within 2 minutes of it or overlap it: the trip is still
//               offered (the CSV evidence is kept), it arrives unconfirmed — never counted — and the owner says in the
//               Journal whether it is the same trade or a different one (journal/csvConfirmState.js, V1.1)
// A record is never edited or deleted here. Annotations and outcomes on existing records are untouched by design:
// the writer only ever creates a document that does not exist.

import { looksAlike, tradeSpanOf } from './csvConfirmState.js'
import { isCsvSourceValue, csvSourceForPlatform } from './csvSources.js'
import { crossSourceOverlaps } from '../import/crossSource.js'

export const CSV_SOURCE = 'tradovate-csv'
const SLACK_MS = 60 * 1000 // clock / rounding slack around a trade's span when looking for a broker round trip

// every fill a record holds: a round trip's importedFillIds, or an early single-fill record's importedFillId
const fillsOf = (e) => {
  const ids = Array.isArray(e && e.importedFillIds) ? e.importedFillIds.map(String) : []
  if (e && e.importedFillId != null && !ids.includes(String(e.importedFillId))) ids.push(String(e.importedFillId))
  return ids
}
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x))
const root = (s) => String(s || '').trim().toUpperCase().replace(/[FGHJKMNQUVXZ]\d{1,4}$/, '') // ESZ6, ESZ26, ESZ2026 -> ES

// Same-day sync (owner override 2026-10-20): the trips the files cannot prove complete (data.pending) join the plan
// so the trader sees whether each is new, recorded or in conflict — but a NEW one is offered for writing only when the
// trader has confirmed every fact its group needs (flat: { [checkKey]: { coverage, start, end, coverageAtMs,
// startAtMs, endAtMs } }, each fact with the time it was ticked). Nothing is assumed:
//   coverage — the export's real date range, from the trader's Tradovate records (the CSV does not state it): always
//              required when any other fact is
//   start    — no carried-in position before the first trade (needed by trips on the period's first trading day)
//   end      — no remaining position after the last trade up to the end of the exported range (last trading day)
// The basis is OWNER-CONFIRMED, never broker-verified (verifiedBy: 'owner'), and the record says so.
// -> the candidate list to plan; pending trips carry check + (once confirmed) completeness
const at = (needed, ms) => (needed && Number.isFinite(ms) ? new Date(ms).toISOString() : null)
export function withFlatChecks(data, flat = {}) {
  if (!data || !data.reconciled) return []
  // a fact counts only when ticked AND timed (the panel always sets both); otherwise the trade stays unconfirmed
  const ok = (on, ms) => Boolean(on) && Number.isFinite(ms)
  const done = (c) => {
    const f = flat[c.check.key]
    return Boolean(f && ok(f.coverage, f.coverageAtMs) && (!c.check.needsStart || ok(f.start, f.startAtMs)) && (!c.check.needsEnd || ok(f.end, f.endAtMs)))
  }
  return [
    ...(data.candidates || []),
    ...(data.pending || []).map((c) => (done(c)
      // per fact: the time the trader ticked it, or null when this trade did not need it (the files cover that side)
      ? {
          ...c,
          completeness: {
            basis: 'owner-flat-check', verifiedBy: 'owner', brokerVerified: false,
            exportCoverageConfirmedAt: at(true, flat[c.check.key].coverageAtMs),
            flatAtStartConfirmedAt: at(c.check.needsStart, flat[c.check.key].startAtMs),
            flatAtRangeEndConfirmedAt: at(c.check.needsEnd, flat[c.check.key].endAtMs),
          },
        }
      : c)),
  ]
}
// Trips the Lab does not offer (watch: provisional, shared-fill, export-edge) are still compared with the Journal:
// a record stored earlier (e.g. confirmed same-day) that a later file reads differently — a runner or a carried
// position revealed by the next day's export — is a conflict to review. Only stored-record conflicts are kept:
// nothing here is ever new or writable. (financial review 2026-10-20)
const STORED = new Set(['changed', 'overlap', 'mismatch', 'duplicate-in-journal'])
// NinjaTrader (review/ntJournalEvidence.js): a STORED record whose fills a newer export now disputes (the same execution
// ID with different values, or saved fills paired differently) is listed as a conflict too, even though it still reads
// the same: the stored record is kept, never rewritten; the trader resolves the newer export in the Lab.
export function watchConflicts(data, entries = []) {
  if (!data || !data.reconciled || !(data.watch || []).length) return []
  const p = planCsvSync(data.watch, entries)
  const disputed = p.recorded.filter(({ c }) => c.reason === 'identity-conflict').map(({ c, entry }) => ({ c, reason: 'identity-disputed', entries: [entry] }))
  return [...p.conflicts.filter((x) => STORED.has(x.reason)), ...disputed].map((x) => ({ ...x, watched: true }))
}

// a planned trip that may be written: proven by the files, or confirmed by the trader's flat check
// (NinjaTrader Executions: 'source-position' — exactly one flat-to-flat span proven by the export's own Position column)
export const writable = (c) => Boolean(c && c.completeness && (c.completeness.basis === 'covered-days' || c.completeness.basis === 'owner-flat-check' || (c.completeness.basis === 'source-position' && c.platform === 'ninjatrader')))

// candidates: journalCandidates(...).candidates; entries: Journal records ({ id, ...data })
// -> { new: [c], recorded: [{ c, entry }], conflicts: [{ c, reason, entries }] }
export function planCsvSync(candidates = [], entries = []) {
  const byFill = new Map()
  for (const e of entries || []) {
    for (const f of new Set(fillsOf(e))) {
      if (!byFill.has(f)) byFill.set(f, [])
      byFill.get(f).push(e)
    }
  }
  const plan = { new: [], recorded: [], conflicts: [], lookAlikes: {}, otherLabel: {} }
  // two candidates with one id can never both be right: neither is offered
  const idCount = new Map()
  for (const c of candidates || []) idCount.set(c.syncId, (idCount.get(c.syncId) || 0) + 1)
  // the same trade read from BOTH platforms in this one plan (a Tradovate CSV and a NinjaTrader export of the same account
  // label): neither can be known to be the only record, so neither is offered (it would be counted twice)
  const twinInPlan = planTwins(candidates || [])
  for (const c of candidates || []) {
    if (idCount.get(c.syncId) > 1) { plan.conflicts.push({ c, reason: 'duplicate-id', entries: [] }); continue }
    if (twinInPlan.has(c.syncId) && !(entries || []).some((e) => e && e.id === c.syncId)) { plan.conflicts.push({ c, reason: 'cross-source-in-plan', entries: [] }); continue }
    const own = (entries || []).find((e) => e && e.id === c.syncId)
    // every record sharing at least one fill with this trade
    const touching = new Map()
    for (const f of c.fillIds) for (const e of byFill.get(f) || []) touching.set(e.id, e)
    if (own) touching.set(own.id, own)
    // one shared fill at a reversal boundary is expected: the fill that closes the previous trade opens this one
    // ...and it must be this trade's opening (closing) fill AND the other record's closing (opening) fill, same
    // contract and account label (the broker rule in account/import.js)
    const boundary = (e) => {
      const ef = fillsOf(e)
      const shared = ef.filter((f) => c.fillIds.includes(f))
      if (shared.length !== 1 || ef.length < 2) return false
      if (e.instrument && root(e.instrument) !== root(c.symbol)) return false
      if (isCsvSourceValue(e.source) && e.accountLabel !== c.accountLabel) return false
      return (c.reversalIn && shared[0] === c.openFillId && ef[ef.length - 1] === shared[0]) ||
        (c.reversalOut && shared[0] === c.closeFillId && ef[0] === shared[0])
    }
    const real = [...touching.values()].filter((e) => e === own || !boundary(e))
    if (!real.length) {
      // broker records (round trips and early single fills); a blank or unresolved instrument counts as a possible match
      const brokerish = (e) => e && (e.source === 'tradovate-roundtrip' || e.source === 'tradovate-fill' || e.importedFillId != null)
      const sameContract = (e) => !e.instrument || /^contract#/i.test(String(e.instrument)) || root(e.instrument) === root(c.symbol)
      const near = (entries || []).filter((e) => brokerish(e) && sameContract(e) &&
        Number.isFinite(Date.parse(e.ts)) && Date.parse(e.ts) >= c.entryMs - SLACK_MS && Date.parse(e.ts) <= c.exitMs + SLACK_MS)
      if (near.length) { plan.conflicts.push({ c, reason: 'possible-broker-duplicate', entries: near }); continue }
      // Slice 2 review M1: the two platforms' fill ids never match (Tradovate digits vs 'ninjatrader:<ID>'), so the same
      // trade read from the other platform's export would look new. Its twin — same contract, direction, size and prices,
      // same times or a whole-hour zone shift (import/crossSource.js) — already stored under the OTHER CSV source holds it.
      const twins = crossSourceTwins(c, entries)
      if (twins.length) { plan.conflicts.push({ c, reason: 'cross-source-duplicate', entries: twins }); continue }
      // NinjaTrader does not promise an execution keeps its ID between exports (financial review B1): a stored NinjaTrader
      // record of the same label with the same contract, direction, size, prices and times (or whole hours apart) but
      // OTHER execution ids — e.g. a re-numbered export through "Replace report", another device or a fresh history — may
      // be this very trade. Never written; the trader checks it.
      const renum = renumberedTwins(c, entries)
      if (renum.length) { plan.conflicts.push({ c, reason: 'possible-renumbered-duplicate', entries: renum }); continue }
      plan.new.push(c)
      // the same trade stored under ANOTHER label (either platform): offered (copy-traded accounts share fills), but said
      const elsewhere = twinsUnderOtherLabels(c, entries)
      if (elsewhere.length) plan.otherLabel[c.syncId] = elsewhere
      // a MANUAL trade that may be this trade: noted, never merged; the trip arrives unconfirmed (not counted) (V1.1)
      const span = { root: root(c.symbol), direction: c.direction, entryMs: c.entryMs, exitMs: c.exitMs }
      const manualNear = (entries || []).filter((e) => e && e.source === 'manual-entry' && looksAlike(span, tradeSpanOf(e)))
      if (manualNear.length) plan.lookAlikes[c.syncId] = manualNear
      continue
    }
    if (own) {
      if (own.accountLabel !== c.accountLabel) plan.conflicts.push({ c, reason: 'mismatch', entries: real })
      else if (own.csvSource && own.csvSource.fingerprint === c.fingerprint && real.length === 1) plan.recorded.push({ c, entry: own })
      else plan.conflicts.push({ c, reason: real.length > 1 ? 'overlap' : 'changed', entries: real })
      continue
    }
    if (real.length > 1) { plan.conflicts.push({ c, reason: real.every((e) => sameSet(fillsOf(e), c.fillIds)) ? 'duplicate-in-journal' : 'overlap', entries: real }); continue }
    const e = real[0]
    if (!sameSet(fillsOf(e), c.fillIds)) { plan.conflicts.push({ c, reason: 'overlap', entries: real }); continue }
    const sameContract = e.instrument ? (root(e.instrument) === root(c.symbol) || String(e.instrument) === String(c.symbol)) : true
    const otherLabel = isCsvSourceValue(e.source) && e.accountLabel !== c.accountLabel
    if (!sameContract || (e.direction && e.direction !== c.direction) || otherLabel) { plan.conflicts.push({ c, reason: 'mismatch', entries: real }); continue }
    plan.recorded.push({ c, entry: e })
  }
  return plan
}

const activityOfRecord = (e) => {
  const rt = (e && e.roundTrip) || {}
  return { adapterId: e.source, root: root(e.instrument), direction: e.direction, qty: rt.qty, entryMs: Date.parse(rt.entryTs || ''), exitMs: Date.parse(rt.exitTs || e.ts || ''), entryPrice: rt.entryAvg, exitPrice: rt.exitAvg }
}
export function crossSourceTwins(c, entries = []) {
  const mine = csvSourceForPlatform(c.platform)
  const others = (entries || []).filter((e) => e && isCsvSourceValue(e.source) && e.source !== mine && e.accountLabel === c.accountLabel)
  if (!others.length) return []
  const inc = { adapterId: mine, root: root(c.symbol), direction: c.direction, qty: c.qty, entryMs: c.entryMs, exitMs: c.exitMs, entryPrice: c.entryAvg, exitPrice: c.exitAvg }
  return others.filter((e) => crossSourceOverlaps([activityOfRecord(e)], [inc]).matches.length > 0)
}
// stored NinjaTrader records that may be the same trade under other execution ids (see planCsvSync)
export function renumberedTwins(c, entries = []) {
  if (c.platform !== 'ninjatrader') return []
  const mine = (entries || []).filter((e) => e && e.source === 'ninjatrader-csv' && e.accountLabel === c.accountLabel && !fillsOf(e).some((f) => c.fillIds.includes(f)))
  if (!mine.length) return []
  const inc = { ...activityOfCandidate(c), adapterId: 'incoming' }
  // whole-hour shifts only when the two exports were read in DIFFERENT zones (financial re-check M1): within one zone an
  // identical trade an exact number of hours later is a different trade, never held
  return mine.filter((e) => crossSourceOverlaps([{ ...activityOfRecord(e), adapterId: 'stored' }], [inc]).matches.some((m) => m.kind === 'same-time' || !(e.csvSource && e.csvSource.timeZone) || e.csvSource.timeZone !== c.timeZone))
}
// CSV records of either platform under ANOTHER label that look like the same trade (never blocks: shown with the trade)
export function twinsUnderOtherLabels(c, entries = []) {
  const others = (entries || []).filter((e) => e && isCsvSourceValue(e.source) && e.accountLabel !== c.accountLabel && !fillsOf(e).some((f) => c.fillIds.includes(f)))
  if (!others.length) return []
  const inc = { ...activityOfCandidate(c), adapterId: 'incoming' }
  return others.filter((e) => crossSourceOverlaps([{ ...activityOfRecord(e), adapterId: 'stored' }], [inc]).matches.length > 0)
}
const activityOfCandidate = (c) => ({ adapterId: csvSourceForPlatform(c.platform), root: root(c.symbol), direction: c.direction, qty: c.qty, entryMs: c.entryMs, exitMs: c.exitMs, entryPrice: c.entryAvg, exitPrice: c.exitAvg })
// syncIds of candidates whose twin from the OTHER CSV source (same label) is in the same plan
function planTwins(cands) {
  const out = new Set()
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i], b = cands[j]
      if (csvSourceForPlatform(a.platform) === csvSourceForPlatform(b.platform) || a.accountLabel !== b.accountLabel || root(a.symbol) !== root(b.symbol)) continue
      if (crossSourceOverlaps([activityOfCandidate(a)], [activityOfCandidate(b)]).matches.length) { out.add(a.syncId); out.add(b.syncId) }
    }
  }
  return out
}
const csvSourceOrThrow = (platform) => { const s = csvSourceForPlatform(platform); if (!s) throw new Error(`no Journal record kind for platform ${platform}`); return s }

// The Journal record for one approved CSV trade. Only what the CSV states: no fees, stop, R, notes, tag or rule
// adherence are invented — those stay null/empty for the trader to add later in the Journal's outcome form.
// ctx: { historyId, appCommit }
export function csvJournalDoc(c, ctx = {}, schemaVersion = 2) {
  const iso = (ms) => new Date(ms).toISOString()
  return {
    schemaVersion,
    ts: iso(c.exitMs),
    // the platform the fills came from (Slice 2): Tradovate as always, or NinjaTrader once its adapter is validated —
    // a candidate of a platform with no Journal kind never gets here (journalCandidates), and is refused if it does
    source: csvSourceOrThrow(c.platform),
    importedTripKey: c.tripKey,
    importedFillIds: c.fillIds.slice(),
    // the CSV has no broker account id: the account is the label the trader gave the import (not broker-verified)
    accountId: null,
    attribution: 'csv-label',
    accountLabel: c.accountLabel,
    instrument: c.symbol,
    direction: c.direction,
    setupTag: '',
    strategy: 'round-trip: ' + c.symbol,
    grade: 'none',
    goNoGo: '',
    sizeSuggestion: { stopPts: null, contracts: c.qty },
    roundTrip: {
      entryAvg: c.entryAvg, exitAvg: c.exitAvg,
      grossPnl: c.grossCents / 100, // gross from the CSV's prices; commission is NOT in the CSV and is never invented
      commission: null,
      stopPrice: null, stopMoved: false, stopInferred: false, proposedR: null,
      qty: c.qty, maxPosition: c.maxPosition,
      entryTs: iso(c.entryMs), exitTs: iso(c.exitMs),
      openingFills: c.openingFills, closingFills: c.closingFills,
      reversalIn: c.reversalIn, reversalOut: c.reversalOut,
    },
    reason: '',
    outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null },
    outcomeRecorded: false,
    csvSource: {
      syncId: c.syncId,
      fingerprint: c.fingerprint,
      historyId: ctx.historyId || null,
      accountLabel: c.accountLabel,
      tradingDay: c.tradingDay,
      atExportEdge: c.atExportEdge,
      // how the trade is known to be complete: 'covered-days' (imported files cover the trading days before and after)
      // or 'owner-flat-check' (same day: the trader confirmed being flat at the start of the export range and/or
      // through its end — a confirmation, not broker evidence)
      completeness: c.completeness ? { ...c.completeness } : null,
      sources: (c.sources || []).map((s) => ({ importId: s.importId, line: s.line })),
      appCommit: ctx.appCommit || 'unknown',
      ...(c.platform ? { platform: c.platform } : {}),
      // NinjaTrader Executions (review/ntJournalEvidence.js): how the fills' identity is known (per-fill counts and the
      // weakest level: native-id / fingerprint / manual — never broker-verified), the export whose Position column proved
      // the round trip flat-to-flat, and THAT the file states its own Account (kept on the device: nothing derived from
      // the account name or number is written; the destination is accountLabel)
      ...(c.platform === 'ninjatrader' ? {
        report: 'ninjatrader-executions',
        identity: c.identity ? { level: c.identity.level, fills: { ...c.identity.fills } } : null,
        provenBy: c.provenBy ? { importId: c.provenBy.importId } : null,
        sourceAccount: { statedInExport: Boolean(c.sourceAccount), storedInRecord: false },
        feesInRecord: false, // NinjaTrader's per-fill commission stays in the Lab: never split per trade or applied to net
        timeZone: c.timeZone || null, // the zone the trader declared for the export (NinjaTrader writes none)
      } : {}),
    },
  }
}
