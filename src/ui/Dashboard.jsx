// Output side — the SESSION-CHECK read-out: the state of the four session checks (from the hard gates), the VIX
// control that feeds the volatility check, the position-size suggestion, and the log-trade action. The setup
// grade / direction / score display is retired (the systematic strategy layer is closed — see
// PROGRAM_CONCLUSION.md). The checks are advisory: they describe session discipline, never authorise a trade.

import { Select } from './controls.jsx'
import Verdict from './Verdict.jsx'
import GateChecklist from './GateChecklist.jsx'
import SizeSuggestion from './SizeSuggestion.jsx'
import SizingBalance from './SizingBalance.jsx'
import TradeCountControl from './TradeCountControl.jsx'
import DayLossesControl from './DayLossesControl.jsx'
import { InfoTip } from './InfoTip.jsx'

const HINTS = {
  gates:
    'Four session-discipline checks: window, loss limit, readiness and volatility. Any single failed check means the session check failed. Advisory only — whether to trade stays your decision; the playbook describes what to look for.',
  size:
    'SUGGESTION only — stop = 1.25 × ATR (snapped to a tick), risk = 1% of the account balance (the broker value, or a balance you entered — always labelled). Unavailable when no balance is known; flagged if the broker value is stale. Confirm before entry; never auto-applied or order-routed.',
  vix:
    'Volatility regime from VIX. <15 LOW · 15–22 NORMAL · >22 HIGH. Filled from the VIX feed when it is available; you can set it yourself. HIGH fails the volatility check.',
}

// F0 — small status line under the VIX control showing the auto-feed state. Advisory: the dropdown stays
// fully editable; this only reports what the feed last returned.
export function VixFeedNote({ vixFeed }) {
  if (!vixFeed || vixFeed.status === 'off') {
    return <div className="vix-feed vix-feed--off">Source: entered by you — the VIX feed is off in this build.</div>
  }
  if (vixFeed.status === 'loading') return <div className="vix-feed vix-feed--load">Fetching VIX…</div>
  if (vixFeed.status === 'error') {
    return (
      <div className="vix-feed vix-feed--err">
        VIX feed unavailable — the value above is entered by you, not from the feed.{' '}
        <button className="vix-feed__btn" onClick={vixFeed.refresh}>retry</button>
      </div>
    )
  }
  const d = vixFeed.data || {}
  return (
    <div className="vix-feed vix-feed--ok">
      Source: VIX feed — <b>{d.value}</b> → <b>{d.bucket}</b>
      {d.date ? <span className="vix-feed__date"> · as of {d.date}</span> : null} · you can change it{' '}
      <button className="vix-feed__btn" onClick={vixFeed.refresh}>↻</button>
    </div>
  )
}

export default function Dashboard({ result, onLogTrade, journalCount, vixBucket, onVixChange, vixFeed, sizing, balanceOverride, onBalanceOverride, tradeCount, tradeCountOverride, onTradeCountOverride, dayLosses, dayLossesOverride, onDayLossesOverride }) {
  // Defensive default so the dashboard degrades to "suspended" rather than crashing if sizing isn't wired.
  const sz = sizing || { balance: null, live: null, source: null, status: 'suspended', ageMs: null }
  return (
    <div className="panel">
      <h2>Session read-out</h2>

      {/* The state of the session checks — advisory, never a permission to trade. */}
      <Verdict state={result.goNoGo === 'GO' ? 'complete' : 'failed'} />

      <h3>Session checks <InfoTip text={HINTS.gates} label="Session checks" /></h3>
      <div className="dash-vix">
        <Select label="VIX bucket" hint={HINTS.vix} value={vixBucket} onChange={onVixChange} options={['LOW', 'NORMAL', 'HIGH']} />
        <VixFeedNote vixFeed={vixFeed} />
      </div>
      <GateChecklist gates={result.gates} />
      <TradeCountControl tradeCount={tradeCount} override={tradeCountOverride} onOverride={onTradeCountOverride} />
      <DayLossesControl dayLosses={dayLosses} override={dayLossesOverride} onOverride={onDayLossesOverride} />

      <h3>Position size <InfoTip text={HINTS.size} label="Position size" /></h3>
      <SizingBalance sizing={sz} override={balanceOverride} onOverride={onBalanceOverride} />
      <SizeSuggestion size={result.sizeSuggestion} sizing={sz} />

      <div className="actions">
        <button className="primary" onClick={onLogTrade}>
          Log trade
        </button>
        <span className="journal-count">{journalCount} in the journal</span>
      </div>
    </div>
  )
}
