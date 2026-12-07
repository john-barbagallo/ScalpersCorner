// Trade Review Lab — ACCOUNT PERFORMANCE: the platform Performance summaries the trader saved (platformSummary.js).
//
// Reported totals for a period, per account, exactly as the platform stated them. They are aggregate evidence, kept
// apart from everything built from trades: nothing here feeds the trade statistics, the Journal, Patterns, Insights,
// fees or Session Check's counts. Per account, reports over non-overlapping periods are added up (counts and gross
// figures always; net only when every report treats commission the same way). Accounts are compared side by side and
// never added together. Ratios shown are computed from the reported totals and say so; nothing per trade is inferred.
import { useRef, useState } from 'react'
import { usd, pct } from './format.js'
import { accountTotals, summaryAccounts, SAVED_FEE_TEXT } from '../../review/platformSummary.js'
import { SummaryCoverageNote } from './ImportCoverage.jsx'
import { useFocusAfter, hostHeading } from './useFocusAfter.js'

const amt = (c, o) => (c == null ? 'not stated' : usd(c, o))
const span = (p) => (p.start.slice(0, 10) === p.end.slice(0, 10) ? `${p.start.slice(0, 10)} ${p.start.slice(11)}–${p.end.slice(11)}` : `${p.start.replace('T', ' ')} → ${p.end.replace('T', ' ')}`)
// computed from the reported totals only (never from trades the report does not contain)
// a total over reports that do not all state a cost: never presented as covering the whole period
const statedText = (c, k, n) => (c == null ? 'not stated' : k < n ? `${usd(c, { sign: false })} (stated in ${k} of ${n} reports)` : usd(c, { sign: false }))
const winRate = (t) => (t.trades.total ? t.trades.winners / t.trades.total : null)
const profitFactor = (gp, gl) => (gl == null || gl === 0 || gp == null ? null : gp / Math.abs(gl))

