// WEEKLY TRADING REVIEW V1 (Review › Week): one account, one ET trading week — a short debrief built from the engines the
// cockpit already has (intel/weekReview.js). Mobile-first: the week and its numbers first, then what the records support,
// what is uncertain and at most two questions; the detail is folded. Every line that names trades opens exactly those
// trades in the Review Desk (Previous / Next, Back to Week returns focus here). Nothing is typed, tagged or saved here.
import { useEffect, useMemo, useRef } from 'react'
import { weekReview, weekOptions, addDays } from '../../intel/weekReview.js'
import { statusIndex } from '../../execution/evidence.js'
import { versionsInScope, rulesInForce, currentVersion } from '../../guard/detect.js'
import { dateCoverage } from '../../review/coverage.js'
import { FINDINGS } from '../../intel/findingsConfig.js'
import { usd as usdAscii, tone } from './format.js'
import { plural } from './copy.js'

const usd = (c) => usdAscii(c).replace(/^-/, '−')
const parts = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const mdy = (day, opts) => parts(day).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
const weekLabel = (mon) => `${mdy(mon, { month: 'short', day: 'numeric' })} – ${mdy(addDays(mon, 6), { month: 'short', day: 'numeric', year: 'numeric' })}`
const dayShort = (day) => mdy(day, { weekday: 'short' })
const dayLong = (day) => mdy(day, { weekday: 'long', month: 'short', day: 'numeric' })

// an amount never breaks across lines ("(−$37.50)" stays together) — design review M9
const Money = ({ text }) => String(text).split(/([−-]?\$[\d,]+\.\d{2})/).map((x, i) => (i % 2 ? <span key={i} className="wk-money">{x}</span> : x))

// one button for a set of trades, with a stable id so focus can come back to it
function Open({ id, label, keys, text = null, onOpen }) {
  if (!keys || !keys.length) return null
  return <button type="button" className="lab-btn wk-open" id={`wk-o-${id}`} data-testid={`wk-open-${id}`} onClick={() => onOpen(label, keys, `wk-o-${id}`)}>{text || `See the ${plural(keys.length, 'trade')}`}</button>
}

