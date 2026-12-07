// Trade Review Lab — THE FEE SELECTOR (contract FEE-1, docs/ux/COMMISSION_CALIBRATION.md). PURE, deterministic, reads only.
//
// For one account label and a set of trades: which fees are known, and where they come from. Four states, kept apart:
//   actual     every day is covered by a matched broker summary or a fee the owner typed for that whole day. A contract token,
//              never display text: every such figure was typed by the owner, and nothing here confirms it with the broker
//   estimated  every day is covered by an approved rate (contracts x rate, one figure per day and instrument)
//   mixed      every day is covered, by both: the total is not an actual figure
//   unknown    at least one day has neither: no total and no net, ever. What could be worked out is kept apart.
//
// Precedence for a day: a broker summary's period total, in every view holding all its round trips; then a typed day fee; then
// a rate. A summary total is never split to its days. Estimated money is rounded once per day and instrument, and a total is the sum of those, so any range adds up.
//
// An analytical overlay: nothing here writes, and no gate, session check, declaration, journal record, day count or win/loss
// figure reads it. Gross, round trips and typed fees come from the existing engines unchanged.

import { resolveScope, wholeDays } from './scope.js'
import { symbolRoot } from './performance.js'
import { feeRatesOf, brokerSummariesOf } from './store.js'
import { summaryMatch, applicableRate, estimateFeeCents, rateEvidenceStatus, rateText } from './feeRates.js'
import { FEE_VIEW_VERSION } from './feeConfig.js'

export const FEE_STATES = Object.freeze(['actual', 'estimated', 'mixed', 'unknown'])

const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// The words for each state: all display text comes from here. `typedOnly`: every supplied figure was typed per day. `anyTyped`:
// some were, beside a broker summary. Nothing the owner typed is called actual, verified or broker-reported.
export function feeLabels(state, { typedOnly = false, anyTyped = false } = {}) {
  if (state === 'actual') return { fees: typedOnly || anyTyped ? 'User-supplied fees' : 'User-supplied broker fees', net: 'Net P&L' }
  if (state === 'estimated') return { fees: 'Estimated fees', net: 'Estimated net P&L' }
  if (state === 'mixed') return { fees: 'Mixed supplied and estimated fees', net: 'Net P&L, part estimated' }
  return { fees: 'Fees unknown', net: 'Net P&L unknown' }
}

// SOURCE SCOPE. What each fee source covers, and so when it may be used:
//   broker summary  one account + its period: only in a view holding all its round trips. Never split to days or trades.
//   typed day fee   one trading day, every account: only when the view holds the whole day for this account alone, and every round
//                   trip open at any time that day lies wholly inside the range (a fee is charged per fill, so such a fee may
//                   belong to a fill of a trade outside the range). Never split.
//   rate            one account + instrument: contracts x rate, on the exit day of each whole round trip in view.
// A source that cannot be used leaves the day to the next one. A day with none is unknown, and so is the period.

// The rates of one account as they stand against the saved rows. Memoised per list + lab by the caller's useMemo.
function rateContext(lab, state, account) {
  const rates = feeRatesOf(state).filter((r) => r.account === account)
  const changed = new Map()
  for (const r of rates) {
    if (r.status !== 'active') continue
    const st = rateEvidenceStatus(r, lab, state)
    if (!st.ok) changed.set(r.id, st)
  }
  return { rates, changed }
}

// Broker summaries of this account that may stand as the actual fees of their whole period. Contradictions are settled over
// the account's whole history first, so a narrower scope can never hide one.
function candidateBlocks(lab, state, account, heldKeys) {
  const out = []
  for (const s of brokerSummariesOf(state)) {
    if (s.account !== account) continue
    const m = summaryMatch(s, lab)
    if (!m.ok || !m.tripKeys.length) continue
    out.push({ summaryId: s.id, from: s.from, to: s.to, feesCents: m.feesCents, feesBasis: m.feesBasis, grossDiffCents: m.grossDiffCents, days: m.tripDays, grossCents: m.grossCents, contracts: m.contracts, tripKeys: m.tripKeys })
  }
  // two summaries over one trading day: the same trades and the same fees are one; otherwise which is right is not known, so neither
  const clash = (a, b) => a.days.some((d) => b.days.includes(d))
  const same = (a, b) => a.feesCents === b.feesCents && a.tripKeys.length === b.tripKeys.length && a.tripKeys.every((k) => b.tripKeys.includes(k))
  const kept = []
  for (const b of out) if (!kept.some((k) => same(k, b))) kept.push(b)
  return kept.filter((b) => !kept.some((o) => o !== b && clash(o, b))).filter((b) => b.tripKeys.every((k) => heldKeys.has(k))).map(({ tripKeys: _k, ...rest }) => rest)
}

