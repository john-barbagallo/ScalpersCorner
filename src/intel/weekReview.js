// WEEKLY TRADING REVIEW V1 (2026-11-23) — one account, one trading week (Monday–Sunday of ET trading days; a trading day
// starts at 18:00 ET the evening before, so Sunday-evening trades belong to Monday). PURE, deterministic, reads only.
//
// It is a COMPOSITION of the engines the cockpit already has — nothing here measures a trade a second way:
//   results, baseline, question templates   review/performanceAnalytics.js  weeklyReview (via performanceView)
//   fee-adjusted figures and their limits   review/feeView.js               feeViewForRange (edge rules, 4 fee states)
//   evidence completeness                   execution/evidence.js           statusIndex statuses (passed in as `index`)
//   plans, R, sizing, trade management      execution/insights.js           executionIntel
//   behaviour patterns                      intel/findings.js               tradingFindings (the Findings definitions)
//   rule adherence                          guard/detect.js                 guardReview + the rules in force at each entry
//
// Which trades are "this week":
//   results, fees, plans and R — round trips CLOSED in the week (exit trading day), like every result in the Review
//   behaviour and rules        — new positions ENTERED in the week (entry trading day), like Findings and the Guard
// A round trip entered before the week and closed in it (or the reverse) is counted where those rules put it and said so.
//
// What it never does: invent a fee, a stop, a risk or a market excursion; say why something happened; tell the trader what
// to trade. Small samples are said as counts; comparisons wait for the thresholds the engines already use.

import { performanceView, DEFAULT_FILTERS, ALL, weekOf } from '../review/performanceAnalytics.js'
import { PERF_RULES } from '../review/perfConfig.js'
import { feeViewForRange } from '../review/feeView.js'
import { executionIntel } from '../execution/insights.js'
import { tradingFindings } from './findings.js'
import { FINDINGS } from './findingsConfig.js'
import { guardReview } from '../guard/detect.js'
import { describeRules } from '../guard/rules.js'

export const WEEK_REVIEW_VERSION = 'WEEK-1'
const DAY_MS = 86400000
const COUNTED = new Set(['proven', 'owner'])
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const plural = (n, w, p = `${w}s`) => `${n} ${n === 1 ? w : p}`
const usd = (c) => (c == null ? '—' : `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`)

// 'YYYY-MM-DD' + n days (calendar arithmetic on the date string: no time zone involved)
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10)
}
export const weekBounds = (monday) => ({ from: monday, to: addDays(monday, 6) })

// The accounts with trades, and for one account every week that holds a trade (by exit OR entry day), oldest first.
export function weekOptions(trips, account = null) {
  const accounts = [...new Set((trips || []).map((t) => t.accountLabel))].sort()
  const acct = account && accounts.includes(account) ? account : accounts[0] || null
  const weeks = new Set()
  for (const t of trips || []) {
    if (t.accountLabel !== acct) continue
    if (t.tradingDay) weeks.add(weekOf(t.tradingDay))
    if (t.entryTradingDay) weeks.add(weekOf(t.entryTradingDay))
  }
  const list = [...weeks].sort()
  return { accounts, account: acct, weeks: list, latest: list[list.length - 1] || null }
}

// The week's net, from the range fee view — PURE, exported for tests. A net exists only when the fee view itself gives one
// (actual -> netCents; estimated / mixed -> estimatedNetCents, labelled as such; unknown -> none) AND the fee view describes
// exactly the trades whose gross the week shows (review M3: otherwise gross and net would describe different trades).
// fv: feeViewForRange(...) | null; weekGrossCents: the gross of every round trip closed in the week
export function weekNet(fv, weekGrossCents) {
  const sameTrades = Boolean(fv) && fv.grossCents === weekGrossCents
  return {
    sameTrades,
    netCents: sameTrades && fv.state === 'actual' && Number.isFinite(fv.actualNetCents) ? fv.actualNetCents : null,
    estimatedNetCents: sameTrades && (fv.state === 'estimated' || fv.state === 'mixed') && Number.isFinite(fv.estimatedNetCents) ? fv.estimatedNetCents : null,
  }
}

// The rules a finding pattern corresponds to (for the "rule in force" wording only)
const RULE_NAMES = (rules) => Object.fromEntries(describeRules(rules).map((r) => [r.key, r.title]))

