// V2.4 Insights → TRADING INTELLIGENCE: the owner's own trading evidence connected to readiness, market conditions and
// discipline observations — intel/intelModel.js is the ONLY source of every figure and sentence here.
//
// Hierarchy (brief Phase 4): 1 what the evidence says · 2 what is worth investigating · 3 why it matters (the rule each
// group follows) · 4 how much data supports it (counts, exclusions) · 5 what cannot be concluded · 6 the actual sessions /
// trades, one tap away (Journal › CSV trades), and back to the control that opened them.
// Honesty: associations, never causes or advice; "Not enough evidence yet" whenever that is the answer; a missing answer
// is never read as a good one; gross unless a supplied net covers every session of a group; estimates labelled.
// UX review 2026-11-16: short summary lines (the full statement lives in its card), coverage on request, insufficient
// comparisons as one line, explicit table roles (the phone layout stacks rows), focus returns to the opening control.

import { useId, useState } from 'react'
import { fmtSignedCents } from '../session/declaration.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { fmtEtTime } from '../review/time.js'
import { UNAVAILABLE } from '../intel/intelModel.js'
import { INTEL_RULES } from '../intel/intelConfig.js'

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const tone = (c) => (c == null ? '' : c < 0 ? 'neg' : c > 0 ? 'pos' : '')
const short = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')
const cents = (c) => (c == null ? '—' : fmtSignedCents(c))
const hold = (s) => (s == null ? '—' : s < 90 ? `${s} s` : `${(s / 60).toFixed(1)} min`)
const slug = (x) => String(x).replace(/[^A-Za-z0-9_-]+/g, '-')

export const INTEL_TOPICS = Object.freeze([
  { key: 'readiness', label: 'Readiness' },
  { key: 'market', label: 'Market' },
  { key: 'execution', label: 'Execution' },
  { key: 'discipline', label: 'Discipline' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'limits', label: 'What it can’t say' },
])

const READ_LABEL = { focus: 'Focus', stress: 'Stress', sleep: 'Sleep' }
// one readiness / market field of a session, in words (value, when, from where — or why there is none)
function fieldText(x) {
  if (x.status === 'pre-trade') {
    const from = x.kind === 'log' ? 'Session Check' : 'Log trade'
    const how = x.basis === 'date-only' ? ' · date match only' : ''
    return `${x.value} · ${from} ${fmtEtTime(x.at).slice(0, 5)} ET, before the first trade${x.changes > 1 ? ` (changed ${x.changes - 1}× before it)` : ''}${how}`
  }
  if (x.status === 'after-start') return 'rated only after the first trade — not used'
  if (x.status === 'conflict') return 'two sources disagree — not used'
  return 'not recorded'
}

// everything not known about a session, said once on one line (blind run: rows of "not recorded" were noise)
const missing = (s) => [
  !s.link.atr ? 'ATR' : null, !s.link.vix ? 'VIX' : null,
  s.net.kind === 'unknown' ? 'fees' : null, !s.plan ? 'plan answer' : null, !s.rules.answered ? 'rule answers' : null,
].filter(Boolean)

