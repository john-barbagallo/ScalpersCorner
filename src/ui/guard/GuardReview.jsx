// DISCIPLINE GUARD V1 — Review › Execution: rapid re-entries, post-loss entries and losing runs, from the actual
// timestamps of the imported, reconstructed trades. Descriptive only: it says what happened and when, never why, and
// never calls a trade a violation of a rule that was not saved before it.
import { useMemo, useState } from 'react'
import { guardReview, versionsInScope, rulesInForce, currentVersion } from '../../guard/detect.js'
import { PRESET_RULES, describeRules, anyOn } from '../../guard/rules.js'
import { fmtEtDateTime } from '../../review/time.js'

const MIN_SAMPLE = 20
const plural = (n, w) => `${n} ${n === 1 ? w : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`}`
const usd = (c) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`
const WHY = { 'same-second': 'same-second fills (order not provable)', boundary: 'export boundary not yet confirmed', 'not-confirmable': 'not confirmable from your files', 'status-unknown': 'confirmation not known until the history reconciles' }
const SHOW = 8
const RULE_NAME = { gap: 'time between new positions', window: 'rolling limit', loss: 'pause after a loss', streak: 'losing-run pause' }

// `all` / `setAll` live in the parent (Execution): opening a trade unmounts this list, and coming back must find the same
// list and the same button (a11y M2)
function TripList({ keys, byKey, onOpen, idBase, all, setAll }) {
  const shown = all ? keys : keys.slice(0, SHOW)
  return (
    <>
      <ul className="gd-trips">{shown.map((k, i) => {
        const x = byKey.get(k)
        if (!x) return null
        const { e, f } = x
        const ctx = f.lastLoss && f.minAfterLoss != null && f.minAfterLoss < 60 ? ` · ${f.minAfterLoss < 1 ? `${Math.round(f.minAfterLoss * 60)} s` : `${f.minAfterLoss.toFixed(1)} min`} after a losing exit` : f.gapSec != null ? ` · ${Math.round(f.gapSec)} s after the previous entry` : ''
        return (
          <li key={k}><button type="button" id={`${idBase}-${i}`} className="lab-btn gd-trip" onClick={() => onOpen(k, `${idBase}-${i}`)}>
            {fmtEtDateTime(e.entryMs).slice(5)} · {e.direction === 'long' ? 'Long' : 'Short'} {e.qty} {e.symbol} · {usd(e.grossCents)}{ctx}{e.complete ? '' : ' · uncertain'}<span className="lab-vh"> — open the trade</span>
          </button></li>
        )
      })}</ul>
      {keys.length > SHOW && !all ? <button type="button" className="sc-link-btn" onClick={() => setAll(true)}>Show all {keys.length}</button> : null}
    </>
  )
}

