// Sizing-balance readout + manual override. Follows the VIX pattern: the LIVE account balance is the
// default; an explicit override is possible and, when active, VISIBLY MARKED; the override is never
// sticky-by-accident (empty field = no override, and it lives in in-memory state that resets on reload).

import { fmtAge } from './SizeSuggestion.jsx'

const money = (x) =>
  x == null || !Number.isFinite(Number(x)) ? '—' : (x < 0 ? '-$' : '$') + Math.abs(Number(x)).toLocaleString(undefined, { maximumFractionDigits: 2 })

export default function SizingBalance({ sizing, override, onOverride }) {
  const active = override != null && override !== ''
  return (
    <div className="sizing-balance">
      <div className="sizing-balance__state">
        {sizing.status === 'suspended' ? (
          <span className="sb-bad">balance not available — broker not connected (enter it yourself)</span>
        ) : sizing.status === 'invalid' ? (
          <span className="sb-bad">{sizing.reason}</span>
        ) : sizing.source === 'override' ? (
          <span className="sb-override">
            using <b>{money(sizing.balance)}</b> · entered by you
            {sizing.live != null ? <span className="sb-live-note"> · broker shows {money(sizing.live)}</span> : null}
          </span>
        ) : (
          <span className={sizing.status === 'stale' ? 'sb-stale' : 'sb-ok'}>
            broker balance <b>{money(sizing.balance)}</b>
            {sizing.ageMs != null ? <span className="sb-age"> · {fmtAge(sizing.ageMs)} old{sizing.status === 'stale' ? ' · STALE' : ''}</span> : null}
          </span>
        )}
      </div>

      <div className="sizing-balance__override">
        <label className="sb-ovr-label">
          Override&nbsp;$
          <input
            type="number"
            min={0}
            step={100}
            className="sb-ovr-input"
            value={override == null ? '' : override}
            placeholder="live"
            onChange={(e) => onOverride(e.target.value === '' ? null : Number(e.target.value))}
          />
        </label>
        {active ? (
          <button className="sb-ovr-clear" onClick={() => onOverride(null)} title="clear override, return to live balance">
            clear
          </button>
        ) : null}
      </div>
    </div>
  )
}
