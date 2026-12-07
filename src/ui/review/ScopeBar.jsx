// Trade Review Lab — V1.2 scope bar: WHICH saved rows the Overview, Performance and Daily review figures describe.
// Rendered once, inside the active scoped tab, directly above the figures it governs. Choosing a scope changes the view
// only — every import stays in the saved history (review/scope.js).

import { usd } from './format.js'
import { plural } from './copy.js'

const KINDS = [
  ['latest', 'Latest import'],
  ['range', 'Date range'],
  ['all', 'All saved history'],
  ['import', 'One import'],
]
const span = (days) => (days[0] === days[days.length - 1] ? days[0] : `${days[0]} – ${days[days.length - 1]}`)

export default function ScopeBar({ opts, scope, res, onChange, withheldFeeDays = [], edgeIdeas = 0, onCheck = null }) {
  if (!opts.account) return null
  const set = (patch) => onChange({ ...scope, ...patch })
  const kind = scope.kind
  return (
    <section className="lab-scope" aria-labelledby="lab-scope-h" data-testid="lab-scope">
      <h3 className="lab-scope__h" id="lab-scope-h" tabIndex={-1}>What these figures cover</h3>
      <div className="lab-scope__row">
        {opts.accounts.length > 1 ? (
          <label className="sl-f lab-scope__acct">
            <span>Account</span>
            <select aria-label="Account" value={opts.account} onChange={(e) => onChange({ kind: scope.kind, account: e.target.value })}>
              {opts.accounts.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        ) : <span className="lab-scope__one">Account: <b>{opts.account}</b></span>}
        <div className="lab-seg" role="radiogroup" aria-labelledby="lab-scope-h">
          {KINDS.filter(([k]) => k !== 'import' || opts.imports.length > 1).map(([k, label]) => (
            <label key={k} className={`lab-seg__opt ${kind === k ? 'lab-seg__opt--on' : ''}`}>
              <input type="radio" name="lab-scope-kind" value={k} checked={kind === k} onChange={() => set({ kind: k, ...(k === 'range' ? { from: scope.from || opts.firstDay, to: scope.to || opts.lastDay } : {}), ...(k === 'import' ? { importId: scope.importId || opts.latestImportId } : {}) })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </div>
      {kind === 'range' ? (
        <div className="lab-scope__row">
          <label className="sl-f"><span>From trading day</span><input type="date" aria-label="From trading day" value={scope.from || ''} min={opts.firstDay || undefined} max={opts.lastDay || undefined} onChange={(e) => set({ from: e.target.value })} /></label>
          <label className="sl-f"><span>To trading day</span><input type="date" aria-label="To trading day" value={scope.to || ''} min={opts.firstDay || undefined} max={opts.lastDay || undefined} onChange={(e) => set({ to: e.target.value })} /></label>
        </div>
      ) : null}
      {kind === 'import' ? (
        <div className="lab-scope__row">
          <label className="sl-f sl-f--wide">
            <span>Import</span>
            <select aria-label="Import" value={scope.importId || ''} onChange={(e) => set({ importId: e.target.value })}>
              {opts.imports.map((i) => <option key={i.importId} value={i.importId}>{i.fileName} · {i.firstDay === i.lastDay ? i.firstDay : `${i.firstDay} – ${i.lastDay}`} · {plural(i.rowsHeld, 'row')}</option>)}
            </select>
          </label>
        </div>
      ) : null}
      <p className="lab-scope__now" data-testid="lab-scope-now">
        <b>{res.label}</b>
        {' · '}{plural(res.rows, 'platform row')} · {plural(res.trips.length, 'round trip')} · {plural(res.days.length, 'trading day')}
        {res.days.length ? ` (${span(res.days)})` : ''}
        {' · '}gross <span className={res.tripGrossCents >= 0 ? 'lab-pos' : 'lab-neg'}>{usd(res.tripGrossCents)}</span>
      </p>
      <ul className="lab-scope__notes">
        {res.outsideRows ? <li>{plural(res.outsideRows, 'more row')} of this account {res.outsideRows === 1 ? 'is' : 'are'} kept in your saved history, outside this view.</li> : null}
        {res.otherAccountRows ? <li>{plural(res.otherAccountRows, 'row')} of other accounts {res.otherAccountRows === 1 ? 'is' : 'are'} never combined with this one.</li> : null}
        {res.partialTrips.length ? <li data-testid="lab-scope-partial">{plural(res.partialTrips.length, 'round trip')} {res.partialTrips.length === 1 ? 'has' : 'have'} rows on both sides of this view&apos;s edge ({usd(res.partialGrossCents)} gross): {res.partialTrips.length === 1 ? 'it is' : 'they are'} left out of the round-trip figures, never split.</li> : null}
        {res.cutDays.length ? <li data-testid="lab-scope-cut">This view holds only part of {res.cutDays.join(', ')}: those days&apos; figures describe the part shown.</li> : null}
        {withheldFeeDays.length ? <li data-testid="lab-scope-fees">The fees you typed for {withheldFeeDays.join(', ')} cover trades outside this view (another import, another account or a cut round trip), so they are not used here and those days show no net. Your typed fees are unchanged.</li> : null}
        {edgeIdeas ? <li>{plural(edgeIdeas, 'confirmed idea')} {edgeIdeas === 1 ? 'has' : 'have'} trades both inside and outside this view and {edgeIdeas === 1 ? 'is' : 'are'} left out of the idea figures here.</li> : null}
        {res.scope.note ? <li>Shown: {res.label.toLowerCase()} ({res.scope.note}).</li> : null}
      </ul>
      <details className="lab-fine">
        <summary>What always uses all saved history</summary>
        <p>Always all saved history: Reconciliation, Dates covered, the whole-history report figures, Journal sync, Session Check and the Today line.</p>
      </details>
      {onCheck ? <button type="button" className="lab-btn lab-scope__check" onClick={onCheck}>Check against your broker summary</button> : null}
    </section>
  )
}
