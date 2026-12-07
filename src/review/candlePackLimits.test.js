// Candle-pack size policy (S5 final gate 2026-10-20): realistic trading windows load in full; an oversized pack is
// refused WHOLE with its count and the limit — never truncated, never partly loaded. SYNTHETIC candles only.
import { describe, it, expect } from 'vitest'
import { buildCandlePack, parseCandlePack, seriesForTrip, MAX_PACK_BARS, MAX_PACK_SERIES, MAX_PACK_CHARS } from './candlePack.js'
import { syntheticSeries } from './candles.js'

const MIN = 60000, H = 3600000, DAY = 24 * H
// the CME Globex session for a trading day: 18:00 ET the evening before -> 17:00 ET (22:00 UTC -> 21:00 UTC in EDT)
const sessionOf = (dayUtc) => ({ from: dayUtc - 2 * H, to: dayUtc + 21 * H })
const SEP1 = Date.UTC(2026, 4, 1) // Fri 2026-05-01 (80 weekdays from here end before today: bar times must not be in the future)
const weekdays = (n) => { const out = []; for (let d = SEP1; out.length < n; d += DAY) { const w = new Date(d).getUTCDay(); if (w >= 1 && w <= 5) out.push(d) } return out }
const sessionSeries = (days, contract = 'ESZ6') => days.map((d, i) => { const s = sessionOf(d); return syntheticSeries({ contract, fromMs: s.from, toMs: s.to, startPrice: 6500, seed: 11 + i }) })
const bars = (list) => list.reduce((a, s) => a + s.bars.length, 0)
const trip = (entryMs, exitMs, symbol = 'ESZ6') => ({ symbol, entryMs, exitMs })

describe('candle pack size policy', () => {
  it('one full 23-hour session loads in full (every minute bar kept)', () => {
    const list = sessionSeries(weekdays(1))
    const r = parseCandlePack(buildCandlePack(list, { createdAt: '2026-10-20T00:00:00.000Z' }))
    expect(r.ok).toBe(true)
    expect(bars(r.series)).toBe(bars(list))
    expect(bars(list)).toBeGreaterThan(1300) // 23 h minus the scheduled halt
  })

  it('a month of full sessions (about 30,000 candles) loads in full, and each trade gets its own day', () => {
    const days = weekdays(22)
    const list = sessionSeries(days)
    const text = buildCandlePack(list, { createdAt: '2026-10-20T00:00:00.000Z' })
    expect(text.length).toBeLessThan(MAX_PACK_CHARS)
    const t0 = performance.now()
    const r = parseCandlePack(text)
    const ms = performance.now() - t0
    expect(r.ok).toBe(true)
    expect(bars(r.series)).toBe(bars(list))
    expect(bars(list)).toBeGreaterThan(28000)
    expect(ms).toBeLessThan(5000) // generous for CI; measured locally in the gate report
    const d = days[10], hit = seriesForTrip(r.series, trip(d + 14 * H + 3 * MIN, d + 14 * H + 40 * MIN))
    expect(hit.series.bars[0].t).toBe(sessionOf(d).from)
  })

  it(`exactly ${MAX_PACK_BARS.toLocaleString('en-US')} candles is accepted; one more is refused whole with the count and the limit`, () => {
    const list = sessionSeries(weekdays(80))
    expect(bars(list)).toBeGreaterThan(MAX_PACK_BARS)
    // the TEST cuts whole sessions plus part of one so the pack holds exactly the limit (the parser never trims)
    const fit = list.filter((_, i) => bars(list.slice(0, i + 1)) <= MAX_PACK_BARS)
    const room = MAX_PACK_BARS - bars(fit)
    const atLimit = [...fit, { ...list[fit.length], bars: list[fit.length].bars.slice(0, room) }]
    expect(bars(atLimit)).toBe(MAX_PACK_BARS)
    const ok = parseCandlePack(buildCandlePack(atLimit))
    expect(ok.ok).toBe(true)
    expect(bars(ok.series)).toBe(MAX_PACK_BARS)
    const over = [...fit, { ...list[fit.length], bars: list[fit.length].bars.slice(0, room + 1) }]
    // the builder refuses to write it …
    expect(() => buildCandlePack(over)).toThrow(/100,001 candles; the limit is 100,000 — split it/)
    // … and a pack written elsewhere is refused on import, with nothing loaded
    const r = parseCandlePack(JSON.stringify({ kind: 'trading-cockpit/candle-pack', version: 1, createdAt: 'x', series: over }))
    expect(r).toEqual({ ok: false, errors: ['the pack holds 100,001 candles; the limit is 100,000 — split it into smaller packs (for example one per month)'] })
    expect(r.series).toBeUndefined()
  })

  it(`more than ${MAX_PACK_SERIES} series is refused whole`, () => {
    const one = syntheticSeries({ contract: 'ESZ6', fromMs: SEP1 + 14 * H, toMs: SEP1 + 14 * H + 2 * MIN, startPrice: 6500 })
    const list = Array.from({ length: MAX_PACK_SERIES + 1 }, (_, i) => ({ ...one, bars: one.bars.map((b) => ({ ...b, t: b.t + i * 10 * MIN })) }))
    const r = parseCandlePack(JSON.stringify({ kind: 'trading-cockpit/candle-pack', version: 1, createdAt: 'x', series: list }))
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/201 series; the limit is 200/)
    expect(parseCandlePack(JSON.stringify({ kind: 'trading-cockpit/candle-pack', version: 1, createdAt: 'x', series: list.slice(0, MAX_PACK_SERIES) })).ok).toBe(true)
  })

  it('a file over 20 MB is refused before parsing', () => {
    expect(parseCandlePack(' '.repeat(MAX_PACK_CHARS + 1))).toEqual({ ok: false, errors: ['not a candle pack, or larger than 20 MB'] })
  })

})
