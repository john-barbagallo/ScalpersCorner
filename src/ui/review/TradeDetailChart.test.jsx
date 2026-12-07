// Trade detail · historical chart (S5 2026-10-20), through the whole Lab on the SYNTHETIC fixture CSV. Candles come only
// from a candle file the trader loads (SYNTHETIC here, built with candles.js syntheticSeries); nothing is fetched or
// stored. Exact contract or "Unavailable"; replay hides the future.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { SYNTHETIC_CSV, importText } from '../../test/fixtures/review/fixtures.js'
import { emptyState } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { syntheticSeries, planCandleRequests } from '../../review/candles.js'
import { buildCandlePack, REQUEST_KIND } from '../../review/candlePack.js'
import { readFileText } from './ImportSection.jsx'

let fetchSpy, blobs
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  blobs = []
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (b) => { blobs.push(b); return 'blob:x' }, revokeObjectURL: () => {} }))
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// the same trips the Lab will build from the fixture (same account label)
const lab = deriveLab(importText(emptyState(), SYNTHETIC_CSV).state)
// SYNTHETIC candles for every trade window, one series per contract and request (no two over the same minutes)
const packFor = (contracts) => buildCandlePack(planCandleRequests(lab.trips).requests
  .filter((r) => contracts.includes(r.contract))
  .map((r, i) => syntheticSeries({ contract: r.contract, fromMs: r.from, toMs: r.to, startPrice: r.contract.startsWith('MES') ? 5050 : 5000, seed: 7 + i })), { createdAt: '2026-10-20T00:00:00.000Z' })
const live = () => document.querySelector('.lab-live')
const dialog = () => screen.getByRole('dialog')
async function openDetail() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  // the first import lands on Overview in an effect: wait for it (as TradeDetail.test.jsx does), or that effect can run
  // after the click below and move the Lab back to Overview (S8: seen 3 times in 9 loaded full runs)
  await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
  fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
  // find* waits: under a loaded parallel run the Daily review can render a tick after the import announcement
  fireEvent.click((await screen.findAllByRole('button', { name: /^Details for / }, { timeout: 5000 }))[0])
  fireEvent.click((await screen.findAllByRole('button', { name: /^Details: / }, { timeout: 5000 }))[0])
  return dialog()
}
const load = (dlg, text, name = 'candles.json') => fireEvent.change(within(dlg).getByLabelText('Load candle file'), { target: { files: [new File([text], name, { type: 'application/json' })] } })
const tripShown = (dlg) => {
  const sym = within(dlg).getByRole('heading', { level: 3 }).textContent.match(/\b(M?ES[HMUZ]\d)\b/)[1]
  return sym
}

