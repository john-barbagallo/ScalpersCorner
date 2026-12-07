// V1.4 Journal → TRADES FROM YOUR CSV: the round trips the Trade Review Lab already reconstructed, as a readable,
// searchable, date-grouped list — read-only source facts, nothing to retype. Three kinds of record stay distinct:
//   * "On this device" — reconstructed from the CSV in the Lab (device-local; nothing in the cloud);
//   * "In Journal" — a CSV record the owner added to the cloud Journal (one deliberate action, JournalSync);
//     "enriched" once its stop, fees and rules answer were confirmed (discipline analytics count it);
//   * user-authored Journal entries are not listed here (they stay in the Journal list below).
// Nothing is created or merged from here. Enrichment is optional and opens the existing confirmation for that record.
// V1.5 (workspace): dense aligned rows; a row's status is a compact tag (the legend says what each means; an untagged
// row is proven by your files and on this device only) and its full detail opens on request. focusDay (from Insights'
// "By trading date") shows that one date with a visible filter chip — it never hides how many trades are left out.
// V1.6: focusKeys (from an Insights › Patterns group) shows exactly that group's round trips, named by focusLabel, with
// the same chip, hidden count and Clear — and a way back to Patterns (onBack). With one day open, the owner can keep an
// optional DAY NOTE for that account and day (journal/dayNoteStore.js): this device only, read by no figure.

import { useEffect, useMemo, useState } from 'react'
import { fmtSignedCents, fmtCents } from '../session/declaration.js'
import { dayFindings } from '../review/dayFindings.js'
import { fmtTradeDate } from '../journal/journalView.js'
import { csvConfirmState } from '../journal/csvConfirmState.js'
import { BOUNDARY_TEXT, boundaryOf } from './executionText.js'
import { noteId, NOTE_MAX, PLAN_ANSWERS } from '../journal/dayNoteStore.js'
import { reflectionId } from '../discipline/disciplineStore.js'
import { activeCommitmentFor } from '../discipline/select.js'
import { ReflectCommit } from './ReflectCommit.jsx'
import { dayNetState, UNKNOWN_WHY } from '../review/dayNet.js'
import { fmtAvgPair } from './priceFormat.js'
import { useSyncedHistory } from './review/syncedHistory.js'

const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
const TIME_S = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' })
const at = (ms) => TIME.format(new Date(ms))
const atS = (ms) => TIME_S.format(new Date(ms))
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const tone = (c) => (c < 0 ? 'neg' : c > 0 ? 'pos' : '')
const shortDay = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')

// where a trip's record lives -> { key, text }
export function storageOf(t, byId) {
  const e = t.syncId ? byId.get(t.syncId) : null
  if (!e) return { key: 'device', text: 'On this device' }
  return csvConfirmState(e) === 'confirmed' ? { key: 'enriched', text: 'In Journal · enriched', entryId: e.id } : { key: 'journal', text: 'In Journal · not enriched', entryId: e.id }
}

export const STORAGE_TEXT = Object.freeze({
  device: { short: 'On this device', long: 'Only in the Trade Review Lab on this device. Not in your cloud Journal; nothing was sent anywhere.' },
  journal: { short: 'In Journal · not enriched', long: 'In your cloud Journal (you added it). Enrich it — stop, fees, rules answer — to count it in the Discipline figures.' },
  enriched: { short: 'In Journal · enriched', long: 'In your cloud Journal with your stop, fees and rules answer: counted in the Discipline figures.' },
})
// the same, for a history cloud sync is set up for (audit SC-019)
const longOf = (k, synced) => (k === 'device' && synced ? 'Only in the Trade Review Lab. Not in your cloud Journal.' : STORAGE_TEXT[k].long)
const SEARCH_HELP = 'Search by contract, long/short, date (e.g. Apr 15), or won/lost'
function matches(t, q, day) {
  if (!q) return true
  const hay = `${t.symbol} ${t.direction} ${day} ${t.day} ${t.grossCents > 0 ? 'won win' : t.grossCents < 0 ? 'lost loss' : 'flat'}`.toLowerCase()
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
}
// the boundary counts of a group, proven first: [[key, n]]
const ORDER = ['proven', 'owner', 'check', 'edge', 'provisional', 'ineligible']
function mix(trips, ownerFlat) {
  const c = {}
  for (const t of trips) { const b = boundaryOf(t, ownerFlat); c[b] = (c[b] || 0) + 1 }
  return ORDER.filter((k) => c[k]).map((k) => [k, c[k]])
}

