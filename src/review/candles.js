// Trade Review Lab — historical CANDLES: a provider-independent model for chart reconstruction (V1.1 workstream E,
// PROTOTYPE). PURE: no network, no storage, no provider code. A provider adapter (Databento, Tradovate md/getChart, a
// local file) would produce a CandleSeries; nothing here fetches one. Today no provider is connected for recent ES/MES
// contracts, so the app ships no candle source (docs/cockpit2/V1_1_CHART_RECONSTRUCTION.md).
//
// CandleSeries = {
//   provider:    { id, name }                       who produced the bars ('synthetic' for test/demo data)
//   instrument:  { root: 'ES'|'MES', contract }     EXACT contract, e.g. 'ESZ6' — never a continuous or another month
//   interval:    1 | 5                              minutes per bar
//   timezone:    'UTC'                              bar timestamps are UTC epoch ms of the bar OPEN; display is ET
//   bars:        [{ t, o, h, l, c, v }]             v = volume or null when the provider has none
//   provenance:  { source, retrievedAt, request, licence }   free text, kept verbatim for the trader
//   entitlement: 'synthetic' | 'licensed-local' | 'provider-session' | 'unknown'
//   cache:       { status: 'none' | 'session' | 'local', at }
//   barsOnlyOnTrades: true | undefined   the provider prints a bar ONLY for a minute with trades (Databento OHLCV)
//   coverage:    [{ from, to }] | undefined   ranges the provider says it delivered (UTC ms, `to` exclusive)
// }
// A minute without a bar is then classified (never filled): 'closed' during the scheduled halt / weekend; 'no-trades'
// when the provider declares barsOnlyOnTrades AND the minute is inside a delivered coverage range (nothing traded);
// otherwise 'missing' (no data: provider gap, holiday, or a range not requested).
// Rules (registered): no fabricated bars, no interpolation across a gap, no substitution of another contract, and in
// replay no bar that had not CLOSED at the decision time.

import { etParts } from '../engine/gates.js'

const MIN = 60000
export const SUPPORTED_INTERVALS = [1, 5]
export const ENTITLEMENTS = ['synthetic', 'licensed-local', 'provider-session', 'unknown']
// CME Globex equity futures: the daily maintenance halt 17:00–18:00 ET (Mon–Thu), weekend close Fri 17:00 – Sun 18:00.
export const HALT_START_ET = 17 * 60
export const HALT_END_ET = 18 * 60

// Is the exchange normally closed at this instant (daily halt or weekend)? Holidays are NOT known here (no exchange
// calendar): a holiday gap shows as missing data, labelled as such, never filled.
export function scheduledClosed(ms) {
  const d = new Date(ms)
  const p = etParts(d)
  const wd = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()
  if (wd === 6) return true
  if (wd === 0 && p.minutes < HALT_END_ET) return true
  if (wd === 5 && p.minutes >= HALT_START_ET) return true
  return p.minutes >= HALT_START_ET && p.minutes < HALT_END_ET
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x)
// ES and MES both trade in 0.25-point ticks: a price off that grid is not an exchange price (a scaling slip, or edited)
export const TICK = 0.25
const onGrid = (x) => Math.abs(x / TICK - Math.round(x / TICK)) < 1e-6
// bar times outside these bounds are a unit slip (seconds or nanoseconds read as ms) or not market data at all
export const EARLIEST_BAR_MS = Date.UTC(2000, 0, 1)
const LATEST_BAR_SLACK_MS = 24 * 3600 * 1000
export const CACHE_STATUSES = ['none', 'session', 'local']
// a series' coverage ranges: at most this many, sorted and not overlapping (S8 security review: an unbounded, unsorted
// list made the pack's overlap check quadratic — minutes of frozen tab on a crafted 20 MB file)
export const MAX_COVERAGE_RANGES = 1000
const shortText = (x, max) => typeof x === 'string' && x.trim() !== '' && x.length <= max