// One account's trades -> one row per trading day, before any range decides what applies.
function dayRows(lab, state, trips, res, ctx, account) {
  const typed = (state.external && state.external.dayFeesCents) || {}
  const whole = wholeDays(lab, res)
  const byDay = new Map()
  for (const t of trips) { if (!byDay.has(t.tradingDay)) byDay.set(t.tradingDay, []); byDay.get(t.tradingDay).push(t) }
  // for the typed-fee rule: on each day, the earliest entry and latest exit of the account's round trips open at any time that day
  const dayList = [...byDay.keys()].sort()
  const span = new Map(dayList.map((d) => [d, { from: d, to: d }]))
  for (const t of lab.trips) {
    if (t.accountLabel !== account || t.entryTradingDay === t.tradingDay) continue
    for (const d of dayList) {
      if (d < t.entryTradingDay || d > t.tradingDay) continue
      const x = span.get(d)
      if (t.entryTradingDay < x.from) x.from = t.entryTradingDay
      if (t.tradingDay > x.to) x.to = t.tradingDay
    }
  }
  return [...byDay.keys()].sort().map((day) => {
    const own = byDay.get(day)
    const byRoot = {}
    for (const t of own) {
      const root = symbolRoot(t.symbol)
      const r = byRoot[root] || (byRoot[root] = { contracts: 0, grossCents: 0, rateId: null, feesCents: null })
      r.contracts += t.qty
      r.grossCents += t.grossCents
    }
    const missingRoots = [], suspended = []
    let suspendedText = null
    for (const [root, r] of Object.entries(byRoot)) {
      const rate = applicableRate(ctx.rates, account, root, day)
      if (rate && ctx.changed.has(rate.id)) { suspended.push(rate.id); suspendedText = ctx.changed.get(rate.id).text; missingRoots.push(root); continue }
      if (!rate) { missingRoots.push(root); continue }
      r.rateId = rate.id
      r.feesCents = estimateFeeCents(r.contracts, rate)
      if (r.feesCents === null) missingRoots.push(root)
    }
    const fee = typed[day]
    const typedHere = Number.isSafeInteger(fee)
    return {
      day,
      grossCents: sum(own.map((t) => t.grossCents)),
      contracts: sum(own.map((t) => t.qty)),
      trips: own.length,
      provisionalTrips: own.filter((t) => t.provisional).length,
      edgeTrips: own.filter((t) => t.atExportEdge).length,
      byRoot,
      missingRoots: missingRoots.sort(),
      suspendedRateIds: suspended,
      suspendedText,
      estimatedFeesCents: missingRoots.length ? null : sum(Object.values(byRoot).map((r) => r.feesCents)),
      partialEstimateCents: sum(Object.values(byRoot).map((r) => r.feesCents || 0)),
      // a fee typed for this date: usable only if it can belong to these trades alone
      typedFeesCents: typedHere && whole.has(day) ? fee : null,
      typedNotSplit: typedHere && !whole.has(day),
      spanFrom: span.get(day).from,
      spanTo: span.get(day).to,
    }
  })
}