// the control that opens a drill-down carries a stable id: "Back to Trading intelligence" returns focus to it
function SessionRow({ s, onOpenDay, ctx, headingLevel = 'b' }) {
  const f = s.link.fields
  const H = headingLevel
  const openId = `in-day-${slug(ctx)}-${slug(s.key)}`
  return (
    <li className="in-session" data-testid="in-session">
      <div className="in-session__head">
        <H className="in-session__date">{fmtTradeDate(s.day)}</H>
        <span className={`ex-money ${tone(s.grossCents)}`}>{cents(s.grossCents)} gross</span>
        <span className="ex-sub">{plural(s.n, 'round trip')}{s.complete ? '' : ` · ${s.notCounted} not matched in the CSV`}</span>
      </div>
      <dl className="in-facts">
        <div><dt>First entry</dt><dd>{fmtEtTime(s.firstEntryMs).slice(0, 5)} ET{s.otherLabelFirst ? ` (another account traded first that day, at ${fmtEtTime(s.dayFirstEntryMs).slice(0, 5)} ET — ratings count only before that)` : ''}</dd></div>
        {['focus', 'stress', 'sleep'].map((k) => <div key={k}><dt>{READ_LABEL[k]}</dt><dd>{fieldText(f[k])}</dd></div>)}
        {s.link.atr ? <div><dt>ATR state</dt><dd>{`${s.link.atr.state} (${s.link.atr.ratio.toFixed(2)}× baseline)`}</dd></div> : null}
        {s.link.vix ? <div><dt>VIX</dt><dd>{`${s.link.vix.bucket} · ${s.link.vix.src !== 'feed' ? 'your entry' : s.link.vix.close ? `confirmed previous close ${s.link.vix.close.split('|')[0]} (${s.link.vix.close.split('|')[1]})` : 'confirmed from the feed (close not recorded)'}`}</dd></div> : null}
        {s.net.kind === 'net' || s.net.kind === 'summary-day' ? <div><dt>Net</dt><dd>{`${cents(s.net.cents)} (${s.net.kind === 'net' ? 'your day fees' : 'broker summary'})`}</dd></div>
          : s.net.kind === 'estimated' ? <div><dt>Est. net</dt><dd>{`${cents(s.net.cents)} (from a commission rate — an estimate)`}</dd></div>
            : s.net.kind === 'period' ? <div><dt>Fees</dt><dd>in a multi-day broker summary (not per day)</dd></div> : null}
        {s.plan ? <div><dt>Plan followed?</dt><dd>{{ yes: 'Yes', partly: 'Partly', no: 'No' }[s.plan] + ' (your day note)'}</dd></div> : null}
        {s.rules.answered ? <div><dt>Rule answers</dt><dd>{`${s.rules.yes} followed, ${s.rules.no} broken · ${s.rules.answered} of ${s.n} answered`}</dd></div> : null}
        {s.commitments.followed + s.commitments.notFollowed ? <div><dt>Commitments</dt><dd>{s.commitments.followed} kept, {s.commitments.notFollowed} not kept</dd></div> : null}
        {s.declaration ? <div><dt>Session declaration</dt><dd>{s.declaration.status === 'complete' ? 'declared' : 'reopened'}{s.declaration.accountsOnDate > 1 ? ' (covers the whole evaluation that day)' : ''}</dd></div> : null}
        {s.limitReached ? <div><dt>Limit</dt><dd>this device recorded a limit reached on this trade date — kept per device and date, so it may belong to another account</dd></div> : null}
        {s.path && s.path.gaveBackMost ? <div><dt>Giveback</dt><dd>gave back {cents(s.path.givebackCents).replace('+', '')} of a {cents(s.path.highCents)} peak</dd></div> : null}
        {missing(s).length ? <div><dt>Not recorded</dt><dd>{missing(s).join(', ')}</dd></div> : null}
      </dl>
      {onOpenDay ? <button type="button" id={openId} className="ex-link" onClick={() => onOpenDay(s.day, s.account, openId)} aria-label={`Open this day’s trades: ${fmtTradeDate(s.day)}, ${s.account}`}>Open this day’s trades <span aria-hidden="true">→</span></button> : null}
    </li>
  )
}