function Trip({ t, st, b, onEnrich }) {
  const synced = useSyncedHistory()
  const [open, setOpen] = useState(false)
  const id = `ex-trip-${String(t.tripKey).replace(/[^A-Za-z0-9_-]+/g, '-')}`
  return (
    <li className={`ex-trip${open ? ' ex-trip--open' : ''}`} data-testid="ex-trip">
      <div className="ex-trip__row">
        <button type="button" className="ex-trip__btn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}>
          <span className="ex-trip__what"><b>{cap(t.direction)} {t.qty} × {t.symbol}</b>{t.maxPosition > t.qty ? <span className="ex-sub"> (max {t.maxPosition})</span> : null}</span>
          <span className="ex-trip__time">{at(t.entryMs)}</span>
          <span className="ex-trip__px">{fmtAvgPair(t.symbol, t.entryAvg, t.exitAvg)}</span>
          <span className={`ex-money ex-trip__gross ${tone(t.grossCents)}`}>{fmtSignedCents(t.grossCents)}</span>
          {b !== 'proven' || st.key !== 'device' ? (
            <span className="ex-trip__tags">
              {b !== 'proven' ? <span className={`ex-tag ex-tag--${b}`}>{BOUNDARY_TEXT[b].tag}</span> : null}
              {st.key !== 'device' ? <span className={`ex-tag ex-tag--${st.key}`}>{st.text}</span> : null}
            </span>
          ) : null}
        </button>
        {st.key === 'journal' && onEnrich ? <button type="button" className="ex-link ex-trip__enrich" onClick={() => onEnrich(st.entryId)}>Enrich (stop, fees, rules)</button> : null}
      </div>
      {open ? (
        <div className="ex-trip__detail" id={id}>
          <dl className="ex-detail">
            <div><dt>Entry → exit</dt><dd>{atS(t.entryMs)} → {atS(t.exitMs)} ET · trading date {fmtTradeDate(t.day)}</dd></div>
            <div><dt>Average prices</dt><dd>{fmtAvgPair(t.symbol, t.entryAvg, t.exitAvg)}</dd></div>
            <div><dt>Size</dt><dd>{t.qty} contract{t.qty === 1 ? '' : 's'}{t.maxPosition > t.qty ? ` · max position ${t.maxPosition}` : ''}</dd></div>
            <div><dt>From the CSV</dt><dd>{plural(t.fills, 'fill')} · {plural(t.rows, 'platform row')}</dd></div>
            <div><dt>Gross</dt><dd className={`ex-money ${tone(t.grossCents)}`}>{fmtSignedCents(t.grossCents)} <span className="ex-sub">before fees</span></dd></div>
            <div><dt>How sure</dt><dd><span className={`ex-chip ex-chip--${b}`}>{BOUNDARY_TEXT[b].short}</span> {BOUNDARY_TEXT[b].long}</dd></div>
            <div><dt>Record</dt><dd><span className={`ex-chip ex-chip--${st.key}`}>{STORAGE_TEXT[st.key].short}</span> {longOf(st.key, synced)}</dd></div>
          </dl>
        </div>
      ) : null}
    </li>
  )
}

