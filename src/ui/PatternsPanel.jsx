// V1.6 Insights → PATTERNS: how the trader traded, from the imported Performance CSV alone (review/patterns.js, carried in
// the Lab's execution snapshot). One account label at a time, never combined. Every group can open exactly the round
// trips it was built from in Journal › CSV trades (onOpenTrades), so no figure is a dead end.
// Honesty: counts of what happened, never a verdict or advice. Gross before fees per trade; fees only per typed day or
// broker-summary range. A group below its minimum shows its count only; a figure that depends on trade ORDER uses only
// sessions whose every round trip is proven, and says how many were left out. "What these figures can tell you" names
// what the CSV cannot establish (risk / R, excursion, broker verification).

import { useId, useState } from 'react'
import { fmtSignedCents, fmtCents } from '../session/declaration.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { REENTRY_METRICS } from '../review/reentryMetrics.js'
import { patternsEvidence } from '../review/patternsEvidence.js'
import { BOUNDARY_UNAVAILABLE } from './guide/ImportReview.jsx'

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const tone = (c) => (c == null ? '' : c < 0 ? 'neg' : c > 0 ? 'pos' : '')
const short = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')
const clock = (min) => {
  if (min == null) return '—'
  const m = Math.round(min), h = Math.floor(m / 60) % 24, mm = String(m % 60).padStart(2, '0')
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'} ET`
}
const mins = (v) => (v == null ? '—' : v < 1 ? `${Math.round(v * 60)} s` : `${v.toFixed(1)} min`)

export const TOPICS = Object.freeze([
  { key: 'sequence', label: 'Sequence' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'time', label: 'Time' },
  { key: 'fees', label: 'Fees' },
  { key: 'reliable', label: 'What’s reliable' },
])

function OpenBtn({ n, label, onOpen, prefix = null }) {
  if (!onOpen || !n) return null
  return (
    <button type="button" className="ex-link pt-open" onClick={onOpen} aria-label={`Open the ${plural(n, 'trade')}: ${label}, in Journal, CSV trades`}>
      {prefix ? `${prefix}: ` : ''}{plural(n, 'trade')} <span aria-hidden="true">→</span>
    </button>
  )
}

// a group of round trips: count always; values only when shown; its trades one tap away
function Group({ g, open, unit = 'trip' }) {
  return (
    <li className="ex-bucket pt-group" data-testid={`pt-${g.key}`}>
      <span className="ex-bucket__label">{g.label}</span>
      <span className="ex-bucket__n">{plural(g.n, unit)}</span>
      {g.status === 'hidden' ? <span className="ex-sub">too few to show figures</span>
        : g.status === 'empty' ? <span className="ex-sub">none</span>
          : <span className={`ex-money ${tone(g.totalCents)}`}>{fmtSignedCents(g.totalCents)} gross · {pct(g.winRate)} won ({g.wins} of {g.n}){g.status === 'building' ? ' · building' : ''}</span>}
      <OpenBtn n={g.tripKeys.length} label={g.label} onOpen={g.tripKeys.length ? () => open(g.tripKeys, g.label) : null} />
    </li>
  )
}

function Card({ title, children, note }) {
  const id = useId()
  return (
    <div className="ex-card">
      <h3 className="ex-card__h" id={id}>{title}</h3>
      <ul className="ex-buckets" aria-labelledby={id}>{children}</ul>
      {note ? <p className="ex-note">{note}</p> : null}
    </div>
  )
}