// -> { ok, errors: [string] }. A series that fails is never drawn (the chart says why).
export function validateSeries(s) {
  const errors = []
  if (!s || typeof s !== 'object') return { ok: false, errors: ['no candle series'] }
  // everything the chart prints is checked here (S8 security review: a pack without `cache`, or with a non-text provider
  // name, passed validation and then crashed the page when the chart rendered it)
  if (!s.provider || !shortText(s.provider.id, 64)) errors.push('provider identity missing')
  else if (!shortText(s.provider.name, 80)) errors.push('provider name missing or not short text')
  if (!s.cache || typeof s.cache !== 'object' || !CACHE_STATUSES.includes(s.cache.status)) errors.push(`cache status must be one of ${CACHE_STATUSES.join(', ')}`)
  // ES / MES list quarterly months only (H M U Z); the root must agree with the contract code
  const code = String((s.instrument && s.instrument.contract) || '')
  if (!s.instrument || !/^(MES|ES)[HMUZ]\d{1,2}$/.test(code)) errors.push('exact contract missing or not an ES/MES quarterly contract code (continuous series are not accepted)')
  else if (s.instrument.root !== (code.startsWith('MES') ? 'MES' : 'ES')) errors.push(`instrument root ${s.instrument.root} does not match contract ${code}`)
  if (!SUPPORTED_INTERVALS.includes(s.interval)) errors.push(`interval must be ${SUPPORTED_INTERVALS.join(' or ')} minutes`)
  if (s.timezone !== 'UTC') errors.push('bar timestamps must be UTC')
  if (!ENTITLEMENTS.includes(s.entitlement)) errors.push('entitlement status missing')
  if (s.barsOnlyOnTrades !== undefined && typeof s.barsOnlyOnTrades !== 'boolean') errors.push('barsOnlyOnTrades must be true or false')
  if (s.coverage !== undefined) {
    if (!Array.isArray(s.coverage) || s.coverage.some((c) => !c || !isNum(c.from) || !isNum(c.to) || c.to <= c.from || c.from % MIN || c.to % MIN)) errors.push('coverage ranges must be whole-minute UTC ranges with to > from')
    else if (s.coverage.length > MAX_COVERAGE_RANGES) errors.push(`more than ${MAX_COVERAGE_RANGES} coverage ranges`)
    else if (s.coverage.some((c, i) => i && c.from < s.coverage[i - 1].to)) errors.push('coverage ranges must be in time order and not overlap')
    else if (!s.barsOnlyOnTrades) errors.push('coverage is only meaningful when barsOnlyOnTrades is declared')
  }
  if (!Array.isArray(s.bars)) errors.push('bars missing')
  else {
    const step = s.interval * MIN
    for (let i = 0; i < s.bars.length; i++) {
      const b = s.bars[i]
      if (!b || typeof b !== 'object') { errors.push(`bar ${i}: not a bar`); continue }
      if (![b.t, b.o, b.h, b.l, b.c].every(isNum)) { errors.push(`bar ${i}: a value is not a number`); continue }
      if (b.t % step !== 0) errors.push(`bar ${i}: time is not on a ${s.interval}-minute boundary`)
      if (b.t < EARLIEST_BAR_MS || b.t > Date.now() + LATEST_BAR_SLACK_MS) errors.push(`bar ${i}: time ${b.t} is not a plausible bar time (UTC milliseconds expected)`)
      if (![b.o, b.h, b.l, b.c].every(onGrid)) errors.push(`bar ${i}: a price is not on the ${TICK}-point tick grid`)
      if (i && s.bars[i - 1] && b.t <= s.bars[i - 1].t) errors.push(`bar ${i}: times are not strictly increasing`)
      if (b.l > Math.min(b.o, b.c) || b.h < Math.max(b.o, b.c) || b.l > b.h) errors.push(`bar ${i}: high/low do not contain open/close`)
      if (b.v != null && !(isNum(b.v) && b.v >= 0)) errors.push(`bar ${i}: volume is not a non-negative number`)
      if (errors.length > 20) { errors.push('…more'); break }
    }
  }
  return { ok: errors.length === 0, errors }
}

// The series must be the trade's OWN contract. -> null when it matches, else the reason (never substituted).
export function contractMismatch(series, trip) {
  const want = trip.symbol
  const have = series && series.instrument ? series.instrument.contract : null
  return have === want ? null : `these candles are for ${have || 'an unknown contract'}, the trade is in ${want} — another contract is never substituted`
}

