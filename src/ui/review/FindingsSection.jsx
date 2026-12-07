// Trade Review Lab — review findings. Observed patterns with sample sizes and limitations; no predictive
// claims. Attempt comparisons disclose how many distinct ideas they come from (attempts within one idea are
// correlated — one thesis, one market move — so they are not independent evidence).

import { MIN_SAMPLE } from '../../review/analytics.js'
import { RAPID_REENTRY_MIN } from '../../review/ideaMetrics.js'
import { usd, pct, mins, tone, avgCount } from './format.js'
import { plural, WINDOW_POLICY_NOTE, HISTORICAL_BUCKETS_NOTE, STUDY_NOTE } from './copy.js'

function Flag({ n }) {
  if (!n) return <span className="cal-tag cal-tag--none">no trades</span>
  return n < MIN_SAMPLE ? <span className="cal-tag cal-tag--building">small sample</span> : <span className="cal-tag cal-tag--ok">{MIN_SAMPLE}+ trades</span>
}

function StatsTable({ title, sub, rows, extraHead, extra, empty }) {
  const any = rows.some((r) => r.n)
  return (
    <div className="cal-block">
      <h3>{title}</h3>
      {sub ? <div className="cal-sub">{sub}</div> : null}
      {!any && empty ? <div className="reads-hint">{empty}</div> : (
        <div className="cal-table-wrap">
          <table className="cal-table lab-table lab-cards" role="table">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">Group</th><th role="columnheader">Trades</th>{extraHead ? <th role="columnheader">{extraHead}</th> : null}<th role="columnheader">Win rate</th><th role="columnheader">Average</th><th role="columnheader">Total</th><th role="columnheader"><span className="lab-vh">Sample size</span></th></tr></thead>
            <tbody role="rowgroup">
              {rows.map((r) => (
                <tr key={r.key ?? r.label} role="row" className={r.n === 0 ? 'cal-row--empty' : r.building ? 'cal-row--building' : ''}>
                  <td role="cell" className="cal-bucket lab-cell--title">{r.label}</td>
                  <td role="cell" data-label="Trades" className="cal-n">{r.n}</td>
                  {extraHead ? <td role="cell" data-label={extraHead}>{extra(r)}</td> : null}
                  <td role="cell" data-label="Win rate">{pct(r.winRate)}</td>
                  <td role="cell" data-label="Average" className={tone(r.avgCents)}>{usd(r.avgCents == null ? null : Math.round(r.avgCents))}</td>
                  <td role="cell" data-label="Total" className={tone(r.totalCents)}>{usd(r.n ? r.totalCents : null)}</td>
                  <td role="cell" className="cal-flag lab-cell--wide"><Flag n={r.n} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function IdeaFlag({ n }) {
  if (!n) return <span className="cal-tag cal-tag--none">no ideas</span>
  return n < MIN_SAMPLE ? <span className="cal-tag cal-tag--building">small sample</span> : <span className="cal-tag cal-tag--ok">{MIN_SAMPLE}+ ideas</span>
}

// One row per group of CONFIRMED ideas (ideaMetrics groupRow). The unit is the idea, not the trade.
function IdeaTable({ title, sub, rows }) {
  if (!rows.some((r) => r.ideas)) return null
  return (
    <div className="cal-block">
      <h3>{title}</h3>
      {sub ? <div className="cal-sub">{sub}</div> : null}
      <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards" role="table">
          <thead role="rowgroup"><tr role="row"><th role="columnheader">Group</th><th role="columnheader">Ideas</th><th role="columnheader">Avg attempts</th><th role="columnheader">First attempt won</th><th role="columnheader">Idea ended up</th><th role="columnheader">Average idea</th><th role="columnheader">Total</th><th role="columnheader"><span className="lab-vh">Sample size</span></th></tr></thead>
          <tbody role="rowgroup">
            {rows.map((r) => (
              <tr key={r.key} role="row" className={r.ideas === 0 ? 'cal-row--empty' : r.building ? 'cal-row--building' : ''}>
                <td role="cell" className="cal-bucket lab-cell--title">{r.label}</td>
                <td role="cell" data-label="Ideas" className="cal-n">{r.ideas}</td>
                <td role="cell" data-label="Avg attempts">{r.ideas ? avgCount(r.avgAttempts) : '—'}</td>
                <td role="cell" data-label="First attempt won">{pct(r.firstAttemptWinRate)}</td>
                <td role="cell" data-label="Idea ended up">{r.ideas ? `${pct(r.ideaWinRate)} positive` : '—'}</td>
                <td role="cell" data-label="Average idea" className={tone(r.avgCents)}>{usd(r.avgCents == null ? null : Math.round(r.avgCents))}</td>
                <td role="cell" data-label="Total" className={tone(r.totalCents)}>{usd(r.ideas ? r.totalCents : null)}</td>
                <td role="cell" className="cal-flag lab-cell--wide"><IdeaFlag n={r.ideas} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// S7 — the repeated-attempt study (ideaMetrics.reentryStudy). Observations about confirmed ideas, never advice.
function RepeatedAttempts({ st }) {
  if (!st.ideas) return null // the attempts block above already says why (no ideas, or none with a known order)
  const { q1, q2, q3, q3b, q4, q5, q6 } = st
  return (
    <details className="lab-more" id="lab-study">
      <summary>Repeated attempts — what happened after the first entry ({plural(st.ideas, 'confirmed idea')})</summary>
      <div className="cal-block">
        <div className="cal-sub">{STUDY_NOTE} {st.excludedIdeas ? `${plural(st.excludedIdeas, 'idea')} with a provisional trade ${st.excludedIdeas === 1 ? 'is' : 'are'} left out.` : ''} Definitions {st.version}.</div>
        <ul className="lab-findings">
          <li>The first attempt won in <b>{q1.firstAttemptWins}</b> of {plural(q1.ideas, 'idea')} ({pct(q1.rate)}). <IdeaFlag n={q1.ideas} /></li>
          {q2.ideas ? <li>Of {plural(q2.ideas, 'idea')} entered more than once, the second attempt added to the running total in <b>{q2.improved}</b>, took from it in <b>{q2.worsened}</b>{q2.unchanged ? `, and was flat in ${q2.unchanged}` : ''}. <IdeaFlag n={q2.ideas} /></li> : null}
          {q3b.ideas ? <li>Against the first attempt&apos;s result alone, the idea&apos;s final total was higher in <b>{q3b.better}</b> and lower in <b>{q3b.worse}</b>{q3b.same ? ` (equal in ${q3b.same})` : ''}; the later attempts together came to <b className={tone(q3b.totalLaterCents)}>{usd(q3b.totalLaterCents)}</b> gross.</li> : null}
          {q4.ideas ? <li>Before the attempt that finally won, {plural(q4.ideas, 'idea')} took <b className={tone(q4.totalCents)}>{usd(q4.totalCents)}</b> in losses (median {usd(q4.medianCents == null ? null : Math.round(q4.medianCents))} per idea).</li> : null}
          {q4.neverWonIdeas ? <li>{plural(q4.neverWonIdeas, 're-entered idea')} never had a winning attempt (together <b className={tone(q4.neverWonCents)}>{usd(q4.neverWonCents)}</b> gross); {q4.neverWonIdeas === 1 ? 'it is' : 'they are'} not in the line above.</li> : null}
          {q5.reentries ? <li>After a losing attempt, the next entry came a median <b>{mins(q5.medianGapMin)}</b> later ({plural(q5.reentries, 're-entry', 're-entries')}).</li> : null}
        </ul>
      </div>
      <div className="cal-block">
        <h3>Running idea total after each attempt</h3>
        <div className="cal-sub">Ideas that reached that attempt. The total is the sum of every attempt so far, wins and losses.</div>
        <div className="cal-table-wrap">
          <table className="cal-table lab-table lab-cards" role="table">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">After</th><th role="columnheader">Ideas</th><th role="columnheader">Above $0</th><th role="columnheader">Average</th><th role="columnheader">Total</th><th role="columnheader"><span className="lab-vh">Sample size</span></th></tr></thead>
            <tbody role="rowgroup">
              {q3.map((r) => (
                <tr key={r.key} role="row" className={r.ideas === 0 ? 'cal-row--empty' : r.building ? 'cal-row--building' : ''}>
                  <td role="cell" className="cal-bucket lab-cell--title">{r.label}</td>
                  <td role="cell" data-label="Ideas" className="cal-n">{r.ideas}</td>
                  <td role="cell" data-label="Above $0">{r.ideas ? `${r.aboveZero} of ${r.ideas}` : '—'}</td>
                  <td role="cell" data-label="Average" className={tone(r.avgCents)}>{usd(r.avgCents == null ? null : Math.round(r.avgCents))}</td>
                  <td role="cell" data-label="Total" className={tone(r.totalCents)}>{usd(r.ideas ? r.totalCents : null)}</td>
                  <td role="cell" className="cal-flag lab-cell--wide"><IdeaFlag n={r.ideas} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {q6.byReentry.some((r) => r.reentries) ? (
        <div className="cal-block">
          <h3>Re-entering quickly after a loss</h3>
          <div className="cal-sub">{`The re-entry attempt's own result, split at ${RAPID_REENTRY_MIN} minutes from the losing exit. A difference here is an observation, not a cause.`}</div>
          <ul className="lab-findings">
            {q6.byReentry.map((r) => <li key={r.key}>{r.label}: {plural(r.reentries, 're-entry', 're-entries')} in {plural(r.ideas, 'idea')}, {r.wins} won, total <b className={tone(r.totalCents)}>{usd(r.reentries ? r.totalCents : null)}</b>. <IdeaFlag n={r.ideas} /></li>)}
          </ul>
        </div>
      ) : null}
      <IdeaTable title="Whole ideas, by how fast they re-entered after a loss" rows={st.q6.byIdea} />
      <IdeaTable title="Long vs short ideas" rows={st.q7} />
      <IdeaTable title="Where the idea started — the session window" sub={`First entry inside 10:00–15:00 ET on a regular trading day or not. ${WINDOW_POLICY_NOTE}`} rows={st.q8.window} />
      <IdeaTable title="Where the idea started — clock hour (ET)" rows={st.q8.hour} />
      <IdeaTable title="By the setup tag you typed" sub="Your own words, grouped ignoring capitals and extra spaces. Descriptions, not strategies." rows={st.q9} />
      <IdeaTable title="Month by month" rows={st.q10} />
    </details>
  )
}

export default function FindingsSection({ lab }) {
  const a = lab.analytics
  const s = a.ideaSummary
  const o = a.overview
  const limitations = [
    'Fees are not in the Performance CSV. Net figures exist only where you typed fees; win/loss is judged on gross.',
    'Stops are not in the CSV. Planned risk and R appear only for attempts where you typed the original planned stop.',
    `Times were read as ${lab.timeZones.join(' and ')} (your choice at import); the CSV states no zone.`,
    'The report lists closed trades only. Positions still open when it was exported, or closed outside its date range, are not included.',
    'No chart context: entry quality, how far a trade went for or against you, and distance to levels are known only to you.',
    'Ideas are your confirmed groupings. Attempts in one idea share one market move, so they are not independent samples.',
  ]
  const prov = a.provisional
  if (prov.trips) {
    limitations.push(`${prov.trips} round trip${prov.trips === 1 ? ' is' : 's are'} provisional (same-second fills on opposite sides, ordered by fill id — the report cannot prove the order). Excluded from win/loss counts, session-window and clock-hour tables, losing streaks (a provisional trade breaks a run), after-a-loss pairs and daily realized paths. Their gross P&L stays in every total.`)
  }
  if (prov.ideasAffected.length) {
    limitations.push(`${prov.ideasAffected.length} confirmed idea${prov.ideasAffected.length === 1 ? '' : 's'} (${prov.ideasAffected.join(', ')}) contain${prov.ideasAffected.length === 1 ? 's' : ''} a provisional trade: no attempt numbering, attempt or recovery figures, and left out of the attempt tables below.`)
  }
  if (o.unreviewedTrips) limitations.push(`${plural(o.unreviewedTrips, 'round trip')} ${o.unreviewedTrips === 1 ? 'is' : 'are'} not in a confirmed idea and ${o.unreviewedTrips === 1 ? 'is' : 'are'} left out of idea figures.`)

  return (
    <div className="lab-section" id="lab-findings">
      <h3 className="sl-h3">Review findings <span className="cal-n">what happened, not what will happen</span></h3>

      <div className="cal-block">
        <h3>Entry attempts across confirmed ideas</h3>
        {s.excludedIdeas ? <div className="cal-sub">{s.excludedIdeas} confirmed idea{s.excludedIdeas === 1 ? '' : 's'} with a provisional trade {s.excludedIdeas === 1 ? 'is' : 'are'} left out of everything in this block and the two attempt tables.</div> : null}
        {s.ideas === 0 ? (
          <div className="reads-hint">{s.excludedIdeas ? 'No confirmed idea has a complete attempt sequence.' : 'Confirm ideas under Trade ideas to see what early entries cost and how many attempts it took.'}</div>
        ) : (
          <ul className="lab-findings">
            <li><b>{s.ideas}</b> confirmed idea{s.ideas === 1 ? '' : 's'}, <b>{s.attempts}</b> attempt{s.attempts === 1 ? '' : 's'}; <b>{s.multiAttemptIdeas}</b> idea{s.multiAttemptIdeas === 1 ? ' was' : 's were'} entered more than once. <Flag n={s.ideas} /></li>
            <li>Losing first attempts in re-entered ideas cost <b className={tone(s.firstAttemptLossCents)}>{usd(s.firstAttemptLossCents)}</b>.</li>
            <li>Losses taken before each idea&apos;s first winning attempt: <b className={tone(s.lossesBeforeFirstWinCents)}>{usd(s.lossesBeforeFirstWinCents)}</b> in total.</li>
            <li>
              {s.ideasWithWinner} idea{s.ideasWithWinner === 1 ? '' : 's'} produced a winning attempt
              {s.ideasWithWinner ? <>, {s.ideasWithWinner === 1 ? `on attempt #${avgCount(s.avgAttemptsToFirstWin)}` : `on attempt ${avgCount(s.avgAttemptsToFirstWin)} on average`}</> : null}; {s.ideasNeverWon} never did.
            </li>
            {s.ideasWithPriorLoss ? <li>The final attempt recovered the earlier losses in {s.ideasFinalAttemptRecovered} of {plural(s.ideasWithPriorLoss, 'idea')} that had them.</li> : null}
            <li>Deepest realized hole inside one idea: <b className={tone(s.worstIdeaDownsideCents)}>{usd(s.worstIdeaDownsideCents)}</b>. Gross across confirmed ideas: <b className={tone(s.grossCents)}>{usd(s.grossCents)}</b>.</li>
          </ul>
        )}
      </div>

      <RepeatedAttempts st={a.study} />

      <details className="lab-more">
        <summary>Attempt, timing and streak tables (first vs later attempts, re-entry, session windows, clock hour, after a loss, losing streaks)</summary>
      <StatsTable
        title="First vs later attempts"
        sub="Confirmed ideas only. A later attempt making more money does not show it was the better entry: it entered a different moment of the same move."
        empty="No confirmed ideas yet."
        rows={a.attempts}
        extraHead="Ideas"
        extra={(r) => r.ideas}
      />
      <StatsTable
        title="Re-entry after a losing attempt"
        sub={`Time from the losing exit to the next attempt in the same idea · median ${mins(a.reentry.medianGapMin)} · ${plural(a.reentry.n, 're-entry', 're-entries')}`}
        empty="No re-entries after a losing attempt in confirmed ideas yet."
        rows={a.reentry.buckets}
        extraHead="Ideas"
        extra={(r) => r.ideas}
      />
      <StatsTable title="Earlier A/B/C windows (entry time, ET)" sub={`All round trips except provisional ones${a.timeOfDay.excludedProvisional ? ` (${a.timeOfDay.excludedProvisional} left out)` : ''}. ${HISTORICAL_BUCKETS_NOTE} ${WINDOW_POLICY_NOTE}`} rows={a.timeOfDay.byWindow} />
      <StatsTable title="Clock hour (entry time, ET)" rows={a.timeOfDay.byHour} />
      <StatsTable
        title="After a loss vs after a win"
        sub={`The next round trip entered at or after that trade closed, same trading day (a trade opened while it was still open is not counted).${(a.afterResult || []).some((r) => r.overlapping) ? ` Entered while another position was open: ${a.afterResult.map((r) => `${r.overlapping} after a ${r.key}`).join(', ')}.` : ''}${prov.trips ? ' Pairs with a provisional trade on either side are skipped.' : ''}`}
        rows={a.afterResult}
        extraHead="Median wait · larger size next"
        extra={(r) => `${mins(r.medianGapMin)} · ${r.sizedUp} of ${r.n}`}
      />

      <div className="cal-block">
        <h3>Consecutive losing round trips (within a trading day)</h3>
        {a.streaks.streaks.length ? (
          <ul className="lab-findings">
            {a.streaks.streaks.map((x) => <li key={x.day + x.tripKeys[0]}>{x.day}: {x.length} losses in a row, {usd(x.lossCents)}</li>)}
          </ul>
        ) : <div className="cal-sub">No day had two or more losing round trips in a row.</div>}
      </div>
      </details>

      <div className="cal-block">
        <h3>Limitations of this data</h3>
        {/* V1.5: the heading and the count stay visible; the list is one tap away */}
        <details className="lab-fine">
          <summary>{limitations.length === 1 ? '1 limitation' : `${limitations.length} limitations`} — what these figures cannot show</summary>
          <ul className="lab-findings lab-findings--muted">{limitations.map((l) => <li key={l}>{l}</li>)}</ul>
        </details>
      </div>
    </div>
  )
}
