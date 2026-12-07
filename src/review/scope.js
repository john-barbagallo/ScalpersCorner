// Trade Review Lab — V1.2 ACCOUNT PERIOD & IMPORT SCOPE. PURE, deterministic. Describes, never changes, the history.
//
// A saved history keeps every import (nothing is ever dropped to "start a period"). What the views SHOW is chosen here:
//   all     every saved row of the account
//   latest  the rows in the account's most recent import (rows it shares with earlier files included — it is the
//           file's content, not only what it added)
//   import  the rows in one chosen import
//   range   the rows whose exit falls on an ES trading day from..to (inclusive; 18:00 ET roll, as Daily review)
// One account at a time: accounts are never combined (performanceAnalytics.js D1).
//
// Two layers are kept distinct and both reported: PLATFORM ROWS (the Performance CSV's rows = lots, what Tradovate's own
// summary counts) and RECONSTRUCTED ROUND TRIPS (reconstruct.js, flat -> flat). A round trip is in scope only when ALL its
// rows are; one with only some rows in scope (a file or a date boundary cuts it) is left out of every figure and listed
// as `partialTrips` — never split, never guessed.
//
// The existing engines then run on the scoped trips unchanged (scopedAnalytics): overview, dailyStats, timeOfDay,
// lossStreaks, afterResult (analytics.js) and sessionIntel (sessionIntel.js).

import { tradingDayOf } from './time.js'
import { lotUid, indexTrips } from './reconstruct.js'
import { accountsOf } from './performanceAnalytics.js'
import { overview, dailyStats, timeOfDay, lossStreaks, confirmedIdeaStats, ideaSummary, attemptBuckets, reentryAfterLoss } from './analytics.js'
import { afterResultClosed } from './afterTrade.js'
import { reentryStudy } from './ideaMetrics.js'
import { sessionIntel } from './sessionIntel.js'

export const SCOPE_KINDS = Object.freeze(['all', 'latest', 'import', 'range'])
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export const rowDay = (lot) => tradingDayOf(lot.exitMs) // a platform row's trading day: its later (closing) timestamp

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const daysOf = (xs, f) => [...new Set(xs.map(f))].sort()

// The imports of one account, oldest first, with the trading days their rows cover. -> [{ importId, fileName, ... }]
export function accountImports(state, account) {
  const rowsByImport = new Map()
  for (const [uid, ids] of Object.entries(state.lotImports || {})) {
    const lot = state.lots[uid]
    if (!lot || lot.accountLabel !== account) continue
    for (const id of ids) { if (!rowsByImport.has(id)) rowsByImport.set(id, []); rowsByImport.get(id).push(lot) }
  }
  return (state.imports || []).filter((i) => i.accountLabel === account).map((i, n) => {
    const rows = rowsByImport.get(i.importId) || []
    const days = daysOf(rows, rowDay)
    return { importId: i.importId, fileName: i.fileName, order: n, rowCount: i.rowCount, rowsHeld: rows.length, added: i.added, alreadyKnown: i.alreadyKnown, firstDay: days[0] || null, lastDay: days[days.length - 1] || null, days }
  })
}

// What the scope bar can offer. -> { accounts, account, imports, latestImportId, firstDay, lastDay }
export function scopeOptions(lab, state, account = null) {
  const accounts = accountsOf(lab.lots.map((l) => ({ accountLabel: l.accountLabel, exitMs: l.exitMs })))
  const acct = account && accounts.includes(account) ? account : accounts[0] || null
  const imports = acct ? accountImports(state, acct).filter((i) => i.rowsHeld > 0) : []
  const days = daysOf(lab.lots.filter((l) => l.accountLabel === acct), rowDay)
  return { accounts, account: acct, imports, latestImportId: imports.length ? imports[imports.length - 1].importId : null, firstDay: days[0] || null, lastDay: days[days.length - 1] || null }
}

