// EXECUTION INTELLIGENCE V1 — what was planned, what was executed, how it was managed, what it realized against valid
// initial risk. PURE. Built on the Lab's own reconstruction (lab.trips: one round trip = one trade, fills never counted
// as trades) and the trader's attached plans. It adds what the existing Review / Insights views do not have: plans,
// R against planned risk, position management and plan adherence. Time-of-day / long-short / streak figures stay where
// they already are (Performance, Patterns, Insights) and are not recomputed here.
//
// Every group carries its sample size; under MIN_SAMPLE trades it is "building" (the cockpit's existing rule) and no
// comparison is offered as a pattern. Nothing here says why a result happened.

import { tripManagement } from './management.js'
import { realizedR } from './rMultiple.js'
import { editedAfter } from './tradePlan.js'
import { symbolRoot } from '../review/performance.js'
import { MIN_SAMPLE } from '../review/analytics.js'
import { contractSpec } from '../session/contractRisk.js'
import { rateEvidenceStatus } from '../review/feeRates.js'
import { lastClosedBefore } from '../review/afterTrade.js'

export const EXEC_INTEL_VERSION = 'EXI-1'
export const HOLD_BUCKETS = Object.freeze([
  { id: 'lt1', label: 'Under 1 min', max: 1 }, { id: '1-5', label: '1–5 min', max: 5 }, { id: '5-15', label: '5–15 min', max: 15 },
  { id: '15-60', label: '15–60 min', max: 60 }, { id: 'gt60', label: 'Over 60 min', max: Infinity },
])
const holdBucket = (m) => HOLD_BUCKETS.find((b) => m < b.max).id

// plans that describe THIS history / evaluation (like the observation log): same history id; or, without one, the same
// evaluation in workspace mode; or, with no account list at all, plans with neither
export function plansInScope(plans, { historyId = null, evalId = null, mode = 'legacy' } = {}) {
  return (plans || []).filter((p) => (p.h != null && p.h === historyId) || (p.h == null && mode === 'workspace' && p.e != null && p.e === evalId) || (p.h == null && historyId == null && mode === 'legacy' && p.e == null))
}

// a plan's attachment, resolved against the current trades:
//   'linked'     the same trade key
//   'reimported' the trade key changed after a later import extended the same position (same account, contract, FIRST
//                fill): the same trade, re-identified — shown so, never silently
//   'missing'    the attached trade is not in this history (removed, or another history)
export function resolveLink(plan, tripsByKey, trips) {
  if (!plan.link) return null
  const t = tripsByKey[plan.link.tripKey]
  if (t) return { state: 'linked', trip: t }
  // account | symbol | first fill | last fill — parsed from the END (the ids and symbol never hold '|')
  const parts = plan.link.tripKey.split('|')
  const sym = parts[parts.length - 3], acct = parts.slice(0, parts.length - 3).join('|')
  const same = trips.filter((x) => x.accountLabel === acct && x.symbol === sym && String(x.fillIds[0]) === plan.link.firstFill)
  return same.length === 1 ? { state: 'reimported', trip: same[0] } : { state: 'missing', trip: null }
}