const PLAN_WORD = { yes: 'Yes', partly: 'Partly', no: 'No' }
const SAVED_AT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// V1.6.1 the day's review: one account label's trading day — its result as the CSV states it, then the next actions
// (the discipline note; Patterns for that label, every imported day). It reads only the snapshot's day row and the
// owner's note; it never judges the day.
// the SAME rule as Today, Execution and the Dashboard (review/dayNet.js — 2026-11-13 acceptance HIGH-2)
function netLine(d, netBasis, fee = null) {
  const n = dayNetState(d, fee, netBasis)
  if (n.kind === 'net') return <>Net <b className={`ex-money ${tone(n.netCents)}`}>{fmtSignedCents(n.netCents)}</b></>
  if (n.kind === 'estimated') return <>Estimated net <b className={`ex-money ${tone(n.netCents)}`}>{fmtSignedCents(n.netCents)}</b> <span className="ex-sub">(after {fmtCents(n.feesCents)} estimated fees)</span></>
  if (n.kind === 'summary-day') return <>Net <b className={`ex-money ${tone(n.netCents)}`}>{fmtSignedCents(n.netCents)}</b> <span className="ex-sub">(fees {fmtCents(n.feesCents)} from your broker summary for this day — user-supplied)</span></>
  if (n.kind === 'period') return <>Net <b>Whole period only</b> <span className="ex-sub">— in your broker summary total, not per day</span></>
  return <>Net <b>Not known</b> <span className="ex-sub">— {UNKNOWN_WHY[n.why]}{n.why === 'no-fee' ? ' (set fees in Review)' : ''}</span></>
}
// V1.7: what deserves attention on this day (review/dayFindings.js — the same engines as the Lab's Daily review), each
// with the exact round trips it is about; then the note, Patterns, and the Lab's OPTIONAL setup suggestions for the day.
export function DayReview({ account, day, d, note, onNote, onOpenPatterns = null, netBasis = null, fee = null, findings = null, onShow = null, setups = [], onOpenSetups = null, activeKey = null, onReflect = null }) {
  const list = findings ? findings.findings : []
  return (
    <div className="ex-dayrev" data-testid="ex-day-review" aria-labelledby="ex-day-review-h" role="group">
      <h3 className="ex-dayrev__h" id="ex-day-review-h" tabIndex={-1}>{fmtTradeDate(day)} <span className="ex-sub">· {account}</span></h3>
      {d ? (
        <p className="ex-dayrev__figs">
          <span className={`ex-dayrev__gross ex-money ${tone(d.grossCents)}`}>{d.grossCents == null ? 'Not known' : fmtSignedCents(d.grossCents)}</span> <span className="ex-sub">gross</span>
          <span className="ex-dayrev__meta"> · {netLine(d, netBasis, fee)} · {plural(d.trips, 'round trip')}{d.wins != null && !d.notCounted ? <> · {d.wins} won · {d.losses} lost</> : null}{d.notCounted ? <> ({d.notCounted} not counted yet: export-boundary questions)</> : null}</span>
        </p>
      ) : null}
      {list.length ? (
        <div className="ex-find" data-testid="ex-findings">
          <h4 className="ex-find__h">Worth a look</h4>
          <ul className="ex-find__list">
            {list.map((f) => (
              <li key={f.key} className="ex-find__item" data-testid={`ex-finding-${f.key}`}>
                <p className="ex-find__t">{f.title}</p>
                <p className="ex-find__d">{f.detail}{f.unchecked ? <> · <span className="ex-find__warn">{f.unchecked} of {plural(f.n, 'trade')} not proven yet (see their tags)</span></> : null}</p>
                <div className="ex-find__acts">
                  {onShow ? <button type="button" className="lab-btn" aria-pressed={activeKey === f.key} onClick={() => onShow(f)}>Show {f.n === 1 ? 'this trade' : `these ${f.n} trades`}<span className="lab-vh"> — {f.title}</span></button> : null}
                  {onReflect ? <button type="button" className="ex-link" onClick={() => onReflect(f)}>Reflect on it<span className="lab-vh"> — {f.title}</span></button> : null}
                  <button type="button" className="ex-link" onClick={() => onNote(f)}>{note ? 'Edit your note' : 'Note it'}<span className="lab-vh"> — {f.title}</span></button>
                </div>
              </li>
            ))}
          </ul>
          <p className="ex-sub">What the CSV shows, gross and from closed trades, using every round trip of the day as the Lab&apos;s Daily review does — including any not yet counted above. Why it happened is yours to say.</p>
        </div>
      ) : null}
      <p className="ex-dayrev__note">
        {note ? <>Discipline note saved{note.plan ? <> · Plan followed: {PLAN_WORD[note.plan]}</> : null}.</> : <>No discipline note for this day yet <span className="ex-sub">(optional)</span>.</>}
      </p>
      <div className="ex-dayrev__acts">
        <button type="button" className={note ? 'lab-btn' : 'primary'} onClick={() => onNote(null)}>{note ? 'View/edit discipline note' : 'Record discipline'}</button>
        {onOpenPatterns ? <button type="button" className="lab-btn" onClick={() => onOpenPatterns(account)} aria-label={`Explore patterns: ${account}, all imported days`}>Explore patterns</button> : null}
        {onOpenPatterns ? <span className="ex-sub ex-dayrev__scope">Patterns cover every imported day of {account}, not only this one.</span> : null}
      </div>
      {setups.length ? (
        <div className="ex-setups" data-testid="ex-setups">
          <p className="ex-setups__t"><b>Optional:</b> {setups.length === 1 ? `${setups[0].tripKeys.length} entries` : `${setups.length} groups of entries`} close together in the same direction on this day. Were they attempts at the same setup?</p>
          <div className="ex-find__acts">
            {onShow ? setups.map((g, i) => <button key={g.tripKeys.join('|')} type="button" className="ex-link" onClick={() => onShow({ key: `setup-${i}`, title: `Possible setup: ${g.tripKeys.length} entries close together`, tripKeys: g.tripKeys, n: g.tripKeys.length })}>Look at {setups.length === 1 ? 'them' : `group ${i + 1}`}</button>) : null}
            {onOpenSetups ? <button type="button" className="ex-link" onClick={onOpenSetups}>Decide in Review › Trade setups</button> : null}
          </div>
          <p className="ex-sub">Nothing is grouped unless you confirm it there. Skipping it changes nothing: your results, patterns and notes never need it.</p>
        </div>
      ) : null}
    </div>
  )
}

