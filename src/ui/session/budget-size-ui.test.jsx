// Universal planned-stop sizing — "Contracts within your budget (planned stop)" in Risk & size. SYNTHETIC only.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { StopRisk } from './ContractRisk.jsx'

afterEach(() => { cleanup(); vi.useRealTimers() })

// a controlled host, the way SessionCheckView drives StopRisk (onChange(key, value))
function Host({ root = 'NQ', init = {}, spy = () => {} }) {
  const [v, setV] = useState({ stop: null, qty: null, unit: 'ticks', budget: null, ...init })
  return <StopRisk root={root} stop={v.stop} qty={v.qty} unit={v.unit} budget={v.budget} onChange={(k, x) => { spy(k, x); setV((o) => ({ ...o, [k]: x })) }} />
}
const tid = (id) => screen.getByTestId(id)

describe('Contracts within your budget (planned stop)', () => {
  it('NQ 20 ticks, $500 -> 5 contracts, labelled, gross, separate from the ATR suggestion; never fills the contracts field on its own', () => {
    const spy = vi.fn()
    render(<Host root="NQ" init={{ stop: '20', budget: '500' }} spy={spy} />)
    expect(tid('sc-budget').open).toBe(true) // a budget opens its panel
    expect(tid('sc-bsize').textContent).toMatch(/^Contracts within your budget \(planned stop\)/)
    expect(tid('sc-bsize-out').textContent).toBe('5 NQ contracts within your $500.00 budget.')
    expect(tid('sc-bsize-out').getAttribute('aria-live')).toBe('polite')
    expect(tid('sc-bsize-detail').textContent).toMatch(/\$500\.00 ÷ \$100\.00 per contract = 5 whole contracts \(rounded down\)/)
    const terms = tid('sc-bsize-terms').textContent
    expect(terms).toMatch(/Gross, before commissions and slippage/)
    expect(terms).toMatch(/never an account balance/)
    expect(terms).toMatch(/Not the ATR-based size suggestion/)
    expect(terms).toMatch(/Never affects the session checks/)
    expect(terms).toMatch(/suggestion — confirm before entry/)
    expect(tid('sc-risk-qty').value).toBe('') // never auto-filled
    expect(spy).not.toHaveBeenCalledWith('qty', expect.anything())
  })
  it('"Use 5 contracts" fills the contracts field only when pressed, then focuses it and goes away', () => {
    vi.useFakeTimers()
    render(<Host root="NQ" init={{ stop: '20', budget: '500' }} />)
    fireEvent.click(tid('sc-bsize-use'))
    expect(tid('sc-risk-qty').value).toBe('5')
    act(() => { vi.runAllTimers() })
    expect(document.activeElement).toBe(tid('sc-risk-qty'))
    expect(screen.queryByTestId('sc-bsize-use')).toBeNull()
    expect(tid('sc-budget-out').textContent).toBe('Gross risk is within your $500.00 budget ($0.00 below it).')
  })
  it('one contract above the budget -> 0 with the reason, and no "Use" button (never a silent 1)', () => {
    render(<Host root="CL" init={{ stop: '30', budget: '250' }} />)
    expect(tid('sc-bsize-out').textContent).toBe('0 contracts — one CL contract risks $300.00, above your $250.00 budget.')
    expect(screen.queryByTestId('sc-bsize-use')).toBeNull()
  })
  it('missing or invalid inputs: a plain prompt outside the live region (no announcement per keystroke)', () => {
    render(<Host root="GC" init={{ stop: '15', budget: null }} />)
    fireEvent.click(screen.getByText('Risk budget (optional) · compare, and contracts within it'))
    expect(tid('sc-bsize-out').textContent).toBe('')
    expect(tid('sc-bsize-wait').textContent).toBe('Enter a risk budget to see how many contracts fit.')
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '-5' } })
    expect(tid('sc-bsize-out').textContent).toBe('')
    expect(tid('sc-bsize-wait').textContent).toBe('No figure until the risk budget is corrected.')
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '400' } })
    expect(tid('sc-bsize-out').textContent).toBe('2 GC contracts within your $400.00 budget.')
    fireEvent.change(tid('sc-risk-stop'), { target: { value: '0' } })
    expect(tid('sc-bsize-wait').textContent).toBe('No figure until the planned stop is corrected.')
  })
  it('more than the contracts field accepts: said, and no "Use" button', () => {
    render(<Host root="MYM" init={{ stop: '1', budget: '1000' }} />)
    expect(tid('sc-bsize-out').textContent).toBe('2,000 MYM contracts within your $1,000.00 budget.')
    expect(tid('sc-bsize-detail').textContent).toMatch(/more than the 500 contracts/)
    expect(screen.queryByTestId('sc-bsize-use')).toBeNull()
  })
})
