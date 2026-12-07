// Candle adapter (pure half) on SYNTHETIC data. The "Databento" records here are INVENTED in the shape of the public
// DBN JSON encoding (1e-9 fixed-point price strings, nanosecond timestamp strings) — no real response, no key, no
// network. Instrument ids are invented too.
import { describe, it, expect } from 'vitest'
import { buildRequestFile, databentoToSeries, buildCandlePack, parseCandlePack, seriesForTrip, instrumentIdOn, OHLCV_1M_RTYPE } from './candlePack.js'
import { windowBars, replayAt, fillMarkers, validateSeries } from './candles.js'
import { builder, labOf } from '../test/fixtures/review/perfFixtures.js'

const MIN = 60000
const T0 = Date.parse('2026-10-16T13:30:00Z') // 09:30 ET
const ID_Z6 = '4200001', ID_H7 = '4200002' // invented
const MAPPINGS = [
  { raw_symbol: 'ESZ6', intervals: [{ start_date: '2026-10-15', end_date: '2026-10-17', symbol: ID_Z6 }] },
  { raw_symbol: 'ESH7', intervals: [{ start_date: '2026-10-15', end_date: '2026-10-17', symbol: ID_H7 }] },
]
const REQ = { dataset: 'GLBX.MDP3', schema: 'ohlcv-1m', stype_in: 'raw_symbol', symbols: 'ESZ6', start: new Date(T0).toISOString(), end: new Date(T0 + 30 * MIN).toISOString() }
const fx = (p) => String(BigInt(Math.round(p * 4)) * 250000000n) // price -> 1e-9 fixed-point string
const rec = (t, o, h, l, c, v = 10, id = ID_Z6) => ({ hd: { ts_event: String(BigInt(t) * 1000000n), rtype: OHLCV_1M_RTYPE, publisher_id: 1, instrument_id: Number(id) }, open: fx(o), high: fx(h), low: fx(l), close: fx(c), volume: String(v) })
// 30 minutes with trades in every minute except 09:47 and 09:48 (nothing traded: no bar printed)
const RECORDS = Array.from({ length: 30 }, (_, i) => i).filter((i) => i !== 17 && i !== 18)
  .map((i) => rec(T0 + i * MIN, 6800 + i * 0.25, 6800.75 + i * 0.25, 6799.5 + i * 0.25, 6800.25 + i * 0.25, 5 + i))
const convert = (over = {}) => databentoToSeries({ request: REQ, records: RECORDS, mappings: MAPPINGS, retrievedAt: '2026-10-17T20:00:00Z', costQuotedUsd: 0.0001, licence: 'Databento historical, internal use (to confirm with support)', ...over })

describe('request file (what a fetch tool would quote): contracts and times only', () => {
  it('merged windows per exact contract; no prices, P&L or account', () => {
    const b = builder()
    const { lab } = labOf([
      b.trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 6800, out: 6814.5, sym: 'ESZ6' }),
      b.trade({ day: '10/16/2026', entry: '09:55:00', exit: '09:58:00', px: 6810, out: 6812, sym: 'ESZ6' }),
      b.trade({ day: '10/16/2026', entry: '13:00:00', exit: '13:02:00', px: 6820, out: 6818, sym: 'MESZ6' }),
    ], { accountLabel: 'Eval A' })
    const f = buildRequestFile(lab.trips, { createdAt: '2026-10-18T00:00:00Z' })
    expect(f.requests).toEqual([
      { symbol: 'ESZ6', start: '2026-10-16T13:11:00.000Z', end: '2026-10-16T14:18:00.000Z', minutes: 67 },
      { symbol: 'MESZ6', start: '2026-10-16T16:30:00.000Z', end: '2026-10-16T17:22:00.000Z', minutes: 52 },
    ])
    const text = JSON.stringify(f)
    for (const leak of ['Eval A', '6800', '6814', 'gross', 'pnl', 'qty', 'tripKey', '910000']) expect(text).not.toContain(leak)
  })
})

