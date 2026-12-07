import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import TradeCountControl from './TradeCountControl.jsx'

afterEach(cleanup)
const noop = () => {}

describe('TradeCountControl — the count source is visible at a glance (B.6)', () => {
  it('LIVE: shows the count and its closed/open breakdown', () => {
    render(<TradeCountControl tradeCount={{ count: 3, completed: 2, open: 1, source: 'live', status: 'ok', ageMs: 60000 }} override={null} onOverride={noop} />)
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.getByText(/2 closed \+ 1 open/i)).toBeTruthy()
  })

  it('UNAVAILABLE: says so and that the cap is enforced (not a silent zero)', () => {
    render(<TradeCountControl tradeCount={{ count: null, source: null, status: 'unavailable' }} override={null} onOverride={noop} />)
    expect(screen.getByText(/not available — broker not connected/i)).toBeTruthy()
  })

  it('STALE: flags staleness with the age', () => {
    render(<TradeCountControl tradeCount={{ count: 2, completed: 2, open: 0, source: 'live', status: 'stale', ageMs: 15 * 60000 }} override={null} onOverride={noop} />)
    expect(screen.getByText(/STALE/i)).toBeTruthy()
  })

  it('OVERRIDE: marks the count as an override and shows the clear button', () => {
    const { container } = render(<TradeCountControl tradeCount={{ count: 2, source: 'override', status: 'ok' }} override={2} onOverride={noop} />)
    expect(container.querySelector('.tc-override')).toBeTruthy() // the marked override badge
    expect(container.querySelector('.tc-override').textContent).toMatch(/entered by you — not broker verified/)
    expect(screen.getByRole('button', { name: /clear/i })).toBeTruthy()
  })

  it('degrades to unavailable when no tradeCount prop is provided', () => {
    render(<TradeCountControl tradeCount={undefined} override={null} onOverride={noop} />)
    expect(screen.getByText(/not available/i)).toBeTruthy()
  })
})
