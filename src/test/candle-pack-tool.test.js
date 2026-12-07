// Offline candle-pack builder (tools/candles/pack-from-response.mjs): SYNTHETIC Databento-shaped records only (invented
// prices in the documented DBN JSON encoding), run through the app's own adapter. No network, no key, nothing written.
import { describe, it, expect } from 'vitest'
import { buildPack, planText, requestOf } from '../../tools/candles/pack-from-response.mjs'
import { buildRequestFile, parseCandlePack, seriesForTrip, OHLCV_1M_RTYPE } from '../review/candlePack.js'
import { syntheticSeries } from '../review/candles.js'

const trip = { tripKey: 'k', symbol: 'ESZ6', entryMs: Date.parse('2026-10-16T13:41:12Z'), exitMs: Date.parse('2026-10-16T13:47:40Z') }
const reqFile = buildRequestFile([trip], { createdAt: '2026-10-20T00:00:00.000Z' })
const q = requestOf(reqFile, 0)
const ID = '42140864' // invented instrument id
const symbology = JSON.stringify({ mappings: [{ raw_symbol: 'ESZ6', intervals: [{ start_date: '2026-10-01', end_date: '2026-11-01', symbol: ID }] }] })
const fx = (p) => String(BigInt(Math.round(p * 4)) * 250000000n) // price -> 1e-9 fixed point on the 0.25 grid
const recordsFor = (from, to, { id = ID, skip = [] } = {}) => syntheticSeries({ contract: 'ESZ6', fromMs: from, toMs: to, startPrice: 6800, seed: 3 }).bars
  .filter((b) => !skip.includes(b.t))
  .map((b) => JSON.stringify({ hd: { ts_event: String(BigInt(b.t) * 1000000n), rtype: OHLCV_1M_RTYPE, publisher_id: 1, instrument_id: Number(id) }, open: fx(b.o), high: fx(b.h), low: fx(b.l), close: fx(b.c), volume: String(b.v ?? 10) }))
  .join('\n')

describe('offline candle-pack builder', () => {
  it('the plan names exactly what to download: one exact contract by raw_symbol, the request minutes, raw integers', () => {
    const t = planText(reqFile)
    expect(t).toMatch(/symbols=ESZ6/)
    expect(t).toMatch(/stype_in=raw_symbol/)
    expect(t).toMatch(/schema=ohlcv-1m/)
    expect(t).toMatch(/pretty_px=false pretty_ts=false/)
    expect(t).toMatch(/req-0\.ndjson/)
    expect(t).not.toMatch(/key|password|token/i)
  })

  it('a valid saved response becomes a pack the Lab accepts, for the trade’s own contract, minutes not traded left out', () => {
    const from = Date.parse(q.start), to = Date.parse(q.end)
    const quiet = from + 3 * 60000 // a minute with no trades prints no record
    const r = buildPack(reqFile, [{ ndjson: recordsFor(from, to, { skip: [quiet] }), symbology }], { licence: 'synthetic test', createdAt: '2026-10-20T00:00:00.000Z' })
    expect(r.ok).toBe(true)
    const p = parseCandlePack(r.pack)
    expect(p.ok).toBe(true)
    const pick = seriesForTrip(p.series, trip)
    expect(pick.series.instrument.contract).toBe('ESZ6')
    expect(pick.series.entitlement).toBe('licensed-local')
    expect(pick.series.bars.some((b) => b.t === quiet)).toBe(false)
    expect(pick.series.bars.every((b) => b.o % 0.25 === 0))
  })

  it('refuses the whole build for another contract’s records, a missing response, bad JSON or scaled prices — nothing partial', () => {
    const from = Date.parse(q.start), to = Date.parse(q.end)
    expect(buildPack(reqFile, [{ ndjson: recordsFor(from, to, { id: '999' }), symbology }]).errors.join(' ')).toMatch(/another contract is never mixed in/)
    expect(buildPack(reqFile, []).errors).toEqual(['request 0: no saved response'])
    expect(buildPack(reqFile, [{ ndjson: '{oops', symbology }]).errors[0]).toMatch(/line 1: not JSON/)
    const scaled = recordsFor(from, to).replace(/"open":"(\d+)"/, '"open":6800.25')
    expect(buildPack(reqFile, [{ ndjson: scaled, symbology }]).errors.join(' ')).toMatch(/not a fixed-point integer/)
  })

  it('refuses a file that is not a Lab request file', () => {
    expect(() => requestOf({ kind: 'x' }, 0)).toThrow(/not a candle request file/)
  })

  it('more requests than the pack size policy allows: no pack is written, the reason names the limit', () => {
    // 201 trades two hours apart (separate request windows) -> 201 series, one over MAX_PACK_SERIES
    const t0 = Date.parse('2026-09-21T13:30:00Z')
    const trips = Array.from({ length: 201 }, (_, i) => ({ tripKey: `k${i}`, symbol: 'ESZ6', entryMs: t0 + i * 7200000, exitMs: t0 + i * 7200000 + 300000 }))
    const big = buildRequestFile(trips, { createdAt: '2026-10-20T00:00:00.000Z' })
    expect(big.requests).toHaveLength(201)
    const sym = JSON.stringify({ mappings: [{ raw_symbol: 'ESZ6', intervals: [{ start_date: '2026-09-01', end_date: '2026-11-01', symbol: ID }] }] })
    const parts = big.requests.map((_, i) => { const qq = requestOf(big, i); return { ndjson: recordsFor(Date.parse(qq.start), Date.parse(qq.end)), symbology: sym } })
    const r = buildPack(big, parts, { createdAt: '2026-10-20T00:00:00.000Z' })
    expect(r.ok).toBe(false)
    expect(r.pack).toBeUndefined()
    expect(r.errors[0]).toMatch(/201 series; the limit is 200 — split it into smaller packs/)
  })
})