// Rows + candidate blocks + bounds -> the view. The one place the state is decided: a view and any cut of it agree.
function assemble(base, rows, candidates, { from = null, to = null } = {}) {
  const inView = rows.filter((d) => (from == null || d.day >= from) && (to == null || d.day <= to))
  const viewDays = new Set(inView.map((d) => d.day))
  // a range holding every row has no edge inside the history: the same answer as the whole label
  const holdsAll = inView.length === rows.length
  const crossesEdge = (d) => !holdsAll && ((from != null && d.spanFrom < from) || (to != null && d.spanTo > to))
  const usableTyped = (d) => (d.typedFeesCents !== null && !crossesEdge(d) ? d.typedFeesCents : null)
  const active = candidates.filter((b) => b.days.every((x) => viewDays.has(x)))
  const blockOf = new Map()
  for (const b of active) for (const x of b.days) blockOf.set(x, b.summaryId)
  // 2026-11-12: a broker summary dated exactly ONE trading day, whose trades all exit that day, IS that day's fee — nothing is
  // split. The day row carries it (summaryDay*) for per-day displays; the period total still counts it once, as a block.
  const singleDay = new Map(active.filter((b) => b.from === b.to && b.days.length === 1 && b.days[0] === b.from).map((b) => [b.from, b.feesCents]))

  const days = inView.map((d) => {
    const blockId = blockOf.get(d.day) || null
    const typed = usableTyped(d)
    const provenance = blockId ? 'actual-period' : typed !== null ? 'actual' : d.estimatedFeesCents !== null ? 'estimated' : 'unknown'
    const feesCents = provenance === 'actual' ? typed : provenance === 'estimated' ? d.estimatedFeesCents : null
    const { typedFeesCents: _t, partialEstimateCents: _p, ...facts } = d
    return {
      ...facts, provenance, source: provenance === 'actual-period' ? 'broker-summary' : provenance === 'actual' ? 'typed' : provenance === 'estimated' ? 'rate' : null,
      blockId, feesCents, typedFeesCents: d.typedFeesCents, partialEstimateCents: d.partialEstimateCents,
      actualNetCents: provenance === 'actual' ? d.grossCents - feesCents : null,
      estimatedNetCents: provenance === 'estimated' ? d.grossCents - feesCents : null,
      // the one-day broker summary's fee and net for this day (null otherwise). Display only: never added to a total here.
      summaryDayFeesCents: provenance === 'actual-period' && singleDay.has(d.day) ? singleDay.get(d.day) : null,
      summaryDayNetCents: provenance === 'actual-period' && singleDay.has(d.day) ? d.grossCents - singleDay.get(d.day) : null,
    }
  })

  const count = (p) => days.filter((d) => d.provenance === p).length
  const typedFees = sum(days.filter((d) => d.provenance === 'actual').map((d) => d.feesCents))
  const blockFees = sum(active.map((b) => b.feesCents))
  const estFees = sum(days.filter((d) => d.provenance === 'estimated').map((d) => d.feesCents))
  const unknownDays = count('unknown')
  const anyActual = active.length > 0 || count('actual') > 0
  const anyEstimated = count('estimated') > 0
  const state = !days.length || unknownDays ? 'unknown' : anyActual && anyEstimated ? 'mixed' : anyActual ? 'actual' : 'estimated'
  const grossCents = sum(days.map((d) => d.grossCents))
  const known = typedFees + blockFees + estFees
  const feesCents = state === 'unknown' ? null : known

  const byRoot = {}
  for (const d of days) {
    for (const [root, r] of Object.entries(d.byRoot)) {
      const t = byRoot[root] || (byRoot[root] = { contracts: 0, grossCents: 0 })
      t.contracts += r.contracts
      t.grossCents += r.grossCents
    }
  }
  const usedRateIds = new Set(days.filter((d) => d.provenance === 'estimated').flatMap((d) => Object.values(d.byRoot).map((r) => r.rateId)))
  const rates = base.rates.filter((r) => usedRateIds.has(r.id)).map((r) => ({ id: r.id, root: r.root, source: r.source, reused: Boolean(r.origin), num: r.num, den: r.den, text: rateText(r), appliesFrom: r.appliesFrom, evidenceFrom: r.evidence ? r.evidence.from : null, evidenceTo: r.evidence ? r.evidence.to : null }))

  const limitations = []
  const say = (code, text, list = null) => limitations.push({ code, text, days: list })
  const unknownList = days.filter((d) => d.provenance === 'unknown').map((d) => d.day)
  if (unknownDays && days.length > unknownDays) say('partial', `${unknownDays} of ${days.length} trading days have no fee source, so there is no total and no net for this period.`, unknownList)
  const suspended = [...new Set(days.flatMap((d) => d.suspendedRateIds))]
  if (suspended.length) say('rate-evidence-changed', days.find((d) => d.suspendedText).suspendedText, days.filter((d) => d.suspendedRateIds.length).map((d) => d.day))
  const notSplit = days.filter((d) => d.typedNotSplit && d.provenance !== 'actual-period').map((d) => d.day)
  if (notSplit.length) say('typed-not-split', 'A fee typed for a date also covers trades outside this view (another account, another import or a cut round trip), so it is not used here. The typed fee is unchanged.', notSplit)
  const edge = days.filter((d) => d.typedFeesCents !== null && crossesEdge(d) && d.provenance !== 'actual-period').map((d) => d.day)
  if (edge.length) say('crosses-range-edge', 'A trade open that day runs past the edge of this range, so the fee typed for the day is not used here: it may belong to a fill outside the range.', edge)
  const provisionalTrips = sum(days.map((d) => d.provisionalTrips))
  if (provisionalTrips) say('provisional', `${provisionalTrips} round trip${provisionalTrips === 1 ? ' has' : 's have'} same-second fills: their contract counts are exact, where one trade ends is not proven.`)
  const edgeTrips = sum(days.map((d) => d.edgeTrips))
  if (anyEstimated && edgeTrips) say('export-edge', 'Contracts closed outside the imported files are not counted, so a trade at the edge of an export can be undercounted.')
  const typedInside = days.filter((d) => d.provenance === 'actual-period' && d.typedFeesCents !== null).map((d) => d.day)
  if (typedInside.length) say('typed-inside-period', 'A fee typed for a day inside a broker summary period is not in the total: the summary covers that day.', typedInside)
  if (active.length) say('period-total', 'A broker summary covers its whole period: no per-day fee or net comes from it.', active.flatMap((b) => b.days))
  if (base.reportFee) say('report-fee-not-used', 'A report total typed for the whole history is not a figure this view can place by day, so it is not used here. It stays saved.')
  if (state === 'mixed') say('mixed', 'Part of this total is estimated, so the net is part estimated.')

  return {
    v: FEE_VIEW_VERSION, status: base.status, account: base.account,
    from: from ?? (days.length ? days[0].day : null), to: to ?? (days.length ? days[days.length - 1].day : null), state,
    typedOnly: state === 'actual' && !active.length,
    labels: feeLabels(state, { typedOnly: state === 'actual' && !active.length, anyTyped: count('actual') > 0 }),
    grossCents, contracts: sum(days.map((d) => d.contracts)), byRoot,
    feesCents,
    knownFeesCents: known,
    actualNetCents: state === 'actual' ? grossCents - feesCents : null,
    estimatedNetCents: state === 'estimated' || state === 'mixed' ? grossCents - feesCents : null,
    coverage: {
      days: days.length, actualDays: count('actual') + count('actual-period'), estimatedDays: count('estimated'), unknownDays,
      actualFeesCents: typedFees + blockFees, typedFeesCents: typedFees, summaryFeesCents: blockFees, estimatedFeesCents: estFees,
      contractsEstimated: sum(days.filter((d) => d.provenance === 'estimated').map((d) => d.contracts)),
      contractsUnknown: sum(days.filter((d) => d.provenance === 'unknown').map((d) => d.contracts)),
      provisionalTrips, edgeTrips,
    },
    days, blocks: active, rates, limitations,
    // what a cut needs, with no Lab (cutFeeView): the snapshot's consumers have none. Plain data: it survives the bridge's JSON
    cutData: { rows, candidates, rates: base.rates, reportFee: Boolean(base.reportFee) },
  }
}

