// TRADING INTELLIGENCE V1 — Review › Findings. One connected loop over the trader's own imported trades:
//   FIND a pattern (intel/findings.js) -> INSPECT its exact trades (Review Desk, tradeSet) -> ADOPT a voluntary rule
//   (a new Discipline Guard version, only after an explicit confirmation) -> MEASURE what came after (progressSince).
// Descriptive only: associations with their sample sizes and evidence, never a cause, an emotion, a score or money "saved".
// Advisory only: an adopted rule never blocks an order — Scalpers Corner has no broker connection.
import { useEffect, useMemo, useRef, useState } from 'react'
import { tradingFindings, findingOptions, normalizeFilters, ruleFromFinding, progressSince, FINDINGS_VERSION } from '../../intel/findings.js'
import { FINDINGS } from '../../intel/findingsConfig.js'
import { adoptionsInScope, evidenceOf, newAdoptId } from '../../intel/findingStore.js'
import { statusIndex } from '../../execution/evidence.js'
import { executionIntel } from '../../execution/insights.js'
import { versionsInScope, currentVersion } from '../../guard/detect.js'
import { OFF_RULES, describeRules, weakenings, anyOn } from '../../guard/rules.js'
import { newGuardId } from '../../guard/guardStore.js'
import { fmtEtDateTime } from '../../review/time.js'
import { fmtTradeDate } from '../../journal/journalView.js'
import { usd as usdAscii, pct, tone } from './format.js'
import { plural } from './copy.js'

const WHY = { 'same-second': 'same-second fills (order not provable)', boundary: 'export boundary not yet confirmed', 'not-confirmable': 'not confirmable from your files', 'status-unknown': 'confirmation not known until the history reconciles' }
const RULE_NAME = { gap: 'time between new positions', window: 'rolling limit', loss: 'pause after a loss', streak: 'losing-run pause' }
const PLATFORM = { tradovate: 'Tradovate', ninjatrader: 'NinjaTrader', topstepx: 'TopstepX' }

// What Findings says when it shows no finding (SC-036: the sentence follows the state — a checked pattern that sat lower
// here but did not repeat is said, never covered by "every pattern did as well or better").
export function emptyFindingsText(r, totalMin) {
  if (r.complete < totalMin) return <>Not enough evidence for a finding yet: <b>{r.complete} counted {r.complete === 1 ? 'trade' : 'trades'}</b> in this filter, and a finding needs at least {totalMin}.{r.uncertain ? ` ${r.uncertain} more would count once their evidence is complete.` : ''} Findings never fill a gap with a guess.</>
  const lower = (r.checked || []).filter((f) => f.notRepeated).length
  if (lower) return `Nothing stands out in this filter as a finding: ${lower === 1 ? '1 pattern sat' : `${lower} patterns sat`} lower here but did not hold in both your older and newer trades, so ${lower === 1 ? 'it is' : 'they are'} not shown as a finding (see Also checked). That is a description of these trades, not a guarantee.`
  return 'Nothing stands out in this filter: every pattern with enough evidence did as well as, or better than, the rest. That is a description of these trades, not a guarantee.'
}
// money with a true minus, like the Review Desk
const usd = (c) => usdAscii(c).replace(/^-/, '−')
const rnd = (c) => (c == null ? null : Math.round(c))
// what an association does NOT show, named for the pattern's own factor
const FACTOR = { timing: 'the timing', frequency: 'the number of trades', time: 'the time of day', size: 'the size', setup: 'the setup' }
const short = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')

// a group / rest comparison drawn on one shared gross-per-trade axis (the numbers are in the text beside it)
function Dumbbell({ a, b, lo, hi }) {
  const W = 320, H = 30, pad = 8
  const x = (v) => pad + ((v - lo) / (hi - lo || 1)) * (W - 2 * pad)
  const zero = lo < 0 && hi > 0 ? x(0) : null
  return (
    <svg className="fd-bell" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" focusable="false">
      <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} className="fd-bell__axis" />
      {zero != null ? <line x1={zero} x2={zero} y1={3} y2={H - 3} className="fd-bell__zero" /> : null}
      <line x1={x(a)} x2={x(b)} y1={H / 2} y2={H / 2} className="fd-bell__gap" />
      <circle cx={x(b)} cy={H / 2} r={5} className="fd-bell__rest" />
      <rect x={x(a) - 5} y={H / 2 - 5} width={10} height={10} className="fd-bell__grp" />
    </svg>
  )
}

