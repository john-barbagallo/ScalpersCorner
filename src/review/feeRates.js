// Trade Review Lab — COMMISSION CALIBRATION: the effective fee rate, its evidence and its record. PURE, deterministic.
//
//   effective fee per contract round trip = matched total fees / completed contract round trips
//
// Volume is the sum of trip.qty (reconstruct.js): the contracts entered = exited in one flat-to-flat cycle, the same figure
// patterns.js feeDrag divides by. It is never CSV rows, fills or round trips, and the opening and closing sides are one
// contract round trip, not two. No reconstruction happens here: the round trips come from resolveScope, the comparison with
// the broker's figures on the same rule as reconcileSummary (periodFacts, parity tested): rows by the trading day of their
// exit, a round trip only when all its rows are in the period.
//
// A rate is an exact fraction of cents { num, den }, so nothing drifts. Fees come from the owner's typed broker figures: the
// rate is an EFFECTIVE rate (whatever that total holds, commission or not), never a broker's published schedule.
// A rate is stored only after explicit approval, in the history as the optional top-level list state.feeRates (store.js).
// It never changes a source row, a typed fee or a broker summary.

import { emptyWeekdays } from './brokerSummary.js'
import { rowDay, DAY_RE } from './scope.js'
import { lotUid } from './reconstruct.js'
import { brokerSummariesOf } from './store.js'
import { symbolRoot } from './performance.js'
import { isHistoryId } from './storageScope.js'
import { grossToleranceCents, SMALL_VOLUME_CONTRACTS, MAX_FEE_RATES, FEE_ROOTS, MIN_RATE_CENTS, MAX_RATE_CENTS } from './feeConfig.js'

const ID_RE = /^fr-[0-9a-f]{12}$/
const MAX_LABEL = 80
const isIso = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))
const isDay = (v) => typeof v === 'string' && DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
const isPos = (v) => Number.isSafeInteger(v) && v > 0
const rateInBounds = (r) => big(r.num) >= big(MIN_RATE_CENTS) * big(r.den) && big(r.num) <= big(MAX_RATE_CENTS) * big(r.den)
const isCents = (v) => Number.isSafeInteger(v)
const gcd = (a, b) => { let x = a, y = b; while (y) { [x, y] = [y, x % y] } return x }
const big = (v) => BigInt(v)

// ---- exact arithmetic ----

// { num, den } in lowest terms, from BigInt or safe integers. null when it cannot be held exactly.
export function reduceRate(num, den) {
  let n = big(num), d = big(den)
  if (n <= 0n || d <= 0n) return null
  const g = gcd(n, d)
  n /= g; d /= g
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || d > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return { num: Number(n), den: Number(d) }
}

// contracts x rate in whole cents, rounded half up. null when the result cannot be held exactly.
export function estimateFeeCents(contracts, rate) {
  const twice = 2n * big(contracts) * big(rate.num) + big(rate.den)
  const out = twice / (2n * big(rate.den))
  return out > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(out)
}

// A rate as dollars per contract, to four decimals (display only; the fraction is what is used).
export function rateText(rate) {
  const tenThousandths = (2n * big(rate.num) * 100n + big(rate.den)) / (2n * big(rate.den)) // cents x 100
  const s = String(tenThousandths).padStart(5, '0')
  return `$${s.slice(0, -4)}.${s.slice(-4)}`
}

// Dollars per contract as typed: "3.725", "$1.20". Above zero, at most four decimals. -> { num, den } | { error }
export function parseRateInput(raw) {
  const s = String(raw ?? '').trim().replace(/^\$/, '')
  if (!/^\d+(\.\d{1,4})?$/.test(s)) return { error: 'Type a rate per contract like 4.70 (up to four decimals).' }
  const [whole, frac = ''] = s.split('.')
  const scaled = big(whole + frac) * 100n // cents x 10^decimals
  const scale = 10n ** big(frac.length)
  if (scaled === 0n) return { error: 'A rate must be above $0. If a fee really was zero, type $0 for that day.' }
  if (scaled < scale) return { error: 'A rate must be at least one cent per contract.' }
  return reduceRate(scaled, scale) || { error: 'That rate is too large.' }
}

