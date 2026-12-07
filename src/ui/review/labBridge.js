// Trade Review Lab — the two things the cockpit shell may know about the Lab, and nothing else:
//   - a request to open it (the header's "Trade Review Lab" entry), and
//   - whether it holds review work that is not saved yet — not yet saved on this device, or, when browser storage
//     cannot be used, not yet saved to a history file (so signing out can warn first, and the Today view can say so),
//   - a request to FINISH saving before the trader starts a fresh account (the answer says only whether it worked),
//   - (V1.1, accepted design P7) a COUNT summary for Today's one Performance line: settled trades and the first / last
//     trading day of the history the Lab shows — no money, no rates, no best/worst figure, nothing per trade.
//   - (S3 candidate) per-TRADE-DATE COUNTS for the Session Check's after-the-session comparison: completed round trips,
//     how many lost money before commission, how many are provisional, and how many accounts — counts only, no money.
//     Retrospective evidence for display: never a gate input, never written to the journal.
// Module memory only: no props, no storage, no network. The Lab registers itself when it mounts.
import { FEE_ROOTS } from '../../review/feeConfig.js'

export const LAB_ANCHOR = 'trade-review-lab'

let opener = null
let unsaved = false
const listeners = new Set()

export function registerLabOpener(fn) {
  opener = fn
  return () => { if (opener === fn) opener = null }
}

// -> true when a mounted Lab took the request (the caller can then skip the plain anchor jump).
// target: null (the Lab as it is), 'performance' (open on the Performance tab) or 'ideas' (V1.7: the optional
// Trade setups tab, from a day's review).
export function openReviewLab(target = null, arg = null) {
  if (!opener) return false
  opener(target === 'performance' || target === 'ideas' || target === 'execution' || target === 'calibration' || target === 'import' || target === 'status' || target === 'away' ? target : null, arg)
  return true
}

// Today's Performance line: { trades, firstDay, lastDay } (counts and dates only) or null (no reconciled history).
let summary = null
const summaryListeners = new Set()
export function setLabSummary(v) {
  const next = v && Number.isInteger(v.trades) && v.trades > 0 ? { trades: v.trades, firstDay: String(v.firstDay), lastDay: String(v.lastDay) } : null
  if (JSON.stringify(next) === JSON.stringify(summary)) return
  summary = next
  for (const fn of summaryListeners) fn()
}
export function getLabSummary() { return summary }