// 1-minute -> 5-minute bars, from the minutes PRESENT only. A 5-minute bar built from fewer than 5 minutes is kept and
// flagged `partial` with the count (never padded, never interpolated); a 5-minute slot with no minutes has no bar.
export function aggregate(series, minutes = 5) {
  if (series.interval === minutes) return series
  if (series.interval !== 1 || minutes % 1) throw new Error('aggregate: only 1-minute bars can be aggregated')
  const step = minutes * MIN
  const out = []
  for (const b of series.bars) {
    const t = Math.floor(b.t / step) * step
    const cur = out[out.length - 1]
    if (cur && cur.t === t) {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c
      cur.v = cur.v == null || b.v == null ? null : cur.v + b.v
      cur.minutes++
    } else out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? null, minutes: 1 })
  }
  // a 5-minute bar built from fewer minutes is PARTIAL — unless the provider prints bars only on trades and the whole
  // slot is inside delivered coverage: then the absent minutes had no trades and the bar is complete
  for (const b of out) {
    const explained = noTradesExplains(series, b.t, b.t + step)
    b.partial = b.minutes < minutes && !explained
    if (!b.partial) delete b.partial
  }
  return { ...series, interval: minutes, bars: out, aggregatedFrom: 1 }
}

// Time window around a trade: `before` minutes before the first entry, `after` minutes after the last exit (defaults:
// 25 / 15, inside the brief's 20–30 / 10–20). Rounded out to whole bars.
export function tradeWindow(trip, { before = 25, after = 15, interval = 1 } = {}) {
  const step = interval * MIN
  return { from: Math.floor((trip.entryMs - before * MIN) / step) * step, to: Math.ceil((trip.exitMs + after * MIN) / step) * step }
}

// Bars inside [from, to) and the GAPS: runs of expected bar slots with no bar. A gap during the scheduled halt or the
// weekend is labelled 'closed'; any other is 'missing' (provider gap, holiday, or no trading) — never filled.
// Is every minute of [from, to) inside a provider-declared delivered range of a bars-only-on-trades series?
export function noTradesExplains(series, from, to) {
  if (!series.barsOnlyOnTrades || !Array.isArray(series.coverage)) return false
  return series.coverage.some((c) => c.from <= from && to <= c.to)
}

export function windowBars(series, from, to) {
  const step = series.interval * MIN
  const bars = series.bars.filter((b) => b.t >= from && b.t < to)
  const have = new Set(bars.map((b) => b.t))
  const gaps = []
  let run = null
  for (let t = Math.ceil(from / step) * step; t < to; t += step) {
    if (have.has(t)) { if (run) { gaps.push(run); run = null } continue }
    const kind = scheduledClosed(t) ? 'closed' : noTradesExplains(series, t, t + step) ? 'no-trades' : 'missing'
    if (run && run.kind === kind && run.to === t) run.to = t + step
    else { if (run) gaps.push(run); run = { from: t, to: t + step, kind } }
  }
  if (run) gaps.push(run)
  // completeness = data delivered / data expected: closed slots are not expected; no-trades slots are delivered (empty)
  const slots = (kind) => gaps.filter((g) => g.kind === kind).reduce((a, g) => a + (g.to - g.from) / step, 0)
  const expected = Math.round((to - Math.ceil(from / step) * step) / step) - slots('closed')
  const noTrades = slots('no-trades')
  return { bars, gaps, completeness: expected > 0 ? (bars.length + noTrades) / expected : null, expectedBars: expected, noTradeSlots: noTrades }
}

// Fill markers from the trip's own legs (reconstruct.js): one marker per leg, so partial fills and scale-ins / outs each
// appear where they happened. A reversal fill is split by the reconstruction: each trade shows ITS part (qty of the
// leg) and the marker says it is part of a reversing fill. role: 'open' adds to the position, 'close' reduces.
// Times are whole seconds (the CSV's resolution): a fill stamped at the decision second counts as known in replay.
export function fillMarkers(trip) {
  const long = trip.direction === 'long'
  const first = trip.legs[0], last = trip.legs[trip.legs.length - 1]
  return trip.legs.map((l, i) => ({
    i, id: l.id, t: l.ms, price: l.price, qty: l.qty, side: l.side,
    role: (l.side === 'buy') === long ? 'open' : 'close',
    reversal: (trip.reversalIn && l === first) || (trip.reversalOut && l === last) || false,
  }))
}

