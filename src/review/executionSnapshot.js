// V1.4 EXECUTION ANALYTICS — what the imported Performance CSV establishes on its own, per account label, with its
// source and coverage. PURE, deterministic: no React, storage or network. Built ONLY from the Lab's existing engines
// (deriveLab, resolveScope / scopedAnalytics, sessionIntel, the Performance buckets), so every figure here equals the
// Lab's own figure for the same account — one truth, shown in more places.
//
// Honesty rules (V1.4 directive, 2026-11-01):
//   * nothing is produced unless the history reconciles internally (deriveLab recon.ok); a failed check withholds all;
//   * money is GROSS (prices × point value) unless a fee the owner TYPED for whole days, or a matching broker summary,
//     covers every day of the account: then a net is shown with its basis. A fee is never spread across trades;
//   * provisional round trips (same-second fills) are listed apart and never enter win/loss or sequence figures; their
//     gross stays in the money total (it is exact per row);
//   * boundary status comes from journalCandidates: 'proven' (the files show the position flat before and after),
//     'check' (first / last trading day of an export: a flat check would prove it), 'edge' (an export edge the data
//     cannot resolve), 'provisional', 'ineligible' (unreadable or shared fill ids). Only the label is self-attributed;
//     nothing here is broker-verified;
//   * planned stops, setups, rule answers and ideas are NOT here (discipline analytics need the owner).

import { resolveScope, scopedAnalytics } from './scope.js'
import { ownerFlatId } from './ownerFlat.js'
import { summaryForScope } from './brokerSummary.js'
import { tripMeasures, clockBuckets, sessionBuckets } from './performanceAnalytics.js'
import { resultStats } from './analytics.js'
import { symbolRoot } from './performance.js'
import { patternsFor } from './patterns.js'
import { feeLedger } from './feeView.js'
import { pairingNoteFor } from './fillPairing.js'

export const EXEC_SNAPSHOT_VERSION = 'EXEC-1'
export const BOUNDARY = Object.freeze(['proven', 'check', 'edge', 'provisional', 'ineligible']) // + 'owner': a 'check' trip the owner's flat check proved

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const uniq = (xs) => [...new Set(xs)]
const byExit = (a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)

// tripKey -> { status, syncId, checkKey } from journalCandidates' output (the same classification the Journal uses)
export function boundaryIndex(jcand) {
  const out = new Map()
  if (!jcand) return out
  for (const c of jcand.candidates || []) out.set(c.tripKey, { status: 'proven', syncId: c.syncId, checkKey: null })
  for (const c of jcand.pending || []) out.set(c.tripKey, { status: 'check', syncId: c.syncId, checkKey: c.check ? c.check.key : null })
  const watch = new Map((jcand.watch || []).map((w) => [w.tripKey, w]))
  for (const i of jcand.ineligible || []) {
    const status = i.reason === 'provisional' ? 'provisional' : i.reason === 'export-edge' ? 'edge' : 'ineligible'
    out.set(i.tripKey, { status, syncId: watch.has(i.tripKey) ? watch.get(i.tripKey).syncId : null, checkKey: null, reason: i.reason })
  }
  return out
}

// Longest runs of winning / losing round trips in one session (account + trading day), in exit order. A provisional
// trip or a scratch ends a run (a scratch is neither). -> { win, loss }
export function streakRuns(trips) {
  const sessions = new Map()
  for (const t of [...trips].sort(byExit)) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!sessions.has(k)) sessions.set(k, [])
    sessions.get(k).push(t)
  }
  let win = 0, loss = 0
  for (const list of sessions.values()) {
    let w = 0, l = 0
    for (const t of list) {
      if (t.provisional) { w = 0; l = 0; continue }
      if (t.grossCents > 0) { w++; l = 0 } else if (t.grossCents < 0) { l++; w = 0 } else { w = 0; l = 0 }
      win = Math.max(win, w); loss = Math.max(loss, l)
    }
  }
  return { win, loss }
}

const bucketRow = (b) => ({ key: String(b.key), label: b.label, n: b.n, status: b.status, totalCents: b.totalCents ?? null, winRate: b.winRate ?? null, avgCents: b.avgCents ?? null })

// A round trip is COUNTED in win/loss, bucket and sequence figures only when its boundary is proven: by the imported files
// ('proven') or by the owner's flat check ('owner' — owner-confirmed, never broker-verified). Every other trip ('check',
// 'edge', 'provisional', 'ineligible') stays in the exact gross and is described apart, never as a complete round trip
// (financial review 2026-11-01, HIGH 1).
export const isCounted = (status) => status === 'proven' || status === 'owner'
export { ownerFlatId }