// { 'YYYY-MM-DD': { trades, losersGross, provisional, accounts, breakEvenGross, unproven, feesEntered, winnersGross,
// grossCents } } keyed by the trade date a round trip EXITED in (the same day the live trade count uses), or null.
// breakEvenGross: settled round trips at exactly 0 before fees; unproven: settled round trips the imported files alone
// do not prove complete (an export edge — see journalCandidates); feesEntered: 1 when the trader entered that day's
// fees in the Lab, else 0. EOD review (owner request 2026-10-22): winnersGross (settled round trips above 0 before
// fees) and grossCents (the day's settled gross P&L before fees, whole cents) — the ONE money figure that crosses, per
// trade date, for the completed-session review. No prices, fills, account numbers or per-trade figures cross into the
// shell. V1.8: the owner's own account LABELS with their round-trip counts (byAccount) and the export row count (rows) do,
// for the declaration's coverage line.
let dayCounts = null
let dayCountsKey = 'null'
// V2.1: WHICH history published them ({ scope, historyId } of the mounted Lab, or null). The shell's Today, Session
// Check, Journal sessions and Risk read the CURRENT history's counts only (App.jsx shellDayCounts): an archived history
// open in the Lab must never feed today's counts or the loss limit.
let dayCountsOwner = null
const dayCountsListeners = new Set()
const isCount = (n) => Number.isInteger(n) && n >= 0
// The Lab's per-date fee resolution, re-checked before the shell reads it: known shapes only, cents as integers, null where
// unknown. Anything else is dropped (the declaration then knows only the typed fee, as before).
const FEE_DATE_STATES = ['supplied', 'estimated', 'mixed', 'unknown', 'conflict']
const FEE_ACCOUNT_STATES = ['supplied', 'estimated', 'unknown', 'conflict']
const FEE_SOURCES = [null, 'broker-summary', 'typed', 'rate']
const FEE_REASONS = [null, 'in-period-summary', 'rate-evidence-changed', 'typed-not-split', 'crosses-range-edge', 'no-source', 'summary-vs-typed']
const centsOrNull = (v) => (v == null ? null : Number.isSafeInteger(v) ? v : undefined)
const isDayStr = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
function cleanDateFee(f, day) {
  if (!f || typeof f !== 'object' || f.day !== day || !FEE_DATE_STATES.includes(f.state) || !Array.isArray(f.accounts) || !f.accounts.length || f.accounts.length > 50) return null
  const top = { day, state: f.state, suppliedFeesCents: centsOrNull(f.suppliedFeesCents), estimatedFeesCents: centsOrNull(f.estimatedFeesCents), grossCents: centsOrNull(f.grossCents) }
  if (Object.values(top).includes(undefined) || [top.suppliedFeesCents, top.estimatedFeesCents].some((v) => v != null && v < 0)) return null
  const accounts = []
  for (const a of f.accounts) {
    if (!a || typeof a.account !== 'string' || !a.account || a.account.length > 80 || !FEE_ACCOUNT_STATES.includes(a.state) || !FEE_SOURCES.includes(a.source ?? null) || !FEE_REASONS.includes(a.reason ?? null)) return null
    const feeOk = (v) => v == null || (Number.isSafeInteger(v) && v >= 0)
    if (![a.feesCents, a.summaryFeesCents, a.typedFeesCents].every(feeOk)) return null
    const x = { account: a.account, state: a.state, source: a.source ?? null, reason: a.reason ?? null, feesCents: centsOrNull(a.feesCents), grossCents: centsOrNull(a.grossCents), summaryFeesCents: centsOrNull(a.summaryFeesCents), typedFeesCents: centsOrNull(a.typedFeesCents) }
    if (Object.values(x).includes(undefined)) return null
    if (a.period) { if (!isDayStr(a.period.from) || !isDayStr(a.period.to)) return null; x.period = { from: a.period.from, to: a.period.to } }
    if (Array.isArray(a.rates)) x.rates = a.rates.slice(0, 5).filter((r) => r && typeof r.text === 'string' && r.text.length <= 20 && FEE_ROOTS.includes(r.root)).map((r) => ({ id: String(r.id || '').slice(0, 20), root: r.root, text: r.text, source: r.source === 'calibrated' ? 'calibrated' : 'manual', reused: r.reused === true }))
    accounts.push(x)
  }
  return { ...top, accounts }
}
export function setLabDayCounts(v, owner = null) {
  let next = null
  if (v && typeof v === 'object') {
    next = {}
    for (const [day, c] of Object.entries(v)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !c) continue
      const row = { trades: c.trades, losersGross: c.losersGross, provisional: c.provisional, accounts: c.accounts }
      if (!Object.values(row).every(isCount)) continue
      // S6 additions are optional: a row without them is still published, the review then says "not known"
      for (const k of ['breakEvenGross', 'unproven', 'winnersGross']) if (isCount(c[k])) row[k] = c[k]
      // display only (never stored with a declaration — declaration.js csvEvidenceOf picks its own fields)
      if (isCount(c.ownerConfirmed) && row.unproven != null && c.ownerConfirmed <= row.unproven) row.ownerConfirmed = c.ownerConfirmed
      if (Number.isSafeInteger(c.grossCents)) row.grossCents = c.grossCents
      if (c.feesEntered === 0 || c.feesEntered === 1) row.feesEntered = c.feesEntered
      // V1.8 (CSV-first): the export rows behind the round trips, and the round trips per account label (the owner's own
      // labels, for the declaration's coverage line — in memory only, never stored with a declaration)
      if (isCount(c.rows)) row.rows = c.rows
      if (c.byAccount && typeof c.byAccount === 'object' && !Array.isArray(c.byAccount)) {
        const by = Object.entries(c.byAccount).filter(([k, n]) => typeof k === 'string' && k && k.length <= 80 && isCount(n)).slice(0, 50)
        if (by.length && by.reduce((a, [, n]) => a + n, 0) === row.trades) row.byAccount = Object.fromEntries(by)
      }
      // V3.2: the round trips per contract root (review/dayCounts.js) — registry roots or '?' only, summing to the trades
      if (c.byRoot && typeof c.byRoot === 'object' && !Array.isArray(c.byRoot)) {
        const by = Object.entries(c.byRoot).filter(([k, n]) => (k === '?' || FEE_ROOTS.includes(k)) && isCount(n)).slice(0, 20)
        if (by.length && by.reduce((a, [, n]) => a + n, 0) === row.trades) row.byRoot = Object.fromEntries(by)
      }
      // V1.3 (D1): the fee the owner TYPED for this trade date (whole cents) — offered in that day's declaration, labelled
      if (Number.isSafeInteger(c.feesCents) && c.feesCents >= 0 && row.feesEntered === 1) row.feesCents = c.feesCents
      // 2026-11-12: the date's fees across its account labels (review/tradeDateFees.js), re-checked field by field
      const fee = cleanDateFee(c.fee, day)
      if (fee) row.fee = fee
      next[day] = row
    }
    if (!Object.keys(next).length) next = null
  }
  const who = owner && typeof owner.scope === 'string' && owner.scope ? { scope: owner.scope, historyId: typeof owner.historyId === 'string' && owner.historyId ? owner.historyId : null } : null
  const key = JSON.stringify([next, who])
  if (key === dayCountsKey) return
  dayCounts = next
  dayCountsOwner = who
  dayCountsKey = key
  for (const fn of dayCountsListeners) fn()
}
export function getLabDayCounts() { return dayCounts }
export function getLabDayCountsOwner() { return dayCountsOwner }
export function subscribeLabDayCounts(fn) {
  dayCountsListeners.add(fn)
  return () => dayCountsListeners.delete(fn)
}
export function subscribeLabSummary(fn) {
  summaryListeners.add(fn)
  return () => summaryListeners.delete(fn)
}

