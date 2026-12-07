// Today's day-losses readout + manual override, feeding the loss-limit gate. Same pattern as the trade
// count: the LIVE fill-derived count is the default; an explicit override is possible and, when active,
// VISIBLY MARKED; the override is in-memory only (resets on reload). Source visible at a glance.

import { InfoTip } from './InfoTip.jsx'
import { fmtAge } from './SizeSuggestion.jsx'

const HINT =
  'Counts completed round-trips today whose P&L is negative NET OF COMMISSION — read live under the read-only wall, not typed. Scratch (net 0) and open positions do not count. If it can’t be read, the cap fails CLOSED (NO-GO) rather than assuming zero. Override only if fills lag or a trade happened outside Tradovate.'

export default function DayLossesControl({ dayLosses, override, onOverride }) {
  const dl = dayLosses || { count: null, source: null, status: 'unavailable', ageMs: null }
  const active = override != null && override !== ''
  return (
    <div className="tradecount">
      <div className="tradecount__state">
        <span className="tradecount__label">Losses today <InfoTip text={HINT} label="Losses today" /></span>
        {dl.status === 'unavailable' ? (
          <span className="tc-bad">not available — broker not connected (enter your own count)</span>
        ) : dl.source === 'override' ? (
          <span className="tc-override"><b>{dl.count}</b> · entered by you — not broker verified</span>
        ) : (
          <span className={dl.status === 'stale' ? 'tc-stale' : 'tc-ok'}>
            <b>{dl.count}</b> <span className="tc-breakdown">(net of commission)</span>
            {dl.ageMs != null ? <span className="tc-age"> · {fmtAge(dl.ageMs)} old{dl.status === 'stale' ? ' · STALE' : ''}</span> : null}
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