// ---- volume ----

// trips -> { total, byRoot: { ES: { contracts, grossCents } } }. Trips, not rows: overlapping files were already united.
export function contractVolume(trips) {
  const byRoot = {}
  let total = 0
  for (const t of trips) {
    const root = symbolRoot(t.symbol)
    const r = byRoot[root] || (byRoot[root] = { contracts: 0, grossCents: 0 })
    r.contracts += t.qty
    r.grossCents += t.grossCents
    total += t.qty
  }
  return { total, byRoot }
}

// ---- evidence ----

const REFUSAL_TEXT = {
  'carried-past-period': 'A round trip was entered inside these dates and closed after them, so part of its fees may be in the total while its contracts are not. Widen the dates.',
  'implied-from-rounded': 'The broker gross is rounded, so gross minus net would carry that rounding into the fees. Type the exact gross, or type the fees.',
  'negative-fees': 'The broker net is above the broker gross, which would make fees negative. Check the two figures.',
  'not-reconciled': 'The saved rows do not reconcile yet, so no calibration can rest on them.',
  'no-rows': 'No saved rows for this account on these trading days. Check the account and dates, or import the export that covers them.',
  'no-gross': 'Type the broker gross: without it the summary cannot be shown to cover the same trades as the CSV.',
  'no-fees': 'Type the broker fees, or the net so that fees = gross − net.',
  'figures-disagree': 'The typed gross, fees and net do not add up (gross − fees should equal net).',
  'gross-mismatch': 'The broker gross and the CSV gross differ, so these may not be the same trades. Check the account, the dates and that every export is imported.',
  'rows-mismatch': 'The broker row count differs from the saved rows for these dates.',
  'counts-mismatch': 'The broker winner or loser count differs from the saved rows for these dates.',
  'cut-round-trip': 'A round trip crosses the edge of these dates, so its fees cannot be placed. Widen the dates to hold it whole.',
  'entered-before-period': 'A round trip was entered before these dates and closed inside them, so part of its fees may fall outside the total. Widen the dates.',
  'zero-fees': 'A zero fee total cannot set a rate: every later estimate would read $0. If a day really had no fees, type $0 for that day instead.',
  blended: 'These dates hold two instruments under one fee total, so the two rates cannot be worked out. Calibrate on dates with one instrument, or give the rate of one of them.',
  'blended-many': 'These dates hold three or more instruments under one fee total, so their rates cannot be worked out, even with one rate given. Calibrate on dates with one instrument (or two, giving the rate of one).',
  'known-rate-too-large': 'The rate you gave leaves nothing of the fee total for the other instrument.',
  'known-rate-not-traded': 'The rate you gave is for an instrument these dates do not hold.',
  'not-exact': 'The figures are too large to work with exactly.',
  'rate-out-of-bounds': 'These figures give a rate below one cent or above $1,000 per contract round trip, which cannot be a real fee: check the figures.',
}
const refusal = (code) => ({ code, text: REFUSAL_TEXT[code] })

// Each lab's rows per account with their trading day worked out once: a broker summary is checked on every history change,
// and tradingDayOf is the costly part. Same rule as brokerSummary.js labFigures and scope.js resolveScope (parity tested).
const indexCache = new WeakMap()
function accountIndex(lab, account) {
  let byAccount = indexCache.get(lab)
  if (!byAccount) {
    byAccount = new Map()
    for (const l of lab.lots) {
      if (!byAccount.has(l.accountLabel)) byAccount.set(l.accountLabel, { rows: [], trips: [], dayOf: new Map() })
      const a = byAccount.get(l.accountLabel), day = rowDay(l), uid = lotUid(l)
      a.rows.push({ day, grossCents: l.grossCents })
      a.dayOf.set(uid, day)
    }
    for (const t of lab.trips) if (byAccount.has(t.accountLabel)) byAccount.get(t.accountLabel).trips.push(t)
    indexCache.set(lab, byAccount)
  }
  return byAccount.get(account) || { rows: [], trips: [], dayOf: new Map() }
}