describe('Trade detail · historical chart', () => {
  it('without a candle file: Unavailable, with the reason — nothing drawn or fetched', async () => {
    const dlg = await openDetail()
    expect(dlg.querySelector('.tc')).toBeNull()
    expect(dlg.textContent).toMatch(/Unavailable: no candle file is loaded/)
  })

  it('a candle file of the trade’s exact contract draws the chart with every fill; replay hides later fills and candles', async () => {
    const dlg = await openDetail()
    const sym = tripShown(dlg)
    load(dlg, packFor(['ESH6', 'MESH6']), 'synthetic-pack.json')
    await waitFor(() => expect(dlg.querySelector('figure.tc:not(.tc--off)')).toBeTruthy())
    const fig = dlg.querySelector('figure.tc')
    expect(fig.textContent).toMatch(new RegExp(`${sym} · 1-minute`))
    expect(fig.textContent).toMatch(/SYNTHETIC prices/)
    // these SYNTHETIC candles are not aligned with the trade's fills: the panel says so instead of presenting them as the trade's market
    expect(dlg.textContent).toMatch(/These candles do not match this trade: .* outside the high–low of .* 1-minute candle/)
    expect(dlg.textContent).toMatch(/Candle file: synthetic-pack\.json \(\d+ series, ESH6, MESH6\) — in memory for this session only/)
    const fillsDrawn = fig.querySelectorAll('path.tc__fill').length
    expect(fillsDrawn).toBeGreaterThan(0)
    // the fills table lists the same fills
    expect(fig.querySelectorAll('.tc__table tbody tr').length).toBe(fillsDrawn)
    // replay starts at the entry instant: only the fills at or before it, no averages
    fireEvent.click(within(fig).getByLabelText('Replay'))
    const replayFig = dlg.querySelector('figure.tc')
    expect(replayFig.querySelectorAll('path.tc__fill').length).toBeLessThan(fillsDrawn + 1)
    expect(replayFig.textContent).toMatch(/averages appear when the trade has closed/)
    expect(replayFig.querySelector('.tc__avg--exit')).toBeNull()
  })

  it('a cleared session starts without the previous candle file (S8 financial review LOW)', async () => {
    let dlg = await openDetail()
    load(dlg, packFor(['ESH6', 'MESH6']), 'synthetic-pack.json')
    await waitFor(() => expect(dlg.textContent).toMatch(/Candle file: synthetic-pack\.json/), { timeout: 5000 })
    fireEvent.keyDown(dlg, { key: 'Escape' })
    fireEvent.click(document.getElementById('lab-tab-save')) // Restore or start over
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear everything' }))
    await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeNull())
    // the SAME Lab (not re-mounted): import again and open a trade
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    const before = live().textContent
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(live().textContent).not.toBe(before))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
    fireEvent.click((await screen.findAllByRole('button', { name: /^Details for / }, { timeout: 5000 }))[0])
    fireEvent.click((await screen.findAllByRole('button', { name: /^Details: / }, { timeout: 5000 }))[0])
    dlg = dialog()
    expect(dlg.textContent).toMatch(/Unavailable: no candle file is loaded/)
    expect(dlg.textContent).not.toMatch(/synthetic-pack\.json/)
  })

  it('a candle file still being read when the session is cleared never lands in the new session (combined security review LOW)', async () => {
    let dlg = await openDetail()
    let finish
    const body = packFor(['ESH6', 'MESH6'])
    const slow = new File([body], 'slow-pack.json', { type: 'application/json' })
    slow.text = () => new Promise((resolve) => { finish = () => resolve(body) }) // readFileText uses file.text() when present
    fireEvent.change(within(dlg).getByLabelText('Load candle file'), { target: { files: [slow] } })
    await waitFor(() => expect(finish).toBeTypeOf('function'))
    fireEvent.keyDown(dlg, { key: 'Escape' })
    fireEvent.click(document.getElementById('lab-tab-save'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear everything' }))
    await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeNull())
    finish() // the read completes after the clear
    await new Promise((r) => setTimeout(r, 50))
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    const before = live().textContent
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(live().textContent).not.toBe(before))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
    fireEvent.click((await screen.findAllByRole('button', { name: /^Details for / }, { timeout: 5000 }))[0])
    fireEvent.click((await screen.findAllByRole('button', { name: /^Details: / }, { timeout: 5000 }))[0])
    dlg = dialog()
    expect(dlg.textContent).toMatch(/Unavailable: no candle file is loaded/)
    expect(dlg.textContent).not.toMatch(/slow-pack\.json/)
  })

  it('a candle file of another contract only: Unavailable — another month or root is never substituted', async () => {
    const dlg = await openDetail()
    const sym = tripShown(dlg)
    const other = sym.startsWith('MES') ? 'ESH6' : 'MESH6'
    load(dlg, packFor([other]))
    await waitFor(() => expect(dlg.textContent).toMatch(new RegExp(`Unavailable: no candles for ${sym} in this candle file \\(it holds ${other}; another contract is never substituted\\)`)))
    expect(dlg.querySelector('figure.tc')).toBeNull()
  })

  it('a file that is not a valid candle pack is refused and says why; a later valid file still loads', async () => {
    const dlg = await openDetail()
    load(dlg, '{"kind":"something-else"}', 'bad.json')
    await waitFor(() => expect(within(dlg).getByRole('alert').textContent).toMatch(/Candle file refused: bad\.json: not a candle pack/))
    load(dlg, packFor(['ESH6', 'MESH6']))
    await waitFor(() => expect(dlg.querySelector('figure.tc')).toBeTruthy())
    expect(dlg.textContent).not.toMatch(/Candle file refused/)
  })

  it('an oversized pack is refused whole with the limit; the file already loaded stays in use, untouched', async () => {
    const dlg = await openDetail()
    load(dlg, packFor(['ESH6', 'MESH6']), 'synthetic-pack.json')
    await waitFor(() => expect(dlg.querySelector('figure.tc')).toBeTruthy())
    const drawn = dlg.querySelectorAll('figure.tc rect, figure.tc line').length
    // 201 series of one minute each — over the 200-series limit (bar count kept small so the test stays fast)
    const one = JSON.parse(packFor(['ESH6'])).series[0]
    const many = Array.from({ length: 201 }, (_, i) => ({ ...one, bars: [{ ...one.bars[0], t: one.bars[0].t - i * 10 * 60000 }] }))
    load(dlg, JSON.stringify({ kind: 'trading-cockpit/candle-pack', version: 1, createdAt: 'x', series: many }), 'huge.json')
    await waitFor(() => expect(dlg.textContent).toMatch(/Candle file refused: huge\.json: the pack holds 201 series; the limit is 200 — split it into smaller packs\. Nothing from it was loaded — synthetic-pack\.json is still the file in use\./))
    expect(dlg.textContent).toMatch(/Candle file: synthetic-pack\.json/)
    expect(dlg.querySelectorAll('figure.tc rect, figure.tc line').length).toBe(drawn)
    // a file larger than 20 MB is refused from its size, before it is read
    const big = new File(['x'], 'big.json', { type: 'application/json' })
    Object.defineProperty(big, 'size', { value: 25_000_000 })
    Object.defineProperty(big, 'text', { value: () => { throw new Error('must not be read') } })
    fireEvent.change(within(dlg).getByLabelText('Load candle file'), { target: { files: [big] } })
    await waitFor(() => expect(dlg.textContent).toMatch(/Candle file refused: big\.json: 25\.0 MB; the limit is 20 MB — split it into smaller packs\. Nothing from it was loaded/))
  })

  it('a file that cannot be read is refused with a message, never silently dropped', async () => {
    const dlg = await openDetail()
    const f = new File(['x'], 'broken.json', { type: 'application/json' })
    Object.defineProperty(f, 'text', { value: () => Promise.reject(new Error('read error')) })
    fireEvent.change(within(dlg).getByLabelText('Load candle file'), { target: { files: [f] } })
    await waitFor(() => expect(dlg.textContent).toMatch(/Candle file refused: broken\.json: the file could not be read/))
  })

  it('the candle request names only the exact contract and minutes — no prices, P&L, account or fills', async () => {
    const dlg = await openDetail()
    const sym = tripShown(dlg)
    fireEvent.click(within(dlg).getByRole('button', { name: 'Download candle request' }))
    expect(blobs).toHaveLength(1)
    const req = JSON.parse(await readFileText(blobs[0]))
    expect(req.kind).toBe(REQUEST_KIND)
    expect(req.requests).toHaveLength(1)
    expect(Object.keys(req.requests[0]).sort()).toEqual(['end', 'minutes', 'start', 'symbol'])
    expect(req.requests[0].symbol).toBe(sym)
    expect(JSON.stringify(req)).not.toMatch(/Eval A|price|pnl|9000000001|fill/i)
  })
})

