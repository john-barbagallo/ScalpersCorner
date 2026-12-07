// Review Overview V2.1 (2026-11-15): WHICH saved rows the figures below describe, said first and in one line, with the
// way to change it. The full scope chooser (ScopeBar) opens on request — and opens by itself whenever the view is not
// all saved history or carries a note (a cut round trip, a withheld fee): a subset is never shown as the whole history.
// Display only: the scope is view state (review/scope.js); nothing here changes the history or any figure.
//
// onChange(scope, quick): quick = one of the two buttons on the line (the options then open / close by themselves again);
// a choice inside the options keeps them as they are. res: resolveScope(...) of the shown scope; latest: resolveScope(...) of the account's latest import, or null when the
// history has only one import (then the two are the same rows) — the incident 2026-10-30 rule stays visible: the latest
// file's own figures are one line away, named as the latest import, never read as the whole history.

import ScopeBar from './ScopeBar.jsx'
import { usd } from './format.js'
import { plural } from './copy.js'

const span = (days) => (!days.length ? '' : days[0] === days[days.length - 1] ? days[0] : `${days[0]} – ${days[days.length - 1]}`)

export default function ScopeHeader({ id, opts, scope, res, onChange, open, onToggle, latest = null, withheldFeeDays = [], edgeIdeas = 0, onCheck = null }) {
  if (!opts.account) return null
  // a subset only when rows of this account are really left out (a date range that covers every day is the whole history)
  const all = scope.kind === 'all' || (!res.outsideRows && !res.partialTrips.length)
  const multi = opts.accounts.length > 1
  const regionId = `${id}-scope`
  return (
    <div className={`lab-showing${all ? '' : ' lab-showing--subset'}`} data-testid="lab-showing">
      <p className="lab-showing__line" id={`${id}-h`} tabIndex={-1}>
        <span className="lab-showing__k">Showing</span>{' '}
        <b className="lab-showing__what" data-testid="lab-showing-what">{res.label}</b>
        {/* the account label always (financial review L3); with several, that they are never added together */}
        <> · <b data-testid="lab-showing-account">{opts.account}</b>{multi ? <span className="lab-showing__muted"> (other account labels are never added in)</span> : null}</>
        {!all ? <span className="lab-showing__flag" data-testid="lab-showing-subset"> — not all saved history</span> : null}
        <span className="lab-showing__facts" data-testid="lab-showing-facts">
          <span className="lab-showing__sep" aria-hidden="true">· </span>{plural(res.trips.length, 'round trip')} <span className="lab-showing__muted">({plural(res.rows, 'platform row')} in your CSV {opts.imports.length > 1 ? 'files' : 'file'})</span>
          {' · '}{plural(res.days.length, 'trading day')}{res.days.length ? ` (${span(res.days)})` : ''}
        </span>
        <span className="lab-showing__acts">
          {scope.kind !== 'all' ? <button type="button" className="lab-btn lab-showing__all" onClick={() => onChange({ kind: 'all', account: scope.account }, true)} data-testid="lab-showing-all">Show all saved history</button> : null}
          <button type="button" className="sc-link-btn lab-showing__change" aria-expanded={open} aria-controls={regionId} onClick={onToggle} data-testid="lab-showing-change">
            {open ? 'Hide the scope options' : 'Change what this covers'}
          </button>
        </span>
      </p>
      {latest && latest.scope.importId && scope.kind !== 'latest' ? (
        <p className="lab-showing__latest" data-testid="lab-showing-latest">
          <span className="lab-showing__k">Latest import</span> {latest.label.replace(/^Latest import: /, '')} · {plural(latest.trips.length, 'round trip')} · gross{' '}
          <span className={latest.tripGrossCents >= 0 ? 'lab-pos' : 'lab-neg'}>{usd(latest.tripGrossCents)}</span>
          {/* financial review M1: a round trip this file holds only part of is not in that figure — said here, beside it, so the
              line never reads as the export's own total without its reason */}
          {latest.partialTrips.length ? (
            <span className="lab-showing__muted" data-testid="lab-showing-latest-cut">
              {' '}· not counted here: {plural(latest.partialTrips.length, 'round trip')} this file holds only part of ({usd(latest.partialGrossCents)} gross for the whole {latest.partialTrips.length === 1 ? 'round trip' : 'round trips'})
            </span>
          ) : null}{' '}
          <button type="button" className="sc-link-btn" onClick={() => onChange({ kind: 'latest', account: scope.account }, true)} data-testid="lab-showing-latest-btn">Show only this import</button>
        </p>
      ) : null}
      <div id={regionId} hidden={!open}>
        {open ? <ScopeBar opts={opts} scope={scope} res={res} onChange={(x) => onChange(x, false)} withheldFeeDays={withheldFeeDays} edgeIdeas={edgeIdeas} onCheck={onCheck} /> : null}
      </div>
    </div>
  )
}