// One account and trading-day range: its rows, and the round trips held whole. Reads only.
export function periodFacts(lab, account, from, to) {
  const a = accountIndex(lab, account)
  const inRange = (d) => d >= from && d <= to
  const rows = a.rows.filter((r) => inRange(r.day))
  const trips = []
  let partialTrips = 0
  for (const t of a.trips) {
    const n = t.lotUids.filter((u) => inRange(a.dayOf.get(u))).length
    if (n && n === t.lotUids.length) trips.push(t)
    else if (n) partialTrips++
  }
  return {
    rows: rows.length, grossCents: rows.reduce((x, r) => x + r.grossCents, 0), winners: rows.filter((r) => r.grossCents > 0).length, losers: rows.filter((r) => r.grossCents < 0).length,
    days: [...new Set(rows.map((r) => r.day))].sort(), trips, partialTrips,
    enteredBefore: trips.filter((t) => t.entryTradingDay < from).length,
    carriedPast: a.trips.filter((t) => inRange(t.entryTradingDay) && t.tradingDay > to).length,
    tripGrossCents: trips.reduce((x, t) => x + t.grossCents, 0),
  }
}

// The figures shared by a calibration and by a broker summary used as actual fees. Refusals only about the MATCH.
//   input: the broker figures typed for one account + trading-day range (the brokerSummary shape, id not needed).
function matchEvidence(input, lab) {
  const refusals = []
  const fees = input.feesCents != null ? input.feesCents : input.grossCents != null && input.netCents != null ? input.grossCents - input.netCents : null
  const feesBasis = input.feesCents != null ? 'typed' : fees != null ? 'gross-minus-net' : null
  const p = periodFacts(lab, input.account, input.from, input.to)
  const volume = contractVolume(p.trips)
  const roots = Object.keys(volume.byRoot).sort()
  const grossDiff = input.grossCents == null ? null : p.grossCents - input.grossCents
  const tol = grossToleranceCents(roots)
  if (!lab.recon.ok) refusals.push(refusal('not-reconciled'))
  if (!p.rows) refusals.push(refusal('no-rows'))
  else {
    if (input.grossCents == null) refusals.push(refusal('no-gross'))
    else if (Math.abs(grossDiff) > tol) refusals.push(refusal('gross-mismatch'))
    if (input.rows != null && input.rows !== p.rows) refusals.push(refusal('rows-mismatch'))
    if ((input.winners != null && input.winners !== p.winners) || (input.losers != null && input.losers !== p.losers)) refusals.push(refusal('counts-mismatch'))
    if (p.partialTrips) refusals.push(refusal('cut-round-trip'))
    if (p.enteredBefore) refusals.push(refusal('entered-before-period'))
    if (p.carriedPast) refusals.push(refusal('carried-past-period'))
    if (feesBasis === 'gross-minus-net' && grossDiff !== 0 && grossDiff != null && Math.abs(grossDiff) <= tol) refusals.push(refusal('implied-from-rounded'))
  }
  if (input.grossCents != null && input.feesCents != null && input.netCents != null && input.grossCents - input.feesCents !== input.netCents) refusals.push(refusal('figures-disagree'))
  if (fees == null) refusals.push(refusal('no-fees'))
  else if (!Number.isSafeInteger(fees)) refusals.push(refusal('not-exact'))
  else if (fees < 0) refusals.push(refusal('negative-fees'))
  return {
    refusals, period: p, volume,
    figures: {
      account: input.account, from: input.from, to: input.to,
      csvGrossCents: p.grossCents, brokerGrossCents: input.grossCents, grossDiffCents: grossDiff, grossToleranceCents: tol,
      feesCents: fees, feesBasis, brokerNetCents: input.netCents,
      contracts: volume.total, byRoot: volume.byRoot, roots,
      rows: p.rows, trips: p.trips.length, days: p.days,
      provisionalTrips: p.trips.filter((t) => t.provisional).length,
    },
  }
}