// the owner's optional note for one trading day of one account label (device-local; no figure reads it)
// V2.1: the day's own words in an ARCHIVED history, read-only
export function ArchivedDayRecord({ account, day, name, note, reflection }) {
  const rows = reflection ? [['What happened', reflection.happened], ['What you intended', reflection.intended], ['What to do differently', reflection.differently]].filter(([, v]) => v && v.trim()) : []
  return (
    <section className="ex-card dn" aria-labelledby="day-rec-h" data-testid="archived-day-record">
      <h3 className="ex-card__h" id="day-rec-h" tabIndex={-1}>Your notes · {shortDay(day)} <span className="ex-sub">— {account}</span></h3>
      <p className="ex-sub">From the archived account “{name}”, shown read-only here. Notes are kept per account label and day on this device: if your current account uses the same label on this day, it is the same note.</p>
      {note && (note.plan || (note.text && note.text.trim())) ? (
        <p>{note.plan ? <><b>Plan followed:</b> {PLAN_WORD[note.plan]}. </> : null}{note.text && note.text.trim() ? note.text : null}</p>
      ) : <p className="ex-sub">No discipline note for this day.</p>}
      {rows.length ? <dl className="dn__rec">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null}
    </section>
  )
}

export function DayNote({ account, day, note, onSave, saveFailed = false, onBack = null, backLabel = null, context = null }) {
  const [plan, setPlan] = useState(note ? note.plan : null)
  const [text, setText] = useState(note ? note.text : '')
  const [msg, setMsg] = useState('')
  // a note changed elsewhere (another tab): adopt it unless the owner is mid-edit (code review 2026-11-02)
  const [base, setBase] = useState(note)
  if ((note ? note.atMs : 0) !== (base ? base.atMs : 0)) {
    const clean = (plan || null) === (base ? base.plan : null) && text === (base ? base.text : '')
    setBase(note)
    if (clean) { setPlan(note ? note.plan : null); setText(note ? note.text : '') }
  }
  const save = (e) => {
    e.preventDefault()
    onSave(account, day, { plan, text, atMs: Date.now() })
    setMsg(text.trim() || plan ? 'Note saved on this device.' : 'Note removed.')
  }
  // the Remove button goes away with the note: focus stays in the form, on its heading (UX review 2026-11-02)
  const remove = () => { setPlan(null); setText(''); onSave(account, day, null); setMsg('Note removed.'); setTimeout(() => document.getElementById('day-note-h')?.focus(), 0) }
  const name = `dn-plan-${String(noteId(account, day) || '').replace(/[^A-Za-z0-9_-]+/g, '-')}`
  return (
    <form className="ex-card dn" onSubmit={save} data-testid="day-note" aria-labelledby="day-note-h">
      <h3 className="ex-card__h" id="day-note-h" tabIndex={-1}>Discipline note · {shortDay(day)} <span className="ex-sub">— {account}, optional</span></h3>
      {/* V1.7: what the owner was looking at when they came here — shown for orientation, never saved into the note */}
      {context ? <p className="ex-sub dn__ctx" data-testid="day-note-context">You were looking at: {context}. Your note is your own words — nothing here is filled in for you.</p> : null}
      <fieldset className="dn__plan">
        <legend>Did you follow your plan?</legend>
        {PLAN_ANSWERS.map((k) => (
          <label key={k} className="dn__opt"><input type="radio" name={name} value={k} checked={plan === k} onChange={() => setPlan(k)} /> {PLAN_WORD[k]}</label>
        ))}
        {plan ? <button type="button" className="ex-link" onClick={() => setPlan(null)}>No answer</button> : null}
      </fieldset>
      <label className="dn__text">
        <span>What you noticed (optional)</span>
        <textarea value={text} maxLength={NOTE_MAX} rows={3} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="dn__row">
        <button type="submit" className="lab-btn">Save note</button>
        {note ? <button type="button" className="ex-link" onClick={remove}>Remove note</button> : null}
        {/* V1.6.1: the way back where the note is written (the filter chip is a screen above); V1.7: first to this
            day's review (where the findings are), then to where the day was opened from */}
        <button type="button" className="ex-link" onClick={() => { const h = document.getElementById('ex-day-review-h'); h?.scrollIntoView?.({ block: 'start' }); h?.focus({ preventScroll: true }) }}>Back to the day&apos;s review</button>
        {onBack ? <button type="button" className="ex-link" onClick={onBack}>{backLabel || 'Back'}</button> : null}
        <span className={`ex-sub${saveFailed ? ' dn__fail' : ''}`} role="status" aria-live="polite">{saveFailed ? 'Could not save on this device (storage full or blocked) — the note is kept only until you reload.' : msg || (note ? `Saved ${SAVED_AT.format(new Date(note.atMs))}` : '')}</span>
      </div>
      <p className="ex-note">Kept on this device only — not in your cloud Journal or the history files (back them up under Account & tools › Accounts & backup). Your own words: no figure, check or limit reads them.</p>
    </form>
  )
}

