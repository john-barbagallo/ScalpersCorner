// Candle model (V1.1 workstream E prototype) — chart-data and timestamp correctness on SYNTHETIC data.
import { describe, it, expect } from 'vitest'
import { validateSeries, contractMismatch, aggregate, tradeWindow, windowBars, fillMarkers, replayAt, scheduledClosed, etClock, syntheticSeries } from './candles.js'
import { builder, labOf } from '../test/fixtures/review/perfFixtures.js'

const MIN = 60000
const T = (iso) => Date.parse(iso)
const bar = (iso, o, h, l, c, v = 10) => ({ t: T(iso), o, h, l, c, v })
const series = (bars, extra = {}) => ({
  provider: { id: 'synthetic', name: 'test' }, instrument: { root: 'ES', contract: 'ESH6' }, interval: 1, timezone: 'UTC',
  bars, provenance: { source: 'test' }, entitlement: 'synthetic', cache: { status: 'none', at: null }, ...extra,
})

describe('validateSeries — no fabricated or ambiguous data is drawn', () => {
  it('accepts a clean exact-contract 1-minute series', () => {
    expect(validateSeries(series([bar('2026-03-03T15:00:00Z', 5000, 5001, 4999, 5000.5), bar('2026-03-03T15:01:00Z', 5000.5, 5002, 5000, 5001)])).ok).toBe(true)
  })
  it.each([
    ['continuous symbol', { instrument: { root: 'ES', contract: 'ES.c.0' } }, /exact contract/],
    ['local time zone', { timezone: 'America/New_York' }, /UTC/],
    ['unknown entitlement', { entitlement: undefined }, /entitlement/],
    ['no provider', { provider: {} }, /provider/],
    ['3-minute bars', { interval: 3 }, /interval/],
  ])('rejects %s', (_, extra, re) => {
    const r = validateSeries(series([bar('2026-03-03T15:00:00Z', 1, 1, 1, 1)], extra))
    expect(r.ok).toBe(false)
    expect(r.errors.join(' ')).toMatch(re)
  })
  it('rejects unsorted, misaligned and impossible bars', () => {
    expect(validateSeries(series([bar('2026-03-03T15:01:00Z', 1, 1, 1, 1), bar('2026-03-03T15:00:00Z', 1, 1, 1, 1)])).errors.join()).toMatch(/strictly increasing/)
    expect(validateSeries(series([{ t: T('2026-03-03T15:00:30Z'), o: 1, h: 1, l: 1, c: 1, v: 1 }])).errors.join()).toMatch(/boundary/)
    expect(validateSeries(series([bar('2026-03-03T15:00:00Z', 5000, 4999, 4998, 5000)])).errors.join()).toMatch(/high\/low/)
    expect(validateSeries(series([{ ...bar('2026-03-03T15:00:00Z', 1, 1, 1, 1), c: NaN }])).errors.join()).toMatch(/not a number/)
  })
  it('never substitutes another contract', () => {
    expect(contractMismatch(series([]), { symbol: 'ESH6' })).toBeNull()
    expect(contractMismatch(series([], { instrument: { root: 'ES', contract: 'ESM6' } }), { symbol: 'ESH6' })).toMatch(/never substituted/)
    expect(contractMismatch(series([], { instrument: { root: 'MES', contract: 'MESH6' } }), { symbol: 'ESH6' })).toMatch(/MESH6/)
  })
})

describe('aggregate 1 -> 5 minutes', () => {
  it('OHLCV from the minutes present; a slot with missing minutes is flagged partial, never padded', () => {
    const s = series([
      bar('2026-03-03T15:00:00Z', 10, 12, 9, 11, 5), bar('2026-03-03T15:01:00Z', 11, 13, 10, 12, 5), bar('2026-03-03T15:02:00Z', 12, 12, 8, 9, 5),
      bar('2026-03-03T15:03:00Z', 9, 10, 9, 10, 5), bar('2026-03-03T15:04:00Z', 10, 11, 10, 10.5, 5),
      bar('2026-03-03T15:05:00Z', 10.5, 11, 10, 10.25, 5), bar('2026-03-03T15:07:00Z', 10.25, 10.5, 9.75, 10, 5), // 15:06, 15:08, 15:09 missing
    ])
    const a = aggregate(s, 5)
    expect(a.interval).toBe(5)
    expect(a.bars).toEqual([
      { t: T('2026-03-03T15:00:00Z'), o: 10, h: 13, l: 8, c: 10.5, v: 25, minutes: 5 },
      { t: T('2026-03-03T15:05:00Z'), o: 10.5, h: 11, l: 9.75, c: 10, v: 10, minutes: 2, partial: true },
    ])
    expect(validateSeries(a).ok).toBe(true)
  })
  it('missing volume stays missing', () => {
    const a = aggregate(series([{ ...bar('2026-03-03T15:00:00Z', 1, 1, 1, 1), v: null }, bar('2026-03-03T15:01:00Z', 1, 1, 1, 1)]), 5)
    expect(a.bars[0].v).toBeNull()
  })
})

