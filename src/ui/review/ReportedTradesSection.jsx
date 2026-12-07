// Trade Review Lab — REPORTED TRADES: the NinjaTrader Trades reports the trader saved (review/reportedTrades.js).
//
// Source-reported matched trades, one account at a time, exactly as NinjaTrader stated them. They are kept apart from
// everything built from executions: nothing here feeds the reconstructed trades, their win rate, the Journal, Patterns,
// Insights, Dashboard, Execution, fees or Session Check's counts, and accounts are never added together. What the same
// account and span also has from another source (reconstructed trades, a Performance summary) is named, never combined.
import { useId, useRef, useState } from 'react'
import { usd, pct } from './format.js'
import { plural } from './copy.js'
import {
  reportedAccounts, reportedTradeList, reportedStats, reportedByInstrument, coverageRelations, instrumentKey,
  PROFIT_MEANING_TEXT, REPORTED_LABEL,
} from '../../review/reportedTrades.js'
import { CoverageNote, PROFIT_LABEL } from './ReportedTradesImport.jsx'
import { useFocusAfter, hostHeading } from './useFocusAfter.js'

const MAX_LIST = 200
const wall = (w) => w.replace('T', ' ')
const span = (c) => `${wall(c.firstEntryWall)} → ${wall(c.lastExitWall)}`
const amt = (c, o) => (c == null ? '—' : usd(c, o))
const sideText = (s) => (s === 'long' ? 'Long' : 'Short')

function Report({ r, state, readOnly, onRemove }) {
  const [confirming, setConfirming] = useState(false)
  const askRef = useRef(null), keepRef = useRef(null)
  const focusAfter = useFocusAfter(() => null)
  const ask = () => { setConfirming(true); focusAfter(() => keepRef.current) }
  const keep = () => { setConfirming(false); focusAfter(() => askRef.current) }
  return (
    <li className="aps-report" data-testid="rpt-report">
      <div className="aps-report__h"><b>{span(r.coverage)}</b> <span className="cal-sub">· {r.fileName} · {plural(r.trades.length, 'trade')} · times read as {r.timeZone} · file account {r.fileAccount}</span></div>
      <p className="cal-sub">{PROFIT_MEANING_TEXT[r.profitMeaning]}</p>
      <CoverageNote rel={coverageRelations(r, state)} account={r.account} testId="rpt-also" />
      {readOnly ? null : confirming ? (
        <div className="lab-actions" role="group" aria-label={`Confirm removal of ${r.fileName}`}>
          <span className="cal-sub">Remove this saved Trades report? Your reconstructed trades are not affected.</span>
          <button type="button" className="lab-btn lab-btn--danger" data-testid="rpt-remove-yes" onClick={() => onRemove(r)}>Remove</button>
          <button type="button" className="lab-btn" ref={keepRef} onClick={keep}>Keep</button>
        </div>
      ) : (
        <div className="lab-actions"><button type="button" className="lab-btn" data-testid="rpt-remove" aria-label={`Remove ${r.fileName} (${span(r.coverage)})…`} ref={askRef} onClick={ask}>Remove this report…</button></div>
      )}
    </li>
  )
}

function Stats({ s, testId }) {
  return (
    <dl className="imp-facts" data-testid={testId}>
      <div><dt>Trades</dt><dd>{s.trades} ({s.winners} winning, {s.losers} losing, {s.even} even)</dd></div>
      <div><dt>Winning share (by reported Profit)</dt><dd>{pct(s.winShare)}</dd></div>
      <div><dt>{PROFIT_LABEL[s.profitMeaning] || 'Profit, as reported'}</dt><dd data-testid={`${testId}-profit`}>{s.profitCents == null ? 'not combined' : usd(s.profitCents)}</dd></div>
      <div><dt>Gross (from the report&apos;s figures)</dt><dd>{s.grossCents == null ? 'not stated' : usd(s.grossCents)}</dd></div>
      <div><dt>Net (from the report&apos;s figures)</dt><dd>{s.netCents == null ? 'not stated' : usd(s.netCents)}</dd></div>
      <div><dt>Commission listed</dt><dd>{usd(s.commissionCents, { sign: false })}</dd></div>
      <div><dt>Fees listed</dt><dd>{s.feeCents == null ? 'not stated' : s.feesStatedIn < s.trades ? `${usd(s.feeCents, { sign: false })} (stated for ${s.feesStatedIn} of ${s.trades} trades)` : usd(s.feeCents, { sign: false })}</dd></div>
    </dl>
  )
}

