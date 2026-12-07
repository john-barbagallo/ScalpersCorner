import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import SizeSuggestion from './SizeSuggestion.jsx'

afterEach(cleanup)

const size = { instrument: 'MES', stopPts: 5, riskPerContract: 25, contracts: 20, label: 'suggestion' }

describe('SizeSuggestion — a contract count is never shown on an unverified balance', () => {
  it('SUSPENDED: renders the suspended notice and NO contract number', () => {
    const { container } = render(<SizeSuggestion size={size} sizing={{ status: 'suspended', balance: null }} atr={4} />)
    expect(screen.getByText(/Sizing unavailable/i)).toBeTruthy()
    // the specific bug class: no size-card number leaks through when suspended
    expect(container.querySelector('.size-card__num')).toBeNull()
  })

  it('missing sizing prop degrades to suspended (never renders numbers by default)', () => {
    const { container } = render(<SizeSuggestion size={size} sizing={undefined} atr={4} />)
    expect(container.querySelector('.size-card__num')).toBeNull()
  })

  it('OK live: renders the size card with the contract count and no marker', () => {
    const { container } = render(<SizeSuggestion size={size} sizing={{ status: 'ok', source: 'live', balance: 1500 }} atr={4} />)
    expect(container.querySelector('.size-card__num')).toBeTruthy()
    expect(screen.getByText('20')).toBeTruthy()
    expect(container.querySelector('.size-mark')).toBeNull()
  })

  it('STALE: renders the card AND a stale marker with the age', () => {
    render(<SizeSuggestion size={size} sizing={{ status: 'stale', source: 'live', balance: 1500, ageMs: 15 * 60000 }} atr={4} />)
    expect(screen.getByText('20')).toBeTruthy()
    expect(screen.getByText(/Stale broker value \(15m old\)/i)).toBeTruthy()
  })

  it('OVERRIDE: renders the card AND the override marker', () => {
    render(<SizeSuggestion size={size} sizing={{ status: 'ok', source: 'override', balance: 8000 }} atr={4} />)
    expect(screen.getByText('20')).toBeTruthy()
    expect(screen.getByText(/Balance entered by you — not a broker value/i)).toBeTruthy()
  })
})

describe('SizeSuggestion — a legitimate floored-to-zero explains itself (not a bare 0)', () => {
  // small live balance: 1% of it is below the risk of one contract at this stop width -> floor to 0
  const flooredZero = { instrument: 'MES', stopPts: 5, riskPerContract: 25, contracts: 0, label: 'suggestion' }

  it('renders the exact "below the risk of one contract" reason', () => {
    render(<SizeSuggestion size={flooredZero} sizing={{ status: 'ok', source: 'live', balance: 1250 }} atr={4} />)
    expect(screen.getByText(/1% of balance is below the risk of one contract at this stop width/i)).toBeTruthy()
    expect(screen.getByText(/0 contracts is a real result, not an error/i)).toBeTruthy()
    // must NOT tell the trader to tighten the stop to fit the account (inverts stop logic)
    expect(screen.getByText(/Don't tighten the stop to fit — that lets the account set your stop instead of the chart/i)).toBeTruthy()
    expect(screen.getByText(/Either size below 1% deliberately, or this instrument is too large for the account right now/i)).toBeTruthy()
    expect(screen.queryByText(/Tighten the stop or/i)).toBeNull()
  })

  it('is VISUALLY DISTINGUISHABLE from suspended (shows the card + its own note class)', () => {
    const { container } = render(<SizeSuggestion size={flooredZero} sizing={{ status: 'ok', source: 'live', balance: 1250 }} atr={4} />)
    expect(container.querySelector('.size-card__num')).toBeTruthy() // suspended shows NO card
    expect(container.querySelector('.size-zero-note')).toBeTruthy() // its own note element
    expect(container.querySelector('.size-suspended')).toBeNull()
  })

  it('is DISTINGUISHABLE from stale (zero note uses its own class, not the stale marker)', () => {
    const { container } = render(<SizeSuggestion size={flooredZero} sizing={{ status: 'ok', source: 'live', balance: 1250 }} atr={4} />)
    expect(container.querySelector('.size-mark--stale')).toBeNull()
    expect(container.querySelector('.size-zero-note')).toBeTruthy()
  })

  it('a missing ATR is NOT a "0 contracts" result: Sizing unavailable with the reason, no card (Phase 2)', () => {
    const noStop = { instrument: 'MES', stopPts: 0, riskPerContract: 0, contracts: 0, label: 'suggestion' }
    const { container } = render(<SizeSuggestion size={noStop} sizing={{ status: 'ok', source: 'live', balance: 50000 }} atr={null} />)
    expect(container.textContent).toMatch(/Sizing unavailable — no ATR entered/)
    expect(container.querySelector('.size-card')).toBeNull()
    expect(container.textContent).not.toMatch(/0 contracts is a real result/)
  })

  it('a non-zero size shows no zero-note', () => {
    const { container } = render(<SizeSuggestion size={size} sizing={{ status: 'ok', source: 'live', balance: 50000 }} atr={4} />)
    expect(container.querySelector('.size-zero-note')).toBeNull()
  })
})
