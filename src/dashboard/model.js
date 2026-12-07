// Fees and net come ONLY from the fee selector (review/feeView.js, contract FEE-1); nothing here computes a fee or a net.
// V2.0 Dashboard model — ONE account label of the execution snapshot (review/executionSnapshot.js, the object Insights ›
// Execution and Patterns read), cut to a trade-date range. Nothing here is a new engine: gross is the snapshot's own
// per-day gross; win/loss figures are `resultStats` (frozen, review/analytics.js) over COUNTED round trips (the Execution
// rule `isCounted`); the cumulative curve and its largest drop are `realizedPath` (frozen) over the day rows; the
// per-session peak / close / giveback are the snapshot's day figures; the group guards are PERF_RULES. Pure, no React.
import { resultStats, realizedPath } from '../review/analytics.js'
import { PERF_RULES } from '../review/perfConfig.js'
import { isCounted } from '../review/executionSnapshot.js'
import { cutFeeView, feeLabels } from '../review/feeView.js'
import { etEntryMinutes } from '../review/performanceAnalytics.js' // the cached, tested equal of time.js etMinutesOfMs
import { rangeBounds, inRange } from './range.js'

export const DASHBOARD_VERSION = 'DASH-1'

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const pad = (n) => String(n).padStart(2, '0')
const byDay = (a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)

// n < SHOW_MIN_N: the count and the threshold only (no values); n < RANK_MIN_N: values, marked building; else ok
export const groupStatus = (n) => (n < PERF_RULES.SHOW_MIN_N ? 'hidden' : n < PERF_RULES.RANK_MIN_N ? 'building' : 'ok')

const group = (key, label, trips) => ({
  key, label, n: trips.length, status: groupStatus(trips.length),
  stats: trips.length >= PERF_RULES.SHOW_MIN_N ? resultStats(trips.map((t) => t.grossCents)) : null,
  tripKeys: trips.map((t) => t.tripKey),
})

// equal-width dollar bins: a "nice" step sized from the middle 90% of the results (so one outlier cannot squash the shape
// into two bars), never narrower than $25, never more than MAX_BINS; the tails keep the same width, nothing is lumped
const STEPS = [2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000]
const MAX_BINS = 40
export function distributionOf(counted) {
  if (!counted.length) return { n: 0, stepCents: null, bins: [] }
  const gs = counted.map((t) => t.grossCents)
  const min = Math.min(...gs), max = Math.max(...gs)
  const sorted = [...gs].sort((a, b) => a - b)
  const mid = sorted[Math.floor((sorted.length - 1) * 0.95)] - sorted[Math.ceil((sorted.length - 1) * 0.05)]
  const raw = Math.max(mid / 10, (max - min) / MAX_BINS)
  const step = STEPS.find((s) => s >= raw) || Math.ceil(raw / 1000000) * 1000000
  const first = Math.floor(min / step) * step
  const last = Math.floor(max / step) * step + step
  const bins = []
  for (let from = first; from < last; from += step) bins.push({ fromCents: from, toCents: from + step, n: 0, flat: 0, tripKeys: [], label: binLabel(from, from + step) })
  for (const t of counted) {
    const i = Math.min(bins.length - 1, Math.floor((t.grossCents - first) / step))
    bins[i].n++; bins[i].tripKeys.push(t.tripKey)
    if (t.grossCents === 0) bins[i].flat++ // a flat trip is neither a win nor a loss: the chart draws it apart
  }
  return { n: counted.length, stepCents: step, bins }
}
const dollars = (c) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const binLabel = (from, to) => `${dollars(from)} to under ${dollars(to)}`

// longest winning / losing runs over COUNTED trips in exit order within one trading day (a not-counted trip breaks a run:
// the Execution rule, executionSnapshot.js streakRuns) — with the trips of the longest run of each kind
export function runsOf(trips) {
  const best = { win: { length: 0, day: null, tripKeys: [] }, loss: { length: 0, day: null, tripKeys: [] } }
  let day = null, w = [], l = []
  const take = (kind, run) => { if (run.length > best[kind].length) best[kind] = { length: run.length, day, tripKeys: run.map((t) => t.tripKey) } }
  for (const t of trips) {
    if (t.day !== day) { day = t.day; w = []; l = [] }
    if (!isCounted(t.status)) { w = []; l = []; continue }
    if (t.grossCents > 0) { w = [...w, t]; l = []; take('win', w) } else if (t.grossCents < 0) { l = [...l, t]; w = []; take('loss', l) } else { w = []; l = [] }
  }
  return best
}

const UNKNOWN_DAY = Object.freeze({ provenance: 'unknown', feesCents: null, netCents: null })
const dayFeeOf = (d) => (!d ? UNKNOWN_DAY : { provenance: d.provenance, feesCents: d.feesCents, netCents: d.provenance === 'estimated' ? d.estimatedNetCents : d.actualNetCents })
const EMPTY_COVERAGE = Object.freeze({ days: 0, actualDays: 0, estimatedDays: 0, unknownDays: 0, actualFeesCents: 0, estimatedFeesCents: 0 })
const unknownNet = (coverage = EMPTY_COVERAGE, limitations = []) => ({ state: 'unknown', labels: feeLabels('unknown'), typedOnly: false, cents: null, feesCents: null, basis: null, coverage, rates: [], limitations })