function Strength({ s }) {
  if (!s) return null
  return s.level === 'repeated'
    ? <span className="rv-chip rv-chip--ok fd-str" data-testid="fd-strength">Repeated · {s.days} trading days, older and newer trades</span>
    : <span className="rv-chip rv-chip--muted fd-str" data-testid="fd-strength">Observed · {s.days < FINDINGS.repeatDays ? `${plural(s.days, 'trading day')} so far` : `not in both the older and newer trades`}</span>
}

const sideText = (s) => `${plural(s.n, 'trade')}, ${s.wins} up / ${s.losses} down, average ${usd(rnd(s.avgCents))}`

// what a before / after comparison still waits for (both floors: FINDINGS.progressMin trades, FINDINGS.progressDays days)
function stillNeeded(r) {
  const parts = [r.trades ? `${r.trades} more counted ${r.trades === 1 ? 'trade' : 'trades'}` : '', r.days ? `${r.days} more trading ${r.days === 1 ? 'day' : 'days'}` : ''].filter(Boolean)
  return parts.length ? `It needs ${parts.join(' and ')}.` : ''
}

export default function FindingsDesk({ lab, state, execSnap, execution, history = null, readOnly = false, ui, setUi, onInspect }) {
  const trips = lab.trips || []
  const index = useMemo(() => statusIndex(execSnap), [execSnap])
  const opts = useMemo(() => findingOptions(trips, state && state.decisions), [trips, state])
  const filters = normalizeFilters(ui.filters || {}, opts)
  const planRows = useMemo(() => {
    if (!execution || !execution.plans || execution.invalid || !state) return null
    try { return executionIntel(lab, state, execution.plans, { account: null, historyId: execution.historyId, evalId: execution.evalId, mode: execution.mode, obs: execution.obs, linkSession: execution.linkSession || null, readinessFields: execution.readinessFields || [] }).rows } catch { return null }
  }, [lab, state, execution])
  const fKey = JSON.stringify(filters)
  const firstF = useRef(true)
  const r = useMemo(() => (filters.account ? tradingFindings(trips, index, filters, { decisions: state && state.decisions, planRows }) : null), [trips, index, fKey, state, planRows]) // eslint-disable-line react-hooks/exhaustive-deps
  const userF = useRef(0) // a11y re-check: only the trader's own filter changes are announced (never an import's correction)
  const setF = (patch) => { userF.current++; setUi((u) => ({ ...u, filters: { ...filters, ...patch }, ask: null })) }
  const scope = execution ? { historyId: execution.historyId, evalId: execution.evalId, mode: execution.mode } : null
  const guard = execution && execution.guard ? execution.guard : null
  const adopt = execution && execution.adopt ? execution.adopt : null
  const scopedV = useMemo(() => (guard && guard.state && !guard.state.invalid && scope ? versionsInScope(guard.state.versions, scope) : []), [guard, scope && scope.historyId, scope && scope.evalId, scope && scope.mode]) // eslint-disable-line react-hooks/exhaustive-deps
  const curV = currentVersion(scopedV)
  const adoptions = useMemo(() => (adopt && adopt.state && !adopt.state.invalid && scope ? adoptionsInScope(adopt.state.items, scope).filter((x) => x.account === filters.account) : []), [adopt, scope && scope.historyId, scope && scope.evalId, scope && scope.mode, filters.account]) // eslint-disable-line react-hooks/exhaustive-deps
  const canAdopt = Boolean(guard && guard.update && adopt && adopt.update && !guard.state.invalid && !adopt.state.invalid && !readOnly && execution.current !== false)
  const [msg, setMsg] = useState(null)
  const msgRef = useRef(null), askRef = useRef(null), stopYesRef = useRef(null)
  // a11y M2: a filter change is said once in a polite region (focus stays where it is)
  const [said, setSaid] = useState('')
  const [focusMsg, setFocusMsg] = useState(0)
  useEffect(() => { if (focusMsg && msgRef.current) msgRef.current.focus() }, [focusMsg])
  useEffect(() => { if (ui.ask && askRef.current) askRef.current.focus() }, [ui.ask])
  // a11y H1: the stop question takes focus when it opens (its button is gone)
  useEffect(() => { if (ui.stop && stopYesRef.current) stopYesRef.current.focus() }, [ui.stop])
  // coming back from the Review Desk: the button that opened it takes focus again
  useEffect(() => {
    if (!ui.returnTo) return
    const id = ui.returnTo
    setUi((u) => ({ ...u, returnTo: null }))
    // a11y L2: the button may be gone (the finding changed) — the Findings heading takes focus instead, never <body>
    requestAnimationFrame(() => { const el = document.getElementById(id) || document.getElementById('fd-h'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus() } })
  }, [ui.returnTo]) // eslint-disable-line react-hooks/exhaustive-deps

  // eslint-disable-next-line react-hooks/rules-of-hooks
  useEffect(() => {
    if (firstF.current) { firstF.current = false; return }
    if (!userF.current || !r) return
    userF.current = 0
    // the same words twice are still announced: a no-break space alternates at the end
    setSaid((prev) => { const t = `Filter applied: ${plural(r.entries, 'trade')}, ${r.complete} counted, ${r.findings.length ? plural(r.findings.length, 'finding') : 'no finding'}.`; return prev === t ? `${t} ` : t })
  }, [fKey]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!trips.length) return null
  if (!r) return null

  const inspect = (label, keys, btnId, start = null) => onInspect({ label, keys, start, returnTo: btnId })
  const activeChips = [
    filters.from || filters.to ? { k: 'dates', text: `${filters.from ? short(filters.from) : 'first day'} – ${filters.to ? short(filters.to) : 'last day'}`, clear: { from: null, to: null } } : null,
    filters.root ? { k: 'root', text: `Contract ${filters.root}`, clear: { root: null } } : null,
    filters.setup ? { k: 'setup', text: `Setup “${filters.setup}”`, clear: { setup: null } } : null,
  ].filter(Boolean)
  // a11y H2: a removed chip hands focus to the next chip, else to the select it came from — never <body>
  const refocus = (sel) => requestAnimationFrame(() => { const el = document.querySelector(sel); if (el) el.focus() })
  const removeChip = (c, i) => {
    setF(c.clear)
    const next = activeChips[i + 1] || activeChips[i - 1]
    refocus(next ? `.fd-chip[data-chip="${next.k}"]` : `[data-testid="fd-f-${c.k === 'dates' ? 'from' : c.k}"]`)
  }
  const activeFor = (key) => adoptions.find((x) => x.finding === key && x.endedAt == null) || null

  const confirmAdopt = (f, shown = null) => {
    const now = Date.now()
    // financial review M4: the rules in force are read from the guard record AS IT IS ON DISK inside its read-check-write,
    // so a stricter rule saved meanwhile (another tab) is kept and never silently replaced by an older copy
    let plan = null, versionId = null, changedOnDisk = false
    const g = guard.update((x) => {
      const cur = currentVersion(versionsInScope(x.versions, scope))
      const inForce = cur ? cur.rules : OFF_RULES
      plan = ruleFromFinding(f, inForce)
      if (!plan) return { error: 'no rule type fits this finding' }
      // the rules saved must be exactly the ones the trader was shown (another tab may have changed them since)
      if (shown && JSON.stringify(plan.rules) !== JSON.stringify(shown.rules)) { changedOnDisk = true; return { error: 'your saved rules changed in another tab since this was shown — check the rule again before saving' } }
      if (weakenings(inForce, plan.rules).length) return { error: 'this would loosen a rule you already keep' }
      if (plan.change === 'same') { versionId = cur.id; return null } // already at least this strict: nothing is written
      const v = { id: newGuardId('gv', now), at: now, h: scope.historyId || null, e: scope.historyId ? null : scope.evalId || null, rules: plan.rules, weakened: [] }
      versionId = v.id
      return { versions: [...x.versions, v], pauses: x.pauses }
    })
    if (!g.ok || !plan || !versionId) { setMsg({ ok: false, text: `Not saved: ${(g && g.message) || 'the rule could not be prepared'}. Nothing was changed.` }); if (!changedOnDisk) setUi((u) => ({ ...u, ask: null })); setFocusMsg((n) => n + 1); return }
    const item = {
      id: newAdoptId(now), at: now, h: scope.historyId || null, e: scope.historyId ? null : scope.evalId || null, account: filters.account,
      finding: f.key, title: f.title, ruleKey: f.rule.key, versionId, change: plan.change,
      filters: { from: filters.from, to: filters.to, root: filters.root, setup: filters.setup }, evidence: evidenceOf(f, FINDINGS_VERSION),
    }
    const a = adopt.update((x) => ({ items: [...x.items, item] }))
    const ruleTitle = describeRules(plan.rules).find((x) => x.key === f.rule.key).title
    setUi((u) => ({ ...u, ask: null }))
    setFocusMsg((n) => n + 1)
    if (!a.ok) setMsg({ ok: false, text: plan.change === 'same' ? `Not saved: ${a.message}.` : `Your rule “${ruleTitle}” was saved, but this device could not keep the finding’s evidence for the before / after comparison: ${a.message}.` })
    else setMsg({ ok: true, text: `${plan.change === 'same' ? `Tracking “${ruleTitle}”, which you already keep` : `Saved “${ruleTitle}”`} — from ${fmtEtDateTime(now)} ET for this account history. Session Check and Today show it; trades before now are never judged by it.` })
  }
  const stopTracking = (x) => {
    const now = Date.now()
    const a = adopt.update((g) => ({ items: g.items.map((y) => (y.id === x.id ? { ...y, endedAt: now } : y)) }))
    setUi((u) => ({ ...u, stop: null }))
    setFocusMsg((n) => n + 1)
    setMsg(a.ok ? { ok: true, text: `Stopped comparing “${x.title}” from ${fmtEtDateTime(now)} ET. The rule itself is unchanged — change it in Session Check › Discipline if you want to.` } : { ok: false, text: `Not saved: ${a.message}.` })
  }

  const evaluated = [...r.findings, ...r.checked]
  const vals = evaluated.flatMap((f) => [f.group.avgCents, f.rest.avgCents]).filter((v) => v != null)
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals)
  const plat = r.source.platforms.map((p) => PLATFORM[p] || p).join(' and ')
  const uncertainWhy = Object.entries(r.why).map(([k, n]) => `${n} ${WHY[k] || k}`).join('; ')

  return (
    <section className="fd" aria-labelledby="fd-h" data-testid="findings-desk">
      <div className="fd-head">
        <h3 id="fd-h" className="fd-title" tabIndex={-1}>Findings <span className="fd-title__sub">patterns in your own trades</span></h3>

      </div>

      <div className="fd-filters" role="group" aria-label="Filter the findings" data-testid="fd-filters">
        {opts.accounts.length > 1 ? (
          <label className="fd-f"><span>Account</span>
            <select value={filters.account} onChange={(e) => setF({ account: e.target.value })} data-testid="fd-f-account">{opts.accounts.map((a) => <option key={a} value={a}>{a}</option>)}</select>
          </label>
        ) : <span className="fd-f fd-f--fixed"><span>Account</span><b>{filters.account}</b></span>}
        <label className="fd-f"><span>From</span>
          <select value={filters.from || ''} onChange={(e) => setF({ from: e.target.value || null })} data-testid="fd-f-from"><option value="">First day</option>{opts.days.map((d) => <option key={d} value={d}>{short(d)}</option>)}</select>
        </label>
        <label className="fd-f"><span>To</span>
          <select value={filters.to || ''} onChange={(e) => setF({ to: e.target.value || null })} data-testid="fd-f-to"><option value="">Last day</option>{opts.days.map((d) => <option key={d} value={d}>{short(d)}</option>)}</select>
        </label>
        <label className="fd-f"><span>Contract</span>
          <select value={filters.root || ''} onChange={(e) => setF({ root: e.target.value || null })} data-testid="fd-f-root"><option value="">All contracts</option>{opts.roots.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        </label>
        {opts.setups.length ? (
          <label className="fd-f"><span>Setup</span>
            <select value={filters.setup || ''} onChange={(e) => setF({ setup: e.target.value || null })} data-testid="fd-f-setup"><option value="">All trades</option>{opts.setups.map((x) => <option key={x} value={x}>{x}</option>)}</select>
          </label>
        ) : null}
        {activeChips.length ? (
          <div className="fd-chips" data-testid="fd-chips">
            <span className="lab-vh">{plural(activeChips.length, 'filter')} on:</span>
            {activeChips.map((c, i) => <button key={c.k} type="button" className="rv-chip fd-chip" data-chip={c.k} onClick={() => removeChip(c, i)} aria-label={`Remove filter: ${c.text}`}>{c.text} <span aria-hidden="true">×</span></button>)}
            <button type="button" className="sc-link-btn" onClick={() => { setF({ from: null, to: null, root: null, setup: null }); refocus('[data-testid="fd-f-from"]') }}>Clear filters</button>
          </div>
        ) : null}
      </div>

      <p className="fd-evidence" data-testid="fd-evidence">
        <span className="rv-chip"><b>{plural(r.entries, 'trade')}</b> in this filter</span> <span className="rv-chip rv-chip--ok"><b>{r.complete}</b> counted</span>
        {r.uncertain ? <> <span className="rv-chip rv-chip--warn"><b>{r.uncertain}</b> not counted</span></> : null} <span className="rv-chip rv-chip--muted">gross before fees</span>
      </p>

      {evaluated.length ? (
        <figure className="fd-viz" data-testid="fd-viz">
          <figcaption className="fd-viz__cap"><b>Average gross result per trade</b> — <span className="fd-key fd-key--grp" aria-hidden="true" />the trades in each pattern against <span className="fd-key fd-key--rest" aria-hidden="true" />the rest of this filter<span className="fd-viz__scale" aria-hidden="true"> · scale {usd(rnd(lo))} to {usd(rnd(hi))}, dashed line at $0</span></figcaption>
          <table className="fd-viz__t" role="table">
            <caption className="lab-vh">Average gross result per trade: each pattern against the rest</caption>
            <thead className="fd-viz__h" role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Pattern</th><th scope="col" role="columnheader"><span className="fd-key fd-key--grp" aria-hidden="true" />In the pattern · trades</th><th scope="col" role="columnheader"><span className="fd-key fd-key--rest" aria-hidden="true" />The rest · trades</th><th scope="col" role="columnheader"><span className="lab-vh">Chart</span></th></tr></thead>
            <tbody role="rowgroup">{evaluated.map((f) => (
              <tr key={f.key} role="row" className={f.status === 'checked' ? 'fd-viz__r fd-viz__r--quiet' : 'fd-viz__r'}>
                <th scope="row" role="rowheader" className="fd-viz__n">{f.title}</th>
                <td role="cell" className={`fd-viz__v ${tone(f.group.avgCents)}`}><span className="fd-viz__lbl" aria-hidden="true"><span className="fd-key fd-key--grp" />Pattern </span>{usd(rnd(f.group.avgCents))}<span className="lab-vh"> per trade,</span><span className="fd-viz__s"> · {f.group.n}<span className="lab-vh"> trades</span></span></td>
                <td role="cell" className={`fd-viz__v ${tone(f.rest.avgCents)}`}><span className="fd-viz__lbl" aria-hidden="true"><span className="fd-key fd-key--rest" />Rest </span>{usd(rnd(f.rest.avgCents))}<span className="lab-vh"> per trade,</span><span className="fd-viz__s"> · {f.rest.n}<span className="lab-vh"> trades</span></span></td>
                <td role="cell" className="fd-viz__c"><Dumbbell a={f.group.avgCents} b={f.rest.avgCents} lo={lo} hi={hi} /></td>
              </tr>
            ))}</tbody>
          </table>
        </figure>
      ) : null}

      <details className="lab-more fd-how" data-testid="fd-how">
        <summary>How findings are counted</summary>
        <p className="cal-sub" data-testid="fd-source">{history && history.label ? <><b>{history.label}</b>{history.typeLabel ? ` (${history.typeLabel})` : ''}: </> : null}from the {plat || 'CSV'} files imported into this account history. Copies of these trades in your cloud Journal are the same trades and are never counted again. Other account histories and evaluations are never included.</p>
        <p className="cal-sub">Only trades with complete evidence are counted — proven by your files or by your export-boundary answer, on both sides of every comparison{r.uncertain ? `; ${r.uncertain} are not counted here (${uncertainWhy})` : ''}. A finding needs {FINDINGS.groupMin} counted trades in the pattern, {FINDINGS.groupMin} in the rest and {FINDINGS.totalMin} together. “Repeated” means it held over {FINDINGS.repeatDays}+ trading days in both your older and newer trades. Gross before fees: your files have no per-trade fee.</p>
      </details>

      <h4 className="fd-h4" id="fd-cards-h">What stands out{r.findings.length ? ` · ${r.findings.length}` : ''}</h4>
      {r.findings.length > 1 ? <p className="cal-sub fd-order">Ordered by how many trades each involves and how far their average sits below the rest.</p> : null}
      {r.findings.length ? (
        <ol className="fd-cards" aria-labelledby="fd-cards-h" data-testid="fd-cards">
          {r.findings.map((f, i) => {
            const act = activeFor(f.key)
            const btnId = `fd-insp-${f.key}`
            const inForce = curV ? curV.rules : OFF_RULES
            const plan = f.rule ? ruleFromFinding(f, inForce) : null
            const asking = ui.ask === f.key
            return (
              <li key={f.key} className="fd-card" data-testid={`fd-card-${f.key}`}>
                <div className="fd-card__top"><span className="fd-rank" aria-hidden="true">{i + 1}</span><h5 className="fd-card__t">{f.title}</h5><Strength s={f.strength} /></div>
                <p className="fd-card__said" data-testid="fd-said">
                  <b>{f.group.n} of {f.group.n + f.rest.n}</b> counted trades · averaged <b className={tone(f.group.avgCents)}>{usd(rnd(f.group.avgCents))}</b> per trade ({f.group.wins} up, {f.group.losses} down) against <b className={tone(f.rest.avgCents)}>{usd(rnd(f.rest.avgCents))}</b> for the other {f.rest.n}.
                </p>
                <p className="fd-card__def" data-testid="fd-def"><span className="fd-card__k">In it:</span> {f.groupText}. <span className="fd-card__k">Compared with:</span> {f.restText}.</p>
                {f.pickedLowestOf ? <p className="fd-card__note" data-testid="fd-lowest">Picked as the lowest of {plural(f.pickedLowestOf, f.pickedWord)} with enough trades — the lowest of several always sits below the rest, so it is shown only because it held in both your older and newer trades.</p> : null}
                <p className="fd-card__note">An association in your records, not a cause: it does not show that {FACTOR[f.kind] || 'this'} produced the result{f.strength && f.strength.level !== 'repeated' ? ', and it has not held across both older and newer trades yet' : ''}.{f.uncertain ? ` ${plural(f.uncertain, 'more trade')} would belong here but ${f.uncertain === 1 ? 'is' : 'are'} not counted (evidence not complete).` : ''}</p>
                <div className="fd-card__act">
                  <button type="button" className="lab-btn" id={btnId} onClick={() => inspect(f.title, f.tripKeys, btnId)} data-testid="fd-inspect">Inspect {plural(f.tripKeys.length, 'trade')}</button>
                  {f.restKeys.length ? <button type="button" className="sc-link-btn" id={`${btnId}-r`} onClick={() => inspect(`${f.title} · the rest`, f.restKeys, `${btnId}-r`)} data-testid="fd-inspect-rest">See the other {f.restKeys.length}</button> : null}
                  {f.uncertainRestKeys && f.uncertainRestKeys.length ? <button type="button" className="sc-link-btn" id={`${btnId}-ur`} onClick={() => inspect(`${f.title} · the rest, not counted`, f.uncertainRestKeys, `${btnId}-ur`)} data-testid="fd-rest-uncounted">{f.uncertainRestKeys.length} more in the rest not counted</button> : null}
                  {f.uncertainKeys.length ? <button type="button" className="sc-link-btn" id={`${btnId}-u`} onClick={() => inspect(`${f.title} (not counted)`, f.uncertainKeys, `${btnId}-u`)}>See the {f.uncertainKeys.length} not counted</button> : null}
                  {f.rule && act ? <span className="rv-chip rv-chip--ok" data-testid="fd-tracking">Tracking since {fmtEtDateTime(act.at).slice(0, 16)} ET</span> : null}
                  {f.rule && !act && canAdopt && !asking ? <button type="button" className="lab-btn" onClick={() => { setMsg(null); setUi((u) => ({ ...u, ask: f.key })) }} data-testid="fd-make-rule">Make it a rule…</button> : null}
                  {f.rule && !act && !canAdopt ? <span className="cal-sub">{readOnly || (execution && execution.current === false) ? 'Rules are kept for your current account history; this one is read-only here.' : 'Rules cannot be saved on this device right now.'}</span> : null}
                </div>
                {!f.rule && f.ruleNote ? <p className="fd-card__note" data-testid="fd-no-rule">{f.ruleNote}</p> : null}
                {asking && plan ? (
                  <div className="fd-ask" role="group" aria-labelledby={`fd-ask-${f.key}`} data-testid="fd-ask">
                    <p id={`fd-ask-${f.key}`} tabIndex={-1} ref={askRef}><b>{plan.change === 'same' ? 'Track a rule you already keep' : 'Save this rule'}</b> for this account history{opts.accounts.length > 1 ? ' (every account label in it)' : ''}:</p>
                    <ul className="fd-ask__l">
                      <li data-testid="fd-ask-rule"><b>{describeRules(plan.rules).find((x) => x.key === f.rule.key).title}</b>{plan.change === 'tighten' ? ' (stricter than the one in force)' : plan.change === 'same' ? ' — already in force, at least this strict; nothing changes' : ' (new)'}</li>
                      {describeRules(plan.rules).filter((x) => x.on && x.key !== f.rule.key).map((x) => <li key={x.key} className="mt-muted">Still in force, unchanged: {x.title}</li>)}
                    </ul>
                    <p className="sc-note">Counted {plan.rules.scope === 'contract' ? 'for each contract on its own, as your rules are set' : 'across all contracts of an account'}. Based on <b>{filters.account}</b>{activeChips.length ? ` (${activeChips.map((c) => c.text).join(', ')})` : ''}, {f.group.n + f.rest.n} counted trades.</p>
                    <p className="sc-note">Advisory only: it never blocks an order or locks your account — there is no broker connection. It is in force from the moment you save; trades already made are never judged by it. Findings then compares what you do with these {f.group.n + f.rest.n} trades.</p>
                    <div className="actions">
                      <button type="button" className="primary" onClick={() => confirmAdopt(f, plan)} data-testid="fd-ask-yes">{plan.change === 'same' ? 'Yes, track it from now' : 'Yes, save this rule'}</button>
                      <button type="button" onClick={() => { setUi((u) => ({ ...u, ask: null })); requestAnimationFrame(() => { const b = document.querySelector(`[data-testid="fd-card-${f.key}"] [data-testid="fd-make-rule"]`); if (b) b.focus() }) }} data-testid="fd-ask-no">Cancel</button>
                    </div>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="fd-empty" data-testid="fd-empty">{emptyFindingsText(r, FINDINGS.totalMin)}</p>
      )}

      {r.insufficient.length || r.checked.length ? (
        <details className="lab-more fd-more" data-testid="fd-more">
          <summary>Also checked ({r.insufficient.length + r.checked.length})</summary>
          <ul className="fd-more__l">
            {r.checked.map((f) => <li key={f.key} data-testid={`fd-checked-${f.key}`}><b>{f.title}</b>: {f.notRepeated
              ? <>lower than the rest here — {sideText(f.group)} against {usd(rnd(f.rest.avgCents))} for the rest — but it was picked as the lowest of {plural(f.pickedLowestOf, f.pickedWord)} and did not hold in both your older and newer trades, so it is not shown as a finding.</>
              : <>no weaker result — {sideText(f.group)} against {usd(rnd(f.rest.avgCents))} for the rest.</>}</li>)}
            {r.insufficient.map((f) => (
              <li key={f.key} data-testid={`fd-insufficient-${f.key}`}><b>{f.title}</b>: not enough evidence yet — {f.windowsWithSample != null ? `${plural(f.windowsWithSample, 'window')} with ${FINDINGS.groupMin}+ counted trades (needs 2)` : f.setupsWithSample != null ? `${plural(f.setupsWithSample, 'setup')} with ${FINDINGS.groupMin}+ counted trades (needs 2)` : `${f.group.n} counted in the pattern and ${f.rest.n} in the rest (needs ${f.need.group} each, ${f.need.total} together)`}{f.uncertain ? `; ${f.uncertain} more not counted` : ''}.</li>
            ))}
          </ul>
          {r.absent.includes('size-over-plan') ? <p className="cal-sub">Planned versus actual size needs plans attached to trades (Review › Execution).</p> : null}
        </details>
      ) : null}

      <h4 className="fd-h4" id="fd-prog-h">Rules you adopted from findings</h4>
      {adoptions.length ? (
        <ul className="fd-prog" aria-labelledby="fd-prog-h" data-testid="fd-progress">
          {adoptions.map((x) => {
            const p = progressSince(x, trips, index, { decisions: state && state.decisions })
            // financial review L1: an average is shown only from FINDINGS.groupMin counted trades; below that, the count only
            const avgOr = (st) => (st.n >= FINDINGS.groupMin ? usd(rnd(st.avgCents)) : `too few to average (${plural(st.n, 'trade')})`)
            const xf = x.filters || {}
            const fWords = [xf.root ? `contract ${xf.root}` : '', xf.setup ? `setup “${xf.setup}”` : ''].filter(Boolean)
            const a = p.after
            const ruleName = RULE_NAME[x.ruleKey]
            const pid = `fd-prog-insp-${x.id}`
            return (
              <li key={x.id} className="fd-prog__i" data-testid={`fd-prog-${x.finding}`}>
                <p className="fd-prog__t"><b>{x.title}</b> → {ruleName} · adopted {fmtEtDateTime(x.at).slice(0, 16)} ET{x.endedAt ? ` · comparison stopped ${fmtEtDateTime(x.endedAt).slice(0, 16)} ET` : ''}{fWords.length ? <span className="mt-muted" data-testid="fd-prog-filter"> · both sides measured on {fWords.join(' and ')}, as when you adopted it</span> : null}</p>
                {/* owner correction 2026-11-23: the caution comes first, the counts lead, a share is secondary */}
                <p className="fd-prog__note" data-testid="fd-prog-note">Descriptive only: this sets what you did before adopting the rule beside what you did after. It does not show that adopting the rule caused any change — markets, sizes and days differ. Gross before fees; only trades with complete evidence are counted on either side.</p>
                <div className="fd-prog__cols">
                  <div className="fd-prog__c" data-testid="fd-prog-before">
                    <span className="fd-prog__k">Before — as saved when adopted</span>
                    <span><b className="fd-cnt">{x.evidence.group.n} of {x.evidence.group.n + x.evidence.rest.n}</b> counted trades were in this pattern ({pct(p.beforeShare)})</span>
                    <span>They averaged {usd(rnd(x.evidence.group.avgCents))}; the rest {usd(rnd(x.evidence.rest.avgCents))}</span>
                  </div>
                  <div className="fd-prog__c" data-testid="fd-prog-after">
                    <span className="fd-prog__k">After</span>
                    {p.enough ? <>
                      <span><b className="fd-cnt">{a.inside} of {a.complete}</b> counted trades, over {plural(a.days, 'trading day')}, were in this pattern ({pct(a.insideShare)})</span>
                      <span data-testid="fd-prog-avg">{a.inside ? `In the pattern: ${avgOr(a.insideStats)}; the rest: ${avgOr(a.outsideStats)}` : `None in the pattern; the rest: ${avgOr(a.outsideStats)}`}</span>
                    </> : <span data-testid="fd-prog-wait">Not enough yet to compare: <b className="fd-cnt">{a.complete} of {p.need.trades}</b> counted trades and <b className="fd-cnt">{a.days} of {p.need.days}</b> trading days since you adopted it{a.uncertain ? ` (${a.uncertain} more not counted)` : ''}. {stillNeeded(p.remaining)} No comparison is shown before then.</span>}
                  </div>
                </div>
                {x.evidence.tripKeys.length < x.evidence.group.n ? <p className="cal-sub">The first {x.evidence.tripKeys.length} of the original {x.evidence.group.n} trades were kept to open.</p> : null}
                <div className="fd-card__act">
                  {a.tripKeys.length ? <button type="button" className="lab-btn" id={pid} onClick={() => inspect(`${x.title} · after you adopted it`, a.tripKeys, pid)}>Inspect {plural(a.tripKeys.length, 'trade')} since</button> : null}
                  {x.evidence.tripKeys.length ? <button type="button" className="sc-link-btn" id={`${pid}-b`} onClick={() => inspect(`${x.title} · the original evidence`, x.evidence.tripKeys, `${pid}-b`)}>See the original {x.evidence.tripKeys.length}</button> : null}
                  {!x.endedAt && canAdopt ? (ui.stop === x.id
                    ? <span className="fd-stop" role="group" aria-label="Stop comparing? The rule stays in force."><span aria-hidden="true">Stop comparing? The rule stays in force.</span> <button type="button" ref={stopYesRef} onClick={() => stopTracking(x)} data-testid="fd-stop-yes">Yes, stop comparing</button> <button type="button" onClick={() => { setUi((u) => ({ ...u, stop: null })); refocus(`[data-stop="${x.id}"]`) }}>Keep it</button></span>
                    : <button type="button" className="sc-link-btn" data-stop={x.id} onClick={() => setUi((u) => ({ ...u, stop: x.id }))} data-testid="fd-stop">Stop comparing</button>) : null}
                </div>
              </li>
            )
          })}
        </ul>
      ) : <p className="cal-sub" data-testid="fd-progress-none">None yet. When a finding fits one of your Discipline Guard rules, “Make it a rule…” saves it after you confirm, and its before / after comparison appears here.</p>}
      {curV && anyOn(curV.rules) ? <p className="cal-sub">Rules in force for this account history: {describeRules(curV.rules).filter((x) => x.on).map((x) => x.title).join(' · ')} (since {fmtEtDateTime(curV.at).slice(0, 16)} ET).</p> : null}
      {adopt && adopt.state && adopt.state.invalid ? <p className="lab-notice lab-notice--error" role="alert">The adopted findings on this device cannot be read, so they are not shown and nothing is saved over them.</p> : null}
      <p className="lab-vh" role="status" aria-live="polite" data-testid="fd-live">{said}</p>
      <div ref={msgRef} tabIndex={-1} role="group" aria-label="Result" className={msg ? `lab-notice lab-notice--${msg.ok ? 'ok' : 'error'}` : 'lab-vh'} data-testid="fd-msg">{msg ? msg.text : ''}</div>
    </section>
  )
}
