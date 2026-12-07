// Trade chart prototype — UI behaviour on SYNTHETIC trades and candles.
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import TradeChart from './TradeChart.jsx'
import { syntheticSeries } from '../../../review/candles.js'
import { builder, labOf } from '../../../test/fixtures/review/perfFixtures.js'

const day = Date.UTC(2026, 2, 3)
const make = () => {
  const b = builder()
  const [a1, a2, x] = [b.next(), b.next(), b.next()]
  const { lab } = labOf([
    b.lot({ buyId: a1, sellId: x, buyPx: 5000, sellPx: 5004, buyTs: '03/03/2026 10:00:00', sellTs: '03/03/2026 10:08:00' }),
    b.lot({ buyId: a2, sellId: x, buyPx: 5002, sellPx: 5004, buyTs: '03/03/2026 10:03:00', sellTs: '03/03/2026 10:08:00' }),
  ])
  const series = syntheticSeries({ contract: 'ESH6', fromMs: day + 14 * 3600000, toMs: day + 16 * 3600000, startPrice: 5000, seed: 5, gaps: [{ from: day + 15 * 3600000 + 20 * 60000, to: day + 15 * 3600000 + 22 * 60000 }] })
  return { trip: lab.trips[0], series }
}
const svg = () => document.querySelector('svg.tc__svg')

describe('TradeChart (prototype)', () => {
  it('draws candles, one marker per fill leg, the gap and the provenance — synthetic labelled', () => {
    const { trip, series } = make()
    render(<TradeChart series={series} trip={trip} levels={[{ label: 'Support', price: 4999 }]} />)
    expect(document.querySelectorAll('.tc__bar').length).toBeGreaterThan(30)
    expect(document.querySelectorAll('.tc__fill').length).toBe(trip.legs.length)
    expect(document.querySelectorAll('.tc__gap--missing').length).toBe(1)
    expect(document.querySelector('.tc__level').textContent).toMatch(/Support 4,999\.00 \(yours\)/)
    expect(document.querySelector('.tc__cap').textContent).toMatch(/SYNTHETIC prices/)
    expect(document.querySelector('.tc__prov').textContent).toMatch(/contract ESH6 \(exact\).*gaps are marked, never filled.*entitlement: synthetic/)
    expect(svg().getAttribute('aria-label')).toMatch(/^long ESH6, first entry at 10:00 ET, 2 contracts, avg entry 5,001\.00, exit 5,004\.00 at 10:08 ET/)
  })
  it('refuses candles for another contract (nothing drawn)', () => {
    const { trip, series } = make()
    render(<TradeChart series={{ ...series, instrument: { root: 'ES', contract: 'ESM6' } }} trip={trip} />)
    expect(svg()).toBeNull()
    expect(document.querySelector('.tc--off').textContent).toMatch(/another contract is never substituted/)
  })
  it('replay hides every candle that had not closed and later fills; revealing steps one candle', () => {
    const { trip, series } = make()
    render(<TradeChart series={series} trip={trip} />)
    const all = document.querySelectorAll('.tc__bar').length
    fireEvent.click(screen.getByLabelText('Replay'))
    const atEntry = document.querySelectorAll('.tc__bar').length
    expect(atEntry).toBeLessThan(all)
    // decision = the entry (10:00:00): the entry fill is known, the 10:03 add and the 10:08 exit are not
    expect(document.querySelectorAll('.tc__fill').length).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Reveal the next candle' }))
    expect(document.querySelectorAll('.tc__bar').length).toBe(atEntry + 1)
    expect(document.querySelectorAll('.tc__fill').length).toBe(1)
    for (let k = 0; k < 3; k++) fireEvent.click(screen.getByRole('button', { name: 'Reveal the next candle' }))
    expect(document.querySelectorAll('.tc__fill').length).toBe(2) // 10:04: the 10:03 add is now known
    expect(document.querySelector('.tc__prov').textContent).toMatch(/Replay at 10:04:00 ET: only candles that had closed/)
    // the exit is still in the future: its price appears nowhere (summary, legend, averages, fills table)
    const text = document.querySelector('.tc').textContent + svg().getAttribute('aria-label')
    expect(text).not.toMatch(/5004\.00/)
    expect(document.querySelectorAll('.tc__avg').length).toBe(0)
    expect(document.querySelector('.tc__table summary').textContent).toBe('Fills as a table (2 so far)')
    // the visible window ends 15 min after the decision (10:19), not 15 min after the real exit (10:23)
    const labels = [...document.querySelectorAll('.tc__axis')].map((t) => t.textContent).filter((t) => /:/.test(t))
    expect(labels.some((t) => t >= '10:20')).toBe(false)
  })
  it('keyboard zoom and pan, reset; 5-minute view', () => {
    const { trip, series } = make()
    render(<TradeChart series={series} trip={trip} />)
    const n0 = document.querySelectorAll('.tc__bar').length
    fireEvent.keyDown(svg(), { key: '+' })
    expect(document.querySelectorAll('.tc__bar').length).toBeLessThan(n0)
    fireEvent.keyDown(svg(), { key: 'Home' })
    expect(document.querySelectorAll('.tc__bar').length).toBe(n0)
    fireEvent.click(screen.getByRole('button', { name: '5 min' }))
    expect(document.querySelectorAll('.tc__bar').length).toBeLessThan(n0)
    expect(document.querySelector('.tc__cap').textContent).toMatch(/5-minute/)
  })
})