function Report({ r, state, readOnly, onRemove }) {
  const [confirming, setConfirming] = useState(false)
  const askRef = useRef(null), keepRef = useRef(null)
  const focusAfter = useFocusAfter(() => null)
  const ask = () => { setConfirming(true); focusAfter(() => keepRef.current) }
  const keep = () => { setConfirming(false); focusAfter(() => askRef.current) }
  return (
    <li className="aps-report" data-testid="aps-report">
      <div className="aps-report__h"><b>{r.period.startText} → {r.period.endText}</b> <span className="cal-sub">· {r.fileName} · NinjaTrader Performance summary</span></div>
      <dl className="imp-facts">
        <div><dt>Trades</dt><dd>{r.trades.total} ({r.trades.winners} winning, {r.trades.losers} losing, {r.trades.even} even)</dd></div>
        <div><dt>Gross profit</dt><dd>{amt(r.money.grossProfitCents)}</dd></div>
        <div><dt>Gross loss</dt><dd>{amt(r.money.grossLossCents)}</dd></div>
        <div><dt>Commission listed</dt><dd>{amt(r.money.commissionCents, { sign: false })}</dd></div>
        <div><dt>Total fees listed</dt><dd>{amt(r.money.totalFeesCents, { sign: false })}</dd></div>
        <div><dt>Total net profit, as reported</dt><dd>{amt(r.money.netCents)}</dd></div>
      </dl>
      <p className="cal-sub">{SAVED_FEE_TEXT[r.feeTreatment]}</p>
      <SummaryCoverageNote summary={r} state={state} testId="aps-also" />
      <details className="lab-more">
        <summary>Every statistic in the report, as written</summary>
        <div className="aps-table-wrap" tabIndex={0} role="region" aria-label={`Every statistic in ${r.fileName}, as written`}>
          <table className="aps-table">
            <thead><tr><th scope="col">Statistic</th><th scope="col">All trades</th><th scope="col">Long</th><th scope="col">Short</th></tr></thead>
            <tbody>{r.metrics.map((m, i) => <tr key={i}><th scope="row">{m[0]}</th><td>{m[1]}</td><td>{m[2]}</td><td>{m[3]}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="cal-sub">Averages, MAE / MFE and the other statistics describe the whole period. They are not split into individual trades.</p>
      </details>
      {readOnly ? null : confirming ? (
        <div className="lab-actions" role="group" aria-label="Confirm removal">
          <span className="cal-sub">Remove this saved report? Your trades are not affected.</span>
          <button type="button" className="lab-btn lab-btn--danger" data-testid="aps-remove-yes" onClick={() => onRemove(r)}>Remove</button>
          <button type="button" className="lab-btn" ref={keepRef} onClick={keep}>Keep</button>
        </div>
      ) : (
        <div className="lab-actions"><button type="button" className="lab-btn" data-testid="aps-remove" aria-label={`Remove ${r.fileName} (${r.period.startText} → ${r.period.endText})…`} ref={askRef} onClick={ask}>Remove this report…</button></div>
      )}
    </li>
  )
}

// list: the history's saved summaries; state: the history (for "also covered by"; optional); onChange(nextList, text); readOnly
export default function AccountPerformanceSection({ list, state = null, onChange, readOnly = false }) {
  const rootRef = useRef(null), headRef = useRef(null)
  const focusAfter = useFocusAfter()
  if (!list || !list.length) return null
  const accounts = summaryAccounts(list)
  const totals = accounts.map((a) => accountTotals(list, a))
  return (
    <section className="lab-section aps" aria-labelledby="aps-h" data-testid="account-performance" ref={rootRef}>
      <h3 className="sl-h3" id="aps-h" tabIndex={-1} ref={headRef}>Account performance — reported summaries</h3>
      <p className="cal-sub">Totals as NinjaTrader reported them for a period. They are <b>not trades</b>: they are not in your trade statistics, Journal, Patterns, Insights, fees or session counts, and nothing is subtracted from them.</p>
      {accounts.length > 1 ? (
        <div className="aps-table-wrap" tabIndex={0} role="region" aria-label="Accounts side by side">
          <table className="aps-table" data-testid="aps-compare">
            <caption className="cal-sub">Accounts side by side — each over its own reports. Accounts are never added together.</caption>
            <thead><tr><th scope="col">Account</th><th scope="col">Period</th><th scope="col">Trades</th><th scope="col">Winning</th><th scope="col">Profit factor</th><th scope="col">Net, as reported</th></tr></thead>
            <tbody>
              {totals.map((t) => (
                <tr key={t.account}>
                  <th scope="row">{t.account}</th>
                  {t.error ? <td colSpan={5}>{t.error}</td> : <>
                    <td>{span(t.period)}</td>
                    <td>{t.trades.total}</td>
                    <td>{pct(winRate(t))}</td>
                    <td>{profitFactor(t.grossProfitCents, t.grossLossCents) == null ? '—' : profitFactor(t.grossProfitCents, t.grossLossCents).toFixed(2)}</td>
                    <td>{t.netCents == null ? 'not combined' : usd(t.netCents)}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="cal-sub">Winning and profit factor are computed from each account&apos;s reported totals (winning trades ÷ trades; gross profit ÷ gross loss).</p>
        </div>
      ) : null}
      {totals.map((t) => (
        <div key={t.account} className="aps-account" data-testid="aps-account">
          <h4>{t.account}</h4>
          {t.error ? <p className="lab-notice lab-notice--warn">{t.error}</p> : t.reports > 1 ? (
            <div data-testid="aps-totals">
              <p className="cal-sub">{t.reports} reports, {span(t.period)}, none overlapping — added together:</p>
              <dl className="imp-facts">
                <div><dt>Trades</dt><dd>{t.trades.total} ({t.trades.winners} winning, {t.trades.losers} losing, {t.trades.even} even)</dd></div>
                <div><dt>Gross profit</dt><dd>{usd(t.grossProfitCents)}</dd></div>
                <div><dt>Gross loss</dt><dd>{usd(t.grossLossCents)}</dd></div>
                <div><dt>Commission listed</dt><dd data-testid="aps-comm">{statedText(t.commissionCents, t.commissionStatedIn, t.reports)}</dd></div>
                <div><dt>Total fees listed</dt><dd data-testid="aps-fees">{statedText(t.totalFeesCents, t.feesStatedIn, t.reports)}</dd></div>
                <div><dt>Net, as reported</dt><dd data-testid="aps-net">{t.netCents == null ? 'not combined' : usd(t.netCents)}</dd></div>
              </dl>
              <p className="cal-sub">{SAVED_FEE_TEXT[t.feeTreatment]}</p>
            </div>
          ) : null}
          <ul className="aps-reports">
            {list.filter((r) => r.account === t.account).sort((a, b) => (a.period.start < b.period.start ? -1 : 1)).map((r) => (
              <Report key={r.id} r={r} state={state} readOnly={readOnly} onRemove={(x) => {
              // the report's row leaves: back to this section's heading (or the panel's, when it was the last report)
              const host = hostHeading(rootRef.current)
              focusAfter(() => headRef.current || host())
              onChange(list.filter((y) => y.id !== x.id), `${x.fileName} removed from ${x.account}'s performance summaries. Your trades are unchanged.`)
            }} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
