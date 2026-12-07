// Trade Review Lab — V1.1 PERFORMANCE analytics. PURE, deterministic. Describes what happened; predicts nothing.
//
// Registered design: docs/cockpit2/V1_1_PERFORMANCE_ANALYTICS_DESIGN.md (accepted 2026-10-16) and the metric
// registry docs/cockpit2/V1_1_METRIC_REGISTRY.md. Every threshold lives in ./perfConfig.js (PERF_RULES and the bucket
// tables), frozen with synthetic fixtures before any of the trader's outcomes were looked at.
//
// Inputs are ONLY what the Lab already derives (index.js deriveLab): the reconstructed round trips (reconstruct.js,
// FIFO unchanged), the trader's decisions (confirmed ideas, typed stops) and typed fees. Nothing here re-pairs
// fills, rewrites a trip or touches storage. The existing analytics (analytics.js) are reused, not rebuilt:
// resultStats for every win/loss/money figure, ideaStats for attempts and risk per idea, afterResult for the
// after-a-loss pairs.
//
// Units and conventions (registry):
//   money      integer cents, GROSS (prices). Net only at header level, only where every trading day has a typed
//              fee; never per bucket, never inferred, never spread across trades.
//   points     `pointsPerContract` = gross ÷ (contracts × point value) — exactly the quantity-weighted average exit
//              price minus the quantity-weighted average entry price, signed by direction. It is the same number
//              for ES and MES (index points), so it is the measure that compares across the two contracts.
//   time       ET ENTRY time (etEntryMinutes(entryMs) = time.js etMinutesOfMs); weekday and date filters use the ENTRY trading day (18:00 ET
//              roll, Sunday evening = Monday). Daily review keeps exit days; trips whose entry and exit trading
//              days differ are counted and disclosed.
//   R          only from a planned stop the trader typed, on the losing side of entry (same formula as ideaStats).
//              Missing R stays missing (never 0).
//   universe   SETTLED round trips. Provisional trips (order of same-second fills unproven) are excluded from
//              every count, rate, bucket and sequence here and counted in the header; their gross stays in the
//              money totals of Overview / Daily, which this module does not change.

import { resultStats } from './analytics.js'
import { SESSION_WINDOWS, etParts } from '../engine/gates.js'
import { PERF_RULES, DURATION_BUCKETS, POINT_BINS, PROGRESS_TRADE_WINDOWS, PROGRESS_DAY_WINDOW, WEEKLY_BASELINE_WEEKS } from './perfConfig.js'
import { symbolRoot } from './performance.js'
import { sameFamily, familyOf } from '../instruments/registry.js'
import { indexTrips } from './reconstruct.js'
import { afterPairs } from './afterTrade.js'

const R = PERF_RULES
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null)
const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const DAY_MS = 86400000
const dayUtc = (day) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const weekdayOf = (day) => new Date(dayUtc(day)).getUTCDay()
const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

// ---------------------------------------------------------------------------------------------------------------
// Per-trip measures
// ---------------------------------------------------------------------------------------------------------------

// R for one trip from a typed stop: identical to analytics.js ideaStats (tested for parity).
export function tripRisk(trip, note) {
  if (!note || note.plannedStop == null) return { riskCents: null, r: null, stopIssue: null }
  const wrongSide = trip.direction === 'long' ? note.plannedStop >= trip.entryAvg : note.plannedStop <= trip.entryAvg
  if (wrongSide) return { riskCents: null, r: null, stopIssue: `planned stop ${note.plannedStop} is not on the losing side of entry ${trip.entryAvg.toFixed(2)}` }
  const riskCents = Math.round(Math.abs(trip.entryAvg - note.plannedStop) / trip.tick) * trip.tickValueCents * trip.qty
  return { riskCents, r: riskCents > 0 ? trip.grossCents / riskCents : null, stopIssue: null }
}

// ET minutes-from-midnight of an instant, using the cockpit's ONE ET implementation (engine/gates.js etParts) once per
// UTC hour: America/New_York changes offset only on whole UTC hours (06:00 / 07:00 UTC), so within one UTC hour the
// offset is constant. Equal to time.js etMinutesOfMs for every instant (tested minute by minute across both DST
// changes); it exists because etParts builds a formatter per call, too slow for long histories.
const HOUR_MS = 3600000
const etOffsetByHour = new Map()
export function etEntryMinutes(ms) {
  const h = Math.floor(ms / HOUR_MS) * HOUR_MS
  let off = etOffsetByHour.get(h)
  if (off === undefined) {
    const p = etParts(new Date(h))
    off = Date.UTC(p.year, p.month - 1, p.day) + p.minutes * 60000 - h // local wall clock − instant
    etOffsetByHour.set(h, off)
  }
  return Math.floor(((((ms + off) % 86400000) + 86400000) % 86400000) / 60000)
}

// point value in cents per 1.00 index point, from the trip's own contract economics (ES 5000, MES 500)
export const pointValueCents = (trip) => Math.round(trip.tickValueCents / trip.tick)

// One row per trip with everything the views need. `ideaOf` maps tripKey -> confirmed idea id.
export function tripMeasures(trip, tripNotes = {}, ideaOf = {}) {
  const pv = pointValueCents(trip)
  const { riskCents, r, stopIssue } = tripRisk(trip, tripNotes[trip.tripKey])
  return {
    trip,
    tripKey: trip.tripKey,
    account: trip.accountLabel,
    symbol: trip.symbol,
    root: symbolRoot(trip.symbol),
    direction: trip.direction,
    qty: trip.qty,
    grossCents: trip.grossCents,
    pointsPerContract: trip.grossCents / (trip.qty * pv),
    entryMs: trip.entryMs,
    exitMs: trip.exitMs,
    entryMin: etEntryMinutes(trip.entryMs),
    durationMin: (trip.exitMs - trip.entryMs) / 60000,
    entryDay: trip.entryTradingDay,
    exitDay: trip.tradingDay,
    riskCents,
    r,
    stopIssue,
    ideaId: ideaOf[trip.tripKey] || null,
    provisional: !!trip.provisional,
  }
}

export function ideaIndex(decisions) {
  const m = {}
  for (const i of Object.values(decisions.ideas || {})) for (const k of i.tripKeys) m[k] = i.id
  return m
}

// ---------------------------------------------------------------------------------------------------------------
// Filters (view state only; never stored with the history)
// ---------------------------------------------------------------------------------------------------------------

