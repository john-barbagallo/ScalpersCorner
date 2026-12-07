// DISCIPLINE GUARD V1 — rapid re-entry and post-loss entries in imported trades. PURE, deterministic, retrospective.
//
// No second reconstruction engine: a NEW POSITION is exactly one reconstructed round trip's first fill
// (review/reconstruct.js: a flat -> ... -> flat cycle on one account + one contract, merged from the report's own fills).
// So a partial fill, a scale-in, an exit, a bracket / stop change, a CSV row or a position being closed is never an
// entry; a reversal is the closing trade plus a new one whose first fill is the reversing fill (reversalIn).
//
// Rules are measured inside a GROUP: one account label + one futures trading day (18:00 ET roll), and — when the scope
// is 'contract' — one contract root. Different accounts (and different histories / evaluations, which the caller
// never mixes) are never combined.
//
// For each entry (features, independent of any rule):
//   prev       the previous new position in the group (entry order). Same second -> `tieWithPrev` (order unproven).
//   lastClosed the trade of the group that actually CLOSED before this entry (latest exit; a trade still open at this
//              entry is NOT a result yet — unlike sessionIntel.nextTradePairs' entry order, whose gap is negative then).
//              A close in the SAME second as this entry counts only for a reversal of the same contract (one fill closes
//              and opens); otherwise its order is unknown and it is left out, with `closeTie`.
//   overlap    another position of the group was still open at this entry (said apart; it never hides a closed loss).
//   run        gross losses in a row by exit order up to lastClosed (a win or scratch ends it).
//   in1 / in5  new positions in the rolling 1 / 5 minutes ending at this entry (this one included).
// Evidence: an entry is COMPLETE when its round trip is proven (by the files, or by the owner's flat check —
// owner-confirmed, never broker-verified) and not provisional, and so is every trade its finding leans on;
// otherwise it is UNCERTAIN with the reasons. Uncertain entries are shown and counted apart, never dropped silently.

import { tradingDayOf } from '../review/time.js'
import { symbolRoot } from '../review/performance.js'

