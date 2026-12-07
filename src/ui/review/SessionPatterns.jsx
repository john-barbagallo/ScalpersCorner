// Trade Review Lab — V1.2 session patterns for the chosen scope (review/sessionIntel.js + analytics.js timeOfDay).
// Describes what happened; nothing here is a signal, a rule or advice.

import { usd, pct } from './format.js'
import { plural } from './copy.js'
import { MIN_SAMPLE } from '../../review/analytics.js'

const Building = ({ n }) => (n < MIN_SAMPLE ? <span className="cal-tag cal-tag--building" title={`Fewer than ${MIN_SAMPLE}: describes these trades only`}>small sample</span> : null)
const PAST = 'Describes these past trades only — not a pattern to follow.'
// "A · Morning" (analytics.js window label) -> "Morning window"
const windowName = (label) => `${String(label).replace(/^[A-Z0-9]+ · /, '')}${/^Outside/.test(label) ? '' : ' window'}`

function Results({ g }) {
  if (!g.n) return <span>none</span>
  return <span>{plural(g.n, 'trade')} · {g.wins} won, {g.losses} lost · <span className={g.totalCents >= 0 ? 'lab-pos' : 'lab-neg'}>{usd(g.totalCents)}</span> gross</span>
}

function TimeTable({ caption, rows, nameOf }) {
  if (!rows.length) return null
  return (
    <div className="cal-table-wrap">
      <table className="cal-table lab-table lab-cards" role="table">
        <caption className="lab-tcap">{caption}</caption>
        <thead><tr role="row"><th role="columnheader" scope="col">When</th><th role="columnheader" scope="col">Trades</th><th role="columnheader" scope="col">Won / lost</th><th role="columnheader" scope="col">Gross</th><th role="columnheader" scope="col">Average</th></tr></thead>
        <tbody>
          {rows.map((g) => (
            <tr key={g.key ?? `h${g.hour}`} role="row">
              <td role="cell" className="cal-bucket lab-cell--title">{nameOf(g)}</td>
              <td role="cell" data-label="Trades">{g.n} {g.n < MIN_SAMPLE ? <span className="cal-tag cal-tag--building">small</span> : null}</td>
              <td role="cell" data-label="Won / lost">{g.wins} / {g.losses}</td>
              <td role="cell" data-label="Gross" className={g.totalCents >= 0 ? 'lab-pos' : 'lab-neg'}>{usd(g.totalCents)}</td>
              <td role="cell" data-label="Average">{usd(g.avgCents == null ? null : Math.round(g.avgCents))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function SessionPatterns({ sessions, timeOfDay, cutDays = [], onShowTrade = null }) {
  const { summary: s, reentry, streaks } = sessions
  if (!s.sessions) return null
  const rows = sessions.sessions
  const cut = new Set(cutDays)
  const settledN = timeOfDay.byWindow.reduce((a, w) => a + w.n, 0)
  return (
    <section className="lab-section" id="lab-sessions" aria-labelledby="lab-sessions-h" data-testid="lab-sessions">
      <h3 className="sl-h3" id="lab-sessions-h">Session patterns <span className="cal-n">{plural(s.sessions, 'session')} · trading days roll at 18:00 ET</span></h3>
      <div className="cal-sub">Closed trades, gross (before fees). {PAST}</div>

      <h4 className="lab-h4">Profit giveback <Building n={s.sessions - s.pathUnavailable} /></h4>
      <ul className="lab-facts" data-testid="lab-giveback">
        <li><b>{s.peakedAboveZero}</b> of {plural(s.sessions - s.pathUnavailable, 'session')} {s.peakedAboveZero === 1 ? 'was' : 'were'} up on closed trades at some point; <b>{s.closedAtPeak}</b> of {s.peakedAboveZero === 1 ? 'it' : 'them'} ended at the best point.</li>
        <li>Given back from the best point: <b className={s.givebackCents ? 'lab-neg' : ''}>{usd(-s.givebackCents)}</b> in total; <b>{s.gaveBackMost}</b> session{s.gaveBackMost === 1 ? '' : 's'} gave back {pct(s.givebackShareRule)} or more; <b>{s.peakedThenRed}</b> finished below zero after being up.</li>
        <li>Trades taken after a session&apos;s best point: <Results g={s.afterPeak} />.</li>
        {s.pathUnavailable ? <li>{plural(s.pathUnavailable, 'session')} with a provisional trade (order unproven) {s.pathUnavailable === 1 ? 'is' : 'are'} left out.</li> : null}
      </ul>
      <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards" role="table">
          <caption className="lab-tcap">Giveback per session</caption>
          <thead><tr role="row"><th role="columnheader" scope="col">Session</th><th role="columnheader" scope="col">Trades</th><th role="columnheader" scope="col">Best point</th><th role="columnheader" scope="col">Close</th><th role="columnheader" scope="col">Given back</th><th role="columnheader" scope="col">After the best</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.account}|${r.day}`} role="row">
                <td role="cell" className="cal-bucket lab-cell--title">{r.day}{cut.has(r.day) ? <span className="cal-tag" title="This view holds only part of this trading day">part of the day</span> : null}</td>
                <td role="cell" data-label="Trades">{r.trades}</td>
                <td role="cell" data-label="Best point">{r.pathUnavailable ? 'withheld' : usd(r.peakCents)}</td>
                <td role="cell" data-label="Close" className={r.grossCents >= 0 ? 'lab-pos' : 'lab-neg'}>{usd(r.grossCents)}</td>
                <td role="cell" data-label="Given back">{r.pathUnavailable ? 'withheld' : r.givebackCents == null ? 'never up' : `${usd(-r.givebackCents)} (${pct(r.givebackShare)})`}</td>
                <td role="cell" data-label="After the best">{r.tradesAfterPeak == null ? '—' : plural(r.tradesAfterPeak, 'trade')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4 className="lab-h4">Next trade after a result (entry order) <Building n={reentry.pairs} /></h4>
      <div className="cal-sub">The next trade entered in the same session, by minutes from the previous exit to its entry (rapid = under {reentry.rapidMin} min); it counts a trade entered before the previous one closed. {PAST}</div>
      <ul className="lab-facts" data-testid="lab-reentry">
        {reentry.groups.map((g) => <li key={g.key}>{g.label}: <Results g={g} />{g.sizedUp ? ` · ${g.sizedUp} used more contracts than the trade before` : ''}</li>)}
        {reentry.afterScratch ? <li>{plural(reentry.afterScratch, 'trade')} after a break-even trade (neither a win nor a loss).</li> : null}
        {reentry.pairs ? null : <li>No two trades in one session yet.</li>}
      </ul>

      <h4 className="lab-h4">Loss streaks</h4>
      <ul className="lab-facts" data-testid="lab-streaks">
        {streaks.count
          ? <li>{plural(streaks.count, 'run')} of two or more losing trades in a row (the longest: {streaks.maxLength}{streaks.long ? `; ${streaks.long} of ${streaks.longStreak} or more` : ''}), together <span className="lab-neg">{usd(streaks.lossCents)}</span>.{streaks.endedSession ? ` ${streaks.endedSession} ended the session.` : ''}</li>
          : <li>No two losing trades in a row in one session.</li>}
        {streaks.list.slice(-5).map((x) => <li key={x.tripKeys[0]}>{x.day}: {x.length} in a row, {usd(x.lossCents)}{onShowTrade ? <> <button type="button" className="lab-btn lab-facts__btn" onClick={() => onShowTrade(x.tripKeys[0])}>Open first trade</button></> : null}</li>)}
      </ul>

      <h4 className="lab-h4">Time of day (ET entry) <Building n={settledN} /></h4>
      <div className="cal-sub">The same {plural(settledN, 'trade')} shown two ways: by the cockpit&apos;s named windows, then by clock hour.</div>
      <TimeTable caption="By named window" rows={timeOfDay.byWindow.filter((w) => w.n)} nameOf={(g) => windowName(g.label)} />
      <TimeTable caption="By clock hour" rows={timeOfDay.byHour} nameOf={(g) => g.label} />
      {timeOfDay.excludedProvisional ? <div className="cal-sub">{plural(timeOfDay.excludedProvisional, 'provisional trade')} left out (entry order unproven).</div> : null}
    </section>
  )
}