// A broker summary whose figures match its rows closely enough to stand as the actual fees of its period.
// -> { ok, feesCents, feesBasis, grossDiffCents, days, contracts }
export function summaryMatch(summary, lab) {
  const m = matchEvidence(summary, lab)
  return { ok: m.refusals.length === 0, feesCents: m.figures.feesCents, feesBasis: m.figures.feesBasis, grossDiffCents: m.figures.grossDiffCents, days: m.figures.days, contracts: m.figures.contracts, rows: m.figures.rows, tripKeys: m.period.trips.map((t) => t.tripKey), tripDays: [...new Set(m.period.trips.map((t) => t.tradingDay))].sort(), grossCents: m.period.tripGrossCents }
}

// The saved summaries approving these figures would contradict: each stands as actual fees today, shares a trading day with the
// new period and is not the same trades with the same fees. Two contradicting summaries would cancel each other out, so
// approving replaces these, and the workflow says so first. A summary with no fees, or one that does not match, contradicts nothing.
export function summariesReplacedBy(input, feesCents, summaries, lab) {
  const mine = periodFacts(lab, input.account, input.from, input.to).trips.map((t) => t.tripKey)
  const mineSet = new Set(mine)
  return (summaries || []).filter((s) => {
    if (s.account !== input.account) return false
    const m = summaryMatch(s, lab)
    if (!m.ok || !m.tripKeys.some((k) => mineSet.has(k))) return false
    return !(m.feesCents === feesCents && m.tripKeys.length === mine.length && m.tripKeys.every((k) => mineSet.has(k)))
  })
}

// Is this evidence good enough for a rate? Nothing is saved here.
//   known: { root, num, den } the owner's rate for ONE instrument of a period holding two (explicit, never assumed)
// -> { ok, refusals, cautions, figures, rates: [{ root, num, den }], known }
export function assessCalibration(input, lab, state, { known = null } = {}) {
  const m = matchEvidence(input, lab)
  const { figures: f, period } = m
  const refusals = [...m.refusals]
  const cautions = []
  const caution = (code, text) => cautions.push({ code, text })
  let rates = []
  const usable = refusals.length === 0

  if (usable && f.feesCents === 0) refusals.push(refusal('zero-fees'))
  if (usable && f.feesCents > 0) {
    if (f.roots.length === 1 && !known) {
      const rate = reduceRate(f.feesCents, f.contracts)
      if (rate && !rateInBounds(rate)) refusals.push(refusal('rate-out-of-bounds'))
      else if (rate) rates = [{ root: f.roots[0], ...rate }]; else refusals.push(refusal('not-exact'))
    } else if (f.roots.length === 2 && !known) refusals.push(refusal('blended'))
    else if (f.roots.length > 2) refusals.push(refusal('blended-many'))
    else if (known && !f.roots.includes(known.root)) refusals.push(refusal('known-rate-not-traded'))
    else if (known && f.roots.length === 1) refusals.push(refusal('known-rate-not-traded'))
    else if (known) {
      // the known instrument's exact share, in the fraction it was given: other = (fees x den - num x contracts) / (den x its contracts)
      const other = f.roots.find((x) => x !== known.root)
      const left = big(f.feesCents) * big(known.den) - big(known.num) * big(f.byRoot[known.root].contracts)
      if (left <= 0n) refusals.push(refusal('known-rate-too-large'))
      else {
        const rate = reduceRate(left, big(known.den) * big(f.byRoot[other].contracts))
        if (rate && !rateInBounds(rate)) refusals.push(refusal('rate-out-of-bounds'))
        else if (rate) {
          rates = [{ root: other, ...rate }]
          caution('solved-with-known', `The ${other} rate rests on the ${known.root} rate you gave (${rateText(known)}): it is what the fee total leaves.`)
        } else refusals.push(refusal('not-exact'))
      }
    }
  }
  if (f.brokerGrossCents != null && f.grossDiffCents !== 0 && Math.abs(f.grossDiffCents) <= f.grossToleranceCents) {
    caution('gross-rounded', `The broker gross is within ${f.grossToleranceCents} cents of the CSV gross, read as rounding.`)
  }
  if (f.feesBasis === 'gross-minus-net') caution('fees-implied', 'Fees are the broker gross minus the broker net, as you typed them.')
  caution('effective', 'This is an effective rate: whatever the fee total holds (commission, exchange and other charges). It is not a published broker schedule.')
  if (f.rows && f.contracts < SMALL_VOLUME_CONTRACTS) caution('small-volume', `Only ${f.contracts} contract round trip${f.contracts === 1 ? '' : 's'}: one rounded dollar in the fee total moves this rate noticeably.`)
  if (f.provisionalTrips) caution('provisional', `${f.provisionalTrips} round trip${f.provisionalTrips === 1 ? ' has' : 's have'} same-second fills. Their contract counts are exact; where one trade ends is not proven.`)
  if (f.rows && input.rows == null) caution('rows-not-checked', 'No row count was typed. Gross cannot see a missing break-even trade, or two that cancel out: type the broker row count to check for them.')
  if (f.rows) {
    const gaps = emptyWeekdays(input.from, input.to, f.days)
    if (gaps.length) caution('empty-weekdays', `${gaps.length} weekday${gaps.length === 1 ? '' : 's'} in these dates ${gaps.length === 1 ? 'has' : 'have'} no rows (${gaps.slice(0, 3).join(', ')}${gaps.length > 3 ? ', …' : ''}): no trading, or an export not imported. The CSV cannot tell which.`)
    const zones = [...new Set((state.imports || []).filter((i) => i.accountLabel === input.account).map((i) => i.timeZone))]
    if (zones.length > 1) caution('time-zones', 'Files of this account were read in different time zones, which can move rows between days.')
    if (period.trips.some((t) => t.atExportEdge)) caution('export-edge', 'The last trade of a contract sits at the end of the imported data: contracts closed after the export are not counted.')
  }
  return { ok: refusals.length === 0 && rates.length > 0, refusals, cautions, figures: f, rates: refusals.length ? [] : rates, known }
}

