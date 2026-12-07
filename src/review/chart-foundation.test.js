// Chart foundation (review Phase 3, 2026-10-18): exact contract and date resolution, gap labels, replay without
// look-ahead, and local candle-file validation. SYNTHETIC data only: the "Databento" records are invented in the shape of
// the public DBN JSON encoding, instrument ids are invented, nothing is fetched or stored.
import { describe, it, expect } from 'vitest'
import { databentoToSeries, buildCandlePack, parseCandlePack, seriesForTrip, instrumentIdOn, OHLCV_1M_RTYPE } from './candlePack.js'
import { validateSeries, contractMismatch, aggregate, windowBars, replayAt, fillMarkers, scheduledClosed, syntheticSeries } from './candles.js'
import { builder, labOf } from '../test/fixtures/review/perfFixtures.js'

const MIN = 60000
const T = (iso) => Date.parse(iso)
const fx = (p) => String(BigInt(Math.round(p * 4)) * 250000000n)
const rec = (t, p, id, v = 7) => ({ hd: { ts_event: String(BigInt(t) * 1000000n), rtype: OHLCV_1M_RTYPE, publisher_id: 1, instrument_id: Number(id) }, open: fx(p), high: fx(p + 0.5), low: fx(p - 0.25), close: fx(p + 0.25), volume: String(v) })
const req = (symbols, start, end) => ({ dataset: 'GLBX.MDP3', schema: 'ohlcv-1m', stype_in: 'raw_symbol', symbols, start: new Date(start).toISOString(), end: new Date(end).toISOString() })
const ser = (contract, bars, extra = {}) => ({
  provider: { id: 'synthetic', name: 'test' }, instrument: { root: contract.startsWith('MES') ? 'MES' : 'ES', contract }, interval: 1, timezone: 'UTC',
  bars, provenance: { source: 'test' }, entitlement: 'synthetic', cache: { status: 'none', at: null }, ...extra,
})
const flat = (from, n, p = 6800) => Array.from({ length: n }, (_, i) => ({ t: from + i * MIN, o: p, h: p + 0.5, l: p - 0.25, c: p + 0.25, v: 3 }))