function accountBlock(lab, state, account, { single, summaries, boundary, ownerFlat }) {
  const full = resolveScope(lab, state, { kind: 'all', account })
  const fit = summaryForScope(summaries, lab, full)
  const status = (t) => {
    const e = boundary.get(t.tripKey) || { status: t.provisional ? 'provisional' : 'ineligible', checkKey: null }
    return e.status === 'check' && ownerFlat.has(ownerFlatId(t.tripKey, e.checkKey)) ? 'owner' : e.status
  }
  // the SAME engines, with every not-counted trip handled as provisional: it keeps its gross in the totals, and is left
  // out of win/loss counts; a session holding one has no realized path, and re-entry pairs / streaks never bridge it
  const res = { ...full, trips: full.trips.map((t) => (isCounted(status(t)) || t.provisional ? t : { ...t, provisional: true })) }
  const a = scopedAnalytics(lab, state, res, { singleAccount: single, summaryFees: fit ? fit.summary.feesCents : null })
  const o = a.overview
  // FEE-1 (review/feeView.js) is the authority on fees: same account and evidence, same answer as the Lab's Overview. The money and
  // day figures below hold only what it calls supported by a supplied figure; estimates stay in feeLedger, beside them.
  const ledger = feeLedger(lab, state, account)
  const feeDay = new Map(ledger.days.map((x) => [x.day, x]))
  const counts = Object.fromEntries([...BOUNDARY, 'owner'].map((k) => [k, 0]))
  for (const t of full.trips) counts[status(t)]++
  const settled = res.trips.filter((t) => !t.provisional)
  const apart = full.trips.filter((t) => !isCounted(status(t)))
  const ms = settled.map((t) => tripMeasures(t))
  const giveback = new Map(a.sessions.sessions.map((s) => [s.day, s]))
  const withheld = new Set(a.withheldFeeDays)
  const dayActual = (day) => !withheld.has(day) && Boolean(feeDay.get(day)) && feeDay.get(day).provenance === 'actual'
  const days = a.daily.map((d) => {
    const g = giveback.get(d.day)
    return {
      day: d.day, trips: d.roundTrips, notCounted: d.provisionalTrips, rows: d.sourceRows,
      wins: d.wins, losses: d.losses, scratches: d.scratches, grossCents: d.grossCents,
      feesCents: dayActual(d.day) ? d.feesCents : null, feeWithheld: withheld.has(d.day),
      netCents: dayActual(d.day) ? d.netCents : null,
      pathUnavailable: d.pathUnavailable, highCents: d.highCents, closeCents: d.closeCents, drawdownCents: d.drawdownCents,
      givebackCents: g ? g.givebackCents : null, tradesAfterPeak: g ? g.tradesAfterPeak : null,
    }
  })
  const supported = ledger.state === 'actual'
  const fees = supported
    ? { ...o.fees, mode: ledger.typedOnly ? 'days' : 'report', feesCents: ledger.feesCents }
    : { ...o.fees, mode: o.fees.knownDays ? 'partial' : 'none', feesCents: null }
  const netCents = supported ? ledger.actualNetCents : null
  const netBasis = !supported ? null : ledger.typedOnly ? 'day-fees' : 'broker-summary'
  const fillIds = uniq(res.lots.flatMap((l) => [l.buyFillId, l.sellFillId]).filter((x) => x != null).map(String))
  const imports = uniq(res.lots.flatMap((l) => state.lotImports[`${l.accountLabel}::${l.lotKey}`] || []))
  const money = {
    grossCents: o.totalCents, // every round trip, provisional included: the exact gross of the rows
    rowGrossCents: res.rowGrossCents,
    fees: { mode: fees.mode, feesCents: fees.feesCents, knownDays: fees.knownDays, days: fees.days, withheldDays: a.withheldFeeDays.length },
    netCents,
    netBasis,
  }
  const timeZones = uniq(state.imports.filter((i) => imports.includes(i.importId)).map((i) => i.timeZone)).sort()
  return {
    account,
    selfAttributed: true, // the label is the owner's own; the CSV does not identify the broker account
    coverage: {
      files: imports.length,
      rows: res.rows,
      fills: fillIds.length,
      trips: res.trips.length,
      counted: settled.length,
      // what the Lab's Overview counts in win/loss (every trip but same-second ones): the gap to `counted` is explained
      // to the owner by the boundary counts (Insights › Execution, "Compared with the Lab")
      labSettled: full.trips.filter((t) => !t.provisional).length,
      boundary: counts,
      days: res.days.length,
      firstDay: res.days[0] || null,
      lastDay: res.days[res.days.length - 1] || null,
      roots: uniq(res.trips.map((t) => symbolRoot(t.symbol))).sort(),
      symbols: uniq(res.trips.map((t) => t.symbol)).sort(),
      timeZones,
    },
    money,
    pairingNote: pairingNoteFor(state, account), // fills split across files that cannot be proven either way: said beside the money
    // Commission calibration (contract FEE-1): the fee selector's view of this label. `money` and `days` hold its supplied figures
    // only, never an estimate. Cut it to a range with feeView.js cutFeeView
    feeLedger: ledger,
    // win / loss figures over COUNTED round trips (gross, before fees); below MIN_SAMPLE they are "building"
    trips: (({ n, wins, losses, scratches, winRate, avgCents, avgWinCents, avgLossCents, profitFactor, largestWinCents, largestLossCents, building }) =>
      ({ n, wins, losses, scratches, winRate, avgCents, avgWinCents, avgLossCents, profitFactor, largestWinCents, largestLossCents, building }))(resultStats(settled.map((t) => t.grossCents))),
    // the trips not counted above, described apart (gross only, never as complete round trips)
    apart: { n: apart.length, grossCents: apart.reduce((x, t) => x + t.grossCents, 0), wins: apart.filter((t) => t.grossCents > 0).length, losses: apart.filter((t) => t.grossCents < 0).length },
    days,
    sequence: {
      streaks: { ...streakRuns(res.trips), lossStreaks: a.sessions.streaks.count },
      reentry: { metric: a.sessions.reentry.metric, rapidMin: a.sessions.reentry.rapidMin, pairs: a.sessions.reentry.pairs, enteredBeforePrevClosed: a.sessions.reentry.enteredBeforePrevClosed, groups: a.sessions.reentry.groups.map((g) => ({ key: g.key, label: g.label, n: g.n, wins: g.wins, losses: g.losses, totalCents: g.totalCents, avgCents: g.avgCents, sizedUp: g.sizedUp })) },
      giveback: (({ sessions, pathUnavailable, peakedAboveZero, gaveBackMost, peakedThenRed, givebackCents, closedAtPeak, givebackShareRule, building }) =>
        ({ sessions, pathUnavailable, peakedAboveZero, gaveBackMost, peakedThenRed, givebackCents, closedAtPeak, givebackShareRule, building }))(a.sessions.summary),
      // the largest drop within one day over days whose path is known; null when no day's path is known
      drawdownCents: o.drawdownDaysUnavailable >= a.daily.length ? null : o.worstDayDrawdownCents,
      drawdownDaysUnavailable: o.drawdownDaysUnavailable,
    },
    time: { sessions: sessionBuckets(ms).filter((b) => b.n).map(bucketRow), hourly: clockBuckets(ms, 60).map(bucketRow) },
    list: [...full.trips].sort(byExit).map((t) => {
      const b = boundary.get(t.tripKey) || { syncId: null, checkKey: null }
      return {
        tripKey: t.tripKey, syncId: b.syncId || null, checkKey: b.checkKey || null, status: status(t),
        day: t.tradingDay, entryMs: t.entryMs, exitMs: t.exitMs, symbol: t.symbol, direction: t.direction,
        qty: t.qty, maxPosition: t.maxPosition, entryAvg: t.entryAvg, exitAvg: t.exitAvg, grossCents: t.grossCents,
        fills: t.fillIds.length, rows: t.lotUids.length,
      }
    }),
    // V1.6: how the account traded (patterns.js) — every group names the round trips it holds
    patterns: patternsFor(res.trips, days, money, { timeZones }),
    // V1.7: the Lab's OPTIONAL setup suggestions for this label (ideas.suggestIdeas: same account, contract, direction
    // and trading day, close re-entries) — offered beside a day's review; never confirmed, never counted anywhere
    setupSuggestions: ((byKey) => (lab.suggestions || []).filter((g) => g.tripKeys.length && g.tripKeys.every((k) => byKey.has(k)))
      .map((g) => ({ day: byKey.get(g.tripKeys[0]).tradingDay || null, tripKeys: [...g.tripKeys] })))(new Map(full.trips.map((t) => [t.tripKey, t]))),
  }
}