export const ALL = '*'
// D1 (owner ruling 2026-10-17): the instrument filter starts on the selected account's most frequently traded
// instrument. When that is tied or unknown, nothing is shown until ES, MES or Both is chosen explicitly.
export const CHOOSE = 'choose'
export const DEFAULT_FILTERS = Object.freeze({ account: ALL, from: '', to: '', root: ALL, symbol: ALL, direction: ALL, timeFrom: null, timeTo: null, idea: 'all' })

// The account labels of one history, most recently traded first. With more than one, the view must start on ONE
// of them (accounts are never combined silently): defaultAccount() picks the most recently traded label.
export function accountsOf(trips) {
  const last = new Map()
  for (const t of trips) last.set(t.accountLabel, Math.max(last.get(t.accountLabel) ?? -Infinity, t.exitMs))
  return [...last.entries()].sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0])).map(([label]) => label)
}
export const defaultAccount = (trips) => { const a = accountsOf(trips); return a.length > 1 ? a[0] : ALL }

// The selected account's (or all accounts') most frequently traded instrument root by settled round trips, or null
// when there are none or two roots are tied. -> { root, counts: { ES: n, MES: n } }
export function dominantRoot(trips, account = ALL) {
  const counts = {}
  for (const t of trips) {
    if (t.provisional || (account !== ALL && t.accountLabel !== account)) continue
    const r = symbolRoot(t.symbol)
    if (r) counts[r] = (counts[r] || 0) + 1
  }
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1])
  const root = !ranked.length || (ranked.length > 1 && ranked[0][1] === ranked[1][1]) ? null : ranked[0][0]
  return { root, counts }
}

// The view's starting filters: one account (never combined silently) and that account's dominant instrument.
export function defaultFilters(trips) {
  const account = defaultAccount(trips)
  const { root } = dominantRoot(trips, account)
  return { ...DEFAULT_FILTERS, account, root: root || CHOOSE }
}

export function filterOptions(trips) {
  const roots = [...new Set(trips.map((t) => symbolRoot(t.symbol)))].filter(Boolean).sort()
  const symbols = [...new Set(trips.map((t) => t.symbol))].sort()
  const days = [...new Set(trips.map((t) => t.entryTradingDay))].sort()
  return { accounts: accountsOf(trips), roots, symbols, firstDay: days[0] || null, lastDay: days[days.length - 1] || null }
}

// Does a trip pass the filters? Time window: ET entry minutes, inclusive start, exclusive end; a window whose end is
// earlier than its start wraps midnight (e.g. 18:00 -> 02:00).
export function passes(m, f) {
  if (f.account !== ALL && m.account !== f.account) return false
  if (f.from && m.entryDay < f.from) return false
  if (f.to && m.entryDay > f.to) return false
  if (f.root !== ALL && m.root !== f.root) return false
  if (f.symbol !== ALL && m.symbol !== f.symbol) return false
  if (f.direction !== ALL && m.direction !== f.direction) return false
  if (f.timeFrom != null && f.timeTo != null && f.timeFrom !== f.timeTo) {
    const inW = f.timeFrom < f.timeTo ? m.entryMin >= f.timeFrom && m.entryMin < f.timeTo : m.entryMin >= f.timeFrom || m.entryMin < f.timeTo
    if (!inW) return false
  }
  if (f.idea === 'confirmed' && !m.ideaId) return false
  if (f.idea === 'unreviewed' && m.ideaId) return false
  return true
}

// ---------------------------------------------------------------------------------------------------------------
// Uncertainty: a cluster-robust ±range around an average (clusters = trading days, or ideas for attempts)
// ---------------------------------------------------------------------------------------------------------------

// Two-sided 95% Student-t quantiles by degrees of freedom (G − 1 for G clusters). A df between table rows uses the
// next LOWER row (wider range: conservative). Registered amendment A1 (2026-10-17, before any real outcome was seen):
// replaces the normal 1.96, which is ~29% too narrow with 5 clusters (statistical review).
const T95 = [[1, 12.706], [2, 4.303], [3, 3.182], [4, 2.776], [5, 2.571], [6, 2.447], [7, 2.365], [8, 2.306], [9, 2.262], [10, 2.228], [12, 2.179], [15, 2.131], [20, 2.086], [25, 2.06], [30, 2.042], [40, 2.021], [60, 2], [120, 1.98]]
export function t95(df) {
  if (!(df >= 1)) return null
  let q = T95[0][1]
  for (const [d, v] of T95) if (df >= d) q = v
  return q // above 120 df the 120 row (1.98) stays: the next lower row, conservative (A1)
}

// Rough 95% range for the mean of `values`, with values in the same cluster treated as ONE correlated unit (CR1
// sandwich standard error × t with G − 1 degrees of freedom). null when there are fewer than CI_MIN_CLUSTERS clusters,
// or when the estimate is exactly 0 (every cluster's residuals cancel): a "± 0" would read as certainty.
export function clusteredRange(values, clusterKeys) {
  const n = values.length
  const clusters = new Map()
  for (let i = 0; i < n; i++) { const k = clusterKeys[i]; if (!clusters.has(k)) clusters.set(k, []); clusters.get(k).push(values[i]) }
  const G = clusters.size
  if (n < 2 || G < R.CI_MIN_CLUSTERS) return null
  const mu = sum(values) / n
  let s = 0
  for (const xs of clusters.values()) { let e = 0; for (const x of xs) e += x - mu; s += e * e }
  const se = Math.sqrt((G / (G - 1)) * s) / n
  if (!(se > 0)) return null
  return { mean: mu, halfWidth: t95(G - 1) * se, clusters: G }
}

// ---------------------------------------------------------------------------------------------------------------
// Group statistics with the registered sample rules applied IN HERE (a hidden group carries no values at all)
// ---------------------------------------------------------------------------------------------------------------