// ---------------------------------------------------------------------------------------------------------------------
describe('exact contract and date resolution', () => {
  const MAP = [{ raw_symbol: 'ESZ6', intervals: [{ start_date: '2026-10-15', end_date: '2026-10-16', symbol: '111' }, { start_date: '2026-10-16', end_date: '2026-10-19', symbol: '222' }] }]
  it('symbology intervals: start date inclusive, end date exclusive, per UTC date; unknown symbol or date -> none', () => {
    expect(instrumentIdOn(MAP, 'ESZ6', '2026-10-15')).toBe('111')
    expect(instrumentIdOn(MAP, 'ESZ6', '2026-10-16')).toBe('222')
    expect(instrumentIdOn(MAP, 'ESZ6', '2026-10-18')).toBe('222')
    expect(instrumentIdOn(MAP, 'ESZ6', '2026-10-19')).toBeNull()
    expect(instrumentIdOn(MAP, 'ESZ6', '2026-10-14')).toBeNull()
    expect(instrumentIdOn(MAP, 'ESH7', '2026-10-16')).toBeNull()
    expect(instrumentIdOn(null, 'ESZ6', '2026-10-16')).toBeNull()
  })

  it('an evening-ET bar belongs to the NEXT UTC date for symbology (20:00 ET = 00:00 UTC)', () => {
    // 2026-10-15 19:59 ET = 23:59 UTC on the 15th (id 111); 20:00 ET = 00:00 UTC on the 16th (id 222)
    const a = T('2026-10-15T23:58:00Z')
    const ok = databentoToSeries({ request: req('ESZ6', a, a + 3 * MIN), records: [rec(a, 6800, '111'), rec(a + MIN, 6800, '111'), rec(a + 2 * MIN, 6800, '222')], mappings: MAP })
    expect(ok.ok).toBe(true)
    // the same 00:00 UTC bar under the PREVIOUS day's id is another instrument: refused, whole response
    const bad = databentoToSeries({ request: req('ESZ6', a, a + 3 * MIN), records: [rec(a, 6800, '111'), rec(a + MIN, 6800, '111'), rec(a + 2 * MIN, 6800, '111')], mappings: MAP })
    expect(bad.ok).toBe(false)
    expect(bad.errors[0]).toMatch(/record 2: instrument 111 is not ESZ6 \(222\)/)
  })

  it('roll week: ESZ6 and ESH7 both trade; each trade gets only its own contract, never the other month', () => {
    const from = T('2026-12-10T14:30:00Z')
    const z6 = ser('ESZ6', flat(from, 30, 6800)), h7 = ser('ESH7', flat(from, 30, 6850))
    const tz = labOf([builder().trade({ day: '12/10/2026', entry: '09:40:00', exit: '09:45:00', sym: 'ESZ6', px: 6800, out: 6801 })]).lab.trips[0]
    const th = labOf([builder(950000000000).trade({ day: '12/10/2026', entry: '09:40:00', exit: '09:45:00', sym: 'ESH7', px: 6850, out: 6851 })]).lab.trips[0]
    expect(seriesForTrip([h7, z6], tz).series).toBe(z6)
    expect(seriesForTrip([z6, h7], th).series).toBe(h7)
    expect(seriesForTrip([h7], tz).reason).toMatch(/no candles for ESZ6 .*holds ESH7.*never substituted/)
    expect(contractMismatch(ser('MESZ6', []), tz)).toMatch(/MESZ6, the trade is in ESZ6/) // micro never stands in for the e-mini
  })

  it('a one-digit year is resolved by time, not by name: ESZ6 candles from 2016 never cover a 2026 ESZ6 trade', () => {
    const old = ser('ESZ6', flat(T('2016-10-14T13:30:00Z'), 60, 2100))
    const trip = labOf([builder().trade({ day: '10/14/2026', entry: '09:40:00', exit: '09:45:00', sym: 'ESZ6' })]).lab.trips[0]
    expect(contractMismatch(old, trip)).toBeNull() // same code…
    expect(seriesForTrip([old], trip).reason).toMatch(/do not cover this trade's entry to exit/) // …but not the trade's time
  })

  it('only one exact quarterly contract per request; continuous, parent and other symbology types are refused', () => {
    const a = T('2026-10-16T13:30:00Z')
    for (const symbols of ['ES.c.0', 'ES.FUT', 'ESZ6,ESH7', 'ESX6', 'ESZ26', 'NQZ6']) {
      expect(databentoToSeries({ request: req(symbols, a, a + MIN), records: [], mappings: [] }).ok).toBe(false)
    }
    expect(databentoToSeries({ request: { ...req('ESZ6', a, a + MIN), stype_in: 'continuous' }, records: [], mappings: [] }).errors.join(' ')).toMatch(/raw_symbol/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
describe('gap labels: closed, no trades, missing — never filled', () => {
  it('daily halt 17:00–18:00 ET is "closed" in winter and in summer (DST)', () => {
    for (const [from, halt] of [['2026-07-15T20:30:00Z', '2026-07-15T21:00:00Z'], ['2026-01-14T21:30:00Z', '2026-01-14T22:00:00Z']]) {
      const s = ser('ESH6', flat(T(from), 30))
      const w = windowBars(s, T(from), T(halt) + 70 * MIN)
      expect(w.gaps).toEqual([{ from: T(halt), to: T(halt) + 60 * MIN, kind: 'closed' }, { from: T(halt) + 60 * MIN, to: T(halt) + 70 * MIN, kind: 'missing' }])
      expect(w.expectedBars).toBe(40) // the halt is not expected data
    }
  })

  it('weekend: Friday 17:00 ET to Sunday 18:00 ET is closed, across the DST change weekend too', () => {
    // 2026-11-01 is the Sunday DST ends (Sunday open 18:00 EST = 23:00 UTC)
    expect(scheduledClosed(T('2026-10-30T20:59:00Z'))).toBe(false) // Fri 16:59 EDT
    expect(scheduledClosed(T('2026-10-30T21:00:00Z'))).toBe(true) // Fri 17:00 EDT
    expect(scheduledClosed(T('2026-10-31T15:00:00Z'))).toBe(true) // Saturday
    expect(scheduledClosed(T('2026-11-01T22:59:00Z'))).toBe(true) // Sun 17:59 EST
    expect(scheduledClosed(T('2026-11-01T23:00:00Z'))).toBe(false) // Sun 18:00 EST: open
    // spring forward: 2026-03-08, Sunday open 18:00 EDT = 22:00 UTC
    expect(scheduledClosed(T('2026-03-08T21:59:00Z'))).toBe(true)
    expect(scheduledClosed(T('2026-03-08T22:00:00Z'))).toBe(false)
  })

  it('"no trades" only inside delivered coverage of a bars-only-on-trades provider; at the coverage edge it becomes "missing"', () => {
    const a = T('2026-10-16T13:30:00Z')
    const bars = flat(a, 10).filter((_, i) => i !== 4 && i !== 9) // minute 4 inside, minute 9 is the last covered minute
    const s = ser('ESZ6', bars, { barsOnlyOnTrades: true, coverage: [{ from: a, to: a + 10 * MIN }] })
    const w = windowBars(s, a, a + 12 * MIN)
    expect(w.gaps).toEqual([
      { from: a + 4 * MIN, to: a + 5 * MIN, kind: 'no-trades' },
      { from: a + 9 * MIN, to: a + 10 * MIN, kind: 'no-trades' },
      { from: a + 10 * MIN, to: a + 12 * MIN, kind: 'missing' },
    ])
    expect(w.completeness).toBeCloseTo(10 / 12)
    // the same absent minutes WITHOUT the provider declaration are missing data, not "no trades"
    expect(windowBars(ser('ESZ6', bars), a, a + 10 * MIN).gaps.every((g) => g.kind === 'missing')).toBe(true)
  })

  it('a missing run that reaches the halt is split: missing up to 17:00 ET, closed after; nothing is interpolated', () => {
    const a = T('2026-10-14T20:30:00Z') // 16:30 EDT
    const s = ser('ESZ6', flat(a, 20))
    const w = windowBars(s, a, a + 60 * MIN)
    expect(w.gaps).toEqual([{ from: a + 20 * MIN, to: a + 30 * MIN, kind: 'missing' }, { from: a + 30 * MIN, to: a + 60 * MIN, kind: 'closed' }])
    expect(w.bars).toHaveLength(20)
  })

  it('5-minute bars from a quiet stretch: partial only when the absent minutes are unexplained', () => {
    const a = T('2026-10-16T13:30:00Z')
    const bars = flat(a, 10).filter((_, i) => i !== 1)
    expect(aggregate(ser('ESZ6', bars), 5).bars[0]).toMatchObject({ minutes: 4, partial: true })
    const covered = aggregate(ser('ESZ6', bars, { barsOnlyOnTrades: true, coverage: [{ from: a, to: a + 10 * MIN }] }), 5).bars[0]
    expect(covered.minutes).toBe(4)
    expect(covered.partial).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------------------------------------------------
describe('replay: no look-ahead at any decision time', () => {
  const a = T('2026-10-16T13:30:00Z')
  const s1 = syntheticSeries({ contract: 'ESZ6', fromMs: a, toMs: a + 45 * MIN, startPrice: 6800, seed: 7, gaps: [{ from: a + 20 * MIN, to: a + 23 * MIN }] })
  const trip = labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:58:45', sym: 'ESZ6', px: 6800, out: 6801 })]).lab.trips[0]
  const marks = fillMarkers(trip)

  it('every second of the window: only CLOSED bars and fills at or before it; nothing hidden is ever shown later out of order', () => {
    for (const s of [s1, aggregate(s1, 5)]) {
      const step = s.interval * MIN
      let prevBars = 0, prevMarks = 0
      for (let d = a - MIN; d <= a + 46 * MIN; d += 1000) {
        const r = replayAt(s, marks, d)
        expect(r.bars.every((b) => b.t + step <= d)).toBe(true)
        expect(r.markers.every((m) => m.t <= d)).toBe(true)
        expect(r.bars.length + r.hiddenBars).toBe(s.bars.length)
        expect(r.bars.length).toBeGreaterThanOrEqual(prevBars) // knowledge only grows
        expect(r.markers.length).toBeGreaterThanOrEqual(prevMarks)
        expect(r.bars).toEqual(s.bars.slice(0, r.bars.length)) // a prefix: no later bar before an earlier one
        prevBars = r.bars.length; prevMarks = r.markers.length
      }
    }
  })

  it('boundaries: a bar appears exactly when it closes; the fill second counts; the bar holding the fill stays hidden', () => {
    expect(replayAt(s1, [], a + 5 * MIN - 1).bars).toHaveLength(4)
    expect(replayAt(s1, [], a + 5 * MIN).bars).toHaveLength(5)
    const entry = marks[0].t // 09:41:12 ET
    const r = replayAt(s1, marks, entry)
    expect(r.markers.map((m) => m.t)).toEqual([entry])
    expect(r.bars.at(-1).t + MIN).toBeLessThanOrEqual(entry)
    expect(r.bars.some((b) => b.t === entry - (entry % MIN))).toBe(false) // the 09:41 bar was still forming
    // 5-minute view: the 09:40–09:45 bar is hidden until 09:45 even though four of its minutes had closed
    const r5 = replayAt(aggregate(s1, 5), marks, a + 14 * MIN)
    expect(r5.bars.at(-1).t).toBe(a + 5 * MIN)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
describe('local candle-file validation (session only; nothing stored)', () => {
  const a = T('2026-10-16T13:30:00Z')
  const good = ser('ESZ6', flat(a, 5))
  const pack = (series, over = {}) => JSON.stringify({ kind: 'trading-cockpit/candle-pack', version: 1, createdAt: '2026-10-18T00:00:00Z', series, ...over })

  it('a clean pack round-trips', () => {
    const r = parseCandlePack(buildCandlePack([good]))
    expect(r.ok).toBe(true)
    expect(r.series[0].bars).toEqual(good.bars)
  })

  it('refuses whole files that are not packs, newer versions, empty, truncated or oversized', () => {
    expect(parseCandlePack(pack([good]).slice(0, -3)).errors[0]).toMatch(/not JSON/)
    expect(parseCandlePack(pack([good], { kind: 'trading-cockpit/trading-history-archive' })).errors[0]).toMatch(/not a candle pack/)
    expect(parseCandlePack(pack([good], { version: 2 })).errors[0]).toMatch(/unsupported candle pack version 2/)
    expect(parseCandlePack(pack([])).errors[0]).toMatch(/no series/)
    expect(parseCandlePack('x'.repeat(20_000_001)).errors[0]).toMatch(/larger than 20 MB/)
    expect(parseCandlePack(null).ok).toBe(false)
  })

  it('refuses any series with off-grid prices, implausible times, bad OHLC, a continuous symbol or an unaccepted entitlement', () => {
    const bad = (mut) => { const s = JSON.parse(JSON.stringify(good)); mut(s); return parseCandlePack(pack([s])) }
    expect(bad((s) => { s.bars[2].c = 6800.13 }).errors[0]).toMatch(/tick grid/)
    expect(bad((s) => { for (const b of s.bars) b.t = Math.floor(b.t / 1000 / 60) * 60 }).errors[0]).toMatch(/plausible bar time|boundary/) // seconds, not ms
    expect(bad((s) => { s.bars[1].h = s.bars[1].l - 1 }).errors[0]).toMatch(/high\/low/)
    expect(bad((s) => { s.bars[3].t = s.bars[2].t }).errors[0]).toMatch(/strictly increasing/)
    expect(bad((s) => { s.instrument.contract = 'ES1!' }).errors[0]).toMatch(/exact contract/)
    expect(bad((s) => { s.instrument.root = 'MES' }).errors[0]).toMatch(/root MES does not match/)
    expect(bad((s) => { s.entitlement = 'provider-session' }).errors[0]).toMatch(/not accepted in a pack/)
    expect(bad((s) => { s.timezone = 'America/New_York' }).errors[0]).toMatch(/UTC/)
    expect(bad((s) => { s.bars[0].v = -1 }).errors[0]).toMatch(/volume/)
    expect(bad((s) => { s.coverage = [{ from: a, to: a + 5 * MIN }] }).errors[0]).toMatch(/barsOnlyOnTrades/)
  })

  it('two series of the same contract over the same minutes are refused (two answers for one bar); other contracts may overlap', () => {
    const twin = ser('ESZ6', flat(a + 2 * MIN, 5, 6801))
    expect(parseCandlePack(pack([good, twin])).errors[0]).toMatch(/two ESZ6 series cover the same minutes/)
    expect(parseCandlePack(pack([good, ser('ESZ6', flat(a + 5 * MIN, 5))])).ok).toBe(true) // adjacent, not overlapping
    expect(parseCandlePack(pack([good, ser('ESH7', flat(a, 5, 6850))])).ok).toBe(true)
  })

  it('a pack never changes what it was given: the validated series are the ones in the file', () => {
    const text = buildCandlePack([good])
    const r = parseCandlePack(text)
    expect(JSON.stringify(r.series)).toBe(JSON.stringify(JSON.parse(text).series))
    expect(validateSeries(r.series[0]).ok).toBe(true)
  })
})
