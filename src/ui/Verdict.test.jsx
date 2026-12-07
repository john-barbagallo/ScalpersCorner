// S0 — the session-check summary is advisory wording only: three states, never a permission to trade.

import { render, screen } from '@testing-library/react'
import Verdict, { CHECK_STATE_TEXT, ADVISORY_LINE } from './Verdict.jsx'
import JournalPanel from './JournalPanel.jsx'

const FORBIDDEN = [/clear to trade/i, /nothing overrides/i, /decide whether you trade/i, /\bGO\b/, /permission/i]

describe('Verdict — advisory session-check wording', () => {
  it.each([
    ['complete', /Session checks complete/],
    ['incomplete', /Session checks incomplete/],
    ['failed', /One or more session checks failed/],
  ])('%s state says so plainly', (state, re) => {
    const { container } = render(<Verdict state={state} />)
    expect(container.textContent).toMatch(re)
    expect(screen.getByText(ADVISORY_LINE)).toBeTruthy()
    expect(container.querySelector(`.verdict--${state}`)).toBeTruthy()
  })

  it('never uses permission-like language in any state', () => {
    for (const t of Object.values(CHECK_STATE_TEXT)) {
      for (const re of FORBIDDEN) {
        expect(t.value).not.toMatch(re)
        expect(t.sub).not.toMatch(re)
      }
    }
    expect(ADVISORY_LINE).toMatch(/your trading decisions remain your responsibility/i)
  })

  it('an unknown state falls back to incomplete, never to complete', () => {
    const { container } = render(<Verdict state="GO" />)
    expect(container.querySelector('.verdict--incomplete')).toBeTruthy()
    expect(container.textContent).not.toMatch(/complete — every check passed/)
  })
})

describe('JournalPanel — legacy grade (A4)', () => {
  const noop = async () => {}
  it('keeps a real historical grade visible and labelled, hides the retired "none" placeholder', () => {
    const entries = [
      { id: 'a', grade: 'A+', strategy: 'S2', goNoGo: 'GO', direction: 'long', ts: '2026-06-01T15:00:00Z' },
      { id: 'b', grade: 'none', strategy: 'round-trip: MESZ6', goNoGo: '', direction: 'short', ts: '2026-10-01T15:00:00Z' },
    ]
    const { container } = render(<JournalPanel entries={entries} error="" onRecordOutcome={noop} onDelete={noop} />)
    const badges = container.querySelectorAll('.jr__grade')
    expect(badges).toHaveLength(1)
    expect(badges[0].textContent).toMatch(/A\+/)
    expect(badges[0].textContent).toMatch(/historical grade/)
  })
})