describe('every fixture trade: exact contract, every fill drawn once, reversal and partial legs marked', () => {
  it('scale-ins, scale-outs, reversals and multi-entry trades', async () => {
    const { default: TradeChart } = await import('./chart/TradeChart.jsx')
    const { parseCandlePack, seriesForTrip } = await import('../../review/candlePack.js')
    const pack = parseCandlePack(packFor(['ESH6', 'MESH6']))
    expect(pack.ok).toBe(true)
    let reversals = 0, multi = 0
    for (const trip of lab.trips) {
      const pick = seriesForTrip(pack.series, trip)
      expect(pick.series.instrument.contract).toBe(trip.symbol)
      const { container } = render(<TradeChart series={pick.series} trip={trip} />)
      const paths = [...container.querySelectorAll('path.tc__fill')]
      expect(paths).toHaveLength(trip.legs.length)
      const long = trip.direction === 'long'
      expect(paths.map((p) => p.classList.contains('tc__fill--open'))).toEqual(trip.legs.map((l) => (l.side === 'buy') === long))
      if (trip.reversalIn || trip.reversalOut) { reversals++; expect(paths.some((p) => /part of reversing fill/.test(p.textContent))).toBe(true) }
      if (trip.openingFills > 1 || trip.closingFills > 1) multi++
      cleanup()
    }
    expect(reversals).toBeGreaterThan(0)
    expect(multi).toBeGreaterThan(0)
  })
})