// A scope request -> a valid scope (anything malformed falls back to "all" of the default account, said in `note`).
export function normalizeScope(scope, opts) {
  const s = scope || {}
  const account = opts.account
  if (s.kind === 'latest') return opts.latestImportId ? { kind: 'latest', account, importId: opts.latestImportId } : { kind: 'all', account, note: 'no import to show' }
  if (s.kind === 'import') return opts.imports.some((i) => i.importId === s.importId) ? { kind: 'import', account, importId: s.importId } : { kind: 'all', account, note: 'that import is not in this account' }
  if (s.kind === 'range') {
    const from = DAY_RE.test(s.from || '') ? s.from : opts.firstDay
    const to = DAY_RE.test(s.to || '') ? s.to : opts.lastDay
    if (!from || !to) return { kind: 'all', account }
    return from <= to ? { kind: 'range', account, from, to } : { kind: 'range', account, from: to, to: from, note: 'the dates were swapped (from was after to)' }
  }
  return { kind: 'all', account }
}

// Resolve a NORMALIZED scope. -> { scope, label, lots, trips, partialTrips, rows, days, otherAccountRows, importNames }
export function resolveScope(lab, state, scope) {
  const acctLots = lab.lots.filter((l) => l.accountLabel === scope.account)
  let inRow
  if (scope.kind === 'latest' || scope.kind === 'import') inRow = (l) => (state.lotImports[lotUid(l)] || []).includes(scope.importId)
  else if (scope.kind === 'range') inRow = (l) => { const d = rowDay(l); return d >= scope.from && d <= scope.to }
  else inRow = () => true
  const lots = acctLots.filter(inRow)
  const uids = new Set(lots.map(lotUid))
  const trips = [], partialTrips = []
  for (const t of lab.trips) {
    if (t.accountLabel !== scope.account) continue
    const n = t.lotUids.filter((u) => uids.has(u)).length
    if (n === t.lotUids.length && n > 0) trips.push(t)
    else if (n > 0) partialTrips.push({ tripKey: t.tripKey, tradingDay: t.tradingDay, rowsIn: n, rows: t.lotUids.length, grossCents: t.grossCents })
  }
  const imp = scope.importId ? state.imports.find((i) => i.importId === scope.importId) : null
  const names = [...new Set(lots.flatMap((l) => (state.lotImports[lotUid(l)] || [])))].map((id) => state.imports.find((i) => i.importId === id)).filter(Boolean).map((i) => i.fileName)
  const days = daysOf(lots, rowDay)
  const label = scope.kind === 'all' ? 'All saved history'
    : scope.kind === 'range' ? `Trading days ${scope.from} to ${scope.to}`
      : `${scope.kind === 'latest' ? 'Latest import' : 'Import'}: ${imp ? imp.fileName : 'unknown file'}`
  return {
    scope, label, lots, trips, partialTrips, days,
    rows: lots.length,
    rowGrossCents: sum(lots.map((l) => l.grossCents)),
    tripGrossCents: sum(trips.map((t) => t.grossCents)),
    partialGrossCents: sum(partialTrips.map((t) => t.grossCents)),
    otherAccountRows: lab.lots.length - acctLots.length,
    outsideRows: acctLots.length - lots.length,
    importNames: names,
    // trading days the scope holds only part of for this account (rows outside the scope, or a cut round trip): their
    // session figures describe the part in view
    cutDays: [...new Set([...acctLots.filter((l) => !inRow(l)).map(rowDay), ...partialTrips.map((t) => t.tradingDay)])].filter((d) => days.includes(d) || trips.some((t) => t.tradingDay === d)).sort(),
  }
}

// A trading day is WHOLE in a scope when every row of that day — of every account in the history — belongs to a round trip
// the scope holds in full. Only then can a fee typed for that day (Daily review: one figure per day, not per account)
// belong to the scope's trips. -> Set of whole days among the scope's trip days
export function wholeDays(lab, res) {
  const held = new Set(res.trips.flatMap((t) => t.lotUids))
  const tripDays = new Set(res.trips.map((t) => t.tradingDay))
  const whole = new Set(tripDays)
  for (const l of lab.lots) { const d = rowDay(l); if (whole.has(d) && !held.has(lotUid(l))) whole.delete(d) }
  for (const t of lab.trips) if (whole.has(t.tradingDay) && t.lotUids.some((u) => !held.has(u))) whole.delete(t.tradingDay)
  return whole
}

