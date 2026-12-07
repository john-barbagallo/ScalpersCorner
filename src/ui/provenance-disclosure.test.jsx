// Insights disclose what the counted trades are made of (review ruling 2026-10-26: manual trades included, with
// provenance disclosure). SYNTHETIC records.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import CalibrationPanel from './CalibrationPanel.jsx'
import TradeChartsPanel from './TradeChartsPanel.jsx'
import PerformancePanel from './PerformancePanel.jsx'
afterEach(cleanup)

const outcome = { resultR: 1, pnl: 10, ruleAdherence: true, notes: '', tags: [], rSource: 'manual' }
const entries = [
  { id: 'm1', source: 'manual-entry', tradeDate: '2026-10-14', ts: '2026-10-14T15:00:00Z', outcome, outcomeRecorded: true },
  { id: 's1', ts: '2026-10-13T15:00:00Z', inputsSnapshot: { provenanceVersion: 3, tradeDate: '2026-10-13' }, outcome, outcomeRecorded: true },
  { id: 'c1', source: 'tradovate-csv', ts: '2026-10-13T15:00:00Z', outcome, outcomeRecorded: true }, // left out (fail closed)
]
const MIX = 'Counted here: 1 manual trade you entered (prices, size and outcome as you typed them — not broker-verified) · 1 Log trade outcome you recorded.'

describe('provenance disclosure', () => {
  it('Calibration, the trade charts and Performance each say what they count', () => {
    render(<><CalibrationPanel entries={entries} shadowGraded={[]} /><TradeChartsPanel entries={entries} /><PerformancePanel entries={entries} today="2026-10-26" /></>)
    expect(screen.getByTestId('cal-mix').textContent).toBe(MIX)
    expect(screen.getByTestId('charts-mix').textContent).toBe(MIX)
    expect(screen.getByTestId('pf-mix').textContent).toBe(MIX)
  })
})
