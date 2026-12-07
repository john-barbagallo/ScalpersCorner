// S8 review fixes for the historical chart (SYNTHETIC data only):
//  - security MEDIUM: a pack whose series lacks `cache`, or has a non-text provider name, used to pass validation and
//    crash the page when the chart printed it -> refused at validation, and an error boundary keeps the page up;
//  - security LOW: coverage lists are capped, ordered and non-overlapping, so the pack overlap check is linear;
//  - UX MEDIUM: "Reset view" keeps keyboard focus (aria-disabled instead of disabled).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import TradeChart from './TradeChart.jsx'
import { ChartBoundary } from '../TradeDetail.jsx'
import { syntheticSeries, validateSeries, MAX_COVERAGE_RANGES } from '../../../review/candles.js'
import { buildCandlePack, parseCandlePack, PACK_KIND } from '../../../review/candlePack.js'
import { builder, labOf } from '../../../test/fixtures/review/perfFixtures.js'

const MIN = 60000
const day = Date.UTC(2026, 2, 3)
const make = () => {
  const b = builder()
  const [a1, x] = [b.next(), b.next()]
  const { lab } = labOf([b.lot({ buyId: a1, sellId: x, buyPx: 5000, sellPx: 5004, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:08:00' })])
  const series = syntheticSeries({ contract: 'ESH6', fromMs: day + 14 * 3600000, toMs: day + 16 * 3600000, startPrice: 5000, seed: 5 })
  return { trip: lab.trips[0], series }
}
// a pack built by our own builder, then edited by hand the way a crafted file would be
const packWith = (edit) => {
  const p = JSON.parse(buildCandlePack([syntheticSeries({ contract: 'ESH6', fromMs: day + 14 * 3600000, toMs: day + 15 * 3600000, startPrice: 5000, seed: 1 })], { createdAt: '2026-10-21T00:00:00.000Z' }))
  edit(p.series[0], p)
  return JSON.stringify(p)
}

describe('every field the chart prints is validated (crafted packs are refused, never rendered)', () => {
  it('our own packs still pass', () => {
    expect(parseCandlePack(packWith(() => {})).ok).toBe(true)
  })
  it.each([
    ['no cache', (s) => { delete s.cache }, /cache status must be one of none, session, local/],
    ['unknown cache status', (s) => { s.cache = { status: 'forever' } }, /cache status/],
    ['provider name an object', (s) => { s.provider.name = {} }, /provider name missing or not short text/],
    ['provider name missing', (s) => { delete s.provider.name }, /provider name/],
    ['provider name very long', (s) => { s.provider.name = 'x'.repeat(81) }, /provider name/],
    ['provider id not text', (s) => { s.provider.id = 7 }, /provider identity missing/],
  ])('%s', (_, edit, why) => {
    const r = parseCandlePack(packWith(edit))
    expect(r.ok).toBe(false)
    expect(r.errors.join(' ')).toMatch(why)
  })
})

describe('coverage: capped, ordered, non-overlapping; the overlap check stays fast', () => {
  const ranges = (n, start = day) => Array.from({ length: n }, (_, i) => ({ from: start + i * 2 * MIN, to: start + (i * 2 + 1) * MIN }))
  const series = (coverage) => ({ ...syntheticSeries({ contract: 'ESH6', fromMs: day, toMs: day + 10 * MIN, startPrice: 5000 }), barsOnlyOnTrades: true, coverage })
  it('more than the cap, out of order or overlapping -> refused', () => {
    expect(validateSeries(series(ranges(MAX_COVERAGE_RANGES))).ok).toBe(true)
    expect(validateSeries(series(ranges(MAX_COVERAGE_RANGES + 1))).errors.join()).toMatch(/more than 1000 coverage ranges/)
    expect(validateSeries(series([{ from: day + 4 * MIN, to: day + 5 * MIN }, { from: day, to: day + MIN }])).errors.join()).toMatch(/time order and not overlap/)
    expect(validateSeries(series([{ from: day, to: day + 3 * MIN }, { from: day + 2 * MIN, to: day + 5 * MIN }])).errors.join()).toMatch(/time order and not overlap/)
  })
  it('the crafted 2 x 40,000-range pack from the review is refused at once; two capped series are compared linearly', () => {
    const crafted = JSON.stringify({ kind: PACK_KIND, version: 1, series: [series(ranges(40000)), series(ranges(40000, day + MIN))] })
    let t = performance.now()
    expect(parseCandlePack(crafted).ok).toBe(false)
    expect(performance.now() - t).toBeLessThan(2000)
    // two series of one contract at the cap, interleaved (no shared minute) -> accepted, and fast
    const a = series(ranges(MAX_COVERAGE_RANGES)), b = series(ranges(MAX_COVERAGE_RANGES, day + MIN))
    t = performance.now()
    expect(parseCandlePack(JSON.stringify({ kind: PACK_KIND, version: 1, series: [a, b] })).ok).toBe(true)
    expect(performance.now() - t).toBeLessThan(2000)
    // and a single shared minute is still found
    const c = series([...ranges(MAX_COVERAGE_RANGES - 1), { from: day + (2 * MAX_COVERAGE_RANGES) * MIN, to: day + (2 * MAX_COVERAGE_RANGES + 2) * MIN }])
    const d = series([{ from: day + (2 * MAX_COVERAGE_RANGES + 1) * MIN, to: day + (2 * MAX_COVERAGE_RANGES + 3) * MIN }])
    expect(parseCandlePack(JSON.stringify({ kind: PACK_KIND, version: 1, series: [c, d] })).errors.join()).toMatch(/cover the same minutes/)
  })
})

describe('the chart never takes the page down', () => {
  it('the chart refuses the crafted series itself (validated before drawing) — no crash', () => {
    const { trip, series } = make()
    render(<TradeChart series={{ ...series, cache: undefined }} trip={trip} />)
    expect(document.querySelector('figure.tc--off')).toBeTruthy()
    expect(document.querySelector('figure.tc').textContent).toMatch(/cache status/)
  })
  it('anything that still throws while drawing shows "Unavailable" inside the boundary; the rest of the page stays', () => {
    const Boom = () => { throw new Error('draw failed') }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // React reports the caught error in development
    render(<div><p>page stays</p><ChartBoundary><Boom /></ChartBoundary></div>)
    expect(screen.getByRole('alert').textContent).toMatch(/Unavailable: the chart could not be drawn from this candle file/)
    expect(screen.getByText('page stays')).toBeTruthy()
    quiet.mockRestore()
  })
})

describe('Reset view keeps keyboard focus (UX review MEDIUM)', () => {
  it('after a zoom, Reset view resets and focus stays on it; with nothing to reset it does nothing', () => {
    const { trip, series } = make()
    render(<TradeChart series={series} trip={trip} />)
    const reset = screen.getByRole('button', { name: 'Reset view' })
    expect(reset.getAttribute('aria-disabled')).toBe('true')
    expect(reset.disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(reset.getAttribute('aria-disabled')).toBe('false')
    reset.focus()
    fireEvent.click(reset)
    expect(reset.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(reset)
    fireEvent.click(reset) // nothing to reset: no change, still focused
    expect(document.activeElement).toBe(reset)
  })
})