// CSV -> Journal sync (owner-requested, 2026-10-19). Module memory only, both ways:
//   Lab -> shell: the history's journal CANDIDATES (review/journalCandidates.js: complete, non-provisional round trips
//     of a reconciling history, with fill ids and provenance). Nothing leaves the device from here: the shell sends a
//     record to the Journal only when the trader reviews and confirms it (src/ui/JournalSync.jsx).
//   shell -> Lab: the sync STATUS as counts only ({ ready, check, recorded, conflicts, ineligible, signedIn }) for the Lab's
//     "trades ready to add to Journal" line, and an opener for the review.
let candidates = null
const candidateListeners = new Set()
export function setLabJournalCandidates(v) {
  if (v === candidates) return
  candidates = v || null
  for (const fn of candidateListeners) fn()
}
export function getLabJournalCandidates() { return candidates }
export function subscribeLabJournalCandidates(fn) {
  candidateListeners.add(fn)
  return () => candidateListeners.delete(fn)
}

// V1.3 (D1) Lab -> shell: the owner's own trip annotations by tripKey (review/tripNotesOut.js), for the Journal's CSV
// confirmation prefill (journal/labHandoff.js). Module memory only; nothing is sent anywhere until the owner confirms.
let tripNotes = null
let tripNotesKey = 'null'
const tripNotesListeners = new Set()
export function setLabTripNotes(v) {
  // only the published fields, each of its own type (review/tripNotesOut.js builds them; journal/labHandoff.js checks again)
  let next = null
  if (v && typeof v === 'object') {
    next = {}
    for (const [k, n] of Object.entries(v)) {
      if (!n || typeof n !== 'object' || typeof n.account !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(String(n.day))) continue
      next[k] = {
        account: n.account, day: n.day,
        stop: Number.isFinite(n.stop) ? n.stop : null,
        rules: n.rules === true || n.rules === false ? n.rules : null,
        setup: typeof n.setup === 'string' ? n.setup.slice(0, 200) : null,
        feesCents: Number.isSafeInteger(n.feesCents) && n.feesCents >= 0 ? n.feesCents : null,
      }
    }
    if (!Object.keys(next).length) next = null
  }
  const key = JSON.stringify(next)
  if (key === tripNotesKey) return
  tripNotes = next
  tripNotesKey = key
  for (const fn of tripNotesListeners) fn()
}
export function getLabTripNotes() { return tripNotes }
export function subscribeLabTripNotes(fn) {
  tripNotesListeners.add(fn)
  return () => tripNotesListeners.delete(fn)
}

// V1.4 Lab -> shell: the EXECUTION snapshot (review/executionSnapshot.js) — what the reconciled CSV history establishes
// per account label (gross, counts, buckets, sequence, and the round trips' own facts), for Insights' Execution
// analytics and the Journal's CSV trade list. Module memory only, on this device: nothing is written or sent from here.
// Accepted only in the shape the Lab builds (version + status); a copy is frozen so the shell can never change it.
let execution = null
let executionKey = 'null'
const executionListeners = new Set()
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v) } return o }
export function setLabExecution(v) {
  const ok = v && typeof v === 'object' && v.v === 'EXEC-1' && (v.status === 'ready' || v.status === 'withheld') && Array.isArray(v.accounts)
  const key = ok ? JSON.stringify(v) : 'null'
  if (key === executionKey) return
  executionKey = key
  execution = ok ? deepFreeze(JSON.parse(key)) : null
  for (const fn of executionListeners) fn()
}
export function getLabExecution() { return execution }
export function subscribeLabExecution(fn) {
  executionListeners.add(fn)
  return () => executionListeners.delete(fn)
}