const withheldView = (account) => ({
  v: FEE_VIEW_VERSION, status: 'withheld', account, from: null, to: null, state: 'unknown', typedOnly: false, labels: feeLabels('unknown'),
  grossCents: null, contracts: null, byRoot: {}, feesCents: null, knownFeesCents: 0, actualNetCents: null, estimatedNetCents: null,
  coverage: { days: 0, actualDays: 0, estimatedDays: 0, unknownDays: 0, actualFeesCents: 0, typedFeesCents: 0, summaryFeesCents: 0, estimatedFeesCents: 0, contractsEstimated: 0, contractsUnknown: 0, provisionalTrips: 0, edgeTrips: 0 },
  days: [], blocks: [], rates: [], limitations: [{ code: 'not-reconciled', text: 'The saved rows do not reconcile yet, so no fee figures are shown.', days: null }],
  cutData: { rows: [], candidates: [], rates: [] },
})

// The Lab's scope (scope.js resolveScope): its whole round trips, on their exit days.
export function feeViewForScope(lab, state, res) {
  const account = res.scope.account
  if (!lab.analytics) return withheldView(account)
  const ctx = rateContext(lab, state, account)
  const held = new Set(res.trips.map((t) => t.tripKey))
  const reportFee = state.reportFeesSaved === true || (state.external && state.external.reportFeesCents != null)
  // a date-range scope follows the same edge rule as a cut: same range and evidence, same answer
  const bounds = res.scope.kind === 'range' ? { from: res.scope.from, to: res.scope.to } : {}
  return assemble({ status: 'ready', account, rates: ctx.rates, reportFee }, dayRows(lab, state, res.trips, res, ctx, account), candidateBlocks(lab, state, account, held), bounds)
}

// All of one account's saved rows. The snapshot carries this for consumers without a Lab (cutFeeView). One lab + state gives one
// ledger: the Lab's own figures and the snapshot read the same object.
const ledgerCache = new WeakMap()
export function feeLedger(lab, state, account) {
  let c = ledgerCache.get(lab)
  if (!c || c.state !== state) { c = { state, byAccount: new Map() }; ledgerCache.set(lab, c) }
  if (!c.byAccount.has(account)) c.byAccount.set(account, feeViewForScope(lab, state, resolveScope(lab, state, { kind: 'all', account })))
  return c.byAccount.get(account)
}

// A trading-day range of a ledger: same days, same rules, no Lab needed. A round trip belongs to its exit day (the snapshot's
// day rows); a summary period counts only when the range holds all its days; a fee typed for a day with a trade open across the
// range's edge is not used (SOURCE SCOPE above). A Lab date-range scope gives the same answer.
export function cutFeeView(view, { from = null, to = null } = {}) {
  if (view.status !== 'ready') return view
  const d = view.cutData
  return assemble({ status: view.status, account: view.account, rates: d.rates, reportFee: d.reportFee }, d.rows, d.candidates, { from, to })
}

// A range from the Lab directly. Equal to cutFeeView(feeLedger(...), range).
export const feeViewForRange = (lab, state, account, from, to) => cutFeeView(feeLedger(lab, state, account), { from, to })

export { rateText }
