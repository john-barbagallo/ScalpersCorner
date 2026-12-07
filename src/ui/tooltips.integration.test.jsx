import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import InputsPanel from './InputsPanel.jsx'
import Dashboard from './Dashboard.jsx'
import GateChecklist from './GateChecklist.jsx'

// Real render confirmation that the InfoTips are wired across the cockpit (not just the
// reads panel) and actually open with the spec-sourced text.
afterEach(cleanup)

const ctx = {
  regimeSignals: { vixBucket: 'NORMAL' },
  readiness: { focus: 7, stress: 3, sleep: 7 },
  atrPoints: 4, instrument: 'MES', eveningWindowEnabled: false,
}
const sizing = { balance: 1500, live: 1500, source: 'live', status: 'ok', ageMs: 0 }
const tradeCount = { count: 1, completed: 1, open: 0, source: 'live', status: 'ok', ageMs: 0 }
const dayLosses = { count: 0, source: 'live', status: 'ok', ageMs: 0 }

const result = {
  goNoGo: 'NO-GO',
  gates: {
    window: { pass: true, reason: '' }, lossLimit: { pass: true, reason: '' },
    readiness: { pass: true, reason: '' }, volatility: { pass: true, reason: '' },
  },
  sizeSuggestion: { instrument: 'MES', stopPts: 5, riskPerContract: 25, contracts: 20, label: 'suggestion' },
}

describe('InputsPanel — InfoTips (post-teardown: discipline inputs only)', () => {
  it('renders an ⓘ for each explained control', () => {
    render(<InputsPanel ctx={ctx} set={() => {}} setSection={() => {}} />)
    const infos = screen.getAllByRole('button', { name: /^Info:/ })
    // 3 readiness + 2 atr/instr = 5 (the Evening-window switch is gone: window policy SW-3 has no setting)
    // (VIX in Dashboard; balance + trade-count + day-losses now read live in Dashboard, not typed here)
    expect(infos.length).toBeGreaterThanOrEqual(5)
  })

  it('readiness tip states the worst-of failure numbers', () => {
    render(<InputsPanel ctx={ctx} set={() => {}} setSection={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Info: Stress' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Stress ≥ 7/)
  })

  it('no orphaned/retired controls remain (VIX moved out; regime/bias/strategy/news gone)', () => {
    render(<InputsPanel ctx={ctx} set={() => {}} setSection={() => {}} />)
    for (const name of ['Info: VIX bucket', 'Info: IB extension', 'Info: Sweep side', 'Info: Gap direction', 'Info: News flag']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByText(/Bias factors/)).toBeNull()
    expect(screen.queryByText(/News flag/)).toBeNull()
  })
})

describe('Dashboard — VIX control (relocated beside the volatility gate)', () => {
  const noop = () => {}
  it('renders the VIX control with its volatility-gate tooltip', () => {
    render(<Dashboard result={result} onLogTrade={noop} journalCount={0} vixBucket="NORMAL" onVixChange={noop} vixFeed={{ status: 'off' }} sizing={sizing} balanceOverride={null} onBalanceOverride={noop} tradeCount={tradeCount} tradeCountOverride={null} onTradeCountOverride={noop} dayLosses={dayLosses} dayLossesOverride={null} onDayLossesOverride={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Info: VIX bucket' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/volatility check/i)
  })
})

describe('GateChecklist — per-gate InfoTips', () => {
  it('explains the readiness worst-of rule', () => {
    render(
      <GateChecklist
        gates={{
          window: { pass: true, reason: '' },
          lossLimit: { pass: true, reason: '' },
          readiness: { pass: false, reason: 'readiness floor breached' },
          volatility: { pass: true, reason: '' },
        }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Info: Readiness' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/WORST-OF/)
  })
})