function Sequence({ p, open }) {
  const r = p.reentry
  return (
    <>
      <Card title="By trade number in the session" note="Trade 1 is the session’s first round trip (entry order). Figures are gross, before fees.">
        {p.tradeNumber.map((g) => <Group key={g.key} g={g} open={open} />)}
      </Card>
      <Card title="What came right before"
        note={`The previous round trip of the same session, already closed when this one was entered.${p.afterLosses.overlapping ? ` ${plural(p.afterLosses.overlapping, 'trade')} entered while another was still open ${p.afterLosses.overlapping === 1 ? 'is' : 'are'} not in these groups.` : ''}`}>
        {p.afterLosses.groups.map((g) => <Group key={g.key} g={g} open={open} />)}
      </Card>
      <Card title={REENTRY_METRICS['after-close'].name}
        note={`${REENTRY_METRICS['after-close'].definition} Covers ${plural(r.pairs, 'pair')} from ${r.provenSessions} of ${plural(r.sessions, 'session')}. Execution › Sequence counts a different figure (${REENTRY_METRICS['next-trade'].name.toLowerCase()}), so its numbers can differ. Whether a re-entry was the same trading idea is yours to say (Trade Ideas in the Lab).`}>
        {r.groups.map((g) => <Group key={g.key} g={g} open={open} />)}
        {r.sizedUpAfterLoss.length ? (
          <li className="ex-bucket pt-group" data-testid="pt-sized-up">
            <span className="ex-bucket__label">Larger size than the losing trade before it</span>
            <span className="ex-bucket__n">{plural(r.sizedUpAfterLoss.length, 'trip')}</span>
            <OpenBtn n={r.sizedUpAfterLoss.length} label="larger size right after a loss" onOpen={() => open(r.sizedUpAfterLoss, 'Larger size right after a loss')} />
          </li>
        ) : null}
      </Card>
    </>
  )
}

const COMPARE_ROWS = [
  ['Sessions', (c) => String(c.n)],
  ['Round trips per session (average)', (c) => (c.avgTrades == null ? '—' : c.avgTrades.toFixed(1))],
  ['First entry (median)', (c) => clock(c.medianFirstEntryMin)],
  ['Hold time per trade (median)', (c) => mins(c.medianHoldMin)],
  ['With a re-entry within the rapid window after a loss', (c) => (c.withRapidAfterLoss == null ? '—' : `${c.withRapidAfterLoss} of ${c.n}`)],
  ['With 2 or more losses in a row', (c) => (c.withLossRun == null ? '—' : `${c.withLossRun} of ${c.n}`)],
  ['Gross per session (average)', (c) => (c.avgCents == null ? '—' : fmtSignedCents(Math.round(c.avgCents)))],
]

function Sessions({ p, open }) {
  const [up, down] = p.compare
  const hidden = p.compare.some((c) => c.status === 'hidden')
  return (
    <>
      <div className="ex-card" data-testid="pt-compare">
        <h3 className="ex-card__h">Sessions that finished up vs down</h3>
        <div className="pt-table-wrap">
          <table className="pt-table">
            <caption className="sr-only">Sessions that finished up compared with sessions that finished down, gross before fees</caption>
            <thead><tr><th scope="col"><span className="sr-only">Measure</span></th><th scope="col">Up</th><th scope="col">Down</th></tr></thead>
            <tbody>
              {COMPARE_ROWS.map(([label, f]) => <tr key={label}><th scope="row">{label}</th><td>{f(up)}</td><td>{f(down)}</td></tr>)}
            </tbody>
          </table>
        </div>
        <div className="ex-actions">
          <OpenBtn n={up.tripKeys.length} prefix="Up" label="sessions that finished up" onOpen={() => open(up.tripKeys, 'Sessions that finished up')} />
          <OpenBtn n={down.tripKeys.length} prefix="Down" label="sessions that finished down" onOpen={() => open(down.tripKeys, 'Sessions that finished down')} />
        </div>
        <p className="ex-note">
          A session is one trading day of this account (it starts 6 pm ET), up or down by its gross before fees. These describe what
          the sessions looked like, not why they went that way.{hidden ? ' Fewer than 5 sessions on a side: its figures stay hidden.' : ''}
        </p>
      </div>
      <Card title="How busy the session was" note="Round trips per session. The gross is the sessions’ total, before fees.">
        {p.sessionSize.map((g) => (
          <li key={g.key} className="ex-bucket pt-group" data-testid={`pt-${g.key}`}>
            <span className="ex-bucket__label">{g.label}</span>
            <span className="ex-bucket__n">{plural(g.n, 'session')}</span>
            {g.status === 'hidden' ? <span className="ex-sub">too few to show figures</span>
              : g.status === 'empty' ? <span className="ex-sub">none</span>
                : <span className={`ex-money ${tone(g.totalCents)}`}>{fmtSignedCents(g.totalCents)} gross · {g.green} up, {g.red} down{g.status === 'building' ? ' · building' : ''}</span>}
            <OpenBtn n={g.tripKeys.length} label={`sessions with ${g.label}`} onOpen={g.tripKeys.length ? () => open(g.tripKeys, `Sessions with ${g.label}`) : null} />
          </li>
        ))}
      </Card>
    </>
  )
}

