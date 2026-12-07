// Trade Review Lab — EXECUTION METRICS from 1-minute candles (S8 track 4). DRAFT, UNREGISTERED, ISOLATED.
//
// Implements docs/cockpit2/EXECUTION_INTELLIGENCE_METRICS.md §2 (definitions) exactly as written there; the test plan
// of §4 is src/review/execMetrics.test.js. PURE: no React, no network, no storage, no clock. Nothing in the app
// imports this module (a static test enforces it): it is not shown anywhere and feeds no analytics. Every figure is
// DESCRIPTIVE — it describes past prices and past fills, predicts nothing, and can never reach goNoGo, gates, sizing or
// src/engine/config.js.
//
// Owner decisions O1–O8 are NOT made, so this draft:
//   - computes BOTH excursion variants (A per-unit contract-weighted, B position path) as separate outputs (O1);
//   - returns every excursion as a { certain, bound } bracket (integer ticks per unit, plus points), never a midpoint
//     (O2); an `incomplete` trip carries the certain lower bound only, bound = null (O4);
//   - keeps the horizons and W_PRE here, NOT in config.js, marked for registration (O3);
//   - marks the hindsight metrics (holding-range locations, capture share, post-exit continuation) hindsight: true and
//     leaves them out of the aggregate (O5);
//   - judges fills near a minute boundary with the chart's accepted ±2 s rule by default, or strictly by option (O6);
//   - computes provisional trips per trade with their flag and excludes them from the aggregate, counted (O7);
//   - changes nothing in candles.js / candlePack.js / analytics (O8).
//
// Inputs: a reconstructed round trip (reconstruct.js), the candle series of a pack (candles.js CandleSeries shape) and
// options. Units: prices are converted ONCE to integer ticks of 0.25 (the trip must carry tick 0.25, else
// tick-mismatch); points = ticks × 0.25; money only for the path variant, from the trip's own tick value.

import { validateSeries, contractMismatch, windowBars, fillContradictions, TICK } from './candles.js'
import { seriesForTrip } from './candlePack.js'
import { PERF_RULES } from './perfConfig.js'
import { clusteredRange, pointValueCents } from './performanceAnalytics.js'

export const EXEC_METRICS_VERSION = 'EXEC-METRICS-0 (draft, unregistered)'
// Pre-entry window: the W_PRE one-minute slots that CLOSED at or before the entry fill (the entry minute excluded).
export const W_PRE_DEFAULT = 15 // REGISTER before any real outcome is viewed (O3)
// Post-exit horizons in minutes after the exit minute.
export const CONTINUATION_HORIZONS = Object.freeze([5, 15, 30]) // REGISTER before any real outcome is viewed (O3)

export const SYNTHETIC_LABEL = 'SYNTHETIC — not market data'
export const FILL_CONTRADICTION_TEXT = 'fills do not match these candles — check the report time zone and contract'
export const DESCRIPTIVE_TEXT = 'describes past prices, not a forecast'
export const AFTER_EXIT_TEXT = 'after you were flat: this information did not exist when you exited'
export const CAPTURE_TEXT = 'share of the largest open gain that was realized'

// §2.1, evaluated in this order; the first failure wins. `not-covered` here is the trip's own entry→exit coverage; a
// metric whose own window (pre-entry / post-exit) is not covered is unavailable on its own with reason 'not-covered'.
export const STATES = Object.freeze(['no-candles', 'invalid-series', 'wrong-contract', 'wrong-interval', 'not-entitled', 'tick-mismatch', 'not-covered', 'fill-contradiction', 'incomplete', 'complete'])
// O6 (open): how a fill stamped within 2 s of a minute boundary is judged.
//   'chart-2s'  the accepted chart rule (candles.js fillContradictions): judged against the two neighbouring bars together
//   'strict'    own minute's bar only
export const FILL_TOLERANCES = Object.freeze(['chart-2s', 'strict'])

const MIN = 60000
const floorMin = (ms) => Math.floor(ms / MIN) * MIN
const toTicks = (p) => Math.round(p / TICK)
const pts = (ticks) => (ticks == null ? null : ticks * TICK)
const dirOf = (trip) => (trip.direction === 'long' ? 1 : -1)
const sideOf = (side) => (side === 'buy' ? 1 : -1)