describe('TradeChart replay — chart review repairs (2026-10-17)', () => {
  // a 30-second scalp INSIDE one candle: entry 10:03:20, exit 10:03:50 ET
  const scalp = () => {
    const b = builder()
    const { lab } = labOf([b.trade({ day: '03/03/2026', entry: '10:03:20', exit: '10:03:50', px: 5000, out: 5004 })])
    const series = syntheticSeries({ contract: 'ESH6', fromMs: day + 14 * 3600000, toMs: day + 17 * 3600000, startPrice: 5000, seed: 9, gaps: [{ from: day + 15 * 3600000 + 30 * 60000, to: day + 15 * 3600000 + 33 * 60000 }] })
    return { trip: lab.trips[0], series }
  }
  it('H1: replay starts at the exact entry instant — the candle containing the entry, the exit and the averages stay hidden', () => {
    const { trip, series } = scalp()
    render(<TradeChart series={series} trip={trip} />)
    fireEvent.click(screen.getByLabelText('Replay'))
    expect(screen.getByLabelText('Decision time (ET)').selectedOptions[0].textContent).toBe('10:03:20 ET (entry)')
    const lastBar = [...document.querySelectorAll('.tc__bar title')].map((t) => t.textContent.slice(0, 5)).pop()
    expect(lastBar).toBe('10:02') // the 10:03 candle had not closed
    const text = document.querySelector('.tc').textContent + svg().getAttribute('aria-label')
    expect(text).not.toMatch(/5004\.00/)
    expect(document.querySelectorAll('.tc__avg').length).toBe(0)
    expect(document.querySelectorAll('.tc__fill').length).toBe(1)
  })
  it('M1: decision times run to a fixed horizon, not to the exit; M2: later gaps are not drawn', () => {
    const { trip, series } = scalp()
    render(<TradeChart series={series} trip={trip} />)
    fireEvent.click(screen.getByLabelText('Replay'))
    const opts = [...screen.getByLabelText('Decision time (ET)').options].map((o) => o.textContent)
    expect(opts.length).toBeGreaterThan(60) // the exit is at 10:03:50; the list runs on regardless
    expect(document.querySelectorAll('.tc__gap--missing').length).toBe(0) // the 10:30 gap is after the decision
    expect(document.querySelector('.tc__prov').textContent).not.toMatch(/\d+ candles? after/)
  })
})

describe('TradeChart — "no trades" gaps (prototype)', () => {
  it('labels quiet minutes inside delivered coverage as "no trades", distinct from "no data", and fills nothing', () => {
    const { trip, series } = make()
    const quietFrom = day + 15 * 3600000 + 5 * 60000 // 10:05–10:07 ET quiet (inside coverage)
    const bars = series.bars.filter((b) => b.t < quietFrom || b.t >= quietFrom + 2 * 60000)
    const s = { ...series, bars, barsOnlyOnTrades: true, coverage: [{ from: day + 14 * 3600000, to: day + 15 * 3600000 + 20 * 60000 }] }
    render(<TradeChart series={s} trip={trip} />)
    expect(document.querySelectorAll('.tc__gap--no-trades').length).toBe(1)
    expect(document.querySelector('.tc__gap--no-trades title').textContent).toMatch(/provider prints a bar only when something traded/)
    expect(document.querySelectorAll('.tc__gap--missing').length).toBe(1) // the 10:20–10:22 provider gap stays "no data"
    expect(document.querySelector('.tc__prov').textContent).toMatch(/"no trades" = minutes in which nothing traded/)
  })
})