// A fill whose price lies OUTSIDE the high-low of the 1-minute bar it happened in is impossible if the candles are the
// right contract in the right time zone: the candles (or the times read from the CSV) do not belong to this trade.
// -> [{ id, ms, price, bar: { t, h, l } }] (empty when consistent; fills in minutes without a bar are not judged)
export function fillContradictions(series, trip) {
  if (!series || series.interval !== 1 || !trip) return []
  const byMinute = new Map(series.bars.map((b) => [b.t, b]))
  const out = []
  for (const l of trip.legs || []) {
    const m = Math.floor(l.ms / MIN) * MIN
    const b = byMinute.get(m)
    if (!b) continue
    // within 2 s of a minute boundary the broker's whole-second fill time and the exchange's bar time may disagree:
    // the fill is judged against the two neighbouring bars together (UX review 2026-10-20)
    const near = l.ms - m < 2000 ? byMinute.get(m - MIN) : l.ms - m >= MIN - 2000 ? byMinute.get(m + MIN) : null
    const h = near ? Math.max(b.h, near.h) : b.h, lo = near ? Math.min(b.l, near.l) : b.l
    if (l.price > h || l.price < lo) out.push({ id: l.id, ms: l.ms, price: l.price, bar: { t: b.t, h: b.h, l: b.l } })
  }
  return out
}

// REPLAY: what was knowable at `decisionMs`. Only bars that had CLOSED by then (t + interval ≤ decision) and only
// fills at or before it. The bar in progress at the decision time is withheld (its high/low were not yet known).
export function replayAt(series, markers, decisionMs) {
  const step = series.interval * MIN
  return {
    bars: series.bars.filter((b) => b.t + step <= decisionMs),
    markers: markers.filter((m) => m.t <= decisionMs),
    hiddenBars: series.bars.filter((b) => b.t + step > decisionMs).length,
  }
}

// ET clock label for an axis tick
export function etClock(ms) {
  const m = etParts(new Date(ms)).minutes
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// ---- SYNTHETIC series (tests and the dev-only chart preview). Deterministic; clearly labelled synthetic. ----
export function syntheticSeries({ contract, fromMs, toMs, startPrice, seed = 1, tick = 0.25, gaps = [] }) {
  let s = seed >>> 0
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296)
  const bars = []
  let px = startPrice
  for (let t = Math.floor(fromMs / MIN) * MIN; t < toMs; t += MIN) {
    if (scheduledClosed(t) || gaps.some((g) => t >= g.from && t < g.to)) continue
    const o = px
    const c = Math.round((o + (rnd() - 0.5) * 6 * tick * 4) / tick) * tick
    const h = Math.max(o, c) + Math.round(rnd() * 4) * tick
    const l = Math.min(o, c) - Math.round(rnd() * 4) * tick
    bars.push({ t, o, h, l, c, v: 100 + Math.floor(rnd() * 900) })
    px = c
  }
  return {
    provider: { id: 'synthetic', name: 'Synthetic generator (not market data)' },
    instrument: { root: contract.startsWith('MES') ? 'MES' : 'ES', contract },
    interval: 1,
    timezone: 'UTC',
    bars,
    provenance: { source: 'generated in the browser for testing', retrievedAt: null, request: null, licence: 'none — invented prices' },
    entitlement: 'synthetic',
    cache: { status: 'none', at: null },
  }
}

// ---- REQUEST PLANNING (provider-independent; fetches nothing) ----
// Which 1-minute bars a reconstruction would need: [entry − before, exit + after] per trip, rounded out to whole minutes,
// MERGED per exact contract where windows overlap or touch (so clustered trades are requested once). Scheduled closures
// are left in the ranges (a provider simply returns no bars there); `minutes` counts the slots the ranges span.
// -> { requests: [{ contract, from, to, minutes, trips }], minutes, naiveMinutes, trips }
export function planCandleRequests(trips, { before = 30, after = 20 } = {}) {
  const byContract = new Map()
  for (const t of trips) {
    const from = Math.floor((t.entryMs - before * MIN) / MIN) * MIN
    const to = Math.ceil((t.exitMs + after * MIN) / MIN) * MIN
    if (!byContract.has(t.symbol)) byContract.set(t.symbol, [])
    byContract.get(t.symbol).push({ from, to, key: t.tripKey })
  }
  const requests = []
  let naive = 0
  for (const [contract, ws] of [...byContract.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    ws.sort((a, b) => a.from - b.from || a.to - b.to)
    let cur = null
    for (const w of ws) {
      naive += (w.to - w.from) / MIN
      if (cur && w.from <= cur.to) { cur.to = Math.max(cur.to, w.to); cur.trips++ } else { if (cur) requests.push(cur); cur = { contract, from: w.from, to: w.to, trips: 1 } }
    }
    if (cur) requests.push(cur)
  }
  for (const r of requests) r.minutes = (r.to - r.from) / MIN
  return { requests, minutes: requests.reduce((a, r) => a + r.minutes, 0), naiveMinutes: naive, trips: trips.length }
}
