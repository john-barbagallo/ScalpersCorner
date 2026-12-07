// Insights → RISK INTELLIGENCE (Session Management & Risk Intelligence V1): discipline and risk read from the owner's
// declarations, the Journal and the session plans (risk/riskIntelligence.js, pure). Every block names its evidence and
// its n, and shows the "building" treatment under MIN_SAMPLE. Describes what happened — no advice, no enforcement.

import { useId, useMemo, useState } from 'react'
import { riskIntelligence } from '../risk/riskIntelligence.js'
import { RANGES } from '../journal/performance.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { sourceMixText } from '../journal/sourceMix.js'
import { fmtCents, fmtSignedCents } from '../session/declaration.js'
import { STATUS_TEXT } from '../session/sessionReconcile.js'

const fmtR = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`)
const fmtPct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function Stat({ label, value, note, building, tone }) {
  return (
    <div className={`pf-stat${building ? ' pf-stat--building' : ''}${tone ? ` rk-stat--${tone}` : ''}`}>
      <span className="pf-stat__label">{label}</span>
      <span className="pf-stat__v">{value}</span>
      {note ? <span className="pf-stat__note">{note}</span> : null}
    </div>
  )
}
function Block({ title, evidence, children, id }) {
  return (
    <section className="rk-block" aria-labelledby={id}>
      <h3 id={id} className="rk-block__h">{title}</h3>
      <p className="rk-evidence">{evidence}</p>
      {children}
    </section>
  )
}

// Session net over the risk budget (sessions with a stated balance): one bar per session, the budget line at 100%
function BudgetBars({ rows }) {
  const list = rows.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-30)
  if (!list.length) return null
  const W = 480, H = 120, pad = 18, mid = H / 2
  const slot = (W - 2 * pad) / list.length
  const max = Math.max(1, ...list.map((r) => (r.realizedCents == null ? 0 : Math.abs(r.realizedCents) / r.budgetCents)))
  const scale = (mid - 12) / Math.max(1, max)
  const yBudget = mid + scale // -100% of the budget
  return (
    <svg className="trade-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Session results against the derived loss budget: ${list.length} sessions, ${list.filter((r) => r.overBudget).length} over the budget. The table below lists each one.`}>
      <line x1={pad} x2={W - pad} y1={mid} y2={mid} className="chart-zero" />
      <line x1={pad} x2={W - pad} y1={yBudget} y2={yBudget} className="rk-budget-line" />
      <text x={W - pad} y={yBudget - 3} textAnchor="end" className="chart-axis">−100% budget</text>
      {list.map((r, i) => {
        if (r.realizedCents == null) return null
        const v = r.realizedCents / r.budgetCents
        const h = Math.abs(v) * scale
        const x = pad + slot * i + slot * 0.15
        const bar = <rect x={x.toFixed(1)} width={(slot * 0.7).toFixed(1)} y={(v >= 0 ? mid - h : mid).toFixed(1)} height={Math.max(1, h).toFixed(1)} className={r.overBudget ? 'rk-bar--over' : v < 0 ? 'chart-bar--neg' : 'chart-bar--pos'} />
        return r.overBudget ? <g key={r.date}>{bar}<text x={(x + slot * 0.35).toFixed(1)} y={Math.min(H - 2, (v >= 0 ? mid - h : mid) + h + 11).toFixed(1)} textAnchor="middle" className="rk-bang">!</text></g> : <g key={r.date}>{bar}</g>
      })}
    </svg>
  )
}