/**
 * @param {object} p
 *   lab, state       the Lab's derived lab and its view state (withoutWholeHistoryFigures)
 *   index            statusIndex(executionSnapshot) — Map tripKey -> { status } | null (evidence unknown)
 *   plans, planOpts  the execution plans and executionIntel's scope options ({ historyId, evalId, mode })
 *   rulesAt          (ms) -> rules | { off: true } | null — the Discipline Guard version in force at an instant (or null)
 *   rulesNow         the rules in force now (or null) — names only
 *   coverage         dateCoverage(state, lab.trips) (optional: days not covered by any import)
 *   account, week    one account label; the week's Monday 'YYYY-MM-DD'
 */
export function weekReview({ lab, state, index = null, plans = [], planOpts = {}, rulesAt = null, rulesNow = null, coverage = null, account, week }) {
  const { from, to } = weekBounds(week)
  if (!lab || !lab.recon || !lab.recon.ok || !lab.analytics) {
    return { v: WEEK_REVIEW_VERSION, withheld: true, reason: 'The weekly review waits until Reconciliation passes (see Overview): figures from rows that do not reconcile are never shown.', account, week, from, to }
  }
  const tripsA = (lab.trips || []).filter((t) => t.accountLabel === account)
  const inRange = (d) => d >= from && d <= to
  const closed = tripsA.filter((t) => inRange(t.tradingDay)).sort((a, b) => a.entryMs - b.entryMs)
  const entered = tripsA.filter((t) => inRange(t.entryTradingDay)).sort((a, b) => a.entryMs - b.entryMs)
  const enteredKeys = new Set(entered.map((t) => t.tripKey))
  const carriedIn = closed.filter((t) => t.entryTradingDay < from).map((t) => t.tripKey)
  const carriedOut = entered.filter((t) => t.tradingDay > to).map((t) => t.tripKey)

  // ---- results (exit week), exact gross; provisional trades are in gross and named, never in counts or rates ----
  const settled = closed.filter((t) => !t.provisional)
  const byDay = []
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i)
    const ts = closed.filter((t) => t.tradingDay === day)
    if (ts.length) byDay.push({ day, n: ts.filter((t) => !t.provisional).length, provisional: ts.filter((t) => t.provisional).length, grossCents: sum(ts.map((t) => t.grossCents)), keys: ts.map((t) => t.tripKey) })
  }
  const results = {
    closed: closed.length, settled: settled.length, provisional: closed.length - settled.length, days: new Set(settled.map((t) => t.tradingDay)).size,
    grossCents: sum(closed.map((t) => t.grossCents)), byDay, keys: closed.map((t) => t.tripKey),
    wins: settled.filter((t) => t.grossCents > 0).length, losses: settled.filter((t) => t.grossCents < 0).length,
    carriedIn, carriedOut,
  }

  // ---- fees: the range fee view (actual / estimated / mixed / unknown); a net only where the fee view gives one ----
  const fv = closed.length ? feeViewForRange(lab, state, account, from, to) : null
  const fees = fv ? {
    state: fv.state, labels: fv.labels, typedOnly: fv.typedOnly, feesCents: fv.feesCents,
    ...weekNet(fv, sum(closed.map((t) => t.grossCents))),
    days: fv.coverage.days, unknownDays: fv.coverage.unknownDays, estimatedDays: fv.coverage.estimatedDays, actualDays: fv.coverage.actualDays,
    limitations: fv.limitations.map((l) => l.text),
  } : null

  // ---- evidence completeness (exit week): the snapshot's statuses; null index = not known yet ----
  const ev = { ready: Boolean(index), counted: [], check: [], edge: [], provisional: [], other: [] }
  for (const t of closed) {
    if (t.provisional) { ev.provisional.push(t.tripKey); continue }
    if (!index) { ev.other.push(t.tripKey); continue }
    const st = (index.get(t.tripKey) || {}).status || null
    if (COUNTED.has(st)) ev.counted.push(t.tripKey)
    else if (st === 'check') ev.check.push(t.tripKey)
    else if (st === 'edge') ev.edge.push(t.tripKey)
    else ev.other.push(t.tripKey)
  }

  // ---- plans, R, sizing, management (exit week) — Execution Intelligence, unchanged ----
  const x = executionIntel(lab, state, plans || [], { ...planOpts, account, from, to })
  const issueKeys = (kind) => { const i = x.issues.find((y) => y.kind === kind); return i ? i.tripKeys : [] }
  const eligibleKeys = x.rows.filter((r) => !r.trip.provisional).map((r) => r.tripKey)
  const plansSection = {
    trades: x.overview.trades, withPlan: x.overview.withPlan, validR: x.overview.validR,
    // an average R is a group figure: shown only from PERF_RULES.SHOW_MIN_N trades with a valid R (the Review's own floor)
    avgGrossR: x.overview.validR >= PERF_RULES.SHOW_MIN_N ? x.overview.avgGrossR : null,
    sizing: x.overview.sizing,
    noPlan: issueKeys('no-plan'), oversize: issueKeys('oversize'), overBudget: issueKeys('over-budget'),
    scaledAgainst: issueKeys('scaled-against-plan'), mismatch: issueKeys('mismatch'), editedAfter: issueKeys('edited-after'),
    management: { scaled: x.overview.scaled, partial: x.overview.partial, medianHoldMin: x.overview.medianHoldMin },
    scaledKeys: x.rows.filter((r) => !r.trip.provisional && r.m.scaled).map((r) => r.tripKey),
    partialKeys: x.rows.filter((r) => !r.trip.provisional && r.m.partialExits.length).map((r) => r.tripKey),
    eligibleKeys,
  }

  // ---- behaviour (entry week) — the Findings definitions on this week's new positions ----
  const fr = tradingFindings(lab.trips, index, { account, from, to, root: null, setup: null }, { decisions: state && state.decisions })
  const BEHAVIOUR = ['post-loss-quick', 'losing-run', 'rapid-reentry', 'burst', 'late-in-day']
  const behaviour = BEHAVIOUR.map((k) => fr.all.find((y) => y.key === k)).filter(Boolean).map((y) => ({
    key: y.key, title: y.title, n: y.group.n, uncertain: y.uncertain, of: fr.complete,
    tripKeys: y.tripKeys, uncertainKeys: y.uncertainKeys, status: y.status,
    // a comparison only when Findings itself has enough to make one (rare in a single week)
    compared: y.status === 'notable' || y.status === 'checked' ? { groupAvgCents: y.group.avgCents, restAvgCents: y.rest.avgCents, below: y.status === 'notable' } : null,
  }))
  const entryDays = [...new Set(entered.map((t) => t.entryTradingDay))].sort()
  const perDay = entryDays.map((d) => ({ day: d, n: entered.filter((t) => t.entryTradingDay === d).length }))
  const frequency = {
    entries: entered.length, counted: fr.complete, uncertain: fr.uncertain, days: entryDays.length,
    perDay, busiest: perDay.length ? perDay.reduce((a, b) => (b.n > a.n ? b : a)) : null,
  }

  // ---- rules (entry week) — adherence only against the rules saved BEFORE each entry ----
  let rules = null
  if (rulesAt) {
    const g = guardReview(lab.trips, index, { rules: rulesNow && !rulesNow.off ? rulesNow : null, rulesAt, account })
    let checked = 0, beforeAny = 0, whileOff = 0
    for (const [k, { e }] of g.byKey) {
      if (!enteredKeys.has(k)) continue
      const rs = rulesAt(e.entryMs)
      if (!rs) beforeAny++
      else if (rs.off) whileOff++
      else checked++
    }
    // the rule's words as saved when the (first) entry was made — a rule changed later is not renamed backwards
    const outside = Object.entries((g.adherence && g.adherence.outside) || {}).map(([k, o]) => {
      const unsure = new Set(o.uncertainKeys || [])
      const all = o.keys.filter((t) => enteredKeys.has(t))
      // review M1: like behaviour, only entries judged on complete evidence are counted; the rest are named apart
      const keys = all.filter((t) => !unsure.has(t)), uncertainKeys = all.filter((t) => unsure.has(t))
      const first = all.length ? g.byKey.get(all[0]) : null
      const rs = first ? rulesAt(first.e.entryMs) : null
      // review L8: a rule changed during the week is said, never shown under one name only
      const titles = new Set(all.map((t) => { const x = rulesAt(g.byKey.get(t).e.entryMs); return x && !x.off ? RULE_NAMES(x)[k] : null }))
      return { key: k, name: rs && !rs.off ? RULE_NAMES(rs)[k] : null, changed: titles.size > 1, n: keys.length, keys, uncertain: uncertainKeys.length, uncertainKeys }
    }).filter((o) => o.n || o.uncertain)
    rules = { checked, beforeAny, whileOff, outside, outsideN: sum(outside.map((o) => o.n)), outsideUncertain: sum(outside.map((o) => o.uncertain)) }
  }

  // ---- the existing weekly facts (largest winners / losers, baseline, question templates), one account, all contracts ----
  const pv = performanceView(lab, state, { ...DEFAULT_FILTERS, account, root: ALL }, coverage)
  const base = pv && !pv.withheld && !pv.needsInstrument && pv.weekly ? pv.weekly(week) : null

  const out = {
    v: WEEK_REVIEW_VERSION, withheld: false, account, week, from, to,
    results, fees, evidence: ev, plans: plansSection, behaviour, frequency, rules,
    baseline: base ? base.baseline : null,
    winners: base ? base.winners : [], losers: base ? base.losers : [],
    coverage: base ? base.coverage : null,
    findingsNeed: { total: FINDINGS.totalMin },
  }
  out.conclusions = conclusions(out, base)
  return out
}