export default function GuardReview({ trips, index, account = null, guard = null, scope = null, onOpen, ui = null, setUi = null }) {
  const scoped = useMemo(() => (guard && !guard.invalid && scope ? versionsInScope(guard.versions, scope) : []), [guard, scope])
  const cur = currentVersion(scoped)
  const mine = cur && anyOn(cur.rules) ? cur.rules : null
  const [own, setOwn] = useState({ use: null, all: {} })
  const u = ui || own
  const setU = setUi || setOwn
  const use = u.use || (mine ? 'mine' : 'preset')
  const setUse = (v) => setU((x) => ({ ...x, use: v }))
  const listProps = (k) => ({ all: Boolean(u.all[k]), setAll: () => setU((x) => ({ ...x, all: { ...x.all, [k]: true } })) })
  const rules = use === 'mine' && mine ? mine : PRESET_RULES
  const r = useMemo(() => guardReview(trips, index, { rules, account, rulesAt: scoped.length ? (ms) => rulesInForce(scoped, ms) : null }), [trips, index, rules, account, scoped])
  if (!r.entries) return null
  const d = describeRules(rules)
  const few = r.entries < MIN_SAMPLE
  const uncertainWhy = Object.entries(r.why).map(([k, n]) => `${n} ${WHY[k] || k}`).join('; ')
  return (
    <section className="lab-section gd-review" aria-labelledby="gd-rv-h" data-testid="guard-review">
      <h4 id="gd-rv-h">Discipline guard <span className="exi-pt-kind">· rapid re-entries and post-loss entries, from imported trades</span></h4>
      <p className="exi-evidence" data-testid="gd-evidence">
        <b>{plural(r.entries, 'new position')}</b> (each trade’s first fill — never a CSV row, a scale-in, an exit or a stop change)
        {' · '}<b>{r.complete} with complete evidence</b>{r.uncertain ? <> · <b>{r.uncertain} uncertain</b> ({uncertainWhy})</> : null}
        {r.overlapping ? ` · ${plural(r.overlapping, 'entry')} made while another position was still open` : ''}
        {r.sameSecond ? ` · ${r.sameSecond} in the same second as another entry or exit (order not proven)` : ''}.
      </p>
      <p className="cal-sub" data-testid="gd-sample">{few ? <b>{plural(r.entries, 'entry')}: descriptive only — too few to compare anything. </b> : null}Actual timestamps from your files; they show when you traded, not why. Gross P&amp;L (before fees): your CSV has no per-trade fees.</p>

      <fieldset className="gd-scope" data-testid="gd-whatif-src">
        <legend>What-if: measure the history with</legend>
        <label><input type="radio" name="gd-use" checked={use === 'mine' && Boolean(mine)} disabled={!mine} onChange={() => setUse('mine')} /> your current rules{mine ? '' : ' (none saved)'}</label>
        <label><input type="radio" name="gd-use" checked={!(use === 'mine' && mine)} onChange={() => setUse('preset')} /> the illustrative presets</label>
      </fieldset>
      <p className="cal-sub">What-if applies today’s choice to every trade, including trades made before any rule existed — it is a look back, not a record of broken rules.</p>
      <ul className="gd-rows" data-testid="gd-whatif">
        {d.map((x) => {
          const w = r.whatIf[x.key]
          if (!x.on) return <li key={x.key} className="mt-muted" data-testid={`gd-wi-${x.key}`}>{x.title} — off in this set.</li>
          return (
            <li key={x.key} data-testid={`gd-wi-${x.key}`}>
              <b>{x.title}</b>: {w.n ? <>{plural(w.n, 'entry')} inside it{w.uncertain ? ` (${w.uncertain} uncertain)` : ''} · {usd(w.grossCents)} together afterwards (gross)</> : 'no entry inside it'}.
              {w.n ? <TripList keys={w.keys} byKey={r.byKey} onOpen={onOpen} idBase={`gd-wi-${x.key}`} {...listProps(x.key)} /> : null}
            </li>
          )
        })}
      </ul>

      <h5 className="gd-h5">After a closed losing trade</h5>
      <p className="cal-sub">Here: entries whose most recent closed trade was a loss. The loss-pause rule above runs from the latest losing close, even if a win closed after it, so its count can be higher.</p>
      <p data-testid="gd-afterloss">{r.afterLoss.n
        ? <>{plural(r.afterLoss.n, 'entry')} came after a trade that had already closed with a gross loss{r.afterLoss.uncertain ? ` (${r.afterLoss.uncertain} uncertain)` : ''} — {r.afterLoss.wins} closed up, {r.afterLoss.losses} down, {usd(r.afterLoss.grossCents)} together (gross). {plural(r.afterRun.n, 'entry')} followed {r.afterRun.run} or more losses in a row ({usd(r.afterRun.grossCents)} gross).</>
        : 'No entry came after a closed losing trade in this history.'}</p>
      {r.afterLoss.n ? (
        <div className="gd-table-wrap">{r.afterLoss.n < MIN_SAMPLE ? <p className="cal-sub" data-testid="gd-buckets-sample">{plural(r.afterLoss.n, 'entry')} after a loss: descriptive only — too few to compare the rows.</p> : null}
        <table className="lab-table gd-table" data-testid="gd-buckets">
          <caption className="lab-vh">Entries after a closed losing trade, by how soon</caption>
          <thead><tr><th scope="col">How soon after the loss</th><th scope="col">Entries</th><th scope="col">Up / down</th><th scope="col">Gross afterwards</th></tr></thead>
          <tbody>{r.afterLoss.buckets.map((b) => <tr key={b.key}><th scope="row">{b.label}</th><td>{b.n}{b.uncertain ? ` (${b.uncertain} uncertain)` : ''}</td><td>{b.n ? `${b.wins} / ${b.losses}` : '—'}</td><td>{b.n ? usd(b.grossCents) : '—'}</td></tr>)}</tbody>
        </table></div>
      ) : null}

      <h5 className="gd-h5">Against the rules you had saved at the time</h5>
      <p data-testid="gd-adherence">{!r.adherence
        ? 'You have not saved rules for this account history, so no trade is judged against one.'
        : r.adherence.checked
          ? <>{plural(r.adherence.checked, 'entry')} had rules in force when made{r.adherence.beforeAny ? ` (${r.adherence.beforeAny} came before any saved rule and are not judged)` : ''}{r.adherence.whileOff ? ` (${r.adherence.whileOff} made while your saved rules were turned off are not judged)` : ''}: {['gap', 'window', 'loss', 'streak'].map((k) => r.adherence.outside[k].n ? `${r.adherence.outside[k].n} outside “${RULE_NAME[k]}”${r.adherence.outside[k].uncertain ? ` (${r.adherence.outside[k].uncertain} uncertain)` : ''}` : null).filter(Boolean).join(' · ') || 'none outside them'}.</>
          : r.adherence.whileOff ? `${plural(r.adherence.whileOff, 'entry')} ${r.adherence.whileOff === 1 ? 'was' : 'were'} made while your saved rules were turned off${r.adherence.beforeAny ? ` and ${r.adherence.beforeAny} before any saved rule` : ''}, so none is judged against them.`
          : `None of these ${plural(r.entries, 'entry')} was made after you saved rules, so none is judged against them.`}</p>
      {r.adherence && r.adherence.checked ? (() => {
        const keys = [...new Set(['gap', 'window', 'loss', 'streak'].flatMap((k) => r.adherence.outside[k].keys))]
        return keys.length ? <TripList keys={keys} byKey={r.byKey} onOpen={onOpen} idBase="gd-adh" {...listProps('adh')} /> : null
      })() : null}
      {cur ? <p className="cal-sub">Rules last saved {fmtEtDateTime(cur.at)} ET. Saved rules use this device’s clock; trade times come from your files.</p> : null}
    </section>
  )
}