describe('Databento ohlcv-1m -> CandleSeries', () => {
  it('converts exactly: nanoseconds to ms, fixed-point prices scaled once, volume kept', () => {
    const r = convert()
    expect(r.ok).toBe(true)
    const s = r.series
    expect(validateSeries(s).ok).toBe(true)
    expect(s.instrument).toEqual({ root: 'ES', contract: 'ESZ6' })
    expect(s.entitlement).toBe('licensed-local')
    expect(s.barsOnlyOnTrades).toBe(true)
    expect(s.coverage).toEqual([{ from: T0, to: T0 + 30 * MIN }])
    expect(s.bars).toHaveLength(28)
    expect(s.bars[0]).toEqual({ t: T0, o: 6800, h: 6800.75, l: 6799.5, c: 6800.25, v: 5 })
    expect(s.bars[27]).toEqual({ t: T0 + 29 * MIN, o: 6807.25, h: 6808, l: 6806.75, c: 6807.5, v: 34 })
    expect(s.provenance).toMatchObject({ source: 'Databento GLBX.MDP3 ohlcv-1m, raw_symbol ESZ6', costQuotedUsd: 0.0001 })
  })

  it('a quiet minute is labelled "no trades", never filled; outside the delivered range stays "no data"', () => {
    const s = convert().series
    const w = windowBars(s, T0 - 5 * MIN, T0 + 30 * MIN)
    expect(w.gaps).toEqual([
      { from: T0 - 5 * MIN, to: T0, kind: 'missing' },
      { from: T0 + 17 * MIN, to: T0 + 19 * MIN, kind: 'no-trades' },
    ])
    expect(w.bars).toHaveLength(28)
  })

  it('replay on a converted series shows only bars closed at the decision time', () => {
    const s = convert().series
    const r = replayAt(s, [], T0 + 10 * MIN + 30000)
    expect(r.bars.map((b) => b.t)).toEqual(Array.from({ length: 10 }, (_, i) => T0 + i * MIN))
    expect(r.hiddenBars).toBe(18)
  })

  it('refuses every unsafe input — whole response, never a partial series', () => {
    const bad = (over, re) => { const r = convert(over); expect(r.ok).toBe(false); expect(r.errors.join(' | ')).toMatch(re) }
    bad({ request: { ...REQ, stype_in: 'continuous', symbols: 'ES.c.0' } }, /raw_symbol/)
    bad({ request: { ...REQ, stype_in: 'parent', symbols: 'ES.FUT' } }, /raw_symbol/)
    bad({ request: { ...REQ, symbols: 'ESZ6,ESH7' } }, /exactly one/)
    bad({ request: { ...REQ, schema: 'ohlcv-1s' } }, /ohlcv-1m/)
    bad({ request: { ...REQ, dataset: 'XNAS.ITCH' } }, /GLBX/)
    bad({ records: [...RECORDS, rec(T0 + 17 * MIN, 6810, 6811, 6809, 6810, 3, ID_H7)] }, /instrument 4200002 is not ESZ6/)
    bad({ records: [{ ...RECORDS[0], open: '6800.25' }] }, /not a fixed-point integer/)
    bad({ records: [{ ...RECORDS[0], open: String(6800_100_000_000n) }] }, /not on the 0.25 tick grid/)
    bad({ records: [{ ...RECORDS[0], open: '9223372036854775807' }] }, /undefined/)
    bad({ records: [{ ...RECORDS[0], hd: { ...RECORDS[0].hd, ts_event: String(BigInt(T0 + 30000) * 1000000n) } }] }, /whole minute/)
    bad({ records: [rec(T0 + 30 * MIN, 6800, 6801, 6799, 6800)] }, /outside the requested range/)
    bad({ records: [RECORDS[0], RECORDS[0]] }, /a second bar/)
    bad({ records: [{ ...RECORDS[0], hd: { ...RECORDS[0].hd, rtype: 32 } }] }, /not an ohlcv-1m record/)
    bad({ mappings: [] }, /no symbology mapping/)
    bad({ records: [rec(T0, 6800, 6799, 6801, 6800)] }, /high\/low do not contain/)
  })

  it('symbology is resolved per date (an id is valid only inside its interval)', () => {
    const m = [{ raw_symbol: 'ESZ6', intervals: [{ start_date: '2026-10-15', end_date: '2026-10-16', symbol: '1' }, { start_date: '2026-10-16', end_date: '2026-10-17', symbol: '2' }] }]
    expect(instrumentIdOn(m, 'ESZ6', '2026-10-15')).toBe('1')
    expect(instrumentIdOn(m, 'ESZ6', '2026-10-16')).toBe('2')
    expect(instrumentIdOn(m, 'ESZ6', '2026-10-17')).toBeNull()
    expect(instrumentIdOn(m, 'ESH7', '2026-10-16')).toBeNull()
  })
})