describe('chart review fixes (UX review 2026-10-20)', () => {
  const t0 = Date.parse('2026-10-16T13:00:00Z')
  const trip = {
    tripKey: 'x', symbol: 'ESZ6', direction: 'long', qty: 2, entryMs: t0 + 10 * 60000 + 5000, exitMs: t0 + 40 * 60000 + 30000, entryAvg: 5000, exitAvg: 5002,
    legs: [{ id: '1', side: 'buy', qty: 1, price: 5000, ms: t0 + 10 * 60000 + 5000 }, { id: '2', side: 'buy', qty: 1, price: 5000, ms: t0 + 12 * 60000 + 40000 }, { id: '3', side: 'sell', qty: 2, price: 5002, ms: t0 + 40 * 60000 + 30000 }],
  }
  // a candle file exactly as the request plans it: 30 minutes before the entry, 20 after the exit
  const series = syntheticSeries({ contract: 'ESZ6', fromMs: t0 - 20 * 60000, toMs: t0 + 61 * 60000, startPrice: 5000, seed: 4 })

  it('HIGH: replay’s last decision time is the fixed 6-hour horizon, never the end of the candles (it would reveal the exit)', async () => {
    const { default: TradeChart } = await import('./chart/TradeChart.jsx')
    const { container } = render(<TradeChart series={series} trip={trip} />)
    fireEvent.click(within(container).getByLabelText('Replay'))
    const opts = [...container.querySelectorAll('select option')].map((o) => Number(o.value))
    expect(Math.max(...opts)).toBe(trip.entryMs + 6 * 3600000 - ((trip.entryMs + 6 * 3600000) % 60000) || trip.entryMs + 6 * 3600000)
    expect(Math.max(...opts)).toBeGreaterThan(t0 + 61 * 60000)
  })

  it('MEDIUM: the mouse wheel zooms the chart without scrolling the dialog (non-passive listener)', async () => {
    const { default: TradeChart } = await import('./chart/TradeChart.jsx')
    const { container } = render(<TradeChart series={series} trip={trip} />)
    const ev = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    container.querySelector('svg.tc__svg').dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('MEDIUM: at 5-minute, two fills of one candle are drawn on that candle; times keep their seconds', async () => {
    const { default: TradeChart } = await import('./chart/TradeChart.jsx')
    const { container } = render(<TradeChart series={series} trip={trip} />)
    fireEvent.click(within(container).getByRole('button', { name: '5 min' }))
    const xs = [...container.querySelectorAll('path.tc__fill--open')].map((p) => Number(/^M([\d.]+),/.exec(p.getAttribute('d'))[1]))
    expect(xs).toHaveLength(2)
    expect(xs[0]).toBeCloseTo(xs[1], 6) // 13:10:05 and 13:12:40 are in the same 5-minute candle
    expect(container.querySelector('.tc__table').textContent).toMatch(/:40/)
  })
})

describe('fillContradictions: a fill within 2 s of a minute boundary is judged against both neighbouring candles', () => {
  it('no false alarm at :00 or :59; a real contradiction still flagged', async () => {
    const { fillContradictions } = await import('../../review/candles.js')
    const m = Date.parse('2026-10-16T13:41:00Z')
    const s = { interval: 1, bars: [{ t: m - 60000, o: 5000, h: 5001, l: 4999, c: 5000 }, { t: m, o: 5003, h: 5004, l: 5002.5, c: 5003 }, { t: m + 60000, o: 5006, h: 5007, l: 5005, c: 5006 }] }
    const legs = [
      { id: 'a', ms: m + 1000, price: 5000.5 },           // 13:41:01, price of the 13:40 bar: tolerated
      { id: 'b', ms: m + 59000, price: 5006.5 },          // 13:41:59, price of the 13:42 bar: tolerated
      { id: 'c', ms: m + 30000, price: 5000.5 },          // 13:41:30, outside its own bar: flagged
    ]
    expect(fillContradictions(s, { legs }).map((x) => x.id)).toEqual(['c'])
  })
})

describe('replay pan/zoom limits never depend on the exit (UX re-review 2026-10-20)', () => {
  const t0 = Date.parse('2026-10-16T13:00:00Z')
  const trip = {
    tripKey: 'y', symbol: 'ESZ6', direction: 'long', qty: 1, entryMs: t0 + 10 * 60000, exitMs: t0 + 70 * 60000, entryAvg: 5000, exitAvg: 5002,
    legs: [{ id: '1', side: 'buy', qty: 1, price: 5000, ms: t0 + 10 * 60000 }, { id: '2', side: 'sell', qty: 1, price: 5002, ms: t0 + 70 * 60000 }],
  }
  const stopAfterPans = async (toMs) => {
    const { default: TradeChart } = await import('./chart/TradeChart.jsx')
    const s = syntheticSeries({ contract: 'ESZ6', fromMs: t0 - 20 * 60000, toMs, startPrice: 5000, seed: 9 })
    const { container } = render(<TradeChart series={s} trip={trip} />)
    fireEvent.click(within(container).getByLabelText('Replay'))
    for (let i = 0; i < 80; i++) fireEvent.click(within(container).getByRole('button', { name: 'Pan later' }))
    for (let i = 0; i < 20; i++) fireEvent.click(within(container).getByRole('button', { name: 'Zoom out' }))
    for (let i = 0; i < 80; i++) fireEvent.click(within(container).getByRole('button', { name: 'Pan later' }))
    const ticks = [...container.querySelectorAll('text.tc__axis')].map((e) => e.textContent).join(' ')
    cleanup()
    return ticks
  }
  it('the furthest pan and zoom-out are the same whether the file ends 20 minutes or 4 hours after the exit', async () => {
    const short = await stopAfterPans(t0 + 90 * 60000)
    const long = await stopAfterPans(t0 + 310 * 60000)
    expect(short).toBe(long)
  })
})