export default function RiskPanel({ entries = [], sessions = {}, csvDays = null, limits, riskPct, today }) {
  const uid = useId().replace(/:/g, '')
  const [range, setRange] = useState({ preset: 'all', from: '', to: '' })
  const ri = useMemo(() => riskIntelligence({ entries, sessions, csvDays, limits, riskPct, range, today }), [entries, sessions, csvDays, limits, riskPct, range, today])
  const c = ri.completeness, L = ri.limitsBlock, P = ri.recordedPastLimits, A = ri.adherence, S = ri.streaks, D = ri.drawdown, PV = ri.plannedVsRealized, U = ri.riskUse
  const building = (b) => (b ? `building — under ${ri.minSample}` : null)
  const mix = sourceMixText(ri.scope.mix)
  return (
    <div className="panel rk-panel">
      <h2>Risk intelligence</h2>
      <p className="mt-intro">What your declarations, Journal and session plans show about discipline and risk. Counts of what happened — not advice, not a forecast, never a check.</p>
      <div className="pf-range" role="group" aria-label="Range">
        <label htmlFor={`${uid}-r`}>Range</label>
        <select id={`${uid}-r`} value={range.preset} onChange={(e) => setRange((r) => ({ ...r, preset: e.target.value }))}>
          {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {range.preset === 'custom' ? (
          <>
            <label htmlFor={`${uid}-f`} className="lab-vh">From</label><input id={`${uid}-f`} type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
            <label htmlFor={`${uid}-t`} className="lab-vh">To</label><input id={`${uid}-t`} type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          </>
        ) : null}
        <span className="pf-range__n" data-testid="rk-scope">{plural(c.dates, 'trade date', 'trade dates')} · {plural(ri.scope.trades, 'trusted trade', 'trusted trades')}{ri.scope.unverified || ri.scope.csvExcluded ? ` · ${ri.scope.unverified + ri.scope.csvExcluded} left out (unverified / CSV)` : ''}</span>
      </div>
      {mix ? <div className="cal-honesty" role="note" data-testid="rk-mix">{mix}</div> : null}

      <Block id={`${uid}-b1`} title="Session completeness" evidence="Your confirmed declarations. A trade date counts as complete only when you declared it — the Journal is never assumed to hold every trade.">
        <div className="pf-grid">
          <Stat label="Declared complete" value={`${c.declared} of ${c.dates}`} note={c.share == null ? null : `${fmtPct(c.share)} of trade dates`} />
          <Stat label="Need attention" value={c.attention} note="declared, with a conflict or something missing" tone={c.attention ? 'warn' : null} />
          <Stat label="Not declared" value={c.notDeclared} note="Journal → Sessions to declare" tone={c.notDeclared ? 'warn' : null} />
        </div>
      </Block>

      <Block id={`${uid}-b2`} title="Limits" evidence={`From your declarations only (${plural(L.declared, 'session', 'sessions')}): the full counts. Limits: at most ${ri.limits.maxTrades} trades and ${ri.limits.maxLosses} losing trades per ES trade date — once either is reached, the check blocks a new trade.`}>
        <div className="pf-grid">
          <Stat label="Within both limits" value={L.declared ? `${L.withinLimits} of ${L.declared}` : '—'} building={L.building} note={building(L.building)} />
          <Stat label="Over the trade limit" value={L.overTradeLimit.length} note={L.overTradeLimit.length ? L.overTradeLimit.map((x) => `${fmtTradeDate(x.date)} (${x.trades})`).join(', ') : `more than ${ri.limits.maxTrades} trades`} tone={L.overTradeLimit.length ? 'bad' : null} />
          <Stat label="Over the loss limit" value={L.overLossLimit.length} note={L.overLossLimit.length ? L.overLossLimit.map((x) => `${fmtTradeDate(x.date)} (${x.losses})`).join(', ') : `more than ${ri.limits.maxLosses} losing trades`} tone={L.overLossLimit.length ? 'bad' : null} />
          <Stat label="Stopped by the loss limit" value={L.stoppedByLosses} note={`exactly ${ri.limits.maxLosses} losing trades`} />
        </div>
        <div className="pf-grid rk-grid2">
          <Stat label="Recorded past the trade limit" value={P.pastTradeLimit.n} note={P.pastTradeLimit.n ? `${fmtR(P.pastTradeLimit.totalR)} over ${P.pastTradeLimit.nR} with R · ${P.pastTradeLimit.dates.length} date(s)` : 'Journal: no record beyond the limit'} tone={P.pastTradeLimit.n ? 'bad' : null} />
          <Stat label="Recorded after the loss limit" value={P.afterLossLimit.n} note={P.afterLossLimit.n ? `${fmtR(P.afterLossLimit.totalR)} over ${P.afterLossLimit.nR} with R` : `Journal: none after losing trade ${ri.limits.maxLosses}`} tone={P.afterLossLimit.n ? 'bad' : null} />
        </div>
        <p className="rk-fine">“Recorded” figures read the Journal in time order on each trade date (every record, trusted or not): a lower bound when the Journal is incomplete.</p>
      </Block>

      <Block id={`${uid}-b3`} title="Rule adherence" evidence={`Manual trades, where “Did you follow your rules?” is a required answer.${A.loggedLeftOut ? ` ${plural(A.loggedLeftOut, 'Log trade outcome is', 'Log trade outcomes are')} left out: their answer may be the form's default.` : ''}`}>
        <div className="pf-grid">
          <Stat label="Followed your rules" value={A.n ? `${A.followed} of ${A.n}` : '—'} note={A.share == null ? 'no manual trades yet' : `${fmtPct(A.share)} · ${building(A.building) || `n = ${A.n}`}`} building={A.building} />
          <Stat label="Average R when followed" value={fmtR(A.followedR.expectancy)} note={`n = ${A.followedR.n}`} building={A.followedR.building} />
          <Stat label="Average R when broken" value={fmtR(A.brokeR.expectancy)} note={`n = ${A.brokeR.n}`} building={A.brokeR.building} tone={A.broke ? 'warn' : null} />
        </div>
      </Block>

      <Block id={`${uid}-b4`} title="Streaks and drawdowns" evidence={`Trusted Journal trades in time order; sessions by their recorded net${D.grossOnly ? ` (${plural(D.grossOnly, 'trade is', 'trades are')} gross-only — counted, fees not entered)` : ''}.`}>
        <div className="pf-grid">
          <Stat label="Longest losing streak" value={S.longestLosingTrades ? plural(S.longestLosingTrades, 'trade', 'trades') : '—'} note={S.current && S.current.kind === 'loss' ? `current: ${S.current.len} in a row` : null} />
          <Stat label="Losing sessions in a row" value={S.sessions ? `${S.longestLosingSessions} (longest)` : '—'} note={S.sessions ? `current: ${S.currentLosingSessions} · ${plural(S.sessions, 'session', 'sessions')}` : null} />
          <Stat label="Max drawdown (sessions)" value={D.maxCents == null ? '—' : fmtCents(D.maxCents)} note={D.maxCents ? `${D.from ? fmtTradeDate(D.from) : 'the start'} → ${fmtTradeDate(D.to)}${D.currentCents ? ` · now ${fmtCents(D.currentCents)} below the peak` : ' · recovered'}` : building(D.building)} building={D.building} />
          <Stat label="Max drawdown (R)" value={D.maxR == null ? '—' : `${D.maxR.toFixed(2)}R`} note={D.nR ? `over ${plural(D.nR, 'trade', 'trades')} with R${D.currentR ? ` · now ${D.currentR.toFixed(2)}R below the peak` : ''}` : null} />
          <Stat label="Worst session" value={D.worstSession ? fmtSignedCents(D.worstSession.cents) : '—'} note={D.worstSession ? fmtTradeDate(D.worstSession.date) : 'no losing session recorded'} />
        </div>
      </Block>

      <Block id={`${uid}-b5`} title="Planned vs realized" evidence={`Manual trades with a stop: the stop is the planned risk (1R).${PV.withoutStop ? ` ${plural(PV.withoutStop, 'trusted trade has', 'trusted trades have')} no recorded stop and ${PV.withoutStop === 1 ? 'is' : 'are'} left out.` : ''}`}>
        <div className="pf-grid">
          <Stat label="Trades with a planned risk" value={PV.n} building={PV.building} note={building(PV.building)} />
          <Stat label="Planned risk (sum)" value={PV.plannedRiskCents == null ? '—' : fmtCents(PV.plannedRiskCents)} note={PV.realizedCents == null ? (PV.grossOnlyLeftOut ? `realized: not shown — ${plural(PV.grossOnlyLeftOut, 'trade is', 'trades are')} gross-only` : null) : `realized ${fmtSignedCents(PV.realizedCents)} net over ${PV.realizedN}${PV.grossOnlyLeftOut ? ` (${PV.grossOnlyLeftOut} gross-only left out)` : ''}`} />
          <Stat label="Average losing trade" value={fmtR(PV.avgLoserR)} note={PV.losers ? `planned −1.00R · ${plural(PV.losers, 'loser', 'losers')}` : 'no losing trade with a stop'} />
          <Stat label="Losses beyond the plan" value={PV.beyondPlan.length} note={PV.beyondPlan.length ? `worse than −1.1R: ${PV.beyondPlan.slice(0, 4).map((x) => `${fmtTradeDate(x.date)} ${fmtR(x.r)}`).join(', ')}${PV.beyondPlan.length > 4 ? '…' : ''}` : 'none worse than −1.1R'} tone={PV.beyondPlan.length ? 'warn' : null} />
          <Stat label="Expectancy (planned R)" value={fmtR(PV.r.expectancy)} note={`win rate ${fmtPct(PV.r.winRate)} · n = ${PV.r.n}`} building={PV.r.building} />
        </div>
      </Block>

      <Block id={`${uid}-b6`} title="Risk use" evidence={`Sessions whose plan states a balance (yours, illustrative): slice = ${fmtPct(ri.riskPct)} of it; derived budget = ${ri.limits.maxLosses} × slice. Result: your declared net when declared, else the Journal's.`}>
        {U.sessions ? (
          <>
            <div className="pf-grid">
              <Stat label="Sessions with a budget" value={U.sessions} building={U.building} note={building(U.building)} />
              <Stat label="Lost more than the budget" value={U.overBudget} tone={U.overBudget ? 'bad' : null} note={`more than ${ri.limits.maxLosses} × slice`} />
              <Stat label="Trades above the slice" value={U.tradesAboveSlice} note="stop risk more than 10% above the slice" tone={U.tradesAboveSlice ? 'warn' : null} />
            </div>
            <BudgetBars rows={U.rows} />
            <p className="rk-fine rk-key">Chart: the last {Math.min(30, U.rows.length)} sessions, oldest on the left; dashed line = −100% of the derived budget; a bar marked <span className="rk-key__over">!</span> lost more than the budget. Table: newest first.</p>
            <div className="pf-table-wrap">
              <table className="pf-table">
                <caption>Session result against the derived budget</caption>
                <thead><tr><th scope="col">Trade date</th><th scope="col">Slice</th><th scope="col">Budget</th><th scope="col">Result</th><th scope="col">Budget used</th></tr></thead>
                <tbody>
                  {U.rows.slice(0, 20).map((r) => (
                    <tr key={r.date}><th scope="row">{fmtTradeDate(r.date)}</th><td>{fmtCents(r.sliceCents)}</td><td>{fmtCents(r.budgetCents)}</td><td>{r.realizedCents == null ? <span className="mt-muted">{r.realizedFrom === 'not-net' ? 'not net — fees missing or basis not recorded' : '—'}</span> : <>{fmtSignedCents(r.realizedCents)} <span className="mt-muted">{r.realizedFrom === 'declared' ? 'declared net' : 'Journal net'}</span></>}</td><td className={r.overBudget ? 'rk-over' : ''}>{r.used == null ? '—' : r.used ? fmtPct(r.used) : '0%'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : <p className="reads-hint">No session plan states a balance yet. Prepare a session (Session Check → command center) with a balance to see the slice and the budget here.</p>}
      </Block>

      <details className="rk-dates">
        <summary>Trade dates and their declaration status</summary>
        <ul className="rk-dates__list">
          {ri.rows.slice(0, 60).map((r) => <li key={r.date}><span>{fmtTradeDate(r.date)}</span> <span className={`ss-chip ss-chip--small ss-chip--${r.status}`}>{STATUS_TEXT[r.status]}</span></li>)}
        </ul>
      </details>
    </div>
  )
}