// ---- the record ----

export function newFeeRateId(rand) {
  const a = new Uint8Array(6)
  if (rand) rand(a)
  else if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') globalThis.crypto.getRandomValues(a)
  else for (let i = 0; i < 6; i++) a[i] = Math.floor(Math.random() * 256)
  return 'fr-' + [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// An approved rate from a passing assessment. Approval is the caller's: nothing else creates one.
export function buildCalibratedRate(assessment, { root, id, approvedAt, summaryId = null, appliesFrom = null }) {
  if (!assessment.ok) throw new Error('a refused calibration cannot become a rate')
  const rate = assessment.rates.find((x) => x.root === root)
  if (!rate) throw new Error('this calibration has no rate for that instrument')
  const f = assessment.figures
  return {
    id, account: f.account, root, source: 'calibrated', num: rate.num, den: rate.den, appliesFrom, status: 'active', approvedAt, endedAt: null,
    evidence: {
      summaryId, from: f.from, to: f.to,
      csvGrossCents: f.csvGrossCents, brokerGrossCents: f.brokerGrossCents, brokerNetCents: f.brokerNetCents ?? null,
      feesCents: f.feesCents, feesBasis: f.feesBasis, contracts: f.contracts, rootContracts: f.byRoot[root].contracts, rows: f.rows,
      known: assessment.known ? { root: assessment.known.root, num: assessment.known.num, den: assessment.known.den } : null,
    },
  }
}

export function buildManualRate({ account, root, rate, id, approvedAt, appliesFrom = null }) {
  return { id, account, root, source: 'manual', num: rate.num, den: rate.den, appliesFrom, status: 'active', approvedAt, endedAt: null, evidence: null }
}

export function feeRateError(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'a fee rate is malformed'
  if (typeof r.id !== 'string' || !ID_RE.test(r.id)) return 'a fee rate id is malformed'
  if (typeof r.account !== 'string' || !r.account.trim() || r.account.length > MAX_LABEL) return 'a fee rate account is malformed'
  if (!FEE_ROOTS.includes(r.root)) return 'a fee rate instrument is malformed'
  if (r.source !== 'calibrated' && r.source !== 'manual') return 'a fee rate source is malformed'
  if (!isPos(r.num) || !isPos(r.den) || !rateInBounds(r)) return 'a fee rate amount is malformed'
  if (r.appliesFrom !== null && !isDay(r.appliesFrom)) return 'a fee rate start date is malformed'
  if (r.status !== 'active' && r.status !== 'inactive') return 'a fee rate status is malformed'
  if (!isIso(r.approvedAt) || (r.endedAt !== null && !isIso(r.endedAt))) return 'a fee rate time is malformed'
  if (r.origin !== undefined && r.origin !== null) {
    if (r.source !== 'manual') return 'a fee rate origin is malformed'
    const e = originError(r.origin); if (e) return e
  }
  if (r.source === 'manual') return r.evidence === null ? null : 'a fee rate evidence record is malformed'
  const e = r.evidence
  if (!e || typeof e !== 'object' || Array.isArray(e)) return 'a fee rate evidence record is malformed'
  if (!isDay(e.from) || !isDay(e.to) || e.from > e.to) return 'a fee rate evidence period is malformed'
  if (!isCents(e.csvGrossCents) || !isCents(e.brokerGrossCents) || !(e.brokerNetCents === null || isCents(e.brokerNetCents)) || !isPos(e.feesCents)) return 'a fee rate evidence amount is malformed'
  if (e.feesBasis !== 'typed' && e.feesBasis !== 'gross-minus-net') return 'a fee rate evidence basis is malformed'
  if (!isPos(e.contracts) || !isPos(e.rootContracts) || !isPos(e.rows)) return 'a fee rate evidence count is malformed'
  if (!(e.summaryId === null || (typeof e.summaryId === 'string' && /^bs-[0-9a-f]{12}$/.test(e.summaryId)))) return 'a fee rate evidence link is malformed'
  if (e.known !== null && !(e.known && FEE_ROOTS.includes(e.known.root) && isPos(e.known.num) && isPos(e.known.den))) return 'a fee rate evidence rate is malformed'
  // the amount must be what its own evidence gives: fees / contracts, or what the fees leave after the known rate
  const left = e.known ? big(e.feesCents) * big(e.known.den) - big(e.known.num) * big(e.contracts - e.rootContracts) : big(e.feesCents)
  const under = e.known ? big(e.known.den) * big(e.rootContracts) : big(e.rootContracts)
  if (big(r.num) * under !== left * big(r.den)) return 'a fee rate does not equal its evidence'
  return null
}

// 2026-11-12 REUSE: a rate the owner chose to reuse from ANOTHER of their histories (an earlier evaluation on this device) is
// stored as a 'manual' rate (an owner-set figure in THIS history: nothing here re-checks the other history's rows) with its
// origin kept: where it came from and the evidence it rested on there. Older builds ignore 'origin' (they keep the rate as a
// plain manual rate and drop the origin on their next save): a history is never refused for it.
function originError(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.kind !== 'reused') return 'a fee rate origin is malformed'
  if (!isHistoryId(o.fromHistoryId)) return 'a fee rate origin history is malformed'
  if (typeof o.fromLabel !== 'string' || o.fromLabel.length > MAX_LABEL) return 'a fee rate origin label is malformed'
  if (typeof o.fromAccount !== 'string' || !o.fromAccount.trim() || o.fromAccount.length > MAX_LABEL) return 'a fee rate origin account is malformed'
  if (typeof o.fromRateId !== 'string' || !ID_RE.test(o.fromRateId)) return 'a fee rate origin id is malformed'
  if (o.fromSource !== 'calibrated' && o.fromSource !== 'manual') return 'a fee rate origin source is malformed'
  if (!isIso(o.fromApprovedAt) || !isIso(o.reusedAt)) return 'a fee rate origin time is malformed'
  const e = o.fromEvidence
  if (e !== null && !(e && isDay(e.from) && isDay(e.to) && e.from <= e.to && isPos(e.feesCents) && isPos(e.contracts))) return 'a fee rate origin evidence is malformed'
  return null
}
const cleanOrigin = (o) => ({
  kind: 'reused', fromHistoryId: o.fromHistoryId, fromLabel: o.fromLabel, fromAccount: o.fromAccount, fromRateId: o.fromRateId, fromSource: o.fromSource,
  fromApprovedAt: o.fromApprovedAt, reusedAt: o.reusedAt,
  fromEvidence: o.fromEvidence ? { from: o.fromEvidence.from, to: o.fromEvidence.to, feesCents: o.fromEvidence.feesCents, contracts: o.fromEvidence.contracts } : null,
})

// candidate: { historyId, label, rate } from another history (ratesElsewhere). The rate is copied EXACTLY (num / den), for the
// account and instrument the owner chose, after their explicit confirmation. Nothing in the other history changes.
export function buildReusedRate({ account, root, candidate, id, approvedAt }) {
  const r = candidate.rate
  if (r.root !== root) throw new Error('a rate is never reused for another instrument')
  const ev = r.evidence ? { from: r.evidence.from, to: r.evidence.to, feesCents: r.evidence.feesCents, contracts: r.evidence.rootContracts } : null
  // a reused rate offered again: its origin already names the original — keep that whole link (review M4)
  if (r.origin) return { ...buildManualRate({ account, root, rate: { num: r.num, den: r.den }, id, approvedAt }), origin: { ...cleanOrigin(r.origin), reusedAt: approvedAt } }
  return {
    ...buildManualRate({ account, root, rate: { num: r.num, den: r.den }, id, approvedAt }),
    origin: {
      kind: 'reused', fromHistoryId: candidate.historyId, fromLabel: String(candidate.label || '').slice(0, MAX_LABEL), fromAccount: r.account, fromRateId: r.id,
      fromSource: r.source, fromApprovedAt: r.approvedAt, reusedAt: approvedAt, fromEvidence: ev,
    },
  }
}

// What may be offered for reuse. needs: [{ account, root }] of THIS history — an account label and instrument it traded that has
// no active rate of its own. elsewhere: [{ historyId, label, status, rates }] (the owner's OTHER histories on this device, same
// signed-in user). dismissed: Set of '<account>|<root>|<fromRateId>' the owner declined. Same instrument only (ES never MES);
// active rates only; one candidate per distinct amount, the most recently approved first; at most 3 per need.
// -> [{ account, root, candidates: [{ historyId, label, status, rate }] }]
const stripRuntime = ({ evidenceOk: _e, ...r }) => r
export function reuseCandidates(needs, elsewhere, dismissed = new Set()) {
  const out = []
  for (const need of needs || []) {
    const all = []
    for (const h of elsewhere || []) for (const r of h.rates || []) {
      if (r.status !== 'active' || r.root !== need.root || r.evidenceOk === false || feeRateError(stripRuntime(r))) continue
      const from = r.origin ? r.origin.fromRateId : r.id
      if (dismissed.has(`${need.account}|${need.root}|${r.id}`) || dismissed.has(`${need.account}|${need.root}|${from}`)) continue
      all.push({ historyId: h.historyId, label: h.label || '', status: h.status || null, rate: stripRuntime(r) })
    }
    all.sort((a, b) => (a.rate.approvedAt < b.rate.approvedAt ? 1 : a.rate.approvedAt > b.rate.approvedAt ? -1 : 0))
    const seen = new Set(), candidates = []
    for (const c of all) { const k = `${c.rate.num}/${c.rate.den}`; if (seen.has(k)) continue; seen.add(k); candidates.push(c) }
    if (candidates.length) out.push({ account: need.account, root: need.root, candidates: candidates.slice(0, 3) })
  }
  return out
}

export const cleanFeeRate = (r) => ({
  id: r.id, account: r.account, root: r.root, source: r.source, num: r.num, den: r.den, appliesFrom: r.appliesFrom, status: r.status, approvedAt: r.approvedAt, endedAt: r.endedAt,
  evidence: r.evidence === null ? null : {
    summaryId: r.evidence.summaryId, from: r.evidence.from, to: r.evidence.to, csvGrossCents: r.evidence.csvGrossCents, brokerGrossCents: r.evidence.brokerGrossCents,
    brokerNetCents: r.evidence.brokerNetCents, feesCents: r.evidence.feesCents, feesBasis: r.evidence.feesBasis, contracts: r.evidence.contracts, rootContracts: r.evidence.rootContracts,
    rows: r.evidence.rows, known: r.evidence.known ? { root: r.evidence.known.root, num: r.evidence.known.num, den: r.evidence.known.den } : null,
  },
  ...(r.origin ? { origin: cleanOrigin(r.origin) } : {}),
})

export function feeRatesError(list) {
  if (list === undefined) return null
  if (!Array.isArray(list) || list.length > MAX_FEE_RATES) return 'fee rates malformed'
  const ids = new Set()
  const slots = new Set()
  for (const r of list) {
    const e = feeRateError(r); if (e) return e
    if (ids.has(r.id)) return 'two fee rates share an id'
    ids.add(r.id)
    if (r.status === 'active') {
      const slot = JSON.stringify([r.account, r.root, r.appliesFrom])
      if (slots.has(slot)) return 'two active fee rates cover the same account, instrument and start'
      slots.add(slot)
    }
  }
  return null
}

const sameSlot = (a, b) => a.account === b.account && a.root === b.root && a.appliesFrom === b.appliesFrom

// Add an approved rate. An active rate for the same account, instrument and start day is replaced: it stays on record,
// inactive, so what produced earlier figures can still be read.
export function saveRate(list, rate) {
  return [...list.map((r) => (r.status === 'active' && sameSlot(r, rate) ? { ...r, status: 'inactive', endedAt: rate.approvedAt } : r)), rate]
}
export const deactivateRate = (list, id, at) => list.map((r) => (r.id === id && r.status === 'active' ? { ...r, status: 'inactive', endedAt: at } : r))
export function reactivateRate(list, id, at) {
  const target = list.find((r) => r.id === id)
  if (!target) return list
  return list.map((r) => {
    if (r.id === id) return { ...r, status: 'active', endedAt: null }
    return r.status === 'active' && sameSlot(r, target) ? { ...r, status: 'inactive', endedAt: at } : r
  })
}

// The rate for one account, instrument and trading day: the active rate with the latest start on or before that day.
// Only that account's and that instrument's: never another's.
export function applicableRate(list, account, root, day) {
  let best = null
  for (const r of list || []) {
    if (r.status !== 'active' || r.account !== account || r.root !== root) continue
    if (r.appliesFrom !== null && r.appliesFrom > day) continue
    if (!best || (r.appliesFrom || '') > (best.appliesFrom || '')) best = r
  }
  return best
}

// Does the rate's evidence still stand? A later import into its period changes the denominator; a broker summary removed or
// corrected takes its figure away. Either way the rate stops applying until the owner looks again (review/feeView.js).
// A manual rate has no evidence to check.
export function rateEvidenceStatus(rate, lab, state) {
  if (rate.source !== 'calibrated') return { ok: true, code: null }
  const e = rate.evidence
  const p = periodFacts(lab, rate.account, e.from, e.to)
  const v = contractVolume(p.trips)
  if (p.partialTrips || p.enteredBefore || p.carriedPast || v.total !== e.contracts || p.tripGrossCents !== e.csvGrossCents || (v.byRoot[rate.root] || { contracts: 0 }).contracts !== e.rootContracts) {
    return { ok: false, code: 'evidence-changed', text: `The saved rows for ${e.from} to ${e.to} changed after this rate was approved, so it is not in use. Calibrate again or set a rate yourself.` }
  }
  if (e.summaryId) {
    const s = brokerSummariesOf(state).find((x) => x.id === e.summaryId)
    const fees = s ? (s.feesCents != null ? s.feesCents : s.grossCents != null && s.netCents != null ? s.grossCents - s.netCents : null) : null
    // removed, re-dated or no longer matching these rows: the figures this rate rests on are gone, whatever the fee field says
    if (fees !== e.feesCents || !s || s.from !== e.from || s.to !== e.to || !summaryMatch(s, lab).ok) return { ok: false, code: 'evidence-removed', text: `The broker summary this rate came from was ${s ? 'changed' : 'removed'}, so it is not in use. Calibrate again or set a rate yourself.` }
  }
  return { ok: true, code: null }
}