// plans that could be attached to a trade: unattached, in scope, same contract root and direction, saved on the trade's
// entry trading day BEFORE its first fill (pre-trade plans only — a retrospective plan is created for one trade)
// (a plan saved before the 18:00 ET open of the session it is for — e.g. Sunday afternoon — still qualifies: within the
// 12 hours before the entry; a plan naming its exact contract only for that contract)
export const CANDIDATE_WINDOW_MS = 12 * 3600 * 1000
export function candidatesFor(trip, plans) {
  const root = symbolRoot(trip.symbol)
  return plans.filter((p) => !p.link && p.method === 'pre-trade' && p.root === root && p.direction === trip.direction
    && (!p.contract || p.contract.toUpperCase() === String(trip.symbol).toUpperCase())
    && p.capturedAt < trip.entryMs && trip.entryMs - p.capturedAt <= CANDIDATE_WINDOW_MS)
    .sort((a, b) => b.capturedAt - a.capturedAt)
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
function group(rows) {
  const r = rows.filter((x) => x.r && x.r.status === 'ok')
  return {
    n: rows.length, grossCents: rows.reduce((a, x) => a + x.trip.grossCents, 0),
    avgGrossCents: rows.length ? Math.round(rows.reduce((a, x) => a + x.trip.grossCents, 0) / rows.length) : null,
    winners: rows.filter((x) => x.trip.grossCents > 0).length,
    rN: r.length, avgR: avg(r.map((x) => x.r.grossR)),
    building: rows.length < MIN_SAMPLE,
  }
}

// lab: deriveLab(state); state: the Lab history (lots, feeRates); plans: ALL device plans (filtered here to scope)
// opts: { account, from, to, historyId, evalId, mode, obs }
export function executionIntel(lab, state, plans, opts = {}) {
  const { account = null, from = null, to = null, obs = null } = opts
  const scoped = plansInScope(plans, opts)
  const trips = (lab.trips || []).filter((t) => (!account || t.accountLabel === account) && (!from || t.tradingDay >= from) && (!to || t.tradingDay <= to))
  // attachments: plan -> trade (resolved); one trade, one plan
  const planOf = new Map(), links = []
  for (const p of scoped) {
    const res = resolveLink(p, lab.tripsByKey || {}, lab.trips || [])
    if (res) links.push({ plan: p, ...res })
  }
  // a direct attachment wins over a re-identified one (security review L2)
  for (const l of [...links].sort((a, b) => (a.state === 'linked' ? 0 : 1) - (b.state === 'linked' ? 0 : 1))) {
    if (l.trip && !planOf.has(l.trip.tripKey)) planOf.set(l.trip.tripKey, { plan: l.plan, state: l.state })
  }
  // sequence within each account's trading day (by entry), and the previous trade's result
  const byDay = new Map()
  for (const t of [...trips].sort((a, b) => a.entryMs - b.entryMs || (a.tripKey < b.tripKey ? -1 : 1))) {
    const k = `${t.accountLabel}|${t.entryTradingDay}`
    if (!byDay.has(k)) byDay.set(k, [])
    byDay.get(k).push(t)
  }
  // Daily Trading Workflow V1: which unattached pre-trade plans each trade could take (the same rule as the trade detail's
  // list) — shown as a marker only; attaching stays the trader's explicit choice
  const unattachedPlans = scoped.filter((p) => !p.link)
  const rows = []
  for (const list of byDay.values()) {
    list.forEach((t, i) => {
      const att = planOf.get(t.tripKey) || null
      const incomplete = Boolean(t.provisional)
      const m = tripManagement(t, state.lots || {})
      const r = realizedR(t, att && att.plan, { feeRates: state.feeRates || [], incomplete, rateUsable: (rate) => { try { return rateEvidenceStatus(rate, lab, state).ok !== false } catch { return false } } })
      // financial review M4: "after" = the latest trade of the day that had CLOSED before this one began (a trade still
      // open at this entry is not a result yet); a provisional one does not count. SC-015 (D2 = A): the shared predicate
      // (review/afterTrade.js) — a close in the same second as this entry counts (a reversal is "after" the trade it closed)
      const prevT = lastClosedBefore(t, list.slice(0, i).filter((x) => !x.provisional))
      const overlap = !prevT && list.slice(0, i).some((x) => x.exitMs >= t.entryMs)
      rows.push({
        trip: t, tripKey: t.tripKey, root: symbolRoot(t.symbol), family: (contractSpec(symbolRoot(t.symbol)) || {}).family || null,
        seq: i + 1, after: prevT ? (prevT.grossCents > 0 ? 'win' : prevT.grossCents < 0 ? 'loss' : 'even') : overlap ? 'overlap' : 'first',
        hold: holdBucket(m.holdMin), m, plan: att ? att.plan : null, linkState: att ? att.state : null, r, incomplete,
        editedAfter: att ? editedAfter(att.plan, t.entryMs) : false,
        candidates: att ? [] : candidatesFor(t, unattachedPlans).map((p) => p.id),
      })
    })
  }
  rows.sort((a, b) => b.trip.entryMs - a.trip.entryMs)
  const eligible = rows.filter((x) => !x.trip.provisional)
  // a re-identified attachment counts only once the trader confirms it is the same trade (security review L2)
  const valid = eligible.filter((x) => x.r.status === 'ok' && x.linkState !== 'reimported')

  // ---- overview ----
  const withPlan = eligible.filter((x) => x.plan && x.linkState !== 'reimported')
  const sizing = { more: 0, less: 0, asPlanned: 0 }
  for (const x of withPlan) { const q = x.plan.baseline.qty; if (x.m.peakQty > q) sizing.more++; else if (x.m.peakQty < q) sizing.less++; else sizing.asPlanned++ }
  const holds = eligible.map((x) => x.m.holdMin).sort((a, b) => a - b)
  const overview = {
    trades: eligible.length, grossCents: eligible.reduce((a, x) => a + x.trip.grossCents, 0),
    provisional: rows.length - eligible.length,
    withPlan: withPlan.length, validR: valid.length,
    avgGrossR: avg(valid.map((x) => x.r.grossR)),
    afterFee: { n: valid.filter((x) => x.r.afterFee.state === 'estimated').length, avgR: avg(valid.filter((x) => x.r.afterFee.state === 'estimated').map((x) => x.r.afterFee.r)) },
    retrospectiveR: valid.filter((x) => x.r.retrospective).length,
    sizing,
    medianHoldMin: holds.length ? (holds.length % 2 ? holds[(holds.length - 1) / 2] : (holds[holds.length / 2 - 1] + holds[holds.length / 2]) / 2) : null,
    scaled: eligible.filter((x) => x.m.scaled).length,
    partial: eligible.filter((x) => x.m.partialExits.length).length,
  }

  // ---- patterns (each trade once per dimension) ----
  const by = (key, order) => order.map(([id, label]) => ({ id, label, ...group(eligible.filter((x) => key(x) === id)) })).filter((g) => g.n)
  const patterns = {
    scaling: by((x) => (x.m.scaled ? 'scaled' : 'single'), [['single', 'One entry'], ['scaled', 'Added to the position']]),
    exits: by((x) => (x.m.partialExits.length ? 'partial' : 'single'), [['single', 'One exit'], ['partial', 'Partial exits']]),
    sequence: by((x) => (x.seq === 1 ? '1' : x.seq === 2 ? '2' : '3+'), [['1', 'First trade of the day'], ['2', 'Second trade'], ['3+', 'Third or later']]),
    after: by((x) => x.after, [['first', 'First trade of the day'], ['win', 'After a winning trade'], ['loss', 'After a losing trade'], ['even', 'After a flat trade'], ['overlap', 'Entered while another trade was open']]),
    hold: by((x) => x.hold, HOLD_BUCKETS.map((b) => [b.id, b.label])),
    // points are compared only inside one market family (ES with MES, NQ with MNQ…), never across markets
    family: [...new Set(eligible.map((x) => x.family))].map((f) => {
      const rs = eligible.filter((x) => x.family === f)
      return { id: f, label: (contractSpec(rs[0].root) || {}).familyName || f, ...group(rs), avgPoints: avg(rs.map((x) => x.m.pointsPerContract)) }
    }),
  }

  // ---- priority issues: only what the evidence shows; a loss alone is never a violation ----
  const issues = []
  const push = (kind, level, text, tripKeys, inferred = false) => { if (tripKeys.length) issues.push({ kind, level, text, tripKeys, inferred }) }
  // INFERRED: an "add" is an opening fill in a later second than the first (management.js groups same-second fills as one
  // execution because the report has no broker order ids). One order filled across seconds cannot be ruled out, so this
  // is a possible plan issue to check, never a certain one.
  push('scaled-against-plan', 'rule', 'Possibly added to the position although the attached plan said adding was not allowed — inferred from entry fills in different seconds; the report has no broker order ids, so one order filled across seconds cannot be ruled out', eligible.filter((x) => x.plan && x.plan.scaling === 'not-allowed' && x.m.scaled).map((x) => x.tripKey), true)
  push('oversize', 'rule', 'Peak position larger than the plan’s intended contracts', eligible.filter((x) => x.plan && x.m.peakQty > x.plan.baseline.qty).map((x) => x.tripKey))
  push('over-budget', 'rule', 'Planned risk above the risk budget recorded in the plan', eligible.filter((x) => x.r.status === 'ok' && x.r.overBudget).map((x) => x.tripKey))
  push('mismatch', 'evidence', 'Attached plan is for another contract or direction', eligible.filter((x) => x.r.status === 'mismatch').map((x) => x.tripKey))
  push('reimported', 'evidence', 'Plan attachment re-identified after a later import changed the trade’s last fill — check it is the same trade', eligible.filter((x) => x.linkState === 'reimported').map((x) => x.tripKey))
  push('edited-after', 'evidence', 'Plan edited after the trade began (R uses the original plan unless corrected with a reason)', eligible.filter((x) => x.editedAfter).map((x) => x.tripKey))
  push('no-plan', 'evidence', 'No plan attached — no R', eligible.filter((x) => !x.plan).map((x) => x.tripKey))
  push('no-fees', 'evidence', 'R is gross only — no approved per-contract fee rate for the account and contract', valid.filter((x) => x.r.afterFee.state !== 'estimated').map((x) => x.tripKey))
  push('edge', 'evidence', 'R at an export edge — the first or last trade of a contract in your files; a position open at the export start or end may be cut', valid.filter((x) => x.r.edge).map((x) => x.tripKey))
  const orphan = links.filter((l) => l.state === 'missing').map((l) => l.plan)

  // ---- readiness coverage (Trading Intelligence owns the comparisons): trades whose session had a pre-trade reading ----
  // linkSession / READINESS_FIELDS are Trading Intelligence's own (intel/link.js), passed in by the app so the Review's
  // import graph stays the Lab's (review-privacy.test.js)
  const { linkSession = null, readinessFields = [] } = opts
  let readiness = null
  if (obs && linkSession) {
    const firstByDay = new Map()
    for (const x of eligible) { const k = `${x.trip.accountLabel}|${x.trip.entryTradingDay}`; const f = firstByDay.get(k); if (f == null || x.trip.entryMs < f) firstByDay.set(k, x.trip.entryMs) }
    let covered = 0
    for (const x of eligible) {
      const s = { day: x.trip.entryTradingDay, firstEntryMs: firstByDay.get(`${x.trip.accountLabel}|${x.trip.entryTradingDay}`) }
      const l = linkSession(s, { obs, historyId: opts.historyId ?? null, evalId: opts.evalId ?? null, mode: opts.mode || 'legacy' })
      if (readinessFields.some((f) => l.fields[f].status === 'pre-trade')) covered++
    }
    readiness = { covered, of: eligible.length }
  }

  return {
    version: EXEC_INTEL_VERSION, rows, overview, patterns, issues, readiness,
    unattached: [...unattachedPlans].sort((a, b) => b.capturedAt - a.capturedAt),
    // plan id -> the trades it could be attached to (newest entry first), over EVERY trade of the history — not only the
    // account / dates selected — so "no trade fits" is never said because of a filter (financial review M2)
    planMatches: Object.fromEntries(unattachedPlans.map((p) => [p.id, (lab.trips || []).filter((t) => !planOf.has(t.tripKey) && candidatesFor(t, [p]).length).sort((a, b) => b.entryMs - a.entryMs).map((t) => t.tripKey)])),
    orphanPlans: orphan, minSample: MIN_SAMPLE,
  }
}