describe('windows, gaps and the exchange schedule (ET, DST)', () => {
  it('window: 25 min before entry, 15 min after exit, whole bars', () => {
    const w = tradeWindow({ entryMs: T('2026-03-03T15:10:20Z'), exitMs: T('2026-03-03T15:20:10Z') })
    expect([new Date(w.from).toISOString(), new Date(w.to).toISOString()]).toEqual(['2026-03-03T14:45:00.000Z', '2026-03-03T15:36:00.000Z'])
    const w5 = tradeWindow({ entryMs: T('2026-03-03T15:10:20Z'), exitMs: T('2026-03-03T15:20:10Z') }, { interval: 5 })
    expect(new Date(w5.to).toISOString()).toBe('2026-03-03T15:40:00.000Z')
  })
  it('scheduled halt 17:00–18:00 ET on both sides of DST, weekend close', () => {
    expect(scheduledClosed(T('2026-03-06T21:59:00Z'))).toBe(false) // Fri 16:59 EST
    expect(scheduledClosed(T('2026-03-06T22:00:00Z'))).toBe(true) // Fri 17:00 EST -> weekend
    expect(scheduledClosed(T('2026-03-08T21:30:00Z'))).toBe(true) // Sun 17:30 EDT: before the 18:00 open
    expect(scheduledClosed(T('2026-03-08T22:00:00Z'))).toBe(false) // Sun 18:00 EDT: open
    expect(scheduledClosed(T('2026-03-10T21:30:00Z'))).toBe(true) // Tue 17:30 EDT halt
    expect(scheduledClosed(T('2026-03-03T22:30:00Z'))).toBe(true) // Tue 17:30 EST halt
    expect(scheduledClosed(T('2026-03-03T23:00:00Z'))).toBe(false) // Tue 18:00 EST open
  })
  it('a missing run inside trading hours is a "missing" gap; the halt is "closed"; completeness ignores the halt', () => {
    const s = series([
      bar('2026-03-03T21:57:00Z', 1, 1, 1, 1), bar('2026-03-03T21:58:00Z', 1, 1, 1, 1), // 16:57, 16:58 EST; 16:59 missing
      bar('2026-03-03T23:00:00Z', 1, 1, 1, 1), // 18:00 EST reopen
    ])
    const w = windowBars(s, T('2026-03-03T21:57:00Z'), T('2026-03-03T23:01:00Z'))
    expect(w.gaps.map((g) => [g.kind, (g.to - g.from) / MIN])).toEqual([['missing', 1], ['closed', 60]])
    expect(w.expectedBars).toBe(4)
    expect(w.completeness).toBe(3 / 4)
  })
  it('ET axis labels follow DST', () => {
    expect(etClock(T('2026-03-06T15:00:00Z'))).toBe('10:00')
    expect(etClock(T('2026-03-09T14:00:00Z'))).toBe('10:00')
  })
})