// What the records support, what is uncertain, and at most two questions for next week. Fixed templates over the facts
// above — every line names its trades; nothing says why it happened or what to trade.
function conclusions(w, base) {
  const supported = [], uncertain = [], questions = []
  const r = w.results
  if (!r.closed && !w.frequency.entries) return { empty: true, supported, uncertain, questions }

  if (r.closed) {
    const net = w.fees && w.fees.netCents != null ? `; ${w.fees.labels.net.toLowerCase()} ${usd(w.fees.netCents)}` : ''
    supported.push({ key: 'results', text: `${plural(r.settled, 'closed trade')} over ${plural(r.days, 'trading day')}${r.provisional ? ` (plus ${r.provisional} with same-second fills)` : ''}: ${r.wins} up, ${r.losses} down, ${usd(r.grossCents)} gross before fees${net}.`, keys: r.keys })
  }
  for (const b of w.behaviour) {
    if (b.n) supported.push({ key: `b-${b.key}`, text: `${b.n} of ${b.of} confirmed new positions ${SAID[b.key](b.n)}.`, keys: b.tripKeys })
  }
  if (w.rules && w.rules.outsideN) {
    for (const o of w.rules.outside) if (o.n) supported.push({ key: `r-${o.key}`, text: `${plural(o.n, 'new position')} entered while “${o.name || o.key}” was saved as your rule${o.changed ? ' (the rule changed during the week)' : ''} would have been held by it.`, keys: o.keys })
  }
  if (w.plans.oversize.length) supported.push({ key: 'oversize', text: `${plural(w.plans.oversize.length, 'trade')} reached a larger position than the attached plan’s contracts.`, keys: w.plans.oversize })
  if (w.plans.overBudget.length) supported.push({ key: 'over-budget', text: `${plural(w.plans.overBudget.length, 'trade')} had planned risk above the plan’s risk budget.`, keys: w.plans.overBudget })

  // ---- uncertain ----
  const ev = w.evidence
  const open = ev.check.length + ev.edge.length + ev.provisional.length + ev.other.length
  if (open) {
    const parts = [ev.check.length ? `${ev.check.length} wait for an export-boundary answer` : '', ev.edge.length ? `${ev.edge.length} sit at an export edge` : '', ev.provisional.length ? `${ev.provisional.length} have same-second fills` : '', ev.other.length ? (ev.ready ? `${ev.other.length} cannot be confirmed from your files` : `${ev.other.length} are not checked yet`) : ''].filter(Boolean)
    uncertain.push({ key: 'evidence', text: `${open} of ${r.closed} trades are not fully confirmed: ${parts.join(', ')}. They are left out of pattern counts.`, keys: [...ev.check, ...ev.edge, ...ev.provisional, ...ev.other] })
  }
  if (w.rules && w.rules.outsideUncertain) uncertain.push({ key: 'rules-uncertain', text: `${plural(w.rules.outsideUncertain, 'more new position')} would also fall inside a saved rule, but ${w.rules.outsideUncertain === 1 ? 'its' : 'their'} evidence is incomplete, so ${w.rules.outsideUncertain === 1 ? 'it is' : 'they are'} not counted.`, keys: w.rules.outside.flatMap((o) => o.uncertainKeys) })
  if (w.fees && !w.fees.sameTrades && w.fees.state !== 'unknown') uncertain.push({ key: 'fees-edge', text: 'A trade this week has fills outside it, so no net is shown for the week: gross and net would describe different trades.', keys: [] })
  else if (w.fees) {
    if (w.fees.state === 'unknown') uncertain.push({ key: 'fees', text: `Fees are unknown for ${w.fees.unknownDays || w.fees.days} of ${w.fees.days} trading days, so this week has no net figure — gross only.`, keys: [] })
    else if (w.fees.state === 'estimated' || w.fees.state === 'mixed') uncertain.push({ key: 'fees', text: `${w.fees.labels.net}: ${usd(w.fees.estimatedNetCents)} — ${w.fees.state === 'mixed' ? 'part of the fees are' : 'the fees are'} estimated from your approved rates, not broker figures.`, keys: [] })
  }
  if (w.plans.trades && w.plans.noPlan.length) uncertain.push({ key: 'no-plan', text: `${w.plans.noPlan.length} of ${w.plans.trades} trades have no plan attached, so their risk and R are not known.`, keys: w.plans.noPlan })
  if (w.frequency.counted < FINDINGS.totalMin && w.frequency.entries) uncertain.push({ key: 'sample', text: `This week holds ${plural(w.frequency.counted, 'confirmed new position')}; Findings compares a pattern only from ${FINDINGS.totalMin}. The counts above describe this week — they are not patterns.`, keys: [] })
  if (w.rules && !w.rules.checked && (w.rules.beforeAny || w.rules.whileOff)) uncertain.push({ key: 'rules', text: `No entry this week was checked against a rule: ${[w.rules.beforeAny ? `${w.rules.beforeAny} came before any Discipline Guard rule was saved` : '', w.rules.whileOff ? `${w.rules.whileOff} while every saved rule was off` : ''].filter(Boolean).join(', and ')}.`, keys: [] })
  if (w.baseline && w.baseline.tooFew) uncertain.push({ key: 'baseline', text: `No comparison with earlier weeks: each side needs ${PERF_RULES.SHOW_MIN_N} closed trades (this week ${r.settled}, the earlier ${plural(w.baseline.weeks, 'week')} ${w.baseline.n}).`, keys: [] })

  // ---- questions for next week (at most two), most specific first ----
  const ask = (key, text, keys) => { if (questions.length < 2 && !questions.some((q) => q.key === key)) questions.push({ key, text, keys }) }
  if (w.rules && w.rules.outsideN) {
    const o = [...w.rules.outside].filter((x) => x.n).sort((a, b) => b.n - a.n)[0]
    ask('rules', `${plural(o.n, 'new position')} this week ${o.n === 1 ? 'was' : 'were'} entered inside “${o.name || o.key}”. What was happening in the minutes before ${o.n === 1 ? 'it' : 'them'}?`, o.keys)
  }
  const pl = w.behaviour.find((b) => b.key === 'post-loss-quick')
  if (pl && pl.n >= 2) ask('post-loss', `${pl.n} new positions came within minutes of a losing close. Were they planned before that loss closed?`, pl.tripKeys)
  if (w.plans.oversize.length) ask('oversize', `${plural(w.plans.oversize.length, 'trade')} went larger than the plan’s contracts. When during the trade was the size decided?`, w.plans.oversize)
  const run = w.behaviour.find((b) => b.key === 'losing-run')
  if (run && run.n) ask('losing-run', `${plural(run.n, 'new position')} came within ${FINDINGS.runPauseMin} min after ${FINDINGS.runN} or more losses in a row. What would you want to check before the next one?`, run.tripKeys)
  const burst = w.behaviour.find((b) => b.key === 'burst')
  if (burst && burst.n) ask('burst', `${plural(burst.n, 'new position')} came in busy stretches (the ${ord(FINDINGS.burstIn5)} or later new position within 5 minutes). Were those part of one plan?`, burst.tripKeys)
  for (const q of (base && base.questions) || []) ask(`t-${q.text.slice(0, 24)}`, q.text, q.tripKeys || [])
  return { empty: false, supported, uncertain, questions }
}

const ord = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`
const was = (n) => (n === 1 ? 'was' : 'were')
// how each Findings pattern is said about this week's entries (the same definitions and thresholds, FINDINGS)
const SAID = {
  'post-loss-quick': (n) => `${was(n)} entered within ${FINDINGS.postLossMin} min of a losing close`,
  'losing-run': (n) => `${was(n)} entered within ${FINDINGS.runPauseMin} min after ${FINDINGS.runN}+ losses in a row`,
  'rapid-reentry': (n) => `${was(n)} entered within ${FINDINGS.rapidSec} s of the previous new position`,
  burst: (n) => `${was(n)} the ${ord(FINDINGS.burstIn5)} or later new position inside 5 minutes`,
  'late-in-day': (n) => `came after the ${ord(FINDINGS.dayCountAfter)} new position of ${n === 1 ? 'its' : 'their'} day`,
}