function Time({ p, open }) {
  return (
    <>
      <Card title="By session window (entry time, ET)">{p.time.windows.map((g) => <Group key={g.key} g={g} open={open} />)}</Card>
      <Card title="By hour of entry (ET)">{p.time.hours.map((g) => <Group key={g.key} g={g} open={open} />)}</Card>
      <Card title="By hold time" note="From the first entry fill to the last exit fill of each round trip.">{p.time.hold.map((g) => <Group key={g.key} g={g} open={open} />)}</Card>
    </>
  )
}

function Fees({ p, onOpenDay, account }) {
  const f = p.fee
  if (!f.available) {
    return (
      <div className="ex-card" data-testid="pt-fees">
        <h3 className="ex-card__h">Fees</h3>
        <p className="ex-note"><b>Not known.</b> {f.reason === 'shared-fee' ? 'The fees typed for these dates also cover another account’s trades, so they cannot be split to this one.' : 'The Performance CSV has no fees. Type the fee for each trading day, or a broker summary, in the Trade Review Lab — then fee drag appears here.'}</p>
        {f.reason !== 'shared-fee' && f.sharedDays && f.sharedDays.length ? <p className="ex-note">The fee typed for {f.sharedDays.map(short).join(', ')} also covers another account’s trades.</p> : null}
      </div>
    )
  }
  return (
    <div className="ex-card" data-testid="pt-fees">
      <h3 className="ex-card__h">Fees {f.basis === 'broker-summary' ? <span className="ex-sub">— from your broker summary, whole range</span> : f.basis === 'report' ? <span className="ex-sub">— from the report total you typed, whole history</span> : <span className="ex-sub">— {f.daysWithFees} of {plural(f.days, 'trading day')} have a fee you typed</span>}</h3>
      <ul className="ex-facts">
        <li>Gross <b className={`ex-money ${tone(f.grossCents)}`}>{fmtSignedCents(f.grossCents)}</b> · fees <b>{fmtCents(f.feesCents)}</b> · net <b className={`ex-money ${tone(f.netCents)}`}>{fmtSignedCents(f.netCents)}</b>{f.basis === 'day-fees' ? ' (those days only)' : ''}</li>
        <li>Fees per contract round turn: <b>{f.feePerContractCents == null ? '—' : fmtCents(Math.round(f.feePerContractCents))}</b> ({plural(f.contracts, 'contract')}{f.mixedRoots ? '; not shown: more than one instrument, with different fees' : ''})</li>
        <li>Fees as a share of gross: <b>{f.shareOfGross == null ? '—' : pct(f.shareOfGross)}</b>{f.shareOfGross == null ? ' (gross was not above zero)' : ''}</li>
      </ul>
      {f.greenToRed.length ? (
        <>
          <p className="ex-note"><b>{plural(f.greenToRed.length, 'day')} made money before fees and not after them:</b></p>
          <ul className="ex-facts" data-testid="pt-green-to-red">
            {f.greenToRed.map((d) => (
              <li key={d.day}>{fmtTradeDate(d.day)}: gross {fmtSignedCents(d.grossCents)}, fees {fmtCents(d.feesCents)}{onOpenDay ? <> · <button type="button" className="ex-link" onClick={() => onOpenDay(d.day, account)} aria-label={`Open the trades of ${fmtTradeDate(d.day)} in Journal, CSV trades`}>see the day <span aria-hidden="true">→</span></button></> : null}</li>
            ))}
          </ul>
        </>
      ) : null}
      {f.missingDays.length ? <p className="ex-note">No fee typed for {f.missingDays.map(short).join(', ')}: those days are not in these fee figures.</p> : null}
      {f.sharedDays.length ? <p className="ex-note">The fee typed for {f.sharedDays.map(short).join(', ')} also covers another account’s trades: not in these fee figures.</p> : null}
      <p className="ex-note">A fee belongs to a trading day (or the summary’s range); it is never split across single trades.</p>
    </div>
  )
}