export default function WeekReview({ lab, state, execSnap, execution = null, ui, setUi, onInspect }) {
  const trips = lab.trips || []
  const opts = useMemo(() => weekOptions(trips, ui.account || null), [trips, ui.account])
  const account = opts.account
  const week = ui.week && opts.weeks.includes(ui.week) ? ui.week : opts.latest
  const index = useMemo(() => statusIndex(execSnap), [execSnap])
  const scope = execution ? { historyId: execution.historyId, evalId: execution.evalId, mode: execution.mode } : null
  const guard = execution && execution.guard && execution.guard.state && !execution.guard.state.invalid ? execution.guard : null
  const scopedV = useMemo(() => (guard && scope ? versionsInScope(guard.state.versions, scope) : []), [guard, scope && scope.historyId, scope && scope.evalId, scope && scope.mode]) // eslint-disable-line react-hooks/exhaustive-deps
  const coverage = useMemo(() => dateCoverage(state, trips), [state, trips])
  const w = useMemo(() => {
    if (!account || !week) return null
    const cur = currentVersion(scopedV)
    return weekReview({
      lab, state, index, coverage, account, week,
      plans: execution && execution.plans && !execution.invalid ? execution.plans : [],
      planOpts: execution ? { historyId: execution.historyId, evalId: execution.evalId, mode: execution.mode } : {},
      rulesAt: guard ? (ms) => rulesInForce(scopedV, ms) : null,
      rulesNow: cur ? cur.rules : null,
    })
  }, [lab, state, index, coverage, account, week, execution, guard, scopedV])

  // coming back from the Review Desk: the button that opened it takes focus again (or the heading, never <body>)
  useEffect(() => {
    if (!ui.returnTo) return
    const id = ui.returnTo
    setUi((u) => ({ ...u, returnTo: null }))
    requestAnimationFrame(() => { const el = document.getElementById(id) || document.getElementById('wk-h'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus() } })
  }, [ui.returnTo]) // eslint-disable-line react-hooks/exhaustive-deps
  // a week change is said once, politely; focus stays on the control the trader used
  const said = useRef('')
  const idx = opts.weeks.indexOf(week)
  const go = (to) => { said.current = `Week of ${weekLabel(to)}`; setUi((u) => ({ ...u, week: to })) }
  const inspect = (label, keys, btnId) => { if (keys && keys.length) onInspect({ label, keys, returnTo: btnId }) }

  if (!account) return <section className="wk" aria-labelledby="wk-h"><h3 className="sl-h3" id="wk-h" tabIndex={-1}>Weekly review</h3><p className="cal-sub">Import a CSV to review your trading week.</p></section>
  const head = (
    <div className="wk-head">
      {/* the dates are in the week picker right below: the heading names the view (its full name is read out) */}
      <h3 className="sl-h3 wk-title" id="wk-h" tabIndex={-1}>Weekly review<span className="lab-vh">: week of {weekLabel(week)}</span></h3>
      <div className="wk-nav" role="group" aria-label="Choose the week">
        <button type="button" className="lab-btn wk-step" onClick={() => go(opts.weeks[idx - 1])} disabled={idx <= 0} aria-label="Previous week with trades" data-testid="wk-prev">‹</button>
        <label className="wk-pick"><span className="lab-vh">Trading week</span>
          <select value={week} onChange={(e) => go(e.target.value)} data-testid="wk-week">
            {[...opts.weeks].reverse().map((x) => <option key={x} value={x}>{weekLabel(x)}</option>)}
          </select>
        </label>
        <button type="button" className="lab-btn wk-step" onClick={() => go(opts.weeks[idx + 1])} disabled={idx < 0 || idx >= opts.weeks.length - 1} aria-label="Next week with trades" data-testid="wk-next">›</button>
      </div>
      {opts.accounts.length > 1
        ? <label className="wk-acct"><span className="wk-k">Account</span>
          <select value={account} onChange={(e) => { said.current = `Account ${e.target.value}`; setUi((u) => ({ ...u, account: e.target.value, week: null })) }} data-testid="wk-account">
            {opts.accounts.map((a) => <option key={a} value={a}>{a}</option>)}
          </select></label>
        : <p className="wk-acct"><span className="wk-k">Account</span> <b>{account}</b></p>}
      <p className="lab-vh" role="status" aria-live="polite" data-testid="wk-live">{said.current && w && !w.withheld ? `${said.current}: ${plural(w.results.settled, 'closed trade')}, ${usd(w.results.grossCents)} gross` : said.current}</p>
    </div>
  )
  if (!w || w.withheld) return <section className="wk" aria-labelledby="wk-h">{head}<p className="lab-notice lab-notice--warn" role="status">{w ? w.reason : 'Nothing to show.'}</p></section>

  const r = w.results, ev = w.evidence, f = w.fees, p = w.plans, c = w.conclusions
  const counted = ev.counted.length
  const netLine = !f ? null
    : f.state === 'actual' && f.netCents != null ? { k: f.labels.net, v: usd(f.netCents), cls: tone(f.netCents), sub: f.typedOnly ? 'gross − the fees you typed' : 'gross − your supplied fees' }
      : (f.state === 'estimated' || f.state === 'mixed') && f.estimatedNetCents != null ? { k: f.labels.net, v: usd(f.estimatedNetCents), cls: `${tone(f.estimatedNetCents)} wk-est`, sub: f.state === 'mixed' ? 'fees part estimated from your approved rates' : 'fees estimated from your approved rates' }
        : { k: 'Net', v: 'not known', cls: '', sub: f.state === 'unknown' ? 'fees unknown for part of the week — gross only' : 'a trade has fills outside this week — gross only' }
  // Monday–Friday always; Saturday / Sunday only when they hold a trade (a Sunday-evening session counts on Monday)
  const days = Array.from({ length: 7 }, (_, i) => addDays(w.from, i)).filter((d, i) => i < 5 || r.byDay.some((y) => y.day === d))
  const maxN = Math.max(1, ...r.byDay.map((d) => d.n + d.provisional))
  return (
    <section className="wk" aria-labelledby="wk-h" data-testid="week-review">
      {head}

      {!r.closed && !w.frequency.entries ? <p className="cal-sub" data-testid="wk-empty">No trades closed or entered in this week for {account}.</p> : (
        <>
          {/* the week at a glance: results, then how complete the evidence is */}
          <div className="wk-card" data-testid="wk-summary">
            <div className="wk-figs">
              <div className="wk-fig"><span className="wk-k">Gross <span className="wk-sub">before fees</span></span><b className={`wk-big ${tone(r.grossCents)}`} data-testid="wk-gross">{usd(r.grossCents)}</b></div>
              {/* design review M5: a real net is a figure; "not known" is one quiet line, never as loud as a number */}
              {netLine && netLine.v !== 'not known' ? <div className="wk-fig"><span className="wk-k">{netLine.k}</span><b className={`wk-mid ${netLine.cls}`} data-testid="wk-net">{netLine.v}</b><span className="wk-sub">{netLine.sub}</span></div> : null}
            </div>
            {netLine && netLine.v === 'not known' ? <p className="wk-sub wk-net-none" data-testid="wk-net">Net: not known — {netLine.sub}</p> : null}
            <p className="wk-line" data-testid="wk-counts"><b>{plural(r.settled, 'closed trade')}</b> over {plural(r.days, 'trading day')} · {r.wins} up · {r.losses} down{r.provisional ? ` · ${r.provisional} with same-second fills (in gross, not in counts)` : ''} <Open onOpen={inspect} id="s-results" label={`Trades closed in the week of ${weekLabel(week)}`} keys={r.keys} /></p>
            {/* evidence completeness — design review H2: the visible words are what is read (the bar is decoration) */}
            <div className="wk-meter" data-testid="wk-evidence">
              <span className="wk-meter__bar" aria-hidden="true"><span className="wk-meter__fill" style={{ width: `${r.closed ? Math.round((counted / r.closed) * 100) : 0}%` }} /></span>
              <span className="wk-meter__t">{ev.ready ? <><b>{counted} of {r.closed}</b> trades confirmed (complete fills in your files, or your export answers)</> : 'Evidence not checked yet'}</span>
            </div>
            {/* design review M3/M4: coverage as one plain line — not button-like pills */}
            <p className="wk-sub wk-cover" data-testid="wk-coverage"><span data-testid="wk-plans">Plans {p.withPlan} of {p.trades}</span> · <span data-testid="wk-r">R known {p.validR} of {p.trades}</span> · <span data-testid="wk-rules">{!w.rules ? 'Rules not available' : w.rules.checked ? `Rules checked ${w.rules.checked} of ${w.frequency.entries}` : 'No rule in force'}</span></p>
            {/* the week by trading day: count bars (height) and the day's gross sign; a day opens its trades */}
            <ol className="wk-days" aria-label="Trades by trading day">
              {days.map((d) => {
                const x = r.byDay.find((y) => y.day === d)
                const n = x ? x.n + x.provisional : 0
                return (
                  <li key={d} className="wk-day">
                    {x ? <button type="button" className="wk-day__b" id={`wk-o-day-${d}`} onClick={() => inspect(`Trades closed ${dayLong(d)}`, x.keys, `wk-o-day-${d}`)} aria-label={`${dayLong(d)}: ${plural(n, 'trade')}, ${usd(x.grossCents)} gross. Open these trades`}>
                      <span className="wk-day__bar"><span className={`wk-day__fill ${x.grossCents > 0 ? 'wk-up' : x.grossCents < 0 ? 'wk-down' : ''}`} style={{ height: `${Math.round((n / maxN) * 100)}%` }} /></span>
                      <span className="wk-day__n">{n}</span><span className={`wk-day__g ${tone(x.grossCents)}`}>{x.grossCents > 0 ? '+' : x.grossCents < 0 ? '−' : ''}${Math.round(Math.abs(x.grossCents) / 100)}</span><span className="wk-day__d">{dayShort(d)}</span>
                    </button> : <span className="wk-day__b wk-day__b--none"><span className="wk-day__bar" aria-hidden="true" /><span aria-hidden="true" className="wk-day__n">0</span><span aria-hidden="true" className="wk-day__d">{dayShort(d)}</span><span className="lab-vh">{dayLong(d)}: no trades</span></span>}
                  </li>
                )
              })}
            </ol>
            <p className="wk-sub" aria-hidden="true">Bars: trades closed each day · amount: that day’s gross in whole dollars · tap a day to see its trades</p>
            {r.carriedIn.length || r.carriedOut.length ? <p className="wk-sub" data-testid="wk-carried">{r.carriedIn.length ? `${plural(r.carriedIn.length, 'trade')} entered in an earlier week closed in this week (its result is counted here). ` : ''}{r.carriedOut.length ? `${plural(r.carriedOut.length, 'trade')} entered this week closed in a later week (its result is counted there).` : ''}</p> : null}
          </div>

          <h4 className="wk-h4" id="wk-sup-h">What your records show</h4>
          <ul className="wk-list" aria-labelledby="wk-sup-h" data-testid="wk-supported">
            {c.supported.filter((x) => x.key !== 'results').map((x) => <li key={x.key} className="wk-item"><span><Money text={x.text} /></span> <Open onOpen={inspect} id={`s-${x.key}`} label={x.text.replace(/\.$/, '')} keys={x.keys} /></li>)}
            {!c.supported.some((x) => x.key !== 'results') ? <li className="wk-item">Nothing beyond the results above: no pattern, rule or plan issue among this week’s confirmed trades.</li> : null}
          </ul>
          {c.uncertain.length ? <>
            <h4 className="wk-h4" id="wk-unc-h">Still uncertain</h4>
            <ul className="wk-list wk-list--unc" aria-labelledby="wk-unc-h" data-testid="wk-uncertain">
              {c.uncertain.map((x) => <li key={x.key} className="wk-item"><span><Money text={x.text} /></span> <Open onOpen={inspect} id={`u-${x.key}`} label={x.text.replace(/\.$/, '')} keys={x.keys} /></li>)}
            </ul>
          </> : null}
          {c.questions.length ? <>
            <h4 className="wk-h4" id="wk-q-h">For next week</h4>
            <ol className="wk-qs" aria-labelledby="wk-q-h" data-testid="wk-questions">
              {c.questions.map((q) => <li key={q.key} className="wk-q"><span><Money text={q.text} /></span> <Open onOpen={inspect} id={`q-${q.key}`} label="Question for next week" keys={q.keys} /></li>)}
            </ol>
            <p className="wk-sub">Questions to look into — built from this week’s facts, not advice and not a reason for any result.</p>
          </> : null}

          {/* the detail, folded */}
          <details className="wk-more" data-testid="wk-behaviour">
            <summary>Behaviour this week <span className="wk-sub">{plural(w.frequency.entries, 'new position')} · {w.frequency.busiest ? `most on ${dayShort(w.frequency.busiest.day)} (${w.frequency.busiest.n})` : '—'}</span></summary>
            <ul className="wk-rows">
              {w.behaviour.map((b) => (
                <li key={b.key} className="wk-row"><span className="wk-row__t">{b.title}</span>
                  <span className="wk-row__n"><b>{b.n}</b> of {b.of} counted{b.uncertain ? ` · ${b.uncertain} not counted` : ''}</span>
                  <Open onOpen={inspect} id={`b-${b.key}`} label={b.title} keys={b.tripKeys} text={b.n ? `See ${b.n}` : null} />
                  {b.uncertainKeys.length ? <Open onOpen={inspect} id={`bu-${b.key}`} label={`${b.title} (not counted)`} keys={b.uncertainKeys} text={`${b.uncertainKeys.length} not counted`} /> : null}
                </li>
              ))}
            </ul>
            <p className="wk-sub">The Findings definitions, on this week’s new positions only. A comparison with the rest of your trades needs {FINDINGS.totalMin} counted positions; see Findings for your whole history.</p>
          </details>
          <details className="wk-more" data-testid="wk-plans-detail">
            <summary>Plans, risk and trade management <span className="wk-sub">{p.withPlan ? `${p.withPlan} with a plan` : 'no plans attached'}</span></summary>
            <ul className="wk-rows">
              <li className="wk-row"><span className="wk-row__t">Trades with a plan attached</span><span className="wk-row__n"><b>{p.withPlan}</b> of {p.trades}</span><Open onOpen={inspect} id="p-none" label="Trades without a plan" keys={p.noPlan} text={p.noPlan.length ? `${p.noPlan.length} without` : null} /></li>
              <li className="wk-row"><span className="wk-row__t">R known (plan with a valid stop)</span><span className="wk-row__n"><b>{p.validR}</b> of {p.trades}{p.avgGrossR != null ? ` · average ${p.avgGrossR.toFixed(2)} R gross` : ''}</span></li>
              {p.withPlan ? <li className="wk-row"><span className="wk-row__t">Size against the plan</span><span className="wk-row__n">{p.sizing.asPlanned} as planned · {p.sizing.more} larger · {p.sizing.less} smaller</span><Open onOpen={inspect} id="p-over" label="Larger than the plan" keys={p.oversize} text={p.oversize.length ? `${p.oversize.length} larger` : null} /></li> : null}
              {p.overBudget.length ? <li className="wk-row"><span className="wk-row__t">Planned risk above the plan’s budget</span><span className="wk-row__n"><b>{p.overBudget.length}</b></span><Open onOpen={inspect} id="p-budget" label="Planned risk above budget" keys={p.overBudget} /></li> : null}
              {p.scaledAgainst.length ? <li className="wk-row"><span className="wk-row__t">Possibly added although the plan said no adding (inferred from fill times)</span><span className="wk-row__n"><b>{p.scaledAgainst.length}</b></span><Open onOpen={inspect} id="p-scaled" label="Possibly added against the plan" keys={p.scaledAgainst} /></li> : null}
              <li className="wk-row"><span className="wk-row__t">Management</span><span className="wk-row__n">{p.management.scaled} added to · {p.management.partial} partial exits{p.management.medianHoldMin != null ? ` · median hold ${p.management.medianHoldMin < 1 ? '<1' : Math.round(p.management.medianHoldMin)} min` : ''}</span></li>
            </ul>
            <p className="wk-sub">From Execution: R only where a plan with a stop is attached; nothing is estimated for trades without one.</p>
          </details>
          {w.rules ? (
            <details className="wk-more" data-testid="wk-rules-detail">
              <summary>Discipline Guard rules <span className="wk-sub">{w.rules.outsideN ? `${plural(w.rules.outsideN, 'entry', 'entries')} inside a rule` : w.rules.checked ? 'no entry inside a rule' : 'no rule in force'}</span></summary>
              <ul className="wk-rows">
                <li className="wk-row"><span className="wk-row__t">Entries checked against the rules saved before them</span><span className="wk-row__n"><b>{w.rules.checked}</b>{w.rules.beforeAny ? ` · ${w.rules.beforeAny} before any rule` : ''}{w.rules.whileOff ? ` · ${w.rules.whileOff} while every rule was off` : ''}</span></li>
                {w.rules.outside.map((o) => <li key={o.key} className="wk-row"><span className="wk-row__t">Inside “{o.name || o.key}”{o.changed ? ' (the rule changed during the week)' : ''}</span><span className="wk-row__n"><b>{o.n}</b> counted{o.uncertain ? ` · ${o.uncertain} not counted` : ''}</span><Open onOpen={inspect} id={`r-${o.key}`} label={`Inside “${o.name || o.key}”`} keys={o.keys} />{o.uncertainKeys.length ? <Open onOpen={inspect} id={`ru-${o.key}`} label={`Inside “${o.name || o.key}” (not counted)`} keys={o.uncertainKeys} text={`${o.uncertainKeys.length} not counted`} /> : null}</li>)}
              </ul>
              <p className="wk-sub">Advisory rules you saved: the cockpit never blocks an order. A rule saved later never judges an earlier entry.</p>
            </details>
          ) : null}
          {w.winners.length || w.losers.length ? (
            <details className="wk-more" data-testid="wk-extremes">
              <summary>Largest winners and losers</summary>
              <ul className="wk-rows">
                {[...w.winners, ...w.losers].map((x) => <li key={x.tripKey} className="wk-row"><span className="wk-row__t">{dayShort(x.day)} · {x.direction} {x.symbol}</span><span className={`wk-row__n ${tone(x.grossCents)}`}>{usd(x.grossCents)}</span><Open onOpen={inspect} id={`x-${x.tripKey.replace(/[^A-Za-z0-9]/g, '')}`} label={`${x.direction} ${x.symbol}, ${dayLong(x.day)}`} keys={[x.tripKey]} text="Open" /></li>)}
              </ul>
            </details>
          ) : null}
          {f && f.limitations.length ? <details className="wk-more"><summary>About the fee figures</summary><ul className="wk-rows">{f.limitations.map((t) => <li key={t} className="wk-row"><span className="wk-row__t">{t}</span></li>)}</ul></details> : null}
          <details className="wk-more wk-how">
            <summary>How this week is counted</summary>
            <p className="wk-sub">A week is Monday to Sunday of trading days in New York time; a trading day starts at 18:00 ET the evening before, so Sunday-evening trades count on Monday. Results, fees, plans and R use the trades that <b>closed</b> this week; behaviour and rules use the new positions <b>entered</b> this week. Gross is from your fill prices before fees. Only trades confirmed by your files or your export-boundary answers are counted in patterns. One account at a time — accounts are never added together.</p>
          </details>
        </>
      )}
    </section>
  )
}