// The typed figures that belong to a scope (never spread across trades):
//   day fees    only for the scope's WHOLE trading days (wholeDays): a fee typed for a day the scope holds only part of —
//               another import's rows, another account's trades, a round trip cut by the scope's edge — is withheld
//               (listed in withheldFeeDays) and that day has no net here; the typed fee itself is untouched
//   report fee  the whole-history total: only when the scope holds EVERY saved row of a single-account history ("all",
//               or a latest import / range that happens to be everything) and no day is withheld
//   summary     a broker summary's fees when it covers EXACTLY the scope's rows and matches (brokerSummary.js summaryForScope)
// -> { external, withheldFeeDays }
export function scopeFees(lab, external, res, { singleAccount = true, summaryFees = null } = {}) {
  const whole = wholeDays(lab, res)
  const typed = external.dayFeesCents || {}
  const tripDays = [...new Set(res.trips.map((t) => t.tradingDay))].sort()
  const dayFeesCents = Object.fromEntries(Object.entries(typed).filter(([d]) => whole.has(d)))
  const withheldFeeDays = tripDays.filter((d) => typed[d] != null && !whole.has(d))
  const reportFees = summaryFees != null ? summaryFees
    : singleAccount && !res.outsideRows && !res.otherAccountRows && !res.partialTrips.length && whole.size === tripDays.length ? external.reportFeesCents : null
  return { external: { ...external, dayFeesCents, reportFeesCents: reportFees }, withheldFeeDays }
}
export const scopedExternal = (lab, external, res, opts) => scopeFees(lab, external, res, opts).external

// The trader's ideas as a scope sees them: an idea counts only when ALL its round trips are in the scope (an idea cut by
// the scope's edge would mix attempts in and out of view). -> { decisions, edgeIdeas }
export function scopedDecisions(decisions, res) {
  const inScope = new Set(res.trips.map((t) => t.tripKey))
  const ideas = {}
  let edgeIdeas = 0
  for (const [id, i] of Object.entries(decisions.ideas || {})) {
    const n = i.tripKeys.filter((k) => inScope.has(k)).length
    if (n && n === i.tripKeys.length) ideas[id] = i
    else if (n) edgeIdeas++
  }
  return { decisions: { ...decisions, ideas }, edgeIdeas }
}

// Every analytics figure deriveLab computes, recomputed with the SAME engines on the scope's trips, ideas and fees
// (only when the whole history reconciles: lab.analytics exists). -> { ...lab.analytics shape, sessions, scope facts }
export function scopedAnalytics(lab, state, res, opts = {}) {
  if (!lab.analytics) return null
  const { external: ext, withheldFeeDays } = scopeFees(lab, state.external, res, opts)
  const { decisions, edgeIdeas } = scopedDecisions(state.decisions, res)
  const ideas = confirmedIdeaStats(decisions, res.trips)
  // "not in a confirmed idea" counts against ALL the trader's ideas: a trip in an idea that crosses the view's edge was
  // grouped (it is only left out of the idea figures here, said in the scope bar) — financial re-review LOW
  const grouped = new Set(Object.values(state.decisions.ideas || {}).flatMap((i) => i.tripKeys))
  return {
    overview: { ...overview(res.trips, decisions, ext), unreviewedTrips: res.trips.filter((t) => !grouped.has(t.tripKey)).length },
    daily: dailyStats(res.trips, decisions, ext),
    ideas,
    ideaSummary: ideaSummary(ideas),
    attempts: attemptBuckets(ideas),
    reentry: reentryAfterLoss(ideas),
    timeOfDay: timeOfDay(res.trips),
    streaks: lossStreaks(res.trips),
    afterResult: afterResultClosed(res.trips), // SC-015 Split ruling: entered at or after the trade closed (afterTrade.js)
    study: reentryStudy(ideas, indexTrips(res.trips)),
    provisional: { trips: res.trips.filter((t) => t.provisional).length, ideasAffected: ideas.filter((i) => i.sequenceUnavailable).map((i) => i.id) },
    sessions: sessionIntel(res.trips),
    external: ext,
    decisions,
    withheldFeeDays,
    edgeIdeas,
  }
}