describe('fills overlay from the reconstructed legs', () => {
  it('scale-in / scale-out: one marker per leg, opening vs closing', () => {
    const b = builder()
    const [a1, a2, x1, x2] = [b.next(), b.next(), b.next(), b.next()]
    const { lab } = labOf([
      b.lot({ buyId: a1, sellId: x1, buyPx: 5000, sellPx: 5003, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:05:00' }),
      b.lot({ buyId: a2, sellId: x2, buyPx: 5001, sellPx: 5004, buyTs: '03/03/2026 10:01:00', sellTs: '03/03/2026 10:07:00' }),
    ])
    const m = fillMarkers(lab.trips[0])
    expect(m.map((x) => [x.side, x.role, x.price, x.qty])).toEqual([['buy', 'open', 5000, 1], ['buy', 'open', 5001, 1], ['sell', 'close', 5003, 1], ['sell', 'close', 5004, 1]])
  })
  it('reversal: the crossing fill appears once in each trade, closing one and opening the other', () => {
    const b = builder()
    const [a, r, c] = [b.next(), b.next(), b.next()]
    const { lab } = labOf([
      b.lot({ buyId: a, sellId: r, buyPx: 5000, sellPx: 5004, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:02:00' }),
      b.lot({ buyId: c, sellId: r, buyPx: 5001, sellPx: 5004, buyTs: '03/03/2026 10:06:00', sellTs: '03/03/2026 10:02:00' }),
    ])
    const [longT, shortT] = [...lab.trips].sort((x, y) => x.entryMs - y.entryMs)
    expect(fillMarkers(longT).map((x) => [x.id, x.role])).toEqual([[a, 'open'], [r, 'close']])
    expect(fillMarkers(shortT).map((x) => [x.id, x.role])).toEqual([[r, 'open'], [c, 'close']])
  })
})

describe('replay never shows the future', () => {
  it('only bars CLOSED by the decision time, only fills at or before it — for any decision time', () => {
    const day = Date.UTC(2026, 2, 3)
    const s = syntheticSeries({ contract: 'ESH6', fromMs: day + 14 * 3600000, toMs: day + 16 * 3600000, startPrice: 5000, seed: 3 })
    const markers = [{ t: day + 15 * 3600000 + 10000 }, { t: day + 15 * 3600000 + 25 * MIN }]
    for (let d = day + 14 * 3600000; d <= day + 16 * 3600000; d += 17000) {
      const r = replayAt(s, markers, d)
      expect(r.bars.every((b) => b.t + MIN <= d)).toBe(true)
      expect(r.markers.every((m) => m.t <= d)).toBe(true)
      expect(r.bars.length + r.hiddenBars).toBe(s.bars.length)
    }
    // at exactly the entry second, the bar in progress (opened 15:00) is hidden
    const atEntry = replayAt(s, markers, day + 15 * 3600000 + 10000)
    expect(atEntry.bars[atEntry.bars.length - 1].t).toBe(day + 15 * 3600000 - MIN)
  })
  it('synthetic series is labelled synthetic and valid, skips the halt, honours requested gaps', () => {
    const day = Date.UTC(2026, 2, 3)
    const s = syntheticSeries({ contract: 'ESH6', fromMs: day + 21 * 3600000, toMs: day + 24 * 3600000, startPrice: 5000, gaps: [{ from: day + 23 * 3600000 + 10 * MIN, to: day + 23 * 3600000 + 12 * MIN }] })
    expect(s.entitlement).toBe('synthetic')
    expect(s.provider.name).toMatch(/not market data/)
    expect(validateSeries(s).ok).toBe(true)
    expect(s.bars.some((b) => scheduledClosed(b.t))).toBe(false)
    expect(s.bars.some((b) => b.t === day + 23 * 3600000 + 10 * MIN)).toBe(false)
  })
})

describe('chart review repairs (2026-10-17)', () => {
  it('L2/L3: quarterly months only, root must match, a null bar is an error not a crash', () => {
    const base = series([bar('2026-03-03T15:00:00Z', 1, 1, 1, 1)])
    expect(validateSeries({ ...base, instrument: { root: 'ES', contract: 'ESF6' } }).ok).toBe(false)
    expect(validateSeries({ ...base, instrument: { root: 'ES', contract: 'MESZ6' } }).errors.join()).toMatch(/does not match/)
    expect(validateSeries({ ...base, bars: [null, bar('2026-03-03T15:00:00Z', 1, 1, 1, 1)] }).errors.join()).toMatch(/not a bar/)
  })
  it('L4: the reversing fill is marked in both trades', () => {
    const b = builder()
    const [a, r, c] = [b.next(), b.next(), b.next()]
    const { lab } = labOf([
      b.lot({ buyId: a, sellId: r, buyPx: 5000, sellPx: 5004, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:02:00' }),
      b.lot({ buyId: c, sellId: r, buyPx: 5001, sellPx: 5004, buyTs: '03/03/2026 10:06:00', sellTs: '03/03/2026 10:02:00' }),
    ])
    const [l, s] = [...lab.trips].sort((x, y) => x.entryMs - y.entryMs)
    expect(fillMarkers(l).map((m) => m.reversal)).toEqual([false, true])
    expect(fillMarkers(s).map((m) => m.reversal)).toEqual([true, false])
  })
})

describe('planCandleRequests (cost planning; fetches nothing)', () => {
  it('30 before / 20 after per trade, merged per exact contract where windows overlap', async () => {
    const { planCandleRequests } = await import('./candles.js')
    const b = builder()
    const { lab } = labOf([
      b.trade({ day: '03/03/2026', entry: '10:00:00', exit: '10:05:00' }), // window 09:30–10:25
      b.trade({ day: '03/03/2026', entry: '10:20:00', exit: '10:30:00' }), // 09:50–10:50 overlaps -> one 09:30–10:50
      b.trade({ day: '03/03/2026', entry: '14:00:00', exit: '14:01:30' }), // 13:30–14:22 (rounded out)
      b.trade({ day: '03/03/2026', entry: '10:10:00', exit: '10:12:00', sym: 'MESH6' }), // other contract: separate
    ])
    const p = planCandleRequests(lab.trips)
    expect(p.requests.map((r) => [r.contract, etClock(r.from), etClock(r.to), r.minutes, r.trips])).toEqual([
      ['ESH6', '09:30', '10:50', 80, 2], ['ESH6', '13:30', '14:22', 52, 1], ['MESH6', '09:40', '10:32', 52, 1],
    ])
    expect([p.minutes, p.naiveMinutes]).toEqual([184, 55 + 60 + 52 + 52])
  })
})

describe('"no trades that minute" (providers that print bars only on trades) — never filled', () => {
  const base = (extra = {}) => series([
    bar('2026-03-03T15:00:00Z', 1, 1, 1, 1), bar('2026-03-03T15:01:00Z', 1, 1, 1, 1),
    // 15:02, 15:03 absent (quiet); 15:04 present; 15:05–15:06 absent OUTSIDE the delivered coverage
    bar('2026-03-03T15:04:00Z', 1, 1, 1, 1),
  ], { barsOnlyOnTrades: true, coverage: [{ from: T('2026-03-03T15:00:00Z'), to: T('2026-03-03T15:05:00Z') }], ...extra })
  it('absent minutes inside delivered coverage are "no-trades"; outside coverage they stay "missing"', () => {
    const w = windowBars(base(), T('2026-03-03T15:00:00Z'), T('2026-03-03T15:07:00Z'))
    expect(w.gaps.map((g) => [g.kind, (g.to - g.from) / MIN])).toEqual([['no-trades', 2], ['missing', 2]])
    expect(w.noTradeSlots).toBe(2)
    expect(w.completeness).toBe(5 / 7) // 3 bars + 2 no-trade slots delivered, of 7 expected
    expect(w.bars).toHaveLength(3) // nothing filled
  })
  it('without the provider declaration, every absent minute stays "missing"', () => {
    const w = windowBars(base({ barsOnlyOnTrades: undefined, coverage: undefined }), T('2026-03-03T15:00:00Z'), T('2026-03-03T15:05:00Z'))
    expect(w.gaps.map((g) => g.kind)).toEqual(['missing'])
  })
  it('a 5-minute bar whose absent minutes are explained as no-trades is complete; otherwise partial', () => {
    expect(aggregate(base(), 5).bars[0]).toEqual({ t: T('2026-03-03T15:00:00Z'), o: 1, h: 1, l: 1, c: 1, v: 30, minutes: 3 })
    expect(aggregate(base({ barsOnlyOnTrades: undefined, coverage: undefined }), 5).bars[0].partial).toBe(true)
  })
  it('validation: coverage must be whole-minute ranges and needs the declaration', () => {
    expect(validateSeries(base()).ok).toBe(true)
    expect(validateSeries(base({ barsOnlyOnTrades: 'yes' })).errors.join()).toMatch(/true or false/)
    expect(validateSeries(base({ coverage: [{ from: 5, to: 3 }] })).errors.join()).toMatch(/whole-minute/)
    expect(validateSeries(base({ barsOnlyOnTrades: false })).errors.join()).toMatch(/only meaningful/)
  })
})

describe('fillContradictions: a fill outside its 1-minute candle means the candles do not belong to the trade', () => {
  it('flags only fills outside the high-low of their own minute', async () => {
    const { fillContradictions } = await import('./candles.js')
    const t0 = Date.parse('2026-10-16T13:41:00Z')
    const series = { interval: 1, bars: [{ t: t0, o: 6800, h: 6801, l: 6799, c: 6800.5 }, { t: t0 + 60000, o: 6800.5, h: 6802, l: 6800, c: 6801 }] }
    const trip = { legs: [
      { id: 'a', ms: t0 + 12000, price: 6801 },          // at the high: consistent
      { id: 'b', ms: t0 + 70000, price: 6803.25 },       // above its minute's high
      { id: 'c', ms: t0 + 600000, price: 9999 },         // a minute with no bar: not judged
    ] }
    expect(fillContradictions(series, trip).map((x) => x.id)).toEqual(['b'])
    expect(fillContradictions({ ...series, interval: 5 }, trip)).toEqual([])
  })
})
