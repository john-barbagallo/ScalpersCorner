// Trade Review Lab — historical candles: the PURE half of the read-only provider adapter (design:
// docs/cockpit2/V1_1_CANDLE_ADAPTER_DESIGN.md, option A). PROTOTYPE. No network, no key, no storage.
//
//   1. buildRequestFile(trips)   the plan an owner-run tool would quote and fetch: exact contracts + time ranges ONLY
//                                (no prices, no P&L, no account) — from candles.js planCandleRequests
//   2. databentoToSeries(...)    a Databento ohlcv-1m response (JSON records + symbology mappings) -> one CandleSeries,
//                                checked record by record: the exact contract's instrument id for that date, whole-
//                                minute nanosecond timestamps inside the request, fixed-point prices scaled ONCE and
//                                on the tick grid, no duplicates, no more bars than minutes requested
//   3. buildCandlePack / parseCandlePack   the file the Lab would import; every series re-validated on import
//   4. seriesForTrip(pack, trip)  the trade's OWN contract or nothing (another month is never substituted)
//
// Nothing here fetches. The fetch tool (tools/candles/) is NOT written: a paid pull needs the approvals listed in the
// design (account, key, caps, retention answer). The record shape follows Databento's public DBN JSON encoding
// (prices as 1e-9 fixed-point integers, timestamps as nanosecond integers, both as strings) and must be re-checked
// against one real response before any integration [verify].
// Imported packs live in memory for the session only (ruling D4 — candle storage HELD).

import { validateSeries, contractMismatch, planCandleRequests } from './candles.js'

const MIN = 60000
const NS_PER_MIN = 60_000_000_000n
const PX_SCALE = 1_000_000_000n
const UNDEF_PRICE = 9223372036854775807n // DBN "no price" sentinel (i64 max)
export const OHLCV_1M_RTYPE = 33
export const DATASET = 'GLBX.MDP3'
export const PACK_KIND = 'trading-cockpit/candle-pack'
export const REQUEST_KIND = 'trading-cockpit/candle-request'
// Size policy (S5 final gate 2026-10-20). A pack over any limit is refused WHOLE with the count and the limit — never
// truncated, never partly loaded. 100,000 one-minute bars is about 72 full 23-hour sessions, or the request windows of
// well over 1,000 trades; one month of full sessions is about 30,000. A larger history is split into several packs.
export const MAX_PACK_CHARS = 20_000_000
export const MAX_PACK_SERIES = 200
export const MAX_PACK_BARS = 100_000
const overLimits = (series) => {
  if (series.length > MAX_PACK_SERIES) return `the pack holds ${series.length} series; the limit is ${MAX_PACK_SERIES} — split it into smaller packs`
  const bars = series.reduce((a, s) => a + (s && Array.isArray(s.bars) ? s.bars.length : 0), 0)
  if (bars > MAX_PACK_BARS) return `the pack holds ${bars.toLocaleString('en-US')} candles; the limit is ${MAX_PACK_BARS.toLocaleString('en-US')} — split it into smaller packs (for example one per month)`
  return null
}
const CONTRACT_RE = /^(MES|ES)[HMUZ]\d$/
const rootOf = (c) => (c.startsWith('MES') ? 'MES' : 'ES')
// Universal futures (2026-11-17): candle files exist for ES / MES quarterly contracts only. Every other curated contract
// imports, saves and analyses fully, but has no chart: it is never put in a candle request and its detail says why.
export const chartSupported = (symbol) => CONTRACT_RE.test(String(symbol || ''))
const iso = (ms) => new Date(ms).toISOString()

// ---- 1. request file -------------------------------------------------------------------------------------------
export function buildRequestFile(trips, { createdAt = new Date().toISOString(), before = 30, after = 20 } = {}) {
  const plan = planCandleRequests(trips.filter((t) => chartSupported(t.symbol)), { before, after })
  return {
    kind: REQUEST_KIND,
    version: 1,
    createdAt,
    dataset: DATASET,
    schema: 'ohlcv-1m',
    stype_in: 'raw_symbol',
    windowMinutes: { before, after },
    requests: plan.requests.map((r) => ({ symbol: r.contract, start: iso(r.from), end: iso(r.to), minutes: r.minutes })),
    minutes: plan.minutes,
  }
}

// ---- 2. Databento ohlcv-1m -> CandleSeries -----------------------------------------------------------------------
const digits = (x) => typeof x === 'string' && /^-?\d{1,20}$/.test(x)

// The instrument id the symbology maps `symbol` to on a UTC date (mapping intervals: start_date inclusive, end_date
// exclusive, as Databento metadata gives them). -> id string or null
export function instrumentIdOn(mappings, symbol, dateIso) {
  const m = (mappings || []).find((x) => x && x.raw_symbol === symbol)
  if (!m || !Array.isArray(m.intervals)) return null
  const hit = m.intervals.find((i) => i.start_date <= dateIso && dateIso < i.end_date)
  return hit ? String(hit.symbol) : null
}