export default function CsvExecutions({ snap, entries = [], ownerFlat = new Set(), focusDay = null, focusAccount = null, focusSeq = 0, focusKeys = null, focusLabel = null, onBack = null, backLabel = null, onOpenPatterns = null, dayNotes = null, dayNotesSaveFailed = false, onSaveDayNote = null, onClearDay = null, onEnrich = null, onAddToJournal = null, onOpenSetups = null,
  discipline = null, disciplineSaveFailed = false, onSaveReflection = null, onAddCommitment = null, onEditCommitment = null, onRetireCommitment = null, onOpenCommitments = null, nextSessionDay = null,
  archivedName = null }) {
  const synced = useSyncedHistory()
  const [q, setQ] = useState('')
  const [pick, setPick] = useState(null)
  // V1.7: inside a day's review, one finding's trades (memory only; any new day, label or drill-down drops it) and
  // the finding the owner came from when opening the note (shown in the form, never saved)
  const [finding, setFinding] = useState(null)
  const [noteCtx, setNoteCtx] = useState(null)
  const [reflectCtx, setReflectCtx] = useState(null) // V1.9: the finding the owner chose to reflect on (shown; kept with the reflection as key + title)
  const [scopeKey, setScopeKey] = useState('')
  const accounts = snap && snap.status === 'ready' ? snap.accounts : []
  const a = accounts.find((x) => x.account === pick) || accounts[0] || null
  // a drill-down from Insights / Today: show the account label that was clicked; failing that (Today, several labels
  // that day), one that traded the date (when the one shown did not). Re-run when the history arrives late.
  const accountKey = accounts.map((x) => x.account).join('|')
  const nowKey = `${a ? a.account : ''}|${focusDay || ''}|${focusSeq}`
  if (nowKey !== scopeKey) { setScopeKey(nowKey); setFinding(null); setNoteCtx(null); setReflectCtx(null) }
  useEffect(() => {
    if (focusAccount && accounts.some((x) => x.account === focusAccount)) { setPick(focusAccount); return }
    if (!focusDay || !a || a.list.some((t) => t.day === focusDay)) return
    const other = accounts.find((x) => x.list.some((t) => t.day === focusDay))
    if (other) setPick(other.account)
  }, [focusDay, focusAccount, focusSeq, accountKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const clearDay = () => { if (onClearDay) onClearDay(); setTimeout(() => document.getElementById('ex-trades-h')?.focus(), 0) }
  const byId = useMemo(() => new Map((entries || []).map((e) => [e.id, e])), [entries])
  const keySet = useMemo(() => (focusKeys ? new Set(focusKeys) : null), [focusKeys])
  const findSet = useMemo(() => (finding && focusDay ? new Set(finding.tripKeys) : null), [finding, focusDay])
  const found = useMemo(() => (a && focusDay ? dayFindings(a.account, a.list, focusDay, { fmt: fmtSignedCents, fmtAbs: fmtCents }) : null), [a, focusDay])
  const groups = useMemo(() => {
    if (!a) return []
    const m = new Map()
    for (const t of a.list) {
      if (focusDay && t.day !== focusDay) continue
      if (keySet && !keySet.has(t.tripKey)) continue
      if (findSet && !findSet.has(t.tripKey)) continue
      const label = fmtTradeDate(t.day)
      if (!matches(t, q, label)) continue
      if (!m.has(t.day)) m.set(t.day, { day: t.day, label, trips: [] })
      m.get(t.day).trips.push(t)
    }
    return [...m.values()].sort((x, y) => (x.day < y.day ? 1 : -1))
  }, [a, q, focusDay, keySet, findSet])
  if (!snap || snap.status !== 'ready' || !a) return null
  const counts = { device: 0, journal: 0, enriched: 0 }
  let addable = 0
  for (const t of a.list) { const k = storageOf(t, byId).key; counts[k]++; if (k === 'device' && (t.status === 'proven' || t.status === 'owner' || t.status === 'check')) addable++ }
  const shownN = groups.reduce((n, g) => n + g.trips.length, 0)
  const dayN = focusDay ? a.list.filter((t) => t.day === focusDay).length : 0
  const setN = keySet ? a.list.filter((t) => keySet.has(t.tripKey)).length : 0
  const hiddenBy = q ? (keySet ? 'this filter and search' : 'the date filter and search') : 'this filter'
  return (
    <section className="panel ex-trades" aria-labelledby="ex-trades-h" data-testid="csv-executions">
      <h2 id="ex-trades-h" tabIndex={-1}>Trades from your CSV <span className="ex-sub">— {plural(a.list.length, 'round trip')}</span></h2>
      <p className="ex-source">
        <b>{a.account}</b> <span className="ex-sub">(your label)</span> · rebuilt from your CSV on this device · not broker-verified ·{' '}
        <span data-testid="ex-storage-mix">{counts.device} {synced ? 'in this history only' : 'on this device only'} · {counts.journal} in the Journal, not enriched · {counts.enriched} enriched.</span>
      </p>
      {accounts.length > 1 ? (
        <div className="ex-accounts" role="group" aria-label="Account label">
          {accounts.map((x) => <button key={x.account} type="button" className={`ex-acct${x === a ? ' ex-acct--on' : ''}`} aria-pressed={x === a} onClick={() => setPick(x.account)}>{x.account}</button>)}
          <span className="ex-sub">One account label at a time — never combined.</span>
        </div>
      ) : null}
      {focusDay ? (
        <div className="ex-filter" role="group" aria-label="Date filter" data-testid="ex-day-filter">
          <span className="ex-filter__chip">Showing <b>{shortDay(focusDay)}</b> · {shownN} of {plural(a.list.length, 'trade')}{a.list.length - shownN ? ` (${a.list.length - shownN} hidden by ${hiddenBy})` : ''}</span>
          {onClearDay ? <button type="button" className="ex-link ex-filter__clear" onClick={clearDay} aria-label={`Clear the date filter: show all ${plural(a.list.length, 'trade')}`}>Clear</button> : null}
          {onBack ? <button type="button" className="ex-link" onClick={onBack}>{backLabel || 'Back'}</button> : null}
        </div>
      ) : keySet ? (
        <div className="ex-filter" role="group" aria-label="Pattern filter" data-testid="ex-set-filter">
          <span className="ex-filter__chip">Showing <b>{focusLabel || 'a group of trades'}</b> · {shownN} of {plural(a.list.length, 'trade')}{a.list.length - shownN ? ` (${a.list.length - shownN} hidden by ${hiddenBy})` : ''}{setN !== focusKeys.length ? ` · ${focusKeys.length - setN} of the group’s trades are no longer in this history` : ''}</span>
          {onClearDay ? <button type="button" className="ex-link ex-filter__clear" onClick={clearDay} aria-label={`Clear the filter: show all ${plural(a.list.length, 'trade')}`}>Clear</button> : null}
          {onBack ? <button type="button" className="ex-link" onClick={onBack}>{backLabel || 'Back'}</button> : null}
        </div>
      ) : onBack ? (
        <p className="ex-note"><button type="button" className="ex-link" onClick={onBack}>{backLabel || 'Back'}</button></p>
      ) : null}
      {focusDay && dayN ? (
        <DayReview account={a.account} day={focusDay} d={(a.days || []).find((x) => x.day === focusDay) || null}
          note={(dayNotes || {})[noteId(a.account, focusDay)] || null} onOpenPatterns={onOpenPatterns} netBasis={a.netBasis || null} fee={a.feeLedger ? a.feeLedger.days.find((x) => x.day === focusDay) || null : null}
          findings={found} activeKey={finding ? finding.key : null} setups={(a.setupSuggestions || []).filter((g) => g.day === focusDay)} onOpenSetups={onOpenSetups}
          onShow={(f) => { setFinding({ key: f.key, title: f.title, tripKeys: f.tripKeys }); setTimeout(() => document.getElementById('ex-find-filter-h')?.focus(), 0) }}
          onNote={(f) => { setNoteCtx(f ? f.title : null); setTimeout(() => { const h = document.getElementById('day-note-h'); h?.scrollIntoView?.({ block: 'start' }); h?.focus({ preventScroll: true }) }, 0) }}
          onReflect={discipline && onSaveReflection ? (f) => { setReflectCtx({ key: f.key, title: f.title }); setTimeout(() => { const h = document.getElementById('rc-h'); h?.scrollIntoView?.({ block: 'start' }); h?.focus({ preventScroll: true }) }, 0) } : null} />
      ) : null}
      {focusDay && finding ? (
        <div className="ex-filter ex-filter--find" role="group" aria-labelledby="ex-find-filter-h" data-testid="ex-find-filter">
          <span className="ex-filter__chip" id="ex-find-filter-h" tabIndex={-1}>Showing <b>{finding.title}</b> · {shownN} of the day&apos;s {plural(dayN, 'trade')}</span>
          <button type="button" className="ex-link" onClick={() => { setFinding(null); setTimeout(() => document.getElementById('ex-day-review-h')?.focus(), 0) }}>Back to the day&apos;s review</button>
        </div>
      ) : null}
      {onAddToJournal && addable ? (
        <p className="ex-note">{plural(addable, 'trade')} {synced ? 'in this history only' : 'on this device only'} can be added to your cloud Journal — one deliberate step, with a check first.{' '}
          <button type="button" className="ex-link" onClick={onAddToJournal}>Add trades to the Journal…</button></p>
      ) : null}
      <div className="ex-tools">
        <label className="ex-search">
          <span className="sr-only">{SEARCH_HELP}</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: ESM6, short, Apr 15, lost…" />
        </label>
        <details className="ex-legend">
          <summary>What the tags mean</summary>
          <p className="ex-note">A row with no tag is <b>proven by your files</b> and <b>{synced ? 'in this history only' : 'on this device only'}</b>. Its execution figures are already in <b>Insights › Execution</b>, with no per-trade confirmation. Open a row for its fills, times and full status.</p>
          <dl>
            {Object.entries(BOUNDARY_TEXT).map(([k, t]) => <div key={k}><dt><span className={`ex-tag ex-tag--${k}`}>{t.tag}</span></dt><dd>{t.long}</dd></div>)}
            {Object.entries(STORAGE_TEXT).map(([k, t]) => <div key={k}><dt><span className={`ex-tag ex-tag--${k}`}>{t.short}</span></dt><dd>{longOf(k, synced)}</dd></div>)}
          </dl>
        </details>
      </div>
      <p className="sr-only" role="status" aria-live="polite">{q ? `${shownN} ${shownN === 1 ? 'trip matches' : 'trips match'}` : focusDay ? `Showing ${shortDay(focusDay)}: ${shownN} of ${plural(a.list.length, 'trade')}` : keySet ? `Showing ${focusLabel || 'a group of trades'}: ${shownN} of ${plural(a.list.length, 'trade')}` : ''}</p>
      {!groups.length ? (
        <p className="ex-note">{focusDay && !dayN ? `No round trip on ${shortDay(focusDay)} under ${a.account}.` : keySet && !setN ? `None of these round trips are under ${a.account}.` : `No round trip matches “${q}”.`}</p>
      ) : null}
      {groups.map((g, gi) => {
        const gross = g.trips.reduce((n, t) => n + t.grossCents, 0)
        const m = mix(g.trips, ownerFlat)
        return (
          <details key={g.day} className="ex-group" open={gi === 0 || Boolean(q) || Boolean(focusDay) || Boolean(keySet)}>
            <summary className="ex-group__sum">
              <span className="ex-group__day"><b>{g.label}</b> · {plural(g.trips.length, 'trip')}</span>
              <span className={`ex-money ${tone(gross)}`}>{fmtSignedCents(gross)} <span className="ex-sub">gross</span></span>
              <span className="ex-group__mix">{m.map(([k, n]) => `${n} ${BOUNDARY_TEXT[k].tag}`).join(' · ')}</span>
            </summary>
            <ul className="ex-list">
              {g.trips.map((t) => <Trip key={t.tripKey} t={t} st={storageOf(t, byId)} b={boundaryOf(t, ownerFlat)} onEnrich={onEnrich} />)}
            </ul>
          </details>
        )
      })}
      {/* the note follows the day's trades: look first, then note */}
      {/* V1.9: the owner's reading of the day and ONE commitment for the next session (discipline/disciplineStore.js) */}
      {/* V2.1: an ARCHIVED history is read-only — its day's note and reflection are shown, never edited (the bar above says
          how to get back to the current account) */}
      {focusDay && dayN && archivedName != null ? <ArchivedDayRecord account={a.account} day={focusDay} name={archivedName}
        note={(dayNotes || {})[noteId(a.account, focusDay)] || null} reflection={discipline ? discipline.reflections[reflectionId(a.account, focusDay)] || null : null} /> : null}
      {focusDay && dayN && discipline && onSaveReflection && archivedName == null ? (() => {
        const active = nextSessionDay ? activeCommitmentFor(discipline, { account: a.account, day: nextSessionDay }) : null
        return <ReflectCommit key={`rc:${a.account}|${focusDay}`} account={a.account} day={focusDay} reflection={discipline.reflections[reflectionId(a.account, focusDay)] || null} onSaveReflection={onSaveReflection}
          findingCtx={reflectCtx} active={active} activeAssessed={Boolean(active && Object.values(discipline.assessments).some((x) => x.commitmentId === active.id))} fromDay={nextSessionDay}
          onAddCommitment={onAddCommitment} onEditCommitment={onEditCommitment} onRetireCommitment={onRetireCommitment} onOpenCommitments={onOpenCommitments} saveFailed={disciplineSaveFailed} />
      })() : null}
      {focusDay && dayN && onSaveDayNote && archivedName == null ? <DayNote key={`${a.account}|${focusDay}`} account={a.account} day={focusDay} note={(dayNotes || {})[noteId(a.account, focusDay)] || null} onSave={onSaveDayNote} saveFailed={dayNotesSaveFailed} onBack={onBack} backLabel={backLabel} context={noteCtx} /> : null}
      <p className="ex-note">Times ET (entry). Gross before fees. Fees are per trading day in the Lab and are never split across trades.</p>
    </section>
  )
}