export function groupStats(ms, extra = {}) {
  const n = ms.length
  const days = new Set(ms.map((m) => m.entryDay))
  // a hidden group carries its trade count ONLY (registered: "n = 7 · too few", every other value hidden)
  if (n < R.SHOW_MIN_N) return { n, ...extra, status: n ? 'hidden' : 'empty' }
  const base = { n, days: days.size, long: ms.filter((m) => m.direction === 'long').length, short: ms.filter((m) => m.direction === 'short').length, ...extra }
  const rs = resultStats(ms.map((m) => m.grossCents))
  // per-day gross of THIS group's own trades (consistency + worst day)
  const byDay = new Map()
  for (const m of ms) byDay.set(m.entryDay, (byDay.get(m.entryDay) || 0) + m.grossCents)
  const dayVals = [...byDay.values()]
  const withR = ms.filter((m) => m.r != null)
  const roots = new Set(ms.map((m) => m.root))
  const eligible = n >= R.RANK_MIN_N && days.size >= R.RANK_MIN_DAYS
  const ci = eligible ? clusteredRange(ms.map((m) => m.grossCents), ms.map((m) => m.entryDay)) : null
  // universal futures: POINTS compare only within one underlying market (ES and MES quote the same index; ES and NQ, or
  // NQ and CL, do not) — across markets every points figure is withheld (null, shown as —), never averaged
  const mixedMarkets = !sameFamily(roots)
  const ptsOk = !mixedMarkets
  const ciPts = eligible && ptsOk ? clusteredRange(ms.map((m) => m.pointsPerContract), ms.map((m) => m.entryDay)) : null
  return {
    ...base,
    ...rs,
    status: eligible ? 'eligible' : 'building',
    mixedInstruments: roots.size > 1,
    mixedMarkets,
    avgPoints: ptsOk ? mean(ms.map((m) => m.pointsPerContract)) : null,
    totalPoints: ptsOk ? sum(ms.map((m) => m.pointsPerContract)) : null,
    avgWinPoints: ptsOk ? mean(ms.filter((m) => m.grossCents > 0).map((m) => m.pointsPerContract)) : null,
    avgLossPoints: ptsOk ? mean(ms.filter((m) => m.grossCents < 0).map((m) => m.pointsPerContract)) : null,
    avgDurationMin: mean(ms.map((m) => m.durationMin)),
    medianDurationMin: median(ms.map((m) => m.durationMin)),
    avgQty: mean(ms.map((m) => m.qty)),
    positiveDays: dayVals.filter((v) => v > 0).length,
    consistency: dayVals.length ? dayVals.filter((v) => v > 0).length / dayVals.length : null,
    worstDayCents: dayVals.length ? Math.min(...dayVals) : null,
    withStop: withR.length,
    avgR: withR.length >= R.R_MIN_STOPS ? mean(withR.map((m) => m.r)) : null,
    avgCi: ci ? ci.halfWidth : null,
    ciClusters: ci ? ci.clusters : null,
    avgPointsCi: ciPts ? ciPts.halfWidth : null,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Bucket sets
// ---------------------------------------------------------------------------------------------------------------

function bucketBy(ms, defs, keyOf) {
  const groups = new Map(defs.map((d) => [d.key, []]))
  for (const m of ms) { const k = keyOf(m); if (groups.has(k)) groups.get(k).push(m) }
  return defs.map((d) => ({ key: d.key, label: d.label, ...groupStats(groups.get(d.key), d.extra || {}) }))
}

// Clock buckets of `size` minutes over the hours that HAVE trades (no 48 empty rows), in clock order.
export function clockBuckets(ms, size = 60) {
  const keys = [...new Set(ms.map((m) => Math.floor(m.entryMin / size) * size))].sort((a, b) => a - b)
  const defs = keys.map((k) => ({ key: k, label: `${hhmm(k)}–${hhmm(k + size)} ET`, extra: { startMin: k, endMin: k + size } }))
  return bucketBy(ms, defs, (m) => Math.floor(m.entryMin / size) * size)
}

// The cockpit's named session windows (read-only use of the gate config), plus "outside".
export function sessionBuckets(ms) {
  const defs = [...SESSION_WINDOWS.map((w) => ({ key: w.key, label: `${w.key} · ${w.label}` })), { key: 'outside', label: 'Outside named windows' }]
  return bucketBy(ms, defs, (m) => { const w = SESSION_WINDOWS.find((x) => m.entryMin >= x.open && m.entryMin <= x.close); return w ? w.key : 'outside' })
}

export function weekdayBuckets(ms, coverageDays = null) {
  const defs = [1, 2, 3, 4, 5].map((d) => ({ key: d, label: WEEKDAYS[d] }))
  const rows = bucketBy(ms, defs, (m) => weekdayOf(m.entryDay)).map((r) => ({
    ...r,
    noTradeDays: coverageDays ? coverageDays.filter((d) => d.status === 'no-trades' && weekdayOf(d.day) === r.key).length : null,
  }))
  return {
    rows,
    weekendEntries: ms.filter((m) => { const w = weekdayOf(m.entryDay); return w === 0 || w === 6 }).length,
    crossDay: ms.filter((m) => m.entryDay !== m.exitDay).length,
  }
}

export function directionBuckets(ms) {
  return bucketBy(ms, [{ key: 'long', label: 'Long' }, { key: 'short', label: 'Short' }], (m) => m.direction)
}

// Entry hour × direction: one row per hour with trades, a long and a short group each.
export function timeByDirection(ms, size = 60) {
  const keys = [...new Set(ms.map((m) => Math.floor(m.entryMin / size) * size))].sort((a, b) => a - b)
  return keys.map((k) => {
    const inK = ms.filter((m) => Math.floor(m.entryMin / size) * size === k)
    return {
      key: k, label: `${hhmm(k)}–${hhmm(k + size)} ET`,
      long: groupStats(inK.filter((m) => m.direction === 'long')),
      short: groupStats(inK.filter((m) => m.direction === 'short')),
    }
  })
}

export function durationBuckets(ms) {
  const defs = DURATION_BUCKETS.map((b) => ({ key: b.key, label: b.label }))
  return bucketBy(ms, defs, (m) => {
    let lo = 0
    for (const b of DURATION_BUCKETS) { if (m.durationMin >= lo && m.durationMin < b.max) return b.key; lo = b.max }
    return null
  })
}

// Realized-points distribution: COUNTS only (never a target, never an "optimal" exit). A bin "a to b" holds
// magnitudes ≥ a and < b, on the side of its sign; a genuine 0 has its own bin.
export function pointBin(p) {
  if (p === 0) return 'z'
  const a = Math.abs(p)
  const side = POINT_BINS.filter((b) => (p < 0 ? b.hi <= 0 && b.key !== 'z' : b.lo >= 0 && b.key !== 'z'))
  for (const b of side) {
    const lo = p < 0 ? -b.hi : b.lo
    const hi = p < 0 ? -b.lo : b.hi
    if (a >= lo && a < hi) return b.key
  }
  return null
}
export function pointsDistribution(ms) {
  const roots = new Set(ms.map((m) => m.root))
  if (!sameFamily(roots)) return { n: ms.length, bins: [], withheld: 'mixed-markets' }
  // the bins (perfConfig POINT_BINS, ±10 points) were registered for S&P 500 index points; another market's points live
  // on another scale (CL 0.10, NQ 40) — its distribution is withheld until bins are registered for it, never re-scaled
  if (ms.length && familyOf([...roots][0]) !== 'sp500') return { n: ms.length, bins: [], withheld: 'bins-sp500-only' }
  const counts = new Map(POINT_BINS.map((b) => [b.key, { n: 0, long: 0, short: 0 }]))
  for (const m of ms) { const c = counts.get(pointBin(m.pointsPerContract)); c.n++; c[m.direction]++ }
  return { n: ms.length, bins: POINT_BINS.map((b) => ({ key: b.key, label: b.label, ...counts.get(b.key), share: ms.length ? counts.get(b.key).n / ms.length : null })) }
}

// ---------------------------------------------------------------------------------------------------------------
// Best / worst cards: each a SEPARATE measure, never merged into one "best time"
// ---------------------------------------------------------------------------------------------------------------

export const WITHHELD_DOLLARS = 'mixed instruments: choose one instrument to compare dollars'
export const CARD_DEFS = [
  { key: 'total', label: 'Highest total', field: 'totalCents', dir: 1, money: true },
  { key: 'avg', label: 'Highest average per trade', field: 'avgCents', dir: 1, money: true },
  { key: 'winRate', label: 'Highest win rate', field: 'winRate', dir: 1 },
  { key: 'points', label: 'Highest average points per contract', field: 'avgPoints', dir: 1 },
  { key: 'consistent', label: 'Most consistent', field: 'consistency', dir: 1, money: true, consistency: true },
  { key: 'traded', label: 'Most traded', field: 'n', dir: 1 },
  { key: 'lowTotal', label: 'Lowest total', field: 'totalCents', dir: -1, money: true },
  { key: 'lowAvg', label: 'Lowest average per trade', field: 'avgCents', dir: -1, money: true },
]

// -> { shown, reason, cards: [{ key, label, winners: [label], value, tie }] }
// Mixed instruments in the view: the dollar-based cards are withheld (a $ figure means 10× more on ES than MES) — win
// rate and trade counts still compare, and points too while every trade is one market (ES + MES); across markets
// (ES + NQ) the points card is withheld as well.
export function bestWorst(buckets, { mixedInstruments = false, mixedMarkets = false } = {}) {
  const eligible = buckets.filter((b) => b.status === 'eligible')
  if (eligible.length < R.CARDS_MIN_ELIGIBLE) {
    return { shown: false, reason: `needs at least ${R.CARDS_MIN_ELIGIBLE} groups with ${R.RANK_MIN_N}+ trades over ${R.RANK_MIN_DAYS}+ trading days (${eligible.length} in this view)`, cards: [] }
  }
  const cards = []
  for (const d of CARD_DEFS) {
    if (d.money && mixedInstruments) { cards.push({ key: d.key, label: d.label, withheld: WITHHELD_DOLLARS }); continue }
    if (d.key === 'points' && mixedMarkets) { cards.push({ key: d.key, label: d.label, withheld: 'points of different markets do not compare' }); continue }
    let pool = eligible.filter((b) => b[d.field] != null)
    if (d.consistency) pool = pool.filter((b) => b.days >= R.CONSISTENCY_MIN_DAYS)
    if (pool.length < R.CARDS_MIN_ELIGIBLE) {
      cards.push({ key: d.key, label: d.label, withheld: d.consistency ? `needs ${R.CARDS_MIN_ELIGIBLE}+ groups traded on ${R.CONSISTENCY_MIN_DAYS}+ days` : 'not enough comparable groups' })
      continue
    }
    const best = pool.reduce((m, b) => (d.dir * b[d.field] > d.dir * m ? b[d.field] : m), d.dir * -Infinity)
    let winners = pool.filter((b) => b[d.field] === best)
    // consistency ties: the smaller worst day wins (registered)
    if (d.consistency && winners.length > 1) {
      const w = Math.max(...winners.map((b) => b.worstDayCents))
      winners = winners.filter((b) => b.worstDayCents === w)
    }
    cards.push({ key: d.key, label: d.label, winners: winners.map((b) => b.label), value: best, tie: winners.length > 1, n: winners.map((b) => b.n), avgCi: winners.map((b) => b.avgCi) })
  }
  return { shown: true, reason: null, cards, eligible: eligible.length, of: buckets.filter((b) => b.n > 0).length }
}

// ---------------------------------------------------------------------------------------------------------------
// Header: universe, coverage and the ONLY place net appears
// ---------------------------------------------------------------------------------------------------------------

// Net for the filtered view: only when the filters select whole trading days of the whole history (a date range at
// most) and every exit trading day in it has a typed fee. A report-level fee total applies only to the unfiltered
// history. Never per bucket, week, weekday or direction.
// `allMs` = every trip in the view (provisional included: fees cover them too; the gross it nets is returned so the
// header shows the same basis). `historyMs` = every trip of the history: with a date range, fees are typed per EXIT
// day while the view selects ENTRY days, so a trade that crosses the edge of the range would pair fees and gross from
// different trades — then net is withheld (financial review 2026-10-17).
// Whole trading days = the view holds EXACTLY every trip of the whole history (all account labels: fees are typed per
// day, not per account) whose entry day is in the range. Any filter that removes a trip — direction, time, contract,
// idea, one of several accounts — makes net unavailable; a filter that removes nothing (e.g. the D1 default instrument
// on a one-instrument history) does not (final review 2026-10-17).
export function netForView(allMs, f, external, accounts, historyMs = allMs) {
  const inDates = (d) => (!f.from || d >= f.from) && (!f.to || d <= f.to)
  const wholeDays = historyMs.filter((m) => inDates(m.entryDay)).length
  if (wholeDays !== allMs.length || (accounts.length > 1 && f.account !== ALL)) return { netCents: null, state: 'filtered', detail: 'net is shown for whole trading days only: fees are typed per day, never split across trades, directions, times, contracts or accounts' }
  const days = [...new Set(allMs.map((m) => m.exitDay))].sort()
  if (!days.length) return { netCents: null, state: 'none', detail: 'no trades' }
  const settledN = allMs.filter((m) => !m.provisional).length
  if (settledN < R.SHOW_MIN_N) return { netCents: null, state: 'low-sample', detail: `values appear at ${R.SHOW_MIN_N} trades` }
  if (f.from || f.to) {
    const inRange = (d) => (!f.from || d >= f.from) && (!f.to || d <= f.to)
    const crossing = historyMs.filter((m) => inRange(m.entryDay) !== inRange(m.exitDay)).length
    if (crossing) return { netCents: null, state: 'edge', detail: `net withheld: ${crossing} trade${crossing === 1 ? '' : 's'} cross${crossing === 1 ? 'es' : ''} the edge of the date range (entered and exited on different trading days), so the daily fees would not match the trades` }
  }
  const gross = sum(allMs.map((m) => m.grossCents))
  const dated = Boolean(f.from || f.to)
  if (!dated && allMs.length === historyMs.length && external.reportFeesCents != null) return { netCents: gross - external.reportFeesCents, grossCents: gross, feesCents: external.reportFeesCents, state: 'report', detail: 'gross − the report fee total you typed' }
  const known = days.filter((d) => external.dayFeesCents[d] != null)
  if (known.length === days.length) {
    const fees = sum(known.map((d) => external.dayFeesCents[d]))
    return { netCents: gross - fees, grossCents: gross, feesCents: fees, state: 'days', detail: 'gross − the daily fees you typed' }
  }
  return { netCents: null, state: known.length ? 'partial' : 'none', detail: known.length ? `net needs fees for every day in the range (${known.length} of ${days.length} supplied)` : 'net unavailable: the CSV has no fees and none were typed for these days' }
}

// ---------------------------------------------------------------------------------------------------------------
// Trade-idea intelligence (confirmed ideas only; uses analytics.js ideaStats output unchanged)
// ---------------------------------------------------------------------------------------------------------------

export function ideaIntelligence(ideaStatsList, measuresByKey) {
  const usable = ideaStatsList.filter((s) => !s.sequenceUnavailable)
  const rows = usable.map((s) => {
    const ms = s.attempts.map((a) => measuresByKey[a.tripKey]).filter(Boolean)
    const g = s.attempts.map((a) => a.grossCents)
    const firstLoss = g.findIndex((x) => x < 0)
    const afterFirstLoss = firstLoss === -1 || firstLoss === g.length - 1 ? null : sum(g.slice(firstLoss + 1))
    const first = ms[0]
    const allStops = s.attemptsWithPlannedStop === s.attemptCount
    return {
      id: s.id,
      direction: s.direction,
      symbol: s.symbol,
      day: s.tradingDay,
      attempts: s.attemptCount,
      firstResultCents: s.firstResultCents,
      laterResultsCents: s.laterResultsCents,
      grossCents: s.grossCents,
      // sum over attempts of each attempt's points per contract (registry: "idea points = Σ attempt points")
      totalPoints: sum(ms.map((m) => m.pointsPerContract)),
      committedMin: ms.length ? (Math.max(...ms.map((m) => m.exitMs)) - Math.min(...ms.map((m) => m.entryMs))) / 60000 : null,
      inTradeMin: sum(ms.map((m) => m.durationMin)),
      entryMin: first ? first.entryMin : null,
      session: first ? (SESSION_WINDOWS.find((w) => first.entryMin >= w.open && first.entryMin <= w.close) || { key: 'outside' }).key : null,
      afterFirstLossCents: afterFirstLoss,
      recoveredAfterInitialLoss: s.firstResultCents < 0 ? s.grossCents >= 0 : null,
      repeatsAddedLoss: s.attemptCount >= 2 && s.firstResultCents < 0 ? sum(s.laterResultsCents) < 0 : null,
      // risk per idea: the EXISTING figure (ideaStats.plannedRiskCents), shown only when every attempt has a stop
      plannedRiskCents: allStops ? s.plannedRiskCents : null,
      riskState: allStops ? 'ok' : 'needs a stop on every attempt',
    }
  })
  // ideas are the units: the registered sample rules apply to the idea count (hidden under 10, building under 20)
  const ideaGroup = (list) => {
    if (list.length < R.SHOW_MIN_N) return { ideas: list.length, status: list.length ? 'hidden' : 'empty' }
    return { ...resultStats(list.map((r) => r.grossCents)), ideas: list.length, status: list.length >= R.RANK_MIN_N ? 'eligible' : 'building', avgAttempts: mean(list.map((r) => r.attempts)), avgPoints: mean(list.map((r) => r.totalPoints)), avgCommittedMin: mean(list.map((r) => r.committedMin)) }
  }
  const single = rows.filter((r) => r.attempts === 1)
  const multi = rows.filter((r) => r.attempts >= 2)
  const lostFirst = rows.filter((r) => r.firstResultCents < 0)
  return {
    rows,
    excluded: ideaStatsList.length - usable.length,
    single: ideaGroup(single),
    multi: ideaGroup(multi),
    lostFirst: lostFirst.length,
    recovered: lostFirst.filter((r) => r.recoveredAfterInitialLoss).length,
    repeatsAddedLoss: rows.filter((r) => r.repeatsAddedLoss === true).length,
    // attempts within one idea are correlated: the ±range on attempt averages clusters by idea
    attemptRanges: ['1', '2', '3+'].map((k) => {
      const hits = usable.flatMap((s) => s.attempts.filter((a) => (k === '3+' ? a.n >= 3 : a.n === Number(k))).map((a) => ({ g: a.grossCents, id: s.id })))
      const ci = hits.length >= R.RANK_MIN_N ? clusteredRange(hits.map((h) => h.g), hits.map((h) => h.id)) : null
      return { key: k, n: hits.length, ideas: new Set(hits.map((h) => h.id)).size, avgCi: ci ? ci.halfWidth : null }
    }),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Habits: the next trade after a win / a loss — entered at or after it closed (SC-015, afterTrade.js; same pairs as
// analytics.js afterResult, tested for parity). overlapping: those entered while another position was open (said apart)
// ---------------------------------------------------------------------------------------------------------------

// trips = EVERY trip of the account(s) (unfiltered, provisional included) so a filter or a provisional trip can never
// create a false "next trade"; inView (optional Set of tripKeys) keeps the pairs whose FIRST trade is in the view.
export function afterResultDetail(trips, inView = null) {
  const after = { loss: [], win: [] }
  for (const { prev, t, gapMin, overlap } of afterPairs(trips)) {
    if (prev.grossCents === 0) continue
    if (inView && !inView.has(prev.tripKey)) continue
    after[prev.grossCents < 0 ? 'loss' : 'win'].push({ prev, t, gapMin, overlap })
  }
  const row = (key, xs) => ({
    key,
    n: xs.length,
    overlapping: xs.filter((x) => x.overlap).length,
    sameDirection: xs.filter((x) => x.t.direction === x.prev.direction).length,
    within2Min: xs.filter((x) => x.gapMin < 2).length,
    within5Min: xs.filter((x) => x.gapMin < 5).length,
    largerSize: xs.filter((x) => x.t.qty > x.prev.qty).length,
    smallerSize: xs.filter((x) => x.t.qty < x.prev.qty).length,
    tripKeys: xs.map((x) => x.t.tripKey),
    within2MinKeys: xs.filter((x) => x.gapMin < 2).map((x) => x.t.tripKey),
  })
  return { loss: row('loss', after.loss), win: row('win', after.win) }
}

// ---------------------------------------------------------------------------------------------------------------
// Progress over time: recent vs the equal-sized window before it. Differences only — never "improved".
// ---------------------------------------------------------------------------------------------------------------

function windowStats(ms, repeatKeys, ptsOk = true) {
  const rs = resultStats(ms.map((m) => m.grossCents))
  const days = new Set(ms.map((m) => m.exitDay))
  return {
    n: ms.length,
    days: days.size,
    from: ms.length ? ms[0].exitDay : null,
    to: ms.length ? ms[ms.length - 1].exitDay : null,
    winRate: rs.winRate,
    avgCents: rs.avgCents,
    totalCents: rs.totalCents,
    avgWinCents: rs.avgWinCents,
    avgLossCents: rs.avgLossCents,
    avgPoints: ptsOk ? mean(ms.map((m) => m.pointsPerContract)) : null, // never across markets (fin review M)
    tradesPerDay: days.size ? ms.length / days.size : null,
    repeatShare: ms.length ? ms.filter((m) => repeatKeys.has(m.tripKey)).length / ms.length : null,
  }
}

// repeatKeys: tripKeys that are attempt #2 or later of a confirmed, sequenced idea
export function progress(settledMs, repeatKeys = new Set()) {
  const byExit = [...settledMs].sort((a, b) => a.exitMs - b.exitMs || cmpStr(a.tripKey, b.tripKey))
  // points compare recent with previous only when every trade in view is one market (a switch from NQ to CL is not a
  // change in points) — the same rule as every other points figure
  const ptsOk = sameFamily(new Set(settledMs.map((m) => m.root)))
  const trades = PROGRESS_TRADE_WINDOWS.map((N) => {
    if (byExit.length < 2 * N) return { kind: 'trades', size: N, available: false, reason: `needs ${2 * N} settled trades (${byExit.length} in this view)` }
    return { kind: 'trades', size: N, available: true, recent: windowStats(byExit.slice(-N), repeatKeys, ptsOk), previous: windowStats(byExit.slice(-2 * N, -N), repeatKeys, ptsOk) }
  })
  const days = [...new Set(byExit.map((m) => m.exitDay))].sort()
  const D = PROGRESS_DAY_WINDOW
  const dayWin = days.length < 2 * D
    ? { kind: 'days', size: D, available: false, reason: `needs ${2 * D} trading days with trades (${days.length} in this view)` }
    : (() => {
      const recentDays = new Set(days.slice(-D)), prevDays = new Set(days.slice(-2 * D, -D))
      const recent = byExit.filter((m) => recentDays.has(m.exitDay)), previous = byExit.filter((m) => prevDays.has(m.exitDay))
      if (recent.length < R.SHOW_MIN_N || previous.length < R.SHOW_MIN_N) return { kind: 'days', size: D, available: false, reason: `each period needs ${R.SHOW_MIN_N} trades (${recent.length} and ${previous.length})` }
      return { kind: 'days', size: D, available: true, recent: windowStats(recent, repeatKeys, ptsOk), previous: windowStats(previous, repeatKeys, ptsOk) }
    })()
  return [...trades, dayWin]
}

// Account progression inside ONE history: cumulative closed-trade gross per account label by exit trading day.
// Every trip (provisional included: its gross is exact) — the same money as Daily review. Never across histories.
export function accountProgression(allMs) {
  const accounts = [...new Set(allMs.map((m) => m.account))].sort()
  return accounts.map((account) => {
    const byDay = new Map()
    for (const m of allMs) if (m.account === account) byDay.set(m.exitDay, (byDay.get(m.exitDay) || 0) + m.grossCents)
    let cum = 0, peak = 0, dd = 0
    const points = [...byDay.entries()].sort(([a], [b]) => cmpStr(a, b)).map(([day, gross]) => {
      cum += gross; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum)
      return { day, grossCents: gross, cumCents: cum }
    })
    return { account, days: points.length, points, closeCents: cum, largestDropCents: dd }
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Weekly review (factual; every observation names its trades)
// ---------------------------------------------------------------------------------------------------------------

// Monday (YYYY-MM-DD) of the week holding a trading day
export function weekOf(day) {
  const w = weekdayOf(day)
  return new Date(dayUtc(day) - ((w + 6) % 7) * DAY_MS).toISOString().slice(0, 10)
}

export function weeksOf(ms) { return [...new Set(ms.map((m) => weekOf(m.exitDay)))].sort() }

const fmtUsd = (c) => (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toFixed(2)

// settledMs = settled trips in the view; allMs = every trip in the view; historyTrips = every trip of the selected
// account(s), unfiltered (for "next trade" pairs). Net is NOT shown per week: the accepted design keeps net at header
// level only.
export function weeklyReview(settledMs, allMs, ideaRows, external, week, coverageDays = null, historyTrips = null) {
  const inWeek = settledMs.filter((m) => weekOf(m.exitDay) === week).sort((a, b) => a.entryMs - b.entryMs)
  const allInWeek = allMs.filter((m) => weekOf(m.exitDay) === week)
  const days = [...new Set(allInWeek.map((m) => m.exitDay))].sort()
  const gross = sum(allInWeek.map((m) => m.grossCents))
  const rs = resultStats(inWeek.map((m) => m.grossCents))
  const dir = (d) => { const xs = inWeek.filter((m) => m.direction === d); return { n: xs.length, ...resultStats(xs.map((m) => m.grossCents)) } }
  const hours = new Map()
  for (const m of inWeek) { const h = Math.floor(m.entryMin / 60); hours.set(h, (hours.get(h) || 0) + 1) }
  const byGross = [...inWeek].sort((a, b) => b.grossCents - a.grossCents || cmpStr(a.tripKey, b.tripKey))
  const winners = byGross.filter((m) => m.grossCents > 0).slice(0, 3)
  const losers = [...byGross].reverse().filter((m) => m.grossCents < 0).slice(0, 3)
  const weekIdeas = ideaRows.filter((r) => weekOf(r.day) === week)
  const multi = weekIdeas.filter((r) => r.attempts >= 2).sort((a, b) => b.attempts - a.attempts || a.grossCents - b.grossCents || cmpStr(a.id, b.id))

  // baseline: up to WEEKLY_BASELINE_WEEKS earlier weeks that have trades (per-trade and per-day rates only)
  const earlier = weeksOf(settledMs).filter((w) => w < week).slice(-WEEKLY_BASELINE_WEEKS)
  const base = earlier.length ? (() => {
    const ms = settledMs.filter((m) => earlier.includes(weekOf(m.exitDay)))
    const b = resultStats(ms.map((m) => m.grossCents))
    const bd = new Set(ms.map((m) => m.exitDay)).size
    if (ms.length < R.SHOW_MIN_N || inWeek.length < R.SHOW_MIN_N) return { weeks: earlier.length, n: ms.length, tooFew: true }
    return { weeks: earlier.length, n: ms.length, winRate: b.winRate, avgCents: b.avgCents, tradesPerDay: bd ? ms.length / bd : null }
  })() : null

  // three questions, each built from a fact with its trades named. Fixed templates, no inference about intent.
  const questions = []
  const et = (m) => hhmm(m.entryMin)
  if (losers[0]) {
    const m = losers[0]
    questions.push({ text: `Your largest loss this week was a ${m.direction} ${m.symbol} trade entered at ${et(m)} ET (${fmtUsd(m.grossCents)}). What did you see before entering, and where was your planned stop?`, tripKeys: [m.tripKey] })
  }
  if (multi[0]) {
    const r = multi[0]
    questions.push({ text: `Idea ${r.id} (${r.direction} ${r.symbol}, ${r.day}) took ${r.attempts} attempts for ${fmtUsd(r.grossCents)} gross. What changed between the first and the last attempt?`, ideaId: r.id, tripKeys: [] })
  }
  const detail = afterResultDetail(historyTrips || allMs.map((m) => m.trip), new Set(inWeek.map((m) => m.tripKey)))
  if (detail.loss.within2Min) {
    questions.push({ text: `${detail.loss.within2Min} time${detail.loss.within2Min === 1 ? '' : 's'} this week you entered again within 2 minutes of a losing trade. Were those re-entries part of your plan?`, tripKeys: detail.loss.within2MinKeys })
  }
  if (questions.length < 3 && hours.size) {
    const [h, n] = [...hours.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
    questions.push({ text: `${n} of ${inWeek.length} trades this week were entered between ${hhmm(h * 60)} and ${hhmm(h * 60 + 60)} ET. Is that the time you planned to trade?`, tripKeys: inWeek.filter((m) => Math.floor(m.entryMin / 60) === h).map((m) => m.tripKey) })
  }
  if (questions.length < 3 && winners[0]) {
    const m = winners[0]
    questions.push({ text: `Your largest winner was a ${m.direction} ${m.symbol} trade entered at ${et(m)} ET (${fmtUsd(m.grossCents)}). What made you take it, and would you take it again the same way?`, tripKeys: [m.tripKey] })
  }

  const cov = coverageDays ? coverageDays.filter((d) => weekOf(d.day) === week) : null
  return {
    week,
    trades: inWeek.length,
    provisional: allInWeek.length - inWeek.length,
    days: days.length,
    grossCents: gross, // every trade of the week, provisional included (exact gross); counts below are settled only
    ...rs,
    long: dir('long'),
    short: dir('short'),
    hours: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([h, n]) => ({ label: `${hhmm(h * 60)}–${hhmm(h * 60 + 60)}`, n })),
    winners: winners.map((m) => ({ tripKey: m.tripKey, grossCents: m.grossCents, direction: m.direction, symbol: m.symbol, entryMin: m.entryMin, day: m.exitDay })),
    losers: losers.map((m) => ({ tripKey: m.tripKey, grossCents: m.grossCents, direction: m.direction, symbol: m.symbol, entryMin: m.entryMin, day: m.exitDay })),
    ideas: weekIdeas.length,
    multiAttemptIdeas: multi.map((r) => ({ id: r.id, attempts: r.attempts, grossCents: r.grossCents, firstResultCents: r.firstResultCents })),
    afterLoss: detail.loss,
    baseline: base,
    coverage: cov ? { traded: cov.filter((d) => d.status === 'traded').length, noTrades: cov.filter((d) => d.status === 'no-trades').length, notCovered: cov.filter((d) => d.status === 'not-covered').length } : null,
    questions: questions.slice(0, 3),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sample readiness (small-sample states): COUNTS ONLY — how far the view is from each registered rule. No money,
// no rate, no average: nothing here can show a value the rules hide. The thresholds are PERF_RULES / PROGRESS_*.
// ---------------------------------------------------------------------------------------------------------------

// settled = the settled trips in the view; scopeSettledN = settled trips of the selected account(s), unfiltered.
export function sampleReadiness(settled, scopeSettledN = settled.length) {
  const days = new Set(settled.map((m) => m.entryDay)).size
  // the hour group nearest to being rankable: most trades, then most days (counts and day counts only)
  const byHour = new Map()
  for (const m of settled) {
    const h = Math.floor(m.entryMin / 60) * 60
    const g = byHour.get(h) || { startMin: h, n: 0, days: new Set() }
    g.n++; g.days.add(m.entryDay); byHour.set(h, g)
  }
  const hours = [...byHour.values()].map((g) => ({ label: `${hhmm(g.startMin)}–${hhmm(g.startMin + 60)} ET`, startMin: g.startMin, n: g.n, days: g.days.size }))
  const rankable = hours.filter((g) => g.n >= R.RANK_MIN_N && g.days >= R.RANK_MIN_DAYS).length
  const closest = [...hours].sort((a, b) => b.n - a.n || b.days - a.days || a.startMin - b.startMin)[0] || null
  const exitDays = new Set(settled.map((m) => m.exitDay)).size
  return {
    trades: settled.length,
    days,
    scopeTrades: scopeSettledN,
    values: { need: R.SHOW_MIN_N, have: settled.length, met: settled.length >= R.SHOW_MIN_N },
    ranking: { needTrades: R.RANK_MIN_N, needDays: R.RANK_MIN_DAYS, needGroups: R.CARDS_MIN_ELIGIBLE, rankableHours: rankable, met: rankable >= R.CARDS_MIN_ELIGIBLE, closest },
    consistency: { needDays: R.CONSISTENCY_MIN_DAYS, have: days },
    range: { needDays: R.CI_MIN_CLUSTERS, have: days },
    stops: { need: R.R_MIN_STOPS, have: settled.filter((m) => m.r != null).length },
    progress: { needTrades: 2 * PROGRESS_TRADE_WINDOWS[0], needDays: 2 * PROGRESS_DAY_WINDOW, haveTrades: settled.length, haveDays: exitDays },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// One entry point for the Performance view
// ---------------------------------------------------------------------------------------------------------------

// lab = deriveLab(state) output; state = the Lab state (decisions, external); coverage = dateCoverage(...) rows.
// -> { withheld } while reconciliation fails (no partial figures), else every view of the filtered settled trips.
export function performanceView(lab, state, filters = DEFAULT_FILTERS, coverage = null) {
  if (!lab.recon.ok || !lab.analytics) return { withheld: true, reason: 'Performance is withheld until Reconciliation passes (see Overview).' }
  const f = { ...DEFAULT_FILTERS, ...filters }
  if (f.root === CHOOSE) {
    // tied or unknown dominant instrument: no figure until the trader chooses ES, MES or Both
    return { withheld: false, needsInstrument: true, filters: f, options: filterOptions(lab.trips), counts: dominantRoot(lab.trips, f.account).counts }
  }
  const ideaOf = ideaIndex(state.decisions)
  const all = lab.trips.map((t) => tripMeasures(t, state.decisions.tripNotes, ideaOf))
  const options = filterOptions(lab.trips)
  const inView = all.filter((m) => passes(m, f))
  const settled = inView.filter((m) => !m.provisional)
  const measuresByKey = Object.fromEntries(all.map((m) => [m.tripKey, m]))
  const roots = new Set(settled.map((m) => m.root))
  const mixed = roots.size > 1
  const mixedMarkets = !sameFamily(roots)
  const covDays = coverage && f.account !== ALL ? (coverage.find((c) => c.account === f.account) || { days: [] }).days
    : coverage && coverage.length === 1 ? coverage[0].days : null
  const ideaRowsAll = ideaIntelligence(lab.analytics.ideas, measuresByKey)
  const inViewKeys = new Set(inView.map((m) => m.tripKey))
  // an idea is in the view when its first attempt is (ideas are never split by a filter)
  const ideaStatsInView = lab.analytics.ideas.filter((s) => s.attempts.length && inViewKeys.has(s.attempts[0].tripKey))
  const ideas = ideaIntelligence(ideaStatsInView, measuresByKey)
  const repeatKeys = new Set(lab.analytics.ideas.filter((s) => !s.sequenceUnavailable).flatMap((s) => s.attempts.filter((a) => a.n >= 2).map((a) => a.tripKey)))
  const scopeTrips = (f.account === ALL ? all : all.filter((m) => m.account === f.account)).map((m) => m.trip)
  const hourly = clockBuckets(settled, 60)
  const sessions = sessionBuckets(settled)
  const weeks = weeksOf(settled)
  // early sample: the selected account(s) — unfiltered — have fewer settled trades than values need. Then the view
  // lists the trades themselves (each one's own recorded facts, never a sum, rate or average of them). A filter that
  // narrows a LARGER history below the threshold does not list trades: a hidden group stays hidden.
  const scopeSettledN = (f.account === ALL ? all : all.filter((m) => m.account === f.account)).filter((m) => !m.provisional).length
  const early = scopeSettledN < R.SHOW_MIN_N
  return {
    withheld: false,
    filters: f,
    options,
    sample: sampleReadiness(settled, scopeSettledN),
    early,
    earlyTrades: early ? [...settled].sort((a, b) => a.entryMs - b.entryMs || cmpStr(a.tripKey, b.tripKey)) : null,
    header: {
      trades: settled.length,
      provisionalExcluded: inView.length - settled.length,
      days: new Set(settled.map((m) => m.entryDay)).size,
      firstDay: settled.length ? settled.reduce((a, m) => (m.entryDay < a ? m.entryDay : a), settled[0].entryDay) : null,
      lastDay: settled.length ? settled.reduce((a, m) => (m.entryDay > a ? m.entryDay : a), settled[0].entryDay) : null,
      mixedInstruments: mixed,
      mixedMarkets,
      roots: [...roots].sort(),
      accounts: [...new Set(settled.map((m) => m.account))].sort(),
      grossInView: sum(inView.map((m) => m.grossCents)), // the basis net is computed on (provisional included)
      net: netForView(inView, f, state.external, options.accounts, all),
      exitDays: [...new Set(inView.map((m) => m.exitDay))].sort(),
      overall: groupStats(settled),
    },
    time: {
      hourly,
      halfHour: clockBuckets(settled, 30), // detail table: never ranked (registered)
      sessions,
      hourlyCards: bestWorst(hourly, { mixedInstruments: mixed, mixedMarkets }),
      sessionCards: bestWorst(sessions, { mixedInstruments: mixed, mixedMarkets }),
    },
    weekday: weekdayBuckets(settled, covDays),
    direction: directionBuckets(settled),
    timeByDirection: timeByDirection(settled, 60),
    duration: durationBuckets(settled),
    points: pointsDistribution(settled),
    ideas,
    ideasAll: ideaRowsAll,
    afterResult: afterResultDetail(scopeTrips, new Set(inView.map((m) => m.tripKey))),
    progress: progress(settled, repeatKeys),
    // progression is the account's whole running total: never narrowed by direction / time / contract filters
    progression: accountProgression(f.account === ALL ? all : all.filter((m) => m.account === f.account)),
    weeks,
    weekly: (week) => weeklyReview(settled, inView, ideas.rows, state.external, week, covDays, scopeTrips),
  }
}

export { indexTrips }