// A bracket: true value ∈ [certain, bound]. `bound` is null when data is missing (certain = lower bound only).
const bracket = (certain, bound) => ({
  certain, bound,
  certainPoints: pts(certain), boundPoints: pts(bound),
  uncertain: bound == null || bound !== certain,
})

// ranges a series says it delivered (explicit coverage, else first bar → last bar + 1 interval; seriesForTrip's rule)
function coverageOf(s) {
  if (s.coverage && s.coverage.length) return s.coverage
  return s.bars.length ? [{ from: s.bars[0].t, to: s.bars[s.bars.length - 1].t + s.interval * MIN }] : []
}
const covered = (s, from, to) => coverageOf(s).some((c) => c.from <= from && to <= c.to)

// ---------------------------------------------------------------------------------------------------------------
// Series selection and the availability state machine (§2.1)
// ---------------------------------------------------------------------------------------------------------------

const unavailable = (state, text, extra = {}) => ({ state, text, ...extra })

function selectSeries(seriesList, trip, opts) {
  const list = seriesList == null ? [] : Array.isArray(seriesList) ? seriesList : [seriesList]
  if (!list.length) return unavailable('no-candles', 'no candles loaded')
  // a pack is refused whole when any series fails validation (parseCandlePack does the same)
  for (const s of list) {
    const v = validateSeries(s)
    if (!v.ok) return unavailable('invalid-series', `invalid candle series: ${v.errors[0]}`)
  }
  const same = list.filter((s) => !contractMismatch(s, trip))
  if (!same.length) return unavailable('wrong-contract', contractMismatch(list[0], trip))
  // 1-minute bars only; a 5-minute or aggregated series is never used (a pack holding both uses the 1-minute one)
  const oneMin = same.filter((s) => s.interval === 1 && s.aggregatedFrom === undefined)
  if (!oneMin.length) return unavailable('wrong-interval', `the ${trip.symbol} candles are ${[...new Set(same.map((s) => s.interval))].join('/')}-minute bars; 1-minute bars are needed`)
  const entitled = oneMin.filter((s) => s.entitlement === 'licensed-local' || (opts.allowSynthetic === true && s.entitlement === 'synthetic'))
  if (!entitled.length) return unavailable('not-entitled', `entitlement ${[...new Set(oneMin.map((s) => s.entitlement))].join('/')} is not licensed-local${oneMin.some((s) => s.entitlement === 'synthetic') ? ' (synthetic data only in tests / dev preview)' : ''}`)
  if (trip.tick !== TICK || !(trip.tickValueCents > 0)) return unavailable('tick-mismatch', `the trade's tick ${trip.tick} is not the candles' ${TICK}`)
  const hit = seriesForTrip(entitled, trip)
  if (!hit.series) return unavailable('not-covered', hit.reason)
  return { series: hit.series }
}