// The fee state of this range: FEE-1's cut, as given. `money` follows the same ledger, so the Dashboard and Insights › Execution
// agree for the whole label. No ledger (never from a real snapshot): unknown.
function netOf(block, bounds) {
  const view = block.feeLedger ? cutFeeView(block.feeLedger, bounds) : null
  const byDay = new Map((view ? view.days : []).map((d) => [d.day, d]))
  const dayFee = (day) => dayFeeOf(byDay.get(day))
  if (!view) return { ...unknownNet(), dayFee }
  const basis = view.state !== 'actual' ? null : view.typedOnly ? 'day-fees' : view.coverage.typedFeesCents ? 'supplied' : 'broker-summary'
  return { state: view.state, labels: view.labels, typedOnly: view.typedOnly, cents: view.state === 'actual' ? view.actualNetCents : view.estimatedNetCents, feesCents: view.feesCents, basis, coverage: view.coverage, rates: view.rates, limitations: view.limitations, dayFee }
}

export function emptyModel(account = null, bounds = { from: null, to: null }) {
  return {
    version: DASHBOARD_VERSION, account, bounds, empty: true, days: [], trips: [], counted: [],
    kpis: { grossCents: null, net: unknownNet(), stats: null, roundTrips: { n: 0, counted: 0, notProven: 0 }, tradingDays: 0, drawdown: null, dayDrop: { cents: null, unknownDays: 0 } },
    curve: { points: [], highCents: 0, lowCents: 0, drawdownCents: 0 },
    hours: [], direction: [], distribution: { n: 0, stepCents: null, bins: [] }, giveback: { rows: [], unknownDays: 0 },
    activity: { days: [], runs: runsOf([]) },
  }
}

// block: one account of the snapshot (`snap.accounts[i]`); range: { preset, from, to }; tradeDate: today's trade date
export function dashboardModel(block, range, { tradeDate }) {
  if (!block || !Array.isArray(block.days) || !Array.isArray(block.list)) return emptyModel(block ? block.account : null)
  const bounds = rangeBounds(range, { tradeDate, firstDay: block.coverage && block.coverage.firstDay, lastDay: block.coverage && block.coverage.lastDay })
  const days = block.days.filter((d) => inRange(d.day, bounds)).map((d) => ({ ...d })).sort(byDay)
  const trips = block.list.filter((t) => inRange(t.day, bounds)) // exit order, as the snapshot keeps it
  if (!days.length && !trips.length) return emptyModel(block.account, bounds)
  const counted = trips.filter((t) => isCounted(t.status))

  const grossCents = sum(days.map((d) => d.grossCents))
  const net = netOf(block, bounds)
  for (const d of days) d.fee = net.dayFee(d.day)

  // cumulative gross by trading day (closed trades, before fees), from 0; the largest drop from a running peak
  const path = realizedPath(days.map((d, i) => ({ exitMs: i, grossCents: d.grossCents, tripKey: d.day })))
  const points = path.points.map((p, i) => ({ day: days[i].day, cumCents: p.cumCents, grossCents: days[i].grossCents }))
  let drawdown = null
  if (path.drawdownCents > 0) {
    let peak = 0, peakDay = null, best = 0, from = null, to = null
    for (const p of points) {
      if (p.cumCents > peak) { peak = p.cumCents; peakDay = p.day }
      if (peak - p.cumCents > best) { best = peak - p.cumCents; from = peakDay; to = p.day }
    }
    drawdown = { cents: best, peakDay: from, lowDay: to } // peakDay null: measured from $0 at the start of the range
  }
  // Execution's other measure, for the same days: the worst fall inside one day; a day without a known path is counted, not 0
  const knownPaths = days.filter((d) => !d.pathUnavailable && d.drawdownCents != null)
  const dayDrop = { cents: knownPaths.length ? Math.max(...knownPaths.map((d) => d.drawdownCents)) : null, unknownDays: days.length - knownPaths.length }

  const hourMap = new Map()
  for (const t of counted) { const h = pad(Math.floor(etEntryMinutes(t.entryMs) / 60)); if (!hourMap.has(h)) hourMap.set(h, []); hourMap.get(h).push(t) }
  const hours = [...hourMap.keys()].sort().map((h) => group(h, `${h}:00–${h}:59 ET`, hourMap.get(h)))
  const direction = ['long', 'short'].map((d) => group(d, d === 'long' ? 'Long' : 'Short', counted.filter((t) => t.direction === d)))

  const giveback = {
    rows: days.filter((d) => !d.pathUnavailable && d.highCents > 0).map((d) => ({ day: d.day, peakCents: d.highCents, closeCents: d.closeCents, givebackCents: d.givebackCents ?? d.highCents - d.closeCents, tradesAfterPeak: d.tradesAfterPeak })),
    unknownDays: days.filter((d) => d.pathUnavailable).length,
  }
  const activity = {
    days: days.map((d) => ({ day: d.day, trips: d.trips, wins: d.wins, losses: d.losses, scratches: d.scratches, notCounted: d.notCounted })),
    runs: runsOf(trips),
  }
  return {
    version: DASHBOARD_VERSION, account: block.account, bounds, empty: false, days, trips, counted,
    kpis: {
      grossCents, net: (({ dayFee: _d, ...n }) => n)(net), stats: resultStats(counted.map((t) => t.grossCents)),
      roundTrips: { n: trips.length, counted: counted.length, notProven: trips.length - counted.length },
      tradingDays: days.length, drawdown, dayDrop,
    },
    curve: { points, highCents: path.highCents, lowCents: path.lowCents, drawdownCents: path.drawdownCents },
    hours, direction, distribution: distributionOf(counted), giveback, activity,
  }
}