// list: the history's saved Trades reports; state: the history (for "also covered by"); onChange(nextList, text); readOnly
export default function ReportedTradesSection({ list, state, onChange, readOnly = false }) {
  const id = useId()
  const accounts = reportedAccounts(list)
  const [accountPick, setAccount] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [instrument, setInstrument] = useState('')
  const rootRef = useRef(null), headRef = useRef(null)
  const focusAfter = useFocusAfter()
  if (!list || !list.length) return null
  const account = accounts.includes(accountPick) ? accountPick : accounts[0]
  const ofAccount = reportedTradeList(list, { account })
  const instruments = [...new Set(ofAccount.map(instrumentKey))].sort()
  const inst = instruments.includes(instrument) ? instrument : ''
  const trades = reportedTradeList(list, { account, from, to, instrument: inst })
  const stats = reportedStats(trades)
  const byInst = reportedByInstrument(trades)
  const reports = list.filter((r) => r.account === account).sort((a, b) => a.coverage.firstEntryMs - b.coverage.firstEntryMs)
  const meanings = [...new Set(trades.map((t) => t.profitMeaning))]
  return (
    <section className="lab-section aps rpt" aria-labelledby="rpt-h" data-testid="reported-trades" ref={rootRef}>
      <h3 className="sl-h3" id="rpt-h" tabIndex={-1} ref={headRef}>Reported trades — NinjaTrader Trades reports</h3>
      <p><span className="imp-badge imp-badge--reported" data-testid="rpt-label">{REPORTED_LABEL}</span></p>
      <p className="cal-sub">Each row is a trade NinjaTrader matched itself; a scaled position can appear as several trades. These figures are computed only from these reports. They are <b>not</b> in your reconstructed trades or their win rate, Journal, Patterns, Insights, Dashboard, Execution, fees or session counts, and accounts are never added together.</p>

      <div className="sl-form__row rpt-filters" role="group" aria-label="Filter reported trades">
        <label className="sl-f">
          <span>Account</span>
          <select aria-label="Reported trades account" value={account} onChange={(e) => setAccount(e.target.value)}>
            {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="sl-f">
          <span>From (entry date)</span>
          <input type="date" aria-label="Reported trades from date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="sl-f">
          <span>To (entry date)</span>
          <input type="date" aria-label="Reported trades to date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="sl-f">
          <span>Instrument</span>
          <select aria-label="Reported trades instrument" value={inst} onChange={(e) => setInstrument(e.target.value)}>
            <option value="">All instruments</option>
            {instruments.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
      </div>
      <p className="cal-sub" role="status" aria-live="polite" data-testid="rpt-count">{plural(trades.length, 'reported trade')} for {account}{from || to || inst ? ' (filtered)' : ''}.</p>

      <h4 id={`${id}-sum`}>Account performance from reported trades — {account}</h4>
      <Stats s={stats} testId="rpt-stats" />
      {meanings.length ? <p className="cal-sub">{PROFIT_MEANING_TEXT[meanings.length === 1 ? meanings[0] : 'mixed']}</p> : null}

      {byInst.length ? (
        <div className="aps-table-wrap" tabIndex={0} role="region" aria-label={`By instrument — ${account}, reported trades only`}>
          <table className="aps-table" data-testid="rpt-by-instrument">
            <caption className="cal-sub">By instrument — {account}, reported trades only</caption>
            <thead><tr><th scope="col">Instrument</th><th scope="col">Trades</th><th scope="col">Winning</th><th scope="col">Profit, as reported</th><th scope="col">Commission</th></tr></thead>
            <tbody>
              {byInst.map((b) => (
                <tr key={b.instrument}>
                  <th scope="row">{b.instrument}{b.known ? '' : ' (not recognised)'}</th>
                  <td>{b.trades}</td><td>{pct(b.winShare)}</td><td>{b.profitCents == null ? 'not combined' : usd(b.profitCents)}</td><td>{usd(b.commissionCents, { sign: false })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <details className="lab-more" open>
        <summary>Trade list ({trades.length})</summary>
        {trades.length ? (
          <div className="cal-table-wrap">
            <table className="cal-table lab-table lab-cards" data-testid="rpt-list">
              <caption className="cal-sub">Reported trades for {account}, times as written in the file</caption>
              <thead><tr><th scope="col">Entry</th><th scope="col">Exit</th><th scope="col">Instrument</th><th scope="col">Side</th><th scope="col">Qty</th><th scope="col">Entry price (as in the file)</th><th scope="col">Exit price (as in the file)</th><th scope="col">Profit, as reported</th><th scope="col">Commission</th><th scope="col">Fees</th></tr></thead>
              <tbody>
                {trades.slice(0, MAX_LIST).map((t) => (
                  <tr key={`${t.reportId}:${t.line}`}>
                    <td className="lab-cell--title" data-label="Entry">{wall(t.entryWall)}{t.ambiguousTime ? ' (daylight-saving repeated hour: earlier one used)' : ''}</td>
                    <td data-label="Exit">{wall(t.exitWall).slice(11)}</td>
                    <td data-label="Instrument">{t.instrument.native}{t.instrument.known ? '' : ' (instrument not recognised)'}</td>
                    <td data-label="Side">{sideText(t.side)}</td>
                    <td data-label="Qty">{t.qty}</td>
                    <td data-label="Entry price (as in the file)">{t.entryPrice}</td>
                    <td data-label="Exit price (as in the file)">{t.exitPrice}</td>
                    <td data-label="Profit, as reported" className="lab-cell--key">{usd(t.profitCents)}</td>
                    <td data-label="Commission">{usd(t.commissionCents, { sign: false })}</td>
                    <td data-label="Fees">{t.feeCents == null ? 'not stated' : amt(t.feeCents, { sign: false })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {trades.length > MAX_LIST ? <p className="cal-sub">Showing the first {MAX_LIST}; narrow the dates to see the rest.</p> : null}
          </div>
        ) : <p className="cal-sub">No reported trades match these filters.</p>}
      </details>

      <h4>Saved Trades reports — {account}</h4>
      <ul className="aps-reports">
        {reports.map((r) => (
          <Report key={r.id} r={r} state={state} readOnly={readOnly} onRemove={(x) => {
            // the report's row leaves: back to this section's heading (or the panel's, when it was the last report)
            const host = hostHeading(rootRef.current)
            focusAfter(() => headRef.current || host())
            onChange(list.filter((y) => y.id !== x.id), `${x.fileName} removed from ${x.account}'s reported trades. Your reconstructed trades are unchanged.`)
          }} />
        ))}
      </ul>
    </section>
  )
}
