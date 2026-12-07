// VISUAL-FIRST TERMINAL V2 — the Scalper desk's RISK & GUARD panel: the trader's own planned stop, contracts and budget
// for today's trade date (as entered in Session Check › Risk & size), drawn as a budget gauge, beside the engine's size
// SUGGESTION and the Discipline Guard's state. Every figure comes from the existing calculations — riskForStop,
// readBudget and compareBudget (session/contractRisk.js), the guarded engine size (guardSizeSuggestion), the guard's
// rules in force and pause (guard/) — this panel only draws them.
//
// Advisory only: nothing here places, sizes, blocks or confirms an order; the size is a "suggestion — confirm before
// entry"; the budget is the trader's own number, never a balance or margin; a guard pause is the trader's own and is
// not a broker lock, and its end is not a GO.
import { riskForStop, readBudget, compareBudget, contractSpec } from '../../session/contractRisk.js'
import { fmtCents } from '../../session/declaration.js'
import { Icon } from '../Icon.jsx'

const usd = (c) => (c == null ? '—' : fmtCents(c))
const ptsWord = (n) => `${+Number(n).toFixed(6)} ${Number(n) === 1 ? 'point' : 'points'}`

export function riskView(root, risk) {
  const r = riskForStop(root, risk && risk.stop, risk && risk.qty, (risk && risk.unit) || 'points')
  const b = readBudget(risk && risk.budget)
  return { r, b, cmp: compareBudget(r, b) }
}

export default function RiskPanel({ root, risk, size = null, guard = null, onOpenCheck = null, onShowGuard = null }) {
  const spec = contractSpec(root)
  const { r, b, cmp } = riskView(root, risk)
  const ok = r.status === 'ok'
  // the gauge: planned total against the trader's budget; over budget draws past the budget line, capped at 1.5×
  const scaleTop = cmp ? Math.max(cmp.budgetCents, cmp.totalCents) * 1.08 : null
  const fill = cmp ? Math.min(100, (cmp.totalCents / scaleTop) * 100) : 0
  const mark = cmp ? (cmp.budgetCents / scaleTop) * 100 : 0
  const sizeOk = size && !size.unsupported && Number.isFinite(size.contracts) && size.stopPts > 0
  return (
    <section className="panel term-risk" aria-labelledby="term-risk-h" data-testid="term-risk">
      <div className="pnl-h">
        <span className="pnl-h__icon" aria-hidden="true"><Icon name="shield" size={18} /></span>
        <h2 id="term-risk-h" className="pnl-h__t">Risk &amp; guard</h2>
        <span className="pnl-h__meta">{root}{spec ? ` · ${spec.pointValueText || ''}` : ''} · advisory</span>
      </div>

      {ok ? (
        <>
          <dl className="term-risk__figs">
            <div><dt>Planned stop</dt><dd>{ptsWord(r.stopPts)} <span className="tdy-muted">({r.stopTicks} ticks)</span></dd></div>
            <div><dt>Risk per contract</dt><dd>{usd(r.riskPerContractCents)}</dd></div>
            <div><dt>Contracts</dt><dd>{r.contracts == null ? <span className="tdy-muted">not entered</span> : r.contracts}</dd></div>
            <div className="term-risk__total"><dt>Planned risk</dt><dd>{r.totalCents == null ? <span className="tdy-muted">needs contracts</span> : usd(r.totalCents)}</dd></div>
          </dl>
          {cmp ? (
            <div className={`term-gauge${cmp.within ? '' : ' term-gauge--over'}`} data-testid="term-risk-gauge">
              <div className="term-gauge__track" role="img" aria-label={`Planned risk ${usd(cmp.totalCents)} against your budget ${usd(cmp.budgetCents)}: ${cmp.within ? `${usd(cmp.diffCents)} spare` : `over by ${usd(cmp.diffCents)}`}.`}>
                <span className="term-gauge__fill" style={{ width: `${fill}%` }} />
                <span className="term-gauge__mark" style={{ left: `${mark}%` }}><span className="term-gauge__ml" aria-hidden="true">budget</span></span>
              </div>
              <p className="term-gauge__cap">{cmp.within ? <><b>Within your budget</b> · {usd(cmp.diffCents)} spare of {usd(cmp.budgetCents)}</> : <><b>Over your budget</b> by {usd(cmp.diffCents)} (budget {usd(cmp.budgetCents)})</>}</p>
            </div>
          ) : <p className="tdy-muted term-risk__hint">{b.status === 'ok' ? 'Enter contracts to compare with your budget.' : 'No budget entered: the gauge appears once you set one.'}</p>}
        </>
      ) : (
        <div className="term-risk__empty" data-testid="term-risk-empty">
          <p>{r.status === 'invalid' ? <>Your stop or contracts do not read yet: {r.error}</> : <>No planned stop for today yet.</>}</p>
          <p className="tdy-muted">Your stop, contracts and budget from Session Check › Risk &amp; size are drawn here as a budget gauge.</p>
        </div>
      )}

      {sizeOk ? (
        <p className="term-risk__size" data-testid="term-risk-size"><b>Size {size.label}:</b> {size.contracts} {size.contracts === 1 ? 'contract' : 'contracts'} at a {ptsWord(size.stopPts)} reference stop (1.25 × your ATR){size.capped ? ' · capped' : ''}.</p>
      ) : size && size.unsupported ? <p className="tdy-muted term-risk__size">No size suggestion for {root}.</p> : null}

      <div className="term-risk__guard" data-testid="term-risk-guard">
        <span className="term-risk__gl">Discipline guard</span>
        {guard && guard.pause ? <span className="term-chip term-chip--pause"><b>{guard.pause.label}</b> until {guard.pause.until}</span> : null}
        {!guard || guard.state === 'unknown' ? <span className="tdy-muted">not available</span>
          : guard.state === 'none' ? <span className="tdy-muted">no rules saved</span>
            : guard.state === 'off' ? <span className="tdy-muted">rules off</span>
              : guard.on.map((t) => <span key={t} className="term-chip">{t}</span>)}
        {onShowGuard ? <button type="button" className="sc-link-btn tdy-link" onClick={onShowGuard}>Show the guard</button> : null}
      </div>
      <p className="tdy-muted term-risk__adv">Advisory: nothing here places, sizes or blocks an order. A guard pause is your own, not a broker lock; its end is not a GO.</p>
      {onOpenCheck ? <p className="term-risk__go"><button type="button" className="tdy-act" onClick={onOpenCheck}>{ok ? 'Edit in Session Check' : 'Set your stop in Session Check'}</button></p> : null}
    </section>
  )
}
