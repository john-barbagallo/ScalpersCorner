// V1.7 Daily review — the few observations worth a look on ONE trading day of ONE account label. PURE, deterministic.
// Built only from the existing engines, over the same round trips the Lab's Daily review uses for that day:
//   * giveback     — sessionIntel.sessionGiveback (the closed-trade path: best point, close, the trips after the best
//                    point). Never an open-trade or account drawdown;
//   * losing run   — analytics.lossStreaks, a run of LONG_STREAK+ losing round trips in a row (exit order);
//   * quick next   — afterTrade.afterPairs (SC-015 Split ruling): a trade entered at or after a losing trade closed,
//                    within RAPID_REENTRY_MIN of that exit;
//   * larger size  — the same pairs: such a trade with more contracts than the losing trade before it.
// Materiality uses the Lab's existing thresholds (sessionConfig.js), so ordinary variance is not dramatised: a giveback
// is named only when the session closed at least GIVEBACK_SHARE below its best point (the Daily review's "gave back
// most"), a losing run only from LONG_STREAK trips (its "loss streak worth naming").
// Like the Lab's Daily review (and unlike Insights' counted-only figures), a finding uses EVERY round trip of the day
// except a provisional same-second one; each names exactly the round trips it is about (`tripKeys`) and how many of
// them are not proven yet (`unchecked`: start or end not proven by the files and not answered by the owner's flat
// check, or ineligible), so that difference is always said, never hidden. They describe what happened; they never say why,
// never judge discipline, never advise. At most MAX_FINDINGS, in the fixed order above (the giveback first: it is the
// one that changes how a day reads), skipping one that names the same trips as an earlier one.
//
// trips: the account block's list rows (executionSnapshot `list`) — { tripKey, status, day, entryMs, exitMs, qty,
// grossCents } — for any days; only `day` is used.

import { sessionGiveback } from './sessionIntel.js'
import { afterPairs } from './afterTrade.js'
import { lossStreaks } from './analytics.js'
import { RAPID_REENTRY_MIN, GIVEBACK_SHARE, LONG_STREAK } from './sessionConfig.js'

export const DAY_FINDINGS_VERSION = 'DAYFIND-1'
export const MAX_FINDINGS = 3
// counted as "not proven yet": anything but proven by the files, proven by the owner's flat check, or provisional
// (a provisional same-second trip never enters a path at all)
const PROVEN = new Set(['proven', 'owner'])
const byExit = (a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// list rows -> the round-trip shape the engines read (a same-second fill pair stays provisional, as in the Lab)
const toTrip = (account) => (r) => ({
  tripKey: r.tripKey, accountLabel: account, tradingDay: r.day, entryMs: r.entryMs, exitMs: r.exitMs,
  grossCents: r.grossCents, qty: r.qty, provisional: r.status === 'provisional', status: r.status,
})

function finding(key, title, detail, trips) {
  return {
    key, title, detail,
    tripKeys: trips.map((t) => t.tripKey),
    n: trips.length,
    grossCents: sum(trips.map((t) => t.grossCents)),
    unchecked: trips.filter((t) => !PROVEN.has(t.status) && t.status !== 'provisional').length,
  }
}

// -> { account, day, trips, giveback: row | null, findings: [finding] }
export function dayFindings(account, list, day, { rapidMin = RAPID_REENTRY_MIN, fmt = (c) => String(c), fmtAbs = (c) => String(Math.abs(c)) } = {}) {
  const trips = (list || []).filter((r) => r.day === day).map(toTrip(account)).sort(byExit)
  const out = { version: DAY_FINDINGS_VERSION, account, day, trips: trips.length, giveback: null, findings: [] }
  if (!trips.length) return out
  const byKey = new Map(trips.map((t) => [t.tripKey, t]))
  const all = []

  // 1 giveback from the best closed-trade point (the Lab's Daily review row for this day, same function)
  const g = sessionGiveback({ account, day, trips })
  out.giveback = g
  if (!g.pathUnavailable && g.peakCents > 0 && g.givebackCents > 0 && g.tradesAfterPeak > 0 && g.givebackShare >= GIVEBACK_SHARE) {
    const after = g.afterPeakTripKeys.map((k) => byKey.get(k))
    all.push(finding('giveback', `Up ${fmt(g.peakCents)} at the best closed-trade point, finished at ${fmt(g.closeCents)}`,
      `${fmtAbs(g.givebackCents)} given back by the ${after.length === 1 ? 'round trip' : `${after.length} round trips`} after that point (gross, closed trades only)`, after))
  }

  // 2 the longest losing run of the day (exit order)
  const runs = lossStreaks(trips).streaks.filter((r) => r.length >= LONG_STREAK)
  if (runs.length) {
    const longest = runs.reduce((a, b) => (b.length > a.length ? b : a))
    const run = longest.tripKeys.map((k) => byKey.get(k))
    all.push(finding('loss-run', `${run.length} losing round trips in a row`, `${fmt(sum(run.map((t) => t.grossCents)))} together (gross)`, run))
  }

  // 3 + 4 the next trade after a losing one: entered at or after it closed (SC-015; pairs never bridge a provisional trip)
  const pairs = afterPairs(trips).filter((p) => p.prev.grossCents < 0)
  // Discipline Guard V1 (verified defect): "within N min of a losing exit" needs an entry AT or AFTER that exit — a next
  // trade entered while the losing one was still open has a negative gap and was never "after" the loss (it stays in the
  // entry-order metric elsewhere; only this finding's claim is narrowed)
  const quick = pairs.filter((p) => p.gapMin >= 0 && p.gapMin < rapidMin).map((p) => p.t)
  if (quick.length) {
    all.push(finding('quick-next', `${quick.length === 1 ? 'A next trade' : `${quick.length} next trades`} within ${rapidMin} min of a losing exit`,
      `${fmt(sum(quick.map((t) => t.grossCents)))} together (gross) · entered after the losing trade closed`, quick))
  }
  const larger = pairs.filter((p) => p.qtyChange > 0).map((p) => p.t)
  if (larger.length) {
    all.push(finding('size-up', `${larger.length === 1 ? 'A next trade' : `${larger.length} next trades`} with more contracts than the losing trade before`,
      `${fmt(sum(larger.map((t) => t.grossCents)))} together (gross)`, larger))
  }

  const seen = []
  for (const f of all) {
    const id = [...f.tripKeys].sort().join('|')
    if (seen.includes(id)) continue
    seen.push(id)
    out.findings.push(f)
    if (out.findings.length >= MAX_FINDINGS) break
  }
  return out
}
