// Today's-trades readout + manual override, feeding the 3-trade cap. Same pattern as the sizing balance:
// the LIVE fill-derived count is the default; an explicit override is possible and, when active, VISIBLY
// MARKED; the override is in-memory only (resets on reload). The gate detail shows "N of 3 trades used";
// this makes the SOURCE visible at a glance — live / stale / overridden / unavailable.

import { InfoTip } from './InfoTip.jsx'
import { fmtAge } from './SizeSuggestion.jsx'

const HINT =
  'Counts completed round-trips in today’s ET session (futures roll 6:00pm ET) plus any currently-open position, read live under the read-only wall — not a hand-typed number. If it can’t be read, the cap fails CLOSED (NO-GO) rather than assuming zero. Override only if fills lag or a trade happened outside Tradovate.'

export default function TradeCountControl({ tradeCount, override, onOverride }) {
  const tc = tradeCount || { count: null, source: null, status: 'unavailable', ageMs: null }
  const active = override != null && override !== ''
  return (
    <div className="tradecount">
      <div className="tradecount__state">
        <span className="tradecount__label">Trades today <InfoTip text={HINT} label="Trades today" /></span>
        {tc.status === 'unavailable' ? (
          <span className="tc-bad">not available — broker not connected (enter your own count)</span>
        ) : tc.source === 'override' ? (
          <span className="tc-override"><b>{tc.count}</b> · entered by you — not broker verified</span>
        ) : (
          <span className={tc.status === 'stale' ? 'tc-stale' : 'tc-ok'}>
            <b>{tc.count}</b>
            {tc.completed != null ? <span className="tc-breakdown"> ({tc.completed} closed{tc.open ? ' + 1 open' : ''})</span> : null}
            {tc.ageMs != null ? <span className="tc-age"> · {fmtAge(tc.ageMs)} old{tc.status === 'stale' ? ' · STALE' : ''}</span> : null}
          </span>
        )}
      </div>
      <div className="tradecount__override">
        <label className="tc-ovr-label">
          Override&nbsp;#
          <input
            type="number"
            min={0}
            step={1}
            className="tc-ovr-input"
            value={override == null ? '' : override}
            placeholder="live"
            onChange={(e) => onOverride(e.target.value === '' ? null : Number(e.target.value))}
          />
        </label>
        {active ? (
          <button className="tc-ovr-clear" onClick={() => onOverride(null)} title="clear override, return to the live count">
            clear
          </button>
        ) : null}
      </div>
    </div>
  )
}