// request: { dataset, schema, stype_in, symbols, start, end } exactly as sent; records: parsed JSON lines;
// mappings: [{ raw_symbol, intervals: [{ start_date, end_date, symbol }] }]; tick: the contract's tick (0.25).
// -> { ok: true, series } | { ok: false, errors }
export function databentoToSeries({ request, records, mappings, retrievedAt, costQuotedUsd = null, licence = '', tick = 0.25 }) {
  const errors = []
  const r = request || {}
  if (r.dataset !== DATASET) errors.push(`dataset must be ${DATASET}`)
  if (r.schema !== 'ohlcv-1m') errors.push('schema must be ohlcv-1m')
  if (r.stype_in !== 'raw_symbol') errors.push('symbols must be requested as raw_symbol (an exact contract) — continuous or parent symbology is refused')
  if (!CONTRACT_RE.test(String(r.symbols || ''))) errors.push('exactly one ES/MES quarterly contract code must be requested (e.g. ESZ6)')
  const from = Date.parse(r.start), to = Date.parse(r.end)
  if (!(Number.isFinite(from) && Number.isFinite(to) && to > from && from % MIN === 0 && to % MIN === 0)) errors.push('request start / end must be whole-minute UTC instants with end > start')
  if (!Array.isArray(records)) errors.push('records missing')
  if (errors.length) return { ok: false, errors }

  const tickFixed = BigInt(Math.round(tick * 1e9))
  const px = (v, i, name) => {
    if (!digits(v)) { errors.push(`record ${i}: ${name} is not a fixed-point integer (already scaled, or not a Databento record)`); return null }
    const b = BigInt(v)
    if (b === UNDEF_PRICE || b <= 0n) { errors.push(`record ${i}: ${name} is undefined or not positive`); return null }
    if (b % tickFixed !== 0n) { errors.push(`record ${i}: ${name} ${Number(b) / 1e9} is not on the ${tick} tick grid`); return null }
    return Number(b / tickFixed) * tick // exact: whole ticks × tick
  }
  const bars = []
  const seen = new Set()
  records.forEach((rec, i) => {
    const hd = rec && rec.hd
    if (!hd || hd.rtype !== OHLCV_1M_RTYPE) { errors.push(`record ${i}: not an ohlcv-1m record`); return }
    if (!digits(hd.ts_event)) { errors.push(`record ${i}: ts_event is not a nanosecond integer`); return }
    const ns = BigInt(hd.ts_event)
    if (ns % NS_PER_MIN !== 0n) { errors.push(`record ${i}: ts_event is not on a whole minute`); return }
    const t = Number(ns / 1_000_000n)
    if (t < from || t >= to) { errors.push(`record ${i}: ${iso(t)} is outside the requested range`); return }
    if (seen.has(t)) { errors.push(`record ${i}: a second bar for ${iso(t)}`); return }
    seen.add(t)
    const want = instrumentIdOn(mappings, r.symbols, iso(t).slice(0, 10))
    if (want == null) { errors.push(`record ${i}: no symbology mapping for ${r.symbols} on ${iso(t).slice(0, 10)}`); return }
    if (String(hd.instrument_id) !== want) { errors.push(`record ${i}: instrument ${hd.instrument_id} is not ${r.symbols} (${want}) — another contract is never mixed in`); return }
    const o = px(rec.open, i, 'open'), h = px(rec.high, i, 'high'), l = px(rec.low, i, 'low'), c = px(rec.close, i, 'close')
    if (!digits(rec.volume) || BigInt(rec.volume) < 0n) { errors.push(`record ${i}: volume is not a whole number`); return }
    if ([o, h, l, c].some((x) => x == null)) return
    bars.push({ t, o, h, l, c, v: Number(rec.volume) })
  })
  if (bars.length > (to - from) / MIN) errors.push('more bars than minutes requested')
  if (errors.length) return { ok: false, errors: errors.slice(0, 25) }
  bars.sort((a, b) => a.t - b.t)

  const series = {
    provider: { id: 'databento', name: 'Databento' },
    instrument: { root: rootOf(r.symbols), contract: r.symbols },
    interval: 1,
    timezone: 'UTC',
    bars,
    provenance: {
      source: `Databento ${DATASET} ohlcv-1m, raw_symbol ${r.symbols}`,
      retrievedAt: retrievedAt || null,
      request: `${r.symbols} ${r.start} → ${r.end}`,
      licence,
      costQuotedUsd,
    },
    entitlement: 'licensed-local',
    cache: { status: 'session', at: retrievedAt || null },
    // Databento prints a bar only for a minute with trades; the requested range is what was delivered
    barsOnlyOnTrades: true,
    coverage: [{ from, to }],
  }
  const v = validateSeries(series)
  return v.ok ? { ok: true, series } : { ok: false, errors: v.errors }
}