function contradictionsOf(series, trip, barAt, tolerance) {
  const out = []
  if (tolerance === 'strict') {
    for (const l of trip.legs) {
      const b = barAt.get(floorMin(l.ms))
      if (b && (l.price > b.h || l.price < b.l)) out.push({ id: l.id, ms: l.ms, price: l.price, bar: { t: b.t, h: b.h, l: b.l } })
    }
  } else out.push(...fillContradictions(series, trip))
  // an own fill is a trade: a minute with no bar (no-trades, closed or missing) cannot hold it
  for (const l of trip.legs) if (!barAt.has(floorMin(l.ms))) out.push({ id: l.id, ms: l.ms, price: l.price, bar: null, reason: 'no candle in the fill’s minute' })
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// Contract units (variant A): the CSV's own FIFO lots — Tradovate's accounting pairing, labelled as such
// ---------------------------------------------------------------------------------------------------------------

const lotUidOf = (lot) => `${lot.accountLabel}::${lot.lotKey}`

// -> { units: [{ qty, entryTicks, exitTicks, inMs, outMs }], source } | { error }
function unitsOf(trip, lots) {
  const long = trip.direction === 'long'
  let units
  let source
  if (Array.isArray(lots)) {
    const mine = new Set(trip.lotUids || [])
    units = lots.filter((l) => mine.has(lotUidOf(l))).map((l) => ({
      qty: l.qty,
      entryTicks: toTicks(long ? l.buyPrice : l.sellPrice), exitTicks: toTicks(long ? l.sellPrice : l.buyPrice),
      inMs: long ? l.buyMs : l.sellMs, outMs: long ? l.sellMs : l.buyMs,
    }))
    source = 'csv-lots'
  } else {
    // no lots supplied: the same FIFO pairing rebuilt from the trip's own legs (equal to the CSV's FIFO lots; tested)
    units = []
    const open = []
    for (const l of trip.legs) {
      const opening = (l.side === 'buy') === long
      if (opening) { open.push({ ticks: toTicks(l.price), ms: l.ms, left: l.qty }); continue }
      let q = l.qty
      while (q > 0 && open.length) {
        const o = open[0]
        const take = Math.min(q, o.left)
        units.push({ qty: take, entryTicks: o.ticks, exitTicks: toTicks(l.price), inMs: o.ms, outMs: l.ms })
        o.left -= take; q -= take
        if (!o.left) open.shift()
      }
    }
    source = 'fifo-from-legs'
  }
  units.sort((a, b) => a.inMs - b.inMs || a.outMs - b.outMs)
  const q = units.reduce((a, u) => a + u.qty, 0)
  if (q !== trip.qty) return { error: `the lot rows of this trade hold ${q} contracts, the trade opened ${trip.qty}` }
  return { units, source }
}

// ---------------------------------------------------------------------------------------------------------------
// Bar-resolution rule (§2.2): certain = own fill prices ∪ FULL bars; bound = certain ∪ every PARTIAL bar touching.
// Interval [a, b] (whole-second fill instants, both ends included). A bar [t, t+60 s) is full when a ≤ t and
// t + 60 s ≤ b; it touches when t ≤ b and t + 60 s > a.
// ---------------------------------------------------------------------------------------------------------------

function priceExtremes(a, b, legs, barAt, withBound) {
  let cHi = -Infinity, cLo = Infinity
  for (const l of legs) if (l.ms >= a && l.ms <= b) { const p = toTicks(l.price); cHi = Math.max(cHi, p); cLo = Math.min(cLo, p) }
  let bHi = cHi, bLo = cLo
  for (let t = floorMin(a); t <= b; t += MIN) {
    const bar = barAt.get(t)
    if (!bar) continue
    const h = toTicks(bar.h), lo = toTicks(bar.l)
    if (a <= t && t + MIN <= b) { cHi = Math.max(cHi, h); cLo = Math.min(cLo, lo) }
    bHi = Math.max(bHi, h); bLo = Math.min(bLo, lo)
  }
  bHi = Math.max(bHi, cHi); bLo = Math.min(bLo, cLo)
  return { cHi, cLo, bHi: withBound ? bHi : null, bLo: withBound ? bLo : null }
}

// MAE_i = max(0, max −d·(p − e)), MFE_i = max(0, max d·(p − e)) over the unit's interval, in ticks
function unitExcursion(d, u, legs, barAt, withBound) {
  const x = priceExtremes(u.inMs, u.outMs, legs, barAt, withBound)
  const adverse = (hi, lo) => Math.max(0, d > 0 ? u.entryTicks - lo : hi - u.entryTicks)
  const favour = (hi, lo) => Math.max(0, d > 0 ? hi - u.entryTicks : u.entryTicks - lo)
  return {
    mae: bracket(adverse(x.cHi, x.cLo), withBound ? adverse(x.bHi, x.bLo) : null),
    mfe: bracket(favour(x.cHi, x.cLo), withBound ? favour(x.bHi, x.bLo) : null),
  }
}

const weighted = (units, pick) => {
  const q = units.reduce((a, u) => a + u.qty, 0)
  const c = units.reduce((a, u) => a + u.qty * pick(u).certain, 0) / q
  const anyNull = units.some((u) => pick(u).bound == null)
  const b = anyNull ? null : units.reduce((a, u) => a + u.qty * pick(u).bound, 0) / q
  return bracket(c, b)
}

// ---------------------------------------------------------------------------------------------------------------
// Variant B — position path (§2.3 B). pos / cash change only at leg instants; E = cash + pos·P (ticks × contracts).
// ---------------------------------------------------------------------------------------------------------------

function pathVariant(trip, barAt, withBound) {
  const legs = trip.legs
  const states = []
  let pos = 0, cash = 0
  for (const l of legs) {
    const p = toTicks(l.price), s = sideOf(l.side)
    pos += s * l.qty; cash -= s * l.qty * p
    states.push({ ms: l.ms, pos, cash, fillTicks: p })
  }
  const E = (st, p) => st.cash + st.pos * p
  let cMin = 0, cMax = 0 // E = 0 at entry
  for (const st of states) { const e = E(st, st.fillTicks); cMin = Math.min(cMin, e); cMax = Math.max(cMax, e) }
  // full bars inside one constant-(pos, cash) segment [τ_j, τ_{j+1}]
  for (let j = 0; j < states.length - 1; j++) {
    const a = states[j].ms, b = states[j + 1].ms
    for (let t = Math.ceil(a / MIN) * MIN; t + MIN <= b; t += MIN) {
      const bar = barAt.get(t)
      if (!bar) continue
      for (const p of [toTicks(bar.h), toTicks(bar.l)]) { const e = E(states[j], p); cMin = Math.min(cMin, e); cMax = Math.max(cMax, e) }
    }
  }
  let bMin = cMin, bMax = cMax
  if (withBound) {
    // every bar touching the trip × every state active during it, at its high and low (worst state × worst extreme)
    for (let t = floorMin(trip.entryMs); t <= trip.exitMs; t += MIN) {
      const bar = barAt.get(t)
      if (!bar) continue
      for (let j = 0; j < states.length - 1; j++) {
        if (!(states[j].ms < t + MIN && states[j + 1].ms >= t)) continue
        for (const p of [toTicks(bar.h), toTicks(bar.l)]) { const e = E(states[j], p); bMin = Math.min(bMin, e); bMax = Math.max(bMax, e) }
      }
    }
  }
  const finalTicks = states.length ? states[states.length - 1].cash : 0
  const tv = trip.tickValueCents
  const maxPos = trip.maxPosition
  const asPath = (c, b) => ({
    ...bracket(c, b), // ticks × contracts; points = point-contracts
    certainCents: c * tv, boundCents: b == null ? null : b * tv,
    perMaxPositionContract: bracket(c / maxPos, b == null ? null : b / maxPos),
  })
  return {
    pathMAE: asPath(Math.max(0, -cMin), withBound ? Math.max(0, -bMin) : null),
    pathMFE: asPath(Math.max(0, cMax), withBound ? Math.max(0, bMax) : null),
    finalTicks,
    finalPointContracts: (finalTicks * tv) / pointValueCents(trip),
    finalCents: finalTicks * tv,
    maxPosition: maxPos,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Locations (§2.4)
// ---------------------------------------------------------------------------------------------------------------

// pre-entry (no lookahead): over the W_PRE slots [floor(entry) − W_PRE min, floor(entry)), i.e. bars that closed at or
// before the entry fill (replay rule t + 60 s ≤ decision). Long (e − L)/(H − L); short (H − e)/(H − L). Unbounded.
function preEntryOne(series, d, entryTicks, inMs, wPre) {
  const to = floorMin(inMs), from = to - wPre * MIN
  if (!covered(series, from, to)) return { value: null, reason: 'not-covered' }
  const w = windowBars(series, from, to)
  if (w.gaps.some((g) => g.kind === 'missing')) return { value: null, reason: 'missing-data' }
  if (!w.bars.length) return { value: null, reason: 'no-bars' }
  const H = Math.max(...w.bars.map((b) => toTicks(b.h))), L = Math.min(...w.bars.map((b) => toTicks(b.l)))
  if (H === L) return { value: null, reason: 'zero-range' }
  return { value: d > 0 ? (entryTicks - L) / (H - L) : (H - entryTicks) / (H - L), reason: null, highTicks: H, lowTicks: L, bars: w.bars.length, windowFrom: from, windowTo: to }
}

function preEntry(series, trip, units, wPre) {
  const d = dirOf(trip)
  const per = units.map((u) => ({ qty: u.qty, inMs: u.inMs, ...preEntryOne(series, d, u.entryTicks, u.inMs, wPre) }))
  const bad = per.find((p) => p.value == null)
  const q = units.reduce((a, u) => a + u.qty, 0)
  return {
    hindsight: false, wPre,
    value: bad ? null : per.reduce((a, p) => a + p.qty * p.value, 0) / q,
    reason: bad ? bad.reason : null,
    units: per,
  }
}

// holding range (HINDSIGHT): the trip's certain range (all own fills ∪ full bars over entry → exit)
function holdingLocations(trip, barAt, units, barResolutionUncertain) {
  const d = dirOf(trip)
  const x = priceExtremes(trip.entryMs, trip.exitMs, trip.legs, barAt, false)
  const H = x.cHi, L = x.cLo
  const base = { hindsight: true, barResolutionUncertain, highTicks: H, lowTicks: L }
  if (H === L) return { ...base, entry: null, exit: null, reason: 'zero-range' }
  const q = units.reduce((a, u) => a + u.qty, 0)
  const loc = (p) => (d > 0 ? (p - L) / (H - L) : (H - p) / (H - L))
  return {
    ...base,
    entry: units.reduce((a, u) => a + u.qty * loc(u.entryTicks), 0) / q, // 0 = the cheapest side for the direction
    exit: units.reduce((a, u) => a + u.qty * loc(u.exitTicks), 0) / q, // 1 = the most favourable side for the direction
    reason: null,
  }
}

// capture share (HINDSIGHT): realized_i / MFE_i per unit with MFE_i > 0, qty-weighted. Reported against the certain
// MFE and against the bound MFE separately (a bracket because MFE is one).
function captureShare(units, ex, barResolutionUncertain) {
  const used = units.map((u, i) => ({ u, e: ex[i] })).filter(({ e }) => e.mfe.certain > 0)
  const base = { hindsight: true, text: CAPTURE_TEXT, barResolutionUncertain, unitsUsed: used.length, unitsNeverInProfit: units.length - used.length }
  if (!used.length) return { ...base, atCertainMFE: null, atBoundMFE: null, reason: 'never in profit' }
  const q = used.reduce((a, x) => a + x.u.qty, 0)
  return {
    ...base,
    atCertainMFE: used.reduce((a, { u, e }) => a + (u.qty * u.realizedTicks) / e.mfe.certain, 0) / q,
    atBoundMFE: used.reduce((a, { u, e }) => a + (u.qty * u.realizedTicks) / e.mfe.bound, 0) / q,
    reason: null,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Post-exit continuation (§2.5): points / ticks per contract only — never money
// ---------------------------------------------------------------------------------------------------------------

function continuationOne(series, trip, N) {
  const d = dirOf(trip)
  const x = toTicks(trip.legs[trip.legs.length - 1].price)
  const tE = floorMin(trip.exitMs)
  const from = tE + MIN, to = tE + (N + 1) * MIN
  const out = { minutes: N, hindsight: true }
  if (!covered(series, from, to)) return { ...out, available: false, reason: 'not-covered' }
  const w = windowBars(series, from, to)
  if (w.gaps.some((g) => g.kind === 'missing')) return { ...out, available: false, reason: 'missing-data' }
  if (w.gaps.some((g) => g.kind === 'closed')) return { ...out, available: false, reason: 'crosses-halt' }
  // LTP(T) = close of the last bar opening before T = tE + (N + 1) min
  let last = null
  for (const b of series.bars) { if (b.t < to) last = b; else break }
  const cont = d * (toTicks(last.c) - x)
  let fav = null, adv = null
  for (const b of w.bars) {
    const h = toTicks(b.h), lo = toTicks(b.l)
    const f = d > 0 ? h - x : x - lo
    const a = d > 0 ? x - lo : h - x
    fav = fav == null ? f : Math.max(fav, f)
    adv = adv == null ? a : Math.max(adv, a)
  }
  return {
    ...out, available: true, reason: null,
    referenceTicks: x, ltpBarT: last.t,
    contTicks: cont, contPoints: pts(cont),
    // most favourable / most adverse d·(p − x) over the full bars tE+1 … tE+N (the exit bar excluded). Not clipped
    // at 0: a negative postMFE means price never returned to the exit price inside the horizon.
    postMFETicks: fav, postMFEPoints: pts(fav),
    postMAETicks: adv, postMAEPoints: pts(adv),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Per-trip entry point
// ---------------------------------------------------------------------------------------------------------------

const chipOf = (state, uncertain) => (state === 'complete' ? (uncertain ? 'bar-resolution uncertain' : 'complete') : state === 'incomplete' ? 'incomplete' : `unavailable: ${state}`)

// trip: a reconstructed round trip; seriesList: the CandleSeries of a pack (or one series);
// options: { lots, allowSynthetic, wPre, horizons, fillTolerance }
export function execMetricsForTrip(trip, seriesList, options = {}) {
  const opts = { wPre: W_PRE_DEFAULT, horizons: CONTINUATION_HORIZONS, fillTolerance: 'chart-2s', allowSynthetic: false, ...options }
  const head = {
    version: EXEC_METRICS_VERSION,
    descriptive: DESCRIPTIVE_TEXT,
    tripKey: trip.tripKey, symbol: trip.symbol, direction: trip.direction, qty: trip.qty, maxPosition: trip.maxPosition,
    entryMs: trip.entryMs, exitMs: trip.exitMs, entryTradingDay: trip.entryTradingDay,
    provisional: !!trip.provisional, reversalIn: !!trip.reversalIn, reversalOut: !!trip.reversalOut,
  }
  const blocked = (u) => ({ ...head, ...u, chip: chipOf(u.state), aggregateEligible: false, synthetic: false })

  const sel = selectSeries(seriesList, trip, opts)
  if (!sel.series) return blocked(sel)
  const series = sel.series
  const synthetic = series.entitlement === 'synthetic'
  const barAt = new Map(series.bars.map((b) => [b.t, b]))
  const seriesRef = { provider: series.provider.id, contract: series.instrument.contract, interval: series.interval, entitlement: series.entitlement }

  const contra = contradictionsOf(series, trip, barAt, opts.fillTolerance)
  if (contra.length) return { ...blocked({ state: 'fill-contradiction', text: FILL_CONTRADICTION_TEXT }), fillContradictions: contra, seriesRef, synthetic, syntheticLabel: synthetic ? SYNTHETIC_LABEL : null }

  // gaps inside the trip's own minutes (entry minute → exit minute)
  const w = windowBars(series, floorMin(trip.entryMs), floorMin(trip.exitMs) + MIN)
  const missingMinutes = w.gaps.filter((g) => g.kind === 'missing').reduce((a, g) => a + (g.to - g.from) / MIN, 0)
  const state = missingMinutes > 0 ? 'incomplete' : 'complete'
  const withBound = state === 'complete'
  const d = dirOf(trip)

  // variant A
  let variantA
  const un = unitsOf(trip, opts.lots)
  if (un.error) variantA = { available: false, reason: un.error }
  else {
    const units = un.units.map((u) => ({ ...u, realizedTicks: d * (u.exitTicks - u.entryTicks) }))
    const ex = units.map((u) => ({ qty: u.qty, ...unitExcursion(d, u, trip.legs, barAt, withBound) }))
    const realizedTicksSum = units.reduce((a, u) => a + u.qty * u.realizedTicks, 0)
    variantA = {
      available: true,
      unitSource: un.source, // Tradovate's FIFO accounting pairing — not "which contract"
      units: units.map((u, i) => ({ ...u, mae: ex[i].mae, mfe: ex[i].mfe })),
      mae: weighted(ex, (e) => e.mae),
      mfe: weighted(ex, (e) => e.mfe),
      // the same weighting of d·(exit_i − e_i): bit-identical to performanceAnalytics pointsPerContract
      realizedPointsPerContract: (realizedTicksSum * trip.tickValueCents) / (trip.qty * pointValueCents(trip)),
      realizedTicksPerContract: realizedTicksSum / trip.qty,
      _units: units,
      _ex: ex,
    }
  }

  const variantB = pathVariant(trip, barAt, withBound)
  const barResolutionUncertain = withBound && ((variantA.available && (variantA.mae.uncertain || variantA.mfe.uncertain)) || variantB.pathMAE.uncertain || variantB.pathMFE.uncertain)

  const out = {
    ...head,
    state,
    text: state === 'incomplete' ? `at least · ${missingMinutes} minute${missingMinutes === 1 ? '' : 's'} of data missing` : null,
    chip: chipOf(state, barResolutionUncertain),
    barResolutionUncertain,
    missingMinutes,
    aggregateEligible: state === 'complete' && !trip.provisional,
    synthetic,
    syntheticLabel: synthetic ? SYNTHETIC_LABEL : null,
    seriesRef,
    fillContradictions: [],
    variantA: null,
    variantB,
    preEntry: variantA.available ? preEntry(series, trip, variantA._units, opts.wPre) : { hindsight: false, wPre: opts.wPre, value: null, reason: variantA.reason, units: [] },
    holding: null,
    capture: null,
    continuation: { hindsight: true, text: AFTER_EXIT_TEXT, horizons: Object.fromEntries(opts.horizons.map((N) => [N, continuationOne(series, trip, N)])) },
  }
  if (variantA.available) {
    out.holding = withBound ? holdingLocations(trip, barAt, variantA._units, barResolutionUncertain) : { hindsight: true, entry: null, exit: null, reason: 'incomplete' }
    out.capture = withBound ? captureShare(variantA._units, variantA._ex, barResolutionUncertain) : { hindsight: true, text: CAPTURE_TEXT, atCertainMFE: null, atBoundMFE: null, reason: 'incomplete' }
    const { _units, _ex, ...pub } = variantA
    out.variantA = pub
  } else {
    out.variantA = variantA
    out.holding = { hindsight: true, entry: null, exit: null, reason: variantA.reason }
    out.capture = { hindsight: true, text: CAPTURE_TEXT, atCertainMFE: null, atBoundMFE: null, reason: variantA.reason }
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// Aggregate (§2.7): universe = settled AND complete trips; PERF_RULES unchanged; certain and bound means separately;
// no ranking, no best / worst, no stop or target suggestion. Hindsight metrics are not aggregated (O5 open).
// ---------------------------------------------------------------------------------------------------------------

const AGG_METRICS = [
  ['variantA.mae', (r) => r.variantA && r.variantA.available ? r.variantA.mae : null],
  ['variantA.mfe', (r) => r.variantA && r.variantA.available ? r.variantA.mfe : null],
  ['variantB.pathMAE.perMaxPositionContract', (r) => r.variantB.pathMAE.perMaxPositionContract],
  ['variantB.pathMFE.perMaxPositionContract', (r) => r.variantB.pathMFE.perMaxPositionContract],
]

export function aggregateExecMetrics(results) {
  const R = PERF_RULES
  const provisional = results.filter((r) => r.provisional)
  const settled = results.filter((r) => !r.provisional)
  const universe = settled.filter((r) => r.state === 'complete')
  const n = settled.length, k = universe.length
  const byState = {}
  for (const r of settled) byState[r.state] = (byState[r.state] || 0) + 1
  const header = `${k} of ${n} trades have complete candles`
  const base = {
    version: EXEC_METRICS_VERSION, descriptive: DESCRIPTIVE_TEXT, header,
    complete: k, settled: n, provisionalExcluded: provisional.length, byState,
  }
  if (k < R.SHOW_MIN_N) return { ...base, status: k ? 'count-only' : 'empty' }
  const days = new Set(universe.map((r) => r.entryTradingDay)).size
  const status = k < R.RANK_MIN_N || days < R.RANK_MIN_DAYS ? 'building' : 'sample-met'
  const metrics = {}
  for (const [key, pick] of AGG_METRICS) {
    const rows = universe.map((r) => ({ b: pick(r), day: r.entryTradingDay })).filter((x) => x.b)
    const c = rows.map((x) => x.b.certainPoints), b = rows.map((x) => x.b.boundPoints)
    const mean = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : null)
    const ciC = status === 'sample-met' ? clusteredRange(c, rows.map((x) => x.day)) : null
    const ciB = status === 'sample-met' ? clusteredRange(b, rows.map((x) => x.day)) : null
    metrics[key] = {
      n: rows.length,
      certainMeanPoints: mean(c),
      boundMeanPoints: mean(b),
      certainRangePoints: ciC ? ciC.halfWidth : null,
      boundRangePoints: ciB ? ciB.halfWidth : null,
      rangeClusters: ciC ? ciC.clusters : null,
    }
  }
  return { ...base, status, days, metrics }
}