// one disclosure per group: its sessions (each with the source and time of every value) and, inside, all its trades
function SessionList({ keys, byKey, onOpenDay, onOpenTrades, label, ctx, tripLabel, account }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  if (!keys.length) return null
  const tripsId = `in-trips-${slug(ctx)}`
  const trips = keys.flatMap((k) => (byKey.get(k) ? byKey.get(k).trips : []))
  return (
    <div className="in-drill">
      <button type="button" className="ex-link" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide' : 'Show'} the {plural(keys.length, 'session')}: {label}
      </button>
      <div id={id} hidden={!open}>
        {open && onOpenTrades ? <button type="button" id={tripsId} className="ex-link" onClick={() => onOpenTrades({ account, keys: trips, label: tripLabel }, tripsId)}>Open all {plural(trips.length, 'round trip')} in Journal <span aria-hidden="true">→</span></button> : null}
        <ul className="in-sessions">
          {open ? keys.map((k) => byKey.get(k)).filter(Boolean).map((s) => <SessionRow key={s.key} s={s} onOpenDay={onOpenDay} ctx={ctx} headingLevel="h4" />) : null}
        </ul>
      </div>
    </div>
  )
}

function Excluded({ excluded }) {
  if (!excluded.length) return null
  const n = excluded.reduce((a, x) => a + x.n, 0)
  return (
    <details className="ex-more in-excluded">
      <summary>Left out: {plural(n, 'session')} — why</summary>
      <ul className="in-reasons">{excluded.map((x) => <li key={x.reason}><b>{x.n}</b> — {x.reason}</li>)}</ul>
    </details>
  )
}