// lab = deriveLab(view); view = the Lab state the Lab's own figures use (whole-history report figures left out, D5);
// jcand = journalCandidates(lab, …); summaries = the history's broker summaries; ownerFlat = ownerFlatId()s whose flat check
// the owner answered (the shell's Journal sync rule, journal/csvSync.js withFlatChecks); history = { label, archived }.
// -> null (nothing imported) | { v, status: 'withheld', failedChecks } | { v, status: 'ready', history, accounts: [block] }
export function executionSnapshot(lab, view, jcand, { summaries = [], ownerFlat = new Set(), history = null } = {}) {
  if (!view || !view.imports || !view.imports.length) return null
  const hist = { label: history && typeof history.label === 'string' && history.label ? history.label : null, archived: Boolean(history && history.archived) }
  if (!lab.recon.ok || !lab.analytics) return { v: EXEC_SNAPSHOT_VERSION, status: 'withheld', history: hist, failedChecks: lab.recon.checks.filter((c) => c.status === 'fail').length, accounts: [] }
  const labels = uniq(lab.lots.map((l) => l.accountLabel)).sort()
  const boundary = boundaryIndex(jcand)
  const accounts = labels.map((account) => accountBlock(lab, view, account, { single: labels.length === 1, summaries, boundary, ownerFlat }))
  // the account most recently traded first (never combined: each block is one label)
  const lastExit = (b) => Math.max(...b.list.map((t) => t.exitMs), -Infinity)
  accounts.sort((x, y) => lastExit(y) - lastExit(x) || (x.account < y.account ? -1 : 1))
  return { v: EXEC_SNAPSHOT_VERSION, status: 'ready', history: hist, accounts }
}