// ---- 3. candle pack ------------------------------------------------------------------------------------------------
export function buildCandlePack(seriesList, { createdAt = new Date().toISOString() } = {}) {
  const over = overLimits(seriesList)
  if (over) throw new Error(over)
  for (const s of seriesList) { const v = validateSeries(s); if (!v.ok) throw new Error(`invalid series: ${v.errors[0]}`) }
  return JSON.stringify({ kind: PACK_KIND, version: 1, createdAt, series: seriesList })
}

// -> { ok: true, series: [CandleSeries] } | { ok: false, errors }. Every series is validated again (a pack is never
// trusted because it was written by our own tool), and only licensed-local or synthetic data is accepted.
export function parseCandlePack(text) {
  if (typeof text !== 'string' || text.length > MAX_PACK_CHARS) return { ok: false, errors: ['not a candle pack, or larger than 20 MB'] }
  let p
  try { p = JSON.parse(text) } catch { return { ok: false, errors: ['not JSON'] } }
  if (!p || p.kind !== PACK_KIND) return { ok: false, errors: ['not a candle pack'] }
  if (p.version !== 1) return { ok: false, errors: [`unsupported candle pack version ${String(p.version).slice(0, 12)}`] }
  if (!Array.isArray(p.series) || !p.series.length) return { ok: false, errors: ['the pack holds no series'] }
  const over = overLimits(p.series)
  if (over) return { ok: false, errors: [over] }
  const errors = []
  p.series.forEach((s, i) => {
    const v = validateSeries(s)
    if (!v.ok) errors.push(`series ${i}: ${v.errors[0]}`)
    else if (!['licensed-local', 'synthetic'].includes(s.entitlement)) errors.push(`series ${i}: entitlement ${s.entitlement} is not accepted in a pack`)
  })
  if (errors.length) return { ok: false, errors }
  // two series of the same contract and interval over the same minutes would be two different answers for one bar:
  // the pack is refused rather than one picked
  const span = (s) => (s.coverage && s.coverage.length ? s.coverage : s.bars.length ? [{ from: s.bars[0].t, to: s.bars[s.bars.length - 1].t + s.interval * MIN }] : [])
  // both lists are in time order and non-overlapping (validateSeries), so one linear merge finds any shared minute
  const overlap = (ra, rb) => {
    for (let x = 0, y = 0; x < ra.length && y < rb.length;) {
      if (ra[x].from < rb[y].to && rb[y].from < ra[x].to) return true
      if (ra[x].to <= rb[y].to) x++; else y++
    }
    return false
  }
  for (let i = 0; i < p.series.length; i++) {
    for (let j = i + 1; j < p.series.length; j++) {
      const a = p.series[i], b = p.series[j]
      if (a.instrument.contract !== b.instrument.contract || a.interval !== b.interval) continue
      if (overlap(span(a), span(b))) errors.push(`series ${i} and ${j}: two ${a.instrument.contract} series cover the same minutes`)
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, series: p.series }
}

// ---- 4. the trade's own contract, or nothing ------------------------------------------------------------------------
// -> { series } covering the trade, or { reason }. Never another contract, never a series that misses the trade.
export function seriesForTrip(seriesList, trip) {
  const sameContract = seriesList.filter((s) => !contractMismatch(s, trip))
  if (!sameContract.length) return { reason: `no candles for ${trip.symbol} in this candle file${seriesList.length ? ` (it holds ${[...new Set(seriesList.map((s) => s.instrument.contract))].join(', ')}; another contract is never substituted)` : ''}` }
  // 1-minute bars only: the chart builds 5-minute bars itself, and a coarser series would put fills in the wrong candle
  // (S5 audit 2026-10-20)
  const same = sameContract.filter((s) => s.interval === 1)
  if (!same.length) return { reason: `the ${trip.symbol} candles in this candle file are ${[...new Set(sameContract.map((s) => s.interval))].join('/')}-minute bars; 1-minute bars are needed` }
  const covers = (s) => {
    const ranges = s.coverage || (s.bars.length ? [{ from: s.bars[0].t, to: s.bars[s.bars.length - 1].t + s.interval * MIN }] : [])
    return ranges.some((c) => c.from <= trip.entryMs && trip.exitMs < c.to)
  }
  const hit = same.find(covers)
  return hit ? { series: hit } : { reason: `the ${trip.symbol} candles in this candle file do not cover this trade's entry to exit` }
}
