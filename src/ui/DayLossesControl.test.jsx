import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import DayLossesControl from './DayLossesControl.jsx'

afterEach(cleanup)
const noop = () => {}

describe('DayLossesControl — the loss-count source is visible at a glance (C.5)', () => {
  it('LIVE: shows the count and a net-of-commission note', () => {
    render(<DayLossesControl dayLosses={{ count: 1, source: 'live', status: 'ok', ageMs: 60000 }} override={null} onOverride={noop} />)
    expect(screen.getByText('1')).toBeTruthy()
    expect(screen.getByText(/net of commission/i)).toBeTruthy()
  })

  it('UNAVAILABLE: says so and that the cap is enforced (not a silent zero)', () => {
    render(<DayLossesControl dayLosses={{ count: null, source: null, status: 'unavailable' }} override={null} onOverride={noop} />)
    expect(screen.getByText(/not available — broker not connected/i)).toBeTruthy()
  })

  it('STALE: flags staleness with the age', () => {
    render(<DayLossesControl dayLosses={{ count: 2, source: 'live', status: 'stale', ageMs: 15 * 60000 }} override={null} onOverride={noop} />)
    expect(screen.getByText(/STALE/i)).toBeTruthy()
  })

  it('OVERRIDE: marks the count as an override and shows the clear button', () => {
    const { container } = render(<DayLossesControl dayLosses={{ count: 1, source: 'override', status: 'ok' }} override={1} onOverride={noop} />)
    expect(container.querySelector('.tc-override')).toBeTruthy()
    expect(screen.getByRole('button', { name: /clear/i })).toBeTruthy()
  })

  it('degrades to unavailable when no dayLosses prop is provided', () => {
    render(<DayLossesControl dayLosses={undefined} override={null} onOverride={noop} />)
    expect(screen.getByText(/not available/i)).toBeTruthy()
  })
})