const PROVEN = new Set(['proven', 'owner'])
const byEntry = (a, b) => a.entryMs - b.entryMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)
const byExit = (a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// trips: the Lab's reconstructed round trips; index: Map tripKey -> { status } (execution/evidence.js statusIndex) or null
export function entryEvents(trips, index) {
  return (trips || []).map((t) => {
    const st = index ? (index.get(t.tripKey) || {}).status || null : null
    const why = []
    if (t.provisional) why.push('same-second')
    else if (!index) why.push('status-unknown')
    else if (!PROVEN.has(st)) why.push(st === 'check' ? 'boundary' : 'not-confirmable')
    return {
      // financial review L5: a symbol without a recognised root is its own contract (never merged with other unknowns)
      tripKey: t.tripKey, account: t.accountLabel, symbol: t.symbol, root: symbolRoot(t.symbol) || t.symbol, direction: t.direction,
      day: t.entryTradingDay || tradingDayOf(t.entryMs), exitDay: t.tradingDay || tradingDayOf(t.exitMs), entryMs: t.entryMs, exitMs: t.exitMs, qty: t.qty, grossCents: t.grossCents,
      reversalIn: Boolean(t.reversalIn), provisional: Boolean(t.provisional), status: st, complete: why.length === 0, why,
    }
  }).sort(byEntry)
}

// account (+ contract root) streams; within them, every rule is measured inside the ENTRY's trading day. A trade entered
// on the previous trading day that CLOSED on this one still counts as a close before the entry (financial review L1)
const streamKey = (e, scope) => (scope === 'contract' ? `${e.account}::${e.root}` : e.account)

// -> Map tripKey -> features, for one scope
export function features(events, scope) {
  const streams = new Map()
  for (const e of events) { const k = streamKey(e, scope); if (!streams.has(k)) streams.set(k, []); streams.get(k).push(e) }
  const out = new Map()
  for (const all of streams.values()) {
    all.sort(byEntry)
    const days = new Map()
    for (const e of all) { if (!days.has(e.day)) days.set(e.day, []); days.get(e.day).push(e) }
    for (const list of days.values()) {
      list.forEach((e, i) => {
        const prev = i ? list[i - 1] : null
        // closes that can come before this entry: same entry day, or entered earlier and exited on this trading day
        const pool = all.filter((x) => x !== e && x.entryMs <= e.entryMs && (x.day === e.day || x.exitDay === e.day))
        // a close in the SAME second as this entry: on the same contract the report's own fill order proves it came first
        // (one stream: a cycle closes before the next opens); on another contract the order is unknown -> kept, UNCERTAIN
        // (financial review M1: never dropped from the post-loss figures)
        const closeTie = pool.some((x) => x.exitMs === e.entryMs && x.symbol !== e.symbol)
        // verification L6: closes in the same second keep a loss LAST, so a tie never silently hides a post-loss entry
        const closed = pool.filter((x) => x.exitMs <= e.entryMs).sort((a, b) => a.exitMs - b.exitMs || (a.grossCents < 0) - (b.grossCents < 0) || byExit(a, b))
        const lastClosed = closed.length ? closed[closed.length - 1] : null
        let run = 0
        for (let j = closed.length - 1; j >= 0 && closed[j].grossCents < 0; j--) run++
        const runTrips = closed.slice(closed.length - run)
        // the latest LOSING close (financial review M2: a later win on another contract does not end a loss pause)
        const losses = closed.filter((x) => x.grossCents < 0)
        const lastLoss = losses.length ? losses[losses.length - 1] : null
        const overlap = pool.some((x) => x.entryMs < e.entryMs && x.exitMs > e.entryMs)
        const inWin = (w) => list.filter((x) => x.entryMs <= e.entryMs && x.entryMs > e.entryMs - w * 60000)
        const tieWithPrev = Boolean(prev && prev.entryMs === e.entryMs)
        out.set(e.tripKey, {
          e, prev, gapSec: prev ? (e.entryMs - prev.entryMs) / 1000 : null, tieWithPrev,
          lastClosed, minAfterClose: lastClosed ? (e.entryMs - lastClosed.exitMs) / 60000 : null, closeTie, overlap, run, runTrips,
          lastLoss, minAfterLoss: lastLoss ? (e.entryMs - lastLoss.exitMs) / 60000 : null,
          in1: inWin(1).length, in5: inWin(5).length, win1: inWin(1), win5: inWin(5),
          sameSecondInWindow: list.some((x) => x !== e && x.entryMs === e.entryMs),
        })
      })
    }
  }
  return out
}

// One entry against one rule set -> { gap, window, loss, streak } (each null = not outside, or { uncertain, lean: [trips] })
export function judge(f, rules) {
  if (!rules) return null
  const r = {}
  const lean = (trips) => ({ uncertain: [f.e, ...trips].some((t) => !t.complete) || f.tieWithPrev || f.closeTie, lean: trips.map((t) => t.tripKey) })
  r.gap = rules.gap.on && f.prev && f.gapSec < rules.gap.sec ? lean([f.prev]) : null
  const n = rules.window.min === 1 ? f.in1 : f.in5
  const inW = rules.window.min === 1 ? f.win1 : f.win5
  // financial review L3: every entry the window leans on counts for its certainty
  r.window = rules.window.on && n > rules.window.max ? { uncertain: inW.some((t) => !t.complete) || f.sameSecondInWindow, lean: inW.map((t) => t.tripKey) } : null
  const ll = f.lastLoss
  r.loss = rules.loss.on && ll && f.minAfterLoss < rules.loss.min ? lean([ll]) : null
  r.streak = rules.streak.on && f.run >= rules.streak.n && f.minAfterClose < rules.streak.min ? lean(f.runTrips) : null
  return r
}

const RULE_KEYS = ['gap', 'window', 'loss', 'streak']
const BUCKETS = [
  { key: 'u1', label: 'under 1 min', lo: 0, hi: 1 },
  { key: 'u5', label: '1 to 5 min', lo: 1, hi: 5 },
  { key: 'u15', label: '5 to 15 min', lo: 5, hi: 15 },
  { key: 'o15', label: '15 min or later', lo: 15, hi: Infinity },
]

// The review: what-if with the rules chosen TODAY (`rules`), and adherence against the rules genuinely saved BEFORE
// each entry (`rulesAt(entryMs)` -> rules | null). account: one label or null (all, each measured on its own).
export function guardReview(trips, index, { rules, rulesAt = null, account = null, streakN = null } = {}) {
  const all = entryEvents(trips, index).filter((e) => !account || e.account === account)
  const scope = rules ? rules.scope : 'account'
  const F = features(all, scope)
  const fOf = (e) => F.get(e.tripKey)
  const complete = all.filter((e) => e.complete).length

  const whatIf = {}
  for (const k of RULE_KEYS) whatIf[k] = { on: Boolean(rules && rules[k].on), n: 0, uncertain: 0, grossCents: 0, keys: [] }
  for (const e of all) {
    const j = judge(fOf(e), rules)
    if (!j) continue
    for (const k of RULE_KEYS) if (j[k]) { const w = whatIf[k]; w.n++; if (j[k].uncertain) w.uncertain++; w.grossCents += e.grossCents; w.keys.push(e.tripKey) }
  }

  // after a closed losing trade (any rule or none): how soon, and what happened next (gross)
  const afterLoss = all.map(fOf).filter((f) => f.lastClosed && f.lastClosed.grossCents < 0)
  const nRun = streakN || (rules && rules.streak ? rules.streak.n : 2)
  const afterRun = afterLoss.filter((f) => f.run >= nRun)
  const summ = (fs) => ({ n: fs.length, uncertain: fs.filter((f) => !f.e.complete || !f.lastClosed.complete || f.closeTie || f.runTrips.some((t) => !t.complete)).length, grossCents: sum(fs.map((f) => f.e.grossCents)), wins: fs.filter((f) => f.e.grossCents > 0).length, losses: fs.filter((f) => f.e.grossCents < 0).length, keys: fs.map((f) => f.e.tripKey) })
  const buckets = BUCKETS.map((b) => ({ ...b, ...summ(afterLoss.filter((f) => f.minAfterClose >= b.lo && f.minAfterClose < b.hi)) }))

  // adherence: only against rules saved before the entry; an entry with no rule in force is "before any rule"
  let adherence = null
  if (rulesAt) {
    const outside = {}
    // uncertainKeys (Weekly Review V1, additive): which of `keys` were judged on incomplete evidence or an order tie
    for (const k of RULE_KEYS) outside[k] = { n: 0, uncertain: 0, keys: [], uncertainKeys: [] }
    let checked = 0, beforeAny = 0, whileOff = 0
    // a rule's scope is the one saved with it: features per scope, computed once
    const byScope = { [scope]: F }
    for (const e of all) {
      const rs = rulesAt(e.entryMs)
      if (!rs) { beforeAny++; continue }
      // financial review M3: rules were saved, but the version in force had every rule off — said as such, never "no rules"
      if (rs.off) { whileOff++; continue }
      checked++
      if (!byScope[rs.scope]) byScope[rs.scope] = features(all, rs.scope)
      const j = judge(byScope[rs.scope].get(e.tripKey), rs)
      for (const k of RULE_KEYS) if (j[k]) { outside[k].n++; if (j[k].uncertain) { outside[k].uncertain++; outside[k].uncertainKeys.push(e.tripKey) } outside[k].keys.push(e.tripKey) }
    }
    adherence = { checked, beforeAny, whileOff, outside }
  }

  return {
    entries: all.length, complete, uncertain: all.length - complete,
    why: countBy(all.flatMap((e) => e.why)),
    overlapping: all.filter((e) => fOf(e).overlap).length,
    sameSecond: all.filter((e) => fOf(e).tieWithPrev || fOf(e).closeTie).length,
    accounts: [...new Set(all.map((e) => e.account))].sort(),
    scope, whatIf,
    afterLoss: { ...summ(afterLoss), buckets },
    afterRun: { run: nRun, ...summ(afterRun) },
    adherence,
    byKey: new Map(all.map((e) => [e.tripKey, { e, f: fOf(e) }])),
  }
}

function countBy(xs) { const m = {}; for (const x of xs) m[x] = (m[x] || 0) + 1; return m }

// Saved rule versions -> the rules in force at an instant for ONE history (null = none saved yet, or all off)
// versions: [{ id, at, h, e, rules }] (guardStore.js); match like plansInScope (h first, else the evaluation in workspace mode)
export function versionsInScope(versions, { historyId = null, evalId = null, mode = 'legacy' } = {}) {
  return (versions || []).filter((v) => (v.h != null && v.h === historyId) || (v.h == null && mode === 'workspace' && v.e != null && v.e === evalId) || (v.h == null && historyId == null && mode === 'legacy' && v.e == null))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
}
// -> null (no version saved before ms) | { off: true } (the version in force has every rule off) | rules
export function rulesInForce(scoped, ms) {
  let cur = null
  for (const v of scoped) { if (v.at <= ms) cur = v; else break }
  if (!cur || !cur.rules) return null
  return Object.values(cur.rules).some((x) => x && x.on) ? cur.rules : { off: true }
}
export const currentVersion = (scoped) => (scoped.length ? scoped[scoped.length - 1] : null)