const REL_WORD = { reliable: 'Reliable', building: 'Building — small sample', unavailable: 'Not available' }
function Reliable({ p }) {
  return (
    <div className="ex-card" data-testid="pt-reliability">
      <h3 className="ex-card__h">What these figures can tell you</h3>
      <ul className="pt-rel">
        {p.reliability.map((r) => (
          <li key={r.key} className={`pt-rel__item pt-rel--${r.status}`}>
            <span className="pt-rel__what"><b>{r.label}</b></span>
            <span className={`ex-tag pt-rel__tag pt-rel__tag--${r.status}`}>{REL_WORD[r.status]}</span>
            <span className="ex-note pt-rel__why">{r.why}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// 2026-11-12 owner acceptance: imported round trips that are not (yet) in the pattern figures are said, with the reason
// and the one thing that resolves each reason — never a wall of zeros that reads like "no activity". Rules unchanged:
// the counts come from review/patternsEvidence.js, which reads the snapshot's statuses and assumes nothing.
// why the export-boundary check cannot be answered from this state (Review › Export boundaries says the same)
const FLAT_UNAVAILABLE = { ...BOUNDARY_UNAVAILABLE, 'not-ready': 'The export-boundary questions for these appear in Review once it has finished reading this history.' }
// answered No / Not sure: said once, quietly, with the way to change it — never a button asking again (UX review M1)
const ANSWERED_NOT_YES = 'You answered No or Not sure for these, so they stay unproven.'

function Evidence({ e, onFlatCheck, flatReason, flatKnown = null, saidNo = null }) {
  const w = e.waiting
  const span = (x, y) => (x ? (x === y ? short(x) : `${short(x)} – ${short(y)}`) : '')
  const range = span(e.waitingFirstDay, e.waitingLastDay)
  const hid = useId()
  const canAnswer = Boolean(onFlatCheck) && !flatReason && e.answerableNow > 0
  const why = !w.check || canAnswer ? null : flatReason ? FLAT_UNAVAILABLE[flatReason] : onFlatCheck && flatKnown === false ? FLAT_UNAVAILABLE['not-ready'] : onFlatCheck && (saidNo == null || saidNo > 0) ? ANSWERED_NOT_YES : null
  const checks = e.checkGroups > 1 ? `the ${e.checkGroups} flat checks (one per contract and export period)` : 'the flat check'
  return (
    <div className="ex-card pt-evidence" data-testid="pt-evidence" role="note" aria-labelledby={hid}>
      <h3 className="ex-card__h" id={hid}>
        {e.counted === 0
          ? `${plural(e.imported, 'imported round trip')} — ${e.resolvable ? 'pattern figures are waiting for evidence' : 'none can be counted for patterns'}`
          : `${e.notCounted} of ${plural(e.imported, 'imported round trip')} are not in these figures yet`}
      </h3>
      <p className="ex-note">
        {e.notCounted === 1 ? 'It is' : 'They are'} in your history{range ? ` (${range})` : ''}; {e.notCounted === 1 ? 'its' : 'their'} gross, {fmtSignedCents(e.waitingGrossCents)} before fees
        (exact from your CSV rows), is already included in the gross total. Patterns count only round trips whose start and end are proven, so nothing here is guessed.
      </p>
      <ul className="ex-facts" data-testid="pt-evidence-reasons">
        {w.check ? (
          <li data-testid="pt-why-check">
            <b>{plural(w.check, 'round trip')} on the first or last traded day of an export</b> — a Performance CSV cannot show a position
            open before them or still open after them. <b>To resolve:</b> answer the export-boundary questions — {checks} (were you flat before and after?). If every answer
            is yes, up to {plural(e.countedAfterCheck, 'round trip')} {e.countedAfterCheck === 1 ? 'is' : 'are'} counted, and up to {e.sessionsAfterCheck} of {plural(e.sessions, 'session')} can
            be used for figures that depend on trade order.
          </li>
        ) : null}
        {w.edge ? (
          <li data-testid="pt-why-edge">
            <b>{plural(w.edge, 'round trip')} at a file edge the flat check cannot prove</b> (a position carried in or still open, or an export
            missing between its fills). <b>To resolve:</b> import an export that also covers the days around {w.edge === 1 ? 'it' : 'them'}.
          </li>
        ) : null}
        {w.provisional ? (
          <li data-testid="pt-why-provisional">
            <b>{plural(w.provisional, 'round trip')} the CSV cannot rebuild with certainty</b> (for example fills in the same second, whose order
            is not proven). {w.provisional === 1 ? 'It stays' : 'They stay'} out of every count, and {w.provisional === 1 ? 'its' : 'their'} session out of order-based
            figures; nothing in the app can resolve it.
          </li>
        ) : null}
        {w.ineligible ? (
          <li data-testid="pt-why-ineligible">
            <b>{plural(w.ineligible, 'round trip')} with fill ids that are unreadable or shared</b> — {w.ineligible === 1 ? 'it' : 'they'} cannot be identified safely and {w.ineligible === 1 ? 'stays' : 'stay'} out.
          </li>
        ) : null}
      </ul>
      {canAnswer ? (
        <div className="ex-actions">
          <button type="button" className="lab-btn" onClick={onFlatCheck} data-testid="pt-flat-check">Answer export-boundary questions ({e.answerableNow})</button>
          <span className="ex-sub">In Review › Export boundaries. Yes, No or Not sure — your answer is kept on this device; nothing is written to your Journal.</span>
        </div>
      ) : null}
      {why ? <p className="ex-note" data-testid="pt-flat-unavailable">{why}{why === ANSWERED_NOT_YES ? <> <button type="button" className="ex-link" onClick={onFlatCheck}>Review your answers</button></> : null}</p> : null}
      {w.check && !e.provenByFiles ? (
        <p className="ex-note">An export that covers more trading days proves the days between its first and last traded day by itself — only those two days need the flat check.</p>
      ) : null}
    </div>
  )
}

// a topic whose figures need counted round trips (or whole counted sessions) when there are none: said, not zeroed
function Waiting({ children }) {
  return <p className="ex-note pt-waiting" data-testid="pt-waiting">{children}</p>
}

function AccountPatterns({ a, topic, onOpenTrades, onOpenDay, onFlatCheck, flatCheck }) {
  const p = a.patterns
  const e = patternsEvidence(a, { liveCheckKeys: flatCheck && flatCheck.liveKeys ? flatCheck.liveKeys : null })
  const open = onOpenTrades ? (keys, label) => onOpenTrades({ account: a.account, keys, label }) : null
  const needsCounted = topic === 'sequence' || topic === 'sessions' || topic === 'time'
  const needsSessions = topic === 'sequence' || topic === 'sessions'
  return (
    <div className="ex-account" data-testid="pt-account">
      <p className="ex-scope" data-testid="pt-scope">
        <b>{a.account}</b> <span className="ex-sub">(your label — not broker-verified)</span> · {e.counted === 0 && e.imported
          ? <>{plural(e.imported, 'imported round trip')} — {e.resolvable ? 'analysis awaiting evidence' : 'none countable for patterns'}</>
          : <>{plural(p.counted, 'counted round trip')}{p.notCounted ? ` (${p.notCounted} not counted: start or end not proven)` : ''}</>}
        {' '}· {p.provenSessions} of {plural(p.sessions, 'session')} with every trade proven
        {p.leftOutSessions.length && p.provenSessions ? <> — order-based figures leave out {p.leftOutSessions.map(short).join(', ')}</> : null}
      </p>
      {e.notCounted && needsCounted ? <Evidence e={e} onFlatCheck={onFlatCheck ? () => onFlatCheck(a.account) : null} flatReason={flatCheck ? flatCheck.reason || null : null} flatKnown={flatCheck && 'known' in flatCheck ? flatCheck.known : null} saidNo={flatCheck && flatCheck.answeredKeys ? a.list.filter((t) => t.status === 'check' && t.checkKey && flatCheck.answeredKeys.has(t.checkKey)).length : null} /> : null}
      {needsCounted && !p.counted
        ? <Waiting>No {topic === 'time' ? 'time-of-day or hold-time' : topic === 'sessions' ? 'session' : 'sequence'} figures yet: they appear once round trips are counted. This is not a count of zero trades.</Waiting>
        : needsSessions && !p.provenSessions
          ? <Waiting>No {topic === 'sessions' ? 'session' : 'sequence'} figures yet: they use only sessions in which every round trip is counted — 0 of {plural(p.sessions, 'session')} so far. {p.counted ? 'Time of day and hold time already use the counted round trips.' : ''}</Waiting>
          : topic === 'sequence' ? <Sequence p={p} open={open} />
            : topic === 'sessions' ? <Sessions p={p} open={open} />
              : topic === 'time' ? <Time p={p} open={open} />
                : topic === 'fees' ? <Fees p={p} onOpenDay={onOpenDay} account={a.account} />
                  : <Reliable p={p} />}
    </div>
  )
}

export default function PatternsPanel({ snap, onOpenLab, onOpenTrades = null, onOpenDay = null, onFlatCheck = null, flatCheck = null, focusAccount = null, onBack = null, backLabel = null }) {
  const [pick, setPick] = useState(null)
  // V1.6.1: opened for one account label (from Today or a day's review): show that label; each request applies once,
  // so the trader can still switch labels afterwards
  const [seenSeq, setSeenSeq] = useState(0)
  if (focusAccount && focusAccount.seq !== seenSeq) { setSeenSeq(focusAccount.seq); setPick(focusAccount.account) }
  const [topic, setTopic] = useState('sequence')
  const accounts = snap && snap.status === 'ready' ? snap.accounts.filter((x) => x.patterns) : []
  const a = accounts.find((x) => x.account === pick) || accounts[0] || null
  return (
    <section className="panel ex-panel pt-panel" aria-labelledby="pt-h">
      <h2 id="pt-h" tabIndex={-1}>Patterns <span className="ex-sub">— how you traded, from your Performance CSV</span></h2>
      <p className="ex-source">From your CSV · <b>this device</b> · counts of what happened, not advice · not broker-verified.</p>
      {/* QA 2026-11-03: opened from a day's review or Today -> the way back to where the trader was */}
      {onBack ? <p className="ex-note"><button type="button" className="ex-link" onClick={onBack}>{backLabel || 'Back'}</button></p> : null}
      {!snap ? (
        <div className="ex-empty">
          <p>No CSV history on this device yet. Import a Tradovate Performance CSV in the Trade Review Lab and its patterns appear here.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>Open the Trade Review Lab</button> : null}
        </div>
      ) : snap.status === 'withheld' ? (
        <div className="ex-empty" role="status">
          <p>Patterns are withheld: {plural(snap.failedChecks, 'reconciliation check')} failed in the Lab. Nothing is shown until the history reconciles.</p>
          {onOpenLab ? <button type="button" className="lab-btn" onClick={onOpenLab}>See what to do in the Lab</button> : null}
        </div>
      ) : (
        <>
          {accounts.length > 1 ? (
            <div className="ex-accounts" role="group" aria-label="Account label">
              {accounts.map((x) => <button key={x.account} type="button" className={`ex-acct${x === a ? ' ex-acct--on' : ''}`} aria-pressed={x === a} onClick={() => setPick(x.account)}>{x.account}</button>)}
              <span className="ex-sub">One account label at a time — never combined.</span>
            </div>
          ) : null}
          {snap.history && snap.history.archived ? <p className="ex-warn" role="note">This is an <b>archived</b> history{snap.history.label ? ` (${snap.history.label})` : ''} opened in the Lab — not your current account.</p> : null}
          <div className="pt-topics" role="group" aria-labelledby="pt-topic-l">
            <span className="pt-topics__label" id="pt-topic-l">Topic</span>
            {TOPICS.map((t) => <button key={t.key} type="button" className={`ex-acct pt-topic${topic === t.key ? ' ex-acct--on' : ''}`} aria-pressed={topic === t.key} onClick={() => setTopic(t.key)}>{t.label}</button>)}
          </div>
          {a ? <AccountPatterns a={a} topic={topic} onOpenTrades={onOpenTrades} onOpenDay={onOpenDay} onFlatCheck={onFlatCheck} flatCheck={flatCheck} /> : null}
          {a ? (
            <details className="ex-more ex-method">
              <summary>How these figures are made</summary>
              <p className="ex-note">
                From the CSV history open on this device (Trade Review Lab). Only round trips whose start and end are proven are counted;
                a figure that depends on the order of trades uses only sessions in which every round trip is proven. Groups with fewer
                than 10 round trips (or 5 sessions) show their count only; below 20 they are marked building. Gross is prices × point
                value, before fees. The groupings were fixed on synthetic data before any real result was looked at.
              </p>
            </details>
          ) : null}
        </>
      )}
    </section>
  )
}