describe('candle pack (session only) and the exact-contract match', () => {
  const trip = () => {
    const { lab } = labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 2, px: 6800, out: 6814.5, sym: 'ESZ6' })])
    return lab.trips[0]
  }
  it('round trip; every series re-validated on import; only licensed-local or synthetic', () => {
    const s = convert().series
    const p = parseCandlePack(buildCandlePack([s], { createdAt: '2026-10-18T00:00:00Z' }))
    expect(p.ok).toBe(true)
    expect(p.series[0]).toEqual(s)
    const tampered = JSON.parse(buildCandlePack([s]))
    tampered.series[0].bars[3].h = 1
    expect(parseCandlePack(JSON.stringify(tampered)).errors[0]).toMatch(/series 0: bar 3: high\/low/)
    expect(parseCandlePack(JSON.stringify({ ...JSON.parse(buildCandlePack([s])), series: [{ ...s, entitlement: 'unknown' }] })).errors[0]).toMatch(/not accepted/)
    expect(parseCandlePack('{"kind":"x"}').ok).toBe(false)
    expect(parseCandlePack(JSON.stringify({ kind: 'trading-cockpit/candle-pack', version: 2, series: [s] })).errors[0]).toMatch(/version 2/)
  })
  it('the trade gets its own contract or nothing — never another month, never a series that misses it', () => {
    const t = trip()
    const z6 = convert().series
    const h7 = { ...z6, instrument: { root: 'ES', contract: 'ESH7' } }
    expect(seriesForTrip([h7, z6], t).series).toBe(z6)
    expect(seriesForTrip([h7], t).reason).toMatch(/no candles for ESZ6 in this candle file \(it holds ESH7; another contract is never substituted\)/)
    const early = { ...z6, coverage: [{ from: T0, to: T0 + 10 * MIN }], bars: z6.bars.slice(0, 10) }
    expect(seriesForTrip([early], t).reason).toMatch(/do not cover/)
    // fill overlays still come from the trade's own legs
    expect(fillMarkers(t).map((m) => [m.side, m.qty, m.price, m.role])).toEqual([['buy', 2, 6800, 'open'], ['sell', 2, 6814.5, 'close']])
  })
})

describe('seriesForTrip: 1-minute bars only (S5 audit)', () => {
  it('a 5-minute series of the right contract is never used for the chart', async () => {
    const { syntheticSeries, aggregate } = await import('./candles.js')
    const from = Date.parse('2026-10-16T13:00:00Z'), to = Date.parse('2026-10-16T15:00:00Z')
    const one = syntheticSeries({ contract: 'ESZ6', fromMs: from, toMs: to, startPrice: 6800, seed: 5 })
    const five = { ...aggregate(one, 5), coverage: [{ from, to }] }
    const trip = { symbol: 'ESZ6', entryMs: from + 30 * 60000, exitMs: from + 40 * 60000 }
    expect(seriesForTrip([five], trip).reason).toMatch(/5-minute bars; 1-minute bars are needed/)
    expect(seriesForTrip([five, one], trip).series.interval).toBe(1)
  })
})