// Lab -> shell: is the signed-in workspace EMPTY (first run) or does it hold a history? { scope, state: 'empty' | 'has' } once
// the Lab has finished loading its device copy, null before that. For the first-run welcome only (no figures, no names).
let workspace = null
const workspaceListeners = new Set()
export function setLabWorkspace(v) {
  const next = v && typeof v.scope === 'string' && (v.state === 'empty' || v.state === 'has') ? { scope: v.scope, state: v.state } : null
  if ((next && workspace && next.scope === workspace.scope && next.state === workspace.state) || (!next && !workspace)) return
  workspace = next ? Object.freeze(next) : null
  for (const fn of workspaceListeners) fn()
}
export function getLabWorkspace() { return workspace }
export function subscribeLabWorkspace(fn) {
  workspaceListeners.add(fn)
  return () => workspaceListeners.delete(fn)
}

// V1.4 shell -> Lab: the round trips whose flat check the OWNER answered (ownerFlatId digests; the shell's Journal sync rule), so the
// Lab's execution figures can count them as proven (owner-confirmed, never broker-verified). Keys only, memory only.
let ownerFlat = new Set()
let ownerFlatKey = '[]'
const ownerFlatListeners = new Set()
export function setOwnerFlatTrips(keys) {
  const list = [...new Set((keys || []).filter((k) => typeof k === 'string' && k.length <= 200))].sort()
  const key = JSON.stringify(list)
  if (key === ownerFlatKey) return
  ownerFlatKey = key
  ownerFlat = new Set(list)
  for (const fn of ownerFlatListeners) fn()
}
export function getOwnerFlatTrips() { return ownerFlat }
export function subscribeOwnerFlatTrips(fn) {
  ownerFlatListeners.add(fn)
  return () => ownerFlatListeners.delete(fn)
}

// V1.4 Lab -> shell navigation: "see it in Insights / the Journal" (the shell registers the opener)
let shellOpener = null
export function registerShellOpener(fn) {
  shellOpener = fn
  return () => { if (shellOpener === fn) shellOpener = null }
}
export function openShellView(target) {
  if (!shellOpener || (target !== 'insights' && target !== 'journal')) return false
  shellOpener(target)
  return true
}
// V1.6.1 Lab -> shell: "Review the imported day" — a trading date and the account label the owner typed, nothing else
// (the shell opens that day of that label in Journal › CSV trades; it already holds both through the snapshot)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export function canOpenShellDay() { return Boolean(shellOpener) }
export function openShellDay(day, account) {
  if (!shellOpener || typeof day !== 'string' || !DAY_RE.test(day) || typeof account !== 'string' || !account) return false
  shellOpener('day', { day, account })
  return true
}

let syncStatus = null
let syncStatusKey = 'null'
const syncStatusListeners = new Set()
const count = (n) => (Number.isInteger(n) && n >= 0 ? n : 0)
export function setJournalSyncStatus(v) {
  const next = v ? { ready: count(v.ready), check: count(v.check), recorded: count(v.recorded), conflicts: count(v.conflicts), ineligible: count(v.ineligible), signedIn: Boolean(v.signedIn), loaded: Boolean(v.loaded),
    // §25: CSV sync to the Journal after a reset — 'off' | 'unknown' | false (a code, never content)
    csvOff: v.csvOff === 'off' || v.csvOff === 'unknown' ? v.csvOff : false } : null
  const key = JSON.stringify(next)
  if (key === syncStatusKey) return
  syncStatus = next
  syncStatusKey = key
  for (const fn of syncStatusListeners) fn()
}
export function getJournalSyncStatus() { return syncStatus }
export function subscribeJournalSyncStatus(fn) {
  syncStatusListeners.add(fn)
  return () => syncStatusListeners.delete(fn)
}

let syncOpener = null
export function registerJournalSyncOpener(fn) {
  syncOpener = fn
  return () => { if (syncOpener === fn) syncOpener = null }
}
export function openJournalSync() {
  if (!syncOpener) return false
  syncOpener()
  return true
}

export function setReviewUnsaved(v) {
  const next = Boolean(v)
  if (next === unsaved) return
  unsaved = next
  for (const fn of listeners) fn()
}
export function hasUnsavedReview() { return unsaved }

// useSyncExternalStore-compatible subscription to the unsaved flag
export function subscribeReviewUnsaved(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// "Finish saving now" — answered by the mounted Lab: { ok: true, historyId, localRevision } once everything it holds is
// committed on this device, or { ok: false, message } (a note still being typed, an import waiting for a decision, a
// save that failed). No Lab mounted -> nothing to finish.
let flusher = null
export function registerLabFlusher(fn) {
  flusher = fn
  return () => { if (flusher === fn) flusher = null }
}
export function flushReviewLab() {
  return flusher ? flusher() : Promise.resolve({ ok: true, historyId: null, localRevision: null })
}