// a table whose rows stack on phones: explicit roles keep it a table for screen readers whatever its CSS display
function GroupTable({ caption, cols, rows }) {
  return (
    <div className="pt-table-wrap">
      <table className="pt-table in-table in-table--groups" role="table">
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Group</th>{cols.map((c) => <th key={c} scope="col" role="columnheader">{c}</th>)}</tr></thead>
        <tbody role="rowgroup">
          {rows.map((r) => (
            <tr key={r.key} role="row">
              <th scope="row" role="rowheader">{r.label}</th>
              {r.cells.map((v, i) => <td key={cols[i]} role="cell" data-label={cols[i]} className={v.tone || ''}>{v.text}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// one comparison: the statement first, then the groups, what was left out, the rule, and the sessions
function Comparison({ c, byKey, onOpenDay, onOpenTrades, account }) {
  const h = useId()
  const cmp = c.cmp
  if (cmp.status !== 'ok') {
    // not enough evidence: one line, the counts, what was left out; the rule on request
    return (
      <article className="ex-card in-cmp in-cmp--waiting" aria-labelledby={h} data-testid={`in-cmp-${c.id}`} id={`in-cmp-${c.id}`}>
        <h3 className="ex-card__h" id={h}>{c.title}</h3>
        <p className={`in-statement in-statement--${c.statement.kind}`} data-testid="in-statement">{cmp.status === 'empty' ? c.statement.text : `Not enough evidence yet: ${cmp.groups.map((g) => `${g.label.toLowerCase()} ${g.n}`).join(', ')} (${INTEL_RULES.MIN_GROUP_SESSIONS} per group and ${INTEL_RULES.MIN_LINKED_SESSIONS} in all needed).`}</p>
        <Excluded excluded={cmp.excluded} />
        <details className="ex-more"><summary>How this is grouped</summary><p className="ex-note">{c.rule}</p></details>
        {cmp.n ? <SessionList keys={cmp.groups.flatMap((g) => g.sessions)} byKey={byKey} onOpenDay={onOpenDay} label="counted so far" ctx={`${c.id}-all`} /> : null}
      </article>
    )
  }
  const anyNet = cmp.groups.some((g) => g.net.meanCents != null || g.net.estimatedMeanCents != null)
  const cols = ['Sessions', 'Average', 'Median', 'Up · down · flat', ...(anyNet ? ['Net (average)'] : [])]
  const rows = cmp.groups.map((g) => ({
    key: g.key, label: g.label,
    cells: [
      { text: String(g.n) },
      { text: g.tooFew ? 'too few' : cents(g.meanCents), tone: tone(g.meanCents) },
      { text: g.tooFew ? '—' : cents(g.medianCents), tone: tone(g.medianCents) },
      { text: g.tooFew ? '—' : `${g.up} · ${g.down} · ${g.flat}` },
      ...(anyNet ? [{ text: g.net.meanCents != null ? cents(g.net.meanCents) : g.net.estimatedMeanCents != null ? `${cents(g.net.estimatedMeanCents)} est.` : `${g.net.supplied} of ${g.n} known` }] : []),
    ],
  }))
  return (
    <article className="ex-card in-cmp" aria-labelledby={h} data-testid={`in-cmp-${c.id}`} id={`in-cmp-${c.id}`}>
      <h3 className="ex-card__h" id={h}>{c.title}</h3>
      <p className={`in-statement in-statement--${c.statement.kind}`} data-testid="in-statement">{c.statement.text}</p>
      <GroupTable caption={`${c.title}: sessions per group, gross before fees`} cols={cols} rows={rows} />
      <p className="ex-note">{c.rule} Gross is before fees, {cmp.root ? `${cmp.root} sessions only` : 'one contract only'}.{anyNet ? '' : ' Fees are not known for these sessions, so the gap after fees could differ.'}</p>
      <Excluded excluded={cmp.excluded} />
      {cmp.groups.filter((g) => g.n && !g.tooFew).map((g) => (
        <SessionList key={g.key} keys={g.sessions} byKey={byKey} onOpenDay={onOpenDay} onOpenTrades={onOpenTrades} account={account} label={g.label} ctx={`${c.id}-${g.key}`} tripLabel={`${c.title}: ${g.label}`} />
      ))}
    </article>
  )
}

function TradeComparison({ title, cmp, note, showHold }) {
  const testid = `in-trades-${title.toLowerCase().replace(/\W+/g, '-')}`
  if (cmp.status !== 'ok') {
    return (
      <article className="ex-card in-cmp in-cmp--waiting" data-testid={testid}>
        <h3 className="ex-card__h">{title}</h3>
        <p className="in-statement in-statement--insufficient">{cmp.status === 'empty' ? 'No counted round trips yet.' : `Not enough evidence yet: ${cmp.groups.map((g) => `${g.label.toLowerCase()} ${g.n} over ${plural(g.days, 'day')}`).join(', ')} (${INTEL_RULES.MIN_GROUP_TRADES} round trips over ${INTEL_RULES.MIN_TRADE_DAYS} trading days per side needed).`}</p>
      </article>
    )
  }
  const cols = ['Round trips', 'Days', 'Average', 'Median', showHold ? 'Median hold' : 'Won · lost · flat']
  const rows = cmp.groups.map((g) => ({ key: g.key, label: g.label, cells: [{ text: String(g.n) }, { text: String(g.days) }, { text: cents(g.meanCents), tone: tone(g.meanCents) }, { text: cents(g.medianCents), tone: tone(g.medianCents) }, { text: showHold ? hold(g.holdMedianSec) : `${g.up} · ${g.down} · ${g.flat}` }] }))
  return (
    <article className="ex-card in-cmp" data-testid={testid}>
      <h3 className="ex-card__h">{title}</h3>
      <GroupTable caption={`${title}, gross before fees, per round trip`} cols={cols} rows={rows} />
      <p className="ex-note">{note} Shown because each side has at least {INTEL_RULES.MIN_GROUP_TRADES} counted round trips over {INTEL_RULES.MIN_TRADE_DAYS} trading days (the per-trade minimum); fewer, and only the counts appear.</p>
    </article>
  )
}

function Coverage({ m }) {
  const c = m.coverage, r = c.readiness
  const rows = [
    ['Sessions (trading days of this account)', `${c.sessions}`],
    ['Complete: every round trip matched in the CSV', `${c.complete} of ${c.sessions}`],
    ['Readiness rated before the first trade', `all three: ${r.linked} · some: ${r.partial}`],
    ['Readiness rated only after trading began', `${r.after}`],
    ['Readiness not recorded', `${r.none}${r.dateOnly ? ` (+${r.dateOnly} matched by date only)` : ''}${r.conflict ? ` · ${r.conflict} conflicting` : ''}`],
    ['ATR state before the first trade', `${c.market.atr}`],
    ['VIX bucket before the first trade', `${c.market.vix}${c.market.vix ? ` (${c.market.vixFeed} confirmed previous close)` : ''}`],
    ['"Plan followed?" answered', `${c.discipline.plan}`],
    ['Every round trip with a rule answer', `${c.discipline.rulesAll}${c.discipline.rulesSome ? ` (+${c.discipline.rulesSome} partly)` : ''}`],
    ['Net from supplied fees', `${c.net.supplied}${c.net.estimated ? ` · ${c.net.estimated} estimated only` : ''}${c.net.period ? ` · ${c.net.period} in a multi-day summary` : ''}`],
  ]
  return (
    <details className="ex-more ex-card in-coverage" data-testid="in-coverage">
      <summary>How much evidence there is: {c.complete} of {plural(c.sessions, 'session')} complete · readiness before the first trade on {r.linked}</summary>
      <div className="pt-table-wrap">
        <table className="pt-table in-table">
          <caption className="sr-only">Evidence coverage, sessions of {m.account}</caption>
          <tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody>
        </table>
      </div>
      {c.otherRoot ? <p className="ex-note">{plural(c.otherRoot, 'session')} traded another contract than {c.root} and {c.otherRoot === 1 ? 'is' : 'are'} left out of comparisons (dollars of different contracts are never pooled).</p> : null}
    </details>
  )
}

// where the evidence comes from, and what to do so it grows — said once, at the top
function LogStatus({ m, onOpenCheck }) {
  const c = m.coverage
  if (c.logInvalid) return <p className="ex-warn" role="note" data-testid="in-log-invalid">This device’s readiness log could not be read (altered or damaged). It is kept as it is and not used.</p>
  if (c.logSince) return <p className="ex-note" data-testid="in-log-since">This device has kept your Session Check ratings since {fmtTradeDate(c.logSince)}. Earlier days have readiness only where you pressed Log trade.</p>
  return (
    <p className="ex-note" data-testid="in-log-none">
      This device has no Session Check ratings on record yet. Evidence builds as you rate focus, stress and sleep (and ATR / VIX) in the Session Check <b>before your first trade</b>, then import that day’s CSV: each value is kept on this device with the time you entered it.
      {onOpenCheck ? <> <button type="button" className="ex-link" onClick={onOpenCheck}>Open the Session Check</button></> : null}
    </p>
  )
}

const shortLine = (c) => {
  const A = c.cmp.groups.find((g) => g.key === c.a), B = c.cmp.groups.find((g) => g.key === c.b)
  return `${B.label}: ${c.dir} average gross than ${A.label.toLowerCase()} — ${cents(B.meanCents)} vs ${cents(A.meanCents)} (${B.n} + ${A.n} sessions).`
}

function Summary({ m, byId, onJump }) {
  const worth = m.worth.map((id) => byId.get(id))
  const ok = m.comparisons.filter((c) => c.cmp.status === 'ok')
  const g = m.giveback
  return (
    <div className="ex-card in-summary" data-testid="in-summary">
      <h3 className="ex-card__h">What your evidence says</h3>
      {worth.length ? (
        <>
          <p className="ex-sub">Worth investigating — a difference that holds in both the average and the median:</p>
          <ol className="in-findings">
            {worth.slice(0, 3).map((c) => {
              const fid = `in-finding-${c.id}`
              return (
                <li key={c.id} data-testid="in-finding" id={fid}>
                  <b>{c.title}.</b> {shortLine(c)}{(m.sameAs[c.id] || []).length ? ` ${m.sameAs[c.id].map((k) => byId.get(k).title).join('; ')}: the same sessions, split the same way.` : ''} An association in your records, gross before fees, not a cause.{' '}
                  <button type="button" className="ex-link" aria-describedby={fid} onClick={() => onJump(c)}>See the groups and sessions</button>
                </li>
              )
            })}
          </ol>
          {worth.length > 3 ? <p className="ex-note">+{worth.length - 3} more under “Look closer”.</p> : null}
        </>
      ) : ok.length ? (
        <p className="in-statement" data-testid="in-no-difference">
          {plural(ok.length, 'comparison')} {ok.length === 1 ? 'has' : 'have'} enough evidence, and none shows a difference that holds in both the average and the median. The others need more sessions.
        </p>
      ) : (
        <p className="in-statement in-statement--insufficient" data-testid="in-none">
          Not enough evidence yet for any comparison: each needs at least {INTEL_RULES.MIN_GROUP_SESSIONS} complete sessions in each of two groups and {INTEL_RULES.MIN_LINKED_SESSIONS} in all.
        </p>
      )}
      {g.n ? (
        <p className="ex-note" data-testid="in-giveback">
          {g.enough ? <>Giveback: in <b>{g.gave} of {plural(g.n, 'complete session')}</b> that were up at some point, you gave back at least half of the peak before the close.</> : <>Giveback: {g.gave} of {plural(g.n, 'complete session')} that were up at some point gave back at least half of the peak — too few sessions ({INTEL_RULES.MIN_LINKED_SESSIONS} needed) to read anything into.</>} A count of what happened, not why.
        </p>
      ) : null}
    </div>
  )
}

export default function IntelPanel({ model, scopeName = null, onPickAccount, onOpenLab, onOpenDay, onOpenTrades, onOpenCheck }) {
  const [topic, setTopic] = useState('readiness')
  const m = model
  const head = (
    <>
      <h2 id="in-h" tabIndex={-1}>Trading intelligence</h2>
      <p className="ex-sub in-sub">Your readiness, market and discipline records next to your results.</p>
      <p className="ex-source">From your CSV and what this device recorded · <b>associations, not advice</b> · nothing here changes the Session Check.</p>
    </>
  )
  if (!m || m.status === 'no-history') {
    return (
      <section className="panel ex-panel in-panel" aria-labelledby="in-h">{head}
        <div className="ex-empty"><p>No CSV history on this device yet. Import a Tradovate Performance or NinjaTrader Executions CSV in the Trade Review Lab; each trading day then becomes a session the Lab can connect to your Session Check ratings.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>Open the Trade Review Lab</button> : null}</div>
      </section>
    )
  }
  if (m.status === 'withheld') {
    return (
      <section className="panel ex-panel in-panel" aria-labelledby="in-h">{head}
        <div className="ex-empty" role="status"><p>Withheld: {plural(m.failedChecks, 'reconciliation check')} failed in the Lab. Nothing is compared until the history reconciles.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>See what to do in the Lab</button> : null}</div>
      </section>
    )
  }
  const byKey = new Map(m.sessions.map((s) => [s.key, s]))
  const byId = new Map(m.comparisons.map((c) => [c.id, c]))
  const jump = (c) => { setTopic(c.section); requestAnimationFrame(() => { const el = document.getElementById(`in-cmp-${c.id}`); if (el) { el.scrollIntoView({ block: 'start' }); const hh = el.querySelector('h3'); if (hh) { hh.tabIndex = -1; hh.focus() } } }) }
  const section = (k) => m.comparisons.filter((c) => c.section === k).map((c) => <Comparison key={c.id} c={c} byKey={byKey} onOpenDay={onOpenDay} onOpenTrades={onOpenTrades} account={m.account} />)
  const shown = m.comparisons.filter((c) => c.section === topic).length
  return (
    <section className="panel ex-panel in-panel" aria-labelledby="in-h" data-testid="in-panel">
      {head}
      {m.labels.length > 1 ? (
        <div className="ex-accounts" role="group" aria-label="Account label">
          {m.labels.map((x) => <button key={x} type="button" className={`ex-acct${x === m.account ? ' ex-acct--on' : ''}`} aria-pressed={x === m.account} onClick={() => onPickAccount(x)}>{x}</button>)}
          <span className="ex-sub">One account label at a time — never combined.</span>
        </div>
      ) : null}
      {m.history && m.history.archived ? <p className="ex-warn" role="note">This is an <b>archived</b> history{m.history.label ? ` (${m.history.label})` : ''} — not your current account. Its comparisons use only its own records.</p> : null}
      <p className="ex-scope" data-testid="in-scope">{scopeName ? <>{scopeName} · </> : null}<b>{m.account}</b> <span className="ex-sub">(your label — not broker-verified)</span> · {plural(m.sessions.length, 'session')}{m.firstDay ? `, ${short(m.firstDay)} – ${fmtTradeDate(m.lastDay)}` : ''}{m.coverage.root ? ` · ${m.coverage.root}` : ''}</p>
      <p className="ex-note in-define">A <b>session</b> is one trading day of this account (from 6 pm ET). It is <b>complete</b> when every round trip in it could be matched in the CSV, and <b>linked</b> when your rating was made before the first trade of that day. Only complete sessions are compared; readiness and market comparisons also need them linked.</p>
      <Summary m={m} byId={byId} onJump={jump} />
      <LogStatus m={m} onOpenCheck={onOpenCheck} />
      <Coverage m={m} />
      <div className="pt-topics" role="group" aria-labelledby="in-topic-l">
        <span className="pt-topics__label" id="in-topic-l">Look closer</span>
        {INTEL_TOPICS.map((t) => <button key={t.key} type="button" className={`ex-acct pt-topic${topic === t.key ? ' ex-acct--on' : ''}`} aria-pressed={topic === t.key} onClick={() => setTopic(t.key)}>{t.label}</button>)}
      </div>
      <p className="sr-only" aria-live="polite">Showing {INTEL_TOPICS.find((t) => t.key === topic).label}{shown ? `: ${plural(shown, 'comparison')}` : ''}</p>
      <div data-testid={`in-topic-${topic}`}>
        {topic === 'readiness' ? section('readiness') : null}
        {topic === 'market' ? section('market') : null}
        {topic === 'execution' ? (
          <>
            {section('execution')}
            <TradeComparison title="Long vs short" cmp={m.trades.sides} note="Counted round trips of this account and contract, gross before fees. Direction is the round trip's opening side." />
            <TradeComparison title="Holding time: winners vs losers" cmp={m.trades.hold} showHold note="Median time from the first entry to the last exit of each counted round trip. Scratches are left out." />
          </>
        ) : null}
        {topic === 'discipline' ? section('discipline') : null}
        {topic === 'sessions' ? (
          <div className="ex-card">
            <h3 className="ex-card__h">Every session and what is known about it</h3>
            <p className="ex-note">Newest first. Each line says where a value came from and when — or that it is not known.</p>
            <ul className="in-sessions">{[...m.sessions].reverse().map((s) => <SessionRow key={s.key} s={s} onOpenDay={onOpenDay} ctx="all" headingLevel="h4" />)}</ul>
          </div>
        ) : null}
        {topic === 'limits' ? (
          <div className="ex-card" data-testid="in-limits">
            <h3 className="ex-card__h">What this cannot tell you</h3>
            <ul className="in-reasons">{UNAVAILABLE.map((u) => <li key={u.id}><b>{u.title}.</b> {u.why}</li>)}</ul>
            <p className="ex-note">Groups follow rules that already exist in the app (the Session Check floors, the ATR and VIX buckets, your session window and trade limit), fixed before any of your results were looked at. A comparison needs {INTEL_RULES.MIN_GROUP_SESSIONS} complete sessions per group and {INTEL_RULES.MIN_LINKED_SESSIONS} in all; with fewer, the counts are shown and the money is not.</p>
          </div>
        ) : null}
      </div>
    </section>
  )
}
