import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import TradeChartsPanel from './TradeChartsPanel.jsx'

afterEach(cleanup)

const graded = (resultR, ts) => ({ outcomeRecorded: true, outcome: { resultR }, ts, source: 'manual' })

describe('TradeChartsPanel — hand-rolled SVG with honesty guards', () => {
  it('empty state: a message, no SVG, no crash', () => {
    const { container } = render(<TradeChartsPanel entries={[]} />)
    expect(screen.getByText(/No graded trades yet/i)).toBeTruthy()
    expect(container.querySelector('svg')).toBeNull()
  })

  it('renders three SVG charts and stamps n when there is data', () => {
    const entries = [graded(1, '2026-07-13T14:00:00Z'), graded(-0.5, '2026-07-13T15:00:00Z')]
    const { container } = render(<TradeChartsPanel entries={entries} />)
    expect(container.querySelectorAll('svg.trade-chart').length).toBe(3)
    // n stamped on each chart (honesty guard) — 2 graded trades
    expect(screen.getAllByText(/n=2/).length).toBeGreaterThanOrEqual(3)
  })

  it('shows the BUILDING treatment under the sample threshold', () => {
    const { container } = render(<TradeChartsPanel entries={[graded(1, '2026-07-13T14:00:00Z')]} />)
    expect(container.querySelectorAll('.chart-card--building').length).toBe(3)
    expect(screen.getAllByText(/building/i).length).toBeGreaterThanOrEqual(1)
  })

  it('shows the max-drawdown stat with the building note under threshold', () => {
    // cumulative 2 → -1 (loss of 3) → drawdown 3R
    const entries = [graded(2, '2026-07-13T14:00:00Z'), graded(-3, '2026-07-13T15:00:00Z')]
    const { container } = render(<TradeChartsPanel entries={entries} />)
    expect(screen.getByText(/Max drawdown/i)).toBeTruthy()
    expect(container.querySelector('.chart-stat__v').textContent).toBe('-3.00R') // the tile value (not an axis label)
    expect(screen.getByText(/noise at this sample/i)).toBeTruthy() // building treatment at n<20
  })

  it('single-point cumulative renders a dot rather than erroring', () => {
    const { container } = render(<TradeChartsPanel entries={[graded(2.27, '2026-07-13T14:00:00Z')]} />)
    // the cumulative chart draws a circle (not a polyline) for n=1
    expect(container.querySelector('circle')).toBeTruthy()
  })

  it('never draws a trend/projection line (only the zero baseline + data marks)', () => {
    const entries = [graded(1, '2026-07-13T14:00:00Z'), graded(2, '2026-07-13T15:00:00Z')]
    const { container } = render(<TradeChartsPanel entries={entries} />)
    // exactly the data polyline(s) + bars exist; the only <line> elements are zero baselines
    for (const ln of container.querySelectorAll('line')) {
      expect(ln.getAttribute('class')).toBe('chart-zero')
    }
  })
})
